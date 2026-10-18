<?php

namespace App\Services;

use App\Models\Department;
use App\Models\ServicePoint;
use App\Models\Ticket;
use App\Models\TicketCall;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Staff actions at a window/counter. Every action that picks a ticket locks
 * the department row, so two windows can never call the same patient.
 */
class QueueDesk
{
    public function __construct(private QueueRule $rule) {}

    public function current(ServicePoint $point): ?Ticket
    {
        return Ticket::query()
            ->where('service_point_id', $point->id)
            ->where('status', 'serving')
            ->latest('called_at')
            ->first();
    }

    /**
     * Call the next ticket (QueueRule::pickNext order), or a specific waiting/skipped one.
     * Pick + dequeue + run update happen in one transaction under a row lock on the
     * department, so two windows pressing Call Next together never get the same ticket.
     */
    public function call(ServicePoint $point, User $user, ?int $ticketId = null): Ticket
    {
        return DB::transaction(function () use ($point, $user, $ticketId) {
            $department = Department::query()->lockForUpdate()->findOrFail($point->department_id);
            $point->refresh();

            if (! $point->is_open) {
                $this->fail('Open your '.strtolower($department->stationLabel()).' to call patients.');
            }
            if ($current = $this->current($point)) {
                $this->fail("Mark {$current->number} Done before calling another number.");
            }

            if ($ticketId) {
                $ticket = Ticket::query()->today()
                    ->where('department_id', $department->id)
                    ->whereIn('status', ['waiting', 'skipped'])
                    ->find($ticketId);
                if (! $ticket) {
                    $this->fail('That number was already called or is no longer in this queue.');
                }
            } else {
                $ticket = $this->rule->upNext($department)->first();
                if (! $ticket) {
                    $this->fail('No patients waiting right now.');
                }
            }

            // Every pick updates the run: Call Next, out-of-order Call, and recall from Skipped.
            $department->recordCall($ticket->lane);

            $ticket->update([
                'status' => 'serving',
                'service_point_id' => $point->id,
                'called_at' => now(),
                'skipped_at' => null,
                'recall_count' => 0,
            ]);

            $this->announce($ticket, $point, $user, 'call');

            return $ticket;
        });
    }

    public function recall(ServicePoint $point, User $user): Ticket
    {
        $ticket = $this->requireCurrent($point);
        $ticket->increment('recall_count');
        $this->announce($ticket, $point, $user, 'recall');

        return $ticket;
    }

    public function skip(ServicePoint $point): Ticket
    {
        $ticket = $this->requireCurrent($point);
        $ticket->update(['status' => 'skipped', 'skipped_at' => now()]);

        return $ticket;
    }

    public function done(ServicePoint $point): Ticket
    {
        $ticket = $this->requireCurrent($point);
        $ticket->update(['status' => 'done', 'completed_at' => now()]);

        return $ticket;
    }

    /** The patient keeps their number and lane, and joins the back of the target queue (issued now). */
    public function transfer(ServicePoint $point, Department $target): Ticket
    {
        return DB::transaction(function () use ($point, $target) {
            // Lock the ticket and re-check it's still being served, so two transfers at the
            // same moment (e.g. from two PCs) can't both create a copy in the new department.
            $ticket = Ticket::query()->whereKey($this->requireCurrent($point)->id)
                ->where('status', 'serving')->lockForUpdate()->first()
                ?? $this->fail('There is no patient being served right now.');

            if ($target->id === $ticket->department_id) {
                $this->fail('Pick a different department to transfer to.');
            }
            $target->assertTakingPatients('queue'); // switched off after the console loaded

            $ticket->update(['status' => 'transferred', 'completed_at' => now()]);

            // Same number, but issued now: the patient joins the back of the new department's queue.
            return Ticket::create([
                'number' => $ticket->number,
                'department_id' => $target->id,
                'lane' => $ticket->lane,
                'patient_type' => $ticket->patient_type,
                'status' => 'waiting',
                'issued_date' => today(),
                'issued_at' => now(),
                'transferred_from_department_id' => $ticket->department_id,
            ]);
        });
    }

