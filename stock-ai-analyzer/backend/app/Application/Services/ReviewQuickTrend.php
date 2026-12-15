<?php

declare(strict_types=1);

namespace App\Application\Services;

use App\Domain\Analysis\Contracts\AnalysisEngine;
use App\Domain\Market\Enums\ReviewPeriod;
use App\Domain\Market\Models\QuickTrendReview;

/**
 * Re-tests the quick-trend setup on recent history and files the result (P7-23).
 *
 * The weekly run covers the trailing 12 months and decides whether new signals are shown as
 * trades or as watch-only (see QuickTrendHealth). The monthly run covers the trailing 3 years, for
 * the longer view by year.
 *
 * The market goes to the engine in batches, so no process ever holds years of bars for every
 * share at once. Each batch returns its finished trades; one last call summarises all of them.
 */
final readonly class ReviewQuickTrend
{
    /** Stocks per engine call: about 25 x 850 bars, a few MB of JSON. */
    public const int BATCH = 25;

    /** Calendar days of warm-up before the first signal: the setup looks back 60 sessions. */
    public const int WARMUP_DAYS = 150;

    /** Calendar days of index history before the first signal: the filter looks back 120 sessions. */
    public const int INDEX_WARMUP_DAYS = 250;

    public function __construct(
        private AnalysisEngine $engine,
        private OrdinaryShareBars $market,
        private NepseIndex $index,
    ) {}

    public function __invoke(ReviewPeriod $period): ?QuickTrendReview
    {
        $end = $this->market->newestBar();
        $stocks = $this->market->stocks();

        if ($end === null || $stocks->isEmpty()) {
            return null;
        }

        $start = $end->subMonths($period->months())->startOfDay();
        $since = $start->subDays(self::WARMUP_DAYS);
        $trades = [];
        $tested = 0;

        foreach ($stocks->chunk(self::BATCH) as $chunk) {
            $batch = $this->market->bars($chunk->values(), BuildMarketPulse::MIN_BARS, since: $since);

            if ($batch === []) {
                continue;
            }

            $tested += count($batch);
            $result = $this->engine->quickTrendTrades([
                'stocks' => $batch,
                'start' => $start->toIso8601ZuluString(),
            ]);

            foreach (is_array($result['trades'] ?? null) ? $result['trades'] : [] as $trade) {
                if (is_array($trade)) {
                    $trades[] = $trade;
                }
            }
        }

        $summary = $this->engine->quickTrendSummary([
            'trades' => $trades,
            'start' => $start->toDateString(),
            'end' => $end->toDateString(),
            // With the index the summary splits the trades by market backdrop (`by_market`), so
            // every re-test also measures the market filter (P7-13c). 120 sessions of warm-up.
            'index' => $this->index->closes(since: $start->subDays(self::INDEX_WARMUP_DAYS)),
        ]);

        $average = $summary['average_r'] ?? null;

        return QuickTrendReview::query()->updateOrCreate(
            ['period' => $period->value, 'as_of' => $end->toDateString()],
            [
                'starts_on' => $start->toDateString(),
                'stock_count' => $tested,
                'trade_count' => count($trades),
                'average_r' => is_numeric($average) ? (float) $average : null,
                'summary' => $summary,
            ],
        );
    }
}
