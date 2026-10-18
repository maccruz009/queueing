<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\User;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** A new department gets an icon that matches its name, whatever order departments are created in. */
class DepartmentIconTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, SettingSeeder::class]); // no departments yet
        Sanctum::actingAs(User::where('username', 'msantos')->first());
    }

    private function create(string $name, string $code): string
    {
        $id = $this->postJson('/api/departments', ['name' => $name, 'code' => $code])->assertCreated()->json('id');

        return Department::find($id)->icon;
    }

    public function test_icon_follows_the_name_not_the_creation_order(): void
    {
        // The hospital's real order (INF, CSH, LAB, RAD, OPD, ADM) used to give Cashier a stethoscope.
        $this->assertSame('info', $this->create('Information', 'INF'));
        $this->assertSame('payments', $this->create('Cashier', 'CSH'));
        $this->assertSame('biotech', $this->create('Laboratory', 'LAB'));
        $this->assertSame('radiology', $this->create('Radiology', 'RAD'));
        $this->assertSame('stethoscope', $this->create('Outpatient', 'OPD'));
        $this->assertSame('how_to_reg', $this->create('Admitting Section', 'ADM'));
    }

    public function test_other_common_names(): void
    {
        $this->assertSame('local_pharmacy', $this->create('Pharmacy', 'PHR'));
        $this->assertSame('emergency', $this->create('Emergency Room', 'ER'));
        $this->assertSame('radiology', $this->create('X-ray', 'XRY'));
        $this->assertSame('payments', $this->create('Billing', 'BIL'));
        $this->assertSame('dentistry', $this->create('Dental Clinic', 'DEN'));
        $this->assertSame('pediatrics', $this->create('Pediatrics', 'PED'));
    }

    public function test_unknown_names_get_an_icon_not_used_yet(): void
    {
        $first = $this->create('Window A', 'WA');
        $second = $this->create('Window B', 'WB');
        $this->assertNotSame($first, $second);
    }
}
