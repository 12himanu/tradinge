<?php

declare(strict_types=1);

namespace App\Application\Services\Paper;

/**
 * The statistics a desk would ask of a track record, from a paper account's daily curve and
 * closed trades. Daily data, so annualised figures use 240 NEPSE sessions a year; Sharpe and
 * Sortino take a zero risk-free rate (stated in the method note).
 *
 * Readiness says how far to trust the numbers: under 60 sessions or 20 closed trades a result is
 * mostly luck, so the desk says "too early" rather than letting a lucky fortnight look like skill.
 */
final class PaperAnalytics
{
    public const int SESSIONS_A_YEAR = 240;

    public const int EARLY_SESSIONS = 60;

    public const int MEANINGFUL_SESSIONS = 120;

    public const int MIN_CLOSED_TRADES = 20;

    /** Annualised ratios (Sharpe, Sortino, alpha, information ratio) need this many sessions: on fewer, one good day annualises into a silly number. */
    public const int MIN_RATIO_SESSIONS = 20;

    /**
     * @param  array<string, mixed>  $account  a PaperBroker::run() result
     * @return array<string, mixed>
     */
    public function analyse(array $account): array
    {
        /** @var list<array{date: string, equity: float, cash: float, invested: float, market: float, index: float|null}> $curve */
        $curve = $account['curve'];
        /** @var list<array<string, mixed>> $closed */
        $closed = $account['closed'];
        $capital = (float) $account['capital'];

        $returns = [];
        $market = [];
        $daily = [];
        for ($i = 1; $i < count($curve); $i++) {
            $prev = $curve[$i - 1];
            $now = $curve[$i];
            $r = $prev['equity'] > 0 ? $now['equity'] / $prev['equity'] - 1 : 0.0;
            $m = $prev['market'] > 0 ? $now['market'] / $prev['market'] - 1 : 0.0;
            $returns[] = $r;
            $market[] = $m;
            $daily[] = ['date' => $now['date'], 'return_pct' => round($r * 100, 3), 'market_pct' => round($m * 100, 3), 'excess_pct' => round(($r - $m) * 100, 3)];
        }
        $n = count($returns);
        $excess = array_map(fn (float $r, float $m): float => $r - $m, $returns, $market);

        $mean = $this->mean($returns);
        $sd = $this->sd($returns);
        $downside = $this->downsideDeviation($returns);
        $beta = $this->beta($returns, $market);
        $exMean = $this->mean($excess);
        $exSd = $this->sd($excess);
        $ratios = $n >= self::MIN_RATIO_SESSIONS;

        $drawdowns = $this->drawdowns(array_column($curve, 'equity'), array_column($curve, 'date'));
        $wins = array_values(array_filter($closed, fn (array $t): bool => (float) $t['pnl'] > 0));
        $losses = array_values(array_filter($closed, fn (array $t): bool => (float) $t['pnl'] <= 0));
        $grossWin = array_sum(array_column($wins, 'pnl'));
        $grossLoss = abs(array_sum(array_column($losses, 'pnl')));
        $avgEquity = $this->mean(array_column($curve, 'equity'));
        $exposure = $this->mean(array_map(fn (array $c): float => $c['equity'] > 0 ? $c['invested'] / $c['equity'] : 0.0, $curve));
        $summary = $account['summary'];
        $last = $curve[count($curve) - 1];
        $years = $n / self::SESSIONS_A_YEAR;

        return [
            'sessions' => $n,
            'readiness' => $this->readiness($n, count($closed)),
            'return' => [
                'total_pct' => round(($last['equity'] / $capital - 1) * 100, 2),
                'annualised_pct' => $n >= self::EARLY_SESSIONS && $last['equity'] > 0 ? round((($last['equity'] / $capital) ** (1 / $years) - 1) * 100, 2) : null,
                'market_pct' => round(($last['market'] / $capital - 1) * 100, 2),
                'excess_pct' => round(($last['equity'] - $last['market']) / $capital * 100, 2),
                'best_day_pct' => $returns === [] ? null : round(max($returns) * 100, 2),
                'worst_day_pct' => $returns === [] ? null : round(min($returns) * 100, 2),
                'up_days_pct' => $n === 0 ? null : round(count(array_filter($returns, fn (float $r): bool => $r > 0)) / $n * 100, 1),
                'beat_market_days_pct' => $n === 0 ? null : round(count(array_filter($excess, fn (float $x): bool => $x > 0)) / $n * 100, 1),
            ],
            'risk' => [
                'volatility_pct' => $sd === null ? null : round($sd * sqrt(self::SESSIONS_A_YEAR) * 100, 2),
                'market_volatility_pct' => ($msd = $this->sd($market)) === null ? null : round($msd * sqrt(self::SESSIONS_A_YEAR) * 100, 2),
                'sharpe' => ! $ratios || $sd === null || $sd == 0.0 ? null : round($mean / $sd * sqrt(self::SESSIONS_A_YEAR), 2),
                'sortino' => ! $ratios || $downside === null || $downside == 0.0 ? null : round($mean / $downside * sqrt(self::SESSIONS_A_YEAR), 2),
                'max_drawdown_pct' => $drawdowns['max_pct'],
                'max_drawdown_sessions' => $drawdowns['longest'],
                'current_drawdown_pct' => $drawdowns['current_pct'],
                'calmar' => $n >= self::EARLY_SESSIONS && $drawdowns['max_pct'] < 0
                    ? round(((($last['equity'] / $capital) ** (1 / $years)) - 1) * 100 / abs($drawdowns['max_pct']), 2)
                    : null,
            ],
            'vs_market' => [
                'beta' => $beta === null ? null : round($beta, 2),
                'alpha_annual_pct' => ! $ratios || $beta === null ? null : round(($mean - $beta * $this->mean($market)) * self::SESSIONS_A_YEAR * 100, 2),
                'correlation' => ($c = $this->correlation($returns, $market)) === null ? null : round($c, 2),
                'tracking_error_pct' => $exSd === null ? null : round($exSd * sqrt(self::SESSIONS_A_YEAR) * 100, 2),
                'information_ratio' => ! $ratios || $exSd === null || $exSd == 0.0 ? null : round($exMean / $exSd * sqrt(self::SESSIONS_A_YEAR), 2),
                // How many standard errors the average daily excess return is from zero: about 2
                // or more before a lead over the market is more than noise.
                't_stat' => ! $ratios || $exSd === null || $exSd == 0.0 ? null : round($exMean / ($exSd / sqrt($n)), 2),
            ],
            'trades' => [
                'closed' => count($closed),
                'hit_rate_pct' => $closed === [] ? null : round(count($wins) / count($closed) * 100, 1),
                'average_win_pct' => $wins === [] ? null : round($this->mean(array_map('floatval', array_column($wins, 'pnl_pct'))), 2),
                'average_loss_pct' => $losses === [] ? null : round($this->mean(array_map('floatval', array_column($losses, 'pnl_pct'))), 2),
                'profit_factor' => $grossLoss > 0 ? round($grossWin / $grossLoss, 2) : null,
                'expectancy' => $closed === [] ? null : round(array_sum(array_column($closed, 'pnl')) / count($closed), 2),
                'average_days_held' => $closed === [] ? null : round($this->mean(array_map('floatval', array_column($closed, 'days_held'))), 1),
                'best' => $closed === [] ? null : $this->extreme($closed, true),
                'worst' => $closed === [] ? null : $this->extreme($closed, false),
            ],
            'activity' => [
                'exposure_pct' => round($exposure * 100, 1),
                'turnover_pct' => $avgEquity > 0 ? round((float) $summary['traded_value'] / 2 / $avgEquity * 100, 1) : 0.0,
                'fee_drag_pct' => round((float) $summary['fees_paid'] / $capital * 100, 2),
                'tax_drag_pct' => round((float) $summary['tax_paid'] / $capital * 100, 2),
                'orders' => (int) $summary['trades'],
                'skipped' => (int) $summary['skipped'],
            ],
            'daily' => $daily,
            'drawdown' => $drawdowns['series'],
            'histogram' => $this->histogram($returns),
            'monthly' => $this->monthly($curve),
            'contribution' => $this->contribution($account, $capital),
            'sectors' => $this->sectors($account),
        ];
    }

