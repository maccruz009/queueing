<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        $this->call([
            UserSeeder::class,
            DepartmentSeeder::class,
            SettingSeeder::class,
        ]);

        if (app()->environment('local')) {
            $this->call(DemoTicketSeeder::class);
        }
    }
}
