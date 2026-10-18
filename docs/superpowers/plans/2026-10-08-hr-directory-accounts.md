# Queueing Users From HR Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** mwc_queueing users are created by picking an HR employee (role + password set by the admin), sign in with their employee ID, and are disabled automatically (tokens revoked) when HR marks them inactive, suspended or gone.

**Architecture:** A small `HrClient` reads HR's directory over `http://host.docker.internal:8033/api` with `X-Api-Key`. `UserController::store` re-checks the picked employee with HR; a new admin endpoint proxies employee search so the key stays server-side. A `queue:sync-hr-employees` command in the existing `scheduler` container disables users and deletes their Sanctum tokens. The React Users page gets an employee picker.

**Tech Stack:** Laravel 11 API + Sanctum tokens, PHPUnit (phpunit.xml already uses in-memory SQLite), React + Vite (dev server in `mwc_queue_node`), MariaDB 10.11, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-10-08-hr-directory-accounts-design.md` (in mwc_queueing)

## Global Constraints

- mwc_queueing is **not a git repository**: no commit steps; each task ends with a full test run. A DB dump is taken before the cutover.
- Backend code is bind-mounted: **edits are live immediately**. `app` runs `--no-reload`: restart `mwc_queue_app` (and `mwc_queue_scheduler`) after editing `backend/.env`.
- Run shell work from PowerShell via `wsl ...`. Anything with nested quotes goes in a script file in the session scratchpad and is run with `wsl sh <path>`.
- Tests: `wsl docker exec mwc_queue_app php artisan test` (add `--filter=Name`). phpunit.xml forces SQLite `:memory:`, so this never touches the real DB. Baseline before Task 1: **118 passed**.
- HR base URL: `http://host.docker.internal:8033/api`. Queueing must **not** join `mwc_hr_default`.
- Roles are exactly `admin`, `staff`.
- HR statuses that disable: `inactive`, `suspended`. `on_leave` does not.
- Disabled reasons, verbatim: `Inactive in HR`, `Suspended in HR`, `Not found in HR`, `Employee ID now belongs to someone else in HR`.
- Messages, verbatim:
  - disabled account, correct password (403): `Your account is disabled. Ask an administrator.`
  - wrong ID/password (422, unchanged): `Incorrect username or password.`
  - HR down on add: `Can't reach HR right now, so the user wasn't added. Try again in a moment.`
  - not addable: `That employee is not active in HR.`
  - duplicate: `{full_name} already has a queueing account.`
  - HR down on search (503): `Can't reach HR right now.`
- The sync never re-enables anyone; local accounts (no `hr_user_id`) are skipped.
- Between Task 2 and Task 5 the Users page "Add user" form (old fields) will fail; everything else keeps working. Existing staff keep signing in until the cutover (Task 6).

## Review Focus

1. **Uppercase employee IDs**: username stored lowercase; signing in with either case works. Test in Task 2 (`test_employee_id_with_capitals_signs_in_either_case`).
2. **Employee ID already taken as a local username** (e.g. a seeded or local account): refused with the duplicate message, not a 500 from the unique index. Test in Task 2 (`test_employee_whose_id_is_already_a_username_is_refused`).
3. **A disabled user with a still-valid token** (staff console open on a PC): after the sync disables them, their next API call is rejected. Test in Task 4 (`test_disabling_revokes_open_sign_ins`).
4. **HR down halfway through the sync**: earlier users keep their changes, later ones untouched, non-zero exit. Test in Task 4 (`test_hr_outage_stops_the_run_and_changes_nothing_else`).
5. **HR's key leaking to the browser** through the search proxy or an error: the response never contains it. Test in Task 2 (`test_hr_search_never_returns_the_key`).

---

### Task 1: HR client, settings

**Files:**
- Create: `backend/config/hr.php`, `backend/app/Services/Hr/HrClient.php`, `backend/app/Services/Hr/HrUnreachable.php`
- Modify: `backend/.env`, `backend/.env.example`
- Test: create `backend/tests/Feature/HrClientTest.php`

**Interfaces:**
- Produces: `App\Services\Hr\HrClient::employees(string $search, int $limit = 15): array` — list of `['employee_id' => string, 'full_name' => string, 'position' => ?string, 'department_name' => ?string]`; `HrClient::employee(string $employeeId): ?array` — HR's full row or `null` on 404. Both throw `App\Services\Hr\HrUnreachable` (extends `RuntimeException`) on connection failure / non-200 / malformed answer.
- Produces: `config('hr.url')`, `config('hr.key')`, `config('hr.timeout')`.

- [ ] **Step 1: Write the failing test — create `backend/tests/Feature/HrClientTest.php`:**

