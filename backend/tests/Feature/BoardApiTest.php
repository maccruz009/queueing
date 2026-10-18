<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\User;
use App\Services\QueueDesk;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class BoardApiTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
    }

    private function callAt(string $code, string $username, string $type): void
    {
        $dept = Department::where('code', $code)->first();
        app(TicketIssuer::class)->issue($dept, $type);
        $user = User::where('username', $username)->first();
        app(QueueDesk::class)->call($user->servicePoint, $user);
    }

    public function test_board_is_public_and_filters_departments(): void
    {
        $this->callAt('OPD', 'jreyes', 'senior');
        $this->callAt('CSH', 'mvillanueva', 'regular');

        $res = $this->getJson('/api/board?dept=opd')->assertOk();
        $res->assertJsonCount(1, 'departments')
            ->assertJsonPath('departments.0.code', 'OPD')
            ->assertJsonPath('departments.0.points.0.serving', 'P-001')
            ->assertJsonPath('departments.0.points.2.is_open', false)
            ->assertJsonCount(1, 'calls')
            ->assertJsonPath('calls.0.number', 'P-001')
            ->assertJsonPath('calls.0.lane', 'priority')
            ->assertJsonPath('calls.0.unit_label', 'Window')
            ->assertJsonPath('calls.0.point_number', 1);

        $this->getJson('/api/board?dept=OPD,CSH')->assertJsonCount(2, 'departments')->assertJsonCount(2, 'calls');
        $this->getJson('/api/board?dept=ALL')->assertJsonCount(5, 'departments');
        $this->getJson('/api/board?dept=NOPE')->assertJsonCount(1, 'departments');
    }

    public function test_next_in_line_matches_the_call_order(): void
    {
        $opd = Department::where('code', 'OPD')->first();
        $issuer = app(TicketIssuer::class);
        // The priority arrived first, so it is called first (the ratio only guarantees a minimum).
        $issuer->issue($opd, 'senior', now()->subMinutes(20)); // P-001
        foreach (range(1, 7) as $i) {
            $issuer->issue($opd, 'regular', now()->subMinutes(15 - $i)); // R-001..R-007
        }

        $res = $this->getJson('/api/board?dept=OPD')->assertOk()->assertJsonPath('ratio', 2);
        $this->assertSame(
            ['P-001', 'R-001', 'R-002', 'R-003', 'R-004', 'R-005', 'R-006', 'R-007'], // up to 12
            array_column($res->json('departments.0.next'), 'number'),
        );
        $this->assertSame('priority', $res->json('departments.0.next.0.lane'));

        // After Window 1 calls, the board's "next" and the staff "Call next" agree.
        $jose = User::where('username', 'jreyes')->first();
        $called = app(QueueDesk::class)->call($jose->servicePoint, $jose);
        $this->assertSame('P-001', $called->number);
        $this->assertSame('R-001', $this->getJson('/api/board?dept=OPD')->json('departments.0.next.0.number'));
    }

    public function test_recall_moves_a_number_to_the_top_once(): void
    {
        $this->callAt('OPD', 'jreyes', 'regular');   // R-001 at Window 1
        $this->callAt('OPD', 'acruz', 'regular');    // R-002 at Window 2
        $jose = User::where('username', 'jreyes')->first();
        app(QueueDesk::class)->recall($jose->servicePoint, $jose);

        $res = $this->getJson('/api/board?dept=OPD');
        $this->assertSame(['R-001', 'R-002'], array_column($res->json('calls'), 'number'));
        $this->assertSame('recall', $res->json('calls.0.kind'));
        $this->assertSame($res->json('calls.0.id'), $res->json('latest_call_id'));
    }
}
