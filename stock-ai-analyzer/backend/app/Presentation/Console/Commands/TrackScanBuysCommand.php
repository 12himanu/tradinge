<?php

declare(strict_types=1);

namespace App\Presentation\Console\Commands;

use App\Application\Services\TrackScanBuy;
use App\Domain\Analysis\Enums\Decision;
use App\Domain\Market\Models\MarketScan;
use Illuminate\Console\Command;
use Symfony\Component\Console\Attribute\AsCommand;

/**
 * Files past scanner BUYs as predictions (P7-47).
 *
 * New BUYs are filed by every scan on its own; this is for the readings made before that. Only a
 * reading filed while its data was current counts: a scan of a stock whose last bar was weeks old
 * was never a live pick, and the scanner hides it for the same reason. Oldest first, so the
 * one-open-pick-per-stock rule gives the answer the nightly scan would have.
 */
#[AsCommand(name: 'market:track-scan-buys', description: 'File past scanner BUYs as predictions for the Performance page.')]
final class TrackScanBuysCommand extends Command
{
    /** Same window as the scanner's stale filter. */
    private const int FRESH_DAYS = 30;

    /** @var string */
    protected $signature = 'market:track-scan-buys';

    /** @var string */
    protected $description = 'File past scanner BUYs as predictions for the Performance page.';

    public function handle(TrackScanBuy $track): int
    {
        $considered = 0;
        $filed = 0;

        MarketScan::query()
            ->where('decision', Decision::Buy->value)
            ->whereNull('error_code')
            ->whereNotNull('as_of')
            ->whereRaw("created_at <= as_of + interval '".self::FRESH_DAYS." days'")
            ->orderBy('as_of')
            ->orderBy('id')
            ->each(function (MarketScan $scan) use ($track, &$considered, &$filed): void {
                $considered++;
                $filed += $track($scan);
            });

        $this->info(sprintf('%d scanner BUY(s) read, %d prediction(s) filed.', $considered, $filed));

        return self::SUCCESS;
    }
}