```php
<?php

namespace Tests\Feature;

use App\Services\Hr\HrClient;
use App\Services\Hr\HrUnreachable;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class HrClientTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        config(['hr.url' => 'http://hr.test/api', 'hr.key' => 'k']);
    }

    public function test_employee_search_sends_the_key_and_returns_slim_rows(): void
    {
        Http::fake(['hr.test/api/external/employees*' => Http::response(['data' => [[
            'id' => 1, 'user_id' => 7, 'employee_id' => '2017-071', 'full_name' => 'Azul, Joven', 'position' => 'Cashier',
            'department_name' => 'Dietary', 'status' => 'active', 'contact_number' => '0917', 'email' => 'j@example.com',
        ]], 'total' => 1])]);

        $rows = app(HrClient::class)->employees('azul');

        $this->assertSame([['employee_id' => '2017-071', 'full_name' => 'Azul, Joven', 'position' => 'Cashier', 'department_name' => 'Dietary']], $rows);
        Http::assertSent(fn ($r) => $r->hasHeader('X-Api-Key', 'k') && $r['status'] === 'active' && $r['search'] === 'azul' && (int) $r['per_page'] === 15);
    }

    public function test_employee_search_throws_when_hr_is_down_or_answers_badly(): void
    {
        Http::fake(['*' => Http::response('oops', 500)]);
        $this->expectException(HrUnreachable::class);
        app(HrClient::class)->employees('azul');
    }

    public function test_employee_is_fetched_by_employee_id(): void
    {
        Http::fake(['hr.test/api/external/employees/2017-071' => Http::response(['id' => 1, 'user_id' => 7, 'employee_id' => '2017-071', 'full_name' => 'Azul, Joven', 'status' => 'active'])]);

        $this->assertSame(7, app(HrClient::class)->employee('2017-071')['user_id']);
    }

    public function test_unknown_employee_is_null(): void
    {
        Http::fake(['*' => Http::response(['message' => 'Employee not found.'], 404)]);
        $this->assertNull(app(HrClient::class)->employee('0000-000'));
    }

    public function test_employee_lookup_throws_on_bad_answers_and_outages(): void
    {
        Http::fake([
            'hr.test/api/external/employees/a' => Http::response('oops', 500),
            'hr.test/api/external/employees/b' => Http::response(['no' => 'id']),
            'hr.test/api/external/employees/c' => fn () => throw new ConnectionException('down'),
        ]);

        foreach (['a', 'b', 'c'] as $id) {
            try {
                app(HrClient::class)->employee($id);
                $this->fail("Expected HrUnreachable for {$id}");
            } catch (HrUnreachable) {
                $this->addToAssertionCount(1);
            }
        }
    }
}
```

- [ ] **Step 2: Run to see it fail**

Run: `wsl docker exec mwc_queue_app php artisan test --filter=HrClientTest`
Expected: FAIL — `Class "App\Services\Hr\HrClient" not found` / `Target class [App\Services\Hr\HrClient] does not exist`.

- [ ] **Step 3: Create `backend/config/hr.php`:**

```php
<?php

// HR (mwc_hr) is the employee directory. Reached through the host, not HR's Docker
// network: this stack's service names (app, mysql, node, scheduler) are the same as HR's.
return [
    'url'     => env('HR_API_URL', 'http://host.docker.internal:8033/api'),
    'key'     => env('HR_API_KEY'),
    'timeout' => (int) env('HR_API_TIMEOUT', 5),
];
```

- [ ] **Step 4: Create `backend/app/Services/Hr/HrUnreachable.php`:**

```php
<?php

namespace App\Services\Hr;

use RuntimeException;

/** HR didn't answer, or answered something we can't use. */
class HrUnreachable extends RuntimeException {}
```

- [ ] **Step 5: Create `backend/app/Services/Hr/HrClient.php`:**

```php
<?php

namespace App\Services\Hr;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Http;

/** What queueing reads from HR's employee directory, over HR's external API (X-Api-Key). */
class HrClient
{
    private function http(): PendingRequest
    {
        return Http::baseUrl(rtrim((string) config('hr.url'), '/'))
            ->withHeaders(['X-Api-Key' => (string) config('hr.key')])
            ->acceptJson()
            ->timeout(config('hr.timeout'));
    }

    /** Active employees matching a name or employee ID, trimmed to what the Users page shows. */
    public function employees(string $search, int $limit = 15): array
    {
        try {
            $r = $this->http()->get('/external/employees', ['status' => 'active', 'search' => $search, 'per_page' => $limit]);
        } catch (ConnectionException) {
            throw new HrUnreachable('HR did not answer');
        }

        if (! $r->ok() || ! is_array($r->json('data'))) {
            throw new HrUnreachable("HR answered {$r->status()}");
        }

        return array_map(fn (array $e) => [
            'employee_id'     => (string) ($e['employee_id'] ?? ''),
            'full_name'       => (string) ($e['full_name'] ?? ''),
            'position'        => $e['position'] ?? null,
            'department_name' => $e['department_name'] ?? null,
        ], $r->json('data'));
    }

    /** One employee by employee ID; null if HR doesn't know them. */
    public function employee(string $employeeId): ?array
    {
        try {
            $r = $this->http()->get('/external/employees/'.rawurlencode($employeeId));
        } catch (ConnectionException) {
            throw new HrUnreachable('HR did not answer');
        }

        if ($r->status() === 404) {
            return null;
        }
        if (! $r->ok() || ! is_string($r->json('employee_id'))) {
            throw new HrUnreachable("HR answered {$r->status()}");
        }

        return $r->json();
    }
}
```

- [ ] **Step 6: Run the tests**

Run: `wsl docker exec mwc_queue_app php artisan test`
Expected: PASS, 123 passed (118 + 5).

- [ ] **Step 7: Settings.** Append to `backend/.env.example`:

```
# HR employee directory (mwc_hr). Key = mwc_hr's EXTERNAL_API_KEY.
HR_API_URL=http://host.docker.internal:8033/api
HR_API_KEY=
```

Append the same block to `backend/.env`, with `HR_API_KEY` set to the value of `EXTERNAL_API_KEY` in `~/projects/mwc_hr/backend/.env` (copy it with a script; never print it in the conversation). Then restart: `wsl docker restart mwc_queue_app mwc_queue_scheduler`.

- [ ] **Step 8: Live check** — a scratchpad script that copies a PHP file into the container and runs it with tinker:

```php
<?php
$rows = app(App\Services\Hr\HrClient::class)->employees('a', 2);
echo 'rows: ', count($rows), PHP_EOL;
echo 'first: ', $rows[0]['employee_id'] ?? '-', PHP_EOL;
echo 'lookup: ', app(App\Services\Hr\HrClient::class)->employee($rows[0]['employee_id'])['full_name'] ?? 'null', PHP_EOL;
```

Run it in both `mwc_queue_app` and `mwc_queue_scheduler` (`docker cp file c:/tmp/x.php && docker exec c php artisan tinker /tmp/x.php`).
Expected: `rows: 2`, an employee ID, and a name, in both containers.

---

### Task 2: Users API — add from HR, search proxy, reasons

