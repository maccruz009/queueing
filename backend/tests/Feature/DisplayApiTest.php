<?php

namespace Tests\Feature;

use App\Models\Display;
use App\Models\Media;
use App\Models\User;
use App\Services\WakeOnLan;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\File;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class DisplayApiTest extends TestCase
{
    use RefreshDatabase;

    private string $mediaRoot;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
        $this->mediaRoot = storage_path('framework/testing/media');
        config(['displays.media_root' => $this->mediaRoot]);
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->mediaRoot);
        parent::tearDown();
    }

    private function admin(): User
    {
        $u = User::where('username', 'msantos')->first();
        Sanctum::actingAs($u);

        return $u;
    }

    /** Full pairing handshake; returns [display id, device token]. */
    private function pair(array $extra = []): array
    {
        $req = $this->postJson('/api/device/pair', ['hostname' => 'MMG-TV-OPD'])->assertCreated();
        $this->admin();
        $this->getJson('/api/displays/pairing/'.substr($req['code'], 0, 3).'-'.substr($req['code'], 3))
            ->assertOk()->assertJsonPath('hostname', 'MMG-TV-OPD');
        $id = $this->postJson('/api/displays', $extra + [
            'code' => $req['code'], 'name' => 'TV – OPD Lobby', 'departments' => ['OPD'], 'hostname' => 'MMG-TV-OPD', 'ip' => '192.168.30.61',
        ])->assertCreated()->json('id');

        $poll = $this->getJson('/api/device/pair/'.$req['poll_token'])->assertOk()->assertJsonPath('paired', true);
        $this->getJson('/api/device/pair/'.$req['poll_token'])->assertStatus(410); // token handed over once

        return [$id, $poll['token']];
    }

    private function beat(string $token, array $data = []): \Illuminate\Testing\TestResponse
    {
        return $this->withHeader('X-Display-Token', $token)
            ->postJson('/api/device/heartbeat', $data + ['sound_started' => true, 'board_version' => '2.0.0']);
    }

    public function test_pairing_handshake_and_heartbeat(): void
    {
        [$id, $token] = $this->pair();

        $this->getJson('/api/displays')->assertJsonPath('0.status', 'offline')->assertJsonPath('0.paired', true);

        $this->beat($token, ['sound_started' => false, 'voice_name' => 'Microsoft Zira'])
            ->assertOk()
            ->assertJsonPath('display.id', $id)
            ->assertJsonPath('settings.departments', ['OPD'])
            ->assertJsonPath('commands', []);
        $this->getJson('/api/displays')->assertJsonPath('0.status', 'no-sound')->assertJsonPath('0.voice_name', 'Microsoft Zira');

        $this->beat($token);
        $this->getJson('/api/displays')->assertJsonPath('0.status', 'online');
        $events = array_column($this->getJson("/api/displays/{$id}/events")->json(), 'text');
        $this->assertContains('Came online', $events);
        $this->assertContains('Sound started', $events);
        $this->assertContains('Paired by Maria Santos', $events);

        $this->withHeader('X-Display-Token', 'nope')->postJson('/api/device/heartbeat', ['sound_started' => true])->assertStatus(401);
    }

    public function test_bad_and_expired_pairing_codes(): void
    {
        $this->admin();
        $this->getJson('/api/displays/pairing/ZZZ-ZZZ')->assertStatus(422);

        $req = $this->postJson('/api/device/pair')->assertCreated();
        $this->travel(31)->minutes();
        $this->getJson('/api/displays/pairing/'.$req['code'])->assertStatus(422);
        $this->getJson('/api/device/pair/'.$req['poll_token'])->assertStatus(410);
    }

    public function test_status_goes_stale_offline_and_tracks_wake(): void
    {
        [$id, $token] = $this->pair(['mac' => '3c-7c-3f-12-ab-9e']);
        $this->beat($token);

        $this->travel(40)->seconds();
        $this->getJson('/api/displays')->assertJsonPath('0.status', 'stale');
        $this->travel(2)->minutes();
        $this->getJson('/api/displays')->assertJsonPath('0.status', 'offline');

        $sent = [];
        $this->app->instance(WakeOnLan::class, new class($sent) extends WakeOnLan
        {
            public function __construct(public array &$sent) {}

            public function send(string $mac, ?string $ip = null): array
            {
                $this->sent[] = [$mac, $ip];

                return ['x'];
            }
        });

        $this->postJson("/api/displays/{$id}/wake")->assertOk()->assertJsonPath('status', 'waking');
        $this->assertSame([['3C:7C:3F:12:AB:9E', '192.168.30.61']], $sent);

        // Real PCs take 2+ minutes from the magic packet to a running board (the kiosk PC
        // powered on 2 min 14 s after Wake on 2026-09-30), so "waking" lasts 5 minutes.
        $this->travel(150)->seconds();
        $this->getJson('/api/displays')->assertJsonPath('0.status', 'waking');
        $this->travel(160)->seconds(); // 310 s after Wake
        $this->getJson('/api/displays')->assertJsonPath('0.status', 'failed');
        $this->assertContains("Didn't wake up", array_column($this->getJson("/api/displays/{$id}/events")->json(), 'text'));

        $this->beat($token); // it came up after all
        $this->getJson('/api/displays')->assertJsonPath('0.status', 'online');
    }

    public function test_wake_needs_a_mac_and_commands_need_a_live_board(): void
    {
        [$id, $token] = $this->pair();

        $this->postJson("/api/displays/{$id}/wake")->assertStatus(422)->assertJsonPath('errors.mac.0', 'Add the MAC address of TV – OPD Lobby to use Wake.');
        $this->postJson("/api/displays/{$id}/command", ['action' => 'reload'])->assertStatus(422);

        $this->beat($token);
        $this->postJson("/api/displays/{$id}/command", ['action' => 'identify'])->assertOk();
        $this->postJson("/api/displays/{$id}/command", ['action' => 'reload'])->assertOk();
        $this->beat($token)->assertJsonPath('commands', ['identify', 'reload']);
        $this->beat($token)->assertJsonPath('commands', []); // delivered once
    }

    public function test_settings_validation_and_versioning(): void
    {
        [$id, $token] = $this->pair();
        $v1 = $this->beat($token)->json('settings_version');

        $this->patchJson("/api/displays/{$id}", ['mac' => 'nope'])->assertStatus(422)->assertJsonPath('errors.mac.0', 'MAC address must look like 3C:7C:3F:12:AB:9E.');
        $this->patchJson("/api/displays/{$id}", ['ip' => '999.1.1.1'])->assertStatus(422);
        $this->patchJson("/api/displays/{$id}", ['departments' => []])->assertStatus(422);
        $this->patchJson("/api/displays/{$id}", ['mesh_url' => 'ftp://x'])->assertStatus(422);

        // PC-only change: board settings version unchanged.
        $this->patchJson("/api/displays/{$id}", ['hostname' => 'MMG-TV-OPD2', 'checklist' => ['wol' => true]])->assertOk()->assertJsonPath('checklist.wol', true);
        $this->assertSame($v1, $this->beat($token)->json('settings_version'));

        // Board change: version bumps and the board receives it.
        $this->patchJson("/api/displays/{$id}", ['departments' => 'ALL', 'voice_rate' => 1.1, 'repeat_announcement' => false])->assertOk();
        $res = $this->beat($token);
        $this->assertSame($v1 + 1, $res->json('settings_version'));
        $res->assertJsonPath('settings.departments', 'ALL')->assertJsonPath('settings.voice_rate', 1.1)->assertJsonPath('settings.repeat', false);
    }

    public function test_media_and_playlists_reach_the_board(): void
    {
        [$id, $token] = $this->pair();

        $video = $this->post('/api/media', ['file' => UploadedFile::fake()->create('promo.mp4', 2048, 'video/mp4'), 'duration_sec' => 164], ['Accept' => 'application/json'])
            ->assertCreated()->assertJsonPath('type', 'video')->assertJsonPath('duration_sec', 164);
        // A real 1×1 JPEG (the container has no GD for UploadedFile::fake()->image()).
        $jpeg = base64_decode('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=');
        $image = $this->post('/api/media', ['file' => UploadedFile::fake()->createWithContent('hours.jpg', $jpeg)], ['Accept' => 'application/json'])
            ->assertCreated()->assertJsonPath('type', 'image');
        $this->post('/api/media', ['file' => UploadedFile::fake()->create('notes.pdf', 10, 'application/pdf')], ['Accept' => 'application/json'])->assertStatus(422);
        $this->assertFileExists($this->mediaRoot.'/'.basename($video['url']));

        $pl = $this->postJson('/api/playlists', ['name' => 'Lobby loop'])->assertCreated()->json('id');
        $this->putJson("/api/playlists/{$pl}", ['items' => [['media_id' => $image['id'], 'seconds' => 10], ['media_id' => $video['id']]]])
            ->assertOk()->assertJsonPath('loop_sec', 174);
        $this->patchJson("/api/displays/{$id}", ['playlist_id' => $pl])->assertOk()->assertJsonPath('playlist_name', 'Lobby loop');

        $ads = $this->beat($token)->json('settings.ads');
        $this->assertSame(['image', 'video'], array_column($ads, 'type'));
        $this->assertSame([10, null], array_column($ads, 'seconds'));
        $this->getJson('/api/media')->assertJsonPath('0.used_in', 1);

        // Deleting media removes it from the playlist and bumps the board's version.
        $v = $this->beat($token)->json('settings_version');
        $this->deleteJson("/api/media/{$video['id']}")->assertNoContent();
        $this->assertFileDoesNotExist($this->mediaRoot.'/'.basename($video['url']));
        $res = $this->beat($token);
        $this->assertSame($v + 1, $res->json('settings_version'));
        $this->assertCount(1, $res->json('settings.ads'));
    }

    public function test_a_synced_playlist_sends_lengths_and_the_server_clock(): void
    {
        [$id, $token] = $this->pair();
        $video = $this->post('/api/media', ['file' => UploadedFile::fake()->create('promo.mp4', 2048, 'video/mp4'), 'duration_sec' => 164], ['Accept' => 'application/json'])->json();
        $pl = $this->postJson('/api/playlists', ['name' => 'Lobby loop'])->assertJsonPath('sync_boards', false)->json('id');
        $this->putJson("/api/playlists/{$pl}", ['items' => [['media_id' => $video['id']]]])->assertOk();
        $this->patchJson("/api/displays/{$id}", ['playlist_id' => $pl])->assertOk();

        $res = $this->beat($token);
        $this->assertFalse($res->json('settings.sync'));
        $this->assertSame(164, $res->json('settings.ads.0.duration'));
        $this->assertEqualsWithDelta(microtime(true) * 1000, $res->json('server_time'), 5000);

        // Turning sync on reaches the board as a settings change.
        $v = $res->json('settings_version');
        $this->putJson("/api/playlists/{$pl}", ['sync_boards' => true])->assertOk()->assertJsonPath('sync_boards', true)->assertJsonPath('sync_ready', true);
        $res = $this->beat($token);
        $this->assertSame($v + 1, $res->json('settings_version'));
        $this->assertTrue($res->json('settings.sync'));

        // A video of unknown length can't be placed on the shared clock: the boards play unsynced.
        Media::query()->whereKey($video['id'])->update(['duration_sec' => null]);
        $this->getJson('/api/playlists')->assertJsonPath('0.sync_ready', false);
        $this->assertFalse($this->beat($token)->json('settings.sync'));
    }

    public function test_removing_a_display_unpairs_the_board_and_staff_are_kept_out(): void
    {
        [$id, $token] = $this->pair();
        $this->deleteJson("/api/displays/{$id}")->assertNoContent();
        $this->beat($token)->assertStatus(401);

        Sanctum::actingAs(User::where('username', 'jreyes')->first());
        $this->getJson('/api/displays')->assertForbidden();
        $this->getJson('/api/media')->assertForbidden();
    }

    public function test_board_traffic_cannot_lock_the_login_on_the_same_pc(): void
    {
        // Boards requesting pairing codes exhaust their own limit…
        for ($i = 0; $i < 30; $i++) {
            $this->postJson('/api/device/pair')->assertCreated();
        }
        $this->postJson('/api/device/pair')->assertStatus(429);

        // …but the admin login from the same IP has a separate counter.
        $this->postJson('/api/login', ['username' => 'msantos', 'password' => 'password'])->assertOk();
    }

    public function test_pair_again_swaps_the_token_and_keeps_settings(): void
    {
        [$id, $old] = $this->pair();
        $this->patchJson("/api/displays/{$id}", ['departments' => 'ALL'])->assertOk();

        // Browser data cleared: the TV asks for a new code and reports its PC.
        $req = $this->postJson('/api/device/pair', ['hostname' => 'OTHER-NAME', 'ip' => '192.168.30.99', 'mac' => '30-56-0f-15-fc-1e'])->assertCreated();

        $this->postJson("/api/displays/{$id}/pair")->assertStatus(422)->assertJsonPath('errors.code.0', 'Enter the code shown on the TV.');
        $this->postJson("/api/displays/{$id}/pair", ['code' => 'ZZZ-ZZZ'])->assertStatus(422);
        $this->postJson("/api/displays/{$id}/pair", ['code' => $req['code']])->assertOk()
            ->assertJsonPath('id', $id)
            ->assertJsonPath('departments', 'ALL')
            ->assertJsonPath('hostname', 'MMG-TV-OPD')      // admin value kept
            ->assertJsonPath('ip', '192.168.30.61')         // admin value kept
            ->assertJsonPath('mac', '30:56:0F:15:FC:1E');   // was empty → filled from the TV
        $this->assertSame(1, Display::count());

        $new = $this->getJson('/api/device/pair/'.$req['poll_token'])->assertOk()->assertJsonPath('paired', true)->json('token');
        $this->assertNotSame($old, $new);
        $this->beat($old)->assertStatus(401);
        $this->beat($new)->assertOk()->assertJsonPath('display.id', $id)->assertJsonPath('settings.departments', 'ALL');

        $this->assertContains('Paired again by Maria Santos', array_column($this->getJson("/api/displays/{$id}/events")->json(), 'text'));

        // A code can't be used twice.
        $this->postJson("/api/displays/{$id}/pair", ['code' => $req['code']])->assertStatus(422);
    }

    public function test_reported_ip_and_mac_from_the_launcher(): void
    {
        $this->postJson('/api/device/pair', ['ip' => '192.168.30.999'])->assertStatus(422);

        $req = $this->postJson('/api/device/pair', ['hostname' => 'MMG-TV-LAB', 'ip' => '192.168.30.70', 'mac' => '3c7c3f12ab9e'])->assertCreated();
        $this->admin();
        $this->getJson('/api/displays/pairing/'.$req['code'])->assertOk()
            ->assertJsonPath('ip', '192.168.30.70')->assertJsonPath('mac', '3C:7C:3F:12:AB:9E');

        $junk = $this->postJson('/api/device/pair', ['mac' => 'not-a-mac'])->assertCreated();
        $this->getJson('/api/displays/pairing/'.$junk['code'])->assertOk()->assertJsonPath('mac', null);

        // Display saved without IP/MAC: the heartbeat fills them in.
        $id = $this->postJson('/api/displays', ['code' => $req['code'], 'name' => 'TV – Lab', 'departments' => ['LAB']])->assertCreated()->json('id');
        $token = $this->getJson('/api/device/pair/'.$req['poll_token'])->json('token');

        $this->beat($token, ['ip' => '192.168.30.999'])->assertStatus(422);
        $this->beat($token, ['ip' => '192.168.30.70', 'mac' => '3c-7c-3f-12-ab-9e'])->assertOk()->assertJsonPath('display.ip', '192.168.30.70');
        $this->getJson('/api/displays')->assertJsonPath('0.ip', '192.168.30.70')->assertJsonPath('0.mac', '3C:7C:3F:12:AB:9E');

        // Once the admin has set them, later reports don't overwrite them.
        $this->patchJson("/api/displays/{$id}", ['ip' => '192.168.30.71', 'mac' => 'AA:BB:CC:DD:EE:FF'])->assertOk();
        $this->beat($token, ['ip' => '192.168.30.70', 'mac' => '3c-7c-3f-12-ab-9e'])->assertOk();
        $this->getJson('/api/displays')->assertJsonPath('0.ip', '192.168.30.71')->assertJsonPath('0.mac', 'AA:BB:CC:DD:EE:FF');
        $this->assertSame('192.168.30.70', Display::find($id)->last_ip);
    }

    public function test_magic_packet_format(): void
    {
        $this->assertSame('3C:7C:3F:12:AB:9E', WakeOnLan::normalizeMac('3c-7c-3f-12-ab-9e'));
        $packet = WakeOnLan::packet('3C:7C:3F:12:AB:9E');
        $this->assertSame(102, strlen($packet));
        $this->assertSame(str_repeat('ff', 6).str_repeat('3c7c3f12ab9e', 16), bin2hex($packet));
        $this->assertSame(['192.168.30.255', '255.255.255.255'], (new WakeOnLan)->targets('192.168.30.61'));
    }
}
