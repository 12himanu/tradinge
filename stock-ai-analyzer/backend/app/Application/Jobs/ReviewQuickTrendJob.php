<?php

declare(strict_types=1);

namespace App\Application\Jobs;

use App\Application\Services\ReviewQuickTrend;
use App\Domain\Market\Enums\ReviewPeriod;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Log;

/**
 * The scheduled weekly or monthly re-test of the quick-trend setup (P7-23).
 */
final class ReviewQuickTrendJob implements ShouldQueue
{
    use Queueable;

    public int $tries = 2;

    /** The 3-year run sends about a dozen batches; each is a few seconds of engine time. */
    public int $timeout = 900;

    /** @var list<int> */
    public array $backoff = [600];

    public function __construct(public readonly ReviewPeriod $period)
    {
        $this->onQueue('market-scan');
    }

    public function handle(ReviewQuickTrend $review): void
    {
        $result = $review($this->period);

        Log::info('quick_trend.reviewed', [
            'period' => $this->period->value,
            'as_of' => $result?->as_of->toDateString(),
            'trades' => $result?->trade_count,
            'average_r' => $result?->average_r,
        ]);
    }
}
