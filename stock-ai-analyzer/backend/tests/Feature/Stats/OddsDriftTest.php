<?php

declare(strict_types=1);

use App\Application\Services\Stats\OddsDrift;
use App\Domain\Analysis\Enums\Decision;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Models\MarketScan;
use App\Domain\Market\Models\Stock;
use App\Domain\Prediction\Enums\OutcomeResult;
use App\Domain\Prediction\Enums\PredictionSource;
use App\Domain\Prediction\Models\Outcome;
use App\Domain\Prediction\Models\Prediction;
use App\Domain\Shared\Enums\Timeframe;
use App\Domain\Shared\Enums\TradingStyle;
use Carbon\CarbonImmutable;

/**
 * File `$count` scanner picks whose plan was shown `$winRate` odds, `$wins` of them winners.
 * `$resolved = false` leaves them open.
 */
function oddsPicks(User $user, string $key, float $winRate, int $count, int $wins, bool $resolved = true): void
{
    for ($i = 0; $i < $count; $i++) {
        $scan = MarketScan::query()->create([
            'stock_id' => Stock::factory()->create()->id,
            'scanned_on' => '2026-11-02',
            'as_of' => CarbonImmutable::parse('2026-11-02T00:00:00Z'),
            'timeframe' => Timeframe::D1,
            'trading_style' => TradingStyle::Swing,
            'last_price' => 585,
            'bar_count' => 400,
            'setup_score' => 84,
            'decision' => Decision::Buy,
            'plans' => [
                // Another plan with odds comes first: the pick's own plan is matched by price.
                ['entry_price' => 600.0, 'stop_price' => 560.0, 'measured_odds' => ['key' => 'other', 'label' => 'other', 'trades' => 99, 'win_rate' => 0.9, 'win_low' => 0.85, 'win_high' => 0.95, 'avg_r' => 1.0]],
                ['entry_price' => 582.0, 'stop_price' => 548.0, 'measured_odds' => [
                    'key' => $key, 'label' => "label {$key}", 'trades' => 200,
                    'win_rate' => $winRate, 'win_low' => $winRate - 0.04, 'win_high' => $winRate + 0.04, 'avg_r' => 0.2,
                ]],
            ],
        ]);
        $prediction = Prediction::factory()->create([
            'source' => PredictionSource::Scan,
            'analysis_id' => null,
            'market_scan_id' => $scan->id,
            'user_id' => $user->id,
            'stock_id' => $scan->stock_id,
        ]);
        if ($resolved) {
            Outcome::factory()->create([
                'prediction_id' => $prediction->id,
                'result' => $i < $wins ? OutcomeResult::Win : OutcomeResult::Loss,
                'r_multiple' => $i < $wins ? 2.0 : -1.0,
                'triggered_at' => now()->subDays(3),
            ]);
        }
    }
}

it('sets each bucket\'s live record against the odds its picks were shown', function (): void {
    $user = User::factory()->create();
    oddsPicks($user, '80-89|5-20M|pullback', 0.45, 12, 1); // 1 of 12: clearly below 41-49%
    oddsPicks($user, '70-79|<5M|pullback', 0.55, 4, 2); // too few to judge
    oddsPicks($user, '70-79|<5M|pullback', 0.55, 3, 0, resolved: false);

    $drift = app(OddsDrift::class)->build($user);

    expect($drift['resolved'])->toBe(16)
        ->and($drift['open'])->toBe(3)
        ->and($drift['buckets'])->toHaveCount(2)
        ->and($drift['buckets'][0]['key'])->toBe('80-89|5-20M|pullback')
        ->and($drift['buckets'][0]['status'])->toBe('worse')
        ->and($drift['buckets'][0]['live']['trades'])->toBe(12)
        ->and($drift['buckets'][0]['backtest']['win_rate'])->toBe(0.45)
        ->and($drift['buckets'][1]['status'])->toBe('too_few')
        ->and($drift['expected_win_rate'])->toBe(round((12 * 0.45 + 4 * 0.55) / 16, 4))
        ->and($drift['live']['win_rate'])->toBe(round(3 / 16, 4))
        ->and($drift['status'])->toBe('worse');
});

it('reads a record within the backtest range as in line', function (): void {
    $user = User::factory()->create();
    oddsPicks($user, '80-89|5-20M|pullback', 0.45, 20, 9);

    $drift = app(OddsDrift::class)->build($user);

    expect($drift['buckets'][0]['status'])->toBe('in_line')
        ->and($drift['status'])->toBe('in_line');
});

it('serves the comparison to its owner only', function (): void {
    $user = User::factory()->create();
    oddsPicks(User::factory()->create(), '80-89|5-20M|pullback', 0.45, 12, 1);

    $this->actingAs($user)
        ->getJson(route('api.stats.odds-drift'))
        ->assertOk()
        ->assertJsonPath('data.resolved', 0)
        ->assertJsonPath('data.status', 'too_few')
        ->assertJsonPath('data.buckets', []);
});
