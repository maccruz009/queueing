<?php

namespace App\Services;

use App\Models\Department;
use App\Models\Ticket;
use Illuminate\Support\Collection;

class QueueStats
{
    /**
     * Every department (or only active ones) with its service points and today's queue counts.
     *
     * @return Collection<int, array<string, mixed>>
     */
    public function departments(bool $activeOnly = false): Collection
    {
        $counts = Ticket::query()->today()
            ->selectRaw("department_id,
                SUM(CASE WHEN status = 'waiting' THEN 1 ELSE 0 END) AS waiting,
                SUM(CASE WHEN status = 'waiting' AND lane = 'priority' THEN 1 ELSE 0 END) AS priority,
                SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS served")
            ->groupBy('department_id')
            ->get()
            ->keyBy('department_id');

        return Department::query()
            ->with(['servicePoints.servingTicket:id,number,service_point_id'])
            ->when($activeOnly, fn ($q) => $q->active())
            ->orderBy('sort_order')->orderBy('id')
            ->get()
            ->map(function (Department $d) use ($counts) {
                $c = $counts->get($d->id);
                $points = $d->servicePoints;

                return [
                    'id' => $d->id,
                    'code' => $d->code,
                    'name' => $d->name,
                    'icon' => $d->icon,
                    'location' => $d->location,
                    'unit_label' => $d->unit_label,
                    'call_to' => $d->call_to,
                    'station_label' => $d->stationLabel(),
                    'call_place' => $d->call_place,
                    'is_active' => $d->is_active,
                    'waiting' => (int) ($c->waiting ?? 0),
                    'priority' => (int) ($c->priority ?? 0),
                    'served' => (int) ($c->served ?? 0),
                    'points_open' => $points->where('is_open', true)->count(),
                    'points_total' => $points->count(),
                    'service_points' => $points->map(fn ($p) => [
                        'id' => $p->id,
                        'number' => $p->number,
                        'user_id' => $p->user_id,
                        'is_open' => $p->is_open,
                        'serving' => $p->servingTicket?->number,
                    ])->values(),
                ];
            });
    }
}
