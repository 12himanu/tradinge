<?php

declare(strict_types=1);

namespace App\Presentation\Console\Commands;

use App\Application\Services\Terminal\ImportNews;
use App\Infrastructure\MarketData\Merolagani\MerolaganiUnavailable;
use Illuminate\Console\Command;
use Symfony\Component\Console\Attribute\AsCommand;

/**
 * Fetches merolagani's English news feed (P8-23). Stops at the first page that brings nothing
 * new, so the scheduled run is usually one request. `--pages=30` backfills about four months.
 */
#[AsCommand(name: 'market:news', description: 'Import news headlines from merolagani.')]
final class ImportNewsCommand extends Command
{
    /** @var string */
    protected $signature = 'market:news {--pages=3 : At most this many pages of 20}';

    /** @var string */
    protected $description = 'Import news headlines from merolagani.';

    public function handle(ImportNews $news): int
    {
        try {
            $result = $news->market(max(1, (int) $this->option('pages')));
        } catch (MerolaganiUnavailable $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }

        $this->info(sprintf('%d page(s), %d headline(s) read, %d new.', $result['pages'], $result['seen'], $result['new']));

        return self::SUCCESS;
    }
}
