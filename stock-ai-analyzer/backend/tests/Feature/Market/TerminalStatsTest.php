<?php

declare(strict_types=1);

use App\Domain\Analysis\Contracts\AnalysisEngine;
use App\Domain\Analysis\Exceptions\EngineUnavailable;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\Stock;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;

beforeEach(function () {
    Sanctum::actingAs(User::factory()->create());

    $nepse = Exchange::factory()->create(['code' => 'NEPSE']);
    $make = function (string $symbol, string $type, ?string $sector, ?float $cap) use ($nepse): Stock {
        $stock = Stock::factory()->for($nepse)->create([
            'symbol' => $symbol, 'name' => "{$symbol} Limited", 'instrument_type' => $type, 'sector' => $sector,
            'metadata' => $cap === null ? [] : ['merolagani' => ['market_cap' => $cap]],
        ]);
        $rows = [];
        foreach (['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'] as $i => $date) {
            $rows[] = [
                'stock_id' => $stock->id, 'timeframe' => '1D', 'bar_time' => "{$date} 00:00:00+00",
                'open' => 100 + $i, 'high' => 100 + $i, 'low' => 100 + $i, 'close' => 100 + $i, 'source' => 'csv',
            ];
        }
        DB::table('price_bars')->insert($rows);

        return $stock;
    };

    $make('NABIL', 'equity', 'Commercial Banks', 9e10);
    $make('NICA', 'equity', 'Commercial Banks', 5e10);
    $make('SCB', 'equity', 'Commercial Banks', 7e10);
    $make('UPPER', 'equity', 'Hydro Power', 3e10);
    $make('NEPSE', 'index', null, null);

    $this->requests = [];
    $this->mock(AnalysisEngine::class, function ($mock) {
        $mock->shouldReceive('stats')->andReturnUsing(function (array $request) {
            $this->requests[] = $request;

            return ['as_of' => '2026-11-27', 'series' => array_map(fn ($s) => ['key' => $s['key']], $request['series'])];
        });
    });
});

it('sends the shares with NEPSE as the benchmark and names unknown symbols', function () {
    $response = $this->getJson('/api/v1/terminal/stats?symbols=nabil,UPPER,NOPE&window=60')->assertOk();

    expect($response->json('data.series.*.key'))->toBe(['NABIL', 'UPPER', 'NEPSE'])
        ->and($response->json('meta.unknown'))->toBe(['NOPE']);

    $request = $this->requests[0];
    expect($request['benchmark'])->toBe('NEPSE')
        ->and($request['correlation_window'])->toBe(60)
        ->and($request['series'][0])->toMatchArray([
            'key' => 'NABIL',
            'label' => 'NABIL Limited',
            'dates' => ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'],
            'closes' => [100.0, 101.0, 102.0, 103.0],
        ]);
});

it('picks a sector by its largest shares', function () {
    $this->getJson('/api/v1/terminal/stats?sector='.urlencode('Commercial Banks'))->assertOk();

    expect(array_column($this->requests[0]['series'], 'key'))->toBe(['NABIL', 'SCB', 'NICA', 'NEPSE']);
});

it('caches the reading until a series gains a bar', function () {
    $this->getJson('/api/v1/terminal/stats?symbols=NABIL')->assertOk();
    $this->getJson('/api/v1/terminal/stats?symbols=NABIL')->assertOk();
    expect($this->requests)->toHaveCount(1);

    DB::table('price_bars')->insert([
        'stock_id' => Stock::query()->where('symbol', 'NABIL')->value('id'), 'timeframe' => '1D',
        'bar_time' => '2026-11-30 00:00:00+00', 'open' => 104, 'high' => 104, 'low' => 104, 'close' => 104, 'source' => 'csv',
    ]);
    $this->getJson('/api/v1/terminal/stats?symbols=NABIL')->assertOk();
    expect($this->requests)->toHaveCount(2);
});

it('answers 404 when no share is known and 422 without input', function () {
    $this->getJson('/api/v1/terminal/stats?symbols=NOPE,ZZZ')
        ->assertNotFound()
        ->assertJsonPath('error.message', 'No share found: NOPE, ZZZ.');
    $this->getJson('/api/v1/terminal/stats')->assertUnprocessable();
    $this->getJson('/api/v1/terminal/stats?symbols=NABIL&window=7')->assertUnprocessable();
    expect($this->requests)->toBe([]);
});

it('answers 503 when the engine is down', function () {
    $this->mock(AnalysisEngine::class, fn ($mock) => $mock->shouldReceive('stats')->andThrow(new EngineUnavailable('down')));

    $this->getJson('/api/v1/terminal/stats?symbols=NABIL')->assertStatus(503)->assertJsonPath('error.code', 'ENGINE_UNAVAILABLE');
});
