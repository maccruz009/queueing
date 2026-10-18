<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Ticket;
use App\Models\User;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** Tickets left open (waiting / serving / skipped) on an earlier day are expired. */
class CloseStaleTicketsTest extends TestCase
{
    use RefreshDatabase;

    private Department $opd;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
        $this->opd = Department::where('code', 'OPD')->first();
    }

    private function ticket(string $status, string $when, array $extra = []): Ticket
    {
        $t = app(TicketIssuer::class)->issue($this->opd, 'regular', now()->parse($when));
        $t->forceFill(['status' => $status] + $extra)->save();

        return $t->fresh();
    }

    public function test_yesterdays_open_tickets_expire_on_the_first_request_of_the_day(): void
    {
        $this->freezeSecond();
        $waiting = $this->ticket('waiting', 'yesterday 10:00');
        $skipped = $this->ticket('skipped', 'yesterday 10:05', ['skipped_at' => now()->subDay()]);
        $serving = $this->ticket('serving', 'yesterday 10:10', ['called_at' => now()->subDay()->setTime(10, 20)]);
        $done = $this->ticket('done', 'yesterday 10:15', ['completed_at' => now()->subDay()]);
        $todayWaiting = $this->ticket('waiting', 'today 08:00');

        $this->getJson('/api/kiosk/departments')->assertOk();

        foreach ([$waiting, $skipped, $serving] as $t) {
            $t->refresh();
            $this->assertSame('expired', $t->status, "ticket {$t->number} from yesterday is closed");
            $this->assertEquals(now(), $t->completed_at, 'the close time is recorded');
        }
        $this->assertNotNull($serving->called_at, 'the call time is kept');
        $this->assertSame('done', $done->fresh()->status, 'finished tickets are untouched');
        $this->assertSame('waiting', $todayWaiting->fresh()->status, "today's tickets are untouched");
    }

    public function test_a_new_day_starts_with_every_window_closed(): void
    {
        \App\Models\Setting::put(\App\Services\StaleTicketCloser::WINDOWS_CLOSED_ON, today()->subDay()->toDateString());
        $this->assertGreaterThan(0, \App\Models\ServicePoint::where('is_open', true)->count()); // seeded: most windows open

        $this->getJson('/api/kiosk/departments')->assertOk(); // first request of the day

        $this->assertSame(0, \App\Models\ServicePoint::where('is_open', true)->count());
        $this->assertSame(today()->toDateString(), \App\Models\Setting::get(\App\Services\StaleTicketCloser::WINDOWS_CLOSED_ON));
    }

    public function test_windows_opened_during_the_day_stay_open_even_if_the_cache_is_cleared(): void
    {
        \App\Models\Setting::put(\App\Services\StaleTicketCloser::WINDOWS_CLOSED_ON, today()->subDay()->toDateString());
        $this->getJson('/api/kiosk/departments')->assertOk(); // closes them for today

        $jose = User::where('username', 'jreyes')->first(); // OPD Window 1
        Sanctum::actingAs($jose);
        $this->putJson('/api/staff/open', ['is_open' => true])->assertOk();

        \Illuminate\Support\Facades\Cache::flush(); // e.g. cache:clear at noon
        $this->getJson('/api/kiosk/departments')->assertOk();
        $this->assertTrue($jose->servicePoint->fresh()->is_open, 'not closed again the same day');

        $this->travel(1)->days(); // next day: closed again
        $this->getJson('/api/kiosk/departments')->assertOk();
        $this->assertFalse($jose->servicePoint->fresh()->is_open);
    }

    public function test_the_first_run_ever_does_not_close_windows_mid_day(): void
    {
        $open = \App\Models\ServicePoint::where('is_open', true)->count();
        $this->getJson('/api/kiosk/departments')->assertOk(); // no day recorded yet (just deployed)
        $this->assertSame($open, \App\Models\ServicePoint::where('is_open', true)->count());
        $this->assertSame(today()->toDateString(), \App\Models\Setting::get(\App\Services\StaleTicketCloser::WINDOWS_CLOSED_ON));
    }

    public function test_it_runs_once_per_day(): void
    {
        $this->getJson('/api/kiosk/departments')->assertOk(); // today's check done
        $late = $this->ticket('waiting', 'yesterday 16:00'); // appears after the check (e.g. inserted by hand)

        $this->getJson('/api/kiosk/departments')->assertOk();
        $this->assertSame('waiting', $late->fresh()->status, 'no second sweep on the same day');

        $this->travel(1)->days();
        $this->getJson('/api/kiosk/departments')->assertOk();
        $this->assertSame('expired', $late->fresh()->status, 'the next day sweeps again');
    }

    public function test_a_window_left_serving_yesterday_starts_empty(): void
    {
        $jose = User::where('username', 'jreyes')->first(); // OPD Window 1
        $this->ticket('serving', 'yesterday 15:00', [
            'called_at' => now()->subDay()->setTime(15, 5),
            'service_point_id' => $jose->servicePoint->id,
        ]);
        Sanctum::actingAs($jose);

        $this->getJson('/api/staff/console')->assertOk()->assertJsonPath('current', null);
        $this->getJson('/api/board?dept=OPD')->assertOk()->assertJsonPath('departments.0.points.0.serving', null);
    }
}
