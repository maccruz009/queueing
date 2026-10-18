<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Display;
use App\Models\Ticket;
use App\Models\User;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * Fixes from the 2026-09-30 review. Behind Docker Desktop every client has the
 * same IP (the Docker gateway), so nothing here may depend on per-IP limits.
 */
class SecurityHardeningTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
    }

    private function login(string $username, string $password, bool $remember = false): \Illuminate\Testing\TestResponse
    {
        return $this->postJson('/api/login', compact('username', 'password', 'remember'));
    }

    /** Call as a fresh request with a bearer token (no guard state carried over). */
    private function withToken_(string $token, string $method, string $uri): \Illuminate\Testing\TestResponse
    {
        $this->app['auth']->forgetGuards();

        return $this->withHeader('Authorization', 'Bearer '.$token)->json($method, $uri);
    }

    // ---- OPEN-ISSUES #45: API addresses opened in a browser without signing in ----

    public function test_signed_out_api_requests_get_401_json_even_from_a_browser(): void
    {
        // A browser (or scanner) asks for HTML, not JSON. This used to be a 500: Laravel tried to
        // redirect to a "login" route that only exists in the React app.
        foreach (['/api/dashboard', '/api/users', '/api/staff/console', '/api/me'] as $uri) {
            $this->get($uri, ['Accept' => 'text/html'])
                ->assertStatus(401)
                ->assertExactJson(['message' => 'Unauthenticated.']);
        }
        // The app itself (JSON) is unchanged.
        $this->getJson('/api/dashboard')->assertStatus(401);
    }

    // ---- 3 + 7: login limits are per account, with a lockout ----

    public function test_failed_logins_lock_only_that_account(): void
    {
        for ($i = 0; $i < 10; $i++) {
            $this->login('jreyes', 'wrong-password')->assertStatus(422);
        }
        // Locked, even with the right password…
        $this->login('jreyes', 'password')->assertStatus(429)
            ->assertJsonPath('message', fn ($m) => str_contains($m, 'Too many failed sign-in attempts'));
        // …but everyone else (all "from the same IP" behind Docker) can still sign in.
        $this->login('msantos', 'password')->assertOk();

        // The lock lifts after 15 minutes.
        $this->travel(16)->minutes();
        $this->login('jreyes', 'password')->assertOk();
    }

    public function test_admin_password_reset_clears_the_lock(): void
    {
        for ($i = 0; $i < 10; $i++) {
            $this->login('jreyes', 'wrong-password');
        }
        $this->login('jreyes', 'password')->assertStatus(429);

        Sanctum::actingAs(User::where('username', 'msantos')->first());
        $jose = User::where('username', 'jreyes')->first();
        $this->putJson("/api/users/{$jose->id}/password", ['password' => 'new-pass-123', 'password_confirmation' => 'new-pass-123'])->assertOk();

        $this->app['auth']->forgetGuards();
        $this->login('jreyes', 'new-pass-123')->assertOk();
    }

    public function test_successful_login_resets_the_failure_count(): void
    {
        for ($i = 0; $i < 9; $i++) {
            $this->login('jreyes', 'wrong-password');
        }
        $this->login('jreyes', 'password')->assertOk();
        for ($i = 0; $i < 9; $i++) {
            $this->login('jreyes', 'wrong-password')->assertStatus(422);
        }
        $this->login('jreyes', 'password')->assertOk();
    }

    // ---- 3: TV heartbeats and kiosks are not limited as one shared client ----

    public function test_many_tvs_can_heartbeat_without_hitting_a_shared_limit(): void
    {
        $tokens = [];
        foreach (range(1, 12) as $n) {
            $tokens[] = $token = Str::random(64);
            Display::create([
                'name' => "TV {$n}", 'departments' => ['OPD'], 'token_hash' => hash('sha256', $token),
                'checklist' => array_fill_keys(Display::CHECKLIST, false), 'last_state' => 'offline',
            ]);
        }

        // One minute of heartbeats from 12 TVs (every 5 s = 12 each) = 144, over the old shared 120.
        for ($beat = 0; $beat < 12; $beat++) {
            foreach ($tokens as $token) {
                $this->withHeader('X-Display-Token', $token)
                    ->postJson('/api/device/heartbeat', ['sound_started' => true])->assertOk();
            }
        }
    }

    public function test_kiosks_can_issue_more_than_30_tickets_a_minute(): void
    {
        $opd = Department::where('code', 'OPD')->first();
        for ($i = 0; $i < 40; $i++) {
            $this->postJson('/api/kiosk/tickets', ['department_id' => $opd->id, 'patient_type' => 'regular'])->assertCreated();
        }
    }

    // ---- 5: sign-ins expire ----

    public function test_sign_ins_expire_after_12_hours_or_7_days_when_remembered(): void
    {
        $short = $this->login('msantos', 'password')->assertOk()->json('token');
        $long = $this->login('jreyes', 'password', remember: true)->assertOk()->json('token');

        $this->travel(11)->hours();
        $this->withToken_($short, 'GET', '/api/me')->assertOk();

        $this->travel(2)->hours(); // 13 h
        $this->withToken_($short, 'GET', '/api/me')->assertStatus(401);
        $this->withToken_($long, 'GET', '/api/me')->assertOk();

        $this->travel(7)->days();
        $this->withToken_($long, 'GET', '/api/me')->assertStatus(401);
    }

    public function test_keep_me_signed_in_restarts_its_7_days_on_every_use(): void
    {
        $long = $this->login('jreyes', 'password', remember: true)->assertOk()->json('token');
        $short = $this->login('msantos', 'password')->assertOk()->json('token');

        // Used every few days: still signed in after 3 weeks.
        for ($i = 0; $i < 4; $i++) {
            $this->travel(6)->days();
            $this->withToken_($long, 'GET', '/api/me')->assertOk();
        }
        $this->withToken_($short, 'GET', '/api/me')->assertStatus(401); // 12-hour sign-ins don't renew

        // A week without using it: signed out.
        $this->travel(7 * 24 * 60 + 1)->minutes();
        $this->withToken_($long, 'GET', '/api/me')->assertStatus(401);
    }

    public function test_a_12_hour_sign_in_does_not_renew_when_used(): void
    {
        $short = $this->login('msantos', 'password')->assertOk()->json('token');
        $this->travel(11)->hours();
        $this->withToken_($short, 'GET', '/api/me')->assertOk();
        $this->travel(2)->hours();
        $this->withToken_($short, 'GET', '/api/me')->assertStatus(401);
    }

    public function test_old_tokens_without_an_expiry_stop_working_after_7_days(): void
    {
        $token = User::where('username', 'msantos')->first()->createToken('legacy')->plainTextToken;
        $this->withToken_($token, 'GET', '/api/me')->assertOk();

        $this->travel(8)->days();
        $this->withToken_($token, 'GET', '/api/me')->assertStatus(401);
    }

    // ---- 7: stronger passwords ----

    public function test_new_passwords_need_at_least_8_characters(): void
    {
        $admin = User::where('username', 'msantos')->first();
        Sanctum::actingAs($admin);
        $jose = User::where('username', 'jreyes')->first();

        config(['hr.url' => 'http://hr.test/api', 'hr.key' => 'k']);
        \Illuminate\Support\Facades\Http::fake(['hr.test/api/external/employees/2017-071' => \Illuminate\Support\Facades\Http::response([
            'id' => 1, 'user_id' => 7, 'employee_id' => '2017-071', 'full_name' => 'New Staff', 'status' => 'active',
        ])]);
        $this->postJson('/api/users', ['employee_id' => '2017-071', 'password' => 'short7x', 'password_confirmation' => 'short7x', 'role' => 'staff'])
            ->assertStatus(422)->assertJsonPath('errors.password.0', 'Password must be at least 8 characters.');
        $this->putJson("/api/users/{$jose->id}/password", ['password' => 'short7x', 'password_confirmation' => 'short7x'])
            ->assertStatus(422);
        $this->putJson('/api/me/password', ['current_password' => 'password', 'password' => 'short7x', 'password_confirmation' => 'short7x'])
            ->assertStatus(422)->assertJsonPath('errors.password.0', 'New password must be at least 8 characters.');

        $this->postJson('/api/users', ['employee_id' => '2017-071', 'password' => 'long-enough', 'password_confirmation' => 'long-enough', 'role' => 'staff'])
            ->assertCreated();
    }

    // ---- 6: uploads are saved with an extension from their content ----

    public function test_upload_extension_comes_from_the_file_content_not_its_name(): void
    {
        $root = storage_path('framework/testing/media');
        config(['displays.media_root' => $root]);
        Sanctum::actingAs(User::where('username', 'msantos')->first());

        // A real 1×1 JPEG named like a web page.
        $jpeg = base64_decode('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=');
        // A real upload (fake() would guess the type from the name; the server checks the content).
        $tmp = tempnam(sys_get_temp_dir(), 'up');
        file_put_contents($tmp, $jpeg);
        $upload = new UploadedFile($tmp, 'evil.html', null, null, true);
        $res = $this->post('/api/media', ['file' => $upload], ['Accept' => 'application/json'])
            ->assertCreated();

        $this->assertStringEndsWith('.jpg', $res->json('url'));
        $this->assertSame('evil.html', $res->json('name'), 'the original name is still shown in the library');
        File::deleteDirectory($root);
    }

    // ---- 11: odd board URLs don't crash ----

    public function test_board_ignores_an_array_dept_parameter(): void
    {
        $this->getJson('/api/board?dept[]=x')->assertOk();
        $this->getJson('/api/board?dept[a]=OPD')->assertOk();
    }

    // ---- 12: a ticket can only be transferred once ----

    public function test_a_ticket_cannot_be_transferred_twice(): void
    {
        $opd = Department::where('code', 'OPD')->first();
        $lab = Department::where('code', 'LAB')->first();
        app(TicketIssuer::class)->issue($opd, 'regular');
        Sanctum::actingAs(User::where('username', 'jreyes')->first()); // OPD Window 1

        $this->postJson('/api/staff/call')->assertOk();
        $this->postJson('/api/staff/transfer', ['department_id' => $lab->id])->assertOk();
        $this->postJson('/api/staff/transfer', ['department_id' => $lab->id])->assertStatus(422);

        $this->assertSame(1, Ticket::where('department_id', $lab->id)->count());
    }
}
