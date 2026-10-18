<?php

namespace App\Services;

use App\Models\Ticket;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;

/**
 * Closes tickets that were still waiting, serving or skipped when their day ended:
 * they become "expired" (completed_at = when they were closed; called_at is kept).
 * Runs at most once per calendar day, on the first API request after midnight —
 * no scheduler needed, and it still happens if the server was off at midnight.
 */
class StaleTicketCloser
{
    public const OPEN = ['waiting', 'serving', 'skipped'];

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
        Cache::put($key, true, now()->endOfDay());
        if ($closed > 0) {
            Log::channel('housekeeping')->info("Closed {$closed} ticket(s) from earlier days (now expired)");
        }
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
