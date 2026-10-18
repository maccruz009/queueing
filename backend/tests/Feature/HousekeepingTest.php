<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Display;
use App\Models\DisplayEvent;
use App\Models\DisplayPairing;
use App\Models\Ticket;
use App\Models\User;
use App\Services\DisplayMonitor;
use App\Services\Housekeeping;
use App\Services\StaleTicketCloser;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Tests\TestCase;

/** OPEN-ISSUES #11, #13/#32 and #28. */
class HousekeepingTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
    }

    /** #11: two status checks at the same moment (heartbeat + Admin page) log "Came online" once. */
    public function test_a_status_change_is_logged_once_even_when_checked_twice_at_once(): void
    {
        $display = Display::create(['name' => 'TV', 'departments' => 'ALL', 'last_state' => 'offline', 'last_seen_at' => now()->subHour()]);
        $display->forceFill(['last_seen_at' => now(), 'sound_started' => true])->save();

        // Both requests loaded the row while it still said "offline".
        $heartbeat = Display::find($display->id);
        $adminPage = Display::find($display->id);
        app(DisplayMonitor::class)->sync($heartbeat);
        app(DisplayMonitor::class)->sync($adminPage);

        $this->assertSame(['Came online'], $display->events()->pluck('text')->all());
        $this->assertSame('online', $display->fresh()->last_state);
        $this->assertSame('online', $adminPage->last_state);
    }

    /** #13/#32: nightly clean-up removes only what's expired or old. */
    public function test_nightly_cleanup(): void
    {
        $user = User::where('username', 'msantos')->first();
        $user->createToken('old', ['*'], now()->subDays(2));
        $user->createToken('just-expired', ['*'], now()->subHours(2));
        $user->createToken('valid', ['*'], now()->addHours(5));

        DisplayPairing::create(['code' => 'AAA111', 'poll_token_hash' => str_repeat('a', 64), 'expires_at' => now()->subHours(2)]);
        DisplayPairing::create(['code' => 'BBB222', 'poll_token_hash' => str_repeat('b', 64), 'expires_at' => now()->addMinutes(5)]);

        $tv = Display::create(['name' => 'TV', 'departments' => 'ALL']);
        $old = $tv->events()->create(['type' => 'online', 'text' => 'Came online', 'tone' => 'good']);
        $old->forceFill(['created_at' => now()->subDays(91)])->save();
        $tv->events()->create(['type' => 'online', 'text' => 'Came online', 'tone' => 'good']);

        $ticket = app(TicketIssuer::class)->issue(Department::where('code', 'OPD')->first(), 'regular', now()->subDays(400));

        $counts = app(Housekeeping::class)->run();

        $this->assertSame(['tokens' => 1, 'pairings' => 1, 'device_events' => 1], $counts);
        $this->assertEqualsCanonicalizing(['just-expired', 'valid'], $user->tokens()->pluck('name')->all());
        $this->assertSame(['BBB222'], DisplayPairing::query()->pluck('code')->all());
        $this->assertSame(1, DisplayEvent::query()->count());
        $this->assertTrue(Ticket::query()->whereKey($ticket->id)->exists(), 'tickets are history: never pruned');
    }

    public function test_scheduled_jobs(): void
    {
        $events = collect(app(Schedule::class)->events())->mapWithKeys(fn ($e) => [$e->description => $e->expression]);

        $this->assertSame('10 0 * * *', $events['housekeeping'] ?? null);
        $this->assertSame('1 0 * * *', $events['close-stale-tickets'] ?? null);
        $this->assertSame('* * * * *', $events['auto-wake'] ?? null);
    }

    /** #28: a failed midnight close is retried on the next request, and each close is logged. */
    public function test_a_failed_midnight_close_is_retried_and_logged(): void
    {
        $issued = app(TicketIssuer::class)->issue(Department::where('code', 'OPD')->first(), 'regular', now()->subDay());
        Cache::flush();
        $this->app->instance(StaleTicketCloser::class, new class extends StaleTicketCloser
        {
            public int $attempts = 0;

            public function close(): int
            {
                if (++$this->attempts === 1) {
                    throw new RuntimeException('database hiccup');
                }

                return parent::close();
            }
        });
        $closer = app(StaleTicketCloser::class);
        $log = Log::spy();
        $log->shouldReceive('channel')->andReturnSelf();

        try {
            $closer->closeOncePerDay();
        } catch (RuntimeException) {
            // the request that hit the hiccup fails; the day is not marked as done
        }
        $this->assertSame('waiting', $issued->fresh()->status);

        $closer->closeOncePerDay(); // next request: retried
        $this->assertSame('expired', $issued->fresh()->status);

        $closer->closeOncePerDay(); // done for today: no third attempt
        $this->assertSame(2, $closer->attempts);
        $log->shouldHaveReceived('channel')->with('housekeeping')->once();
        $log->shouldHaveReceived('info')->with('Closed 1 ticket(s) from earlier days (now expired)')->once();
    }
}
