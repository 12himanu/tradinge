<?php

declare(strict_types=1);

use App\Domain\Identity\Models\User;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;

/** Weekday dates ending on 2026-11-27, oldest first. */
function monitorDays(int $count): array
{
    $days = [];
    $day = CarbonImmutable::parse('2026-11-27');
    while (count($days) < $count) {
        if (! $day->isWeekend()) {
            $days[] = $day->toDateString();
        }
        $day = $day->subDay();
    }

    return array_reverse($days);
}

/** @param  list<float>  $closes  one per day in $days */
function monitorBars(Stock $stock, array $days, array $closes, float $volume = 1000): void
{
    $rows = [];
    foreach ($days as $i => $date) {
        $close = $closes[$i];
        $rows[] = [
            'stock_id' => $stock->id, 'timeframe' => '1D', 'bar_time' => "{$date} 00:00:00+00",
            'open' => $close, 'high' => $close, 'low' => $close, 'close' => $close,
            'volume' => $i === count($days) - 1 ? $volume * 3 : $volume, 'source' => 'csv',
        ];
    }
    DB::table('price_bars')->insert($rows);
}

beforeEach(function () {
    Sanctum::actingAs(User::factory()->create());

    $nepse = Exchange::factory()->create(['code' => 'NEPSE']);
    $make = fn (string $symbol, string $sector, ?float $cap) => Stock::factory()->for($nepse)->create([
        'symbol' => $symbol, 'sector' => $sector, 'instrument_type' => 'equity',
        'metadata' => $cap === null ? [] : ['merolagani' => ['market_cap' => $cap]],
    ]);

    $this->days = monitorDays(70);
    $flat = fn (float $base, float $last) => [...array_fill(0, 69, $base), $last];

    // Banks: a big riser and a small faller, so the cap weighting shows.
    monitorBars($make('BIGB', 'Commercial Banks', 9000.0), $this->days, $flat(100, 110));
    monitorBars($make('SMLB', 'Commercial Banks', 1000.0), $this->days, $flat(100, 90));
    // Hydro: one faller, and one bonus-adjusted print that must not count as a market move.
    monitorBars($make('HYDA', 'Hydro Power', null), $this->days, $flat(200, 196));
    monitorBars($make('HYDB', 'Hydro Power', null), $this->days, $flat(100, 40));

    $index = Stock::factory()->for($nepse)->create(['symbol' => 'NEPSE', 'instrument_type' => 'index', 'sector' => null]);
    monitorBars($index, $this->days, $flat(2000, 2020));

    // The evening sync has started on Monday: one share so far. That session must be skipped.
    PriceBar::query()->create([
        'stock_id' => Stock::query()->where('symbol', 'BIGB')->value('id'), 'timeframe' => '1D',
        'bar_time' => '2026-11-30 00:00:00+00', 'open' => 120, 'high' => 120, 'low' => 120, 'close' => 120,
        'volume' => 10, 'source' => 'csv',
    ]);
});

it('reads the last complete session of the market', function () {
    $data = $this->getJson('/api/v1/terminal/monitor')->assertOk()->json('data');

    expect($data['as_of'])->toBe('2026-11-27')
        ->and($data['skipped_partial'])->toBe('2026-11-30')
        ->and($data['index']['return_1d_pct'])->toEqual(1.0)
        ->and(collect($data['shares'])->pluck('symbol')->all())->toBe(['BIGB', 'HYDA', 'HYDB', 'SMLB']);

    $big = collect($data['shares'])->firstWhere('symbol', 'BIGB');
    expect($big['change_pct'])->toEqual(10.0)
        ->and($big['close'])->toEqual(110)
        ->and($big['volume_ratio'])->toEqual(3.0)
        ->and($big['turnover'])->toEqual(330000)
        ->and($big['above_sma50'])->toBeTrue()
        // 70 sessions: too few for a 52-week reading or the 200-day average.
        ->and($big['high_52w'])->toBeNull()
        ->and($big['above_sma200'])->toBeNull();
});

it('counts breadth without the suspect print', function () {
    $data = $this->getJson('/api/v1/terminal/monitor')->assertOk()->json('data');

    expect(collect($data['shares'])->firstWhere('symbol', 'HYDB')['suspect'])->toBeTrue()
        ->and($data['breadth'])->toMatchArray(['shares' => 4, 'traded' => 3, 'advancers' => 1, 'decliners' => 2])
        ->and(end($data['breadth_history']))->toMatchArray(['date' => '2026-11-27', 'advancers' => 1, 'decliners' => 2, 'index_close' => 2020]);
});

it('weights sectors by market cap and compares them with the index', function () {
    $sectors = collect($this->getJson('/api/v1/terminal/monitor')->assertOk()->json('data.sectors'))->keyBy('sector');

    // (9000 × 10% + 1000 × −10%) / 10000 = +8%, which is +7 points ahead of NEPSE's +1%.
    expect($sectors['Commercial Banks']['return_1d_pct'])->toEqual(8.0)
        ->and($sectors['Commercial Banks']['rs_1d_pct'])->toEqual(7.0)
        // No caps: equal weight, and the suspect HYDB is left out.
        ->and($sectors['Hydro Power']['shares'])->toBe(1)
        ->and($sectors['Hydro Power']['return_1d_pct'])->toEqual(-2.0);
});

it('answers 404 with no market data', function () {
    DB::table('price_bars')->delete();

    $this->getJson('/api/v1/terminal/monitor')->assertNotFound()->assertJsonPath('error.code', 'INSUFFICIENT_DATA');
});
