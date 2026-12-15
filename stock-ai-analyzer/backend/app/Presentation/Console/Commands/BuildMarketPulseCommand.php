<?php

declare(strict_types=1);

namespace App\Presentation\Console\Commands;

use App\Application\Services\BuildMarketPulse;
use Illuminate\Console\Command;
use Symfony\Component\Console\Attribute\AsCommand;

/**
 * Builds the market pulse by hand: what is working today, this week and this month.
 */
#[AsCommand(name: 'market:pulse', description: 'Build the market pulse and quick-trend signals from stored bars.')]
final class BuildMarketPulseCommand extends Command
{
    /** @var string */
    protected $signature = 'market:pulse';

    /** @var string */
    protected $description = 'Build the market pulse and quick-trend signals from stored bars.';

    public function handle(BuildMarketPulse $build): int
    {
        $pulse = $build();

        if ($pulse === null) {
            $this->error('No current ordinary shares with enough bars. Run `php artisan market:sync-merolagani` first.');

            return self::FAILURE;
        }

        $payload = $pulse->payload;
        $open = is_array($payload['open_trades'] ?? null) ? count($payload['open_trades']) : 0;
        $this->info(sprintf(
            'Pulse for %s: %d shares, %d new quick-trend signal(s), %d running trade(s).',
            $pulse->as_of->toDateString(),
            $pulse->stock_count,
            $pulse->signal_count,
            $open,
        ));

        return self::SUCCESS;
    }
}
