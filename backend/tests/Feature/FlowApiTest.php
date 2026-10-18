<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Ticket;
use App\Models\User;
use App\Services\QueueDesk;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/** /api/flow: the live patient-flow screen. Public and read-only, ticket numbers only. */
class FlowApiTest extends TestCase
{
    use RefreshDatabase;

    private Department $opd;

    protected function setUp(): void
    {
        parent::setUp();
        $this->freezeSecond();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
        $this->opd = Department::where('code', 'OPD')->first();
    }

    private function issue(Department $dept, string $type, int $minutesAgo = 5): Ticket
    {
        return app(TicketIssuer::class)->issue($dept, $type, now()->subMinutes($minutesAgo));
    }

    public function test_it_lists_departments_in_setup_order_with_their_windows(): void
    {
        $res = $this->getJson('/api/flow')->assertOk();

        $expected = Department::query()->orderBy('sort_order')->orderBy('id')->pluck('code')->all();
        $this->assertSame($expected, array_column($res->json('departments'), 'code'));

        $opd = collect($res->json('departments'))->firstWhere('code', 'OPD');
        $this->assertSame(['id', 'code', 'name', 'icon', 'unit_label', 'points'], array_keys($opd));
        $this->assertSame(['id', 'number', 'is_open'], array_keys($opd['points'][0]));
    }

    public function test_it_returns_todays_active_tickets_with_numbers_only(): void
    {
        $waiting = $this->issue($this->opd, 'regular');
        $priority = $this->issue($this->opd, 'senior');
        $done = $this->issue($this->opd, 'regular');
        $done->update(['status' => 'done']);
        $old = $this->issue($this->opd, 'regular');
        $old->update(['issued_date' => today()->subDay()]);

        $tickets = collect($this->getJson('/api/flow')->assertOk()->json('tickets'));

        $this->assertEqualsCanonicalizing([$waiting->number, $priority->number], $tickets->pluck('number')->all());
        $this->assertSame(
            ['number', 'priority', 'department', 'status', 'issued_at', 'called_at', 'point_id', 'call_id'],
            array_keys($tickets->first()),
            'no ids, names or other personal data'
        );
        $this->assertTrue($tickets->firstWhere('number', $priority->number)['priority']);
        $this->assertFalse($tickets->firstWhere('number', $waiting->number)['priority']);
        $this->assertSame('OPD', $tickets->first()['department']);
    }

    public function test_a_called_ticket_has_its_window_and_latest_call(): void
    {
        $ticket = $this->issue($this->opd, 'regular');
        $staff = User::where('username', 'jreyes')->first(); // OPD Window 1
        $point = $staff->servicePoint;
        $point->update(['is_open' => true]);
        $desk = app(QueueDesk::class);
        $desk->call($point, $staff);

        $first = collect($this->getJson('/api/flow')->json('tickets'))->firstWhere('number', $ticket->number);
        $this->assertSame('serving', $first['status']);
        $this->assertSame($point->id, $first['point_id']);
        $this->assertNotNull($first['called_at']);

        $desk->recall($point, $staff);
        $again = collect($this->getJson('/api/flow')->json('tickets'))->firstWhere('number', $ticket->number);
        $this->assertGreaterThan($first['call_id'], $again['call_id'], 'a recall gives a new call id, so the screen flashes again');
    }

    public function test_dept_filter_works_like_the_boards(): void
    {
        $lab = Department::where('code', '!=', 'OPD')->orderBy('id')->first();
        $this->issue($this->opd, 'regular');
        $this->issue($lab, 'regular');

        $res = $this->getJson('/api/flow?dept='.strtolower($lab->code))->assertOk();
        $this->assertSame([$lab->code], array_column($res->json('departments'), 'code'));
        $this->assertSame([$lab->code], collect($res->json('tickets'))->pluck('department')->unique()->values()->all());
    }

    public function test_it_reports_todays_totals(): void
    {
        $this->issue($this->opd, 'regular');
        $this->issue($this->opd, 'regular')->update(['status' => 'done']);

        $this->getJson('/api/flow')->assertOk()
            ->assertJsonPath('stats.issued', 2)
            ->assertJsonPath('stats.done', 1);
    }

    public function test_the_old_sandbox_option_is_ignored(): void
    {
        $ticket = $this->issue($this->opd, 'regular');

        $this->getJson('/api/flow?sandbox=1')->assertOk()->assertJsonPath('tickets.0.number', $ticket->number);
    }
}
