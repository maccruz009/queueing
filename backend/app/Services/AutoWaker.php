<?php

namespace App\Services;

use App\Models\Display;
use Illuminate\Support\Facades\Log;
use RuntimeException;

/**
 * Scheduled Wake-on-LAN (runs every minute from the scheduler, routes/console.php).
 *
 * A TV/kiosk with auto wake on is woken when, today:
 *  - today is one of its days (ISO 1 = Mon … 7 = Sun),
 *  - it's between its time and CATCH_UP_MINUTES after it (so a scheduler that was briefly
 *    down still wakes it, but never at a surprising time later in the morning),
 *  - it hasn't been handled yet today, and it isn't already on.
 * Each device is handled at most once per day (auto_woken_on).
 */
class AutoWaker
{
    public const CATCH_UP_MINUTES = 15;

    public function __construct(private DeviceWaker $waker) {}

    public function run(): void
    {
        $today = today();
        $now = now();

        $due = Display::query()->where('auto_wake', true)->whereNotNull('auto_wake_time')->whereNotNull('mac')->get()
            ->filter(function (Display $d) use ($today, $now) {
                if ($d->auto_woken_on?->isSameDay($today)) {
                    return false;
                }
                if (! in_array($now->isoWeekday(), array_map('intval', $d->auto_wake_days ?? []), true)) {
                    return false;
                }
                $at = $today->copy()->setTimeFromTimeString($d->auto_wake_time);

                return $now->gte($at) && $now->lt($at->copy()->addMinutes(self::CATCH_UP_MINUTES));
            });

        foreach ($due as $display) {
            if ($display->isLive()) {
                // Already on: today is done, nothing to wake — but say so in Activity, so the
                // admin can see the schedule ran (a PC left on overnight looks like "it woke").
                $display->forceFill(['auto_woken_on' => $today])->save();
                $at = $today->copy()->setTimeFromTimeString($display->auto_wake_time)->format('g:i A');
                $display->log('wake_skipped', "Already on at auto wake time ({$at}), no wake needed", 'info');

                continue;
            }
            try {
                $this->waker->wake($display, 'schedule');
                $display->forceFill(['auto_woken_on' => $today])->save();
            } catch (RuntimeException $e) {
                // No MAC, or the relay is down: not marked, so it's retried next minute (within the window).
                Log::warning("Auto wake of {$display->name} failed: {$e->getMessage()}");
            }
        }
    }
}
