<?php

declare(strict_types=1);

namespace App\Application\Services\Terminal;

use App\Application\Services\NepseIndex;
use App\Domain\Market\Enums\InstrumentType;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\Stock;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * The terminal's market monitor (Phase 8.1): one end-of-day reading of every ordinary share,
 * feeding `MOST` (movers), `IMAP` (heatmap), `BRDTH` (breadth) and `SECT` (sector rotation).
 *
 * Built in SQL from the stored bars, so it needs no engine call. The reading is dated to the last
 * *complete* session: the evening sync fills a day share by share, and a day with under half the
 * usual number of shares is skipped rather than shown as the whole market's move.
 */
final readonly class MarketMonitor
{
    /** Bump when the payload's shape or meaning changes. */
    private const string CACHE_VERSION = 'v3';

    /** Shares with no bar this many days before the session are left out, as in the scanner. */
    public const int STALE_DAYS = 30;

    /** Market days in the advance/decline history. */
    public const int HISTORY_DAYS = 120;

    /** A one-day move this large is a corporate action or a bad print, not a market move. */
    public const float SUSPECT_MOVE = 0.5;

    /** Sessions back for each return window. */
    private const array WINDOWS = ['1d' => 1, '1w' => 5, '1m' => 21, '3m' => 63];

    public function __construct(private NepseIndex $index) {}

    /**
     * @return array<string, mixed>|null null when no shares have bars
     */
    public function __invoke(): ?array
    {
        $exchange = Exchange::query()->where('code', 'NEPSE')->first();
        if ($exchange === null) {
            return null;
        }

        $session = $this->session($exchange->id);
        if ($session === null) {
            return null;
        }

        $key = sprintf(
            'terminal:monitor:%s:%s:%d:%s',
            self::CACHE_VERSION,
            $session['as_of'],
            $session['shares'],
            $this->index->latestDate() ?? 'none',
        );

        /** @var array<string, mixed> */
        return Cache::remember($key, now()->addDay(), fn (): array => $this->build($exchange->id, $session));
    }

    /**
     * The last complete session, and whether a newer partial one was skipped.
     *
     * @return array{as_of: string, shares: int, skipped: string|null}|null
     */
    private function session(int $exchangeId): ?array
    {
        $rows = DB::select(<<<'SQL'
            with newest as (
                select max(p.bar_time) as t
                from price_bars p join stocks s on s.id = p.stock_id
                where p.timeframe = '1D' and s.instrument_type = ? and s.exchange_id = ?
            )
            select (p.bar_time at time zone 'UTC')::date::text as d, count(*) as n
            from price_bars p
            join stocks s on s.id = p.stock_id, newest
            where p.timeframe = '1D' and s.instrument_type = ? and s.exchange_id = ? and s.is_active
              and p.bar_time >= newest.t - interval '60 days'
            group by 1
            order by 1
            SQL, [InstrumentType::Equity->value, $exchangeId, InstrumentType::Equity->value, $exchangeId]);

        if ($rows === []) {
            return null;
        }

        $counts = array_map(static fn ($row): int => (int) $row->n, $rows);
        sort($counts);
        $typical = $counts[intdiv(count($counts), 2)];

        $skipped = null;
        foreach (array_reverse($rows) as $row) {
            if ((int) $row->n * 2 >= $typical) {
                return ['as_of' => (string) $row->d, 'shares' => (int) $row->n, 'skipped' => $skipped];
            }
            $skipped ??= (string) $row->d;
        }

        return null;
    }

    /**
     * @param  array{as_of: string, shares: int, skipped: string|null}  $session
     * @return array<string, mixed>
     */
    private function build(int $exchangeId, array $session): array
    {
        $asOf = $session['as_of'];
        $indexReturns = $this->indexReturns($asOf);
        $rows = $this->shares($exchangeId, $asOf);

        return [
            'as_of' => $asOf,
            'skipped_partial' => $session['skipped'],
            'index' => $indexReturns,
            'shares' => $rows,
            'breadth' => $this->breadth($rows),
            'breadth_history' => $this->breadthHistory($exchangeId, $asOf),
            'sectors' => $this->sectors($rows, $indexReturns),
        ];
    }

    /**
     * Every current ordinary share's reading on the session.
     *
     * @return list<array<string, mixed>>
     */
    private function shares(int $exchangeId, string $asOf): array
    {
        $stats = DB::select(<<<'SQL'
            with b as (
                select p.stock_id, (p.bar_time at time zone 'UTC')::date as d,
                       p.high::float8 as high, p.low::float8 as low, p.close::float8 as close,
                       p.volume::float8 as volume,
                       row_number() over (partition by p.stock_id order by p.bar_time desc) as rn
                from price_bars p
                join stocks s on s.id = p.stock_id
                where p.timeframe = '1D' and s.instrument_type = ? and s.exchange_id = ? and s.is_active
                  and p.close > 0
                  and p.bar_time < ((?::date + 1)::timestamp at time zone 'UTC')
                  and p.bar_time >= ((?::date - 420)::timestamp at time zone 'UTC')
            )
            select stock_id,
                   max(d) filter (where rn = 1)::text as last_date,
                   max(close) filter (where rn = 1) as close,
                   max(high) filter (where rn = 1) as high,
                   max(low) filter (where rn = 1) as low,
                   max(volume) filter (where rn = 1) as volume,
                   max(close) filter (where rn = 2) as close_1d,
                   max(close) filter (where rn = 6) as close_1w,
                   max(close) filter (where rn = 22) as close_1m,
                   max(close) filter (where rn = 64) as close_3m,
                   max(high) filter (where rn between 2 and 250) as prior_high,
                   min(low) filter (where rn between 2 and 250) as prior_low,
                   max(high) filter (where rn <= 250) as high_52w,
                   min(low) filter (where rn <= 250) as low_52w,
                   avg(close) filter (where rn <= 50) as sma50,
                   avg(close) filter (where rn <= 200) as sma200,
                   percentile_cont(0.5) within group (order by volume) filter (where rn between 2 and 21) as median_volume,
                   count(*) filter (where rn <= 250) as sessions
            from b
            where rn <= 260
            group by stock_id
            SQL, [InstrumentType::Equity->value, $exchangeId, $asOf, $asOf]);

        $stocks = Stock::query()
            ->whereIn('id', array_map(static fn ($row): int => (int) $row->stock_id, $stats))
            ->get(['id', 'symbol', 'name', 'sector', 'metadata'])
            ->keyBy('id');

        $cutoff = CarbonImmutable::parse($asOf)->subDays(self::STALE_DAYS)->toDateString();
        $out = [];

        foreach ($stats as $row) {
            $stock = $stocks->get((int) $row->stock_id);
            if ($stock === null || (string) $row->last_date < $cutoff) {
                continue;
            }

            $close = (float) $row->close;
            $sessions = (int) $row->sessions;
            $traded = (string) $row->last_date === $asOf;
            $volume = $row->volume === null ? null : (float) $row->volume;
            $medianVolume = $row->median_volume === null ? null : (float) $row->median_volume;
            $change = self::ret($close, $row->close_1d);
            $suspect = $change !== null && abs($change) >= self::SUSPECT_MOVE;
            $full = $sessions >= 250;
            $cap = $stock->metadata['merolagani']['market_cap'] ?? null;

            $out[] = [
                'symbol' => $stock->symbol,
                'name' => $stock->name,
                'sector' => $stock->sector,
                'last_date' => (string) $row->last_date,
                'traded' => $traded,
                'suspect' => $suspect,
                'close' => $close,
                'previous_close' => is_numeric($row->close_1d) ? (float) $row->close_1d : null,
                'day_high' => $traded ? (float) $row->high : null,
                'day_low' => $traded ? (float) $row->low : null,
                // A share that did not trade on the session did not move on it.
                'change_pct' => $traded ? self::pct($change) : 0.0,
                'return_1w_pct' => self::pct(self::ret($close, $row->close_1w)),
                'return_1m_pct' => self::pct(self::ret($close, $row->close_1m)),
                'return_3m_pct' => self::pct(self::ret($close, $row->close_3m)),
                'volume' => $traded ? $volume : 0.0,
                // Close × volume: merolagani's bars carry no traded amount.
                'turnover' => $traded && $volume !== null ? round($close * $volume) : 0.0,
                'volume_ratio' => $traded && $volume !== null && $medianVolume !== null && $medianVolume > 0
                    ? round($volume / $medianVolume, 2) : null,
                'market_cap' => is_int($cap) || is_float($cap) ? (float) $cap : null,
                'above_sma50' => $sessions >= 50 ? $close > (float) $row->sma50 : null,
                'above_sma200' => $sessions >= 200 ? $close > (float) $row->sma200 : null,
                'sma50' => $sessions >= 50 ? round((float) $row->sma50, 2) : null,
                'sma200' => $sessions >= 200 ? round((float) $row->sma200, 2) : null,
                'high_52w' => $full ? (float) $row->high_52w : null,
                'low_52w' => $full ? (float) $row->low_52w : null,
                'new_high' => $full && $traded ? (float) $row->high > (float) $row->prior_high : null,
                'new_low' => $full && $traded ? (float) $row->low < (float) $row->prior_low : null,
                'sessions' => $sessions,
            ];
        }

        usort($out, static fn (array $a, array $b): int => strcmp($a['symbol'], $b['symbol']));

        return $out;
    }

    /**
     * Today's breadth across the shares that traded.
     *
     * @param  list<array<string, mixed>>  $rows
     * @return array<string, mixed>
     */
    private function breadth(array $rows): array
    {
        $traded = array_values(array_filter($rows, static fn (array $r): bool => $r['traded'] && ! $r['suspect']));
        $count = static fn (array $list, callable $test): int => count(array_filter($list, $test));
        $share = static function (array $list, string $key): ?array {
            $known = array_values(array_filter($list, static fn (array $r): bool => $r[$key] !== null));
            if ($known === []) {
                return null;
            }
            $yes = count(array_filter($known, static fn (array $r): bool => $r[$key] === true));

            return ['count' => $yes, 'of' => count($known), 'pct' => round($yes / count($known) * 100, 1)];
        };

        return [
            'shares' => count($rows),
            'traded' => count($traded),
            'advancers' => $count($traded, static fn (array $r): bool => $r['change_pct'] > 0),
            'decliners' => $count($traded, static fn (array $r): bool => $r['change_pct'] < 0),
            'unchanged' => $count($traded, static fn (array $r): bool => $r['change_pct'] == 0),
            'above_sma50' => $share($rows, 'above_sma50'),
            'above_sma200' => $share($rows, 'above_sma200'),
            'new_highs' => $count($traded, static fn (array $r): bool => $r['new_high'] === true),
            'new_lows' => $count($traded, static fn (array $r): bool => $r['new_low'] === true),
        ];
    }

    /**
     * Advancers and decliners per complete market day, with the cumulative A/D line and the
     * index close beside it.
     *
     * @return list<array<string, mixed>>
     */
    private function breadthHistory(int $exchangeId, string $asOf): array
    {
        $rows = DB::select(<<<'SQL'
            with b as (
                select (p.bar_time at time zone 'UTC')::date as d, p.close::float8 as close,
                       lag(p.close::float8) over (partition by p.stock_id order by p.bar_time) as prev
                from price_bars p
                join stocks s on s.id = p.stock_id
                where p.timeframe = '1D' and s.instrument_type = ? and s.exchange_id = ? and s.is_active
                  and p.bar_time < ((?::date + 1)::timestamp at time zone 'UTC')
                  and p.bar_time >= ((?::date - ?::int)::timestamp at time zone 'UTC')
            )
            select d::text as d,
                   count(*) filter (where close > prev) as up,
                   count(*) filter (where close < prev) as down,
                   count(*) as n
            from b
            where prev is not null and prev > 0 and abs(close / prev - 1) < ?
            group by d
            order by d
            SQL, [
            InstrumentType::Equity->value, $exchangeId, $asOf, $asOf,
            // Calendar days enough for HISTORY_DAYS sessions (NEPSE trades five days a week).
            (int) ceil(self::HISTORY_DAYS * 7 / 5) + 30, self::SUSPECT_MOVE,
        ]);

        $counts = array_map(static fn ($row): int => (int) $row->n, $rows);
        sort($counts);
        $typical = $counts === [] ? 0 : $counts[intdiv(count($counts), 2)];
        $complete = array_values(array_filter($rows, static fn ($row): bool => (int) $row->n * 2 >= $typical));
        $complete = array_slice($complete, -self::HISTORY_DAYS);

        $index = [];
        foreach ($this->index->closes(null, CarbonImmutable::parse($asOf)->subDays(self::HISTORY_DAYS * 2)) as $close) {
            $index[$close['date']] = $close['close'];
        }

        $line = 0;
        $out = [];
        foreach ($complete as $row) {
            $line += (int) $row->up - (int) $row->down;
            $out[] = [
                'date' => (string) $row->d,
                'advancers' => (int) $row->up,
                'decliners' => (int) $row->down,
                'ad_line' => $line,
                'index_close' => $index[(string) $row->d] ?? null,
            ];
        }

        return $out;
    }

    /**
     * NEPSE's close on the session and its return over each window, in sessions of its own bars.
     *
     * @return array<string, mixed>|null
     */
    private function indexReturns(string $asOf): ?array
    {
        $closes = array_values(array_filter(
            $this->index->closes(100, null),
            static fn (array $c): bool => $c['date'] <= $asOf,
        ));
        $last = end($closes);
        if ($last === false) {
            return null;
        }

        $n = count($closes);
        $returns = [];
        foreach (self::WINDOWS as $window => $back) {
            $then = $closes[$n - 1 - $back]['close'] ?? null;
            $returns["return_{$window}_pct"] = self::pct(self::ret($last['close'], $then));
        }

        return ['as_of' => $last['date'], 'close' => $last['close'], ...$returns];
    }

    /**
     * Cap-weighted sector returns and their strength against NEPSE over each window.
     *
     * Weights are today's market caps from merolagani; shares without one are weighted by the
     * sector's median cap, so a missing snapshot neither drops a share nor dominates the sector.
     *
     * @param  list<array<string, mixed>>  $rows
     * @param  array<string, mixed>|null  $index
     * @return list<array<string, mixed>>
     */
    private function sectors(array $rows, ?array $index): array
    {
        $groups = [];
        foreach ($rows as $row) {
            if ($row['suspect']) {
                continue;
            }
            $groups[$row['sector'] ?? 'Other'][] = $row;
        }

        $out = [];
        foreach ($groups as $sector => $members) {
            $caps = array_values(array_filter(array_map(static fn (array $r): ?float => $r['market_cap'], $members)));
            sort($caps);
            $fallback = $caps === [] ? 1.0 : $caps[intdiv(count($caps), 2)];

            $entry = [
                'sector' => (string) $sector,
                'shares' => count($members),
                'market_cap' => array_sum($caps),
                'advancers' => count(array_filter($members, static fn (array $r): bool => $r['traded'] && $r['change_pct'] > 0)),
                'decliners' => count(array_filter($members, static fn (array $r): bool => $r['traded'] && $r['change_pct'] < 0)),
            ];

            foreach (array_keys(self::WINDOWS) as $window) {
                $field = $window === '1d' ? 'change_pct' : "return_{$window}_pct";
                $sum = 0.0;
                $weight = 0.0;
                foreach ($members as $member) {
                    if ($member[$field] === null) {
                        continue;
                    }
                    $w = $member['market_cap'] ?? $fallback;
                    $sum += $w * $member[$field];
                    $weight += $w;
                }
                $value = $weight > 0 ? round($sum / $weight, 2) : null;
                $indexValue = $index["return_{$window}_pct"] ?? null;
                $entry["return_{$window}_pct"] = $value;
                $entry["rs_{$window}_pct"] = $value !== null && is_float($indexValue) ? round($value - $indexValue, 2) : null;
            }

            $out[] = $entry;
        }

        usort($out, static fn (array $a, array $b): int => $b['market_cap'] <=> $a['market_cap']);

        return $out;
    }

    private static function ret(float $close, mixed $then): ?float
    {
        if (! is_numeric($then) || (float) $then <= 0) {
            return null;
        }

        return $close / (float) $then - 1;
    }

    private static function pct(?float $ret): ?float
    {
        return $ret === null ? null : round($ret * 100, 2);
    }
}
