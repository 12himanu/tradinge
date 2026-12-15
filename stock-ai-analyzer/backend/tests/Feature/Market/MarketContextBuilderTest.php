<?php

declare(strict_types=1);

use App\Application\Services\MarketContextBuilder;
use App\Domain\Market\Enums\InstrumentType;
use App\Domain\Market\Enums\PriceSource;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Carbon\CarbonImmutable;

/**
 * A share (or the index) whose close moves by `$daily` each session, ending on 2026-09-18.
 */
function contextStock(string $symbol, ?string $sector, float $daily, int $bars = 30, InstrumentType $type = InstrumentType::Equity): Stock
{
    $stock = Stock::factory()->create(['symbol' => $symbol, 'sector' => $sector, 'instrument_type' => $type]);
    $last = CarbonImmutable::parse('2026-09-18T00:00:00Z');
    $rows = [];

    for ($index = 0; $index < $bars; $index++) {
        $close = round(100 * (1 + $daily) ** $index, 4);
        $rows[] = [
            'stock_id' => $stock->id,
            'timeframe' => Timeframe::D1->value,
            'bar_time' => $last->subDays($bars - 1 - $index)->toIso8601String(),
            'open' => $close, 'high' => $close, 'low' => $close, 'close' => $close,
            'volume' => 1000, 'turnover' => null,
            'source' => PriceSource::Merolagani->value,
        ];
    }
    PriceBar::query()->insert($rows);

    return $stock;
}

beforeEach(function (): void {
    foreach (['H1' => 0.01, 'H2' => 0.01, 'H3' => 0.012] as $symbol => $daily) {
        contextStock($symbol, 'Hydro Power', $daily);
    }
    foreach (['B1' => -0.005, 'B2' => -0.004, 'B3' => 0.0] as $symbol => $daily) {
        contextStock($symbol, 'Commercial Banks', $daily);
    }
    contextStock('LONE', 'Tradings', 0.05);
    contextStock('MISC', 'Others', 0.05);
});

it('ranks sectors by the median 20-session return of their ordinary shares', function () {
    $sectors = app(MarketContextBuilder::class)->sectors(CarbonImmutable::parse('2026-09-18'));

    expect(array_keys($sectors))->toBe(['Hydro Power', 'Commercial Banks'])
        ->and($sectors['Hydro Power']['rank'])->toBe(1)
        ->and($sectors['Hydro Power']['count'])->toBe(2)
        ->and($sectors['Hydro Power']['return_20d_pct'])->toBe(round(100 * (1.01 ** 20 - 1), 2))
        ->and($sectors['Commercial Banks']['rank'])->toBe(2)
        ->and($sectors)->not->toHaveKey('Tradings') // one share is not a sector
        ->and($sectors)->not->toHaveKey('Others'); // a catch-all is not an industry
});

it('sends the index closes up to the stock\'s last bar and its sector standing', function () {
    contextStock('NEPSE', null, 0.002, 200, InstrumentType::Index);
    $stock = Stock::query()->where('symbol', 'H1')->firstOrFail();

    $context = app(MarketContextBuilder::class)->forStock($stock, CarbonImmutable::parse('2026-09-10'));

    expect($context)->not->toBeNull()
        ->and(end($context['index_closes'])['date'])->toBe('2026-09-10')
        ->and($context['index_closes'])->toHaveCount(MarketContextBuilder::INDEX_CLOSES)
        ->and($context['sector']['name'])->toBe('Hydro Power')
        ->and($context['sector']['as_of'])->toBe('2026-09-10');
});

it('sends nothing for an unranked share when there is no index', function () {
    $stock = Stock::query()->where('symbol', 'MISC')->firstOrFail();

    expect(app(MarketContextBuilder::class)->forStock($stock, CarbonImmutable::parse('2026-09-18')))->toBeNull();
});
