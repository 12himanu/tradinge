<?php

declare(strict_types=1);

namespace App\Application\Jobs;

use App\Application\Services\Terminal\EvaluateAlerts;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Log;

/**
 * The evening alert check (P8-18), chained after the market scan so scanner-BUY alerts see the
 * session's decisions. Idempotent, so the scheduled safety net can run it again.
 */
final class EvaluateAlertsJob implements ShouldQueue
{
    use Queueable;

    public int $tries = 3;

    public int $timeout = 120;

    /** @var list<int> */
    public array $backoff = [60, 300];

    public function __construct()
    {
        $this->onQueue('market-scan');
    }

    public function handle(EvaluateAlerts $evaluate): void
    {
        Log::info('alerts.evaluated', $evaluate());
    }
}
