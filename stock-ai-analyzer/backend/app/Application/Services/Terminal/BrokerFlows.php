<?php

declare(strict_types=1);

namespace App\Application\Services\Terminal;

use App\Domain\Market\Enums\InstrumentType;
use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * The `BRKR` panel (P8-21): who bought and sold a share, or the whole market, over the last 1, 5
 * or 20 floorsheet sessions.
 *
 * Context only. P8-22 (2026-12-01) found an edge for 5-session top-buyer net buying in one
 * 7-month, falling-market sample, gross of costs; until it holds through another regime, nothing
 * here feeds a signal or a decision.
 */
final readonly class BrokerFlows
{
    private const string CACHE_VERSION = 'v2';

    public const array WINDOWS = [1, 5, 20];

    /** Brokers listed on each side. */
    public const int TOP = 10;

    /** The "top buyers" whose share of buying measures concentration. */
    public const int CONCENTRATION_TOP = 5;

    /** Sessions in the daily accumulation series. */
    public const int SERIES_SESSIONS = 60;

    /** acc5's window and leader count, as in `ai-engine/scripts/broker_research.py`. */
    public const int ACCUMULATION_SESSIONS = 5;

    /** Fewer peers than this and no quintile is given; the study skipped such sessions too. */
    public const int ACCUMULATION_MIN_PEERS = 50;

    /**
     * What P8-22 measured for acc5 (2026-12-01; 107 sessions, 2026-05-25 → 11-13): the mean
     * 10-session forward return of each quintile, low → high, gross of costs. Copied from
     * docs/planning/p8-22-broker-research-2026-12-01.txt; update both when the study is re-run.
     */
    public const array ACCUMULATION_RESEARCH = [
        'tested' => '2026-12-01',
        'sample' => '2026-05-25 → 2026-11-13, 107 sessions, 7 months, one falling market',
        'horizon_sessions' => 10,
        'baseline_pct' => -1.34,
        'all' => ['quintiles_pct' => [-1.92, -1.44, -1.19, -1.24, -0.93], 'monthly_spread_pct' => 1.46, 't' => 2.34],
        'liquid' => ['quintiles_pct' => [-2.08, -1.51, -0.94, -0.50, -0.10], 'monthly_spread_pct' => 2.45, 't' => 4.40],
    ];

    /**
     * @return array<string, mixed>|null null before any floorsheet is imported
     */
    public function forStock(Stock $stock, int $window): ?array
    {
        $coverage = $this->coverage();
        if ($coverage === null) {
            return null;
        }

        return Cache::remember(
            sprintf('terminal:brokers:%s:%d:%d:%s', self::CACHE_VERSION, $stock->id, $window, $coverage['latest']),
            now()->addDay(),
            fn (): array => $this->stock($stock, $window, $coverage),
        );
    }

    /**
     * @return array<string, mixed>|null
     */
    public function forMarket(int $window): ?array
    {
        $coverage = $this->coverage();
        if ($coverage === null) {
            return null;
        }

        return Cache::remember(
            sprintf('terminal:brokers:%s:market:%d:%s', self::CACHE_VERSION, $window, $coverage['latest']),
            now()->addDay(),
            fn (): array => $this->market($window, $coverage),
        );
    }

    /**
     * @return array{latest: string, first: string, sessions: int, partial: int}|null
     */
    private function coverage(): ?array
    {
        $row = DB::table('floorsheet_days')
            ->whereIn('status', ['complete', 'partial'])
            ->selectRaw("max(session)::text as latest, min(session)::text as first, count(*) as sessions, count(*) filter (where status = 'partial') as partial")
            ->first();

        if ($row === null || $row->latest === null) {
            return null;
        }

        return ['latest' => (string) $row->latest, 'first' => (string) $row->first, 'sessions' => (int) $row->sessions, 'partial' => (int) $row->partial];
    }

    /**
     * @return list<string> the last `$n` imported sessions, newest first
     */
    private function sessions(int $n): array
    {
        return array_values(DB::table('floorsheet_days')
            ->whereIn('status', ['complete', 'partial'])
            ->orderByDesc('session')
            ->limit($n)
            ->pluck('session')
            ->map(static fn (mixed $d): string => substr((string) $d, 0, 10))
            ->values()
            ->all());
    }

    /**
     * @param  array{latest: string, first: string, sessions: int, partial: int}  $coverage
     * @return array<string, mixed>
     */
    private function stock(Stock $stock, int $window, array $coverage): array
    {
        $sessions = $this->sessions($window);
        $rows = DB::table('broker_flows as f')
            ->leftJoin('brokers as b', 'b.broker_no', '=', 'f.broker_no')
            ->where('f.stock_id', $stock->id)
            ->whereIn('f.session', $sessions)
            ->groupBy('f.broker_no', 'b.name')
            ->selectRaw('f.broker_no, b.name, sum(buy_quantity)::float8 as buy_qty, sum(sell_quantity)::float8 as sell_qty, sum(buy_amount)::float8 as buy_amt, sum(sell_amount)::float8 as sell_amt')
            ->get();

        $brokers = $rows->map(static fn (object $r): array => [
            'broker_no' => (int) $r->broker_no,
            'name' => $r->name === null ? null : (string) $r->name,
            'buy_quantity' => round((float) $r->buy_qty, 2),
            'sell_quantity' => round((float) $r->sell_qty, 2),
            'net_quantity' => round((float) $r->buy_qty - (float) $r->sell_qty, 2),
            'net_amount' => round((float) $r->buy_amt - (float) $r->sell_amt, 2),
            'average_buy' => (float) $r->buy_qty > 0 ? round((float) $r->buy_amt / (float) $r->buy_qty, 2) : null,
            'average_sell' => (float) $r->sell_qty > 0 ? round((float) $r->sell_amt / (float) $r->sell_qty, 2) : null,
        ])->all();

        $volume = array_sum(array_column($brokers, 'buy_quantity'));
        $buyers = $brokers;
        usort($buyers, static fn (array $a, array $b): int => $b['net_quantity'] <=> $a['net_quantity']);
        $sellers = array_reverse($buyers);
        $byBuying = array_column($brokers, 'buy_quantity');
        rsort($byBuying);
        $bySelling = array_column($brokers, 'sell_quantity');
        rsort($bySelling);

        // The window's top net buyers, followed day by day: are they still adding?
        $leaders = array_slice(array_column(array_filter($buyers, static fn (array $b): bool => $b['net_quantity'] > 0), 'broker_no'), 0, self::CONCENTRATION_TOP);
        $series = $this->series($stock, $leaders);

        return [
            'symbol' => $stock->symbol,
            'window' => $window,
            'sessions' => $sessions === [] ? [] : [end($sessions), $sessions[0]],
            'session_count' => count($sessions),
            'coverage' => $coverage,
            'volume' => round($volume, 2),
            'brokers_active' => count($brokers),
            'top_buyers' => array_slice(array_filter($buyers, static fn (array $b): bool => $b['net_quantity'] > 0), 0, self::TOP),
            'top_sellers' => array_slice(array_filter($sellers, static fn (array $b): bool => $b['net_quantity'] < 0), 0, self::TOP),
            'buy_concentration_pct' => $volume > 0 ? round(array_sum(array_slice($byBuying, 0, self::CONCENTRATION_TOP)) / $volume * 100, 1) : null,
            'sell_concentration_pct' => $volume > 0 ? round(array_sum(array_slice($bySelling, 0, self::CONCENTRATION_TOP)) / $volume * 100, 1) : null,
            'leaders' => $leaders,
            'series' => $series,
            'accumulation' => $this->accumulation($stock, $coverage['latest']),
        ];
    }

    /**
     * The share's acc5 on the latest session and its quintile, ranked the way P8-22 ranked it:
     * among the shares whose 20-session median turnover is at or above the session's median if
     * this one is (the "liquid half", where the edge was strongest), else among all shares.
     *
     * @return array<string, mixed>|null null when the share did not trade on the latest session
     *                                   or fewer than 5 sessions are imported
     */
    private function accumulation(Stock $stock, string $latest): ?array
    {
        $table = Cache::remember(
            sprintf('terminal:brokers:%s:acc5:%s', self::CACHE_VERSION, $latest),
            now()->addDay(),
            fn (): ?array => $this->accumulationTable($latest),
        );
        if ($table === null || ! isset($table['values'][$stock->id])) {
            return null;
        }

        $values = $table['values'];
        $turnover = $table['turnover'];
        $cut = self::median(array_values($turnover));
        $liquid = isset($turnover[$stock->id]) && $turnover[$stock->id] >= $cut;
        $peers = $liquid
            ? array_filter($values, static fn (int $id): bool => ($turnover[$id] ?? -1.0) >= $cut, ARRAY_FILTER_USE_KEY)
            : $values;

        $research = self::ACCUMULATION_RESEARCH;
        [$position, $quintile] = self::quintile($peers, $stock->id);
        $group = $liquid ? 'liquid' : 'all';

        return [
            'acc5_pct' => round($values[$stock->id] * 100, 1),
            'sessions' => $table['sessions'],
            'group' => $group,
            'rank' => count($peers) - $position,
            'of' => count($peers),
            'quintile' => count($peers) >= self::ACCUMULATION_MIN_PEERS ? $quintile : null,
            'research' => [
                'tested' => $research['tested'],
                'sample' => $research['sample'],
                'horizon_sessions' => $research['horizon_sessions'],
                'baseline_pct' => $research['baseline_pct'],
                'quintiles_pct' => $research[$group]['quintiles_pct'],
                'monthly_spread_pct' => $research[$group]['monthly_spread_pct'],
                't' => $research[$group]['t'],
            ],
        ];
    }

    /**
     * Shares whose acc5 is in the top fifth of their peers on the latest session, ranked exactly
     * as `accumulation()` ranks one share (liquid half or all shares). For the pump watch (P9-08).
     *
     * @return array<int, true> stock id => true
     */
    public function topFifth(string $latest): array
    {
        $table = Cache::remember(
            sprintf('terminal:brokers:%s:acc5:%s', self::CACHE_VERSION, $latest),
            now()->addDay(),
            fn (): ?array => $this->accumulationTable($latest),
        );
        if ($table === null) {
            return [];
        }
        $values = $table['values'];
        $turnover = $table['turnover'];
        $cut = self::median(array_values($turnover));
        $liquid = array_filter($values, static fn (int $id): bool => ($turnover[$id] ?? -1.0) >= $cut, ARRAY_FILTER_USE_KEY);
        $thin = array_diff_key($values, $liquid);

        $out = [];
        foreach ([$liquid, $values] as $n => $peers) {
            if (count($peers) < self::ACCUMULATION_MIN_PEERS) {
                continue;
            }
            $ids = array_keys($peers);
            usort($ids, static fn (int $a, int $b): int => [$peers[$a], $a] <=> [$peers[$b], $b]);
            $from = count($ids) - intdiv(count($ids), 5);
            foreach (array_slice($ids, $from) as $id) {
                // Liquid shares are judged within the liquid half; the rest among all shares.
                if ($n === 0 || isset($thin[$id])) {
                    $out[$id] = true;
                }
            }
        }

        return $out;
    }

    /**
     * acc5 for every ordinary share that traded on the latest session, over the last 5 imported
     * sessions: the net buying of the window's 5 largest net buyers over the window's volume. Plus
     * each share's median close × volume over its last 20 daily bars.
     *
     * @return array{sessions: array{0: string, 1: string}, values: array<int, float>, turnover: array<int, float>}|null
     */
    private function accumulationTable(string $latest): ?array
    {
        $sessions = $this->sessions(self::ACCUMULATION_SESSIONS);
        if (count($sessions) < self::ACCUMULATION_SESSIONS || $sessions[0] !== $latest) {
            return null;
        }
        $marks = implode(',', array_fill(0, count($sessions), '?'));

        $rows = DB::select(
            "with f as (
                select f.stock_id, f.broker_no, sum(f.buy_quantity - f.sell_quantity) as net, sum(f.buy_quantity) as bought
                from broker_flows f
                join stocks s on s.id = f.stock_id and s.instrument_type = ?
                where f.session in ({$marks})
                  and f.stock_id in (select stock_id from broker_flows where session = ? group by stock_id having sum(buy_quantity) > 0)
                group by f.stock_id, f.broker_no
            ), ranked as (
                select stock_id, net, bought, row_number() over (partition by stock_id order by net desc) as rn from f
            )
            select stock_id, sum(bought)::float8 as volume,
                   sum(case when rn <= ? and net > 0 then net else 0 end)::float8 as top_net
            from ranked group by stock_id",
            [InstrumentType::Equity->value, ...$sessions, $latest, self::CONCENTRATION_TOP],
        );

        $values = [];
        foreach ($rows as $row) {
            if ((float) $row->volume > 0) {
                $values[(int) $row->stock_id] = (float) $row->top_net / (float) $row->volume;
            }
        }
        if ($values === []) {
            return null;
        }

        $recent = DB::table('price_bars')
            ->select(['stock_id', 'close', 'volume'])
            ->selectRaw('row_number() over (partition by stock_id order by bar_time desc) as rn')
            ->where('timeframe', Timeframe::D1->value)
            ->whereIn('stock_id', array_keys($values))
            ->whereRaw("bar_time < ((?::date + 1)::timestamp at time zone 'UTC')", [$latest]);
        $turnover = DB::query()->fromSub($recent, 'r')
            ->where('rn', '<=', 20)
            ->get(['stock_id', 'close', 'volume'])
            ->groupBy('stock_id')
            ->map(static fn ($bars): float => self::median(array_values($bars->map(
                static fn (object $b): float => (float) $b->close * (float) ($b->volume ?? 0),
            )->all())))
            ->all();

        return [
            'sessions' => [end($sessions), $sessions[0]],
            'values' => $values,
            'turnover' => array_map(floatval(...), $turnover),
        ];
    }

    /**
     * Where `$id` falls when `$values` are sorted low → high and split into five parts the way
     * numpy's array_split does (the first `n % 5` parts take one extra).
     *
     * @param  array<int, float>  $values
     * @return array{0: int, 1: int} 0-based position from the bottom, quintile 1..5
     */
    public static function quintile(array $values, int $id): array
    {
        $ids = array_keys($values);
        usort($ids, static fn (int $a, int $b): int => [$values[$a], $a] <=> [$values[$b], $b]);
        $position = (int) array_search($id, $ids, true);
        $n = count($ids);
        $base = intdiv($n, 5);
        $extra = $n % 5;
        $edge = 0;
        for ($q = 1; $q <= 5; $q++) {
            $edge += $base + ($q <= $extra ? 1 : 0);
            if ($position < $edge) {
                return [$position, $q];
            }
        }

        return [$position, 5];
    }

    /**
     * @param  list<float>  $values
     */
    private static function median(array $values): float
    {
        if ($values === []) {
            return 0.0;
        }
        sort($values);
        $n = count($values);

        return $n % 2 === 1 ? $values[intdiv($n, 2)] : ($values[$n / 2 - 1] + $values[$n / 2]) / 2;
    }

    /**
     * Per session: the share's volume, and the leaders' combined net quantity with its running sum.
     *
     * @param  list<int>  $leaders
     * @return list<array{session: string, volume: float, leaders_net: float, leaders_cumulative: float}>
     */
    private function series(Stock $stock, array $leaders): array
    {
        $sessions = array_reverse($this->sessions(self::SERIES_SESSIONS));
        if ($sessions === []) {
            return [];
        }
        // The leaders go in as one bound Postgres array, never spliced into the SQL.
        $leaderArray = '{'.implode(',', array_map(intval(...), $leaders)).'}';
        $rows = DB::table('broker_flows as f')
            ->where('f.stock_id', $stock->id)
            ->whereIn('f.session', $sessions)
            ->groupBy('f.session')
            ->selectRaw(
                'f.session::text as session, sum(buy_quantity)::float8 as volume, coalesce(sum(case when f.broker_no = any(?::int[]) then buy_quantity - sell_quantity end), 0)::float8 as net',
                [$leaderArray],
            )
            ->get()
            ->keyBy('session');

        $running = 0.0;
        $out = [];
        foreach ($sessions as $session) {
            $row = $rows->get($session);
            $net = $row === null ? 0.0 : (float) $row->net;
            $running += $net;
            $out[] = [
                'session' => $session,
                'volume' => $row === null ? 0.0 : round((float) $row->volume, 2),
                'leaders_net' => round($net, 2),
                'leaders_cumulative' => round($running, 2),
            ];
        }

        return $out;
    }

    /**
     * @param  array{latest: string, first: string, sessions: int, partial: int}  $coverage
     * @return array<string, mixed>
     */
    private function market(int $window, array $coverage): array
    {
        $sessions = $this->sessions($window);
        $rows = DB::table('broker_flows as f')
            ->leftJoin('brokers as b', 'b.broker_no', '=', 'f.broker_no')
            ->whereIn('f.session', $sessions)
            ->groupBy('f.broker_no', 'b.name')
            ->selectRaw('f.broker_no, b.name, sum(buy_amount)::float8 as buy_amt, sum(sell_amount)::float8 as sell_amt')
            ->get();

        $turnover = (float) $rows->sum(static fn (object $r): float => (float) $r->buy_amt);
        $brokers = $rows->map(static fn (object $r): array => [
            'broker_no' => (int) $r->broker_no,
            'name' => $r->name === null ? null : (string) $r->name,
            'buy_amount' => round((float) $r->buy_amt, 2),
            'sell_amount' => round((float) $r->sell_amt, 2),
            'net_amount' => round((float) $r->buy_amt - (float) $r->sell_amt, 2),
            // Each trade has a buying and a selling broker, so a broker's share is of twice the turnover.
            'share_pct' => $turnover > 0 ? round(((float) $r->buy_amt + (float) $r->sell_amt) / (2 * $turnover) * 100, 2) : null,
        ])->sortByDesc(static fn (array $b): float => $b['buy_amount'] + $b['sell_amount'])->values()->all();

        return [
            'window' => $window,
            'sessions' => $sessions === [] ? [] : [end($sessions), $sessions[0]],
            'session_count' => count($sessions),
            'coverage' => $coverage,
            'turnover' => round($turnover, 2),
            'brokers' => array_slice($brokers, 0, 30),
        ];
    }
}
