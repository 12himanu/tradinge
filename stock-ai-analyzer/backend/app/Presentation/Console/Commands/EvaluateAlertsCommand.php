<?php

declare(strict_types=1);

namespace App\Presentation\Console\Commands;

use App\Application\Services\Terminal\EvaluateAlerts;
use Illuminate\Console\Command;
use Symfony\Component\Console\Attribute\AsCommand;

/**
 * Runs the terminal's alert check by hand against the last complete session.
 */
#[AsCommand(name: 'terminal:alerts', description: 'Check alerts and journal stops/targets against the last complete session.')]
final class EvaluateAlertsCommand extends Command
{
    /** @var string */
    protected $signature = 'terminal:alerts';

    /** @var string */
    protected $description = 'Check alerts and journal stops/targets against the last complete session.';

    public function handle(EvaluateAlerts $evaluate): int
    {
        $result = $evaluate();

        if ($result['session'] === null) {
            $this->error('No market data yet. Run `php artisan market:sync-merolagani` first.');

            return self::FAILURE;
        }

        $this->info(sprintf(
            'Session %s: %d active alert(s), %d open trade(s) with a stop or target, %d new notification(s).',
            $result['session'], $result['alerts'], $result['trades'], $result['created'],
        ));

        return self::SUCCESS;
    }
}
