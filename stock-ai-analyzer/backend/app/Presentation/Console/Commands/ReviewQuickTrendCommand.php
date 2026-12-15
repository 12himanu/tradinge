<?php

declare(strict_types=1);

namespace App\Presentation\Console\Commands;

use App\Application\Services\QuickTrendHealth;
use App\Application\Services\ReviewQuickTrend;
use App\Domain\Market\Enums\ReviewPeriod;
use Illuminate\Console\Command;
use Symfony\Component\Console\Attribute\AsCommand;

/**
 * Re-tests the quick-trend setup by hand (it also runs weekly and monthly on its own).
 */
#[AsCommand(name: 'market:review-quick-trend', description: 'Re-test the quick-trend setup on recent history.')]
final class ReviewQuickTrendCommand extends Command
{
    /** @var string */
    protected $signature = 'market:review-quick-trend
        {--period=weekly : weekly (last 12 months) or monthly (last 3 years)}';

    /** @var string */
    protected $description = 'Re-test the quick-trend setup on recent history.';

    public function handle(ReviewQuickTrend $review, QuickTrendHealth $health): int
    {
        $option = $this->option('period');
        $period = is_string($option) ? ReviewPeriod::tryFrom($option) : null;

        if ($period === null) {
            $this->error('Unknown period. Use weekly or monthly.');

            return self::FAILURE;
        }

        $result = $review($period);

        if ($result === null) {
            $this->error('No current ordinary shares with bars. Run `php artisan market:sync-merolagani` first.');

            return self::FAILURE;
        }

        $summary = $result->summary;
        $this->info(sprintf(
            'Quick trend, %s (%s to %s): %d trades from %d shares, %s%% winners, average %sR, total %sR.',
            $period->label(),
            $result->starts_on->toDateString(),
            $result->as_of->toDateString(),
            $result->trade_count,
            $result->stock_count,
            is_numeric($summary['win_rate'] ?? null) ? (string) $summary['win_rate'] : '-',
            $result->average_r ?? '-',
            is_numeric($summary['total_r'] ?? null) ? (string) $summary['total_r'] : '-',
        ));
        $this->line($health()['reason']);

        return self::SUCCESS;
    }
}
