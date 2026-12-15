<?php

declare(strict_types=1);

namespace App\Application\Services\Terminal;

use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * Everything the `EQS` screener and the `RV` peer table filter on (Phase 8.3), one row per current
 * ordinary share:
 *  - the market monitor's reading (returns, volume, averages, 52-week range)
 *  - merolagani fundamentals (P/E, P/BV, EPS, book value, the last cash dividend as a yield)
 *  - Wilder RSI 14 from the stored closes
 *  - the latest scanner decision and setup score, and the quant model's percentile
 *
 * About 280 rows, so the browser filters and sorts them; the server's job is to assemble them once
 * per session and say how fresh each source is.
 */
final readonly class ScreenUniverse
{
    private const string CACHE_VERSION = 'v2';

    public const int RSI_PERIOD = 14;

    /** Closes read per share for the RSI; Wilder's smoothing has settled long before this. */
    private const int RSI_BARS = 150;

    public function __construct(private MarketMonitor $monitor) {}

    /**
     * @return array<string, mixed>|null null with no market data
     */
    public function __invoke(): ?array
    {
        $reading = ($this->monitor)();
        if ($reading === null) {
            return null;
        }

        /** @var string $asOf */
        $asOf = $reading['as_of'];
        $scanDate = DB::table('market_scans')->where('scanned_on', '<=', $asOf)->max('scanned_on');
        $strategy = DB::table('strategy_reports')->where('as_of', '<=', $asOf)->orderByDesc('as_of')->first(['id', 'as_of']);

        $key = sprintf(
            'terminal:screen:%s:%s:%d:%s:%s',
            self::CACHE_VERSION,
            $asOf,
            count($reading['shares']),
            is_string($scanDate) ? $scanDate : 'none',
            $strategy === null ? 'none' : (string) $strategy->as_of,
        );

        /** @var array<string, mixed> */
        return Cache::remember($key, now()->addDay(), fn (): array => $this->build(
            $reading,
            is_string($scanDate) ? $scanDate : null,
            $strategy === null ? null : (int) $strategy->id,
            $strategy === null ? null : (string) $strategy->as_of,
        ));
    }

    /**
     * @param  array<string, mixed>  $reading
     * @return array<string, mixed>
     */
    private function build(array $reading, ?string $scanDate, ?int $strategyId, ?string $strategyAsOf): array
    {
        /** @var list<array<string, mixed>> $shares */
        $shares = $reading['shares'];
        $symbols = array_map(static fn (array $s): string => (string) $s['symbol'], $shares);

        $stocks = Stock::query()->whereIn('symbol', $symbols)->ordinaryShares()->get(['id', 'symbol', 'metadata'])->keyBy('symbol');
        $ids = array_values(array_map(static fn (Stock $s): int => $s->id, $stocks->all()));
        $rsi = $this->rsi($ids, (string) $reading['as_of']);
        $scans = $this->scans($ids, $scanDate);
        $quant = $this->quant($strategyId);

        $rows = [];
        foreach ($shares as $share) {
            $stock = $stocks->get($share['symbol']);
            if ($stock === null) {
                continue;
            }
            $m = is_array($stock->metadata['merolagani'] ?? null) ? $stock->metadata['merolagani'] : [];
            $close = (float) $share['close'];
            $cash = self::number($m['cash_dividend_pct'] ?? null);
            $par = self::number($m['paidup_value'] ?? null) ?? 100.0;
            $high = $share['high_52w'];
            $low = $share['low_52w'];
            $scan = $scans[$stock->id] ?? null;

            $rows[] = [
                ...$share,
                'pe_ratio' => self::number($m['pe_ratio'] ?? null),
                'pbv' => self::number($m['pbv'] ?? null),
                'eps' => self::number($m['eps'] ?? null),
                'book_value' => self::number($m['book_value'] ?? null),
                'cash_dividend_pct' => $cash,
                'bonus_dividend_pct' => self::number($m['bonus_dividend_pct'] ?? null),
                // The last cash dividend (a % of the paid-up value) against today's price.
                'dividend_yield_pct' => $cash !== null && $close > 0 ? round($cash * $par / 100 / $close * 100, 2) : null,
                'fundamentals_as_of' => is_string($m['fetched_at'] ?? null) ? substr($m['fetched_at'], 0, 10) : null,
                'rsi14' => $rsi[$stock->id] ?? null,
                'vs_sma50_pct' => $share['sma50'] ? round(($close / $share['sma50'] - 1) * 100, 2) : null,
                'vs_sma200_pct' => $share['sma200'] ? round(($close / $share['sma200'] - 1) * 100, 2) : null,
                'range_52w_pct' => is_float($high) && is_float($low) && $high > $low ? round(($close - $low) / ($high - $low) * 100, 1) : null,
                'decision' => $scan['decision'] ?? null,
                'setup_score' => $scan['setup_score'] ?? null,
                'bias' => $scan['bias'] ?? null,
                'quant_pct' => $quant[$share['symbol']] ?? null,
            ];
        }

        return [
            'as_of' => $reading['as_of'],
            'scan_as_of' => $scanDate,
            'quant_as_of' => $strategyAsOf,
            'rows' => $rows,
        ];
    }

    /**
     * Wilder RSI over the last RSI_BARS closes up to the session: seeded with the simple average of
     * the first 14 gains and losses, as TA-Lib and the engine do.
     *
     * @param  list<int>  $ids
     * @return array<int, float>
     */
    private function rsi(array $ids, string $asOf): array
    {
        if ($ids === []) {
            return [];
        }

        $recent = DB::table('price_bars')
            ->select(['stock_id', 'bar_time', 'close'])
            ->selectRaw('row_number() over (partition by stock_id order by bar_time desc) as rn')
            ->where('timeframe', Timeframe::D1->value)
            ->whereIn('stock_id', $ids)
            ->where('close', '>', 0)
            ->whereRaw("bar_time < ((?::date + 1)::timestamp at time zone 'UTC')", [$asOf]);

        $rows = DB::query()->fromSub($recent, 'r')
            ->where('rn', '<=', self::RSI_BARS)
            ->orderBy('stock_id')->orderBy('bar_time')
            ->get(['stock_id', 'close'])
            ->groupBy('stock_id');

        $out = [];
        foreach ($rows as $id => $bars) {
            $value = self::wilder(array_values(array_map(static fn (object $b): float => (float) $b->close, $bars->all())), self::RSI_PERIOD);
            if ($value !== null) {
                $out[(int) $id] = $value;
            }
        }

        return $out;
    }

    /**
     * @param  list<float>  $closes  oldest first
     */
    public static function wilder(array $closes, int $period): ?float
    {
        if (count($closes) <= $period) {
            return null;
        }
        $gain = 0.0;
        $loss = 0.0;
        for ($i = 1; $i <= $period; $i++) {
            $change = $closes[$i] - $closes[$i - 1];
            $gain += max($change, 0.0);
            $loss += max(-$change, 0.0);
        }
        $gain /= $period;
        $loss /= $period;
        for ($i = $period + 1, $n = count($closes); $i < $n; $i++) {
            $change = $closes[$i] - $closes[$i - 1];
            $gain = ($gain * ($period - 1) + max($change, 0.0)) / $period;
            $loss = ($loss * ($period - 1) + max(-$change, 0.0)) / $period;
        }
        if ($gain + $loss == 0.0) {
            return 50.0;
        }

        return round(100 * $gain / ($gain + $loss), 1);
    }

    /**
     * @param  list<int>  $ids
     * @return array<int, array{decision: string|null, setup_score: int|null, bias: string|null}>
     */
    private function scans(array $ids, ?string $scanDate): array
    {
        if ($scanDate === null || $ids === []) {
            return [];
        }
        $out = [];
        foreach (DB::table('market_scans')->where('scanned_on', $scanDate)->whereIn('stock_id', $ids)->whereNull('error_code')
            ->get(['stock_id', 'decision', 'setup_score', 'bias']) as $row) {
            $out[(int) $row->stock_id] = [
                'decision' => $row->decision === null ? null : (string) $row->decision,
                'setup_score' => $row->setup_score === null ? null : (int) $row->setup_score,
                'bias' => $row->bias === null ? null : (string) $row->bias,
            ];
        }

        return $out;
    }

    /**
     * The quant model's cross-sectional percentile (0–100) per symbol.
     *
     * @return array<string, float>
     */
    private function quant(?int $strategyId): array
    {
        if ($strategyId === null) {
            return [];
        }
        $scores = DB::table('strategy_reports')->where('id', $strategyId)->selectRaw("payload->'quant'->'scores' as scores")->value('scores');
        $decoded = is_string($scores) ? json_decode($scores, true) : null;
        if (! is_array($decoded)) {
            return [];
        }
        $out = [];
        foreach ($decoded as $symbol => $value) {
            if (is_numeric($value)) {
                $out[(string) $symbol] = round((float) $value, 1);
            }
        }

        return $out;
    }

    private static function number(mixed $value): ?float
    {
        return is_int($value) || is_float($value) ? (float) $value : null;
    }
}
