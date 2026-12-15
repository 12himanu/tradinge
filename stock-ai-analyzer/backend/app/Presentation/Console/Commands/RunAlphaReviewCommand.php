<?php

declare(strict_types=1);

namespace App\Presentation\Console\Commands;

use App\Application\Services\RunAlphaReview;
use App\Domain\Market\Models\AlphaPosition;
use Illuminate\Console\Command;
use Symfony\Component\Console\Attribute\AsCommand;

/**
 * Runs the alpha portfolio's weekly review by hand (Phase 7.9; it also runs every Friday evening).
 */
#[AsCommand(name: 'market:alpha', description: 'Run the alpha portfolio review: what leaves, what joins, and why.')]
final class RunAlphaReviewCommand extends Command
{
    /** @var string */
    protected $signature = 'market:alpha
        {--force : Undo the review already filed for the latest data and run it again}';

    /** @var string */
    protected $description = 'Run the alpha portfolio review: what leaves, what joins, and why.';

    public function handle(RunAlphaReview $review): int
    {
        $result = $review((bool) $this->option('force'));

        if ($result === null) {
            $this->error('No current ordinary shares with enough bars. Run `php artisan market:sync-merolagani` first.');

            return self::FAILURE;
        }

        $this->info(sprintf(
            'Alpha portfolio reviewed for %s: %d in, %d out, value %.2f (market %.2f).',
            $result->as_of->toDateString(),
            $result->entries,
            $result->exits,
            $result->nav,
            $result->benchmark_nav,
        ));

        foreach ($result->closed()->orderBy('symbol')->get() as $position) {
            $this->line(sprintf('  OUT %-8s %+6.1f%%  %s', $position->symbol, $position->net_return_pct ?? 0.0, $position->exit_why ?? ''));
        }

        foreach ($result->opened()->orderBy('entry_rank')->get() as $position) {
            /** @var AlphaPosition $position */
            $this->line(sprintf('  IN  %-8s %8.2f  %s', $position->symbol, $position->entry_price, $position->entry_why ?? ''));
        }

        return self::SUCCESS;
    }
}
