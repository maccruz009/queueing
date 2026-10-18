<?php

namespace Tests\Unit;

use App\Services\QueueRule;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/** pickNext()/order() — the spec's cases 1–8 (ratio 2, run 0 unless noted). */
class QueueRuleTest extends TestCase
{
    private QueueRule $rule;

    protected function setUp(): void
    {
        parent::setUp();
        $this->rule = new QueueRule;
    }

    /**
     * Build tickets from an arrival list like ['P1', 'P2', 'R1'] (left → right =
     * arrival order, one minute apart) and return the call order as labels.
     */
    private function callOrder(array $arrivals, int $run = 0, int $ratio = 2): array
    {
        $base = Carbon::parse('2026-09-29 08:00:00');
        $regular = $priority = [];

        foreach ($arrivals as $i => $label) {
            $ticket = (object) ['id' => $i + 1, 'label' => $label, 'issued_at' => $base->copy()->addMinutes($i)];
            $label[0] === 'P' ? $priority[] = $ticket : $regular[] = $ticket;
        }

        return $this->rule->order(collect($regular), collect($priority), $run, $ratio)->pluck('label')->all();
    }

    public static function cases(): array
    {
        return [
            '1. priorities that arrived first go first' => [['P1', 'P2', 'R1'], 0, ['P1', 'P2', 'R1']],
            '2. ratio forces the late priority in' => [['R1', 'R2', 'R3', 'P1'], 0, ['R1', 'R2', 'P1', 'R3']],
            '3. mixed arrivals' => [
                ['R1', 'P1', 'R2', 'R3', 'R4', 'P2', 'R5', 'R6'], 0,
                ['R1', 'P1', 'R2', 'R3', 'P2', 'R4', 'R5', 'R6'],
            ],
            '4. run at ratio forces priority' => [['R1', 'P1'], 2, ['P1', 'R1']],
            '5. earlier arrival wins below ratio' => [['P1', 'R1'], 1, ['P1', 'R1']],
            '6. only priorities' => [['P1', 'P2', 'P3'], 0, ['P1', 'P2', 'P3']],
            '7. only regulars' => [['R1', 'R2'], 0, ['R1', 'R2']],
        ];
    }

    #[DataProvider('cases')]
    public function test_call_order(array $arrivals, int $run, array $expected): void
    {
        $this->assertSame($expected, $this->callOrder($arrivals, $run));
    }

    public function test_8_ratio_change_uses_the_new_ratio_with_the_current_run(): void
    {
        // run = 2, R1 arrived before P1. Ratio 2 → the ratio forces P1 first.
        $this->assertSame(['P1', 'R1'], $this->callOrder(['R1', 'P1'], run: 2, ratio: 2));
        // Admin raises the ratio to 3 mid-day: same run (2) is now below it, so arrival wins.
        $this->assertSame(['R1', 'P1'], $this->callOrder(['R1', 'P1'], run: 2, ratio: 3));
    }

    public function test_pick_next_edges(): void
    {
        $t = fn (int $id, string $at) => (object) ['id' => $id, 'issued_at' => Carbon::parse($at)];

        $this->assertNull($this->rule->pickNext([], [], 0, 2));
        $this->assertSame('regular', $this->rule->pickNext([$t(1, '08:00')], [], 5, 2));
        $this->assertSame('priority', $this->rule->pickNext([], [$t(1, '08:00')], 0, 2));
        // Same second: the earlier ticket id arrived first.
        $this->assertSame('priority', $this->rule->pickNext([$t(2, '08:00')], [$t(1, '08:00')], 0, 2));
        $this->assertSame('regular', $this->rule->pickNext([$t(1, '08:00')], [$t(2, '08:00')], 0, 2));
    }

    public function test_never_reorders_within_a_lane_even_if_given_out_of_order(): void
    {
        $base = Carbon::parse('2026-09-29 08:00:00');
        $r = collect([
            (object) ['id' => 3, 'label' => 'R-003', 'issued_at' => $base->copy()->addMinutes(3)],
            (object) ['id' => 1, 'label' => 'R-001', 'issued_at' => $base->copy()->addMinutes(1)],
            (object) ['id' => 2, 'label' => 'R-010', 'issued_at' => $base->copy()->addMinutes(2)], // number ≠ arrival
        ]);

        $this->assertSame(['R-001', 'R-010', 'R-003'], $this->rule->order($r, collect(), 0, 2)->pluck('label')->all());
    }
}
