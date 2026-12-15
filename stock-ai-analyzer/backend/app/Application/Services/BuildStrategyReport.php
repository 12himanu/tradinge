<?php

declare(strict_types=1);

namespace App\Application\Services;

use App\Domain\Analysis\Contracts\AnalysisEngine;
use App\Domain\Market\Models\StrategyReport;
use Carbon\CarbonImmutable;

/**
 * Sends every current ordinary share's whole daily history and latest fundamentals to the engine,
 * and files the quant model and investor-style screens it returns (Phase 7.8).
 *
 * The quant model ranks the whole market on each session, so unlike the weekly re-test it cannot
 * be sent in batches (see MarketHistoryColumns).
 */
final readonly class BuildStrategyReport
{
    public function __construct(
        private AnalysisEngine $engine,
        private MarketHistoryColumns $market,
    ) {}

    public function __invoke(): ?StrategyReport
    {
        $columns = $this->market->build();

        if ($columns === []) {
            return null;
        }

        $result = $this->engine->strategies(['stocks' => $columns]);
        $asOf = $result['quant']['as_of'] ?? null;

        if (! is_string($asOf)) {
            return null;
        }

        return StrategyReport::query()->updateOrCreate(
            ['as_of' => CarbonImmutable::parse($asOf)->toDateString()],
            ['stock_count' => count($columns), 'payload' => $result],
        );
    }
}
