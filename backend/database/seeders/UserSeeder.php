<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Seeder;

class UserSeeder extends Seeder
{
    /** Initial password for every seeded account — change it after first login. */
    public const DEFAULT_PASSWORD = 'password';

    public function run(): void
    {
        $users = [
            ['Maria Santos', 'msantos', 'admin', true],
            ['Carlo Ramos', 'cramos', 'admin', true],
            ['Jose Reyes', 'jreyes', 'staff', true],
            ['Ana Cruz', 'acruz', 'staff', true],
            ['Mark Villanueva', 'mvillanueva', 'staff', true],
            ['Liza Mendoza', 'lmendoza', 'staff', true],
            ['Paolo Garcia', 'pgarcia', 'staff', true],
            ['Grace Tan', 'gtan', 'staff', true],
            ['Ramon Dela Cruz', 'rdelacruz', 'staff', false],
            ['Joy Bautista', 'jbautista', 'staff', true],
        ];

        foreach ($users as [$name, $username, $role, $active]) {
            User::query()->updateOrCreate(['username' => $username], [
                'name' => $name,
                'role' => $role,
                'is_active' => $active,
                'password' => self::DEFAULT_PASSWORD,
            ]);
        }
    }
}
