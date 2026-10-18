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

/** Admin → Dashboard → "Move a number": undo a wrong Done/Skip, or move a patient to another department. */
class MoveTicketTest extends TestCase
{
    use RefreshDatabase;

    private Department $opd;

    private Department $lab;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->freezeSecond();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
        $this->opd = Department::where('code', 'OPD')->first();
        $this->lab = Department::where('code', '!=', 'OPD')->first();
        $this->admin = User::where('username', 'msantos')->first();
        Sanctum::actingAs($this->admin);
    }

    private function issue(Department $dept, string $type, int $minutesAgo, array $attrs = []): Ticket
    {
        $ticket = app(TicketIssuer::class)->issue($dept, $type, now()->subMinutes($minutesAgo));
        if ($attrs) {
            $ticket->update($attrs);
        }

        return $ticket->fresh();
    }

    private function move(Ticket $ticket, Department $to)
    {
        return $this->postJson("/api/tickets/{$ticket->id}/move", ['department_id' => $to->id]);
    }

    public function test_a_wrong_done_goes_back_to_the_end_of_its_own_queue(): void
    {
        $done = $this->issue($this->opd, 'regular', 30, ['status' => 'done', 'called_at' => now()->subMinutes(10), 'completed_at' => now()->subMinutes(5)]);
        $waiting = $this->issue($this->opd, 'regular', 20);

        $this->move($done, $this->opd)->assertOk()
            ->assertJsonPath('ticket.number', $done->number)
            ->assertJsonPath('ticket.status', 'waiting')
            ->assertJsonPath('ticket.department.id', $this->opd->id);

        $old = $done->fresh();
        $this->assertSame('transferred', $old->status, 'a wrong Done no longer counts as served');
        $this->assertEquals(now()->subMinutes(5), $old->completed_at, 'the original close time is kept');

        $new = Ticket::query()->latest('id')->first();
        $this->assertNotSame($done->id, $new->id);
        $this->assertSame($done->number, $new->number);
        $this->assertSame($done->lane, $new->lane);
        $this->assertSame($done->patient_type, $new->patient_type);
        $this->assertSame('waiting', $new->status);
        $this->assertSame($this->opd->id, $new->transferred_from_department_id);
        $this->assertSame($this->admin->id, $new->moved_by_user_id);
        $this->assertEquals(now(), $new->issued_at, 'the patient joins the back of the queue');
        $this->assertTrue($new->issued_at->gt($waiting->issued_at));
    }

    public function test_a_skipped_ticket_can_move_to_another_department(): void
    {
        $skipped = $this->issue($this->opd, 'senior', 15, ['status' => 'skipped', 'called_at' => now()->subMinutes(8), 'skipped_at' => now()->subMinutes(7)]);

        $this->move($skipped, $this->lab)->assertOk()
            ->assertJsonPath('ticket.department.id', $this->lab->id);

        $this->assertSame('transferred', $skipped->fresh()->status);
        $this->assertNotNull($skipped->fresh()->completed_at);
        $new = Ticket::query()->latest('id')->first();
        $this->assertSame($this->lab->id, $new->department_id);
        $this->assertSame('priority', $new->lane);
    }

    public function test_a_waiting_ticket_can_only_move_to_a_different_department(): void
    {
        $waiting = $this->issue($this->opd, 'regular', 10);

        $this->move($waiting, $this->opd)->assertStatus(422)->assertJsonValidationErrors('queue');
        $this->assertSame('waiting', $waiting->fresh()->status);

        $this->move($waiting, $this->lab)->assertOk();
        $this->assertSame('transferred', $waiting->fresh()->status);
    }

    public function test_serving_transferred_and_expired_tickets_cannot_be_moved(): void
    {
        foreach (['serving', 'transferred', 'expired'] as $status) {
            $ticket = $this->issue($this->opd, 'regular', 10, ['status' => $status]);
            $this->move($ticket, $this->lab)->assertStatus(422)->assertJsonValidationErrors('queue');
            $this->assertSame($status, $ticket->fresh()->status);
        }
        $this->assertSame(3, Ticket::count(), 'nothing was created');
    }

    public function test_only_todays_tickets_can_be_moved(): void
    {
        $old = $this->issue($this->opd, 'regular', 0, ['status' => 'done']);
        $old->update(['issued_date' => today()->subDay(), 'issued_at' => now()->subDay()]);

        $this->move($old, $this->opd)->assertStatus(422)->assertJsonValidationErrors('queue');
        $this->assertSame('done', $old->fresh()->status);
    }

    public function test_only_admins_can_find_or_move_tickets(): void
    {
        $ticket = $this->issue($this->opd, 'regular', 10, ['status' => 'done']);
        Sanctum::actingAs(User::where('username', 'jreyes')->first());

        $this->getJson('/api/tickets/find?number='.$ticket->number)->assertForbidden();
        $this->move($ticket, $this->opd)->assertForbidden();
        $this->assertSame('done', $ticket->fresh()->status);
    }

    public function test_find_accepts_loose_input_and_returns_the_latest_copy_of_a_number(): void
    {
        $first = $this->issue($this->opd, 'regular', 30, ['status' => 'done']);
        $this->move($first, $this->lab)->assertOk();
        $latest = Ticket::query()->latest('id')->first();

        foreach (['r'.ltrim(substr($first->number, 2), '0'), strtolower($first->number), ' '.$first->number.' '] as $typed) {
            $this->getJson('/api/tickets/find?number='.urlencode($typed))->assertOk()
                ->assertJsonPath('ticket.id', $latest->id)
                ->assertJsonPath('ticket.number', $first->number)
                ->assertJsonPath('ticket.status', 'waiting')
                ->assertJsonPath('ticket.department.id', $this->lab->id)
                ->assertJsonPath('ticket.movable', true)
                ->assertJsonPath('ticket.moved_by', $this->admin->name);
        }
    }

    public function test_find_explains_unknown_and_unmovable_numbers(): void
    {
        $this->getJson('/api/tickets/find?number=R-999')->assertStatus(422)->assertJsonValidationErrors('number');
        $this->getJson('/api/tickets/find?number=hello')->assertStatus(422)->assertJsonValidationErrors('number');

        $serving = $this->issue($this->opd, 'regular', 10, ['status' => 'serving']);
        $this->getJson('/api/tickets/find?number='.$serving->number)->assertOk()
            ->assertJsonPath('ticket.movable', false)
            ->assertJsonPath('ticket.reason', fn ($r) => is_string($r) && $r !== '');
    }

    public function test_the_day_report_shows_who_moved_a_ticket(): void
    {
        $done = $this->issue($this->opd, 'regular', 30, ['status' => 'done']);
        $this->move($done, $this->opd)->assertOk();

        $rows = collect($this->getJson('/api/reports/tickets?date='.today()->toDateString())->assertOk()->json('tickets'));
        $this->assertSame([null, $this->admin->name], $rows->pluck('moved_by')->all());
    }
}
