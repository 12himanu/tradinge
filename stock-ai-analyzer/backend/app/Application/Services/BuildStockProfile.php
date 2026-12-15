<?php

declare(strict_types=1);

namespace App\Application\Services;

use App\Domain\Analysis\Contracts\AnalysisEngine;
use App\Domain\Market\Enums\ReviewPeriod;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\QuickTrendReview;
use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Cache;

/**
 * One stock as a professional trader reads it (Phase 7.6), computed by the engine.
 *
 * Cached until something it depends on changes: a new bar on this stock, or a new monthly re-test
 * (whose market-wide record the probability is blended with). A page view after that is one cache
 * read; the first one is a single fast engine call.
 */
final readonly class BuildStockProfile
{
    /** A year and a half of bars covers every measure, the 52-week range and 6 years of trades. */
    public const int MAX_BARS = 2000;

    public const int MIN_BARS = 80;

    public function __construct(
        private AnalysisEngine $engine,
        private NepseIndex $index,
    ) {}

    /**
     * @return array<string, mixed>|null null when the stock has too little history
     */
    public function __invoke(Stock $stock): ?array
    {
        $latest = PriceBar::query()
            ->where('stock_id', $stock->id)
            ->where('timeframe', Timeframe::D1->value)
            ->max('bar_time');

        if (! is_string($latest)) {
            return null;
        }

        $review = QuickTrendReview::latestFor(ReviewPeriod::Monthly);
        // The index's last bar is part of the key: its trend sizes the quick-trend ticket (P7-13c).
        $key = sprintf(
            'stock-profile:v4:%d:%s:%s:%s',
            $stock->id,
            $latest,
            $review === null ? 'none' : $review->id,
            $this->index->latestDate() ?? 'none',
        );

        /** @var array<string, mixed>|null */
        return Cache::remember($key, now()->addDay(), fn (): ?array => $this->compute($stock, $review));
    }

    /**
     * @return array<string, mixed>|null
     */
    private function compute(Stock $stock, ?QuickTrendReview $review): ?array
    {
        /** @var Collection<int, PriceBar> $rows */
        $rows = PriceBar::query()
            ->where('stock_id', $stock->id)
            ->where('timeframe', Timeframe::D1->value)
            ->orderByDesc('bar_time')
            ->limit(self::MAX_BARS)
            ->get(['bar_time', 'open', 'high', 'low', 'close', 'volume']);

        $bars = [];
        foreach ($rows->reverse() as $row) {
            [$open, $high, $low, $close] = [(float) $row->open, (float) $row->high, (float) $row->low, (float) $row->close];
            if (min($open, $high, $low, $close) <= 0 || $low > min($open, $close) || $high < max($open, $close)) {
                continue;
            }
            $bars[] = [
                'date' => $row->bar_time->toIso8601ZuluString(),
                'open' => $open,
                'high' => $high,
                'low' => $low,
                'close' => $close,
                'volume' => $row->volume !== null ? max(0.0, (float) $row->volume) : null,
            ];
        }

        if (count($bars) < self::MIN_BARS) {
            return null;
        }

        return $this->engine->stockProfile([
            'symbol' => $stock->symbol,
            'name' => $stock->name,
            'sector' => $stock->sector,
            'bars' => $bars,
            'prior' => $this->prior($review),
            'index' => $this->index->closes(),
        ]);
    }

    /**
     * The market-wide record from the latest monthly re-test, or null for the engine's backtest.
     *
     * @return array<string, mixed>|null
     */
    private function prior(?QuickTrendReview $review): ?array
    {
        if ($review === null) {
            return null;
        }

        $summary = $review->summary;
        $trades = $summary['trades'] ?? null;
        $winRate = $summary['win_rate'] ?? null;
        $average = $summary['average_r'] ?? null;

        if (! is_int($trades) || $trades < 30 || ! is_numeric($winRate) || ! is_numeric($average)) {
            return null;
        }

        return [
            'trades' => $trades,
            'win_rate' => (float) $winRate,
            'average_r' => (float) $average,
            'source' => sprintf('re-test of %s to %s', $review->starts_on->toDateString(), $review->as_of->toDateString()),
        ];
    }
}
