<?php

namespace App\Http\Controllers;

use App\Models\Department;
use App\Models\Ticket;
use App\Services\QueueDesk;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/** Admin → Dashboard → "Move a number": look up one of today's numbers and put it in a department's queue. */
class TicketController extends Controller
{
    public function __construct(private QueueDesk $desk) {}

    public function find(Request $request): JsonResponse
    {
        $data = $request->validate(['number' => ['required', 'string', 'max:20']], ['number.required' => 'Type a number, like R-014.']);

        // Staff read numbers out loosely: "r14", "R 014" and "R-014" all mean R-014.
        if (! preg_match('/^([RP])\s*-?\s*(\d{1,4})$/i', trim($data['number']), $m)) {
            throw ValidationException::withMessages(['number' => 'Type a number like R-014 or P-003.']);
        }
        $number = strtoupper($m[1]).'-'.str_pad(ltrim($m[2], '0') ?: '0', 3, '0', STR_PAD_LEFT);

        // A moved number has one row per department it has been in; the newest is where it is now.
        $ticket = Ticket::query()->today()->where('number', $number)->latest('id')->first()
            ?? throw ValidationException::withMessages(['number' => "{$number} hasn't been issued today."]);

        return response()->json(['ticket' => $this->present($ticket)]);
    }

    public function move(Request $request, Ticket $ticket): JsonResponse
    {
        $data = $request->validate(['department_id' => ['required', 'integer', Rule::exists('departments', 'id')]]);
        $moved = $this->desk->move($ticket, Department::query()->findOrFail($data['department_id']), $request->user());

        return response()->json(['ticket' => $this->present($moved)]);
    }

    private function present(Ticket $ticket): array
    {
        $ticket->loadMissing(['department', 'transferredFrom', 'movedBy']);
        $reason = $this->desk->whyNotMovable($ticket);

        return [
            'id' => $ticket->id,
            'number' => $ticket->number,
            'lane' => $ticket->lane,
            'patient_type' => $ticket->patient_type,
            'status' => $ticket->status,
            'department' => ['id' => $ticket->department_id, 'name' => $ticket->department?->name],
            'issued_at' => $ticket->issued_at,
            'called_at' => $ticket->called_at,
            'completed_at' => $ticket->completed_at,
            'transferred_from' => $ticket->transferredFrom?->name,
            'moved_by' => $ticket->movedBy?->name,
            'movable' => $reason === null,
            'reason' => $reason,
        ];
    }
}
