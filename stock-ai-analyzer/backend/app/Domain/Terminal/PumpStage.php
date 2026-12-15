<?php

declare(strict_types=1);

namespace App\Domain\Terminal;

/**
 * Where a share stands in a pump-like cycle (P9-03), from its daily bars and the net buying of the
 * brokers who led it. Pure, so every rule is pinned by a test; the thresholds mirror
 * `ai-engine/scripts/manipulation_research.py` (keep both in step).
 *
 *  - accumulation  a few brokers quietly collecting (acc5 in the top fifth) while the price is
 *                  still near its 20-session low on ordinary volume
 *  - markup        a fast run on heavy volume: 10-session return >= 25% or >= 3 near-limit-up
 *                  days, with volume >= 3x the 60-session median
 *  - distribution  after a markup, still near the high, while the brokers who led it sell on
 *                  >= 3 of the last 5 sessions
 *  - collapse      after a markup, a close >= 20% under the run's high
 *
 * What P9-04 measured (2026-12-01, every markup on NEPSE since 2012): a collapse followed within
 * 20 sessions 25% of the time against 13% on any day; buying the run lost money month by month
 * (t -3.0). P9-05: buying the accumulation stage lost after costs (t -2.5). So no stage is a buy.
 */
final class PumpStage
{
    public const string ACCUMULATION = 'accumulation';

    public const string MARKUP = 'markup';

    public const string DISTRIBUTION = 'distribution';

    public const string COLLAPSE = 'collapse';

    public const float LIMIT_UP = 0.095;

    public const float CORPORATE_ACTION = 0.12;

    public const int WINDOW = 10;

    public const float RUN = 0.25;

    public const int LIMIT_DAYS = 3;

    public const float HEAVY = 3.0;

    public const int VOLUME_BASE = 60;

    /** Sessions after a markup during which its distribution or collapse is still tracked. */
    public const int AFTER = 20;

    public const float COLLAPSE_DROP = 0.20;

    public const float NEAR_HIGH = 0.10;

    public const float NEAR_LOW = 0.10;

    /** Leaders net sellers on at least this many of the last SELL_OF sessions. */
    public const int SELL_DAYS = 3;

    public const int SELL_OF = 5;

    /** Bars the classifier needs: the volume base, a markup window and the tracking period. */
    public const int BARS = self::VOLUME_BASE + self::WINDOW + self::AFTER + 1;

    /**
     * Index of the most recent markup close within the last AFTER bars, or null.
     *
     * @param  list<array{high: float, low: float, close: float, volume: float}>  $bars  oldest first
     */
    public static function lastMarkup(array $bars): ?int
    {
        $last = count($bars) - 1;
        for ($i = $last; $i >= max(0, $last - self::AFTER); $i--) {
            if (self::markupAt($bars, $i)) {
                return $i;
            }
        }

        return null;
    }

    /**
     * @param  list<array{high: float, low: float, close: float, volume: float}>  $bars
     */
    public static function markupAt(array $bars, int $i): bool
    {
        if ($i < self::VOLUME_BASE + self::WINDOW || ! self::clean($bars, $i - self::WINDOW, $i)) {
            return false;
        }
        $run = $bars[$i]['close'] / $bars[$i - self::WINDOW]['close'] - 1;
        $limitDays = 0;
        $volume = 0.0;
        for ($k = $i - self::WINDOW + 1; $k <= $i; $k++) {
            if ($bars[$k]['close'] / $bars[$k - 1]['close'] - 1 >= self::LIMIT_UP) {
                $limitDays++;
            }
            $volume += $bars[$k]['volume'];
        }
        $base = self::medianVolume($bars, $i - self::WINDOW + 1);
        if ($base === null || $base <= 0) {
            return false;
        }

        return $volume / self::WINDOW >= self::HEAVY * $base && ($run >= self::RUN || $limitDays >= self::LIMIT_DAYS);
    }

