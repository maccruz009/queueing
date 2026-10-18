<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\User;
use App\Services\QueueDesk;
use App\Services\StaleTicketCloser;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * Admin → Reports: summary for a date range and the ticket history of a day, read straight
 * from the live tickets/ticket_calls tables (nothing is copied or deleted).
 *
 * The scenario, on Wed 2026-10-07 (times are the hospital's):
 *   OPD R-001 issued 08:00, called 08:10 by jreyes, done 08:20      → served, wait 10m, service 10m
 *   OPD R-002 issued 08:05, called 08:25 by jreyes, skipped 08:27    → no-show (expired at midnight)
 *   OPD P-001 issued 08:06, never called                             → not called (expired at midnight)
 *   CSH R-003 issued 09:00, called 09:02 by mvillanueva, transferred to OPD 09:04
 *   OPD R-003 (transfer)  issued 09:04, called 09:10 by acruz, done 09:30 → served, wait 6m, service 20m
 */
class ReportsApiTest extends TestCase
{
    use RefreshDatabase;

    private const DAY = '2026-10-07';

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);

        $opd = Department::where('code', 'OPD')->first();
        $csh = Department::where('code', 'CSH')->first();
        $issuer = app(TicketIssuer::class);
        $desk = app(QueueDesk::class);
        $user = fn (string $u) => User::where('username', $u)->first();
        $at = function (string $time) {
            $this->travelTo(Carbon::parse(self::DAY.' '.$time, config('app.timezone')));
        };

        $at('08:00'); $r1 = $issuer->issue($opd, 'regular');
        $at('08:05'); $r2 = $issuer->issue($opd, 'regular');
        $at('08:06'); $issuer->issue($opd, 'senior');
        $at('08:10'); $desk->call($user('jreyes')->servicePoint, $user('jreyes'), $r1->id);
        $at('08:20'); $desk->done($user('jreyes')->servicePoint);
        $at('08:25'); $desk->call($user('jreyes')->servicePoint, $user('jreyes'), $r2->id);
        $at('08:27'); $desk->skip($user('jreyes')->servicePoint);
        $at('09:00'); $issuer->issue($csh, 'regular');
        $at('09:02'); $desk->call($user('mvillanueva')->servicePoint, $user('mvillanueva'));
        $at('09:04'); $moved = $desk->transfer($user('mvillanueva')->servicePoint, $opd);
        $at('09:10'); $desk->call($user('acruz')->servicePoint, $user('acruz'), $moved->id);
        $at('09:30'); $desk->done($user('acruz')->servicePoint);

        $at('23:59'); // the next day the leftovers expire
        $this->travelTo(Carbon::parse('2026-10-08 00:01', config('app.timezone')));
        app(StaleTicketCloser::class)->close();

        Sanctum::actingAs($user('msantos'));
    }

    public function test_summary_for_a_day(): void
    {
        $res = $this->getJson('/api/reports/summary?from='.self::DAY.'&to='.self::DAY)->assertOk();

        $res->assertJsonPath('totals.issued', 4)           // new patients (the transfer is not a new patient)
            ->assertJsonPath('totals.served', 2)
            ->assertJsonPath('totals.transferred', 1)
            ->assertJsonPath('totals.no_shows', 1)
            ->assertJsonPath('totals.not_called', 1)
            ->assertJsonPath('totals.avg_wait_sec', 570)    // (10 + 20 + 2 + 6) / 4 minutes
            ->assertJsonPath('totals.max_wait_sec', 1200)
            ->assertJsonPath('totals.avg_service_sec', 900) // (10 + 20) / 2 minutes
            ->assertJsonPath('by_day.0.date', self::DAY)
            ->assertJsonPath('by_day.0.issued', 4)
            ->assertJsonPath('by_day.0.served', 2)
            ->assertJsonPath('by_hour', [['hour' => 8, 'issued' => 3], ['hour' => 9, 'issued' => 1]]);

        $opd = collect($res->json('by_department'))->firstWhere('code', 'OPD');
        $this->assertEquals(['issued' => 3, 'transferred_in' => 1, 'served' => 2, 'no_shows' => 1, 'not_called' => 1, 'avg_wait_sec' => 720],
            array_intersect_key($opd, array_flip(['issued', 'transferred_in', 'served', 'no_shows', 'not_called', 'avg_wait_sec'])));
        $csh = collect($res->json('by_department'))->firstWhere('code', 'CSH');
        $this->assertSame([1, 1, 0], [$csh['issued'], $csh['transferred_out'], $csh['served']]);

        $staff = collect($res->json('by_staff'))->keyBy('username');
        $this->assertSame([1, 2, 600], [$staff['jreyes']['served'], $staff['jreyes']['calls'], $staff['jreyes']['avg_service_sec']]);
        $this->assertSame([1, 1, 1200], [$staff['acruz']['served'], $staff['acruz']['calls'], $staff['acruz']['avg_service_sec']]);
        $this->assertSame([0, 1, null], [$staff['mvillanueva']['served'], $staff['mvillanueva']['calls'], $staff['mvillanueva']['avg_service_sec']]);
    }

    public function test_summary_filtered_by_department_and_empty_days(): void
    {
        $opd = Department::where('code', 'OPD')->value('id');
        $this->getJson("/api/reports/summary?from=2026-10-06&to=2026-10-08&department_id={$opd}")->assertOk()
            ->assertJsonPath('totals.issued', 3)
            ->assertJsonPath('totals.served', 2)
            ->assertJsonCount(3, 'by_day') // every day in the range, even with no tickets
            ->assertJsonPath('by_day.0.issued', 0)
            ->assertJsonPath('by_day.1.issued', 3)
            ->assertJsonCount(1, 'by_department');
    }

    public function test_daily_history_lists_every_ticket_with_its_outcome(): void
    {
        $rows = $this->getJson('/api/reports/tickets?date='.self::DAY)->assertOk()->json('tickets');

        $this->assertSame(
            [['R-001', 'OPD', 'served'], ['R-002', 'OPD', 'no_show'], ['P-001', 'OPD', 'not_called'], ['R-003', 'CSH', 'transferred'], ['R-003', 'OPD', 'served']],
            array_map(fn ($t) => [$t['number'], $t['department_code'], $t['outcome']], $rows),
        );
        $this->assertSame(['Window 1', 'Jose Reyes', 600, 600], [$rows[0]['where'], $rows[0]['staff'], $rows[0]['wait_sec'], $rows[0]['service_sec']]);
        $this->assertSame('OPD', $rows[3]['transferred_to']);
        $this->assertSame('Cashier', $rows[4]['transferred_from']);
        $this->assertNull($rows[2]['called_at']);
    }

    public function test_summary_includes_the_previous_period_for_comparison(): void
    {
        $this->travelTo(Carbon::parse('2026-10-10 12:00', config('app.timezone'))); // the ranges below are finished days

        // The day after the scenario is compared with the scenario day…
        $this->getJson('/api/reports/summary?from=2026-10-08&to=2026-10-08')->assertOk()
            ->assertJsonPath('totals.issued', 0)
            ->assertJsonPath('previous.from', self::DAY)
            ->assertJsonPath('previous.to', self::DAY)
            ->assertJsonPath('previous.totals.issued', 4)
            ->assertJsonPath('previous.totals.served', 2)
            ->assertJsonPath('previous.totals.avg_wait_sec', 570);

        // …and a 2-day range with the 2 days before it.
        $this->getJson('/api/reports/summary?from=2026-10-08&to=2026-10-09')->assertOk()
            ->assertJsonPath('previous.from', '2026-10-06')
            ->assertJsonPath('previous.to', self::DAY)
            ->assertJsonPath('previous.totals.issued', 4);
    }

    public function test_today_is_compared_with_yesterday_up_to_the_same_time(): void
    {
        // It's 09:00 the next day: compare with the scenario day until 09:00 (R-001, R-002, P-001),
        // not with the whole day (which also has R-003 at 09:00).
        $this->travelTo(Carbon::parse('2026-10-08 09:00', config('app.timezone')));

        $this->getJson('/api/reports/summary?from=2026-10-08&to=2026-10-08')->assertOk()
            ->assertJsonPath('previous.from', self::DAY)
            ->assertJsonPath('previous.until', '09:00')
            ->assertJsonPath('previous.totals.issued', 3);

        // A finished day is still compared with the whole day before.
        $this->getJson('/api/reports/summary?from=2026-10-07&to=2026-10-07')->assertOk()
            ->assertJsonPath('previous.until', null);
    }

    public function test_inputs_are_checked_and_admin_only(): void
    {
        $this->getJson('/api/reports/summary?from=2026-10-08&to=2026-10-01')->assertStatus(422)
            ->assertJsonPath('errors.to.0', 'The end date must be on or after the start date.');
        $this->getJson('/api/reports/summary?from=2025-01-01&to=2026-10-08')->assertStatus(422)
            ->assertJsonPath('errors.to.0', 'Pick a range of at most 366 days.');
        $this->getJson('/api/reports/summary?from=nope&to=2026-10-08')->assertStatus(422);
        $this->getJson('/api/reports/tickets')->assertStatus(422);

        Sanctum::actingAs(User::where('username', 'jreyes')->first());
        $this->getJson('/api/reports/summary?from='.self::DAY.'&to='.self::DAY)->assertForbidden();
    }
}
