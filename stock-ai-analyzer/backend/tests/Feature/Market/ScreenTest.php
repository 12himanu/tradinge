<?php

declare(strict_types=1);

use App\Application\Services\Terminal\ScreenUniverse;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\Stock;
use App\Domain\Terminal\Models\SavedScreen;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;

beforeEach(function () {
    $this->user = User::factory()->create();
    Sanctum::actingAs($this->user);

    $nepse = Exchange::factory()->create(['code' => 'NEPSE']);
    $this->stock = Stock::factory()->for($nepse)->create([
        'symbol' => 'NABIL', 'sector' => 'Commercial Banks', 'instrument_type' => 'equity',
        'metadata' => ['merolagani' => [
            'fetched_at' => '2026-11-29T10:00:00Z', 'pe_ratio' => 16.4, 'pbv' => 2.35, 'eps' => 33.9,
            'cash_dividend_pct' => 10.0, 'paidup_value' => 100,
        ]],
    ]);

    // 60 weekdays of a steady climb to 200, so the share sits above its 50-day average.
    $rows = [];
    $day = CarbonImmutable::parse('2026-09-07');
    for ($i = 0; $i < 60;) {
        if (! $day->isWeekend()) {
            $close = 141 + $i;
            $rows[] = [
                'stock_id' => $this->stock->id, 'timeframe' => '1D', 'bar_time' => $day->toDateString().' 00:00:00+00',
                'open' => $close, 'high' => $close, 'low' => $close, 'close' => $close, 'volume' => 100, 'source' => 'csv',
            ];
            $i++;
        }
        $day = $day->addDay();
    }
    DB::table('price_bars')->insert($rows);
    $this->asOf = substr(end($rows)['bar_time'], 0, 10);

    DB::table('market_scans')->insert([
        'stock_id' => $this->stock->id, 'scanned_on' => $this->asOf, 'timeframe' => '1D', 'trading_style' => 'swing',
        'decision' => 'buy', 'setup_score' => 81, 'bias' => 'bullish', 'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('strategy_reports')->insert([
        'as_of' => $this->asOf, 'stock_count' => 1, 'created_at' => now(), 'updated_at' => now(),
        'payload' => json_encode(['quant' => ['scores' => ['NABIL' => 91.04]]]),
    ]);
});

it('joins the reading, fundamentals, RSI, scan and quant model per share', function () {
    $data = $this->getJson('/api/v1/terminal/screen')->assertOk()->json('data');

    expect($data['as_of'])->toBe($this->asOf)
        ->and($data['scan_as_of'])->toBe($this->asOf)
        ->and($data['quant_as_of'])->toBe($this->asOf);

    $row = $data['rows'][0];
    expect($row['symbol'])->toBe('NABIL')
        ->and($row['close'])->toEqual(200)
        ->and($row['pe_ratio'])->toEqual(16.4)
        // A 10% cash dividend on a 100 paid-up share is NPR 10, which is 5% of a 200 price.
        ->and($row['dividend_yield_pct'])->toEqual(5.0)
        // Only gains: Wilder RSI is 100.
        ->and($row['rsi14'])->toEqual(100.0)
        ->and($row['vs_sma50_pct'])->toBeGreaterThan(0)
        ->and($row['vs_sma200_pct'])->toBeNull()
        ->and($row['decision'])->toBe('buy')
        ->and($row['setup_score'])->toBe(81)
        ->and($row['quant_pct'])->toEqual(91.0)
        ->and($row['fundamentals_as_of'])->toBe('2026-11-29');
});

it('computes Wilder RSI on the textbook example, seeded like TA-Lib', function () {
    // The classic Wilder example (New Concepts in Technical Trading Systems), 14 periods.
    $closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41, 46.22, 45.64];
    expect(ScreenUniverse::wilder(array_slice($closes, 0, 15), 14))->toEqual(70.5)
        ->and(ScreenUniverse::wilder($closes, 14))->toEqual(57.9)
        ->and(ScreenUniverse::wilder([1.0, 2.0], 14))->toBeNull()
        ->and(ScreenUniverse::wilder(array_fill(0, 20, 5.0), 14))->toEqual(50.0);
});

it('saves, replaces, lists and deletes the user\'s own screens', function () {
    $screen = ['name' => 'Value', 'filters' => [
        ['field' => 'pe_ratio', 'op' => 'lte', 'value' => 15],
        ['field' => 'sector', 'op' => 'eq', 'value' => 'Commercial Banks'],
        ['field' => 'above_sma200', 'op' => 'eq', 'value' => true],
    ], 'sort' => ['field' => 'pe_ratio', 'dir' => 'asc']];

    $id = $this->postJson('/api/v1/terminal/screens', $screen)->assertCreated()->json('data.id');
    // Same name in another case replaces it rather than adding a second.
    $this->postJson('/api/v1/terminal/screens', [...$screen, 'name' => 'value', 'filters' => []])->assertOk()->assertJsonPath('data.id', $id);

    $other = User::factory()->create();
    $theirs = SavedScreen::query()->create(['user_id' => $other->id, 'name' => 'Theirs', 'filters' => []]);

    $list = $this->getJson('/api/v1/terminal/screens')->assertOk()->json('data');
    expect($list)->toHaveCount(1)
        ->and($list[0]['name'])->toBe('value')
        ->and($list[0]['filters'])->toBe([]);

    $this->deleteJson("/api/v1/terminal/screens/{$theirs->id}")->assertNotFound();
    $this->deleteJson("/api/v1/terminal/screens/{$id}")->assertNoContent();
    expect(SavedScreen::query()->count())->toBe(1);
});

it('rejects a filter that does not fit its field', function (array $filter) {
    $this->postJson('/api/v1/terminal/screens', ['name' => 'Bad', 'filters' => [$filter]])
        ->assertUnprocessable();
})->with([
    'unknown field' => [['field' => 'password', 'op' => 'eq', 'value' => 'x']],
    'text compared as number' => [['field' => 'sector', 'op' => 'gte', 'value' => 3]],
    'number given text' => [['field' => 'pe_ratio', 'op' => 'lte', 'value' => 'cheap']],
    'yes/no given a number' => [['field' => 'new_high', 'op' => 'eq', 'value' => 1]],
]);

it('rejects a name the command bar cannot type', function () {
    $this->postJson('/api/v1/terminal/screens', ['name' => 'a/b', 'filters' => []])->assertUnprocessable()->assertJsonValidationErrors('name');
});
