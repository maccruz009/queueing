<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Display;
use App\Models\User;
use App\Services\QueueDesk;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** Dashboard → "Needs attention": problems an admin should act on now. */
class DashboardAttentionTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
        $this->travelTo(Carbon::parse('2026-10-07 14:00', config('app.timezone')));
        Sanctum::actingAs(User::where('username', 'msantos')->first());
    }

    private function attention(): array
    {
        return $this->getJson('/api/dashboard')->assertOk()->json('attention');
    }

    public function test_nothing_to_report(): void
    {
        // Devices that simply haven't been on today (e.g. overnight) are not a problem.
        Display::create(['name' => 'Lobby TV', 'departments' => 'ALL', 'last_seen_at' => now()->subDay(), 'last_state' => 'offline']);

        $this->assertSame([], $this->attention());
    }

    public function test_long_serving_ticket(): void
    {
        $csh = Department::where('code', 'CSH')->first();
        $staff = User::where('username', 'mvillanueva')->first();
        app(TicketIssuer::class)->issue($csh, 'regular', now()->subMinutes(50));
        $this->travelTo(now()->subMinutes(45));
        app(QueueDesk::class)->call($staff->servicePoint, $staff);
        $this->travelBack();
        $this->travelTo(Carbon::parse('2026-10-07 14:00', config('app.timezone')));

        $this->assertSame([[
            'type' => 'long_serving', 'tone' => 'warn', 'icon' => 'timer',
            'text' => 'R-001 has been serving for 45 min',
            'sub' => 'Cashier · Counter 1 · Mark Villanueva',
        ]], $this->attention());
    }

    public function test_waiting_with_no_open_window(): void
    {
        $opd = Department::where('code', 'OPD')->first();
        $opd->servicePoints()->update(['is_open' => false]);
        app(TicketIssuer::class)->issue($opd, 'regular');
        app(TicketIssuer::class)->issue($opd, 'senior');

        $this->assertSame([[
            'type' => 'no_open_window', 'tone' => 'warn', 'icon' => 'door_front',
            'text' => '2 waiting at OPD',
            'sub' => 'No window is open',
        ]], $this->attention());
    }

    public function test_devices_that_went_offline_today_or_did_not_wake(): void
    {
        Display::create(['name' => 'Information-TV', 'departments' => 'ALL', 'last_seen_at' => now()->subHours(2), 'last_state' => 'offline']);
        Display::create(['name' => 'Lobby Kiosk', 'kind' => 'kiosk', 'departments' => 'ALL', 'last_seen_at' => now()->subDay(),
            'wake_sent_at' => now()->subMinutes(10), 'last_state' => 'failed']);
        Display::create(['name' => 'OPD TV', 'departments' => 'ALL', 'last_seen_at' => now()->subSeconds(5), 'sound_started' => true]);

        $this->assertSame([
            ['type' => 'device', 'tone' => 'bad', 'icon' => 'tv_off', 'text' => 'Information-TV went offline', 'sub' => 'TV · last seen 12:00 PM'],
            ['type' => 'device', 'tone' => 'bad', 'icon' => 'tv_off', 'text' => "Lobby Kiosk didn't wake up", 'sub' => 'Kiosk · Wake sent 1:50 PM'],
        ], $this->attention());
    }

    public function test_chart_hours_stretch_to_include_early_and_late_tickets(): void
    {
        $inf = Department::where('code', 'INF')->first();
        app(TicketIssuer::class)->issue($inf, 'regular', now()->setTime(5, 40));
        app(TicketIssuer::class)->issue($inf, 'regular', now()->setTime(19, 10));

        $hours = $this->getJson('/api/dashboard')->json('hours');
        $this->assertSame(5, $hours[0]['hour']);
        $this->assertSame('5AM', $hours[0]['label']);
        $this->assertSame(19, end($hours)['hour']);
        $this->assertSame(1, $hours[0]['count']);
    }
}
