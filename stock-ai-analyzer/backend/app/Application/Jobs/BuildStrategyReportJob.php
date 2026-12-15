<?php

declare(strict_types=1);

namespace App\Application\Jobs;

use App\Application\Services\BuildStrategyReport;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Log;

/**
 * Builds the day's quant model and investor-style screens once the bars have landed (Phase 7.8).
 */
final class BuildStrategyReportJob implements ShouldQueue
{
    use Queueable;

    public int $tries = 2;

    /** One engine call over the whole market's history: about ten seconds of engine time. */
    public int $timeout = 600;

    /** @var list<int> */
    public array $backoff = [300];

    public function __construct()
    {
        $this->onQueue('market-scan');
    }

    public function handle(BuildStrategyReport $build): void
    {
        $report = $build();

        Log::info('strategies.built', [
            'as_of' => $report?->as_of->toDateString(),
            'stocks' => $report?->stock_count,
        ]);
    }
}
