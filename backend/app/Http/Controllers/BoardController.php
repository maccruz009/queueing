<?php

namespace App\Http\Controllers;

use App\Models\Department;
use App\Models\Setting;
use App\Models\Ticket;
use App\Models\TicketCall;
use App\Services\QueueRule;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** Public feed for the TV display boards (no login). */
class BoardController extends Controller
{
    private const RECENT_LIMIT = 20;

    /** "Next in line" chips per department (12 on a one-department board, 4 each on multi). */
    private const NEXT_LIMIT = 12;

    public function show(Request $request, QueueRule $rule): JsonResponse
    {
        // Inactive departments are hidden even if a TV's settings still list them.
        $all = Department::query()->active()
            ->with(['servicePoints.servingTicket:id,number,lane,service_point_id,called_at'])
            ->orderBy('sort_order')->orderBy('id')
            ->get();

        // ?dept=OPD or ?dept=CSH,LAB or ?dept=ALL — unknown codes are ignored.
        $dept = $request->query('dept', 'ALL');
        $raw = strtoupper(trim(is_string($dept) ? $dept : 'ALL')); // ?dept[]=… isn't a valid option
        $codes = collect(preg_split('/[\s,]+/', $raw, -1, PREG_SPLIT_NO_EMPTY));
        $departments = $raw === 'ALL' || $raw === ''
            ? $all
            : $all->filter(fn (Department $d) => $codes->contains($d->code))->values();
        if ($departments->isEmpty()) {
            $departments = $all->take(1);
        }

        $ids = $departments->pluck('id');

        // Newest first; a recall moves the number back to the top, so keep only its latest call.
        $calls = TicketCall::query()
            ->whereIn('department_id', $ids)
            ->where('created_at', '>=', today()) // indexed (whereDate() would read the whole call history)
            ->orderByDesc('id')
            ->limit(200)
            ->get()
            ->unique('ticket_id')
            ->take(self::RECENT_LIMIT)
            ->values();

        $tickets = Ticket::query()->whereIn('id', $calls->pluck('ticket_id'))->get(['id', 'lane', 'patient_type'])->keyBy('id');
        $byId = $all->keyBy('id');

        return response()->json([
            'ratio' => Setting::priorityRatio(),
            'departments' => $departments->map(fn (Department $d) => [
                'code' => $d->code,
                'name' => $d->name,
                'icon' => $d->icon,
                'unit_label' => $d->unit_label,
                'place' => $d->place(),
                'points' => $this->tiles($d),
                // Same order the Staff Counter's "Call next" will follow.
                'next' => $rule->upNext($d)->take(self::NEXT_LIMIT)
                    ->map(fn (Ticket $t) => ['number' => $t->number, 'lane' => $t->lane])->values(),
            ])->values(),
            // Highest call id across the whole log, including recalls, so boards never miss one.
            'latest_call_id' => (int) TicketCall::query()->whereIn('department_id', $ids)->max('id'),
            'calls' => $calls->map(fn (TicketCall $c) => [
                'id' => $c->id,
                'kind' => $c->kind,
                'number' => $c->ticket_number,
                'lane' => $tickets[$c->ticket_id]->lane ?? 'regular',
                'patient_type' => $tickets[$c->ticket_id]->patient_type ?? 'regular',
                'department_code' => $byId[$c->department_id]->code ?? null,
                'department_name' => $byId[$c->department_id]->name ?? null,
                'unit_label' => $byId[$c->department_id]->unit_label ?? 'Window',
                'point_number' => $c->service_point_number,
                'place' => ($byId[$c->department_id] ?? null)?->place(),
                'called_at' => $c->created_at->toIso8601String(),
            ]),
        ]);
    }

    /**
     * Board tiles: one per window/counter, or a single tile for a department called to one
     * place, showing the number called there most recently.
     */
    private function tiles(Department $d): array
    {
        $points = $d->servicePoints;
        if ($place = $d->place()) {
            $latest = $points->pluck('servingTicket')->filter()->sortBy([['called_at', 'desc'], ['id', 'desc']])->first();

            return [[
                'number' => 0,
                'label' => $place,
                'is_open' => $points->contains('is_open', true),
                'serving' => $latest?->number,
            ]];
        }

        return $points->map(fn ($p) => [
            'number' => $p->number,
            'label' => "{$d->unit_label} {$p->number}",
            'is_open' => $p->is_open,
            'serving' => $p->servingTicket?->number,
        ])->values()->all();
    }
}