    /**
     * The stage on the last bar, with the numbers behind it.
     *
     * @param  list<array{high: float, low: float, close: float, volume: float}>  $bars  oldest first
     * @param  list<float>  $leadersNet  net quantity of the markup's leading buyers on each of the
     *                                   last sessions, oldest first (empty when unknown)
     * @param  bool  $accumulating  acc5 in the top fifth of its peers on the last session
     * @return array{stage: string|null, evidence: array<string, float|int|string|null>}
     */
    public static function classify(array $bars, array $leadersNet, bool $accumulating): array
    {
        $last = count($bars) - 1;
        if ($last < 1) {
            return ['stage' => null, 'evidence' => []];
        }
        $close = $bars[$last]['close'];
        $markup = self::lastMarkup($bars);

        if ($markup !== null) {
            $peak = 0.0;
            for ($k = max(0, $markup - self::WINDOW); $k <= $last; $k++) {
                $peak = max($peak, $bars[$k]['high']);
            }
            $start = $bars[max(0, $markup - self::WINDOW)]['close'];
            $recent = array_slice($leadersNet, -self::SELL_OF);
            $sellDays = count(array_filter($recent, static fn (float $v): bool => $v < 0));
            $evidence = [
                'markup_session_offset' => $last - $markup,
                'run_pct' => round(($bars[$markup]['close'] / $start - 1) * 100, 1),
                'from_high_pct' => round(($close / $peak - 1) * 100, 1),
                'leaders_selling_days' => $leadersNet === [] ? null : $sellDays,
                'leaders_of' => count($recent),
            ];
            if ($close <= (1 - self::COLLAPSE_DROP) * $peak) {
                return ['stage' => self::COLLAPSE, 'evidence' => $evidence];
            }
            if ($sellDays >= self::SELL_DAYS && $close >= (1 - self::NEAR_HIGH) * $peak) {
                return ['stage' => self::DISTRIBUTION, 'evidence' => $evidence];
            }

            return ['stage' => self::MARKUP, 'evidence' => $evidence];
        }

        if ($accumulating && $last >= self::VOLUME_BASE && self::clean($bars, $last - 19, $last)) {
            $low = INF;
            $recentVolume = 0.0;
            for ($k = $last - 19; $k <= $last; $k++) {
                $low = min($low, $bars[$k]['low']);
            }
            for ($k = $last - 4; $k <= $last; $k++) {
                $recentVolume += $bars[$k]['volume'];
            }
            $base = self::medianVolume($bars, $last - 4);
            if ($base !== null && $base > 0 && $close <= (1 + self::NEAR_LOW) * $low && $recentVolume / 5 < self::HEAVY * $base) {
                return ['stage' => self::ACCUMULATION, 'evidence' => [
                    'above_low_pct' => round(($close / $low - 1) * 100, 1),
                    'volume_ratio' => round($recentVolume / 5 / $base, 2),
                ]];
            }
        }

        return ['stage' => null, 'evidence' => []];
    }

    /**
     * No jump past the daily band between bars a and b: stored prices are unadjusted, so a bonus
     * or rights issue shows as one, and is not trading.
     *
     * @param  list<array{high: float, low: float, close: float, volume: float}>  $bars
     */
    public static function clean(array $bars, int $a, int $b): bool
    {
        for ($k = max(1, $a); $k <= $b; $k++) {
            if (abs($bars[$k]['close'] / $bars[$k - 1]['close'] - 1) >= self::CORPORATE_ACTION) {
                return false;
            }
        }

        return true;
    }

    /**
     * Median volume of the VOLUME_BASE bars before index `$end` (exclusive); null with under half.
     *
     * @param  list<array{high: float, low: float, close: float, volume: float}>  $bars
     */
    public static function medianVolume(array $bars, int $end): ?float
    {
        $window = array_map(static fn (array $b): float => $b['volume'], array_slice($bars, max(0, $end - self::VOLUME_BASE), min($end, self::VOLUME_BASE)));
        if (count($window) < intdiv(self::VOLUME_BASE, 2)) {
            return null;
        }
        sort($window);
        $n = count($window);

        return $n % 2 === 1 ? $window[intdiv($n, 2)] : ($window[$n / 2 - 1] + $window[$n / 2]) / 2;
    }
}
