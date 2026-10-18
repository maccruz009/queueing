<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Setting;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class KioskApiTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
    }

    public function test_departments_are_public_with_waiting_counts(): void
    {
        $opd = Department::where('code', 'OPD')->first();
        app(TicketIssuer::class)->issue($opd, 'regular');
        app(TicketIssuer::class)->issue($opd, 'pwd')->update(['status' => 'done']);

        $this->getJson('/api/kiosk/departments')
            ->assertOk()
            ->assertJsonCount(5)
            ->assertJsonFragment(['code' => 'OPD', 'waiting' => 1, 'location' => 'Ground Floor'])
            ->assertJsonFragment(['code' => 'LAB', 'waiting' => 0]);
    }

    public function test_issuing_a_ticket(): void
    {
        $opd = Department::where('code', 'OPD')->first();

        $this->postJson('/api/kiosk/tickets', ['department_id' => $opd->id, 'patient_type' => 'regular'])
            ->assertCreated()
            ->assertJsonPath('number', 'R-001')
            ->assertJsonPath('lane', 'regular')
            ->assertJsonPath('ahead', 0)
            ->assertJsonPath('department.name', 'OPD');

        $this->postJson('/api/kiosk/tickets', ['department_id' => $opd->id, 'patient_type' => 'senior'])
            ->assertCreated()
            ->assertJsonPath('number', 'P-001')
            ->assertJsonPath('lane', 'priority')
            ->assertJsonPath('ahead', 1);

        $this->postJson('/api/kiosk/tickets', ['department_id' => $opd->id, 'patient_type' => 'vip'])->assertStatus(422);
        $this->postJson('/api/kiosk/tickets', ['department_id' => 999, 'patient_type' => 'pwd'])->assertStatus(422);
    }

    public function test_numbers_are_unique_across_departments(): void
    {
        $issuer = app(TicketIssuer::class);
        [$inf, $opd, $csh] = ['INF', 'OPD', 'CSH'];
        $dept = fn (string $code) => Department::where('code', $code)->first();
        $issue = fn (string $code, string $type) => $issuer->issue($dept($code), $type)->number;

        // One shared sequence per lane, whichever department the patient picks.
        $this->assertSame('R-001', $issue($inf, 'regular'));
        $this->assertSame('R-002', $issue($opd, 'regular'));
        $this->assertSame('P-001', $issue($csh, 'senior'));
        $this->assertSame('R-003', $issue($inf, 'regular'));
        $this->assertSame('P-002', $issue($opd, 'pwd'));

        // The kiosk endpoint uses the same sequence.
        $this->postJson('/api/kiosk/tickets', ['department_id' => $dept($csh)->id, 'patient_type' => 'regular'])
            ->assertCreated()->assertJsonPath('number', 'R-004');

        // A new day starts again at 001.
        $this->travel(1)->days();
        $this->assertSame('R-001', $issue($opd, 'regular'));
        $this->assertSame('P-001', $issue($inf, 'senior'));

        $this->assertSame(0, \App\Models\Ticket::query()->whereNull('transferred_from_department_id')
            ->selectRaw('issued_date, number, count(*) as n')->groupBy('issued_date', 'number')
            ->havingRaw('count(*) > 1')->get()->count(), 'no number is used twice on the same day');
    }

    public function test_shared_numbering_continues_across_lanes_and_resets_daily(): void
    {
        Setting::put(Setting::TICKET_NUMBERING, 'shared');
        $issuer = app(TicketIssuer::class);
        $issue = fn (string $code, string $type) => $issuer->issue(Department::where('code', $code)->first(), $type)->number;

        $this->assertSame('R-001', $issue('INF', 'regular'));
        $this->assertSame('P-002', $issue('OPD', 'senior'));
        $this->assertSame('R-003', $issue('CSH', 'regular'));
        $this->assertSame('P-004', $issue('INF', 'pwd'));

        $this->travel(1)->days();
        $this->assertSame('P-001', $issue('OPD', 'senior'));
        $this->assertSame('R-002', $issue('OPD', 'regular'));
    }

    public function test_switching_numbering_mid_day_never_repeats_a_number(): void
    {
        $issuer = app(TicketIssuer::class);
        $issue = fn (string $type) => $issuer->issue(Department::where('code', 'OPD')->first(), $type)->number;

        // Per lane: R-001..R-003, P-001.
        foreach (['regular', 'regular', 'regular', 'senior'] as $type) {
            $issue($type);
        }

        // The shared counter starts after the highest number of either letter.
        Setting::put(Setting::TICKET_NUMBERING, 'shared');
        $this->assertSame('P-004', $issue('pwd'));
        $this->assertSame('R-005', $issue('regular'));

        // Back to per lane: each letter continues after its own highest.
        Setting::put(Setting::TICKET_NUMBERING, 'per_lane');
        $this->assertSame('P-005', $issue('senior'));
        $this->assertSame('R-006', $issue('regular'));
    }

    public function test_ahead_follows_the_priority_rule(): void
    {
        Setting::put(Setting::PRIORITY_RATIO, '2');
        $lab = Department::where('code', 'LAB')->first();
        $issuer = app(TicketIssuer::class);

        foreach (range(1, 5) as $i) {
            $issuer->issue($lab, 'regular', now()->subMinutes(30 - $i));
        }

        // Priority ticket behind 5 regulars only waits for 2 of them (2:1 rule).
        $this->postJson('/api/kiosk/tickets', ['department_id' => $lab->id, 'patient_type' => 'pwd'])
            ->assertJsonPath('ahead', 2);
        // A new regular waits for all 5 regulars plus the priority.
        $this->postJson('/api/kiosk/tickets', ['department_id' => $lab->id, 'patient_type' => 'regular'])
            ->assertJsonPath('ahead', 6);
    }
}
