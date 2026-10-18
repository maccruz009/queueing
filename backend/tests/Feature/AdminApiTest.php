<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\ServicePoint;
use App\Models\Setting;
use App\Models\User;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AdminApiTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
    }

    private function actingAsAdmin(): User
    {
        $admin = User::where('username', 'msantos')->first();
        Sanctum::actingAs($admin);

        return $admin;
    }

    public function test_login_accepts_username_with_at_and_any_case(): void
    {
        $this->postJson('/api/login', ['username' => ' @MSantos ', 'password' => 'password'])
            ->assertOk()
            ->assertJsonPath('user.role', 'admin')
            ->assertJsonStructure(['token']);

        $this->assertNotNull(User::where('username', 'msantos')->first()->last_login_at);
    }

    public function test_login_errors_match_the_design_copy(): void
    {
        $this->postJson('/api/login', ['username' => '', 'password' => ''])
            ->assertStatus(422)->assertJsonPath('message', 'Please enter your employee ID and password.');
        $this->postJson('/api/login', ['username' => 'msantos', 'password' => 'nope'])
            ->assertStatus(422)->assertJsonPath('message', 'Incorrect username or password.');
        $this->postJson('/api/login', ['username' => 'rdelacruz', 'password' => 'password'])
            ->assertStatus(403)->assertJsonPath('message', 'Your account is disabled. Ask an administrator.');
        // A wrong password on a disabled account doesn't reveal that the account exists.
        $this->postJson('/api/login', ['username' => 'rdelacruz', 'password' => 'nope'])
            ->assertStatus(422)->assertJsonPath('message', 'Incorrect username or password.');
    }

    public function test_staff_cannot_use_admin_endpoints(): void
    {
        Sanctum::actingAs(User::where('username', 'jreyes')->first());

        $this->getJson('/api/dashboard')->assertForbidden();
        $this->getJson('/api/me')->assertOk()->assertJsonPath('role', 'staff');
    }

    public function test_dashboard_counts_todays_tickets(): void
    {
        $this->actingAsAdmin();
        $opd = Department::where('code', 'OPD')->first();
        $issuer = app(TicketIssuer::class);

        $r1 = $issuer->issue($opd, 'regular', today()->setTime(9, 15));
        $p1 = $issuer->issue($opd, 'senior', today()->setTime(9, 40));
        $issuer->issue($opd, 'pwd', today()->setTime(10, 5));
        $issuer->issue($opd, 'regular', today()->subDay()->setTime(9, 0)); // yesterday — ignored
        $r1->update(['status' => 'done']);

        $this->assertSame('P-001', $p1->number);

        $res = $this->getJson('/api/dashboard')->assertOk();
        $res->assertJsonPath('kpis.issued', 3)
            ->assertJsonPath('kpis.waiting', 2)
            ->assertJsonPath('kpis.priority_waiting', 2)
            ->assertJsonPath('kpis.served', 1)
            ->assertJsonPath('kpis.points_open', 7)
            ->assertJsonPath('kpis.points_total', 9)
            ->assertJsonPath('hours.2.label', '9AM')
            ->assertJsonPath('hours.2.count', 2);
    }

    public function test_queue_rule_ratio_is_validated_and_saved(): void
    {
        $this->actingAsAdmin();

        $this->putJson('/api/settings', ['priority_ratio' => 10])->assertStatus(422);
        $this->putJson('/api/settings', ['priority_ratio' => 3])->assertOk()->assertJsonPath('priority_ratio', 3);
        $this->assertSame(3, Setting::priorityRatio());
    }

    public function test_ticket_numbering_is_validated_and_saved_on_its_own(): void
    {
        $this->actingAsAdmin();

        $this->getJson('/api/settings')->assertOk()->assertJsonPath('ticket_numbering', 'per_lane');
        $this->putJson('/api/settings', [])->assertStatus(422);
        $this->putJson('/api/settings', ['ticket_numbering' => 'random'])->assertStatus(422);
        $this->putJson('/api/settings', ['ticket_numbering' => 'shared'])->assertOk()
            ->assertJsonPath('ticket_numbering', 'shared')
            ->assertJsonPath('priority_ratio', Setting::priorityRatio()); // ratio untouched
        $this->assertTrue(Setting::sharedNumbering());
    }

    public function test_assigning_a_user_frees_their_previous_service_point(): void
    {
        $this->actingAsAdmin();
        $jose = User::where('username', 'jreyes')->first();
        $old = ServicePoint::where('user_id', $jose->id)->first();
        $target = Department::where('code', 'OPD')->first()->servicePoints()->where('number', 3)->first();

        $this->patchJson("/api/service-points/{$target->id}", ['user_id' => $jose->id])->assertOk();

        $this->assertSame($jose->id, $target->fresh()->user_id);
        $this->assertNull($old->fresh()->user_id);
    }

    public function test_only_active_staff_can_be_assigned(): void
    {
        $this->actingAsAdmin();
        $point = ServicePoint::first();

        $this->patchJson("/api/service-points/{$point->id}", ['user_id' => User::where('username', 'cramos')->value('id')])->assertStatus(422);
        $this->patchJson("/api/service-points/{$point->id}", ['user_id' => User::where('username', 'rdelacruz')->value('id')])->assertStatus(422);
    }

    public function test_service_points_are_added_toggled_and_renumbered_on_delete(): void
    {
        $this->actingAsAdmin();
        $opd = Department::where('code', 'OPD')->first();

        $this->postJson("/api/departments/{$opd->id}/service-points")->assertCreated()->assertJsonPath('number', 4);

        $second = $opd->servicePoints()->where('number', 2)->first();
        $this->patchJson("/api/service-points/{$second->id}", ['is_open' => false])->assertOk();
        $this->assertFalse($second->fresh()->is_open);

        $this->deleteJson("/api/service-points/{$second->id}")->assertNoContent();
        $this->assertSame([1, 2, 3], $opd->servicePoints()->pluck('number')->all());
    }

    public function test_a_serving_service_point_cannot_be_deleted(): void
    {
        $this->actingAsAdmin();
        $point = ServicePoint::first();
        app(TicketIssuer::class)->issue($point->department, 'regular')
            ->update(['status' => 'serving', 'service_point_id' => $point->id]);

        $this->deleteJson("/api/service-points/{$point->id}")->assertStatus(422);
    }

    public function test_department_create_normalizes_code_and_rejects_duplicates(): void
    {
        $this->actingAsAdmin();

        $this->postJson('/api/departments', ['name' => 'Pharmacy', 'code' => 'phr-x1', 'unit_label' => 'Counter'])
            ->assertCreated()->assertJsonPath('code', 'PHRX');
        $this->postJson('/api/departments', ['name' => 'Other', 'code' => 'opd', 'unit_label' => 'Window'])
            ->assertStatus(422)->assertJsonPath('errors.code.0', 'That code is already used by another department.');

        $opd = Department::where('code', 'OPD')->first();
        $this->patchJson("/api/departments/{$opd->id}", ['unit_label' => 'Counter'])->assertOk();
        $this->assertSame('Counter', $opd->fresh()->unit_label);

        $this->patchJson("/api/departments/{$opd->id}", ['location' => 'Annex', 'icon' => 'cardiology'])->assertOk();
        $this->assertSame(['Annex', 'cardiology'], [$opd->fresh()->location, $opd->fresh()->icon]);
        $this->patchJson("/api/departments/{$opd->id}", ['icon' => '<script>'])->assertStatus(422);
    }

    public function test_user_management(): void
    {
        $admin = $this->actingAsAdmin();

        $id = User::factory()->create(['name' => 'Juan Dela Cruz', 'username' => 'jdelacruz'])->id;

        $this->putJson("/api/users/{$id}/password", ['password' => 'newpass12', 'password_confirmation' => 'other'])
            ->assertStatus(422)->assertJsonPath('errors.password.0', 'Passwords do not match.');
        $this->putJson("/api/users/{$id}/password", ['password' => 'newpass12', 'password_confirmation' => 'newpass12'])->assertOk();
        $this->postJson('/api/login', ['username' => 'jdelacruz', 'password' => 'newpass12'])->assertOk();

        $this->patchJson("/api/users/{$admin->id}", ['is_active' => false])->assertStatus(422);
        $this->deleteJson("/api/users/{$admin->id}")->assertStatus(422);

        $jose = User::where('username', 'jreyes')->first();
        $this->getJson('/api/users')->assertOk()->assertJsonFragment(['username' => 'jreyes', 'assignment' => 'OPD · Window 1']);
        $this->deleteJson("/api/users/{$jose->id}")->assertNoContent();
        $this->assertNull(Department::where('code', 'OPD')->first()->servicePoints()->where('number', 1)->value('user_id'));
    }
}
