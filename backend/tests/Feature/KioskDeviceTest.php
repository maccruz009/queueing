<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Display;
use App\Models\Ticket;
use App\Models\User;
use App\Services\TicketIssuer;
use App\Services\WakeOnLan;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** Kiosks are displays with kind = 'kiosk' (Admin → Kiosks). */
class KioskDeviceTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
    }

    /** A paired kiosk created directly; returns [Display, plain token]. */
    private function kiosk(array $attrs = []): array
    {
        $token = Str::random(64);
        $kiosk = Display::create($attrs + [
            'kind' => 'kiosk', 'name' => 'Lobby Kiosk', 'departments' => 'ALL',
            'kiosk_settings' => Display::KIOSK_DEFAULTS, 'token_hash' => hash('sha256', $token),
            'checklist' => array_fill_keys(Display::KIOSK_CHECKLIST, false), 'last_state' => 'offline',
        ]);

        return [$kiosk, $token];
    }

    public function test_kiosks_have_defaults_and_no_sound_state(): void
    {
        [$kiosk] = $this->kiosk(['kiosk_settings' => ['return_sec' => 30, 'bogus' => 1]]);
        $kiosk->forceFill(['last_seen_at' => now(), 'sound_started' => false])->save();

        $this->assertSame('online', $kiosk->fresh()->status(), 'kiosks never report "no-sound"');
        $this->assertSame(['print' => true, 'return_sec' => 30, 'show_ahead' => true, 'one_button' => false], $kiosk->kioskSettings());
        $this->assertContains('printer', $kiosk->checklistKeys());
        $this->assertTrue($kiosk->offers('OPD'));

        $tv = Display::create(['name' => 'TV', 'departments' => ['OPD'], 'last_seen_at' => now(), 'sound_started' => false]);
        $this->assertSame('display', $tv->fresh()->kind);
        $this->assertSame('no-sound', $tv->fresh()->status(), 'displays unchanged');
        $this->assertFalse($tv->offers('LAB'));
        $this->assertNotContains('printer', $tv->checklistKeys());
    }

    private function beat(string $token, array $data = []): \Illuminate\Testing\TestResponse
    {
        return $this->withHeader('X-Display-Token', $token)->postJson('/api/device/heartbeat', $data);
    }

    public function test_kiosk_pairing_and_heartbeat_settings(): void
    {
        $req = $this->postJson('/api/device/pair', ['kind' => 'kiosk', 'hostname' => 'KIOSK-1'])->assertCreated();
        $this->assertSame('kiosk', \App\Models\DisplayPairing::where('code', $req['code'])->value('kind'));
        $this->postJson('/api/device/pair', ['kind' => 'toaster'])->assertStatus(422);

        [$kiosk, $token] = $this->kiosk(['departments' => ['OPD', 'LAB'], 'kiosk_settings' => ['print' => false, 'return_sec' => 20]]);
        $this->beat($token, ['chrome_flags' => true])->assertOk()   // no sound_started needed
            ->assertJsonPath('display.kind', 'kiosk')
            ->assertJsonPath('settings', ['departments' => ['OPD', 'LAB'], 'print' => false, 'return_sec' => 20, 'show_ahead' => true, 'one_button' => false]);

        // TV displays still require sound_started.
        $tvToken = Str::random(64);
        Display::create(['name' => 'TV', 'departments' => ['OPD'], 'token_hash' => hash('sha256', $tvToken)]);
        $this->beat($tvToken, [])->assertStatus(422);
    }

    public function test_print_reports_only_count_this_kiosks_tickets(): void
    {
        [$kiosk, $token] = $this->kiosk();
        [$other] = $this->kiosk(['name' => 'Other']);
        $opd = Department::where('code', 'OPD')->first();
        $mine = app(TicketIssuer::class)->issue($opd, 'regular', null, $kiosk->id);
        $theirs = app(TicketIssuer::class)->issue($opd, 'regular', null, $other->id);

        $this->beat($token, ['printed_ticket_ids' => [$theirs->id]])->assertOk();
        $this->assertNull($kiosk->fresh()->last_print_at, "another kiosk's ticket is ignored");

        $this->beat($token, ['printed_ticket_ids' => ['abc']])->assertStatus(422);
        $this->beat($token, ['printed_ticket_ids' => range(1, 51)])->assertStatus(422);

        $this->beat($token, ['printed_ticket_ids' => [$mine->id]])->assertOk();
        $this->assertNotNull($kiosk->fresh()->last_print_at);
    }

    public function test_managed_kiosk_tickets_are_tagged(): void
    {
        [$kiosk, $token] = $this->kiosk(['departments' => ['OPD']]);
        $opd = Department::where('code', 'OPD')->first();

        $id = $this->withHeader('X-Display-Token', $token)
            ->postJson('/api/kiosk/tickets', ['department_id' => $opd->id, 'patient_type' => 'regular'])
            ->assertCreated()->json('id');
        $this->assertSame($kiosk->id, Ticket::find($id)->kiosk_id);
    }

    public function test_department_not_offered_is_refused_with_a_clear_message(): void
    {
        [, $token] = $this->kiosk(['departments' => ['OPD']]);
        $lab = Department::where('code', 'LAB')->first();

        $this->withHeader('X-Display-Token', $token)
            ->postJson('/api/kiosk/tickets', ['department_id' => $lab->id, 'patient_type' => 'regular'])
            ->assertStatus(422)->assertJsonPath('errors.department_id.0', "This kiosk doesn't offer that department.");
        $this->assertSame(0, Ticket::count());
    }

    public function test_one_button_kiosk_issues_regular_tickets_only(): void
    {
        [, $token] = $this->kiosk(['departments' => ['CSH'], 'kiosk_settings' => ['one_button' => true] + Display::KIOSK_DEFAULTS]);
        $csh = Department::where('code', 'CSH')->first();
        $this->beat($token)->assertOk()->assertJsonPath('settings.one_button', true);

        foreach (['senior', 'pwd'] as $type) {
            $this->withHeader('X-Display-Token', $token)
                ->postJson('/api/kiosk/tickets', ['department_id' => $csh->id, 'patient_type' => $type])
                ->assertStatus(422)->assertJsonPath('errors.patient_type.0', 'This kiosk issues Regular tickets only.');
        }
        $this->assertSame(0, Ticket::count());

        $this->withHeader('X-Display-Token', $token)
            ->postJson('/api/kiosk/tickets', ['department_id' => $csh->id, 'patient_type' => 'regular'])
            ->assertCreated()->assertJsonPath('lane', 'regular');
    }

    public function test_one_button_kiosk_needs_exactly_one_department(): void
    {
        [$kiosk] = $this->kiosk();
        $this->admin();

        $this->patchJson("/api/displays/{$kiosk->id}", ['kiosk_settings' => ['one_button' => true]])
            ->assertStatus(422)->assertJsonPath('errors.departments.0', 'A one-button kiosk must offer exactly one department.');
        $this->patchJson("/api/displays/{$kiosk->id}", ['departments' => ['CSH', 'LAB'], 'kiosk_settings' => ['one_button' => true]])
            ->assertStatus(422);
        $this->patchJson("/api/displays/{$kiosk->id}", ['departments' => ['CSH'], 'kiosk_settings' => ['one_button' => true]])
            ->assertOk()->assertJsonPath('kiosk_settings.one_button', true);
        // Adding a second department while it is on is refused too.
        $this->patchJson("/api/displays/{$kiosk->id}", ['departments' => ['CSH', 'LAB']])->assertStatus(422);
        $this->patchJson("/api/displays/{$kiosk->id}", ['departments' => 'ALL', 'kiosk_settings' => ['one_button' => false]])->assertOk();
    }

    public function test_url_mode_and_foreign_tokens_still_issue_tickets(): void
    {
        $opd = Department::where('code', 'OPD')->first();
        $tvToken = Str::random(64);
        Display::create(['name' => 'TV', 'departments' => ['LAB'], 'token_hash' => hash('sha256', $tvToken)]);

        foreach (['', 'not-a-real-token', $tvToken] as $token) {
            $req = $token === '' ? $this : $this->withHeader('X-Display-Token', $token);
            $id = $req->postJson('/api/kiosk/tickets', ['department_id' => $opd->id, 'patient_type' => 'regular'])
                ->assertCreated()->json('id');
            $this->assertNull(Ticket::find($id)->kiosk_id);
        }
    }

    private function admin(): void
    {
        Sanctum::actingAs(User::where('username', 'msantos')->first());
    }

    public function test_lists_are_separate_and_codes_match_their_kind(): void
    {
        $tvReq = $this->postJson('/api/device/pair', ['hostname' => 'TV-1'])->json();
        $kReq = $this->postJson('/api/device/pair', ['kind' => 'kiosk', 'hostname' => 'KIOSK-1'])->json();
        $this->admin();

        $this->getJson('/api/displays/pairing/'.$tvReq['code'].'?kind=kiosk')->assertStatus(422)
            ->assertJsonPath('errors.code.0', 'That code is for a TV display. Add it in Displays.');
        $this->getJson('/api/displays/pairing/'.$kReq['code'])->assertStatus(422)
            ->assertJsonPath('errors.code.0', 'That code is for a kiosk. Add it in Kiosks.');
        $this->getJson('/api/displays/pairing/'.$kReq['code'].'?kind=kiosk')->assertOk()->assertJsonPath('hostname', 'KIOSK-1');

        $id = $this->postJson('/api/displays', [
            'kind' => 'kiosk', 'code' => $kReq['code'], 'name' => 'Lobby Kiosk', 'departments' => ['OPD'],
            'kiosk_settings' => ['return_sec' => 20], 'voice_rate' => 1.2,   // TV-only field ignored for kiosks
        ])->assertCreated()->assertJsonPath('kind', 'kiosk')
            ->assertJsonPath('kiosk_settings', ['print' => true, 'return_sec' => 20, 'show_ahead' => true, 'one_button' => false])
            ->assertJsonPath('checklist.printer', false)->json('id');
        $this->getJson('/api/device/pair/'.$kReq['poll_token'])->assertJsonPath('paired', true);
        $this->assertSame(0.9, Display::find($id)->voice_rate, 'voice_rate was not applied to the kiosk');

        $this->getJson('/api/displays')->assertJsonCount(0);
        $this->getJson('/api/displays?kind=kiosk')->assertJsonCount(1)->assertJsonPath('0.id', $id);

        // A fresh (unclaimed) kiosk code can't become a TV display.
        $this->app['auth']->forgetGuards();
        $k2 = $this->postJson('/api/device/pair', ['kind' => 'kiosk'])->json();
        $this->admin();
        $this->postJson('/api/displays', ['kind' => 'display', 'code' => $k2['code'], 'name' => 'x', 'departments' => ['OPD']])
            ->assertStatus(422)->assertJsonPath('errors.code.0', 'That code is for a kiosk. Add it in Kiosks.');
    }

    public function test_pair_again_checks_the_kind(): void
    {
        [$kiosk, $token] = $this->kiosk();
        $tvReq = $this->postJson('/api/device/pair')->json();
        $this->admin();

        $this->postJson("/api/displays/{$kiosk->id}/pair", ['code' => $tvReq['code']])->assertStatus(422)
            ->assertJsonPath('errors.code.0', 'That code is for a TV display. Add it in Displays.');
        $this->app['auth']->forgetGuards();
        $this->beat($token, [])->assertOk(); // old token still works
    }

    public function test_kiosk_settings_update_merges_and_bumps_the_version(): void
    {
        [$kiosk, $token] = $this->kiosk();
        $v1 = $this->beat($token)->json('settings_version');
        $this->admin();

        $this->patchJson("/api/displays/{$kiosk->id}", ['kiosk_settings' => ['return_sec' => 70]])->assertStatus(422);
        $this->patchJson("/api/displays/{$kiosk->id}", ['kiosk_settings' => ['print' => false]])->assertOk()
            ->assertJsonPath('kiosk_settings', ['print' => false, 'return_sec' => 15, 'show_ahead' => true, 'one_button' => false]);

        $this->app['auth']->forgetGuards();
        $res = $this->beat($token);
        $this->assertSame($v1 + 1, $res->json('settings_version'));
        $res->assertJsonPath('settings.print', false);
    }

    public function test_attention_and_tickets_today(): void
    {
        [$kiosk, $token] = $this->kiosk();
        $this->beat($token, ['chrome_flags' => false]);
        $this->admin();
        $this->getJson('/api/displays?kind=kiosk')->assertJsonPath('0.attention', ['launcher']);

        $this->app['auth']->forgetGuards();
        $this->beat($token, ['chrome_flags' => true]);
        app(TicketIssuer::class)->issue(Department::where('code', 'OPD')->first(), 'regular', null, $kiosk->id);
        $this->travel(61)->seconds();
        $this->beat($token, ['chrome_flags' => true]);
        $this->admin();
        $this->getJson('/api/displays?kind=kiosk')->assertJsonPath('0.attention', ['print'])->assertJsonPath('0.tickets_today', 1);

        $this->app['auth']->forgetGuards();
        $this->beat($token, ['chrome_flags' => true, 'printed_ticket_ids' => [Ticket::first()->id]]);
        $this->admin();
        $this->getJson('/api/displays?kind=kiosk')->assertJsonPath('0.attention', []);
    }

    public function test_reload_is_logged_with_the_right_wording(): void
    {
        [$kiosk, $token] = $this->kiosk();
        $this->beat($token); // live, so commands are accepted
        $this->admin();

        $this->postJson("/api/displays/{$kiosk->id}/command", ['action' => 'reload'])->assertOk();
        $this->assertContains('Kiosk reloaded by Maria Santos', array_column($this->getJson("/api/displays/{$kiosk->id}/events")->json(), 'text'));
    }

    public function test_wake_offline_only_wakes_its_kind(): void
    {
        $this->kiosk(['mac' => '02:00:00:00:00:0A']);
        Display::create(['name' => 'TV', 'departments' => ['OPD'], 'mac' => '02:00:00:00:00:0B']);
        $sent = [];
        $this->app->instance(WakeOnLan::class, new class($sent) extends WakeOnLan
        {
            public function __construct(public array &$sent) {}

            public function send(string $mac, ?string $ip = null): array
            {
                $this->sent[] = $mac;

                return ['x'];
            }
        });
        $this->admin();

        $this->postJson('/api/displays/wake-offline?kind=kiosk')->assertOk()->assertJsonPath('woken', ['Lobby Kiosk']);
        $this->assertSame(['02:00:00:00:00:0A'], $sent);
    }
}
