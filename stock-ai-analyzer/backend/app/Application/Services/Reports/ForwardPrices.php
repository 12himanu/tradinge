<?php

declare(strict_types=1);

namespace App\Application\Services\Reports;

use App\Domain\Market\Enums\InstrumentType;
use Illuminate\Support\Facades\DB;

/**
 * Daily bars after a date, for checking what happened to a call once it was made.
 *
 * The reports (hotlist, alpha, what's working) all ask the same question of the price history:
 * a stock was named on day D at price P, so what did it do on the sessions after D? This reads
 * those bars in one query and answers the common sub-questions (next session, to date, a plan's
 * stop and target) so the three reports measure outcomes the same way.
 */
final class ForwardPrices
{
    /**
     * Daily bars strictly after `$after`, oldest first, keyed by stock id.
     *
     * @param  list<int>  $stockIds
     * @return array<int, list<array{date: string, open: float, high: float, low: float, close: float}>>
     */
    public function after(array $stockIds, string $after): array
    {
        if ($stockIds === []) {
            return [];
        }

        $rows = DB::table('price_bars')
            ->selectRaw("stock_id, (bar_time at time zone 'UTC')::date::text as d, open, high, low, close")
            ->where('timeframe', '1D')
            ->whereIn('stock_id', array_values(array_unique($stockIds)))
            ->whereRaw("bar_time >= ((?::date + 1)::timestamp at time zone 'UTC')", [$after])
            ->orderBy('stock_id')
            ->orderBy('bar_time')
            ->get();

        $bars = [];
        foreach ($rows as $row) {
            $bars[(int) $row->stock_id][] = [
                'date' => (string) $row->d,
                'open' => (float) $row->open,
                'high' => (float) $row->high,
                'low' => (float) $row->low,
                'close' => (float) $row->close,
            ];
        }

        return $bars;
    }

    /**
     * The whole market's day-by-day move (ordinary shares, equal weight) from `$after` onward.
     *
     * Returns above ±50% in a session are left out: on NEPSE those are bonus or rights
     * adjustments in unadjusted prices, not moves anyone could trade.
     *
     * @return array<string, array{median_pct: float, average_pct: float, up_pct: float, stocks: int, partial: bool}>
     */
    public function marketDays(string $after): array
    {
        $rows = DB::select(<<<'SQL'
            with b as (
                select p.stock_id, p.bar_time, p.close,
                       lag(p.close) over (partition by p.stock_id order by p.bar_time) as prev
                from price_bars p
                join stocks s on s.id = p.stock_id
                where p.timeframe = '1D'
                  and s.instrument_type = ?
                  and p.bar_time >= ((?::date - 20)::timestamp at time zone 'UTC')
            ), r as (
                select (bar_time at time zone 'UTC')::date as d, close / prev - 1 as ret
                from b
                where prev is not null and prev > 0
                  and bar_time >= ((?::date + 1)::timestamp at time zone 'UTC')
            )
            select d::text as d,
                   percentile_cont(0.5) within group (order by ret) as median,
                   avg(ret) as average,
                   avg(case when ret > 0 then 1.0 else 0.0 end) as up_share,
                   count(*) as n
            from r
            where abs(ret) < 0.5
            group by d
            order by d
            SQL, [InstrumentType::Equity->value, $after, $after]);

        // A session synced for only a few shares so far (the sync runs through the evening) is
        // marked partial rather than passed off as the whole market's move.
        $counts = array_map(fn ($row): int => (int) $row->n, $rows);
        sort($counts);
        $typical = $counts === [] ? 0 : $counts[intdiv(count($counts), 2)];

        $days = [];
        foreach ($rows as $row) {
            $days[(string) $row->d] = [
                'median_pct' => round((float) $row->median * 100, 2),
                'average_pct' => round((float) $row->average * 100, 2),
                'up_pct' => round((float) $row->up_share * 100, 1),
                'stocks' => (int) $row->n,
                'partial' => (int) $row->n < $typical * 0.5,
            ];
        }

        return $days;
    }

    /**
     * What a stock did after it was named at `$base`: the next session and everything to date.
     *
     * @param  list<array{date: string, open: float, high: float, low: float, close: float}>  $bars
     * @return array{next: array<string, mixed>|null, to_date: array<string, mixed>|null}
     */
    public function outcome(float $base, array $bars): array
    {
        if ($base <= 0 || $bars === []) {
            return ['next' => null, 'to_date' => null];
        }

        $first = $bars[0];
        $last = $bars[count($bars) - 1];
        $high = max(array_column($bars, 'high'));
        $low = min(array_column($bars, 'low'));

        return [
            'next' => [
                'date' => $first['date'],
                'open' => $first['open'],
                'close' => $first['close'],
                'gap_pct' => self::pct($first['open'], $base),
                'high_pct' => self::pct($first['high'], $base),
                'low_pct' => self::pct($first['low'], $base),
                'change_pct' => self::pct($first['close'], $base),
            ],
            'to_date' => [
                'date' => $last['date'],
                'close' => $last['close'],
                'sessions' => count($bars),
                'change_pct' => self::pct($last['close'], $base),
                'best_pct' => self::pct($high, $base),
                'worst_pct' => self::pct($low, $base),
            ],
        ];
    }

    /**
     * Walk a long plan forward: was the entry reached, then which came first, stop or target.
     *
     * A session that touches both counts as the stop: daily bars cannot say which came first,
     * and assuming the better one would flatter every plan.
     *
     * @param  list<array{date: string, open: float, high: float, low: float, close: float}>  $bars
     * @return array{status: string, entry_date: string|null, exit_date: string|null, r: float|null}
     */
    public function walkPlan(
        array $bars,
        float $entry,
        float $stop,
        ?float $target,
        string $trigger = 'immediate',
        ?float $triggerPrice = null,
        ?int $maxSessions = null,
    ): array {
        $risk = $entry - $stop;
        $result = ['status' => 'not_triggered', 'entry_date' => null, 'exit_date' => null, 'r' => null];
        if ($risk <= 0 || $bars === []) {
            return $result;
        }

        $in = false;
        $held = 0;
        foreach ($bars as $bar) {
            if (! $in) {
                $in = match ($trigger) {
                    'touch' => $bar['low'] <= ($triggerPrice ?? $entry),
                    'close_above' => $bar['close'] > ($triggerPrice ?? $entry),
                    default => true,
                };
                if (! $in) {
                    continue;
                }
                $result['entry_date'] = $bar['date'];
                $result['status'] = 'open';
            }

            $held++;
            if ($bar['low'] <= $stop) {
                return [...$result, 'status' => 'stop', 'exit_date' => $bar['date'], 'r' => -1.0];
            }
            if ($target !== null && $bar['high'] >= $target) {
                return [...$result, 'status' => 'target', 'exit_date' => $bar['date'], 'r' => round(($target - $entry) / $risk, 2)];
            }
            $result['r'] = round(($bar['close'] - $entry) / $risk, 2);
            if ($maxSessions !== null && $held >= $maxSessions) {
                return [...$result, 'status' => 'time', 'exit_date' => $bar['date']];
            }
        }

        return $result;
    }

    public static function pct(float $value, float $base): float
    {
        return $base > 0 ? round(($value / $base - 1) * 100, 2) : 0.0;
    }

    /**
     * @param  array<float>  $values
     */
    public static function average(array $values): ?float
    {
        return $values === [] ? null : round(array_sum($values) / count($values), 2);
    }
}
