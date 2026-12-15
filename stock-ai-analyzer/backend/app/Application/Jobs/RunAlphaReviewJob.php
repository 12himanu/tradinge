<?php

declare(strict_types=1);

namespace App\Application\Jobs;

use App\Application\Services\RunAlphaReview;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Log;

/**
 * The weekly review of the alpha portfolio, after the week's last session (Phase 7.9).
 *
 * Safe to retry: a review already filed for the latest data is returned, not filed twice.
 */
final class RunAlphaReviewJob implements ShouldQueue
{
    use Queueable;

    public int $tries = 2;

    /** One engine call over the whole market's history with the backtest: about ten seconds. */
    public int $timeout = 600;

    /** @var list<int> */
    public array $backoff = [300];

    public function __construct()
    {
        $this->onQueue('market-scan');
    }

    public function handle(RunAlphaReview $review): void
    {
        $result = $review();

        Log::info('alpha.reviewed', [
            'as_of' => $result?->as_of->toDateString(),
            'entries' => $result?->entries,
            'exits' => $result?->exits,
            'nav' => $result?->nav,
        ]);
    }
}