    /**
     * @return array{level: string, label: string, note: string}
     */
    public function readiness(int $sessions, int $closed): array
    {
        if ($sessions < self::EARLY_SESSIONS || $closed < self::MIN_CLOSED_TRADES) {
            return [
                'level' => 'too_early',
                'label' => 'Too early to judge',
                'note' => sprintf(
                    '%d of %d sessions and %d of %d closed trades so far. A result this young is mostly luck.',
                    $sessions, self::EARLY_SESSIONS, $closed, self::MIN_CLOSED_TRADES,
                ),
            ];
        }
        if ($sessions < self::MEANINGFUL_SESSIONS) {
            return ['level' => 'early', 'label' => 'Early read', 'note' => "{$sessions} sessions: a first read, still wide error bars."];
        }

        return ['level' => 'meaningful', 'label' => 'Meaningful', 'note' => "{$sessions} sessions and {$closed} closed trades: enough to start trusting."];
    }

    /**
     * @param  list<float>  $values
     */
    public function mean(array $values): float
    {
        return $values === [] ? 0.0 : array_sum($values) / count($values);
    }

    /**
     * Sample standard deviation, null under two values.
     *
     * @param  list<float>  $values
     */
    public function sd(array $values): ?float
    {
        $n = count($values);
        if ($n < 2) {
            return null;
        }
        $mean = $this->mean($values);

        return sqrt(array_sum(array_map(fn (float $v): float => ($v - $mean) ** 2, $values)) / ($n - 1));
    }

