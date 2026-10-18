<?php

namespace Tests\Feature;

use App\Models\Display;
use App\Models\User;
use App\Services\AutoWaker;
use App\Services\WakeOnLan;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** Scheduled Wake-on-LAN for TVs and kiosks (drawer → PC & remote → Auto wake). */
class AutoWakeTest extends TestCase
{
    use RefreshDatabase;

    private array $sent = [];

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
        $sent = &$this->sent;
        $this->app->instance(WakeOnLan::class, new class($sent) extends WakeOnLan
        {
            public function __construct(public array &$sent) {}

            public function send(string $mac, ?string $ip = null): array
            {
                $this->sent[] = $mac;

                return ['x'];
            }
        });
    }

    private function device(array $attrs = []): Display
    {
        return Display::create($attrs + [
            'name' => 'Lobby Kiosk', 'kind' => 'kiosk', 'departments' => 'ALL', 'mac' => '6C:2B:59:EE:3A:9B',
            'auto_wake' => true, 'auto_wake_time' => '05:30', 'auto_wake_days' => [1, 2, 3, 4, 5, 6],
            'last_state' => 'offline',
        ]);
    }

    private function at(string $when): void
    {
        $this->travelTo(Carbon::parse($when, config('app.timezone')));
        app(AutoWaker::class)->run();
    }

    public function test_wakes_at_the_set_time_once(): void
    {
        $kiosk = $this->device();

        $this->at('2026-10-07 05:29:00'); // Wednesday, a minute early
        $this->assertSame([], $this->sent);

        $this->at('2026-10-07 05:30:05');
        $this->assertSame(['6C:2B:59:EE:3A:9B'], $this->sent);
        $kiosk->refresh();
        $this->assertSame('waking', $kiosk->status());
        $this->assertSame('Woken by schedule', $kiosk->events()->first()->text);

        $this->at('2026-10-07 05:31:00'); // not twice in a day
        $this->assertCount(1, $this->sent);

        $this->at('2026-10-08 05:30:00'); // next day again
        $this->assertCount(2, $this->sent);
    }

    public function test_skips_unselected_days_online_devices_and_missing_mac(): void
    {
        $this->device(['name' => 'Sunday off']);                                     // Sun not selected
        $this->device(['name' => 'No MAC', 'mac' => null, 'auto_wake_days' => [7]]);
        $this->device(['name' => 'Already on', 'auto_wake_days' => [7], 'last_seen_at' => Carbon::parse('2026-10-04 05:29:50', config('app.timezone'))]);
        $this->device(['name' => 'Switched off', 'auto_wake' => false, 'auto_wake_days' => [7]]);

        $this->at('2026-10-04 05:30:00'); // Sunday
        $this->assertSame([], $this->sent);
    }

    public function test_an_already_on_device_gets_an_activity_entry_once(): void
    {
        // The schedule ran but there was nothing to wake: say so in Activity (once a day).
        $kiosk = $this->device(['last_seen_at' => Carbon::parse('2026-10-07 05:29:55', config('app.timezone'))]);

        $this->at('2026-10-07 05:30:00');
        $this->assertSame([], $this->sent);
        $this->assertSame(['Already on at auto wake time (5:30 AM), no wake needed'], $kiosk->events()->pluck('text')->all());

        $this->at('2026-10-07 05:31:00'); // not repeated
        $this->assertCount(1, $kiosk->events()->get());
    }

    public function test_catches_up_within_15_minutes_but_not_later(): void
    {
        $this->device(['name' => 'A', 'mac' => '02:00:00:00:00:0A']);
        $this->at('2026-10-07 05:44:00');
        $this->assertSame(['02:00:00:00:00:0A'], $this->sent);

        $this->device(['name' => 'B', 'mac' => '02:00:00:00:00:0B']);
        $this->at('2026-10-07 05:46:00'); // too late for B today: no surprise wakes mid-morning
        $this->assertSame(['02:00:00:00:00:0A'], $this->sent);
    }

    public function test_tv_displays_wake_too(): void
    {
        $this->device(['name' => 'Information-TV', 'kind' => 'display', 'departments' => ['INF'], 'mac' => 'F4:39:09:48:61:A5', 'auto_wake_time' => '06:00']);
        $this->at('2026-10-07 06:00:30');
        $this->assertSame(['F4:39:09:48:61:A5'], $this->sent);
    }

    public function test_admin_sets_auto_wake_and_it_is_validated(): void
    {
        $kiosk = $this->device(['auto_wake' => false, 'auto_wake_time' => null, 'auto_wake_days' => null]);
        Sanctum::actingAs(User::where('username', 'msantos')->first());

        $this->patchJson("/api/displays/{$kiosk->id}", ['auto_wake' => true, 'auto_wake_time' => '25:00', 'auto_wake_days' => [1]])
            ->assertStatus(422)->assertJsonPath('errors.auto_wake_time.0', 'Enter a time like 05:30.');
        $this->patchJson("/api/displays/{$kiosk->id}", ['auto_wake' => true, 'auto_wake_time' => '05:30', 'auto_wake_days' => [8]])
            ->assertStatus(422);
        $this->patchJson("/api/displays/{$kiosk->id}", ['auto_wake' => true, 'auto_wake_time' => '05:30', 'auto_wake_days' => []])
            ->assertStatus(422)->assertJsonPath('errors.auto_wake_days.0', 'Choose at least one day.');

        $this->patchJson("/api/displays/{$kiosk->id}", ['auto_wake' => true, 'auto_wake_time' => '05:30', 'auto_wake_days' => [6, 1, 1, 3]])
            ->assertOk()
            ->assertJsonPath('auto_wake', true)
            ->assertJsonPath('auto_wake_time', '05:30')
            ->assertJsonPath('auto_wake_days', [1, 3, 6]); // sorted, no duplicates

        $this->patchJson("/api/displays/{$kiosk->id}", ['auto_wake' => false])->assertOk()->assertJsonPath('auto_wake', false);

        $kiosk->forceFill(['mac' => null])->save();
        $this->patchJson("/api/displays/{$kiosk->id}", ['auto_wake' => true])
            ->assertStatus(422)->assertJsonPath('errors.mac.0', 'Auto wake needs the MAC address of this PC.');
    }

    public function test_devices_without_a_mac_are_skipped_quietly(): void
    {
        $this->device(['name' => 'No MAC', 'mac' => null]);
        Log::spy();
        $this->at('2026-10-07 05:30:00');
        Log::shouldNotHaveReceived('warning');
    }

    public function test_a_new_time_can_run_again_the_same_day(): void
    {
        $kiosk = $this->device();
        $this->at('2026-10-07 05:30:00');
        $this->assertCount(1, $this->sent);

        Sanctum::actingAs(User::where('username', 'msantos')->first());
        $this->patchJson("/api/displays/{$kiosk->id}", ['auto_wake_time' => '07:00'])->assertOk();
        $this->patchJson("/api/displays/{$kiosk->id}", ['auto_wake' => true])->assertOk(); // keeps the saved time and days

        $this->at('2026-10-07 07:00:00');
        $this->assertCount(2, $this->sent);
    }

    public function test_the_scheduler_runs_it_every_minute(): void
    {
        $events = collect(app(Schedule::class)->events());
        $auto = $events->first(fn ($e) => $e->description === 'auto-wake');
        $this->assertNotNull($auto, 'auto-wake is scheduled');
        $this->assertSame('* * * * *', $auto->expression);
    }
}
