<?php

namespace App\Services;

use App\Models\Display;
use Illuminate\Support\Carbon;

/**
 * Scheduled shutdown (drawer → PC & remote → Auto shutdown).
 *
 * The server can't switch a PC off, so the PC's power helper (tools/power-helper, started by
 * the TV/kiosk launcher) asks every minute: POST /api/device/power-check with its MAC. A
 * TV/kiosk is told to shut down when, today:
 *  - today is one of its days (ISO 1 = Mon … 7 = Sun),
 *  - it's between its time and CATCH_UP_MINUTES after it (a PC switched on later that
 *    evening stays on),
 *  - it hasn't been told yet for today's time.
 * It shuts down even with patients waiting (the schedule is set after closing time).
 */
class AutoShutdown
{
    public const CATCH_UP_MINUTES = 15;

    /** Seconds of Windows' "this PC will shut down" warning before it goes off. */
    public const WARNING_SEC = 120;

    /** Records the helper's check for every device with this MAC; true = shut down now. */
    public function check(string $mac): bool
    {
        $now = now();
        $shutdown = false;

        foreach (Display::query()->where('mac', $mac)->get() as $display) {
            $display->forceFill(['power_helper_seen_at' => $now])->save();
            if ($this->claim($display, $now)) {
                $display->log('shutdown', 'Shut down by schedule ('.Carbon::parse($display->auto_shutdown_time)->format('g:i A').')', 'info');
                $shutdown = true;
            }
        }

        return $shutdown;
    }

    /** Due now and not yet sent for today's time; marks it sent (only one request wins). */
    private function claim(Display $d, Carbon $now): bool
    {
        if (! $d->auto_shutdown || ! $d->auto_shutdown_time) {
            return false;
        }
        if (! in_array($now->isoWeekday(), array_map('intval', $d->auto_shutdown_days ?? []), true)) {
            return false;
        }
        $at = $now->copy()->startOfDay()->setTimeFromTimeString($d->auto_shutdown_time);
        if ($now->lt($at) || $now->gte($at->copy()->addMinutes(self::CATCH_UP_MINUTES))) {
            return false;
        }

        $claimed = Display::query()->whereKey($d->id)
            ->where(fn ($q) => $q->whereNull('auto_shut_down_at')->orWhere('auto_shut_down_at', '<', $at))
            ->update(['auto_shut_down_at' => $now]);

        return $claimed > 0;
    }
}
