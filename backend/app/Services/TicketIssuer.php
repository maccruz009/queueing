<?php

namespace App\Services;

use App\Models\Department;
use App\Models\Setting;
use App\Models\Ticket;
use App\Models\TicketSequence;
use Carbon\CarbonInterface;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

class TicketIssuer
{
    public const PRIORITY_TYPES = ['senior', 'pwd'];

    /**
     * Issue the next ticket for a department. Numbers are R-/P- prefixed and come from
     * one sequence per day shared by all departments, so a number is never in two
     * departments' queues at once. (A transfer reuses the number on purpose: same
     * patient, new department.) With the "ticket_numbering" setting on 'shared' both
     * lanes draw from one counter (R-001, P-002 …); on 'per_lane' each lane has its own.
     */
    public function issue(Department $department, string $patientType, ?CarbonInterface $at = null, ?int $kioskId = null): Ticket
    {
        $at ??= now();
        $lane = in_array($patientType, self::PRIORITY_TYPES, true) ? 'priority' : 'regular';
        $sequence = Setting::sharedNumbering() ? 'shared' : $lane;

        return DB::transaction(function () use ($department, $patientType, $lane, $sequence, $at, $kioskId) {
            $date = $at->toDateString();
            $key = ['lane' => $sequence, 'sequence_date' => $date];
            // Ensure the row exists, then lock it so concurrent kiosks never share a number.
            TicketSequence::query()->insertOrIgnore($key + ['last_number' => 0]);
            $counter = TicketSequence::query()->where($key)->lockForUpdate()->firstOrFail();

            // Never go below a number already issued today, so switching the setting
            // mid-day can't hand out a number someone already holds.
            $next = max($counter->last_number, $this->highestIssued($sequence, $date)) + 1;
            $counter->update(['last_number' => $next]);

            return Ticket::create([
                'number' => ($lane === 'priority' ? 'P-' : 'R-').str_pad((string) $next, 3, '0', STR_PAD_LEFT),
                'department_id' => $department->id,
                'lane' => $lane,
                'patient_type' => $patientType,
                'status' => 'waiting',
                'issued_date' => $date,
                'issued_at' => $at,
                'kiosk_id' => $kioskId, // the managed kiosk that issued it, if any
            ]);
        });
    }

    /** Highest number issued on $date under this sequence's letter(s), 0 if none. */
    private function highestIssued(string $sequence, string $date): int
    {
        $prefixes = match ($sequence) {
            'shared' => ['R-', 'P-'],
            'priority' => ['P-'],
            default => ['R-'],
        };
        $next = Carbon::parse($date)->addDay()->toDateString();

        return (int) Ticket::query()
            ->where('issued_date', '>=', $date)->where('issued_date', '<', $next)
            ->where(fn ($q) => collect($prefixes)->each(fn ($p) => $q->orWhere('number', 'like', $p.'%')))
            ->pluck('number')
            ->map(fn ($n) => (int) substr($n, 2))
            ->max();
    }
}
