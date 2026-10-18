<?php

namespace App\Services;

use App\Models\Department;
use App\Models\Ticket;
use App\Models\TicketCall;
use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;

/**
 * Admin → Reports. Everything is read from the live tickets / ticket_calls tables (nothing is
 * copied or deleted); the date filters are plain ranges, so they use the indexes. Rows are
 * streamed in chunks, so a long range doesn't load every ticket into memory at once.
 *
 * Definitions:
 *  - issued        new patients (a transfer isn't a new patient; it counts as transferred in/out)
 *  - served        status done
 *  - no-show       skipped, and never served (still skipped, or expired after a skip)
 *  - not called    the day ended before the ticket was called
 *  - wait          called_at − issued_at (for a transfer: from the transfer to the call)
 *  - service       completed_at − called_at, for served tickets
 *  - staff         whoever made the last "call" of the ticket
 */
class ReportBuilder
{
    private const COLUMNS = ['id', 'number', 'department_id', 'lane', 'patient_type', 'status', 'issued_date',
        'issued_at', 'called_at', 'skipped_at', 'completed_at', 'transferred_from_department_id', 'moved_by_user_id'];

    /**
     * With $withPrevious, also the totals of the period just before (same number of days),
     * for "▲ 12% vs previous 7 days" on the Reports page.
     */
    public function summary(CarbonImmutable $from, CarbonImmutable $to, ?int $departmentId, bool $withPrevious = true, ?CarbonImmutable $issuedBefore = null): array
    {
        $departments = $this->departments($departmentId);
        $byDept = $departments->mapWithKeys(fn (Department $d) => [$d->id => $this->blank() + ['transferred_in' => 0, 'transferred_out' => 0]])->all();
        $days = [];
        for ($d = $from; $d->lte($to); $d = $d->addDay()) {
            $days[$d->toDateString()] = ['date' => $d->toDateString(), 'issued' => 0, 'served' => 0, 'no_shows' => 0];
        }
        $totals = $this->blank() + ['transferred' => 0];
        $hours = [];
        $serviceOf = []; // ticket id => service seconds, for the staff table

        foreach ($this->tickets($from, $to, $departmentId, $issuedBefore) as $t) {
            $day = substr($t->issued_date, 0, 10);
            $dept = &$byDept[$t->department_id];
            if ($t->transferred_from_department_id === null) {
                $totals['issued']++;
                $dept['issued']++;
                $days[$day]['issued']++;
                $hour = (int) substr($t->issued_at, 11, 2);
                $hours[$hour] = ($hours[$hour] ?? 0) + 1;
            } else {
                $dept['transferred_in']++;
            }

            $outcome = $this->outcome($t);
            if ($outcome === 'served') {
                $service = $this->seconds($t->called_at, $t->completed_at);
                $serviceOf[$t->id] = $service;
                $totals['served']++;
                $dept['served']++;
                $this->addService($totals, $service);
                $this->addService($dept, $service);
                $days[$day]['served']++;
            } elseif ($outcome === 'transferred') {
                $totals['transferred']++;
                $dept['transferred_out']++;
            } elseif ($outcome === 'no_show') {
                $totals['no_shows']++;
                $dept['no_shows']++;
                $days[$day]['no_shows']++;
            } elseif ($outcome === 'not_called') {
                $totals['not_called']++;
                $dept['not_called']++;
            }
            if ($t->called_at) {
                $wait = $this->seconds($t->issued_at, $t->called_at);
                $this->addWait($totals, $wait);
                $this->addWait($dept, $wait);
            }
            unset($dept);
        }

        ksort($hours);

        $previous = null;
        if ($withPrevious) {
            $span = (int) $from->diffInDays($to) + 1;
            $prevFrom = $from->subDays($span);
            $prevTo = $from->subDay();
            // A range ending today is still running: compare with the previous period only up to
            // the same time of day ("today until 2 PM" vs "yesterday until 2 PM"), not a full day.
            $cut = $to->isSameDay(now()) ? $prevTo->setTimeFrom(now()) : null;
            $previous = [
                'from' => $prevFrom->toDateString(),
                'to' => $prevTo->toDateString(),
                'until' => $cut?->format('H:i'),
                'totals' => $this->summary($prevFrom, $prevTo, $departmentId, false, $cut)['totals'],
            ];
        }

        return [
            'from' => $from->toDateString(),
            'to' => $to->toDateString(),
            'totals' => $this->finish($totals),
            'previous' => $previous,
            'by_day' => array_values($days),
            'by_hour' => array_map(fn ($h, $n) => ['hour' => $h, 'issued' => $n], array_keys($hours), $hours),
            'by_department' => $departments->map(fn (Department $d) => [
                'id' => $d->id, 'code' => $d->code, 'name' => $d->name, 'icon' => $d->icon,
            ] + $this->finish($byDept[$d->id]))->values()->all(),
            'by_staff' => $this->staff($from, $to, $departmentId, $serviceOf),
        ];
    }

