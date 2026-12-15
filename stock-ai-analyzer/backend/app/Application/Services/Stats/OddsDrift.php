<?php

declare(strict_types=1);

namespace App\Application\Services\Stats;

use App\Domain\Identity\Models\User;
use App\Domain\Prediction\Enums\PredictionSource;
use App\Domain\Prediction\Models\Prediction;

/**
 * The scanner's live BUYs against the backtest odds each one was shown (accuracy plan, step 5).
 *
 * Each scan BUY's plan carries `measured_odds`: the record of setups like it in the policy
 * backtest. Once the pick resolves, its result is set against that promise, bucket by bucket. A live
 * record that falls clearly below its backtest range means the model has drifted from the market
 * it was measured on, and the odds it quotes are now too generous.
 *
 * "Clearly" is the 80% ranges of the two records not overlapping. Live samples are small, so a
 * bucket needs `MIN_LIVE` resolved picks before it is judged at all; below that it says so instead
 * of reading noise as drift.
 *
 * @phpstan-type Range array{trades: int, win_rate: float|null, win_low: float|null, win_high: float|null, avg_r: float|null}
 * @phpstan-type Bucket array{key: string, label: string, backtest: Range, live: Range, status: string}
 */
final readonly class OddsDrift
{
    public const int MIN_LIVE = 10;

    private const float Z80 = 1.2816;

    /**
     * @return array{resolved: int, open: int, expected_win_rate: float|null, live: Range, status: string, buckets: list<Bucket>}
     */
    public function build(User $user): array
    {
        $predictions = Prediction::query()
            ->whereBelongsTo($user)
            ->where('source', PredictionSource::Scan->value)
            ->whereNotNull('market_scan_id')
            ->with(['outcome', 'marketScan'])
            ->get();

        /** @var array<string, array{label: string, odds: array<string, mixed>, results: list<float>}> $groups */
        $groups = [];
        $expected = [];
        $all = [];
        $open = 0;

        foreach ($predictions as $prediction) {
            $odds = $this->oddsFor($prediction);
            if ($odds === null) {
                continue;
            }

            $outcome = $prediction->outcome;
            if ($outcome === null || $outcome->triggered_at === null || $outcome->r_multiple === null) {
                $open += $outcome === null ? 1 : 0;

                continue;
            }

            $key = (string) $odds['key'];
            $groups[$key] ??= ['label' => (string) ($odds['label'] ?? $key), 'odds' => $odds, 'results' => []];
            $groups[$key]['results'][] = (float) $outcome->r_multiple;
            $expected[] = (float) $odds['win_rate'];
            $all[] = (float) $outcome->r_multiple;
        }

        $buckets = [];
        foreach ($groups as $key => $group) {
            $backtest = [
                'trades' => (int) $group['odds']['trades'],
                'win_rate' => (float) $group['odds']['win_rate'],
                'win_low' => (float) $group['odds']['win_low'],
                'win_high' => (float) $group['odds']['win_high'],
                'avg_r' => (float) $group['odds']['avg_r'],
            ];
            $live = $this->record($group['results']);
            $buckets[] = [
                'key' => $key,
                'label' => $group['label'],
                'backtest' => $backtest,
                'live' => $live,
                'status' => $this->status($live, $backtest['win_low'], $backtest['win_high']),
            ];
        }
        usort($buckets, static fn (array $a, array $b): int => $b['live']['trades'] <=> $a['live']['trades']);

        $overall = $this->record($all);
        $expectedRate = $expected === [] ? null : round(array_sum($expected) / count($expected), 4);

        return [
            'resolved' => count($all),
            'open' => $open,
            'expected_win_rate' => $expectedRate,
            'live' => $overall,
            // Overall, the expectation is a single average, so judge it against the live range alone.
            'status' => $expectedRate === null
                ? 'too_few'
                : $this->status($overall, $expectedRate, $expectedRate),
            'buckets' => $buckets,
        ];
    }

    /**
     * The odds on the plan this pick was filed from: the plan with the pick's entry and stop.
     *
     * @return array<string, mixed>|null
     */
    private function oddsFor(Prediction $prediction): ?array
    {
        $plans = $prediction->marketScan->plans ?? [];

        foreach ($plans as $plan) {
            $odds = $plan['measured_odds'] ?? null;
            if (
                is_array($odds)
                && isset($odds['key'], $odds['win_rate'], $odds['win_low'], $odds['win_high'], $odds['avg_r'], $odds['trades'])
                && abs((float) ($plan['entry_price'] ?? 0) - (float) $prediction->entry_price) < 0.005
                && abs((float) ($plan['stop_price'] ?? 0) - (float) $prediction->stop_price) < 0.005
            ) {
                return $odds;
            }
        }

        return null;
    }

    /**
     * @param  list<float>  $results
     * @return Range
     */
    private function record(array $results): array
    {
        $n = count($results);
        if ($n === 0) {
            return ['trades' => 0, 'win_rate' => null, 'win_low' => null, 'win_high' => null, 'avg_r' => null];
        }

        $wins = count(array_filter($results, static fn (float $r): bool => $r > 0));
        [$low, $high] = $this->wilson($wins, $n);

        return [
            'trades' => $n,
            'win_rate' => round($wins / $n, 4),
            'win_low' => round($low, 4),
            'win_high' => round($high, 4),
            'avg_r' => round(array_sum($results) / $n, 4),
        ];
    }

    /**
     * @param  Range  $live
     */
    private function status(array $live, float $low, float $high): string
    {
        if ($live['trades'] < self::MIN_LIVE || $live['win_low'] === null || $live['win_high'] === null) {
            return 'too_few';
        }
        if ($live['win_high'] < $low) {
            return 'worse';
        }
        if ($live['win_low'] > $high) {
            return 'better';
        }

        return 'in_line';
    }

    /**
     * @return array{float, float}
     */
    private function wilson(int $wins, int $n): array
    {
        $z = self::Z80;
        $p = $wins / $n;
        $centre = ($p + $z * $z / (2 * $n)) / (1 + $z * $z / $n);
        $half = $z * sqrt($p * (1 - $p) / $n + $z * $z / (4 * $n * $n)) / (1 + $z * $z / $n);

        return [max(0.0, $centre - $half), min(1.0, $centre + $half)];
    }
}
