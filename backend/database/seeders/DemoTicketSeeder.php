<?php

namespace Database\Seeders;

use App\Models\Department;
use App\Models\Ticket;
use App\Models\TicketSequence;
use App\Services\TicketIssuer;
use Illuminate\Database\Seeder;
use Illuminate\Support\Carbon;

/**
 * Fills today's queue with realistic tickets (7:00 AM up to now) so the admin
 * dashboard has something to show before the kiosk goes live. Re-running it
 * replaces today's tickets. Run with: php artisan queue:demo
 */
class DemoTicketSeeder extends Seeder
{
    /** Relative ticket volume per hour, 7 AM .. 4 PM. */
    private const HOUR_WEIGHTS = [7 => 12, 8 => 28, 9 => 41, 10 => 36, 11 => 30, 12 => 22, 13 => 26, 14 => 33, 15 => 19, 16 => 8];

    /** [tickets over a full day, tickets still waiting] */
    private const VOLUME = [
        'INF' => [42, 4],
        'OPD' => [82, 18],
        'CSH' => [80, 9],
        'XRY' => [28, 6],
        'LAB' => [59, 12],
    ];

    public function run(TicketIssuer $issuer): void
    {
        $now = now();
        $today = $now->copy()->startOfDay();

        Ticket::query()->whereDate('issued_date', $today)->delete();
        TicketSequence::query()->whereDate('sequence_date', $today)->delete();

        $totalWeight = array_sum(self::HOUR_WEIGHTS);

        foreach (Department::query()->with('servicePoints')->get() as $department) {
            [$dayVolume, $waitingTarget] = self::VOLUME[$department->code] ?? [30, 5];

            $issuedTimes = [];
            foreach (self::HOUR_WEIGHTS as $hour => $weight) {
                $start = $today->copy()->setTime($hour, 0);
                if ($start->gte($now)) {
                    break;
                }
                $minutes = min(60, (int) $start->diffInMinutes($now));
                $count = (int) round($dayVolume * $weight / $totalWeight * $minutes / 60);
                for ($i = 0; $i < $count; $i++) {
                    $issuedTimes[] = $start->copy()->addSeconds(random_int(0, $minutes * 60 - 1));
                }
            }
            sort($issuedTimes);

            $tickets = [];
            foreach ($issuedTimes as $at) {
                $type = random_int(1, 100) <= 75 ? 'regular' : (random_int(1, 100) <= 60 ? 'senior' : 'pwd');
                $tickets[] = $issuer->issue($department, $type, $at);
            }

            $this->simulateService($department, $tickets, min($waitingTarget, count($tickets)), $now);
        }
    }

    /** @param  list<Ticket>  $tickets  oldest first */
    private function simulateService(Department $department, array $tickets, int $waiting, Carbon $now): void
    {
        $processed = array_slice($tickets, 0, count($tickets) - $waiting);
        $staffed = $department->servicePoints->filter(fn ($p) => $p->is_open && $p->user_id)->values();
        $allPoints = $department->servicePoints->values();

        // The newest processed tickets are the ones being served right now.
        $serving = array_splice($processed, max(0, count($processed) - $staffed->count()));
        foreach ($serving as $i => $ticket) {
            $calledAt = $now->copy()->subSeconds(random_int(30, 360))->max($ticket->issued_at);
            $ticket->update([
                'status' => 'serving',
                'called_at' => $calledAt,
                'service_point_id' => $staffed[$i]->id,
            ]);
        }

        foreach ($processed as $ticket) {
            $calledAt = $ticket->issued_at->copy()->addMinutes(random_int(4, 20))->min($now->copy()->subMinutes(8))->max($ticket->issued_at);
            $point = $allPoints->isNotEmpty() ? $allPoints->random() : null;

            if (random_int(1, 100) <= 3) {
                $ticket->update(['status' => 'skipped', 'called_at' => $calledAt, 'service_point_id' => $point?->id]);

                continue;
            }

            $ticket->update([
                'status' => 'done',
                'called_at' => $calledAt,
                'completed_at' => $calledAt->copy()->addMinutes(random_int(3, 9))->min($now->copy()->subMinute())->max($calledAt),
                'service_point_id' => $point?->id,
            ]);
        }
    }
}
