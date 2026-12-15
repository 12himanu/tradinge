<?php

declare(strict_types=1);

use App\Domain\Identity\Models\User;
use App\Domain\Journal\Enums\TradeSide;
use App\Domain\Journal\Enums\TradeStatus;
use App\Domain\Journal\Models\TradeJournalEntry;
use App\Domain\Market\Models\Stock;

beforeEach(function (): void {
    $this->user = User::factory()->create(['settings' => ['account_size' => 1_000_000]]);
    $this->stock = Stock::factory()->create(['symbol' => 'HDL']);
    $this->actingAs($this->user);
});

function openTrade(User $user, int $stockId, array $overrides = []): TradeJournalEntry
{
    return TradeJournalEntry::factory()->for($user)->create([
        'stock_id' => $stockId,
        'side' => TradeSide::Long,
        'status' => TradeStatus::Open,
        'entry_price' => 550,
        'quantity' => 100,
        'stop_loss' => 520,
        'target_price' => 620,
        ...$overrides,
    ]);
}

it('is zero with no open positions', function () {
    $data = $this->getJson('/api/v1/stats/heat')->assertOk()->json('data');

    expect($data['total_risk'])->toBe(0)
        ->and($data['heat_pct'])->toBe(0)
        ->and($data['status'])->toBe('ok')
        ->and($data['limit_pct'])->toBe(6)
        ->and($data['positions'])->toBe([]);
});

it('adds up the risk to each stop, mirrored for a short', function () {
    openTrade($this->user, $this->stock->id); // (550 - 520) × 100 = 3,000
    openTrade($this->user, $this->stock->id, [
        'side' => TradeSide::Short, 'entry_price' => 400, 'stop_loss' => 420, 'target_price' => 350, 'quantity' => 50,
    ]); // (420 - 400) × 50 = 1,000

    $data = $this->getJson('/api/v1/stats/heat')->assertOk()->json('data');

    expect($data['total_risk'])->toBe(4000)
        ->and($data['heat_pct'])->toBe(0.4)
        ->and($data['open_positions'])->toBe(2)
        ->and($data['positions'][0]['risk'])->toBe(3000)
        ->and($data['positions'][0]['risk_pct'])->toBe(0.3)
        ->and($data['positions'][1]['side'])->toBe('short');
});

it('warns above the six percent limit', function () {
    openTrade($this->user, $this->stock->id, ['entry_price' => 500, 'stop_loss' => 430, 'quantity' => 1000]); // 70,000

    $data = $this->getJson('/api/v1/stats/heat')->assertOk()->json('data');

    expect($data['heat_pct'])->toBe(7)
        ->and($data['status'])->toBe('over')
        ->and($data['note'])->toContain('above the 6% limit');
});

it('lists a position without a stop on its own instead of counting it as zero risk', function () {
    openTrade($this->user, $this->stock->id);
    openTrade($this->user, $this->stock->id, ['stop_loss' => null, 'quantity' => 200]);

    $data = $this->getJson('/api/v1/stats/heat')->assertOk()->json('data');

    expect($data['total_risk'])->toBe(3000)
        ->and($data['incomplete'])->toBeTrue()
        ->and($data['no_stop'])->toHaveCount(1)
        ->and($data['no_stop'][0]['position_value'])->toBe(110000)
        ->and($data['note'])->toContain('no stop');
});

it('ignores closed, planned and other users\' trades', function () {
    openTrade($this->user, $this->stock->id);
    TradeJournalEntry::factory()->for($this->user)->closed()->create(['stock_id' => $this->stock->id]);
    openTrade($this->user, $this->stock->id, ['status' => TradeStatus::Planned]);
    openTrade(User::factory()->create(), $this->stock->id);

    expect($this->getJson('/api/v1/stats/heat')->json('data.total_risk'))->toBe(3000);
});

it('previews the heat after a trade being considered', function () {
    openTrade($this->user, $this->stock->id, ['entry_price' => 500, 'stop_loss' => 450, 'quantity' => 1000]); // 50,000

    $data = $this->getJson('/api/v1/stats/heat?add_risk=20000')->assertOk()->json('data');

    expect($data['status'])->toBe('ok')
        ->and($data['projected']['heat_pct'])->toBe(7)
        ->and($data['projected']['status'])->toBe('over');
});

it('cannot give a percentage without an account size', function () {
    $this->user->forceFill(['settings' => []])->save();
    openTrade($this->user, $this->stock->id);

    $data = $this->getJson('/api/v1/stats/heat')->assertOk()->json('data');

    expect($data['heat_pct'])->toBeNull()
        ->and($data['status'])->toBe('unknown')
        ->and($data['total_risk'])->toBe(3000)
        ->and($data['note'])->toContain('Set your account size');
});

it('rejects a negative preview', function () {
    $this->getJson('/api/v1/stats/heat?add_risk=-5')->assertUnprocessable();
});

it('requires a login', function () {
    auth()->logout();
    $this->app['auth']->forgetGuards();

    $this->getJson('/api/v1/stats/heat')->assertUnauthorized();
});
