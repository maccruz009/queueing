<?php

namespace App\Http\Controllers;

use App\Models\Display;
use App\Models\Ticket;
use App\Services\QueueStats;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

class DashboardController extends Controller
{
    /** "Tickets issued per hour" always shows 7 AM .. 4 PM, stretched to any earlier/later ticket. */
    private const FIRST_HOUR = 7;

    private const LAST_HOUR = 16;

    /** A ticket serving longer than this is listed under "Needs attention" (likely a forgotten Done). */
    private const LONG_SERVING_MIN = 30;

    public function index(QueueStats $stats): JsonResponse
    {
        $departments = $stats->departments(activeOnly: true);

        $issuedByHour = Ticket::query()->today()
            ->whereNull('transferred_from_department_id')
            ->get(['issued_at'])
            ->countBy(fn (Ticket $t) => (int) $t->issued_at->format('G'));

        $hours = [];
        $first = min(self::FIRST_HOUR, $issuedByHour->keys()->min() ?? self::FIRST_HOUR);
        $last = max(self::LAST_HOUR, $issuedByHour->keys()->max() ?? self::LAST_HOUR);
        for ($h = $first; $h <= $last; $h++) {
            $hours[] = [
                'hour' => $h,
                'label' => ($h % 12 ?: 12).($h < 12 ? 'AM' : 'PM'),
                'count' => $issuedByHour->get($h, 0),
            ];
        }

        $firstIssued = Ticket::query()->today()->min('issued_at');

        return response()->json([
            'kpis' => [
                'issued' => Ticket::query()->today()->whereNull('transferred_from_department_id')->count(),
                'first_issued_at' => $firstIssued,
                'waiting' => $departments->sum('waiting'),
                'priority_waiting' => $departments->sum('priority'),
                'served' => $departments->sum('served'),
                'points_open' => $departments->sum('points_open'),
                'points_total' => $departments->sum('points_total'),
            ],
            'hours' => $hours,
            'attention' => $this->attention($departments),
            'departments' => $departments->values(),
        ]);
    }

    /**
     * What an admin should act on now, worst first:
     *  - a TV/kiosk that went offline today, or didn't wake up (devices simply off since
     *    yesterday, e.g. overnight, or switched off by Auto shutdown, aren't listed);
     *  - a ticket serving for over LONG_SERVING_MIN minutes;
     *  - patients waiting at a department with no open window/counter.
     */
    private function attention($departments): array
    {
        $items = [];

        foreach (Display::query()->orderBy('kind')->orderBy('name')->get() as $d) {
            $status = $d->status();
            $kind = $d->isKiosk() ? 'Kiosk' : 'TV';
            $icon = 'tv_off'; // same "screen off" icon for TVs and kiosks
            if ($status === 'failed') {
                $items[] = ['type' => 'device', 'tone' => 'bad', 'icon' => $icon, 'text' => "{$d->name} didn't wake up",
                    'sub' => "{$kind} · Wake sent ".$d->wake_sent_at->format('g:i A')];
            } elseif ($status === 'offline' && $d->last_seen_at?->isToday() && ! $d->shutDownBySchedule()) {
                $items[] = ['type' => 'device', 'tone' => 'bad', 'icon' => $icon, 'text' => "{$d->name} went offline",
                    'sub' => "{$kind} · last seen ".$d->last_seen_at->format('g:i A')];
            }
        }

        $long = Ticket::query()->today()
            ->where('status', 'serving')
            ->where('called_at', '<=', now()->subMinutes(self::LONG_SERVING_MIN))
            ->with('servicePoint.department', 'servicePoint.user:id,name')
            ->orderBy('called_at')
            ->get();
        foreach ($long as $t) {
            $point = $t->servicePoint;
            $minutes = (int) $t->called_at->diffInMinutes(now());
            $for = $minutes < 60 ? "{$minutes} min" : intdiv($minutes, 60).' h '.($minutes % 60).' min';
            $items[] = ['type' => 'long_serving', 'tone' => 'warn', 'icon' => 'timer',
                'text' => "{$t->number} has been serving for {$for}",
                'sub' => $point ? implode(' · ', array_filter([$point->department->name, "{$point->department->stationLabel()} {$point->number}", $point->user?->name])) : ''];
        }

        foreach ($departments as $d) {
            if ($d['waiting'] > 0 && $d['points_open'] === 0) {
                $unit = strtolower($d['station_label']);
                $items[] = ['type' => 'no_open_window', 'tone' => 'warn', 'icon' => 'door_front',
                    'text' => "{$d['waiting']} waiting at {$d['name']}", 'sub' => "No {$unit} is open"];
            }
        }

        return $items;
    }
}