    /** Every ticket of one day, in arrival order, with its outcome, times, window and staff. */
    public function day(CarbonImmutable $date, ?int $departmentId): array
    {
        $departments = Department::query()->get()->keyBy('id');
        $tickets = collect(iterator_to_array($this->tickets($date, $date, null), false));
        $calls = $this->lastCalls($date, $date, null);
        $names = User::query()->whereIn('id', $calls->pluck('user_id')->merge($tickets->pluck('moved_by_user_id'))->filter()->unique())->pluck('name', 'id');

        // A transfer leaves the same number in the new department: "R-003 from Cashier" ↔ "to OPD".
        $movedTo = $tickets->filter(fn ($t) => $t->transferred_from_department_id)
            ->mapWithKeys(fn ($t) => ["{$t->number}|{$t->transferred_from_department_id}" => $departments[$t->department_id]?->name]);

        return $tickets
            ->when($departmentId, fn (Collection $c) => $c->where('department_id', $departmentId))
            ->sortBy([['issued_at', 'asc'], ['id', 'asc']])
            ->map(function ($t) use ($departments, $calls, $names, $movedTo) {
                $dept = $departments[$t->department_id] ?? null;
                $call = $calls[$t->id] ?? null;
                $outcome = $this->outcome($t);

                return [
                    'id' => $t->id,
                    'number' => $t->number,
                    'department_code' => $dept?->code,
                    'department_name' => $dept?->name,
                    'lane' => $t->lane,
                    'patient_type' => $t->patient_type,
                    'outcome' => $outcome,
                    'issued_at' => $t->issued_at,
                    'called_at' => $t->called_at,
                    'completed_at' => in_array($outcome, ['served', 'transferred'], true) ? $t->completed_at : null,
                    'wait_sec' => $t->called_at ? $this->seconds($t->issued_at, $t->called_at) : null,
                    'service_sec' => $outcome === 'served' ? $this->seconds($t->called_at, $t->completed_at) : null,
                    'where' => $call && $dept ? ($dept->place() ?? "{$dept->unit_label} {$call->service_point_number}") : null,
                    'staff' => $call?->user_id ? ($names[$call->user_id] ?? null) : null,
                    'transferred_from' => $t->transferred_from_department_id ? $departments[$t->transferred_from_department_id]?->name : null,
                    'transferred_to' => $outcome === 'transferred' ? ($movedTo["{$t->number}|{$t->department_id}"] ?? null) : null,
                    'moved_by' => $t->moved_by_user_id ? ($names[$t->moved_by_user_id] ?? null) : null,
                ];
            })->values()->all();
    }

    /** served | transferred | no_show | not_called | not_closed | waiting | serving */
    private function outcome(object $t): string
    {
        return match ($t->status) {
            'done' => 'served',
            'transferred' => 'transferred',
            'skipped' => 'no_show',
            'expired' => $t->skipped_at ? 'no_show' : ($t->called_at ? 'not_closed' : 'not_called'),
            default => $t->status, // waiting / serving (today)
        };
    }

    /** @return iterable<object> */
    private function tickets(CarbonImmutable $from, CarbonImmutable $to, ?int $departmentId, ?CarbonImmutable $issuedBefore = null): iterable
    {
        return Ticket::query()->toBase()
            ->select(self::COLUMNS)
            ->where('issued_date', '>=', $from->toDateString())
            ->where('issued_date', '<', $to->addDay()->toDateString())
            ->when($departmentId, fn ($q) => $q->where('department_id', $departmentId))
            ->when($issuedBefore, fn ($q) => $q->where('issued_at', '<', $issuedBefore))
            ->lazyById(2000);
    }