**Files:**
- Create: `backend/database/migrations/2026_10_08_000001_link_users_to_hr.php`, `backend/app/Http/Controllers/HrEmployeeController.php`, `backend/tests/Feature/UsersFromHrTest.php`
- Modify: `backend/app/Models/User.php`, `backend/app/Http/Controllers/UserController.php`, `backend/routes/api.php`, `backend/tests/Feature/AdminApiTest.php` (`test_user_management`), `backend/tests/Feature/SecurityHardeningTest.php` (`test_new_passwords_need_at_least_8_characters`)

**Interfaces:**
- Consumes: `HrClient::employees()`, `HrClient::employee()`, `HrUnreachable` (Task 1).
- Produces: `users.hr_user_id` (nullable unique unsigned bigint), `users.disabled_reason` (nullable string 100), both fillable; `User::HR_BLOCKED_STATUSES = ['inactive', 'suspended']`.
- Produces: `GET /api/hr/employees?q=` (admin) → `[{employee_id, full_name, position, department_name}]`, `[]` when `q` is shorter than 2, 503 `{message}` when HR is down. `POST /api/users` body `{employee_id, role, password, password_confirmation}` → 201 `{id}`; errors as Laravel validation JSON on `employee_id`, `role`, `password`. `GET /api/users` rows gain `hr_user_id`, `disabled_reason`.

- [ ] **Step 1: Write the failing tests — create `backend/tests/Feature/UsersFromHrTest.php`:**

```php
<?php

namespace Tests\Feature;

use App\Models\User;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** The admin adds people by picking an HR employee; HR's key stays on the server. */
class UsersFromHrTest extends TestCase
{
    use RefreshDatabase;

    private const KEY = 'secret-hr-key-123';

    protected function setUp(): void
    {
        parent::setUp();
        config(['hr.url' => 'http://hr.test/api', 'hr.key' => self::KEY]);
        $this->seed(UserSeeder::class);
        Sanctum::actingAs(User::where('username', 'msantos')->first()); // admin
    }

    private function hrEmployee(array $row = [], string $id = '2017-071'): void
    {
        Http::fake(["hr.test/api/external/employees/{$id}" => Http::response(array_merge([
            'id' => 1, 'user_id' => 7, 'employee_id' => $id, 'full_name' => 'Azul, Joven', 'status' => 'active', 'position' => 'Cashier',
        ], $row))]);
    }

    private function add(array $body = [])
    {
        return $this->postJson('/api/users', array_merge([
            'employee_id' => '2017-071', 'role' => 'staff', 'password' => 'secret-pass', 'password_confirmation' => 'secret-pass',
        ], $body));
    }

    private function signIn(string $username, string $password = 'secret-pass')
    {
        $this->app['auth']->forgetGuards();

        return $this->postJson('/api/login', ['username' => $username, 'password' => $password]);
    }

    // ── Adding ────────────────────────────────────────────────

    public function test_admin_adds_an_hr_employee_who_can_then_sign_in(): void
    {
        $this->hrEmployee();

        $id = $this->add()->assertCreated()->json('id');

        $user = User::find($id);
        $this->assertSame([7, 'Azul, Joven', '2017-071', 'staff', true], [$user->hr_user_id, $user->name, $user->username, $user->role, $user->is_active]);
        $this->assertTrue(Hash::check('secret-pass', $user->password));
        $this->signIn('2017-071')->assertOk()->assertJsonPath('user.username', '2017-071');
    }

    public function test_employee_id_with_capitals_signs_in_either_case(): void
    {
        $this->hrEmployee([], 'EMP-0001');

        $id = $this->add(['employee_id' => 'EMP-0001'])->assertCreated()->json('id');

        $this->assertSame('emp-0001', User::find($id)->username);
        $this->signIn('EMP-0001')->assertOk();
        $this->signIn('emp-0001')->assertOk();
    }

    public function test_inactive_suspended_unknown_or_accountless_employees_cannot_be_added(): void
    {
        // One fake reading $answer: repeated Http::fake() calls stack, and the first stub wins.
        $answer = null;
        Http::fake(['hr.test/api/external/employees/2017-071' => function () use (&$answer) {
            return $answer;
        }]);

        $row = ['id' => 1, 'user_id' => 7, 'employee_id' => '2017-071', 'full_name' => 'Azul, Joven', 'status' => 'active'];
        foreach ([
            Http::response(array_merge($row, ['status' => 'inactive'])),
            Http::response(array_merge($row, ['status' => 'suspended'])),
            Http::response(['message' => 'Employee not found.'], 404),
            Http::response(array_merge($row, ['user_id' => null])),
        ] as $answer) {
            $this->add()->assertStatus(422)->assertJsonPath('errors.employee_id.0', 'That employee is not active in HR.');
        }
        $this->assertDatabaseMissing('users', ['username' => '2017-071']);
    }

    public function test_employee_already_in_queueing_is_refused(): void
    {
        User::factory()->create(['hr_user_id' => 7, 'username' => 'someone-else']);
        $this->hrEmployee();

        $this->add()->assertStatus(422)->assertJsonPath('errors.employee_id.0', 'Azul, Joven already has a queueing account.');
    }

    public function test_employee_whose_id_is_already_a_username_is_refused(): void
    {
        User::factory()->create(['hr_user_id' => null, 'username' => '2017-071']);
        $this->hrEmployee();

        $this->add()->assertStatus(422)->assertJsonPath('errors.employee_id.0', 'Azul, Joven already has a queueing account.');
        $this->assertDatabaseMissing('users', ['hr_user_id' => 7]);
    }

    public function test_hr_down_means_nobody_is_added(): void
    {
        Http::fake(fn () => throw new ConnectionException('down'));
        $before = User::count();

        $this->add()->assertStatus(422)
            ->assertJsonPath('errors.employee_id.0', "Can't reach HR right now, so the user wasn't added. Try again in a moment.");
        $this->assertSame($before, User::count());
    }

    public function test_adding_needs_a_role_and_a_confirmed_8_character_password(): void
    {
        Http::fake();

        $this->add(['role' => 'boss'])->assertStatus(422)->assertJsonValidationErrors('role');
        $this->add(['password' => 'short7x', 'password_confirmation' => 'short7x'])
            ->assertStatus(422)->assertJsonPath('errors.password.0', 'Password must be at least 8 characters.');
        $this->add(['password_confirmation' => 'different'])
            ->assertStatus(422)->assertJsonPath('errors.password.0', 'Passwords do not match.');
        Http::assertNothingSent();
    }

    public function test_staff_cannot_add_users_or_search_hr(): void
    {
        Http::fake();
        Sanctum::actingAs(User::where('username', 'jreyes')->first());

        $this->add()->assertForbidden();
        $this->getJson('/api/hr/employees?q=azul')->assertForbidden();
        Http::assertNothingSent();
    }

    // ── Listing and re-enabling ───────────────────────────────

    public function test_user_list_shows_the_hr_link_and_why_someone_is_disabled(): void
    {
        User::factory()->create(['hr_user_id' => 8, 'username' => '2020-008', 'is_active' => false, 'disabled_reason' => 'Suspended in HR']);

        $this->getJson('/api/users')->assertOk()
            ->assertJsonFragment(['username' => '2020-008', 'hr_user_id' => 8, 'disabled_reason' => 'Suspended in HR'])
            ->assertJsonFragment(['username' => 'msantos', 'hr_user_id' => null, 'disabled_reason' => null]);
    }

    public function test_turning_a_user_back_on_clears_why_they_were_disabled(): void
    {
        $user = User::factory()->create(['hr_user_id' => 8, 'is_active' => false, 'disabled_reason' => 'Suspended in HR']);

        $this->patchJson("/api/users/{$user->id}", ['is_active' => true])->assertOk();

        $this->assertTrue($user->fresh()->is_active);
        $this->assertNull($user->fresh()->disabled_reason);
    }

    // ── HR search ─────────────────────────────────────────────

    public function test_hr_search_lists_active_employees(): void
    {
        Http::fake(['hr.test/api/external/employees*' => Http::response(['data' => [
            ['employee_id' => '2017-071', 'full_name' => 'Azul, Joven', 'position' => 'Cashier', 'department_name' => 'Dietary'],
        ]])]);

        $this->getJson('/api/hr/employees?q=azul')->assertOk()
            ->assertExactJson([['employee_id' => '2017-071', 'full_name' => 'Azul, Joven', 'position' => 'Cashier', 'department_name' => 'Dietary']]);
    }

    public function test_hr_search_needs_two_characters(): void
    {
        Http::fake();

        $this->getJson('/api/hr/employees?q=a')->assertOk()->assertExactJson([]);
        Http::assertNothingSent();
    }

    public function test_hr_search_reports_hr_down(): void
    {
        Http::fake(fn () => throw new ConnectionException('down'));

        $this->getJson('/api/hr/employees?q=azul')->assertStatus(503)->assertJsonPath('message', "Can't reach HR right now.");
    }

    public function test_hr_search_never_returns_the_key(): void
    {
        Http::fake(['*' => Http::response(['data' => [['employee_id' => '1', 'full_name' => 'X', 'api_key' => self::KEY]]])]);

        $this->getJson('/api/hr/employees?q=xx')->assertOk()->assertDontSee(self::KEY);
    }

    public function test_hr_search_error_never_returns_the_key(): void
    {
        Http::fake(fn () => throw new ConnectionException('down to '.self::KEY));

        $this->getJson('/api/hr/employees?q=xx')->assertStatus(503)->assertDontSee(self::KEY);
    }
}
```

