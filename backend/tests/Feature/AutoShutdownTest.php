<?php

namespace Tests\Feature;

use App\Models\Display;
use App\Models\User;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** Scheduled shutdown for TVs and kiosks: the PC's power helper asks /device/power-check every minute. */
class AutoShutdownTest extends TestCase
{
    use RefreshDatabase;

    private const MAC = 'F4:39:09:48:61:A5';

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
    }

    private function device(array $attrs = []): Display
    {
        return Display::create($attrs + [
            'name' => 'Information-TV', 'departments' => ['INF'], 'mac' => self::MAC,
            'auto_shutdown' => true, 'auto_shutdown_time' => '18:00', 'auto_shutdown_days' => [1, 2, 3, 4, 5, 6],
        ]);
    }

    /** The helper's check at a given time; returns whether it was told to shut down. */
    private function checkAt(string $when, string $mac = self::MAC): bool
    {
        $this->travelTo(Carbon::parse($when, config('app.timezone')));

        return $this->postJson('/api/device/power-check', ['mac' => $mac])->assertOk()->json('shutdown');
    }

    public function test_shuts_down_at_the_set_time_once(): void
    {
        $tv = $this->device();

        $this->assertFalse($this->checkAt('2026-10-07 17:59:00')); // Wednesday, a minute early
        $this->assertTrue($this->checkAt('2026-10-07 18:00:30'));
        $this->assertSame('Shut down by schedule (6:00 PM)', $tv->events()->first()->text);

        // Switched on again that evening: stays on.
        $this->assertFalse($this->checkAt('2026-10-07 18:05:00'));
        $this->assertFalse($this->checkAt('2026-10-07 19:00:00'));

        $this->assertTrue($this->checkAt('2026-10-08 18:01:00')); // next day again
        $this->assertSame(2, $tv->events()->where('type', 'shutdown')->count());
    }

    public function test_catch_up_window_and_days(): void
    {
        $this->device();

        $this->assertFalse($this->checkAt('2026-10-07 18:15:00'), 'after the 15-minute window');
        $this->assertFalse($this->checkAt('2026-10-11 18:00:00'), 'Sunday is not selected');
        $this->assertTrue($this->checkAt('2026-10-10 18:14:59'), 'Saturday, within the window');
    }

    public function test_off_switch_unknown_mac_and_dash_format(): void
    {
        $tv = $this->device(['auto_shutdown' => false]);
        $this->assertFalse($this->checkAt('2026-10-07 18:00:00'));

        $tv->update(['auto_shutdown' => true]);
        $this->assertFalse($this->checkAt('2026-10-07 18:00:00', 'AA:BB:CC:DD:EE:FF'));
        // Windows writes MACs with dashes and any case.
        $this->assertTrue($this->checkAt('2026-10-07 18:00:00', 'f4-39-09-48-61-a5'));

        $this->postJson('/api/device/power-check', ['mac' => 'nonsense'])->assertStatus(422);
    }

    public function test_a_later_time_set_the_same_day_runs_again(): void
    {
        $tv = $this->device();
        $this->assertTrue($this->checkAt('2026-10-07 18:00:00'));

        $tv->update(['auto_shutdown_time' => '19:00']);
        $this->assertTrue($this->checkAt('2026-10-07 19:00:00'));
    }

    public function test_helper_check_in_is_shown_to_admin(): void
    {
        $tv = $this->device();
        $this->assertFalse($tv->powerHelperRunning());

        $this->checkAt('2026-10-07 10:00:00');
        $this->assertTrue($tv->fresh()->powerHelperRunning());

        Sanctum::actingAs(User::where('username', 'msantos')->first());
        $row = collect($this->getJson('/api/displays')->assertOk()->json())->firstWhere('id', $tv->id);
        $this->assertTrue($row['power_helper_running']);
        $this->assertSame('18:00', $row['auto_shutdown_time']);
        $this->assertSame([1, 2, 3, 4, 5, 6], $row['auto_shutdown_days']);

        $this->travel(4)->minutes();
        $this->assertFalse($tv->fresh()->powerHelperRunning());
    }

    public function test_going_offline_after_a_scheduled_shutdown_is_not_an_alert(): void
    {
        $tv = $this->device(['last_seen_at' => Carbon::parse('2026-10-07 17:59:55'), 'last_state' => 'online']);
        $this->assertTrue($this->checkAt('2026-10-07 18:00:00'));
        $tv->update(['last_seen_at' => Carbon::parse('2026-10-07 18:02:05')]); // last heartbeat before Windows shut down

        $this->travelTo(Carbon::parse('2026-10-07 18:10:00', config('app.timezone')));
        Sanctum::actingAs(User::where('username', 'msantos')->first());
        $attention = collect($this->getJson('/api/dashboard')->assertOk()->json('attention'));
        $this->assertFalse($attention->contains('type', 'device'));
        $this->getJson('/api/displays')->assertOk(); // the Displays page notices it went offline
        $this->assertSame('Went offline (scheduled shutdown)', $tv->events()->where('type', 'offline')->first()->text);

        // Off without a scheduled shutdown is still an alert.
        $tv->update(['auto_shut_down_at' => null, 'last_state' => 'online']);
        $attention = collect($this->getJson('/api/dashboard')->json('attention'));
        $this->assertTrue($attention->contains('type', 'device'));
    }

    public function test_admin_needs_mac_time_and_days_to_switch_it_on(): void
    {
        $tv = $this->device(['auto_shutdown' => false, 'auto_shutdown_time' => null, 'auto_shutdown_days' => null]);
        Sanctum::actingAs(User::where('username', 'msantos')->first());

        $this->patchJson("/api/displays/{$tv->id}", ['auto_shutdown' => true])
            ->assertStatus(422)->assertJsonPath('errors.auto_shutdown_time.0', 'Enter a time like 18:00.');
        $this->patchJson("/api/displays/{$tv->id}", ['auto_shutdown' => true, 'auto_shutdown_time' => '18:00'])
            ->assertStatus(422)->assertJsonPath('errors.auto_shutdown_days.0', 'Choose at least one day.');
        $this->patchJson("/api/displays/{$tv->id}", ['auto_shutdown' => true, 'auto_shutdown_time' => '18:00', 'auto_shutdown_days' => [6, 1, 1], 'mac' => ''])
            ->assertStatus(422)->assertJsonPath('errors.mac.0', 'Auto shutdown needs the MAC address of this PC.');

        $this->patchJson("/api/displays/{$tv->id}", ['auto_shutdown' => true, 'auto_shutdown_time' => '18:00', 'auto_shutdown_days' => [6, 1, 1]])->assertOk();
        $this->assertSame([1, 6], $tv->fresh()->auto_shutdown_days);
    }
}