    /** ticket id => its last "call" (who called it, from which window). */
    private function lastCalls(CarbonImmutable $from, CarbonImmutable $to, ?int $departmentId): Collection
    {
        return TicketCall::query()->toBase()
            ->select(['id', 'ticket_id', 'user_id', 'service_point_number'])
            ->where('kind', 'call')
            ->where('created_at', '>=', $from->startOfDay())
            ->where('created_at', '<', $to->addDay()->startOfDay())
            ->when($departmentId, fn ($q) => $q->where('department_id', $departmentId))
            ->orderBy('id')
            ->get()
            ->keyBy('ticket_id'); // later calls replace earlier ones
    }

    private function staff(CarbonImmutable $from, CarbonImmutable $to, ?int $departmentId, array $serviceOf): array
    {
        $rows = [];
        $calls = TicketCall::query()->toBase()
            ->where('kind', 'call')
            ->where('created_at', '>=', $from->startOfDay())
            ->where('created_at', '<', $to->addDay()->startOfDay())
            ->when($departmentId, fn ($q) => $q->where('department_id', $departmentId))
            ->whereNotNull('user_id')
            ->selectRaw('user_id, COUNT(*) AS n')->groupBy('user_id')->pluck('n', 'user_id');
        foreach ($calls as $userId => $n) {
            $rows[$userId] = ['calls' => (int) $n, 'served' => 0, 'service' => 0];
        }
        // Who made each ticket's last call: streamed, keeping only two ints per ticket (a year of
        // calls as objects would need >100 MB).
        $lastCaller = [];
        $stream = TicketCall::query()->toBase()
            ->select(['id', 'ticket_id', 'user_id'])
            ->where('kind', 'call')
            ->where('created_at', '>=', $from->startOfDay())
            ->where('created_at', '<', $to->addDay()->startOfDay())
            ->when($departmentId, fn ($q) => $q->where('department_id', $departmentId))
            ->lazyById(5000);
        foreach ($stream as $call) {
            $lastCaller[$call->ticket_id] = $call->user_id; // ascending ids: later calls win
        }
        foreach ($lastCaller as $ticketId => $userId) {
            if ($userId && isset($serviceOf[$ticketId], $rows[$userId])) {
                $rows[$userId]['served']++;
                $rows[$userId]['service'] += $serviceOf[$ticketId];
            }
        }
        $users = User::query()->whereIn('id', array_keys($rows))->get(['id', 'name', 'username'])->keyBy('id');

        return collect($rows)->map(fn ($r, $id) => [
            'user_id' => $id,
            'name' => $users[$id]->name ?? 'Deleted user',
            'username' => $users[$id]->username ?? null,
            'calls' => $r['calls'],
            'served' => $r['served'],
            'avg_service_sec' => $r['served'] ? (int) round($r['service'] / $r['served']) : null,
        ])->sortBy([['served', 'desc'], ['name', 'asc']])->values()->all();
    }

    private function departments(?int $departmentId): Collection
    {
        return Department::query()
            ->when($departmentId, fn ($q) => $q->whereKey($departmentId))
            ->orderBy('sort_order')->orderBy('id')->get();
    }

    private function blank(): array
    {
        return ['issued' => 0, 'served' => 0, 'no_shows' => 0, 'not_called' => 0,
            'wait_n' => 0, 'wait_sum' => 0, 'max_wait_sec' => 0, 'service_n' => 0, 'service_sum' => 0];
    }

    private function addWait(array &$s, int $sec): void
    {
        $s['wait_n']++;
        $s['wait_sum'] += $sec;
        $s['max_wait_sec'] = max($s['max_wait_sec'], $sec);
    }

    private function addService(array &$s, int $sec): void
    {
        $s['service_n']++;
        $s['service_sum'] += $sec;
    }

    /** Sums → averages (null when there's nothing to average). */
    private function finish(array $s): array
    {
        $s['avg_wait_sec'] = $s['wait_n'] ? (int) round($s['wait_sum'] / $s['wait_n']) : null;
        $s['avg_service_sec'] = $s['service_n'] ? (int) round($s['service_sum'] / $s['service_n']) : null;
        unset($s['wait_n'], $s['wait_sum'], $s['service_n'], $s['service_sum']);

        return $s;
    }

    private function seconds(?string $start, ?string $end): int
    {
        return $start && $end ? max(0, strtotime($end) - strtotime($start)) : 0;
    }
}