- [ ] **Step 2: Update the existing tests that used the old add-user contract.**

In `backend/tests/Feature/AdminApiTest.php`, in `test_user_management`, replace the three `postJson('/api/users', …)` statements and the `assertSame('jdelacruz', …)` line with:

```php
        $id = User::factory()->create(['name' => 'Juan Dela Cruz', 'username' => 'jdelacruz'])->id;
```

(the rest of the test — password reset, self-protection, delete — stays as is).

In `backend/tests/Feature/SecurityHardeningTest.php`, in `test_new_passwords_need_at_least_8_characters`, replace the first `postJson('/api/users', …)` statement with:

```php
        config(['hr.url' => 'http://hr.test/api', 'hr.key' => 'k']);
        \Illuminate\Support\Facades\Http::fake(['hr.test/api/external/employees/2017-071' => \Illuminate\Support\Facades\Http::response([
            'id' => 1, 'user_id' => 7, 'employee_id' => '2017-071', 'full_name' => 'New Staff', 'status' => 'active',
        ])]);
        $this->postJson('/api/users', ['employee_id' => '2017-071', 'password' => 'short7x', 'password_confirmation' => 'short7x', 'role' => 'staff'])
            ->assertStatus(422)->assertJsonPath('errors.password.0', 'Password must be at least 8 characters.');
```

and the last `postJson('/api/users', …)` statement with:

```php
        $this->postJson('/api/users', ['employee_id' => '2017-071', 'password' => 'long-enough', 'password_confirmation' => 'long-enough', 'role' => 'staff'])
            ->assertCreated();
```

- [ ] **Step 3: Run to see them fail**

Run: `wsl docker exec mwc_queue_app php artisan test --filter="UsersFromHrTest|AdminApiTest|SecurityHardeningTest"`
Expected: FAIL — `table users has no column named hr_user_id`, `/api/hr/employees` 404, and store still asks for `name`/`username`.

- [ ] **Step 4: Create `backend/database/migrations/2026_10_08_000001_link_users_to_hr.php`:**

```php
<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

// Users are HR employees now: the HR account they belong to, and why the HR sync
// switched them off ("Suspended in HR"), shown on the Users page.
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->unsignedBigInteger('hr_user_id')->nullable()->unique()->after('id');
            $table->string('disabled_reason', 100)->nullable()->after('is_active');
        });
    }

    public function down(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->dropUnique(['hr_user_id']);
            $table->dropColumn(['hr_user_id', 'disabled_reason']);
        });
    }
};
```

