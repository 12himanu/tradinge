<?php

declare(strict_types=1);

namespace App\Presentation\Console\Commands;

use App\Application\Services\Terminal\BrokerSignals;
use Illuminate\Console\Command;
use Symfony\Component\Console\Attribute\AsCommand;

/**
 * The pump-and-dump watch (P9-08) for the latest imported floorsheet session. Run after
 * `market:floorsheet` (it calls this itself after the evening import); safe to repeat.
 */
#[AsCommand(name: 'market:broker-signals', description: 'Classify pump-like stages and raw-trade red flags for the latest floorsheet.')]
final class BuildBrokerSignalsCommand extends Command
{
    /** @var string */
    protected $signature = 'market:broker-signals';

    /** @var string */
    protected $description = 'Classify pump-like stages and raw-trade red flags for the latest floorsheet.';

    public function handle(BrokerSignals $signals): int
    {
        $result = $signals->compute();
        if ($result['session'] === null) {
            $this->error('No floorsheet imported yet. Run `php artisan market:floorsheet` first.');

            return self::FAILURE;
        }
        $stages = $result['stages'] === [] ? 'none' : implode(', ', array_map(
            static fn (string $stage, int $n): string => "{$stage} {$n}",
            array_keys($result['stages']), $result['stages'],
        ));
        $this->info("Session {$result['session']}: {$result['rows']} share(s) written; stages: {$stages}; {$result['flags']} with red flags.");

        return self::SUCCESS;
    }
}
