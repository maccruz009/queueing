<?php

namespace Database\Seeders;

use App\Models\Department;
use App\Models\User;
use Illuminate\Database\Seeder;

class DepartmentSeeder extends Seeder
{
    public function run(): void
    {
        // [code, name, icon, location, unit, [[username|null, open], ...]]
        $departments = [
            ['INF', 'Information', 'info', 'Main Lobby', 'Counter', [['jbautista', true]]],
            ['OPD', 'OPD', 'stethoscope', 'Ground Floor', 'Window', [['jreyes', true], ['acruz', true], [null, false]]],
            ['CSH', 'Cashier', 'payments', 'Ground Floor', 'Counter', [['mvillanueva', true], ['lmendoza', true]]],
            ['XRY', 'X-ray', 'radiology', '2nd Floor', 'Window', [['pgarcia', true]]],
            ['LAB', 'Laboratory', 'biotech', '2nd Floor', 'Window', [['gtan', true], ['rdelacruz', false]]],
        ];

        $userIds = User::query()->pluck('id', 'username');

        foreach ($departments as $i => [$code, $name, $icon, $location, $unit, $points]) {
            $department = Department::query()->updateOrCreate(['code' => $code], [
                'name' => $name,
                'icon' => $icon,
                'location' => $location,
                'unit_label' => $unit,
                'sort_order' => $i + 1,
            ]);

            foreach ($points as $n => [$username, $open]) {
                $department->servicePoints()->updateOrCreate(['number' => $n + 1], [
                    'user_id' => $username ? $userIds[$username] : null,
                    'is_open' => $open,
                ]);
            }
        }
    }
}
