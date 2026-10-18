<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Ticket;
use App\Models\User;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * Admin → Setup → Active switch: a department that isn't using the system yet is hidden
 * everywhere patients and staff pick one, but stays in Reports. Switching off is refused
 * while it still has patients today or staff on its windows.
 */
class DepartmentActiveTest extends TestCase
{
    use RefreshDatabase;

    private Department $opd;

    private Department $lab;

    private Department $bill;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
        $this->opd = Department::where('code', 'OPD')->first();
        $this->lab = Department::where('code', 'LAB')->first();
        // A department nobody works in yet: one window, no staff.
        $this->bill = Department::create(['code' => 'BILL', 'name' => 'Billing', 'sort_order' => 99]);
        $this->bill->servicePoints()->create(['number' => 1, 'is_open' => false]);
        $this->admin = User::where('username', 'msantos')->first();
    }

    private function asAdmin(): void
    {
        $this->app['auth']->forgetGuards();
        Sanctum::actingAs($this->admin);
    }

    private function setActive(Department $d, bool $on)
    {
        $this->asAdmin();

        return $this->patchJson("/api/departments/{$d->id}", ['is_active' => $on]);
    }

    private function deactivateBilling(): void
    {
        $this->setActive($this->bill, false)->assertOk();
        $this->assertFalse($this->bill->fresh()->is_active);
    }

    // ---- switching off / on ----

    public function test_departments_are_active_by_default_and_setup_lists_inactive_ones_too(): void
    {
        $this->assertTrue(Department::create(['code' => 'NEW', 'name' => 'New'])->fresh()->is_active);

        $this->deactivateBilling();
        $this->asAdmin();
        $row = collect($this->getJson('/api/departments')->assertOk()->json())->firstWhere('code', 'BILL');
        $this->assertNotNull($row, 'Setup still lists it');
        $this->assertFalse($row['is_active']);
    }

    public function test_switching_off_is_refused_while_patients_are_waiting_or_being_served(): void
    {
        $waiting = app(TicketIssuer::class)->issue($this->bill, 'regular');
        $serving = app(TicketIssuer::class)->issue($this->bill, 'senior');
        $serving->update(['status' => 'serving', 'called_at' => now()]);

        $res = $this->setActive($this->bill, false)->assertStatus(422);
        $msg = $res->json('errors.is_active.0');
        $this->assertStringContainsString('2 patients', $msg);
        $this->assertStringContainsString($waiting->number, $msg);
        $this->assertStringContainsString($serving->number, $msg);
        $this->assertTrue($this->bill->fresh()->is_active);

        // Done / skipped / transferred patients don't block it.
        $waiting->update(['status' => 'done']);
        $serving->update(['status' => 'skipped']);
        $this->deactivateBilling();
    }

    public function test_yesterdays_leftovers_dont_block_switching_off(): void
    {
        $old = app(TicketIssuer::class)->issue($this->bill, 'regular');
        $old->update(['issued_date' => today()->subDay(), 'issued_at' => now()->subDay()]);

        $this->deactivateBilling();
    }

    public function test_switching_off_is_refused_while_staff_are_assigned_to_its_windows(): void
    {
        // Seeded: jreyes and acruz on OPD Windows 1 and 2.
        $res = $this->setActive($this->opd, false)->assertStatus(422);
        $msg = $res->json('errors.is_active.0');
        $this->assertStringContainsString('Window 1', $msg);
        $this->assertStringContainsString('Window 2', $msg);
        $this->assertStringContainsString('Unassign them first', $msg);
        $this->assertTrue($this->opd->fresh()->is_active);
    }

    public function test_switching_back_on_is_never_blocked(): void
    {
        $this->deactivateBilling();
        $this->setActive($this->bill, true)->assertOk();
        $this->assertTrue($this->bill->fresh()->is_active);
    }

    public function test_staff_cannot_be_assigned_to_an_inactive_departments_window(): void
    {
        $this->deactivateBilling();
        $staff = User::where('username', 'gtan')->first();
        $window = $this->bill->servicePoints()->first();

        $this->asAdmin();
        $this->patchJson("/api/service-points/{$window->id}", ['user_id' => $staff->id])
            ->assertStatus(422)
            ->assertJsonPath('errors.user_id.0', 'Billing is inactive. Switch it on in Setup before assigning staff.');
        $this->assertNull($window->fresh()->user_id);

        // Unassigning (or other window changes) still works.
        $this->patchJson("/api/service-points/{$window->id}", ['user_id' => null])->assertOk();
    }

    // ---- hidden where patients and staff pick a department ----

    public function test_the_kiosk_neither_offers_nor_issues_for_an_inactive_department(): void
    {
        $this->deactivateBilling();
        $this->app['auth']->forgetGuards();

        $codes = collect($this->getJson('/api/kiosk/departments')->assertOk()->json())->pluck('code');
        $this->assertNotContains('BILL', $codes);
        $this->assertContains('OPD', $codes);

        $this->postJson('/api/kiosk/tickets', ['department_id' => $this->bill->id, 'patient_type' => 'regular'])
            ->assertStatus(422)
            ->assertJsonPath('errors.department_id.0', 'Billing is not taking patients right now.');
        $this->assertSame(0, Ticket::where('department_id', $this->bill->id)->count());
    }

    public function test_staff_cannot_transfer_to_an_inactive_department(): void
    {
        $this->deactivateBilling();
        app(TicketIssuer::class)->issue($this->opd, 'regular');
        $this->app['auth']->forgetGuards();
        Sanctum::actingAs(User::where('username', 'jreyes')->first()); // OPD Window 1

        $console = $this->postJson('/api/staff/call')->assertOk();
        $ids = collect($console->json('transfer_departments'))->pluck('id');
        $this->assertNotContains($this->bill->id, $ids);
        $this->assertContains($this->lab->id, $ids);

        $this->postJson('/api/staff/transfer', ['department_id' => $this->bill->id])
            ->assertStatus(422)
            ->assertJsonPath('errors.queue.0', 'Billing is not taking patients right now.');
        $this->assertSame(0, Ticket::where('department_id', $this->bill->id)->count());
    }

    public function test_admin_cannot_move_a_number_to_an_inactive_department(): void
    {
        $this->deactivateBilling();
        $ticket = app(TicketIssuer::class)->issue($this->opd, 'regular');

        $this->asAdmin();
        $this->postJson("/api/tickets/{$ticket->id}/move", ['department_id' => $this->bill->id])
            ->assertStatus(422)
            ->assertJsonPath('errors.queue.0', 'Billing is not taking patients right now.');
        $this->assertSame('waiting', $ticket->fresh()->status);
    }

    public function test_boards_flow_and_dashboard_hide_an_inactive_department(): void
    {
        $this->deactivateBilling();

        $this->app['auth']->forgetGuards();
        // A TV still set to show Billing simply doesn't show it.
        $board = $this->getJson('/api/board?dept=OPD,BILL')->assertOk();
        $this->assertSame(['OPD'], collect($board->json('departments'))->pluck('code')->all());
        $this->assertNotContains('BILL', collect($this->getJson('/api/board?dept=ALL')->json('departments'))->pluck('code'));
        // A TV showing only inactive departments falls back like an unknown code (first active one).
        $this->assertNotContains('BILL', collect($this->getJson('/api/board?dept=BILL')->json('departments'))->pluck('code'));

        $this->assertNotContains('BILL', collect($this->getJson('/api/flow')->assertOk()->json('departments'))->pluck('code'));
        $this->assertNotContains('BILL', collect($this->getJson('/api/flow?dept=BILL,OPD')->json('departments'))->pluck('code'));

        $this->asAdmin();
        $this->assertNotContains('BILL', collect($this->getJson('/api/dashboard')->assertOk()->json('departments'))->pluck('code'));
    }

    public function test_reports_still_show_an_inactive_departments_history(): void
    {
        $ticket = app(TicketIssuer::class)->issue($this->bill, 'regular');
        $ticket->update(['status' => 'done', 'called_at' => now(), 'completed_at' => now()]);
        $this->deactivateBilling();

        $this->asAdmin();
        $day = today()->toDateString();
        $summary = json_encode($this->getJson("/api/reports/summary?from={$day}&to={$day}")->assertOk()->json());
        $this->assertStringContainsString('Billing', $summary);
        $rows = $this->getJson("/api/reports/tickets?date={$day}")->assertOk()->json('tickets');
        $this->assertStringContainsString('Billing', json_encode($rows));
    }
}
