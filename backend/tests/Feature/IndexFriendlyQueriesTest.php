<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Ticket;
use App\Models\User;
use App\Services\QueueDesk;
use App\Services\StaleTicketCloser;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * "Today" filters must compare the column directly (issued_date = '2026-10-01'), never wrap it
 * in a date function (DATE(issued_date) / strftime(...)): a wrapped column can't use its index,
 * so every poll would read the whole history. (OPEN-ISSUES #23)
 */
class IndexFriendlyQueriesTest extends TestCase
{
    use RefreshDatabase;

    private array $sql = [];

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
        app(TicketIssuer::class)->issue(Department::where('code', 'OPD')->first(), 'regular');
        $staff = User::where('username', 'jreyes')->first();
        app(QueueDesk::class)->call($staff->servicePoint, $staff);
        DB::listen(fn ($q) => $this->sql[] = $q->sql);
    }

    private function assertNoWrappedDates(): void
    {
        $this->assertNotEmpty($this->sql);
        foreach ($this->sql as $sql) {
            $this->assertDoesNotMatchRegularExpression('/strftime\(|\bdate\(/i', $sql, "Date-wrapped column in: {$sql}");
        }
    }

    public function test_board_kiosk_and_staff_polls(): void
    {
        $this->getJson('/api/board?dept=ALL')->assertOk()->assertJsonPath('calls.0.number', 'R-001');
        $this->getJson('/api/kiosk/departments')->assertOk();
        Sanctum::actingAs(User::where('username', 'jreyes')->first());
        $this->getJson('/api/staff/console')->assertOk()->assertJsonPath('current.number', 'R-001');

        $this->assertNoWrappedDates();
    }

    public function test_admin_pages(): void
    {
        Sanctum::actingAs(User::where('username', 'msantos')->first());
        $this->getJson('/api/dashboard')->assertOk();
        $this->getJson('/api/departments')->assertOk();
        $this->getJson('/api/displays?kind=kiosk')->assertOk();

        $this->assertNoWrappedDates();
    }

    public function test_midnight_close_still_expires_only_earlier_days(): void
    {
        Ticket::query()->update(['issued_date' => today()->subDay()->toDateString()]);
        app(TicketIssuer::class)->issue(Department::where('code', 'CSH')->first(), 'regular'); // today's, stays open

        $this->assertSame(1, app(StaleTicketCloser::class)->close());
        $this->assertSame(['expired', 'waiting'], Ticket::query()->orderBy('id')->pluck('status')->all());
        $this->assertNoWrappedDates();
    }
}
