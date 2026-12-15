<?php

declare(strict_types=1);

use App\Application\Services\HistoricalContextBuilder;
use App\Domain\Analysis\Models\Analysis;
use App\Domain\Identity\Models\User;
use App\Domain\Prediction\Enums\OutcomeResult;
use App\Domain\Prediction\Models\Outcome;
use App\Domain\Prediction\Models\Prediction;

/**
 * File `$count` resolved trade setups for `$user` at `$score`, `$wins` of them winners.
 */
function resolvedSetups(User $user, int $score, int $count, int $wins, bool $triggered = true): void
{
    $analysis = Analysis::factory()->completed()->for($user)->create();

    for ($i = 0; $i < $count; $i++) {
        $prediction = Prediction::factory()->create([
            'analysis_id' => $analysis->id,
            'user_id' => $user->id,
            'setup_score' => $score,
        ]);
        Outcome::factory()->create([
            'prediction_id' => $prediction->id,
            'result' => $i < $wins ? OutcomeResult::Win : OutcomeResult::Loss,
            'r_multiple' => $i < $wins ? 1.5 : -1.0,
            'triggered_at' => $triggered ? now()->subDays(5) : null,
        ]);
    }
}

it('reports each score band with enough triggered trades, in the engine\'s bands', function () {
    $user = User::factory()->create();
    resolvedSetups($user, 84, 30, 15); // 80-89: 15 of 30, (15×1.5 − 15) / 30 = +0.25R
    resolvedSetups($user, 72, 10, 9); // 70-79: too few to quote

    $items = app(HistoricalContextBuilder::class)->forUser($user);

    expect($items)->toHaveCount(1)
        ->and($items[0]['key'])->toBe('live_record_80-89')
        ->and($items[0]['sample_size'])->toBe(30)
        ->and($items[0]['value'])->toBe(50.0)
        ->and($items[0]['text'])->toBe('Your live record for setups scoring 80-89: 15 of 30 won (50%), averaging +0.25R.');
});

it('ignores setups that never triggered and other users\' records', function () {
    $user = User::factory()->create();
    resolvedSetups($user, 84, 40, 20, triggered: false);
    resolvedSetups(User::factory()->create(), 84, 40, 20);

    expect(app(HistoricalContextBuilder::class)->forUser($user))->toBe([]);
});

it('has nothing to say without a user', function () {
    expect(app(HistoricalContextBuilder::class)->forUser(null))->toBe([]);
});
