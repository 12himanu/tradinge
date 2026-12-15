<?php

declare(strict_types=1);

use App\Application\Jobs\BuildStrategyReportJob;
use App\Application\Services\BuildStrategyReport;
use App\Domain\Analysis\Contracts\AnalysisEngine;
use App\Domain\Analysis\ValueObjects\EngineHealth;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Enums\PriceSource;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use App\Domain\Market\Models\StrategyReport;
use App\Domain\Shared\Enums\Timeframe;
use Carbon\CarbonImmutable;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\Http;

/**
 * Records the strategies request and answers with a fixed result.
 */
final class StrategiesFakeEngine implements AnalysisEngine
{
    /** @var list<array<string, mixed>> */
    public array $requests = [];

    public function health(): EngineHealth
    {
        return new EngineHealth(true, null, null);
    }

    public function models(): array
    {
        return [];
    }

    public function strategies(array $request): array
    {
        $this->requests[] = $request;

        return strategiesResult();
    }

    public function alphaPortfolio(array $request): array
    {
        return [];
    }

    public function analyze(array $request, ?Closure $onEvent = null): array
    {
        return [];
    }

    public function pulse(array $request): array
    {
        return [];
    }

    public function quickTrendTrades(array $request): array
    {
        return [];
    }

    public function quickTrendSummary(array $request): array
    {
        return [];
    }

    public function portfolioRisk(array $request): array
    {
        return [];
    }

    public function stats(array $request): array
    {
        return [];
    }

    public function stockProfile(array $request): array
    {
        return [];
    }
}

/** @return array<string, mixed> */
function strategiesResult(string $asOf = '2026-09-18'): array
{
    return [
        'quant' => ['as_of' => $asOf, 'universe' => 1, 'stocks' => 1, 'factors' => [], 'backtest' => null, 'picks' => [], 'scores' => ['PCBL' => 100.0], 'method' => '', 'caveats' => []],
        'styles' => ['as_of' => $asOf, 'styles' => [], 'rows' => [], 'coverage' => [], 'notes' => []],
    ];
}

function strategyStock(Exchange $exchange, string $symbol, int $bars, array $attributes = []): Stock
{
    $stock = Stock::factory()->create(['exchange_id' => $exchange->id, 'symbol' => $symbol, ...$attributes]);
    $last = CarbonImmutable::parse('2026-09-18T00:00:00Z');
    $rows = [];
    for ($index = 0; $index < $bars; $index++) {
        $rows[] = [
            'stock_id' => $stock->id,
            'timeframe' => Timeframe::D1->value,
            'bar_time' => $last->subDays($bars - 1 - $index)->toIso8601String(),
            'open' => 100, 'high' => 104, 'low' => 98, 'close' => 102,
            'volume' => 1000, 'turnover' => null,
            'source' => PriceSource::Merolagani->value,
        ];
    }
    PriceBar::query()->insert($rows);

    return $stock;
}

it('sends every share\'s whole history as columns with its fundamentals and files the report', function () {
    $engine = new StrategiesFakeEngine;
    app()->instance(AnalysisEngine::class, $engine);
    $exchange = Exchange::factory()->create(['code' => 'NEPSE', 'timezone' => 'Asia/Kathmandu']);
    strategyStock($exchange, 'PCBL', 300, [
        'sector' => 'Commercial Banks',
        'metadata' => ['merolagani' => ['eps' => 22.67, 'book_value' => 190.5, 'eps_fiscal_year' => '083-084', 'fetched_at' => 'x']],
    ]);
    strategyStock($exchange, 'NEW', 60); // too little history to rank

    $report = app(BuildStrategyReport::class)();

    expect($engine->requests)->toHaveCount(1);
    $stocks = $engine->requests[0]['stocks'];
    expect(array_column($stocks, 'symbol'))->toBe(['PCBL'])
        ->and($stocks[0]['dates'])->toHaveCount(300)
        ->and($stocks[0]['dates'][299])->toBe('2026-09-18')
        ->and($stocks[0]['close'][0])->toEqual(102)
        ->and($stocks[0]['fundamentals'])->toBe(['eps' => 22.67, 'eps_fiscal_year' => '083-084', 'book_value' => 190.5]);

    expect($report?->as_of->toDateString())->toBe('2026-09-18')
        ->and($report?->stock_count)->toBe(1);

    // Rebuilding the same day replaces it.
    app(BuildStrategyReport::class)();
    expect(StrategyReport::query()->count())->toBe(1);
});

it('serves the latest report to a signed-in user', function () {
    StrategyReport::query()->create(['as_of' => '2026-09-17', 'stock_count' => 1, 'payload' => strategiesResult('2026-09-17')]);
    StrategyReport::query()->create(['as_of' => '2026-09-18', 'stock_count' => 1, 'payload' => strategiesResult()]);

    $this->getJson('/api/v1/strategies')->assertUnauthorized();
    $this->actingAs(User::factory()->create())
        ->getJson('/api/v1/strategies')
        ->assertOk()
        ->assertJsonPath('meta.as_of', '2026-09-18')
        ->assertJsonPath('data.quant.scores.PCBL', 100);
});

it('says when no report has been built yet', function () {
    $this->actingAs(User::factory()->create())
        ->getJson('/api/v1/strategies')
        ->assertNotFound()
        ->assertJsonPath('error.code', 'STRATEGIES_NOT_BUILT');
});

it('the job builds through the service and runs every weekday evening', function () {
    app()->instance(AnalysisEngine::class, new StrategiesFakeEngine);
    strategyStock(Exchange::factory()->create(['code' => 'NEPSE', 'timezone' => 'Asia/Kathmandu']), 'PCBL', 200);

    (new BuildStrategyReportJob)->handle(app(BuildStrategyReport::class));

    expect(StrategyReport::query()->count())->toBe(1);
    $events = collect(app(Schedule::class)->events())->keyBy(fn ($event) => $event->description);
    expect($events->get('strategies')?->expression)->toBe('30 20 * * 1,2,3,4,5');
});

it('the engine client posts to the strategies endpoint', function () {
    config(['stock_ai.engine.hmac_secret' => 'test-secret-that-is-at-least-32-chars', 'stock_ai.engine.url' => 'http://engine.test']);
    Http::fake(['engine.test/v1/strategies' => Http::response(strategiesResult())]);

    $result = app(AnalysisEngine::class)->strategies(['stocks' => []]);

    expect($result['quant']['as_of'])->toBe('2026-09-18');
});
