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
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * Departments without windows (e.g. an Emergency Room): patients are called to the place,
 * "Please proceed to Emergency Room", while staff keep their own (hidden) stations.
 */
class CallToPlaceTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
    }

    private function callAt(string $code, string $username, string $type = 'regular'): void
    {
        app(TicketIssuer::class)->issue(Department::where('code', $code)->first(), $type);
        $user = User::where('username', $username)->first();
        app(QueueDesk::class)->call($user->servicePoint, $user);
    }

    public function test_window_departments_are_unchanged(): void
    {
        $this->callAt('OPD', 'jreyes');

        $this->getJson('/api/board?dept=OPD')
            ->assertJsonPath('calls.0.place', null)
            ->assertJsonPath('calls.0.point_number', 1)
            ->assertJsonCount(3, 'departments.0.points')
            ->assertJsonPath('departments.0.points.0.label', 'Window 1')
            ->assertJsonPath('departments.0.place', null);
    }

    public function test_place_departments_call_to_the_place_and_show_one_tile(): void
    {
        Department::where('code', 'OPD')->update(['call_to' => 'place', 'call_place' => 'Emergency Room']);

        // Two staff at the same place each get their own patient.
        $this->callAt('OPD', 'jreyes');
        $this->callAt('OPD', 'acruz');

        $this->getJson('/api/board?dept=OPD')
            ->assertJsonPath('departments.0.place', 'Emergency Room')
            ->assertJsonCount(1, 'departments.0.points')
            ->assertJsonPath('departments.0.points.0.label', 'Emergency Room')
            ->assertJsonPath('departments.0.points.0.is_open', true)
            ->assertJsonPath('departments.0.points.0.serving', 'R-002') // the latest call
            ->assertJsonPath('calls.0.number', 'R-002')
            ->assertJsonPath('calls.0.place', 'Emergency Room')
            ->assertJsonPath('calls.1.number', 'R-001')
            ->assertJsonPath('calls.1.place', 'Emergency Room');
    }

    public function test_the_place_defaults_to_the_department_name(): void
    {
        Department::where('code', 'OPD')->update(['call_to' => 'place', 'call_place' => null]);
        $this->callAt('OPD', 'jreyes');

        $this->getJson('/api/board?dept=OPD')->assertJsonPath('calls.0.place', 'OPD');
    }

    public function test_place_department_with_nobody_serving_shows_an_empty_tile(): void
    {
        Department::where('code', 'OPD')->update(['call_to' => 'place', 'call_place' => 'Emergency Room']);

        $this->getJson('/api/board?dept=OPD')
            ->assertJsonCount(1, 'departments.0.points')
            ->assertJsonPath('departments.0.points.0.serving', null)
            ->assertJsonPath('departments.0.points.0.is_open', true);
    }

    public function test_admin_sets_where_patients_go(): void
    {
        $opd = Department::where('code', 'OPD')->first();
        Sanctum::actingAs(User::where('username', 'msantos')->first());

        $this->patchJson("/api/departments/{$opd->id}", ['call_to' => 'elsewhere'])->assertStatus(422);
        $this->patchJson("/api/departments/{$opd->id}", ['call_place' => str_repeat('x', 41)])->assertStatus(422)->assertJsonPath('errors.call_place.0', 'Keep the place name to 40 characters or fewer, so it fits on the board.');

        $this->patchJson("/api/departments/{$opd->id}", ['call_to' => 'place', 'call_place' => '  Emergency Room  '])->assertOk();
        $this->getJson('/api/departments')
            ->assertJsonPath('1.call_to', 'place')
            ->assertJsonPath('1.call_place', 'Emergency Room');

        $this->patchJson("/api/departments/{$opd->id}", ['call_place' => '   '])->assertOk(); // blank → the department name
        $this->assertNull($opd->fresh()->call_place);

        $this->patchJson("/api/departments/{$opd->id}", ['call_to' => 'window'])->assertOk();
        $this->assertSame('window', $opd->fresh()->call_to);
    }

    public function test_rooms_are_numbered_like_windows(): void
    {
        Sanctum::actingAs(User::where('username', 'msantos')->first());
        $id = $this->postJson('/api/departments', ['name' => 'Consultation', 'code' => 'CON', 'unit_label' => 'Room'])->assertCreated()->json('id');
        $this->postJson("/api/departments/{$id}/service-points")->assertSuccessful();

        $this->getJson('/api/board?dept=CON')
            ->assertJsonPath('departments.0.unit_label', 'Room')
            ->assertJsonPath('departments.0.place', null)
            ->assertJsonPath('departments.0.points.0.label', 'Room 1');

        $opd = Department::where('code', 'OPD')->first();
        $this->patchJson("/api/departments/{$opd->id}", ['unit_label' => 'Room'])->assertOk();
        $this->patchJson("/api/departments/{$opd->id}", ['unit_label' => 'Bay'])->assertStatus(422);
    }

    public function test_a_department_can_be_created_as_one_place(): void
    {
        Sanctum::actingAs(User::where('username', 'msantos')->first());
        $id = $this->postJson('/api/departments', ['name' => 'Emergency Room', 'code' => 'ER', 'call_to' => 'place'])->assertCreated()->json('id');

        $er = Department::find($id);
        $this->assertSame('place', $er->call_to);
        $this->assertSame('Emergency Room', $er->place());
        $this->getJson('/api/departments')->assertJsonPath('5.name', 'Emergency Room')->assertJsonPath('5.station_label', 'Station');
        $this->postJson('/api/departments', ['name' => 'X', 'code' => 'XX', 'call_to' => 'nowhere'])->assertStatus(422);
    }

    public function test_staff_at_a_place_work_from_stations(): void
    {
        $opd = Department::where('code', 'OPD')->first();
        $opd->update(['call_to' => 'place']);
        $staff = User::where('username', 'jreyes')->first();
        $staff->servicePoint->update(['is_open' => false]);
        Sanctum::actingAs($staff);

        $this->getJson('/api/staff/console')->assertJsonPath('department.unit_label', 'Station');
        $this->postJson('/api/staff/call')->assertStatus(422)->assertJsonPath('errors.queue.0', 'Open your station to call patients.');

        Sanctum::actingAs(User::where('username', 'msantos')->first());
        $this->getJson('/api/users')->assertJsonFragment(['assignment' => 'OPD · Station 1']);
        $this->getJson('/api/departments')->assertJsonPath('1.station_label', 'Station')->assertJsonPath('0.station_label', 'Counter');
    }
}