    /**
     * @param  list<float>  $a
     * @param  list<float>  $b
     */
    public function correlation(array $a, array $b): ?float
    {
        $sa = $this->sd($a);
        $sb = $this->sd($b);
        if ($sa === null || $sb === null || $sa == 0.0 || $sb == 0.0 || count($a) !== count($b)) {
            return null;
        }

        return $this->covariance($a, $b) / ($sa * $sb);
    }

    /**
     * @param  list<float>  $returns
     * @param  list<float>  $market
     */
    public function beta(array $returns, array $market): ?float
    {
        $sm = $this->sd($market);
        if ($sm === null || $sm == 0.0) {
            return null;
        }

        return $this->covariance($returns, $market) / ($sm ** 2);
    }

    /**
     * @param  list<float>  $values
     * @param  list<string>  $dates
     * @return array{max_pct: float, current_pct: float, longest: int, series: list<array{date: string, drawdown_pct: float}>}
     */
    public function drawdowns(array $values, array $dates = []): array
    {
        $peak = 0.0;
        $worst = 0.0;
        $current = 0.0;
        $run = 0;
        $longest = 0;
        $series = [];
        foreach ($values as $i => $value) {
            if ($value >= $peak) {
                $peak = $value;
                $run = 0;
            } else {
                $run++;
                $longest = max($longest, $run);
            }
            $current = $peak > 0 ? $value / $peak - 1 : 0.0;
            $worst = min($worst, $current);
            $series[] = ['date' => $dates[$i] ?? (string) $i, 'drawdown_pct' => round($current * 100, 2)];
        }

        return ['max_pct' => round($worst * 100, 2), 'current_pct' => round($current * 100, 2), 'longest' => $longest, 'series' => $series];
    }

    /**
     * @param  list<float>  $a
     * @param  list<float>  $b
     */
    private function covariance(array $a, array $b): float
    {
        $n = count($a);
        if ($n < 2) {
            return 0.0;
        }
        $ma = $this->mean($a);
        $mb = $this->mean($b);
        $sum = 0.0;
        for ($i = 0; $i < $n; $i++) {
            $sum += ($a[$i] - $ma) * ($b[$i] - $mb);
        }

        return $sum / ($n - 1);
    }

    /**
     * @param  list<float>  $returns
     */
    private function downsideDeviation(array $returns): ?float
    {
        if (count($returns) < 2) {
            return null;
        }
        $squares = array_map(fn (float $r): float => min($r, 0.0) ** 2, $returns);

        return sqrt(array_sum($squares) / (count($returns) - 1));
    }

    /**
     * @param  list<array<string, mixed>>  $closed
     * @return array{symbol: string, pnl: float, pnl_pct: float|null}
     */
    private function extreme(array $closed, bool $best): array
    {
        usort($closed, fn (array $a, array $b): int => $best ? $b['pnl'] <=> $a['pnl'] : $a['pnl'] <=> $b['pnl']);

        return ['symbol' => (string) $closed[0]['symbol'], 'pnl' => (float) $closed[0]['pnl'], 'pnl_pct' => $closed[0]['pnl_pct'] === null ? null : (float) $closed[0]['pnl_pct']];
    }

