<?php

declare(strict_types=1);

namespace App\Application\Services\Terminal;

use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use App\Domain\Terminal\PumpStage;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * The pump-and-dump watch (P9-08): every evening, after the floorsheet import, each ordinary
 * share's pump-like stage (`PumpStage`) and its raw-trade red flags are written to
 * `broker_signals` for that session.
 *
 * Red flags, each judged against the market's own range over the last FLAG_SESSIONS sessions (a
 * flag needs the top 1%):
 *  - crossing   the share of volume where the same broker sat on both sides
 *  - circular   the largest broker pair trading the share back and forth (2 × min(A→B, B→A))
 *  - hhi        how concentrated the buying was across brokers
 *
 * None of this is a finding of manipulation. A broker trades for many clients; same-broker
 * crossing is often two of its clients meeting. These are patterns worth a look, and the panel
 * says so.
 */
final readonly class BrokerSignals
{
    public const int FLAG_SESSIONS = 5;

    public const float FLAG_QUANTILE = 0.99;

    /** A flag needs this many trades in the share that session, so a single print cannot raise one. */
    public const int MIN_TRADES = 20;

    /** Below this 20-session median turnover (NPR) a share is thin: easy to push around. */
    public const float THIN_TURNOVER = 5_000_000;

    /** Sessions back the markup's leading buyers are read from. */
    public const int LEADER_SESSIONS = 10;

    /**
     * What P9-04/05/06 measured on 2026-12-01; shown with every view. Update with the study.
     */
    public const array RESEARCH = [
        'tested' => '2026-12-01',
        'markup_events' => 1043,
        'collapse_after_markup_pct' => 25,
        'collapse_any_day_pct' => 13,
        'ride_markup' => 'Buying on day 1 of a run and holding 10 sessions lost 2.2% a month on average (t −3.0, 2012–2026, after costs).',
        'buy_accumulation' => 'Buying the quiet-accumulation stage lost 0.75% a trade after costs (t −2.5, May–Nov 2026). Not a buy signal.',
    ];

    public function __construct(private BrokerFlows $flows) {}

    /**
     * Classify every ordinary share on the latest imported floorsheet session.
     *
     * @return array{session: string|null, rows: int, stages: array<string, int>, flags: int}
     */
    public function compute(): array
    {
        $session = $this->latestSession();
        if ($session === null) {
            return ['session' => null, 'rows' => 0, 'stages' => [], 'flags' => 0];
        }

        /** @var array<int, string> $stocks */
        $stocks = Stock::query()->ordinaryShares()->pluck('symbol', 'id')->all();
        $bars = $this->bars(array_keys($stocks), $session);
        $top = $this->flows->topFifth($session);
        $flags = $this->flags($session);
        $sessions = $this->floorsheetSessions($session, 40);

        $rows = [];
        $stages = [];
        $flagged = 0;
        foreach ($bars as $stockId => $series) {
            $last = $series[count($series) - 1] ?? null;
            if ($last === null || $last['date'] !== $session) {
                continue;
            }
            $markup = PumpStage::lastMarkup($series);
            $leadersNet = [];
            $leaders = [];
            if ($markup !== null) {
                $leaders = $this->leaders($stockId, $series[$markup]['date'], $sessions);
                $leadersNet = $this->leadersNet($stockId, $leaders, array_slice($sessions, -PumpStage::SELL_OF));
            }
            $result = PumpStage::classify($series, $leadersNet, isset($top[$stockId]));
            $shareFlags = $flags[$stockId] ?? [];
            if ($result['stage'] === null && $shareFlags === []) {
                continue;
            }

            $details = [
                'evidence' => $result['evidence'],
                'flags' => $shareFlags,
                'leaders' => $leaders,
                'thin' => $this->turnover($series) < self::THIN_TURNOVER,
                'turnover_median' => round($this->turnover($series)),
            ];
            if ($markup !== null) {
                $from = $series[max(0, $markup - PumpStage::WINDOW)]['date'];
                $details['markup_date'] = $series[$markup]['date'];
                $details['news_since_run'] = DB::table('news_item_stock as l')
                    ->join('news_items as n', 'n.id', '=', 'l.news_item_id')
                    ->where('l.stock_id', $stockId)
                    ->where('n.published_at', '>=', $from)
                    ->count();
            }
            $rows[] = [
                'stock_id' => $stockId,
                'session' => $session,
                'stage' => $result['stage'],
                'details' => json_encode($details, JSON_THROW_ON_ERROR),
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if ($result['stage'] !== null) {
                $stages[$result['stage']] = ($stages[$result['stage']] ?? 0) + 1;
            }
            if ($shareFlags !== []) {
                $flagged++;
            }
        }

        DB::transaction(function () use ($session, $rows): void {
            DB::table('broker_signals')->where('session', $session)->delete();
            foreach (array_chunk($rows, 500) as $chunk) {
                DB::table('broker_signals')->insert($chunk);
            }
        });
        Cache::forget($this->cacheKey($session));

        return ['session' => $session, 'rows' => count($rows), 'stages' => $stages, 'flags' => $flagged];
    }

    /**
     * The `PUMP` panel: every share with a stage or a flag on the newest computed session.
     *
     * @return array<string, mixed>|null
     */
    public function market(): ?array
    {
        $session = DB::table('broker_signals')->max('session');
        if (! is_string($session)) {
            return null;
        }
        $session = substr($session, 0, 10);

        return Cache::remember($this->cacheKey($session), now()->addDay(), function () use ($session): array {
            $rows = DB::table('broker_signals as b')
                ->join('stocks as s', 's.id', '=', 'b.stock_id')
                ->where('b.session', $session)
                ->orderBy('s.symbol')
                ->get(['s.symbol', 's.name', 's.sector', 'b.stage', 'b.details']);

            return [
                'session' => $session,
                'research' => self::RESEARCH,
                'rows' => $rows->map(fn (object $r): array => [
                    'symbol' => (string) $r->symbol,
                    'name' => $r->name === null ? null : (string) $r->name,
                    'sector' => $r->sector === null ? null : (string) $r->sector,
                    'stage' => $r->stage === null ? null : (string) $r->stage,
                    ...$this->decode((string) $r->details),
                ])->all(),
            ];
        });
    }

    /**
     * One share's latest reading and its stages over the last 30 computed sessions.
     *
     * @return array<string, mixed>
     */
    public function stock(Stock $stock): array
    {
        $history = DB::table('broker_signals')
            ->where('stock_id', $stock->id)
            ->orderByDesc('session')
            ->limit(30)
            ->get(['session', 'stage', 'details']);
        $latest = DB::table('broker_signals')->max('session');
        $current = $history->first();
        $isCurrent = $current !== null && is_string($latest) && substr((string) $current->session, 0, 10) === substr($latest, 0, 10);

        return [
            'symbol' => $stock->symbol,
            'session' => is_string($latest) ? substr($latest, 0, 10) : null,
            'current' => $isCurrent ? [
                'stage' => $current->stage === null ? null : (string) $current->stage,
                ...$this->decode((string) $current->details),
            ] : null,
            'history' => $history->map(static fn (object $r): array => [
                'session' => substr((string) $r->session, 0, 10),
                'stage' => $r->stage === null ? null : (string) $r->stage,
            ])->all(),
            'research' => self::RESEARCH,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function decode(string $json): array
    {
        $data = json_decode($json, true, 512, JSON_THROW_ON_ERROR);

        return is_array($data) ? $data : [];
    }

    private function cacheKey(string $session): string
    {
        return "terminal:pump:v1:{$session}";
    }

    private function latestSession(): ?string
    {
        $session = DB::table('floorsheet_days')->whereIn('status', ['complete', 'partial'])->max('session');

        return is_string($session) ? substr($session, 0, 10) : null;
    }

    /**
     * @return list<string> imported floorsheet sessions up to `$session`, oldest first
     */
    private function floorsheetSessions(string $session, int $n): array
    {
        return array_reverse(array_values(DB::table('floorsheet_days')
            ->whereIn('status', ['complete', 'partial'])
            ->where('session', '<=', $session)
            ->orderByDesc('session')
            ->limit($n)
            ->pluck('session')
            ->map(static fn (mixed $d): string => substr((string) $d, 0, 10))
            ->all()));
    }

    /**
     * The top net buyers over the LEADER_SESSIONS floorsheet sessions ending on the markup day.
     *
     * @param  list<string>  $sessions
     * @return list<int>
     */
    private function leaders(int $stockId, string $markupDate, array $sessions): array
    {
        $upTo = array_values(array_filter($sessions, static fn (string $s): bool => $s <= $markupDate));
        $window = array_slice($upTo, -self::LEADER_SESSIONS);
        if ($window === []) {
            return [];
        }

        return array_values(array_map(intval(...), DB::table('broker_flows')
            ->where('stock_id', $stockId)
            ->whereIn('session', $window)
            ->groupBy('broker_no')
            ->havingRaw('sum(buy_quantity - sell_quantity) > 0')
            ->orderByRaw('sum(buy_quantity - sell_quantity) desc')
            ->limit(BrokerFlows::CONCENTRATION_TOP)
            ->pluck('broker_no')
            ->all()));
    }

    /**
     * @param  list<int>  $leaders
     * @param  list<string>  $sessions
     * @return list<float> the leaders' combined net quantity per session, oldest first
     */
    private function leadersNet(int $stockId, array $leaders, array $sessions): array
    {
        if ($leaders === [] || $sessions === []) {
            return [];
        }
        $net = DB::table('broker_flows')
            ->where('stock_id', $stockId)
            ->whereIn('session', $sessions)
            ->whereIn('broker_no', $leaders)
            ->groupBy('session')
            ->selectRaw('session::text as session, sum(buy_quantity - sell_quantity)::float8 as net')
            ->pluck('net', 'session')
            ->all();

        return array_map(static fn (string $s): float => (float) ($net[$s] ?? 0.0), $sessions);
    }

    /**
     * Raw-trade red flags on `$session`, each against the market's top 1% over the last
     * FLAG_SESSIONS sessions.
     *
     * @return array<int, array<string, array<string, mixed>>> stock id => flag => detail
     */
    private function flags(string $session): array
    {
        $sessions = $this->floorsheetSessions($session, self::FLAG_SESSIONS);
        $marks = implode(',', array_fill(0, count($sessions), '?'));
        if ($sessions === []) {
            return [];
        }

        $rows = DB::select(
            "with t as (
                select stock_id, session, buyer, seller, quantity from floorsheet_trades
                where session in ({$marks}) and stock_id is not null
            ), totals as (
                select stock_id, session, sum(quantity)::float8 as q, count(*) as n,
                       sum(quantity) filter (where buyer = seller)::float8 as crossed
                from t group by stock_id, session
            ), buyers as (
                select stock_id, session, buyer, sum(quantity)::float8 as q from t group by 1, 2, 3
            ), hhi as (
                select b.stock_id, b.session, sum((b.q / tt.q) ^ 2) as hhi
                from buyers b join totals tt using (stock_id, session) group by 1, 2
            ), pairs as (
                select stock_id, session, least(buyer, seller) as a, greatest(buyer, seller) as b,
                       sum(quantity) filter (where seller < buyer)::float8 as ab,
                       sum(quantity) filter (where seller > buyer)::float8 as ba
                from t where buyer <> seller group by 1, 2, 3, 4
            ), circular as (
                select distinct on (p.stock_id, p.session) p.stock_id, p.session, p.a, p.b,
                       2 * least(coalesce(p.ab, 0), coalesce(p.ba, 0)) / tt.q as share
                from pairs p join totals tt using (stock_id, session)
                order by p.stock_id, p.session, least(coalesce(p.ab, 0), coalesce(p.ba, 0)) desc
            )
            select tt.stock_id, tt.session::text as session, tt.n, coalesce(tt.crossed, 0) / tt.q as crossing,
                   h.hhi, c.share as circular, c.a, c.b
            from totals tt
            join hhi h using (stock_id, session)
            left join circular c using (stock_id, session)
            where tt.q > 0",
            $sessions,
        );

        $values = ['crossing' => [], 'circular' => [], 'hhi' => []];
        foreach ($rows as $r) {
            if ((int) $r->n < self::MIN_TRADES) {
                continue;
            }
            foreach (array_keys($values) as $name) {
                $values[$name][] = (float) ($r->{$name} ?? 0.0);
            }
        }
        $cuts = [];
        foreach ($values as $name => $list) {
            $cuts[$name] = self::quantile($list, self::FLAG_QUANTILE);
        }

        $out = [];
        foreach ($rows as $r) {
            if ($r->session !== $session || (int) $r->n < self::MIN_TRADES) {
                continue;
            }
            foreach (array_keys($values) as $name) {
                $v = (float) ($r->{$name} ?? 0.0);
                $cut = $cuts[$name];
                if ($cut !== null && $v > 0 && $v >= $cut) {
                    $detail = ['value_pct' => round($v * 100, 1), 'market_p99_pct' => round($cut * 100, 1)];
                    if ($name === 'circular') {
                        $detail['pair'] = [(int) $r->a, (int) $r->b];
                    }
                    $out[(int) $r->stock_id][$name] = $detail;
                }
            }
        }

        return $out;
    }

    /**
     * @param  list<float>  $values
     */
    private static function quantile(array $values, float $q): ?float
    {
        if (count($values) < 50) {
            return null;
        }
        sort($values);
        $pos = $q * (count($values) - 1);
        $lo = (int) floor($pos);
        $hi = (int) ceil($pos);

        return $values[$lo] + ($values[$hi] - $values[$lo]) * ($pos - $lo);
    }

    /**
     * @param  list<array{date: string, high: float, low: float, close: float, volume: float}>  $series
     */
    private function turnover(array $series): float
    {
        $recent = array_map(static fn (array $b): float => $b['close'] * $b['volume'], array_slice($series, -20));
        if ($recent === []) {
            return 0.0;
        }
        sort($recent);
        $n = count($recent);

        return $n % 2 === 1 ? $recent[intdiv($n, 2)] : ($recent[$n / 2 - 1] + $recent[$n / 2]) / 2;
    }

    /**
     * The last PumpStage::BARS daily bars of each share up to `$asOf`, oldest first.
     *
     * @param  list<int>  $ids
     * @return array<int, list<array{date: string, high: float, low: float, close: float, volume: float}>>
     */
    private function bars(array $ids, string $asOf): array
    {
        if ($ids === []) {
            return [];
        }
        $recent = DB::table('price_bars')
            ->select(['stock_id', 'bar_time', 'high', 'low', 'close', 'volume'])
            ->selectRaw('row_number() over (partition by stock_id order by bar_time desc) as rn')
            ->where('timeframe', Timeframe::D1->value)
            ->whereIn('stock_id', $ids)
            ->where('close', '>', 0)
            ->whereRaw("bar_time < ((?::date + 1)::timestamp at time zone 'UTC')", [$asOf]);
        $rows = DB::query()->fromSub($recent, 'r')
            ->where('rn', '<=', PumpStage::BARS)
            ->orderBy('stock_id')->orderBy('bar_time')
            ->selectRaw("stock_id, (bar_time at time zone 'UTC')::date::text as date, high::float8 as high, low::float8 as low, close::float8 as close, coalesce(volume, 0)::float8 as volume")
            ->get();

        $out = [];
        foreach ($rows as $r) {
            $out[(int) $r->stock_id][] = [
                'date' => (string) $r->date,
                'high' => (float) $r->high,
                'low' => (float) $r->low,
                'close' => (float) $r->close,
                'volume' => (float) $r->volume,
            ];
        }

        return $out;
    }
}
