<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Setting;
use App\Models\Ticket;
use App\Models\TicketCall;
use App\Models\User;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class StaffApiTest extends TestCase
{
    use RefreshDatabase;

    private Department $opd;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
        $this->opd = Department::where('code', 'OPD')->first();
    }

    /** jreyes → OPD Window 1, acruz → OPD Window 2 */
    private function actAs(string $username): User
    {
        $user = User::where('username', $username)->first();
        Sanctum::actingAs($user);

        return $user;
    }

    private function issue(string $type, int $minutesAgo): Ticket
    {
        return app(TicketIssuer::class)->issue($this->opd, $type, now()->subMinutes($minutesAgo));
    }

    public function test_console_shows_assignment_and_rule_ordered_queue(): void
    {
        $this->issue('regular', 30); // R-001
        $this->issue('regular', 25); // R-002
        $this->issue('regular', 20); // R-003
        $this->issue('senior', 28);  // P-001
        $this->actAs('jreyes');

        $res = $this->getJson('/api/staff/console')->assertOk();
        $res->assertJsonPath('assigned', true)
            ->assertJsonPath('department.code', 'OPD')
            ->assertJsonPath('point.number', 1)
            ->assertJsonPath('ratio', 2)
            ->assertJsonPath('waiting.regular', 3)
            ->assertJsonPath('waiting.priority', 1)
            ->assertJsonPath('current', null);
        // P-001 arrived before R-002, so it goes right after R-001 (arrival wins below the ratio).
        $this->assertSame(['R-001', 'P-001', 'R-002', 'R-003'], array_column($res->json('up_next'), 'number'));
        $this->assertCount(4, $res->json('transfer_departments'));
    }

    public function test_unassigned_staff_and_admins(): void
    {
        $this->actAs('rdelacruz')->servicePoint()->update(['user_id' => null]);
        $this->getJson('/api/staff/console')->assertOk()->assertJsonPath('assigned', false);
        $this->postJson('/api/staff/call')->assertStatus(422);

        $this->actAs('msantos');
        $this->getJson('/api/staff/console')->assertForbidden();
    }

    public function test_call_next_follows_the_rule_and_logs_calls(): void
    {
        Setting::put(Setting::PRIORITY_RATIO, '1');
        $this->issue('regular', 30);
        $this->issue('regular', 25);
        $this->issue('pwd', 20);
        $this->actAs('jreyes');

        $this->postJson('/api/staff/call')->assertOk()->assertJsonPath('current.number', 'R-001');
        $this->postJson('/api/staff/call')->assertStatus(422)
            ->assertJsonPath('errors.queue.0', 'Mark R-001 Done before calling another number.');
        $this->postJson('/api/staff/done')->assertOk()->assertJsonPath('stats.served', 1);
        $this->postJson('/api/staff/call')->assertOk()->assertJsonPath('current.number', 'P-001');
        $this->postJson('/api/staff/recall')->assertOk()->assertJsonPath('current.recall_count', 1);

        $this->assertSame(['call', 'call', 'recall'], TicketCall::orderBy('id')->pluck('kind')->all());
        $this->assertSame(0, $this->opd->fresh()->regular_run);
    }

    public function test_run_resets_at_day_rollover_and_ratio_changes_apply_mid_day(): void
    {
        $this->issue('regular', 10); // R-001 arrives first
        $this->issue('senior', 5);   // P-001 later
        $this->actAs('jreyes');

        // A run of 2 left over from yesterday reads as 0 today → arrival wins → R-001.
        $this->opd->update(['regular_run' => 2, 'regular_run_date' => today()->subDay()]);
        $this->assertSame(0, $this->opd->fresh()->runToday());
        $this->getJson('/api/staff/console')->assertJsonPath('up_next.0.number', 'R-001');

        // The same run of 2 recorded today hits the ratio → P-001 is forced first.
        $this->opd->update(['regular_run' => 2, 'regular_run_date' => today()]);
        $this->getJson('/api/staff/console')->assertJsonPath('up_next.0.number', 'P-001');

        // Admin raises the ratio to 3 mid-day: run 2 is below it again → R-001, and Call Next agrees.
        Setting::put(Setting::PRIORITY_RATIO, '3');
        $this->getJson('/api/staff/console')->assertJsonPath('up_next.0.number', 'R-001');
        $this->postJson('/api/staff/call')->assertJsonPath('current.number', 'R-001');
        $this->assertSame(3, $this->opd->fresh()->runToday());
    }

    public function test_closed_window_cannot_call(): void
    {
        $this->issue('regular', 5);
        $this->actAs('jreyes');

        $this->putJson('/api/staff/open', ['is_open' => false])->assertOk()->assertJsonPath('point.is_open', false);
        $this->postJson('/api/staff/call')->assertStatus(422)->assertJsonPath('errors.queue.0', 'Open your window to call patients.');
    }

    public function test_two_windows_never_share_a_ticket(): void
    {
        $this->issue('regular', 10);
        $this->issue('regular', 5);

        $this->actAs('jreyes');
        $this->postJson('/api/staff/call')->assertJsonPath('current.number', 'R-001');
        $this->actAs('acruz');
        $this->postJson('/api/staff/call')->assertJsonPath('current.number', 'R-002');
        $this->postJson('/api/staff/done');
        $this->postJson('/api/staff/call')->assertStatus(422)->assertJsonPath('errors.queue.0', 'No patients waiting right now.');
    }

    public function test_skip_then_recall_from_skipped_and_call_specific(): void
    {
        $r1 = $this->issue('regular', 10);
        $r2 = $this->issue('regular', 5);
        $this->actAs('jreyes');

        $this->postJson('/api/staff/call');
        $this->postJson('/api/staff/skip')->assertOk()
            ->assertJsonPath('current', null)
            ->assertJsonPath('skipped.0.number', 'R-001')
            ->assertJsonPath('stats.skipped', 1);

        // Call R-002 out of order, finish, then recall R-001 from Skipped.
        $this->postJson('/api/staff/call', ['ticket_id' => $r2->id])->assertJsonPath('current.number', 'R-002');
        $this->postJson('/api/staff/done');
        $runBefore = $this->opd->fresh()->runToday();
        $this->postJson('/api/staff/call', ['ticket_id' => $r1->id])->assertJsonPath('current.number', 'R-001')->assertJsonPath('skipped', []);
        $this->assertSame($runBefore + 1, $this->opd->fresh()->runToday(), 'a recall from Skipped is a pick and moves the run');
    }

    public function test_transfer_keeps_the_number_and_joins_the_back_of_the_queue(): void
    {
        $this->freezeSecond(); // the database stores whole seconds
        $lab = Department::where('code', 'LAB')->first();
        // LAB's own patient arrived 5 min ago: after the OPD ticket (10 min ago), before the transfer.
        app(TicketIssuer::class)->issue($lab, 'senior', now()->subMinutes(5));
        $original = $this->issue('pwd', 10);
        $this->actAs('jreyes');

        $this->postJson('/api/staff/call');
        $this->postJson('/api/staff/transfer', ['department_id' => $this->opd->id])->assertStatus(422);
        $this->postJson('/api/staff/transfer', ['department_id' => $lab->id])->assertOk()
            ->assertJsonPath('current', null)
            ->assertJsonPath('stats.transferred', 1);

        $moved = Ticket::where('department_id', $lab->id)->where('status', 'waiting')->orderByDesc('issued_at')->first();
        $this->assertSame('P-002', $original->number, 'numbers are shared: LAB already took P-001');
        $this->assertSame($original->number, $moved->number, 'a transfer keeps its number');
        $this->assertSame('priority', $moved->lane);
        $this->assertSame($this->opd->id, $moved->transferred_from_department_id);
        $this->assertEquals(now(), $moved->issued_at, 'a transfer is issued at the time of the transfer');
        $this->assertTrue($moved->issued_at->gt($original->issued_at));

        // It queues behind LAB's P-001, who arrived after the original ticket but before the transfer,
        // and the dashboard doesn't double count it as issued.
        $this->actAs('gtan');
        $res = $this->getJson('/api/staff/console');
        $this->assertSame([null, 'OPD'], array_column($res->json('up_next'), 'transferred_from'));
        $this->actAs('msantos');
        $this->getJson('/api/dashboard')->assertJsonPath('kpis.issued', 2);
    }

    public function test_change_own_password(): void
    {
        $this->actAs('jreyes');

        $this->putJson('/api/me/password', ['current_password' => 'nope', 'password' => 'secret12', 'password_confirmation' => 'secret12'])
            ->assertStatus(422)->assertJsonPath('message', 'Your current password is incorrect.');
        $this->putJson('/api/me/password', ['current_password' => 'password', 'password' => 'password', 'password_confirmation' => 'password'])
            ->assertStatus(422)->assertJsonPath('errors.password.0', 'New password must be different from the current one.');
        $this->putJson('/api/me/password', ['current_password' => 'password', 'password' => 'secret12', 'password_confirmation' => 'secret12'])
            ->assertOk();

        $this->postJson('/api/login', ['username' => 'jreyes', 'password' => 'secret12'])->assertOk();
    }
}