    /**
     * Daily returns in half-point buckets from −5% to +5% (the ends catch everything beyond).
     *
     * @param  list<float>  $returns
     * @return list<array{from: float, to: float, days: int}>
     */
    private function histogram(array $returns): array
    {
        $days = array_fill(0, 20, 0);
        foreach ($returns as $r) {
            $i = (int) floor(($r * 100 + 5) / 0.5);
            $days[max(0, min(19, $i))]++;
        }

        return array_map(fn (int $i, int $n): array => ['from' => -5 + $i * 0.5, 'to' => -4.5 + $i * 0.5, 'days' => $n], array_keys($days), $days);
    }

    /**
     * @param  list<array{date: string, equity: float, cash: float, invested: float, market: float, index: float|null}>  $curve
     * @return list<array{month: string, return_pct: float, market_pct: float}>
     */
    private function monthly(array $curve): array
    {
        $ends = [];
        foreach ($curve as $point) {
            $ends[substr($point['date'], 0, 7)] = $point;
        }
        $rows = [];
        $prev = $curve[0] ?? null;
        foreach ($ends as $month => $point) {
            if ($prev === null || $prev['equity'] <= 0 || $prev['market'] <= 0) {
                continue;
            }
            $rows[] = [
                'month' => $month,
                'return_pct' => round(($point['equity'] / $prev['equity'] - 1) * 100, 2),
                'market_pct' => round(($point['market'] / $prev['market'] - 1) * 100, 2),
            ];
            $prev = $point;
        }

        return $rows;
    }

    /**
     * What each share added to or took from the account, realised and open, in NPR and in
     * points of the starting capital.
     *
     * @param  array<string, mixed>  $account
     * @return list<array{symbol: string, sector: string|null, pnl: float, pts: float, open: bool, trades: int}>
     */
    private function contribution(array $account, float $capital): array
    {
        $by = [];
        foreach ($account['closed'] as $t) {
            $s = (string) $t['symbol'];
            $by[$s] ??= ['symbol' => $s, 'sector' => $t['sector'] ?? null, 'pnl' => 0.0, 'open' => false, 'trades' => 0];
            $by[$s]['pnl'] += (float) $t['pnl'];
            $by[$s]['trades']++;
        }
        foreach ($account['holdings'] as $h) {
            $s = (string) $h['symbol'];
            $by[$s] ??= ['symbol' => $s, 'sector' => $h['sector'] ?? null, 'pnl' => 0.0, 'open' => false, 'trades' => 0];
            $by[$s]['pnl'] += (float) $h['pnl'];
            $by[$s]['open'] = true;
            $by[$s]['trades']++;
        }
        $rows = array_map(fn (array $r): array => $r + ['pts' => round($r['pnl'] / $capital * 100, 3)], array_values($by));
        foreach ($rows as &$row) {
            $row['pnl'] = round($row['pnl'], 2);
        }
        unset($row);
        usort($rows, fn (array $a, array $b): int => $b['pnl'] <=> $a['pnl']);

        return $rows;
    }

    /**
     * Today's weight in each sector and what the sector added since the start.
     *
     * @param  array<string, mixed>  $account
     * @return list<array{sector: string, weight_pct: float, holdings: int, pnl: float}>
     */
    private function sectors(array $account): array
    {
        $by = [];
        foreach ($account['holdings'] as $h) {
            $s = (string) ($h['sector'] ?? 'Unknown');
            $by[$s] ??= ['sector' => $s, 'weight_pct' => 0.0, 'holdings' => 0, 'pnl' => 0.0];
            $by[$s]['weight_pct'] += (float) $h['weight_pct'];
            $by[$s]['holdings']++;
            $by[$s]['pnl'] += (float) $h['pnl'];
        }
        foreach ($account['closed'] as $t) {
            $s = (string) ($t['sector'] ?? 'Unknown');
            $by[$s] ??= ['sector' => $s, 'weight_pct' => 0.0, 'holdings' => 0, 'pnl' => 0.0];
            $by[$s]['pnl'] += (float) $t['pnl'];
        }
        $rows = array_map(fn (array $r): array => ['sector' => $r['sector'], 'weight_pct' => round($r['weight_pct'], 1), 'holdings' => $r['holdings'], 'pnl' => round($r['pnl'], 2)], array_values($by));
        usort($rows, fn (array $a, array $b): int => $b['weight_pct'] <=> $a['weight_pct']);

        return $rows;
    }
}
