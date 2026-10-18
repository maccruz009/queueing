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

/** Staff console → Done tab: today's Done numbers of the department, and Transfer to fix a wrong Done. */
class StaffDoneTransferTest extends TestCase
{
    use RefreshDatabase;

    private Department $opd;

    private Department $lab;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
        $this->opd = Department::where('code', 'OPD')->first();
        $this->lab = Department::where('code', 'LAB')->first();
    }

    /** jreyes → OPD Window 1, acruz → OPD Window 2, gtan → LAB Window 1 */
    private function actAs(string $username): void
    {
        $this->app['auth']->forgetGuards();
        Sanctum::actingAs(User::where('username', $username)->first());
    }

    /** Issue, call and mark Done at the signed-in staff's window. */
    private function serve(Department $dept, string $type = 'regular'): Ticket
    {
        $ticket = app(TicketIssuer::class)->issue($dept, $type);
        $this->postJson('/api/staff/call', ['ticket_id' => $ticket->id])->assertOk();
        $this->postJson('/api/staff/done')->assertOk();

        return $ticket->fresh();
    }

    public function test_done_tab_lists_todays_done_numbers_of_the_department_latest_first(): void
    {
        $this->actAs('jreyes');
        $first = $this->serve($this->opd);
        $this->travel(1)->minutes();
        $this->actAs('acruz');
        $second = $this->serve($this->opd, 'senior');
        $this->travel(1)->minutes();
        $this->actAs('gtan');
        $this->serve($this->lab); // another department: not listed
        $old = app(TicketIssuer::class)->issue($this->opd, 'regular');
        $old->update(['status' => 'done', 'issued_date' => today()->subDay(), 'completed_at' => now()->subDay()]); // yesterday: not listed

        $this->actAs('jreyes');
        $done = $this->getJson('/api/staff/console')->assertOk()->json('done');
        $this->assertSame([$second->number, $first->number], array_column($done, 'number'));
        $this->assertSame(2, $done[0]['point_number']);
        $this->assertSame(strtok(User::where('username', 'acruz')->value('name'), ' '), $done[0]['served_by']); // first name only

        User::where('username', 'acruz')->update(['name' => 'Magtibay, April Ann Panopio']); // HR format
        $this->assertSame('April', $this->getJson('/api/staff/console')->json('done.0.served_by'));
        $this->assertNotNull($done[0]['completed_at']);
    }

    public function test_transfer_from_the_done_tab_moves_the_number_to_the_back_of_another_queue(): void
    {
        $this->actAs('acruz');
        $ticket = $this->serve($this->opd, 'senior');
        $this->actAs('jreyes'); // a colleague at another window of the same department

        $res = $this->postJson("/api/staff/done/{$ticket->id}/transfer", ['department_id' => $this->lab->id])->assertOk();
        $this->assertSame([], $res->json('done'));
        $this->assertSame(0, $res->json('stats.served'));

        $this->assertSame('transferred', $ticket->fresh()->status);
        $copy = Ticket::where('department_id', $this->lab->id)->where('number', $ticket->number)->first();
        $this->assertSame('waiting', $copy->status);
        $this->assertSame('priority', $copy->lane);
        $this->assertSame($this->opd->id, $copy->transferred_from_department_id);
        $this->assertSame(User::where('username', 'jreyes')->value('id'), $copy->moved_by_user_id);

        // LAB sees it waiting, "from OPD".
        $this->actAs('gtan');
        $next = collect($this->getJson('/api/staff/console')->json('up_next'))->firstWhere('number', $ticket->number);
        $this->assertSame('OPD', $next['transferred_from']);
    }

    public function test_a_number_cannot_be_transferred_twice(): void
    {
        $this->actAs('jreyes');
        $ticket = $this->serve($this->opd);
        $this->postJson("/api/staff/done/{$ticket->id}/transfer", ['department_id' => $this->lab->id])->assertOk();

        $this->postJson("/api/staff/done/{$ticket->id}/transfer", ['department_id' => $this->lab->id])
            ->assertStatus(422)->assertJsonPath('errors.queue.0', "{$ticket->number} is no longer marked Done (a colleague may have transferred it already).");
        $this->assertSame(1, Ticket::where('department_id', $this->lab->id)->count());
    }

    public function test_refuses_other_departments_old_numbers_same_or_inactive_target(): void
    {
        $this->actAs('gtan');
        $labTicket = $this->serve($this->lab);
        $this->actAs('jreyes');
        $ticket = $this->serve($this->opd);

        $this->postJson("/api/staff/done/{$labTicket->id}/transfer", ['department_id' => $this->opd->id])
            ->assertStatus(422)->assertJsonPath('errors.queue.0', "{$labTicket->number} is not from OPD.");

        $this->postJson("/api/staff/done/{$ticket->id}/transfer", ['department_id' => $this->opd->id])
            ->assertStatus(422)->assertJsonPath('errors.queue.0', 'Pick a different department to transfer to.');

        $xry = Department::where('code', 'XRY')->first();
        $xry->servicePoints()->update(['user_id' => null]);
        $xry->update(['is_active' => false]);
        $this->postJson("/api/staff/done/{$ticket->id}/transfer", ['department_id' => $xry->id])
            ->assertStatus(422)->assertJsonPath('errors.queue.0', 'X-ray is not taking patients right now.');

        $ticket->update(['issued_date' => today()->subDay()]);
        $this->postJson("/api/staff/done/{$ticket->id}/transfer", ['department_id' => $this->lab->id])
            ->assertStatus(422)->assertJsonPath('errors.queue.0', 'Only today\'s numbers can be transferred.');

        $this->assertSame('done', $ticket->fresh()->status);
    }

    public function test_works_while_the_window_is_serving_someone_else(): void
    {
        $this->actAs('jreyes');
        $ticket = $this->serve($this->opd);
        $now = app(TicketIssuer::class)->issue($this->opd, 'regular');
        $this->postJson('/api/staff/call', ['ticket_id' => $now->id])->assertOk();

        $res = $this->postJson("/api/staff/done/{$ticket->id}/transfer", ['department_id' => $this->lab->id])->assertOk();
        $this->assertSame($now->number, $res->json('current.number'));
        $this->assertSame('serving', $now->fresh()->status);
    }
}
