<?php

declare(strict_types=1);

use App\Domain\Identity\Models\User;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use Laravel\Sanctum\Sanctum;

beforeEach(function () {
    $this->user = User::factory()->create();
    Sanctum::actingAs($this->user);

    $this->stock = Stock::factory()->for(Exchange::factory()->create(['code' => 'NEPSE']))->create([
        'symbol' => 'NABIL',
        'name' => 'Nabil Bank Limited',
        'sector' => 'Commercial Banks',
        'metadata' => ['merolagani' => [
            'fetched_at' => now('UTC')->subDays(3)->toIso8601ZuluString(),
            'eps' => 30.5,
            'pe_ratio' => 18.2,
            'book_value' => 210.4,
            'market_cap' => 150000000000,
            'unknown_key' => 'ignored',
        ]],
    ]);
});

function terminalBar(Stock $stock, string $date, float $close, float $high, float $low): void
{
    PriceBar::query()->create([
        'stock_id' => $stock->id, 'timeframe' => '1D', 'bar_time' => "{$date} 00:00:00+00",
        'open' => $close, 'high' => $high, 'low' => $low, 'close' => $close, 'volume' => 1000, 'source' => 'csv',
    ]);
}

it('describes a stock with its fundamentals and last bar', function () {
    terminalBar($this->stock, '2026-11-26', 500, 520, 450);
    terminalBar($this->stock, '2026-11-27', 520, 600, 510);
    terminalBar($this->stock, '2026-11-30', 507, 515, 500);

    $data = $this->getJson("/api/v1/terminal/stocks/{$this->stock->id}/description")->assertOk()->json('data');

    expect($data['stock']['symbol'])->toBe('NABIL')
        ->and($data['quote']['as_of'])->toBe('2026-11-30')
        ->and($data['quote']['close'])->toEqual(507)
        ->and($data['quote']['previous_close'])->toEqual(520)
        ->and($data['quote']['change_pct'])->toEqual(-2.5)
        ->and($data['quote']['high_52w'])->toEqual(600)
        ->and($data['quote']['low_52w'])->toEqual(450)
        ->and($data['quote']['range_position_pct'])->toEqual(38.0)
        ->and($data['quote']['range_sessions'])->toBe(3)
        ->and($data['fundamentals']['pe_ratio'])->toEqual(18.2)
        ->and($data['fundamentals'])->not->toHaveKey('unknown_key')
        ->and($data['fundamentals']['pbv'])->toBeNull()
        ->and($data['fundamentals_stale'])->toBeFalse();
});

it('describes a stock with no bars and no snapshot honestly', function () {
    $this->stock->forceFill(['metadata' => []])->save();

    $data = $this->getJson("/api/v1/terminal/stocks/{$this->stock->id}/description")->assertOk()->json('data');

    expect($data['quote'])->toBeNull()
        ->and($data['fundamentals_as_of'])->toBeNull()
        ->and($data['fundamentals_stale'])->toBeTrue();
});

it('saves the terminal layout in the user settings', function () {
    $terminal = ['layout' => 'quad', 'panels' => [
        ['fn' => 'GP', 'symbol' => 'NABIL', 'link' => 'amber'],
        ['fn' => 'DES', 'symbol' => null, 'link' => 'amber'],
    ]];

    $this->patchJson('/api/v1/me/settings', ['terminal' => $terminal])
        ->assertOk()
        ->assertJsonPath('data.settings.terminal.layout', 'quad')
        ->assertJsonPath('data.settings.terminal.panels.0.fn', 'GP');
});

it('rejects a malformed terminal layout', function (array $terminal, string $field) {
    $this->patchJson('/api/v1/me/settings', ['terminal' => $terminal])
        ->assertUnprocessable()
        ->assertJsonValidationErrors($field);
})->with([
    'unknown layout' => [['layout' => 'grid9', 'panels' => [['fn' => 'GP', 'symbol' => null, 'link' => 'none']]], 'terminal.layout'],
    'too many panels' => [['layout' => 'quad', 'panels' => array_fill(0, 5, ['fn' => 'GP', 'symbol' => null, 'link' => 'none'])], 'terminal.panels'],
    'lowercase function' => [['layout' => 'single', 'panels' => [['fn' => 'gp', 'symbol' => null, 'link' => 'none']]], 'terminal.panels.0.fn'],
    'unknown link' => [['layout' => 'single', 'panels' => [['fn' => 'GP', 'symbol' => null, 'link' => 'red']]], 'terminal.panels.0.link'],
]);
