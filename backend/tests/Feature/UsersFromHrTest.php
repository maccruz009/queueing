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
