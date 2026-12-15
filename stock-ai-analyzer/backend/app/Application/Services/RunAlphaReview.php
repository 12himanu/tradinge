<?php

declare(strict_types=1);

namespace App\Application\Services;

use App\Domain\Analysis\Contracts\AnalysisEngine;
use App\Domain\Market\Models\AlphaPosition;
use App\Domain\Market\Models\AlphaReview;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\Stock;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

/**
 * The weekly review of the alpha portfolio (Phase 7.9).
 *
 * Sends the whole market's history and the open positions to the engine. Then files its answer in
 * one transaction: the exits close their positions, the entries open new ones, and the review row
 * carries the week's return onto the running value of the portfolio and of the market.
 *
 * A review runs once per trading day of data. Running it again on the same data returns the filed
 * review unless `$force` is set. Forcing undoes that review first (reopens what it closed, deletes
 * what it opened), so the record never holds two answers for one week.
 */
final readonly class RunAlphaReview
{
    public function __construct(
        private AnalysisEngine $engine,
        private MarketHistoryColumns $columns,
        private OrdinaryShareBars $market,
    ) {}

    public function __invoke(bool $force = false): ?AlphaReview
    {
        $newest = $this->market->newestBar()?->toDateString();
        $latest = $this->latest();

        if ($latest !== null && $newest !== null && $latest->as_of->toDateString() >= $newest) {
            if (! $force) {
                return $latest;
            }
            $this->undo($latest);
            $latest = $this->latest();
        }

        $open = AlphaPosition::query()->open()->orderBy('id')->get();
        $columns = $this->columns->build(array_values($open->pluck('stock_id')->filter()->map(fn ($id): int => (int) $id)->all()));

        if ($columns === []) {
            return null;
        }

        $result = $this->engine->alphaPortfolio([
            'stocks' => $columns,
            'holdings' => $open->map(fn (AlphaPosition $position): array => [
                'symbol' => $position->symbol,
                'opened_on' => $position->opened_on->toDateString(),
                'entry_price' => $position->entry_price,
            ])->values()->all(),
            'previous_review' => $latest?->as_of->toDateString(),
            'with_backtest' => true,
        ]);

        $asOf = $result['as_of'] ?? null;
        if (! is_string($asOf)) {
            return null;
        }

        // The newest bar overall can belong to a share outside the ranked set (the index, a fund),
        // so the check above can miss: never file a second answer for data already reviewed.
        if ($latest !== null && $latest->as_of->toDateString() >= CarbonImmutable::parse($asOf)->toDateString()) {
            return $latest;
        }

        return DB::transaction(fn (): AlphaReview => $this->file($result, $asOf, $latest, count($columns)));
    }

    private function latest(): ?AlphaReview
    {
        return AlphaReview::query()->orderByDesc('as_of')->first();
    }

    /**
     * @param  array<string, mixed>  $result
     */
    private function file(array $result, string $asOf, ?AlphaReview $previous, int $stockCount): AlphaReview
    {
        $week = is_array($result['week'] ?? null) ? $result['week'] : null;
        $weekPct = $week !== null ? $this->number($week['return_pct'] ?? null) : null;
        $benchPct = $week !== null ? $this->number($week['benchmark_pct'] ?? null) : null;
        $entries = $this->rows($result['entries'] ?? []);
        $exits = $this->rows($result['exits'] ?? []);

        $review = AlphaReview::query()->create([
            'as_of' => CarbonImmutable::parse($asOf)->toDateString(),
            'nav' => round(($previous->nav ?? AlphaReview::START_NAV) * (1 + ($weekPct ?? 0.0) / 100), 4),
            'benchmark_nav' => round(($previous->benchmark_nav ?? AlphaReview::START_NAV) * (1 + ($benchPct ?? 0.0) / 100), 4),
            'week_return_pct' => $weekPct,
            'benchmark_week_pct' => $benchPct,
            'entries' => count($entries),
            'exits' => count($exits),
            'stock_count' => $stockCount,
            'payload' => $result,
        ]);

        foreach ($exits as $exit) {
            AlphaPosition::query()->open()->where('symbol', $exit['symbol'] ?? '')->update([
                'closed_review_id' => $review->id,
                'closed_on' => $review->as_of->toDateString(),
                'exit_price' => $this->number($exit['price'] ?? null),
                'exit_code' => $exit['code'] ?? 'term',
                'exit_why' => $exit['why'] ?? null,
                'return_pct' => $this->number($exit['return_pct'] ?? null),
                'net_return_pct' => $this->number($exit['net_return_pct'] ?? null),
                'weeks_held' => $this->number($exit['weeks_held'] ?? null),
            ]);
        }

        $stockIds = $this->stockIds(array_map(fn (array $entry): string => (string) ($entry['symbol'] ?? ''), $entries));

        foreach ($entries as $entry) {
            $symbol = (string) ($entry['symbol'] ?? '');
            AlphaPosition::query()->create([
                'stock_id' => $stockIds[$symbol] ?? null,
                'symbol' => $symbol,
                'name' => $entry['name'] ?? null,
                'sector' => $entry['sector'] ?? null,
                'opened_review_id' => $review->id,
                'opened_on' => $review->as_of->toDateString(),
                'entry_price' => $this->number($entry['price'] ?? null) ?? 0.0,
                'entry_rank' => is_int($entry['rank'] ?? null) ? $entry['rank'] : null,
                'entry_percentile' => $this->number($entry['percentile'] ?? null),
                'entry_why' => $entry['why'] ?? null,
                'entry_reasons' => is_array($entry['reasons'] ?? null) ? $entry['reasons'] : null,
            ]);
        }

        return $review;
    }

    /** Puts the record back as it was before this review. */
    private function undo(AlphaReview $review): void
    {
        DB::transaction(function () use ($review): void {
            $review->opened()->delete();
            $review->closed()->update([
                'closed_review_id' => null,
                'closed_on' => null,
                'exit_price' => null,
                'exit_code' => null,
                'exit_why' => null,
                'return_pct' => null,
                'net_return_pct' => null,
                'weeks_held' => null,
            ]);
            $review->delete();
        });
    }

    /**
     * @param  list<string>  $symbols
     * @return array<string, int>
     */
    private function stockIds(array $symbols): array
    {
        $exchange = Exchange::query()->where('code', 'NEPSE')->value('id');

        if ($exchange === null || $symbols === []) {
            return [];
        }

        /** @var array<string, int> */
        return Stock::query()
            ->where('exchange_id', $exchange)
            ->whereIn('symbol', $symbols)
            ->pluck('id', 'symbol')
            ->all();
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function rows(mixed $value): array
    {
        return is_array($value) ? array_values(array_filter($value, 'is_array')) : [];
    }

    private function number(mixed $value): ?float
    {
        return is_int($value) || is_float($value) ? (float) $value : null;
    }
}