Run it on the real DB now (code is live): `wsl docker exec mwc_queue_app php artisan migrate --force`
Expected: `2026_10_08_000001_link_users_to_hr ... DONE`.

- [ ] **Step 5: `backend/app/Models/User.php`.** Add `'hr_user_id',` and `'disabled_reason',` to `$fillable`; add `'hr_user_id' => 'integer',` to `casts()`; add after the `$hidden` property:

```php
    /** HR employee statuses that switch a queueing user off (on_leave does not). */
    public const HR_BLOCKED_STATUSES = ['inactive', 'suspended'];
```

- [ ] **Step 6: Create `backend/app/Http/Controllers/HrEmployeeController.php`:**

```php
<?php

namespace App\Http\Controllers;

use App\Services\Hr\HrClient;
use App\Services\Hr\HrUnreachable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** Employee search for the Add user dialog; HR's key stays on the server. */
class HrEmployeeController extends Controller
{
    public function index(Request $request, HrClient $hr): JsonResponse
    {
        $q = trim((string) $request->query('q', ''));
        if (mb_strlen($q) < 2) {
            return response()->json([]);
        }

        try {
            return response()->json($hr->employees($q));
        } catch (HrUnreachable) {
            return response()->json(['message' => "Can't reach HR right now."], 503);
        }
    }
}
```

- [ ] **Step 7: Route.** In `backend/routes/api.php` add `use App\Http\Controllers\HrEmployeeController;` with the other imports, and inside the `role:admin` group, just above `Route::get('/users', …)`:

```php
        Route::get('/hr/employees', [HrEmployeeController::class, 'index']);
```

- [ ] **Step 8: `backend/app/Http/Controllers/UserController.php`.**

Add imports `use App\Services\Hr\HrClient;` and `use App\Services\Hr\HrUnreachable;`.

In `index()`, add to the mapped array after `'id' => $u->id,`:

```php
                    'hr_user_id' => $u->hr_user_id,
```

and after `'is_active' => $u->is_active,`:

```php
                    'disabled_reason' => $u->disabled_reason,
```

Replace the whole `store()` method with:

```php
    /**
     * Add an HR employee. HR is asked again on save, so a search result from a minute
     * ago can't add someone who has just left. The employee ID becomes the sign-in name.
     */
    public function store(Request $request, HrClient $hr): JsonResponse
    {
        $data = $request->validate([
            'employee_id' => ['required', 'string', 'max:50'],
            'password' => ['required', 'string', 'min:8', 'confirmed'],
            'role' => ['required', Rule::in(['admin', 'staff'])],
        ], [
            'employee_id.required' => 'Pick an employee from HR.',
            'password.required' => 'Password must be at least 8 characters.',
            'password.min' => 'Password must be at least 8 characters.',
            'password.confirmed' => 'Passwords do not match.',
        ]);

        try {
            $employee = $hr->employee(trim($data['employee_id']));
        } catch (HrUnreachable) {
            self::notAdded("Can't reach HR right now, so the user wasn't added. Try again in a moment.");
        }

        if (! $employee || ! is_int($employee['user_id'] ?? null) || in_array($employee['status'] ?? null, User::HR_BLOCKED_STATUSES, true)) {
            self::notAdded('That employee is not active in HR.');
        }

        $username = strtolower($employee['employee_id']);
        if (User::query()->where('hr_user_id', $employee['user_id'])->orWhere('username', $username)->exists()) {
            self::notAdded("{$employee['full_name']} already has a queueing account.");
        }

        $user = User::create([
            'hr_user_id' => $employee['user_id'],
            'name' => $employee['full_name'],
            'username' => $username,
            'password' => $data['password'],
            'role' => $data['role'],
            'is_active' => true,
        ]);

        return response()->json(['id' => $user->id], 201);
    }

    private static function notAdded(string $message): never
    {
        throw ValidationException::withMessages(['employee_id' => $message]);
    }
```

In `update()`, replace `$user->update($data);` with:

```php
        // Switching someone back on clears why they were switched off.
        $user->update($data + ($data['is_active'] ? ['disabled_reason' => null] : []));
```

- [ ] **Step 9: Run the whole suite**

Run: `wsl docker exec mwc_queue_app php artisan test`
Expected: PASS (118 + 5 from Task 1 + 15 new UsersFromHrTest tests = 138).

---

### Task 3: Sign-in copy and the Employee ID label

**Files:**
- Modify: `backend/app/Http/Controllers/AuthController.php`, `backend/tests/Feature/AdminApiTest.php` (`test_login_errors_match_the_design_copy`), `frontend/src/pages/LoginPage.jsx`

**Interfaces:**
- Produces: login 403 message `Your account is disabled. Ask an administrator.`; empty-field message `Please enter your employee ID and password.`

- [ ] **Step 1: Write the failing test.** Replace the body of `test_login_errors_match_the_design_copy` in `backend/tests/Feature/AdminApiTest.php` with:

```php
        $this->postJson('/api/login', ['username' => '', 'password' => ''])
            ->assertStatus(422)->assertJsonPath('message', 'Please enter your employee ID and password.');
        $this->postJson('/api/login', ['username' => 'msantos', 'password' => 'nope'])
            ->assertStatus(422)->assertJsonPath('message', 'Incorrect username or password.');
        $this->postJson('/api/login', ['username' => 'rdelacruz', 'password' => 'password'])
            ->assertStatus(403)->assertJsonPath('message', 'Your account is disabled. Ask an administrator.');
        // A wrong password on a disabled account doesn't reveal that the account exists.
        $this->postJson('/api/login', ['username' => 'rdelacruz', 'password' => 'nope'])
            ->assertStatus(422)->assertJsonPath('message', 'Incorrect username or password.');
```

- [ ] **Step 2: Run to see it fail**