    /**
     * Why an admin can't move $ticket right now, or null if it can. Movable: done, skipped
     * and waiting (a wrong Done or Skip, or a patient waiting in the wrong department).
     */
    public function whyNotMovable(Ticket $ticket): ?string
    {
        if (! $ticket->issued_date->isToday()) {
            return 'Only today\'s numbers can be moved.';
        }

        return match ($ticket->status) {
            'serving' => "{$ticket->number} is being served right now. The window has to press Done or Skip first.",
            'transferred' => "{$ticket->number} was already moved. Look it up again to find its current copy.",
            'expired' => "{$ticket->number} was closed at midnight.",
            default => null,
        };
    }

    /**
     * Admin "Move a number": same number and lane, back of $target's queue (issued now).
     * Like transfer(), the old row becomes 'transferred', so a wrong Done stops counting as served.
     */
    public function move(Ticket $ticket, Department $target, User $admin): Ticket
    {
        return DB::transaction(function () use ($ticket, $target, $admin) {
            // Lock and re-check: a window may call or close this number at the same moment.
            $ticket = Ticket::query()->lockForUpdate()->findOrFail($ticket->id);

            if ($reason = $this->whyNotMovable($ticket)) {
                $this->fail($reason);
            }
            $target->assertTakingPatients('queue');
            if ($ticket->status === 'waiting' && $target->id === $ticket->department_id) {
                $this->fail("{$ticket->number} is already waiting in {$target->name}. Pick a different department.");
            }

            return $this->requeue($ticket, $target, $admin);
        });
    }

    /**
     * Staff console → Done → Transfer: fixes a Done pressed instead of Transfer. Any staff of
     * the number's department can do it, today, while it's still Done. Same result as move().
     */
    public function transferDone(Ticket $ticket, Department $own, Department $target, User $staff): Ticket
    {
        if ($ticket->department_id !== $own->id) {
            $this->fail("{$ticket->number} is not from {$own->name}.");
        }
        if (! $ticket->issued_date->isToday()) {
            $this->fail('Only today\'s numbers can be transferred.');
        }

        return DB::transaction(function () use ($ticket, $own, $target, $staff) {
            // Lock and re-check: a colleague may transfer the same number at the same moment.
            $ticket = Ticket::query()->lockForUpdate()->findOrFail($ticket->id);
            if ($ticket->status !== 'done') {
                $this->fail("{$ticket->number} is no longer marked Done (a colleague may have transferred it already).");
            }
            if ($target->id === $own->id) {
                $this->fail('Pick a different department to transfer to.');
            }
            $target->assertTakingPatients('queue');

            return $this->requeue($ticket, $target, $staff);
        });
    }

    /**
     * The old row becomes 'transferred' (a wrong Done stops counting as served) and a copy with
     * the same number and lane joins the back of $target's queue (issued now).
     */
    private function requeue(Ticket $ticket, Department $target, User $by): Ticket
    {
        $ticket->update(['status' => 'transferred', 'completed_at' => $ticket->completed_at ?? now()]);

        return Ticket::create([
            'number' => $ticket->number,
            'department_id' => $target->id,
            'lane' => $ticket->lane,
            'patient_type' => $ticket->patient_type,
            'status' => 'waiting',
            'issued_date' => today(),
            'issued_at' => now(),
            'transferred_from_department_id' => $ticket->department_id,
            'moved_by_user_id' => $by->id,
        ]);
    }

    private function requireCurrent(ServicePoint $point): Ticket
    {
        return $this->current($point) ?? $this->fail('There is no patient being served right now.');
    }

    private function announce(Ticket $ticket, ServicePoint $point, User $user, string $kind): void
    {
        TicketCall::create([
            'ticket_id' => $ticket->id,
            'department_id' => $ticket->department_id,
            'service_point_id' => $point->id,
            'user_id' => $user->id,
            'ticket_number' => $ticket->number,
            'service_point_number' => $point->number,
            'kind' => $kind,
        ]);
    }

    private function fail(string $message): never
    {
        throw ValidationException::withMessages(['queue' => $message]);
    }
}
