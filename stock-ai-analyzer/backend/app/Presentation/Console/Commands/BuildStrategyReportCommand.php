<?php

declare(strict_types=1);

namespace App\Presentation\Console\Commands;

use App\Application\Services\BuildStrategyReport;
use Illuminate\Console\Command;
use Symfony\Component\Console\Attribute\AsCommand;

/**
 * Builds the quant model and investor-style screens by hand (Phase 7.8).
 */
#[AsCommand(name: 'market:strategies', description: 'Build the quant model backtest and the investor-style screens from stored bars.')]
final class BuildStrategyReportCommand extends Command
{
    /** @var string */
    protected $signature = 'market:strategies';

    /** @var string */
    protected $description = 'Build the quant model backtest and the investor-style screens from stored bars.';

    public function handle(BuildStrategyReport $build): int
    {
        $report = $build();

        if ($report === null) {
            $this->error('No current ordinary shares with enough bars. Run `php artisan market:sync-merolagani` first.');

            return self::FAILURE;
        }

        $this->info(sprintf('Strategies for %s: %d shares.', $report->as_of->toDateString(), $report->stock_count));

        return self::SUCCESS;
    }
}