Run: `wsl docker exec mwc_queue_app php artisan test --filter=test_login_errors_match_the_design_copy`
Expected: FAIL — message `Please enter your username and password.` (old copy).

- [ ] **Step 3: Change the copy in `backend/app/Http/Controllers/AuthController.php`:**
- `'Please enter your username and password.'` → `'Please enter your employee ID and password.'`
- `'This account is deactivated. Contact an administrator.'` → `'Your account is disabled. Ask an administrator.'`

- [ ] **Step 4: Run the whole suite**

Run: `wsl docker exec mwc_queue_app php artisan test`
Expected: PASS. If any other test asserts the two old messages (`wsl grep -rn "deactivated. Contact\|username and password" ~/projects/mwc_queueing/backend/tests`), update it to the new copy.

- [ ] **Step 5: Login page.** In `frontend/src/pages/LoginPage.jsx`:
- `'Please enter your username and password.'` → `'Please enter your employee ID and password.'`
- `<span className="field-label">Username</span>` → `<span className="field-label">Employee ID</span>`
- `placeholder="Enter your username"` → `placeholder="e.g. 2017-071"`

---

### Task 4: Scheduled HR sync

**Files:**
- Create: `backend/app/Console/Commands/SyncHrEmployees.php`, `backend/tests/Feature/SyncHrEmployeesTest.php`
- Modify: `backend/routes/console.php`

**Interfaces:**
- Consumes: `HrClient::employee()`, `HrUnreachable` (Task 1); `users.hr_user_id`, `users.disabled_reason`, `User::HR_BLOCKED_STATUSES` (Task 2).
- Produces: artisan command `queue:sync-hr-employees` — exit 0 when HR answered for everyone, 1 when HR became unreachable.

- [ ] **Step 1: Write the failing tests — create `backend/tests/Feature/SyncHrEmployeesTest.php`:**

```php
<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class SyncHrEmployeesTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config(['hr.url' => 'http://hr.test/api', 'hr.key' => 'k']);
    }

    // HR user id = the numeric employee ID, so row() answers for the same person.
    private function linked(string $employeeId, array $attrs = []): User
    {
        return User::factory()->create(array_merge(['hr_user_id' => (int) $employeeId, 'username' => $employeeId, 'name' => 'Azul, Joven'], $attrs));
    }

    private function row(string $id, string $status, string $name = 'Azul, Joven', ?int $userId = null): array
    {
        return ['id' => 1, 'user_id' => $userId ?? (int) $id, 'employee_id' => $id, 'full_name' => $name, 'status' => $status];
    }

    public function test_each_hr_reason_disables_the_user(): void
    {
        $users = [
            '1001' => $this->linked('1001'),
            '1002' => $this->linked('1002'),
            '1003' => $this->linked('1003'),
            '1004' => $this->linked('1004'),
            '1005' => $this->linked('1005'),
            '1006' => $this->linked('1006'),
        ];
        Http::fake([
            'hr.test/api/external/employees/1001' => Http::response($this->row('1001', 'inactive')),
            'hr.test/api/external/employees/1002' => Http::response($this->row('1002', 'suspended')),
            'hr.test/api/external/employees/1003' => Http::response(['message' => 'Employee not found.'], 404),
            'hr.test/api/external/employees/1004' => Http::response($this->row('1004', 'active', userId: 555)),
            'hr.test/api/external/employees/1005' => Http::response($this->row('1005', 'on_leave')),
            'hr.test/api/external/employees/1006' => Http::response($this->row('1006', 'active')),
        ]);

        $this->artisan('queue:sync-hr-employees')->assertExitCode(0);

        $state = fn (string $id) => [$users[$id]->fresh()->is_active, $users[$id]->fresh()->disabled_reason];
        $this->assertSame([false, 'Inactive in HR'], $state('1001'));
        $this->assertSame([false, 'Suspended in HR'], $state('1002'));
        $this->assertSame([false, 'Not found in HR'], $state('1003'));
        $this->assertSame([false, 'Employee ID now belongs to someone else in HR'], $state('1004'));
        $this->assertSame([true, null], $state('1005'));
        $this->assertSame([true, null], $state('1006'));
    }

    public function test_disabling_revokes_open_sign_ins(): void
    {
        $user = $this->linked('1001');
        $token = $user->createToken('mmg-queue')->plainTextToken;
        Http::fake(['*' => Http::response($this->row('1001', 'suspended'))]);

        $this->artisan('queue:sync-hr-employees')->assertExitCode(0);

        $this->assertSame(0, $user->tokens()->count());
        $this->app['auth']->forgetGuards();
        $this->withHeader('Authorization', 'Bearer '.$token)->getJson('/api/me')->assertUnauthorized();
    }

    public function test_name_changes_in_hr_are_copied(): void
    {
        $user = $this->linked('1001');
        Http::fake(['*' => Http::response($this->row('1001', 'active', 'Azul-Reyes, Joven'))]);

        $this->artisan('queue:sync-hr-employees')->assertExitCode(0);

        $this->assertSame('Azul-Reyes, Joven', $user->fresh()->name);
    }

    public function test_disabled_and_local_accounts_are_not_checked_or_re_enabled(): void
    {
        $disabled = $this->linked('1001', ['is_active' => false, 'disabled_reason' => 'Suspended in HR']);
        User::factory()->create(['hr_user_id' => null, 'username' => 'mac', 'role' => 'admin']);
        Http::fake(['*' => Http::response($this->row('1001', 'active'))]);

        $this->artisan('queue:sync-hr-employees')->assertExitCode(0);

        Http::assertNothingSent();
        $this->assertSame([false, 'Suspended in HR'], [$disabled->fresh()->is_active, $disabled->fresh()->disabled_reason]);
    }

    public function test_hr_outage_stops_the_run_and_changes_nothing_else(): void
    {
        $first = $this->linked('1001');
        $second = $this->linked('1002');
        Http::fake([
            'hr.test/api/external/employees/1001' => Http::response($this->row('1001', 'suspended')),
            'hr.test/api/external/employees/1002' => fn () => throw new ConnectionException('down'),
        ]);

        $this->artisan('queue:sync-hr-employees')->assertExitCode(1);

        $this->assertFalse($first->fresh()->is_active);
        $this->assertTrue($second->fresh()->is_active);
    }

    public function test_the_sync_is_scheduled_every_15_minutes(): void
    {
        $this->artisan('schedule:list')->expectsOutputToContain('queue:sync-hr-employees')->assertExitCode(0);

        $event = collect(app(\Illuminate\Console\Scheduling\Schedule::class)->events())
            ->first(fn ($e) => str_contains($e->command ?? '', 'queue:sync-hr-employees'));
        $this->assertSame('*/15 * * * *', $event?->expression);
    }
}
```

