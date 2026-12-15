<?php

declare(strict_types=1);

namespace App\Application\Jobs;

use App\Application\Services\BuildMarketPulse;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Log;

/**
 * Builds the day's market pulse once the bars have landed (chained after the merolagani sync).
 */
final class BuildMarketPulseJob implements ShouldQueue
{
    use Queueable;

    public int $tries = 3;

    public int $timeout = 300;

    /** @var list<int> */
    public array $backoff = [60, 300];

    public function __construct()
    {
        $this->onQueue('market-scan');
    }

    public function handle(BuildMarketPulse $build): void
    {
        $pulse = $build();

        Log::info('pulse.built', [
            'as_of' => $pulse?->as_of->toDateString(),
            'stocks' => $pulse?->stock_count,
            'signals' => $pulse?->signal_count,
        ]);
    }
}
