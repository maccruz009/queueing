<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Display;
use App\Models\ServicePoint;
use App\Models\Setting;
use App\Services\StaleTicketCloser;
use App\Models\Ticket;
use App\Models\User;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * NOT part of the test suite: copied in by marketing/v2 Task 1, run once, deleted.
 * Builds a demo hospital in the in-memory test DB (seeders' fake staff and departments)
 * and writes the API answers the marketing video's screens are filled with
 * (storage/app/marketing-fixtures/*.json).
 */
class MarketingFixturesTest extends TestCase
{
    use RefreshDatabase;

    private string $out;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
        $this->out = storage_path('app/marketing-fixtures');
        @mkdir($this->out, 0777, true);
        $this->travelTo(today()->setTime(8, 10)); // the morning starts; the hero arrives ~9:40
    }

    private function save(string $name, array $json): void
    {
        $text = json_encode($json, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $text = preg_replace('/192\.168\.30\.(\d+)/', '192.168.1.2$1', $text); // never the hospital's network range
        file_put_contents("{$this->out}/{$name}.json", $text);
    }

    private function as(string $username): void
    {
        $this->app['auth']->forgetGuards();
        Sanctum::actingAs(User::where('username', $username)->first());
    }

    private function guest(): void
    {
        $this->app['auth']->forgetGuards();
    }

    /** A paired device created directly (as KioskDeviceTest does); returns its plain token. */
    private function device(string $kind, string $name, array|string $departments, string $ip): string
    {
        $token = Str::random(40);
        Display::create([
            'kind' => $kind, 'name' => $name, 'departments' => $departments, 'ip' => $ip,
            'token_hash' => hash('sha256', $token),
        ] + ($kind === 'kiosk' ? ['kiosk_settings' => Display::KIOSK_DEFAULTS] : []));

        return $token;
    }

    private function beat(string $token, array $extra = []): array
    {
        return $this->withHeader('X-Display-Token', $token)
            ->postJson('/api/device/heartbeat', ['sound_started' => true, 'board_version' => '2.0.0', 'chrome_flags' => true,
                'voice_name' => 'Microsoft Zira - English (United States)', 'uptime_sec' => 3 * 3600 + 1260] + $extra)->assertOk()->json();
    }

    /** Each morning staff press Open (the midnight reset closes every window). */
    private function openWindows(): void
    {
        Setting::put(StaleTicketCloser::WINDOWS_CLOSED_ON, today()->toDateString());
        ServicePoint::query()->whereNotNull('user_id')->update(['is_open' => true]);
    }

    /** Window staff by department (DepartmentSeeder). */
    private const STAFF = ['INF' => ['jbautista'], 'OPD' => ['jreyes', 'acruz'], 'CSH' => ['mvillanueva', 'lmendoza'], 'XRY' => ['pgarcia'], 'LAB' => ['gtan']];

    /** Patients per minute at each department (busy but under capacity: short, believable waits). */
    private const RATE = ['INF' => .07, 'OPD' => .17, 'CSH' => .14, 'XRY' => .04, 'LAB' => .08];

    /**
     * One morning, minute by minute: patients arrive at random through the morning; each window
     * calls the next patient as soon as it is free and serves for 4-11 minutes. Anyone still being
     * served at the end is marked Done.
     */
    private function simulate(string $from, string $until, float $busy, ?callable $tick = null): void
    {
        $issuer = app(TicketIssuer::class);
        [$h, $m] = explode(':', $from);
        $this->travelTo(today()->setTime((int) $h, (int) $m));
        $this->openWindows();
        $end = today()->setTimeFromTimeString($until);
        $busyUntil = []; // username => Carbon while serving
        while (now()->lt($end)) {
            foreach (self::RATE as $code => $rate) {
                $rush = now()->hour < 9 ? 1.6 : .6; // the morning rush, then quieter
                if (mt_rand() / mt_getrandmax() < $rate * $busy * $rush) {
                    $issuer->issue(Department::where('code', $code)->first(), mt_rand(1, 10) <= 3 ? (mt_rand(0, 1) ? 'senior' : 'pwd') : 'regular');
                }
            }
            foreach (self::STAFF as $code => $users) {
                foreach ($users as $user) {
                    if (isset($busyUntil[$user]) && now()->gte($busyUntil[$user])) {
                        $this->as($user);
                        $this->postJson('/api/staff/done')->assertOk();
                        unset($busyUntil[$user]);
                    }
                    if (! isset($busyUntil[$user]) && Ticket::where('department_id', Department::where('code', $code)->value('id'))
                        ->whereDate('issued_date', today())->where('status', 'waiting')->exists()) {
                        $this->as($user);
                        $this->postJson('/api/staff/call')->assertOk();
                        $busyUntil[$user] = now()->addMinutes(mt_rand(4, 11));
                    }
                }
            }
            $this->travel(1)->minutes();
            if ($tick) {
                $tick();
            }
        }
        foreach (array_keys($busyUntil) as $user) {
            $this->as($user);
            $this->postJson('/api/staff/done')->assertOk();
        }
    }

    public function test_write_marketing_fixtures(): void
    {
        $dept = fn (string $code) => Department::where('code', $code)->first();

        mt_srand(17);
        $base = today();
        // The past week, so Reports has a history to chart.
        foreach ([6 => 1.0, 5 => 1.15, 4 => .9, 3 => 1.2, 2 => 1.05, 1 => 1.25] as $ago => $busy) {
            $this->travelTo($base->copy()->subDays($ago));
            $this->simulate('07:30', '11:30', $busy);
        }
        // Today, up to the moment the hero patient arrives.
        $this->travelTo($base->copy());
        // The last 16 minutes are also kept as Patient Flow snapshots (flow-00 … flow-16): played one per
        // poll, the Flow screen animates people arriving, being called and served.
        $n = 0;
        $this->simulate('07:30', '09:56', 1.1, function () use (&$n) {
            if (now()->format('H:i') >= '09:40') {
                $this->guest();
                $this->save(sprintf('flow-%02d', $n++), $this->getJson('/api/flow')->assertOk()->json());
            }
        });

        // Devices: 4 TVs + 1 kiosk, all online.
        $tokens = [];
        foreach ([['display', 'Information TV', ['INF'], '192.168.30.31'], ['display', 'Laboratory TV', ['LAB'], '192.168.30.32'],
                  ['display', 'Cashier TV', ['CSH'], '192.168.30.33'], ['display', 'OPD TV', ['OPD'], '192.168.30.34'],
                  ['kiosk', 'Lobby Kiosk', 'ALL', '192.168.30.35']] as [$kind, $name, $depts, $ip]) {
            $tokens[$name] = $this->device($kind, $name, $depts, $ip);
            $this->beat($tokens[$name]);
        }
        $this->guest();
        $this->save('heartbeat-board', $this->beat($tokens['Laboratory TV']));
        $this->save('heartbeat-kiosk', $this->beat($tokens['Lobby Kiosk']));

        // Kiosk: the hero patient, senior, Laboratory.
        $this->guest();
        $this->save('kiosk-departments', $this->getJson('/api/kiosk/departments')->assertOk()->json());
        $ticket = $this->withHeader('X-Display-Token', $tokens['Lobby Kiosk'])
            ->postJson('/api/kiosk/tickets', ['department_id' => $dept('LAB')->id, 'patient_type' => 'senior'])->assertCreated()->json();
        $this->assertStringStartsWith('P-', $ticket['number'] ?? $ticket['ticket']['number']);
        $this->save('kiosk-ticket', $ticket);
        $this->beat($tokens['Lobby Kiosk'], ['printed_ticket_ids' => [$ticket['id']]]); // the kiosk reports it printed
        $this->guest();
        $this->save('board-idle', $this->getJson('/api/board?departments=LAB')->assertOk()->json());

        // Staff at Laboratory Window 1 (Grace Tan) calls the hero patient.
        $this->as('gtan');
        $this->save('staff-ready', $this->getJson('/api/staff/console')->assertOk()->json());
        $hero = Ticket::latest('id')->first();
        $this->save('staff-serving', $this->postJson('/api/staff/call', ['ticket_id' => $hero->id])->assertOk()->json());
        $this->guest();
        $this->save('board-called', $this->getJson('/api/board?departments=LAB')->assertOk()->json());
        $this->as('gtan');
        $this->save('staff-transferred', $this->postJson('/api/staff/transfer', ['department_id' => $dept('CSH')->id])->assertOk()->json());
        $this->save('staff-done-tab', $this->getJson('/api/staff/console')->assertOk()->json());

        // Admin screens.
        $this->as('msantos');
        $this->save('dashboard', $this->getJson('/api/dashboard')->assertOk()->json());
        $this->save('reports-summary', $this->getJson('/api/reports/summary?from='.today()->subDays(6)->toDateString().'&to='.today()->toDateString().'')->assertOk()->json());
        $this->save('departments', $this->getJson('/api/departments')->assertOk()->json());
        $this->save('displays', $this->getJson('/api/displays')->assertOk()->json());
        $this->save('displays-kiosk', $this->getJson('/api/displays?kind=kiosk')->assertOk()->json());
        $this->save('playlists', $this->getJson('/api/playlists')->assertOk()->json());
        $this->guest();
        $this->save('flow', $this->getJson('/api/flow')->assertOk()->json());

        $this->assertCount(34, glob("{$this->out}/*.json"));
    }
}