- [ ] **Step 2: Run to see them fail**

Run: `wsl docker exec mwc_queue_app php artisan test --filter=SyncHrEmployeesTest`
Expected: FAIL — `The command "queue:sync-hr-employees" does not exist.`

- [ ] **Step 3: Create `backend/app/Console/Commands/SyncHrEmployees.php`:**

```php
<?php

namespace App\Console\Commands;

use App\Models\User;
use App\Services\Hr\HrClient;
use App\Services\Hr\HrUnreachable;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Log;

/**
 * Switches off users whose employee HR has marked inactive or suspended, no longer has,
 * or has given to someone else; their sign-ins end at once. Never switches anyone back
 * on: an administrator decides that.
 */
class SyncHrEmployees extends Command
{
    protected $signature = 'queue:sync-hr-employees';

    protected $description = 'Disable users whose HR employee is inactive, suspended or gone';

    private const REASONS = ['inactive' => 'Inactive in HR', 'suspended' => 'Suspended in HR'];

    public function handle(HrClient $hr): int
    {
        $disabled = 0;

        foreach (User::query()->whereNotNull('hr_user_id')->where('is_active', true)->orderBy('id')->get() as $user) {
            try {
                $employee = $hr->employee($user->username);
            } catch (HrUnreachable $e) {
                Log::warning('HR employee sync stopped: HR unreachable', ['error' => $e->getMessage(), 'disabled_so_far' => $disabled]);
                $this->warn("Can't reach HR; stopped. Disabled {$disabled} before that.");

                return self::FAILURE;
            }

            $reason = match (true) {
                $employee === null => 'Not found in HR',
                (int) ($employee['user_id'] ?? 0) !== (int) $user->hr_user_id => 'Employee ID now belongs to someone else in HR',
                default => self::REASONS[$employee['status'] ?? ''] ?? null,
            };

            if ($reason) {
                $user->update(['is_active' => false, 'disabled_reason' => $reason]);
                $user->tokens()->delete();
                $disabled++;
            } elseif (is_string($employee['full_name'] ?? null) && $employee['full_name'] !== '' && $employee['full_name'] !== $user->name) {
                $user->update(['name' => $employee['full_name']]);
            }
        }

        $this->info("HR sync done. Disabled {$disabled}.");

        return self::SUCCESS;
    }
}
```

- [ ] **Step 4: Schedule it.** Append to `backend/routes/console.php`:

```php

// Switch off users whose HR employee is inactive, suspended or gone (Users page shows why).
Schedule::command('queue:sync-hr-employees')
    ->everyFifteenMinutes()
    ->withoutOverlapping();
```

- [ ] **Step 5: Run the whole suite**

Run: `wsl docker exec mwc_queue_app php artisan test`
Expected: PASS.

- [ ] **Step 6: Live check**

Run: `wsl docker exec mwc_queue_scheduler php artisan schedule:list`
Expected: a line with `*/15 * * * *` and `queue:sync-hr-employees` beside the existing entries.

Run: `wsl docker exec mwc_queue_app php artisan queue:sync-hr-employees`
Expected: `HR sync done. Disabled 0.` — no user has `hr_user_id` yet, so nothing is checked.

---

### Task 5: Users page — pick from HR, show reasons

**Files:**
- Modify: `frontend/src/pages/UsersPage.jsx`

**Interfaces:**
- Consumes: `GET /api/hr/employees?q=`, `POST /api/users {employee_id, role, password, password_confirmation}`, user rows with `hr_user_id`, `disabled_reason` (Task 2).

- [ ] **Step 1: List row.** In `UsersPage.jsx`, replace

```jsx
              <span className="u-names"><b>{u.name}</b><span>@{u.username}</span></span>
```

with

```jsx
              <span className="u-names">
                <b>{u.name}</b>
                <span>{u.hr_user_id ? `ID ${u.username} · HR` : `@${u.username} · Local`}</span>
                {!u.is_active && u.disabled_reason && <span style={{ color: '#b45309' }}>{u.disabled_reason}</span>}
              </span>
```

and change the search placeholder `"Search name or username"` to `"Search name or employee ID"`.

- [ ] **Step 2: Replace the whole `AddUserModal` function with:**

