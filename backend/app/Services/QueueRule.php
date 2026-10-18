<?php

namespace App\Services;

use App\Models\Department;
use App\Models\Setting;
use App\Models\Ticket;
use Illuminate\Support\Collection;

/**
 * The call-order rule, per department. The single source of truth for
 * Call Next, the Staff "Up next" list, the kiosk's "Ahead of you" and the
 * display board's "Next in line".
 *
 * Two FIFO lanes (by arrival time). `run` = regulars called since the last
 * priority. The ratio is a guaranteed minimum for priority, not a reason to
 * hold priority back:
 *
 *   both empty      → nothing
 *   P empty         → R[0]
 *   R empty         → P[0]
 *   run >= ratio    → P[0]                      (priority is never skipped past the ratio)
 *   otherwise       → whichever head arrived first
 *   then            run = took priority ? 0 : run + 1
 */
class QueueRule
{
    /**
     * Pick the lane to call from. Items only need `issued_at` (arrival time)
     * and `id` (tie-break for tickets issued in the same second).
     *
     * @param  list<object>  $regular  oldest first
     * @param  list<object>  $priority  oldest first
     * @return 'regular'|'priority'|null
     */
    public function pickNext(array $regular, array $priority, int $run, int $ratio): ?string
    {
        if (! $regular && ! $priority) {
            return null;
        }
        if (! $priority) {
            return 'regular';
        }
        if (! $regular) {
            return 'priority';
        }
        if ($run >= $ratio) {
            return 'priority';
        }

        return $this->arrivedBefore($priority[0], $regular[0]) ? 'priority' : 'regular';
    }

    /**
     * Run pickNext() repeatedly on a copy of the lanes: the full call order.
     * Pure — writes nothing.
     *
     * @template T of object
     *
     * @param  Collection<int, T>  $regular
     * @param  Collection<int, T>  $priority
     * @return Collection<int, T>
     */
    public function order(Collection $regular, Collection $priority, int $run, int $ratio): Collection
    {
        $r = $this->fifo($regular);
        $p = $this->fifo($priority);
        $out = [];

        while ($lane = $this->pickNext($r, $p, $run, $ratio)) {
            if ($lane === 'priority') {
                $out[] = array_shift($p);
                $run = 0;
            } else {
                $out[] = array_shift($r);
                $run++;
            }
        }

        return collect($out);
    }

    /**
     * Today's waiting tickets for a department in the order they will be called.
     *
     * @return Collection<int, Ticket>
     */
    public function upNext(Department $department): Collection
    {
        $waiting = Ticket::query()->today()
            ->where('department_id', $department->id)
            ->where('status', 'waiting')
            ->with('transferredFrom:id,name')
            ->get();

        return $this->order(
            $waiting->where('lane', 'regular'),
            $waiting->where('lane', 'priority'),
            $department->runToday(),
            Setting::priorityRatio(),
        );
    }

    /**
     * How many calls will happen before this waiting ticket is called,
     * assuming nobody new joins and nobody is skipped.
     */
    public function callsAhead(Ticket $ticket): int
    {
        $department = $ticket->department ?? Department::query()->findOrFail($ticket->department_id);
        $position = $this->upNext($department)->search(fn (Ticket $t) => $t->id === $ticket->id);

        return $position === false ? 0 : $position;
    }

    /** Oldest first, by arrival time then id. Never by number or lane. */
    private function fifo(Collection $lane): array
    {
        return $lane->sort(fn ($a, $b) => $this->arrivedBefore($a, $b) ? -1 : 1)->values()->all();
    }

    private function arrivedBefore(object $a, object $b): bool
    {
        $ta = $a->issued_at->getTimestamp();
        $tb = $b->issued_at->getTimestamp();

        return $ta === $tb ? $a->id < $b->id : $ta < $tb;
    }
}
