<?php

namespace App\Http\Controllers;

use App\Models\Department;
use App\Models\ServicePoint;
use App\Models\Setting;
use App\Models\Ticket;
use App\Models\TicketCall;
use App\Models\User;
use App\Services\QueueDesk;
use App\Services\QueueRule;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Staff Counter console. Every action returns the refreshed console so the
 * screen always reflects the database.
 */
class StaffController extends Controller
{
    /** Done tab: the latest this many of today's Done numbers. */
    private const DONE_LIST_LIMIT = 100;

    public function __construct(private QueueDesk $desk, private QueueRule $rule) {}

    public function console(Request $request): JsonResponse
    {
        return response()->json($this->payload($request));
    }

    public function setOpen(Request $request): JsonResponse
    {
        $data = $request->validate(['is_open' => ['required', 'boolean']]);
        $this->point($request)->update(['is_open' => $data['is_open']]);

        return $this->console($request);
    }

    public function call(Request $request): JsonResponse
    {
        $data = $request->validate(['ticket_id' => ['nullable', 'integer']]);
        $this->desk->call($this->point($request), $request->user(), $data['ticket_id'] ?? null);

        return $this->console($request);
    }

    public function recall(Request $request): JsonResponse
    {
        $this->desk->recall($this->point($request), $request->user());

        return $this->console($request);
    }

    public function skip(Request $request): JsonResponse
    {
        $this->desk->skip($this->point($request));

        return $this->console($request);
    }

    public function done(Request $request): JsonResponse
    {
        $this->desk->done($this->point($request));

        return $this->console($request);
    }

    public function transfer(Request $request): JsonResponse
    {
        $data = $request->validate(['department_id' => ['required', 'integer', Rule::exists('departments', 'id')]]);
        $this->desk->transfer($this->point($request), Department::query()->findOrFail($data['department_id']));

        return $this->console($request);
    }

    /** Done tab → Transfer: a number this department marked Done by mistake goes to another department. */
    public function transferDone(Request $request, Ticket $ticket): JsonResponse
    {
        $data = $request->validate(['department_id' => ['required', 'integer', Rule::exists('departments', 'id')]]);
        $point = $this->point($request);
        $this->desk->transferDone($ticket, $point->department, Department::query()->findOrFail($data['department_id']), $request->user());

        return $this->console($request);
    }

    /**
     * "Magtibay, April Ann Panopio" → "April", "Mac Cruz" → "Mac": short enough for a Done row.
     * Only the first given name, since HR names don't mark where a two-word first name ends.
     */
    private static function firstName(?string $name): ?string
    {
        if ($name === null) {
            return null;
        }
        $given = str_contains($name, ',') ? substr($name, strpos($name, ',') + 1) : $name;

        return strtok(trim($given), ' ') ?: trim($name);
    }

    private function point(Request $request): ServicePoint
    {
        return $request->user()->servicePoint
            ?? throw ValidationException::withMessages(['queue' => 'You are not assigned to a window or counter. Ask an admin to assign you.']);
    }

    private function payload(Request $request): array
    {
        $user = $request->user();
        $point = $user->servicePoint()->with('department')->first();
        $me = ['id' => $user->id, 'name' => $user->name, 'username' => $user->username];

        if (! $point) {
            return ['user' => $me, 'assigned' => false];
        }

        $department = $point->department;
        $current = $this->desk->current($point);
        $upNext = $this->rule->upNext($department);

        $mine = Ticket::query()->today()->where('service_point_id', $point->id);
        $served = (clone $mine)->where('status', 'done')->get(['called_at', 'completed_at']);
        $serveSecs = $served->sum(fn (Ticket $t) => max(0, $t->completed_at->getTimestamp() - $t->called_at->getTimestamp()));

        $skipped = Ticket::query()->today()
            ->where('department_id', $department->id)
            ->where('status', 'skipped')
            ->orderByDesc('skipped_at')
            ->get();

        // Done tab: today's Done numbers in this department (any window), latest first.
        $done = Ticket::query()->today()
            ->where('department_id', $department->id)
            ->where('status', 'done')
            ->with('servicePoint:id,number')
            ->orderByDesc('completed_at')->orderByDesc('id')
            ->limit(self::DONE_LIST_LIMIT)
            ->get();
        $lastCaller = TicketCall::query()->whereIn('ticket_id', $done->pluck('id'))->orderBy('id')
            ->pluck('user_id', 'ticket_id'); // last call per ticket wins
        $names = User::query()->whereIn('id', $lastCaller->filter()->unique())->pluck('name', 'id');

        $waitingByDept = Ticket::query()->today()->where('status', 'waiting')
            ->selectRaw('department_id, COUNT(*) AS n')->groupBy('department_id')->pluck('n', 'department_id');

        return [
            'user' => $me,
            'assigned' => true,
            'point' => ['id' => $point->id, 'number' => $point->number, 'is_open' => $point->is_open],
            'department' => [
                'id' => $department->id,
                'code' => $department->code,
                'name' => $department->name,
                'icon' => $department->icon,
                'unit_label' => $department->stationLabel(), // "Station" at a place (an ER…)
            ],
            'ratio' => Setting::priorityRatio(),
            'current' => $current ? [
                'id' => $current->id,
                'number' => $current->number,
                'lane' => $current->lane,
                'patient_type' => $current->patient_type,
                'called_at' => $current->called_at->toIso8601String(),
                'recall_count' => $current->recall_count,
            ] : null,
            'up_next' => $upNext->map(fn (Ticket $t) => [
                'id' => $t->id,
                'number' => $t->number,
                'lane' => $t->lane,
                'patient_type' => $t->patient_type,
                'issued_at' => $t->issued_at->toIso8601String(),
                'transferred_from' => $t->transferredFrom?->name,
            ])->values(),
            'skipped' => $skipped->map(fn (Ticket $t) => [
                'id' => $t->id,
                'number' => $t->number,
                'lane' => $t->lane,
                'patient_type' => $t->patient_type,
                'skipped_at' => $t->skipped_at?->toIso8601String(),
            ])->values(),
            'done' => $done->map(fn (Ticket $t) => [
                'id' => $t->id,
                'number' => $t->number,
                'lane' => $t->lane,
                'patient_type' => $t->patient_type,
                'completed_at' => $t->completed_at?->toIso8601String(),
                'point_number' => $t->servicePoint?->number,
                'served_by' => self::firstName($names[$lastCaller[$t->id] ?? 0] ?? null),
            ])->values(),
            'waiting' => [
                'regular' => $upNext->where('lane', 'regular')->count(),
                'priority' => $upNext->where('lane', 'priority')->count(),
            ],
            'stats' => [
                'served' => $served->count(),
                'avg_serve_seconds' => $served->count() ? (int) round($serveSecs / $served->count()) : 0,
                'skipped' => (clone $mine)->where('status', 'skipped')->count(),
                'transferred' => (clone $mine)->where('status', 'transferred')->count(),
            ],
            'transfer_departments' => Department::query()->active()
                ->whereKeyNot($department->id)
                ->orderBy('sort_order')->orderBy('id')
                ->get()
                ->map(fn (Department $d) => [
                    'id' => $d->id,
                    'name' => $d->name,
                    'icon' => $d->icon,
                    'location' => $d->location,
                    'waiting' => (int) ($waitingByDept[$d->id] ?? 0),
                ])->values(),
        ];
    }
}