```jsx
function AddUserModal({ onClose, onSaved }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [picked, setPicked] = useState(null)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [role, setRole] = useState('staff')
  const [show, setShow] = useState(false)
  const { error, setError, busy, submit } = useSubmit(onSaved)
  const timer = useRef()

  const search = (q) => {
    setQuery(q)
    setError('')
    clearTimeout(timer.current)
    if (q.trim().length < 2) { setResults([]); return }
    timer.current = setTimeout(async () => {
      setSearching(true)
      try {
        const { data } = await api.get('/hr/employees', { params: { q: q.trim() } })
        setResults(data)
      } catch (err) {
        setResults([])
        setError(errorMessage(err))
      } finally {
        setSearching(false)
      }
    }, 280)
  }

  const pick = (e) => { setPicked(e); setQuery(''); setResults([]); setError('') }

  const save = () => {
    if (!picked) return setError('Pick an employee from HR.')
    if (password.length < 8) return setError('Password must be at least 8 characters.')
    if (password !== confirm) return setError('Passwords do not match.')
    submit(() => api.post('/users', { employee_id: picked.employee_id, role, password, password_confirmation: confirm }), `${picked.full_name} added`)
  }

  return (
    <Modal title="Add user" subtitle="Pick an employee from HR. They sign in with their employee ID." onClose={onClose}>
      <div className="field">
        <span className="field-label">Employee</span>
        {picked ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, border: '1px solid #e5e7eb', borderRadius: 10, padding: '10px 12px' }}>
            <span className="u-names"><b>{picked.full_name}</b><span>ID {picked.employee_id}{picked.position ? ` · ${picked.position}` : ''}</span></span>
            <button type="button" className="btn-outline-sm" onClick={() => setPicked(null)}>Change</button>
          </div>
        ) : (
          <>
            <input className="modal-input" value={query} onChange={(e) => search(e.target.value)} placeholder="Type a name or employee ID" autoComplete="off" autoFocus />
            {searching && <span className="modal-note">Searching HR…</span>}
            {results.length > 0 && (
              <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid #e5e7eb', borderRadius: 10, marginTop: 6 }}>
                {results.map((e) => (
                  <button type="button" key={e.employee_id} onClick={() => pick(e)}
                    style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', background: 'none', border: 0, borderBottom: '1px solid #f3f4f6', cursor: 'pointer' }}>
                    <b>{e.full_name}</b>
                    <span style={{ display: 'block', fontSize: 12, color: '#6b7280' }}>ID {e.employee_id}{e.position ? ` · ${e.position}` : ''}{e.department_name ? ` · ${e.department_name}` : ''}</span>
                  </button>
                ))}
              </div>
            )}
            {!searching && query.trim().length >= 2 && results.length === 0 && !error && <span className="modal-note">No active employee matches.</span>}
          </>
        )}
      </div>
      <label className="field">
        <span className="field-label">Password</span>
        <PasswordInput value={password} onChange={(v) => { setPassword(v); setError('') }} placeholder="At least 8 characters" show={show} onToggle={() => setShow(!show)} />
      </label>
      <label className="field">
        <span className="field-label">Confirm password</span>
        <PasswordInput value={confirm} onChange={(v) => { setConfirm(v); setError('') }} placeholder="Re-enter password" show={show} onToggle={() => setShow(!show)} />
      </label>
      <ErrorBox>{error}</ErrorBox>
      <div className="field">
        <span className="field-label">Role</span>
        <Segmented className="lg full" options={ROLES} value={role} onChange={setRole} />
      </div>
      <Actions onClose={onClose} onSave={save} busy={busy} label="Add user" />
    </Modal>
  )
}
```

Change the first import line to `import { useCallback, useEffect, useRef, useState } from 'react'`.

(`useSubmit` already keeps the dialog open and shows the server's first error on failure, so HR-down and duplicate errors appear in the dialog.)

- [ ] **Step 3: Compile check** (the Vite dev server reloads live; this only checks for build errors without touching `dist`)

Run: `wsl docker exec mwc_queue_node sh -c "npx vite build --outDir /tmp/vitecheck --emptyOutDir 2>&1 | tail -3"`
Expected: `✓ built in …`, no errors.

- [ ] **Step 4: Suite still green**

Run: `wsl docker exec mwc_queue_app php artisan test`
Expected: PASS.

---

### Task 6: Cutover (destructive; needs the user's go-ahead and an off-hours time)

**Files:**
- Modify: `docker-compose.yml`

- [ ] **Step 1: STOP and confirm with the user**: the time (outside clinic hours) and the list in Step 3. Do not continue without an explicit go.

- [ ] **Step 2: `extra_hosts`.** In `docker-compose.yml`, add to both `app` and `scheduler` (after `restart: unless-stopped`):

```yaml
    # HR's API is reached through the host (HR_API_URL), not HR's Docker network.
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

Then: `wsl bash -lc "cd ~/projects/mwc_queueing && docker compose up -d app scheduler"` and repeat Task 1 Step 8's live check (expected: both containers still reach HR).

- [ ] **Step 3: Preview** (read-only script): counts of users other than `mac`, their tokens, service points with a user assigned (department + number + user), ticket_calls with a user.

- [ ] **Step 4: Back up** (script):

```sh
mkdir -p ~/projects/mwc_queueing/backups
docker exec mwc_queue_mysql sh -c 'mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" mwc_queueing' | gzip > ~/projects/mwc_queueing/backups/manual-2026-10-08-before-user-reset.sql.gz
zcat ~/projects/mwc_queueing/backups/manual-2026-10-08-before-user-reset.sql.gz | grep -c 'INSERT INTO `users`'
```

Expected: file exists, count ≥ 1. Stop if not.

- [ ] **Step 5: Reset** (script, one transaction):

```sql
START TRANSACTION;
DELETE t FROM personal_access_tokens t JOIN users u ON t.tokenable_id = u.id AND t.tokenable_type = 'App\\Models\\User' WHERE u.username <> 'mac';
DELETE FROM users WHERE username <> 'mac';
COMMIT;
SELECT id, username, role, is_active FROM users;
SELECT COUNT(*) assigned_points FROM service_points WHERE user_id IS NOT NULL;
```

Expected: only `mac` remains; `assigned_points` = 0 (FKs nulled them).

- [ ] **Step 6: Live check with the user.** They add a real employee in Admin → Users, sign in with the employee ID on another browser, and assign them a service point. Hand over the Step 3 list so they can reassign stations.

---

### Task 7: Wrap-up

- [ ] **Step 1:** Run the suite once more: `wsl docker exec mwc_queue_app php artisan test` → PASS.
- [ ] **Step 2:** Update the Claude memory note `mwc-docker-stacks.md`: mwc_queueing now uses the HR-directory account pattern (HR via `host.docker.internal:8033` because its service names collide with HR's; `queue:sync-hr-employees` every 15 min in `mwc_queue_scheduler`, revokes tokens; `mac` is the local admin). Point to this plan and spec.
