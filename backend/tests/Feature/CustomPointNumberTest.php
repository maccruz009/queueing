<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\User;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** Windows / counters / rooms can carry the building's own number, e.g. Room 482. */
class CustomPointNumberTest extends TestCase
{
    use RefreshDatabase;

    private Department $opd;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
        $this->opd = Department::where('code', 'OPD')->first(); // 3 windows; jreyes at Window 1
        $this->opd->update(['unit_label' => 'Room']);
        Sanctum::actingAs(User::where('username', 'msantos')->first());
    }

    private function point(int $number)
    {
        return $this->opd->servicePoints()->where('number', $number)->firstOrFail();
    }

    public function test_a_room_gets_its_own_number_everywhere(): void
    {
        $this->patchJson("/api/service-points/{$this->point(1)->id}", ['number' => 482])->assertOk();

        $this->getJson('/api/board?dept=OPD')->assertJsonPath('departments.0.points.2.label', 'Room 482'); // sorted by number
        $this->getJson('/api/users')->assertJsonFragment(['assignment' => 'OPD · Room 482']);

        Sanctum::actingAs(User::where('username', 'jreyes')->first());
        $this->getJson('/api/staff/console')->assertJsonPath('point.number', 482);
    }

    public function test_numbers_are_checked(): void
    {
        $id = $this->point(1)->id;
        $this->patchJson("/api/service-points/{$id}", ['number' => 2])
            ->assertStatus(422)->assertJsonPath('errors.number.0', 'Room 2 already exists in this department.');
        foreach ([0, 10000, 'abc', 4.5] as $bad) {
            $this->patchJson("/api/service-points/{$id}", ['number' => $bad])
                ->assertStatus(422)->assertJsonPath('errors.number.0', 'Use a number from 1 to 9999.');
        }
        // The same number in another department is fine.
        $this->patchJson("/api/service-points/{$id}", ['number' => 1])->assertOk();
    }

    public function test_adding_continues_after_the_highest_number(): void
    {
        $this->patchJson("/api/service-points/{$this->point(3)->id}", ['number' => 482])->assertOk();
        $this->postJson("/api/departments/{$this->opd->id}/service-points")->assertCreated()->assertJsonPath('number', 483);
    }

    public function test_deleting_keeps_custom_numbers_but_still_closes_gaps_in_1_to_n(): void
    {
        $this->patchJson("/api/service-points/{$this->point(2)->id}", ['number' => 482])->assertOk(); // 1, 3, 482
        $this->deleteJson("/api/service-points/{$this->point(3)->id}")->assertNoContent();
        $this->assertSame([1, 482], $this->opd->servicePoints()->pluck('number')->all());

        // Plain 1..n numbering is still closed up as before.
        $csh = Department::where('code', 'CSH')->first();
        $this->deleteJson('/api/service-points/'.$csh->servicePoints()->where('number', 1)->value('id'))->assertNoContent();
        $this->assertSame(range(1, $csh->servicePoints()->count()), $csh->servicePoints()->pluck('number')->all());
    }
}
