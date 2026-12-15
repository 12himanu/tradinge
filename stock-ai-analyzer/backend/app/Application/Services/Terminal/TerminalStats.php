<?php

declare(strict_types=1);

namespace App\Application\Services\Terminal;

use App\Application\Services\NepseIndex;
use App\Domain\Analysis\Contracts\AnalysisEngine;
use App\Domain\Analysis\Exceptions\EngineRequestFailed;
use App\Domain\Analysis\Exceptions\EngineUnavailable;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * `COMP`, `CORR`, `HRA` and `BETA` (Phase 8.2): the whole daily close history of a few shares and
 * the NEPSE index, sent to the engine's `/v1/stats`.
 *
 * NEPSE is always added as the benchmark, so every share gets its beta and every comparison has
 * the market beside it. The result is cached until any of the series gains a bar.
 */
final readonly class TerminalStats
{
    private const string CACHE_VERSION = 'v1';

    /** The engine takes 12 series; one place is the index's. */
    public const int MAX_SHARES = 11;

    public const array CORRELATION_WINDOWS = [60, 120, 250];

    public function __construct(
        private AnalysisEngine $engine,
        private NepseIndex $index,
    ) {}

    /**
     * @param  list<string>  $symbols
     * @return array{result: array<string, mixed>|null, unknown: list<string>}
     *
     * @throws EngineUnavailable
     * @throws EngineRequestFailed
     */
    public function forSymbols(array $symbols, int $window): array
    {
        $symbols = array_values(array_unique(array_map(
            static fn (string $s): string => strtoupper(trim($s)),
            array_filter($symbols, static fn (string $s): bool => trim($s) !== ''),
        )));

        $exchange = Exchange::query()->where('code', 'NEPSE')->first();
        $stocks = $exchange === null ? collect() : Stock::query()
            ->where('exchange_id', $exchange->id)
            ->whereIn('symbol', $symbols)
            ->get(['id', 'symbol', 'name'])
            ->keyBy('symbol');

        $known = array_values(array_filter($symbols, static fn (string $s): bool => $stocks->has($s)));
        $unknown = array_values(array_diff($symbols, $known));

        /** @var list<Stock> $ordered */
        $ordered = array_map(static fn (string $s): Stock => $stocks->get($s), array_slice($known, 0, self::MAX_SHARES));

        return ['result' => $this->compute($ordered, $window), 'unknown' => $unknown];
    }

    /**
     * The sector's largest shares by market cap, for `CORR <sector>`.
     *
     * @return list<string>
     */
    public function sectorSymbols(string $sector): array
    {
        /** @var list<string> */
        return Stock::query()
            ->ordinaryShares()
            ->where('is_active', true)
            ->where('sector', $sector)
            ->get(['symbol', 'metadata'])
            ->sortByDesc(static function (Stock $stock): float {
                $cap = $stock->metadata['merolagani']['market_cap'] ?? null;

                return is_int($cap) || is_float($cap) ? (float) $cap : 0.0;
            })
            ->take(self::MAX_SHARES)
            ->pluck('symbol')
            ->values()
            ->all();
    }

    /**
     * @param  list<Stock>  $stocks
     * @return array<string, mixed>|null null when no share has two bars
     */
    private function compute(array $stocks, int $window): ?array
    {
        $index = $this->index->stock();
        $members = $stocks;
        if ($index !== null && ! in_array($index->id, array_map(static fn (Stock $s): int => $s->id, $stocks), true)) {
            $members[] = $index;
        }
        if ($stocks === [] || $members === []) {
            return null;
        }

        $ids = array_map(static fn (Stock $s): int => $s->id, $members);
        // Raw rows, not models: the aggregate columns are not PriceBar attributes.
        $newest = DB::table('price_bars')
            ->where('timeframe', Timeframe::D1->value)
            ->whereIn('stock_id', $ids)
            ->selectRaw('stock_id, max(bar_time) as t, count(*) as n')
            ->groupBy('stock_id')
            ->orderBy('stock_id')
            ->get()
            ->map(static fn (object $row): string => implode(':', array_map(strval(...), (array) $row)))
            ->implode('|');

        $key = 'terminal:stats:'.self::CACHE_VERSION.':'.$window.':'.md5(implode(',', $ids).'#'.$newest);

        /** @var array<string, mixed>|null */
        return Cache::remember($key, now()->addDay(), function () use ($members, $index, $window): ?array {
            $series = [];
            foreach ($members as $stock) {
                $closes = $this->closes($stock);
                if (count($closes['dates']) < 2) {
                    continue;
                }
                $series[] = [
                    'key' => $stock->symbol,
                    'label' => $stock->name,
                    ...$closes,
                ];
            }

            $shares = array_filter($series, static fn (array $s): bool => $index === null || $s['key'] !== $index->symbol);
            if ($shares === []) {
                return null;
            }

            $hasIndex = $index !== null && count($series) > count($shares);

            return $this->engine->stats([
                'series' => $series,
                'benchmark' => $hasIndex ? $index->symbol : null,
                'correlation_window' => $window,
            ]);
        });
    }

    /**
     * Every positive daily close, oldest first.
     *
     * @return array{dates: list<string>, closes: list<float>}
     */
    private function closes(Stock $stock): array
    {
        $dates = [];
        $closes = [];
        $rows = PriceBar::query()
            ->where('stock_id', $stock->id)
            ->where('timeframe', Timeframe::D1->value)
            ->where('close', '>', 0)
            ->orderBy('bar_time')
            ->get(['bar_time', 'close']);

        foreach ($rows as $row) {
            $day = $row->bar_time->toDateString();
            // Two bars on one day (a re-import across time zones) would break the engine's order check.
            if ($dates !== [] && end($dates) === $day) {
                $closes[count($closes) - 1] = (float) $row->close;

                continue;
            }
            $dates[] = $day;
            $closes[] = (float) $row->close;
        }

        return ['dates' => $dates, 'closes' => $closes];
    }
}
