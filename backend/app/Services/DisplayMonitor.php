<?php

namespace App\Services;

use App\Models\Display;

/**
 * Turns heartbeat-derived status changes into Activity events
 * ("Came online", "Went offline", "Didn't wake up", "Sound started" …).
 */
class DisplayMonitor
{
    public function sync(Display $display): string
    {
        $status = $display->status();
        $prev = $display->last_state;

        if ($status !== $prev) {
            // Claim the change: only the request that actually moves last_state from $prev logs it.
            // The heartbeat and the Admin page can check the same display at the same moment
            // (OPEN-ISSUES #11); the second one finds the row already changed and logs nothing.
            $claimed = Display::query()->whereKey($display->id)
                ->where(fn ($q) => $prev === null ? $q->whereNull('last_state') : $q->where('last_state', $prev))
                ->update(['last_state' => $status]);
            $display->forceFill(['last_state' => $status])->syncOriginalAttribute('last_state');
            if (! $claimed) {
                return $status;
            }

            $live = fn (?string $s) => in_array($s, ['online', 'no-sound', 'stale'], true);

            if ($live($status) && ! $live($prev)) {
                $display->log('online', 'Came online', 'good');
            }
            if (in_array($status, ['offline', 'failed'], true) && $live($prev)) {
                $display->shutDownBySchedule()
                    ? $display->log('offline', 'Went offline (scheduled shutdown)', 'info')
                    : $display->log('offline', 'Went offline', 'bad');
            }
            if ($status === 'failed' && $prev === 'waking') {
                $display->log('wake_failed', "Didn't wake up", 'bad');
            }
            if ($status === 'online' && $prev === 'no-sound') {
                $display->log('sound', 'Sound started', 'good');
            }
            if ($status === 'no-sound' && ! $live($prev)) {
                $display->log('sound_off', 'Sound not started after restart', 'warn');
            }

        }

        return $status;
    }
}
