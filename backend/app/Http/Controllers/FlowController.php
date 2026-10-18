<?php

namespace App\Http\Controllers;

use App\Models\Department;
use App\Models\ServicePoint;
use App\Models\Ticket;
use App\Models\TicketCall;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * /flow screen: departments in setup order plus today's active tickets. Public and read-only
 * like /api/board, and it sends ticket numbers only (tickets hold no patient names anyway).
 * The page polls it every 3 s and animates the differences.
 */
class FlowController extends Controller
{
    private const ACTIVE = ['waiting', 'serving', 'skipped'];

    public function show(Request $request): JsonResponse
    {
        $departments = $this->departments($request);
        $ids = $departments->pluck('id');
        $codes = $departments->pluck('code', 'id');

        $tickets = Ticket::query()->today()
            ->whereIn('status', self::ACTIVE)
            ->whereIn('department_id', $ids)
            ->orderBy('issued_at')->orderBy('id')
            ->get(['id', 'number', 'lane', 'department_id', 'status', 'issued_at', 'called_at', 'service_point_id']);

        // Latest call per ticket: a recall makes a new one, so the screen can flash again.
        $calls = TicketCall::query()
            ->whereIn('ticket_id', $tickets->pluck('id'))
            ->where('created_at', '>=', today())
            ->groupBy('ticket_id')
            ->selectRaw('ticket_id, MAX(id) AS id')
            ->pluck('id', 'ticket_id');

        return response()->json([
            'server_time' => now(),
            'departments' => $departments->map(fn (Department $d) => [
                'id' => $d->id,
                'code' => $d->code,
                'name' => $d->name,
                'icon' => $d->icon,
                'unit_label' => $d->unit_label,
                'points' => $d->servicePoints->sortBy('number')->values()->map(fn (ServicePoint $p) => [
                    'id' => $p->id,
                    'number' => $p->number,
                    'is_open' => $p->is_open,
                ]),
            ])->values(),
            'tickets' => $tickets->map(fn (Ticket $t) => [
                'number' => $t->number,
                'priority' => $t->lane === 'priority',
                'department' => $codes[$t->department_id],
                'status' => $t->status,
                'issued_at' => $t->issued_at,
                'called_at' => $t->called_at,
                'point_id' => $t->status === 'waiting' ? null : $t->service_point_id,
                'call_id' => $calls[$t->id] ?? null,
            ])->values(),
            'stats' => [
                // A transfer re-issues the same number, so count only first issues.
                'issued' => Ticket::query()->today()->whereNull('transferred_from_department_id')->count(),
                'done' => Ticket::query()->today()->where('status', 'done')->count(),
            ],
        ]);
    }

    /** ?dept=OPD or ?dept=CSH,LAB or ?dept=ALL (default), the same as the TV boards. */
    private function departments(Request $request)
    {
        $all = Department::query()->active()->with('servicePoints')->orderBy('sort_order')->orderBy('id')->get();
        $dept = $request->query('dept', 'ALL');
        $raw = strtoupper(trim(is_string($dept) ? $dept : 'ALL'));
        if ($raw === 'ALL' || $raw === '') {
            return $all;
        }
        $codes = collect(preg_split('/[\s,]+/', $raw, -1, PREG_SPLIT_NO_EMPTY));
        $picked = $all->filter(fn (Department $d) => $codes->contains($d->code))->values();

        return $picked->isEmpty() ? $all : $picked;
    }
}
