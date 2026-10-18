<?php

use Database\Seeders\DemoTicketSeeder;
use Illuminate\Support\Facades\Artisan;

Artisan::command('queue:demo', function () {
    $this->call('db:seed', ['--class' => DemoTicketSeeder::class, '--force' => true]);
    $this->info('Today\'s demo tickets regenerated.');
})->purpose('Replace today\'s tickets with a realistic demo queue');

// Close yesterday's open tickets just after midnight (the first API request of the day does it
// too, as a fallback when this container wasn't running).
Schedule::call(fn () => app(\App\Services\StaleTicketCloser::class)->closeOncePerDay())
    ->dailyAt('00:01')
    ->name('close-stale-tickets');

// Nightly clean-up of expired sign-ins, unused pairing codes and old device Activity.
Schedule::call(fn () => app(\App\Services\Housekeeping::class)->run())
    ->dailyAt('00:10')
    ->name('housekeeping');

// Scheduled Wake-on-LAN for TVs and kiosks (Admin → drawer → PC & remote → Auto wake).
// Runs in the `scheduler` Docker service (php artisan schedule:work).
Schedule::call(fn () => app(\App\Services\AutoWaker::class)->run())
    ->everyMinute()
    ->name('auto-wake')
    ->withoutOverlapping();

// Switch off users whose HR employee is inactive, suspended or gone (Users page shows why).
Schedule::command('queue:sync-hr-employees')
    ->everyFifteenMinutes()
    ->withoutOverlapping();
