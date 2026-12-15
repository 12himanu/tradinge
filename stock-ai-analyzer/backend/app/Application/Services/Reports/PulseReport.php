<?php

declare(strict_types=1);

namespace App\Application\Services\Reports;

use App\Domain\Market\Enums\InstrumentType;
use App\Domain\Market\Models\MarketPulse;
use App\Domain\Market\Models\Stock;
use Illuminate\Support\Facades\DB;

/**
 * "What's working", checked: what each daily pulse pointed at and what those shares did next.
 *
 * Three lists from each pulse are graded against the sessions that followed: the quick-trend
 * signals (bought at the next open, as the setup says), the stocks rising on every horizon
 * ("aligned"), and the day's top gainers. Each is set against the whole market's median move,
 * so "it went up" is never mistaken for "it worked" on a day everything went up.
 */
final readonly class PulseReport
{
    private const int HISTORY_DAYS = 30;

    /** The quick-trend setup's own time exit, in sessions. */
    private const int SIGNAL_SESSIONS = 15;

    public function __construct(private ForwardPrices $prices) {}

    /**
     * @return array<string, mixed>|null Null before the first pulse.
     */
    public function build(?string $on): ?array
    {
        $pulses = MarketPulse::query()->orderByDesc('as_of')->limit(self::HISTORY_DAYS)->get();
        if ($pulses->isEmpty()) {
            return null;
        }

        $oldest = $pulses->last()->as_of->toDateString();
        $market = $this->prices->marketDays($oldest);
        $lastMarket = array_key_last($market);

        $dates = $pulses->map(fn (MarketPulse $p): string => $p->as_of->toDateString())->all();
        if ($on === null || ! in_array($on, $dates, true)) {
            $on = $dates[0];
            foreach ($dates as $date) {
                $next = $this->nextDay($market, $date);
                if ($next !== null && ! $next['partial']) {
                    $on = $date;
                    break;
                }
            }
        }

        $symbols = [];
        foreach ($pulses as $pulse) {
            foreach ($this->lists($pulse->payload) as $list) {
                foreach ($list as $item) {
                    $symbols[(string) $item['symbol']] = true;
                }
            }
        }
        $ids = Stock::query()->whereIn('symbol', array_keys($symbols))->pluck('id', 'symbol')->all();
        $bars = $this->prices->after(array_map('intval', array_values($ids)), $oldest);
        $forward = function (string $symbol, string $date) use ($ids, $bars): array {
            $all = $bars[(int) ($ids[$symbol] ?? 0)] ?? [];

            return array_values(array_filter($all, fn (array $bar): bool => $bar['date'] > $date));
        };

        /** @var MarketPulse $selected */
        $selected = $pulses->first(fn (MarketPulse $p): bool => $p->as_of->toDateString() === $on);
        $nextDay = $this->nextDay($market, $on);

        return [
            'session' => $on,
            'last_bar' => $lastMarket,
            'sessions' => $pulses->map(fn (MarketPulse $p): array => [
                'date' => $p->as_of->toDateString(),
                'signals' => $p->signal_count,
            ])->all(),
            'market_next' => $nextDay,
            'windows' => $this->windows($selected->payload),
            'signals' => $this->signals($selected->payload['signals'] ?? [], $on, $forward),
            'aligned' => $this->graded($selected->payload['aligned'] ?? [], $on, $forward, $market),
            'gainers' => $this->graded($this->window($selected->payload, 'day')['gainers'] ?? [], $on, $forward, $market),
            'losers' => $this->graded($this->window($selected->payload, 'day')['losers'] ?? [], $on, $forward, $market),
            'sectors_next' => $nextDay === null ? [] : $this->sectorDay($nextDay['date']),
            'history' => $pulses->reverse()->map(fn (MarketPulse $p): array => $this->historyRow($p, $market, $forward))->values()->all(),
        ];
    }

    /**
     * @param  array<string, mixed>  $payload
     * @return array<string, list<array<string, mixed>>>
     */
    private function lists(array $payload): array
    {
        $day = $this->window($payload, 'day');

        return [
            'signals' => $payload['signals'] ?? [],
            'aligned' => $payload['aligned'] ?? [],
            'gainers' => $day['gainers'] ?? [],
            'losers' => $day['losers'] ?? [],
        ];
    }

    /**
     * @param  array<string, mixed>  $payload
     * @return array<string, mixed>
     */
    private function window(array $payload, string $key): array
    {
        foreach ($payload['windows'] ?? [] as $window) {
            if (($window['key'] ?? null) === $key) {
                return $window;
            }
        }

        return [];
    }

    /**
     * What was working that day on each horizon: the market's breadth and the leading sectors.
     *
     * @param  array<string, mixed>  $payload
     * @return list<array<string, mixed>>
     */
    private function windows(array $payload): array
    {
        return array_values(array_map(fn (array $w): array => [
            'key' => $w['key'],
            'label' => $w['label'],
            'market' => $w['market'],
            'sectors' => array_slice($w['sectors'] ?? [], 0, 12),
            'scorecard' => $w['scorecard'] ?? null,
        ], $payload['windows'] ?? []));
    }

    /**
     * Quick-trend signals, bought at the next open and walked to stop, target or the time exit.
     *
     * @param  list<array<string, mixed>>  $signals
     * @return list<array<string, mixed>>
     */
    private function signals(array $signals, string $on, \Closure $forward): array
    {
        $rows = [];
        foreach ($signals as $signal) {
            $bars = $forward((string) $signal['symbol'], $on);
            $entry = $bars[0]['open'] ?? null;
            $stop = (float) $signal['stop'];
            $target = (float) $signal['target'];
            $walk = $entry === null
                ? ['status' => 'pending', 'entry_date' => null, 'exit_date' => null, 'r' => null]
                : $this->prices->walkPlan($bars, (float) $entry, $stop, $target, maxSessions: self::SIGNAL_SESSIONS);
            if ($entry !== null && $entry <= $stop) {
                $walk = ['status' => 'gapped_below_stop', 'entry_date' => $bars[0]['date'], 'exit_date' => null, 'r' => null];
            }

            $rows[] = [
                'symbol' => $signal['symbol'],
                'name' => $signal['name'] ?? null,
                'sector' => $signal['sector'] ?? null,
                'reference_close' => (float) $signal['reference_close'],
                'stop' => $stop,
                'target' => $target,
                'entry' => $entry,
                ...$this->prices->outcome((float) $signal['reference_close'], $bars),
                ...$walk,
            ];
        }

        return $rows;
    }

    /**
     * A list of shares named that day, each graded on its next session and to date.
     *
     * @param  list<array<string, mixed>>  $items
     * @param  array<string, array<string, mixed>>  $market
     * @return array<string, mixed>
     */
    private function graded(array $items, string $on, \Closure $forward, array $market): array
    {
        $nextMarket = $this->nextDay($market, $on);
        $rows = [];
        foreach ($items as $item) {
            $close = (float) ($item['close'] ?? 0);
            $outcome = $this->prices->outcome($close, $forward((string) $item['symbol'], $on));
            $rows[] = [
                'symbol' => $item['symbol'],
                'name' => $item['name'] ?? null,
                'sector' => $item['sector'] ?? null,
                'close' => $close,
                'return_pct' => $item['return_pct'] ?? $item['day_pct'] ?? null,
                'month_pct' => $item['month_pct'] ?? null,
                ...$outcome,
            ];
        }

        $next = array_values(array_filter(array_map(fn ($r) => $r['next']['change_pct'] ?? null, $rows), 'is_float'));
        $toDate = array_values(array_filter(array_map(fn ($r) => $r['to_date']['change_pct'] ?? null, $rows), 'is_float'));
        $avg = ForwardPrices::average($next);

        return [
            'rows' => $rows,
            'summary' => [
                'count' => count($rows),
                'graded' => count($next),
                'up' => count(array_filter($next, fn (float $v): bool => $v > 0)),
                'average_next_pct' => $avg,
                'average_to_date_pct' => ForwardPrices::average($toDate),
                'vs_market_pct' => $avg === null || $nextMarket === null ? null : round($avg - $nextMarket['median_pct'], 2),
            ],
        ];
    }

    /**
     * @param  array<string, array<string, mixed>>  $market
     * @return array<string, mixed>
     */
    private function historyRow(MarketPulse $pulse, array $market, \Closure $forward): array
    {
        $date = $pulse->as_of->toDateString();
        $lists = $this->lists($pulse->payload);
        $next = $this->nextDay($market, $date);
        if ($next !== null && $next['partial']) {
            $next = null;
        }
        $day = $this->window($pulse->payload, 'day')['market'] ?? [];

        $avg = function (array $items, string $priceKey) use ($forward, $date): array {
            $moves = [];
            foreach ($items as $item) {
                $first = $forward((string) $item['symbol'], $date)[0] ?? null;
                if ($first !== null) {
                    $moves[] = ForwardPrices::pct($first['close'], (float) ($item[$priceKey] ?? 0));
                }
            }

            return ['count' => count($items), 'average_pct' => ForwardPrices::average($moves)];
        };

        return [
            'session' => $date,
            'breadth_pct' => $day['breadth_pct'] ?? null,
            'day_median_pct' => $day['median_return_pct'] ?? null,
            'next_session' => $next['date'] ?? null,
            'market_next_pct' => $next['median_pct'] ?? null,
            'aligned' => $avg($lists['aligned'], 'close'),
            'gainers' => $avg($lists['gainers'], 'close'),
            'signals' => $avg($lists['signals'], 'reference_close'),
            'track_total_r' => $pulse->payload['track_record']['total_r'] ?? null,
        ];
    }

    /**
     * @param  array<string, array<string, mixed>>  $market
     * @return array<string, mixed>|null
     */
    private function nextDay(array $market, string $date): ?array
    {
        foreach ($market as $day => $move) {
            if ($day > $date) {
                return ['date' => $day, ...$move];
            }
        }

        return null;
    }

    /**
     * Each sector's median move on one session, best first.
     *
     * @return list<array{sector: string, stocks: int, median_pct: float}>
     */
    private function sectorDay(string $date): array
    {
        $rows = DB::select(<<<'SQL'
            with b as (
                select s.sector, p.bar_time, p.close,
                       lag(p.close) over (partition by p.stock_id order by p.bar_time) as prev
                from price_bars p join stocks s on s.id = p.stock_id
                where p.timeframe = '1D' and s.instrument_type = ? and s.sector is not null
                  and p.bar_time >= ((?::date - 20)::timestamp at time zone 'UTC')
                  and p.bar_time < ((?::date + 1)::timestamp at time zone 'UTC')
            )
            select sector, count(*) as n, percentile_cont(0.5) within group (order by close / prev - 1) as median
            from b
            where prev > 0 and bar_time = (?::date::timestamp at time zone 'UTC') and abs(close / prev - 1) < 0.5
            group by sector
            order by median desc
            SQL, [InstrumentType::Equity->value, $date, $date, $date]);

        return array_values(array_map(fn ($row): array => [
            'sector' => (string) $row->sector,
            'stocks' => (int) $row->n,
            'median_pct' => round((float) $row->median * 100, 2),
        ], $rows));
    }
}
