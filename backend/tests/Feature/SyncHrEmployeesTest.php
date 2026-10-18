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

    public function test_a_misconfigured_hr_address_disables_nobody(): void
    {
        $user = $this->linked('1001');
        $token = $user->createToken('mmg-queue');
        Http::fake(['*' => Http::response(['message' => 'The route api/external/employees/1001 could not be found.'], 404)]);

        $this->artisan('queue:sync-hr-employees')->assertExitCode(1);

        $this->assertSame([true, null, 1], [$user->fresh()->is_active, $user->fresh()->disabled_reason, $user->tokens()->count()]);
    }

    public function test_the_sync_is_scheduled_every_15_minutes(): void
    {
        $this->artisan('schedule:list')->expectsOutputToContain('queue:sync-hr-employees')->assertExitCode(0);

        $event = collect(app(\Illuminate\Console\Scheduling\Schedule::class)->events())
            ->first(fn ($e) => str_contains($e->command ?? '', 'queue:sync-hr-employees'));
        $this->assertSame('*/15 * * * *', $event?->expression);
    }
}
