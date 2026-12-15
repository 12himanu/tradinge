<?php

declare(strict_types=1);

namespace App\Application\Jobs;

use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Carbon\CarbonImmutable;
use Illuminate\Bus\Batch;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Reads the whole market: one ScanStockJob per stock that has enough bars to analyse.
 *
 * Runs after the merolagani sync, on its own queue, so analysis cannot hold up price fetching.
 * Stocks with no bars yet are skipped rather than filed as failures: a newly listed security has
 * nothing to read, and saying so 500 times a night is noise.
 *
 * A scheduled run also skips stocks whose last bar is more than STALE_AFTER_DAYS behind the newest
 * bar in the market: suspended or delisted companies otherwise show up in the hotlist with a
 * "signal" read off prices from months or years ago.
 */
final class ScanMarketJob implements ShouldQueue
{
    use Queueable;

    public int $tries = 1;

    public int $timeout = 120;

    /**
     * Calendar days a stock's last bar may trail the market's newest bar on a scheduled run.
     * Generous on purpose: illiquid NEPSE shares go a week or two without a trade and are still
     * worth reading. Suspended and delisted ones, months or years behind, are not.
     */
    public const int STALE_AFTER_DAYS = 30;

    /**
     * @param  list<string>|null  $symbols  only these symbols; null means every active NEPSE stock
     */
    public function __construct(
        public readonly ?array $symbols = null,
        public readonly string $style = 'swing',
        public readonly int $minBars = 60,
    ) {
        $this->onQueue('market-scan');
    }

    public function handle(): void
    {
        $exchange = Exchange::query()->where('code', 'NEPSE')->first();

        if ($exchange === null) {
            Log::warning('scan.no_exchange', ['code' => 'NEPSE']);

            return;
        }

        $cutoff = $this->symbols === null ? self::staleCutoff() : null;

        $stocks = Stock::query()
            ->where('exchange_id', $exchange->id)
            // Ordinary shares only: debentures, bonds, mutual funds and promoter shares are not synced.
            ->ordinaryShares()
            ->when($this->symbols === null, fn ($query) => $query->where('is_active', true))
            ->when(
                $this->symbols !== null,
                fn ($query) => $query->whereIn('symbol', array_map(mb_strtoupper(...), $this->symbols ?? [])),
            )
            ->whereHas(
                'priceBars',
                fn ($query) => $query->where('timeframe', Timeframe::D1->value),
                '>=',
                $this->minBars,
            )
            ->when($cutoff !== null, fn ($query) => $query->whereHas(
                'priceBars',
                fn ($bars) => $bars->where('timeframe', Timeframe::D1->value)->where('bar_time', '>=', $cutoff),
            ))
            ->orderBy('symbol')
            ->get(['id', 'symbol']);

        if ($stocks->isEmpty()) {
            Log::warning('scan.no_stocks', ['symbols' => $this->symbols, 'min_bars' => $this->minBars]);

            return;
        }

        $jobs = $stocks->map(fn (Stock $stock): ScanStockJob => new ScanStockJob($stock->id, $this->style))->all();

        Bus::batch($jobs)
            ->name('market-scan')
            ->allowFailures()
            ->then(static function (Batch $batch): void {
                Log::info('scan.finished', ['stocks' => $batch->totalJobs, 'failed' => $batch->failedJobs]);
            })
            // Alerts read the scan's decisions, so they run once it is over, whether or not some
            // shares failed (Phase 8.4). Idempotent, so a re-run never notifies twice.
            ->finally(static function (): void {
                EvaluateAlertsJob::dispatch();
            })
            ->catch(static function (Batch $batch, Throwable $e): void {
                Log::error('scan.batch_failed', ['batch' => $batch->id, 'reason' => $e->getMessage()]);
            })
            ->onQueue('market-scan')
            ->dispatch();

        Log::info('scan.queued', ['stocks' => count($jobs), 'style' => $this->style]);
    }

    /** The oldest last-bar date a scheduled scan still treats as current, or null with no bars. */
    public static function staleCutoff(): ?CarbonImmutable
    {
        $newest = PriceBar::query()->where('timeframe', Timeframe::D1->value)->max('bar_time');

        return is_string($newest)
            ? CarbonImmutable::parse($newest, 'UTC')->subDays(self::STALE_AFTER_DAYS)->startOfDay()
            : null;
    }
}
