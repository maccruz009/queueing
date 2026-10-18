<?php

namespace App\Services;

use App\Models\ServicePoint;
use App\Models\Setting;
use App\Models\Ticket;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;

/**
 * The daily reset, at most once per calendar day (00:01 from the scheduler, or the first API
 * request after midnight, so it still happens if the server was off at midnight):
 *  - tickets still waiting, serving or skipped from earlier days become "expired"
 *    (completed_at = when they were closed; called_at is kept);
 *  - every window/counter is set to Closed; staff press Open when their shift starts.
 * Numbers restart at 001 by themselves (one counter per day, TicketIssuer).
 */
class StaleTicketCloser
{
    public const OPEN = ['waiting', 'serving', 'skipped'];

    /** Setting holding the last day the windows were closed (Y-m-d). */
    public const WINDOWS_CLOSED_ON = 'windows_closed_on';

    public function closeOncePerDay(): void
    {
        $key = 'stale-tickets-closed:'.today()->toDateString();
        if (Cache::has($key)) {
            return;
        }
        // Mark the day as done only after the close succeeded: if it fails (a database hiccup),
        // the next request tries again (OPEN-ISSUES #28). Two requests at once may both close;
        // the second finds nothing left to expire.
        $closed = $this->close();
        $windows = $this->closeWindowsOncePerDay();
        Cache::put($key, true, now()->endOfDay());
        if ($closed > 0) {
            Log::channel('housekeeping')->info("Closed {$closed} ticket(s) from earlier days (now expired)");
        }
        if ($windows > 0) {
            Log::channel('housekeeping')->info("Closed {$windows} window(s)/counter(s) for the new day");
        }
    }

    /**
     * New day: all windows start Closed. Remembered in settings, not the cache, so clearing
     * the cache in the middle of a day never closes windows staff are working at. The very
     * first time (no day recorded yet) only records today: it never closes mid-day.
     */
    public function closeWindowsOncePerDay(): int
    {
        $today = today()->toDateString();
        $last = Setting::get(self::WINDOWS_CLOSED_ON);
        if ($last === $today) {
            return 0;
        }
        Setting::put(self::WINDOWS_CLOSED_ON, $today);

        return $last === null ? 0 : ServicePoint::query()->where('is_open', true)->update(['is_open' => false]);
    }

    /** Returns how many tickets were expired. */
    public function close(): int
    {
        return Ticket::query()
            ->where('issued_date', '<', today()->toDateString()) // plain compare: uses the index
            ->whereIn('status', self::OPEN)
            ->update(['status' => 'expired', 'completed_at' => now(), 'updated_at' => now()]);
    }
}
