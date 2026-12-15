<?php

declare(strict_types=1);

use App\Application\Jobs\BuildMarketPulseJob;
use App\Application\Services\BuildMarketPulse;
use App\Application\Services\BuildStockProfile;
use App\Application\Services\NepseIndex;
use App\Application\Services\QuickTrendHealth;
use App\Application\Services\ReviewQuickTrend;
use App\Domain\Analysis\Contracts\AnalysisEngine;
use App\Domain\Analysis\ValueObjects\EngineHealth;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Enums\InstrumentType;
use App\Domain\Market\Enums\PriceSource;
use App\Domain\Market\Enums\ReviewPeriod;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\MarketPulse;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\QuickTrendReview;
use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Carbon\CarbonImmutable;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;

/**
 * Records the pulse request and answers with a fixed result.
 */
final class PulseFakeEngine implements AnalysisEngine
{
    /** @var list<array<string, mixed>> */
    public array $requests = [];

    /** @param array<string, mixed> $result */
    public function __construct(private readonly array $result) {}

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
        return [];
    }

    public function alphaPortfolio(array $request): array
    {
        return [];
    }

    public function analyze(array $request, ?Closure $onEvent = null): array
    {
        return [];
    }

    /** @var list<array<string, mixed>> */
    public array $tradeRequests = [];

    /** @var list<array<string, mixed>> */
    public array $summaryRequests = [];

    /** One finished trade per stock in each re-test batch, worth `$tradeR`. */
    public float $tradeR = 0.5;

    public function pulse(array $request): array
    {
        $this->requests[] = $request;

        return $this->result;
    }

    public function quickTrendTrades(array $request): array
    {
        $this->tradeRequests[] = $request;
        $trades = [];
        foreach ($request['stocks'] as $stock) {
            $trades[] = ['symbol' => $stock['symbol'], 'r_net' => $this->tradeR];
        }

        return ['trades' => $trades];
    }

    /** @var list<array<string, mixed>> */
    public array $profileRequests = [];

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
        $this->profileRequests[] = $request;

        return [
            'symbol' => $request['symbol'],
            'quick_trend' => ['state' => 'none'],
            'read' => ['verdict' => 'mixed', 'headline' => 'Mixed: early trend turn, but long-run downtrend.'],
        ];
    }

    public function quickTrendSummary(array $request): array
    {
        $this->summaryRequests[] = $request;
        $rs = array_column($request['trades'], 'r_net');

        return [
            'trades' => count($rs),
            'win_rate' => 100.0,
            'average_r' => $rs === [] ? null : array_sum($rs) / count($rs),
            'total_r' => array_sum($rs),
            'by_year' => [],
        ];
    }
}

/** @return array<string, mixed> */
function pulseResult(string $asOf = '2026-09-18'): array
{
    return [
        'as_of' => $asOf,
        'stocks' => 1,
        'windows' => [],
        'aligned' => [],
        'signals' => [['symbol' => 'PCBL', 'action' => 'buy_next_open']],
        'open_trades' => [],
        'closed_trades' => [],
        'track_record' => ['trades' => 0, 'wins' => 0, 'win_rate' => null, 'average_r' => null, 'total_r' => 0],
        'setup' => ['name' => 'Quick trend', 'summary' => '', 'rules' => [], 'tested' => ''],
    ];
}

function pulseExchange(): Exchange
{
    return Exchange::factory()->create(['code' => 'NEPSE', 'timezone' => 'Asia/Kathmandu']);
}

function pulseStock(Exchange $exchange, string $symbol, int $bars, string $lastDay = '2026-09-18', array $attributes = []): Stock
{
    $stock = Stock::factory()->create(['exchange_id' => $exchange->id, 'symbol' => $symbol, ...$attributes]);
    $last = CarbonImmutable::parse($lastDay.'T00:00:00Z');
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

it('sends the last 200 bars of every current ordinary share and files the pulse', function () {
    $engine = new PulseFakeEngine(pulseResult());
    app()->instance(AnalysisEngine::class, $engine);
    $exchange = pulseExchange();
    pulseStock($exchange, 'PCBL', 250, attributes: ['sector' => 'Commercial Banks']);
    pulseStock($exchange, 'SHORT', 40);                                   // too little history
    pulseStock($exchange, 'GONE', 250, '2025-01-10');                     // stale: suspended
    pulseStock($exchange, 'NIFRA', 250, attributes: ['instrument_type' => InstrumentType::Debenture->value]);

    $pulse = app(BuildMarketPulse::class)();

    expect($engine->requests)->toHaveCount(1);
    $stocks = $engine->requests[0]['stocks'];
    expect(array_column($stocks, 'symbol'))->toBe(['PCBL'])
        ->and($stocks[0]['sector'])->toBe('Commercial Banks')
        ->and($stocks[0]['bars'])->toHaveCount(BuildMarketPulse::BARS)
        ->and($stocks[0]['bars'][199]['date'])->toBe('2026-09-18T00:00:00Z')
        ->and($stocks[0]['bars'][0]['date'] < $stocks[0]['bars'][1]['date'])->toBeTrue();

    expect($pulse)->not->toBeNull()
        ->and($pulse?->as_of->toDateString())->toBe('2026-09-18')
        ->and($pulse?->stock_count)->toBe(1)
        ->and($pulse?->signal_count)->toBe(1);

    // The verdict is the stock page's, from its full history, not the pulse's 200 bars.
    expect($engine->profileRequests)->toHaveCount(1)
        ->and($pulse?->payload['signals'][0]['read_verdict'])->toBe('mixed')
        ->and($pulse?->payload['signals'][0]['read_headline'])->toStartWith('Mixed');
});

it('replaces the same day rather than filing it twice', function () {
    app()->instance(AnalysisEngine::class, new PulseFakeEngine(pulseResult()));
    pulseStock(pulseExchange(), 'PCBL', 250);

    app(BuildMarketPulse::class)();
    app(BuildMarketPulse::class)();

    expect(MarketPulse::query()->count())->toBe(1);
});

it('serves the latest pulse to a signed-in user', function () {
    MarketPulse::query()->create(['as_of' => '2026-09-17', 'stock_count' => 1, 'payload' => pulseResult('2026-09-17')]);
    MarketPulse::query()->create(['as_of' => '2026-09-18', 'stock_count' => 1, 'payload' => pulseResult()]);

    $this->getJson('/api/v1/market-pulse')->assertUnauthorized();
    $this->actingAs(User::factory()->create())
        ->getJson('/api/v1/market-pulse')
        ->assertOk()
        ->assertJsonPath('meta.as_of', '2026-09-18')
        ->assertJsonPath('data.signals.0.symbol', 'PCBL');
});

it('says when no pulse has been built yet', function () {
    $this->actingAs(User::factory()->create())
        ->getJson('/api/v1/market-pulse')
        ->assertNotFound()
        ->assertJsonPath('error.code', 'PULSE_NOT_BUILT');
});

it('the job builds the pulse through the service', function () {
    app()->instance(AnalysisEngine::class, new PulseFakeEngine(pulseResult()));
    pulseStock(pulseExchange(), 'PCBL', 250);

    (new BuildMarketPulseJob)->handle(app(BuildMarketPulse::class));

    expect(MarketPulse::query()->value('signal_count'))->toBe(1);
});

it('the engine client signs the request and posts it as JSON', function () {
    config(['stock_ai.engine.hmac_secret' => 'test-secret-that-is-at-least-32-chars', 'stock_ai.engine.url' => 'http://engine.test']);
    Http::fake(['engine.test/v1/pulse' => Http::response(pulseResult())]);

    $result = app(AnalysisEngine::class)->pulse(['stocks' => []]);

    expect($result['as_of'])->toBe('2026-09-18');
    Http::assertSent(function (Request $request): bool {
        $signature = hash_hmac('sha256', $request->header('X-Timestamp')[0].'.'.$request->body(), 'test-secret-that-is-at-least-32-chars');

        return $request->method() === 'POST'
            && $request->body() === '{"stocks":[]}'
            && $request->header('X-Signature')[0] === $signature;
    });
});

// --------------------------------------------------------------------------- scheduled re-tests (P7-23)

it('re-tests the setup in batches over the trailing 12 months and files the summary', function () {
    $engine = new PulseFakeEngine(pulseResult());
    app()->instance(AnalysisEngine::class, $engine);
    $exchange = pulseExchange();
    foreach (range(1, ReviewQuickTrend::BATCH + 5) as $n) {
        pulseStock($exchange, sprintf('S%03d', $n), 600);
    }

    $review = app(ReviewQuickTrend::class)(ReviewPeriod::Weekly);

    expect($engine->tradeRequests)->toHaveCount(2)
        ->and(count($engine->tradeRequests[0]['stocks']))->toBe(ReviewQuickTrend::BATCH)
        ->and($engine->tradeRequests[0]['start'])->toBe('2025-09-18T00:00:00Z')
        // Warm-up bars before the start, so the 60-session trend can be measured on day one.
        ->and($engine->tradeRequests[0]['stocks'][0]['bars'][0]['date'])->toBe('2025-04-21T00:00:00Z')
        ->and($engine->summaryRequests)->toHaveCount(1)
        ->and($engine->summaryRequests[0]['trades'])->toHaveCount(ReviewQuickTrend::BATCH + 5);

    expect($review?->period)->toBe(ReviewPeriod::Weekly)
        ->and($review?->trade_count)->toBe(ReviewQuickTrend::BATCH + 5)
        ->and((float) $review?->average_r)->toBe(0.5)
        ->and($review?->starts_on->toDateString())->toBe('2025-09-18');
});

it('the monthly re-test looks back three years', function () {
    $engine = new PulseFakeEngine(pulseResult());
    app()->instance(AnalysisEngine::class, $engine);
    pulseStock(pulseExchange(), 'PCBL', 1300);

    app(ReviewQuickTrend::class)(ReviewPeriod::Monthly);

    expect($engine->tradeRequests[0]['start'])->toBe('2023-09-18T00:00:00Z');
});

it('pauses new signals when the trailing year lost money on enough trades', function (int $trades, float $average, string $status) {
    QuickTrendReview::query()->create([
        'period' => 'weekly', 'as_of' => '2026-09-18', 'starts_on' => '2025-09-18',
        'stock_count' => 250, 'trade_count' => $trades, 'average_r' => $average, 'summary' => [],
    ]);

    expect(app(QuickTrendHealth::class)()['status'])->toBe($status);
})->with([
    'losing year' => [120, -0.08, 'paused'],
    'paying year' => [120, 0.15, 'active'],
    'too few trades to judge' => [12, -0.6, 'active'],
]);

it('is unreviewed until the first weekly re-test', function () {
    expect(app(QuickTrendHealth::class)()['status'])->toBe('unreviewed');
});

it('serves the setup health with the pulse', function () {
    MarketPulse::query()->create(['as_of' => '2026-09-18', 'stock_count' => 1, 'payload' => pulseResult()]);
    QuickTrendReview::query()->create([
        'period' => 'weekly', 'as_of' => '2026-09-18', 'starts_on' => '2025-09-18',
        'stock_count' => 250, 'trade_count' => 120, 'average_r' => -0.08, 'summary' => ['trades' => 120],
    ]);

    $this->actingAs(User::factory()->create())
        ->getJson('/api/v1/market-pulse')
        ->assertOk()
        ->assertJsonPath('meta.health.status', 'paused')
        ->assertJsonPath('meta.health.weekly.label', 'last 12 months')
        ->assertJsonPath('meta.health.monthly', null);
});

it('runs daily, weekly and monthly on its own', function () {
    $events = collect(app(Schedule::class)->events())->keyBy(fn ($event) => $event->description);

    expect($events->get('market-pulse')?->expression)->toBe('0 20 * * 1,2,3,4,5')
        ->and($events->get('quick-trend-weekly')?->expression)->toBe('0 21 * * 5')
        ->and($events->get('quick-trend-monthly')?->expression)->toBe('30 21 1 * *');
});

// --------------------------------------------------------------------------- stock profile (Phase 7.6)

it('builds the stock profile from the stored bars, blended with the latest monthly re-test', function () {
    $engine = new PulseFakeEngine(pulseResult());
    app()->instance(AnalysisEngine::class, $engine);
    $stock = pulseStock(pulseExchange(), 'PCBL', 300, attributes: ['sector' => 'Commercial Banks']);
    QuickTrendReview::query()->create([
        'period' => 'monthly', 'as_of' => '2026-09-18', 'starts_on' => '2023-09-18',
        'stock_count' => 250, 'trade_count' => 675, 'average_r' => 0.176,
        'summary' => ['trades' => 675, 'win_rate' => 39.0, 'average_r' => 0.176],
    ]);

    $this->actingAs(User::factory()->create())
        ->getJson("/api/v1/stocks/{$stock->id}/profile")
        ->assertOk()
        ->assertJsonPath('data.symbol', 'PCBL');

    $request = $engine->profileRequests[0];
    expect($request['bars'])->toHaveCount(300)
        ->and($request['bars'][299]['date'])->toBe('2026-09-18T00:00:00Z')
        ->and($request['sector'])->toBe('Commercial Banks')
        ->and($request['prior'])->toMatchArray(['trades' => 675, 'win_rate' => 39.0])
        ->and($request['prior']['source'])->toContain('2023-09-18');

    // Cached until a new bar or a new re-test: a second view does not call the engine.
    $this->actingAs(User::factory()->create())->getJson("/api/v1/stocks/{$stock->id}/profile")->assertOk();
    expect($engine->profileRequests)->toHaveCount(1);
});

it('says when a stock has too little history for a profile', function () {
    app()->instance(AnalysisEngine::class, new PulseFakeEngine(pulseResult()));
    $stock = pulseStock(pulseExchange(), 'NEW', 30);

    $this->actingAs(User::factory()->create())
        ->getJson("/api/v1/stocks/{$stock->id}/profile")
        ->assertNotFound()
        ->assertJsonPath('error.code', 'INSUFFICIENT_DATA');
});

// --------------------------------------------------------------------------- market filter (P7-13c)

function pulseIndex(Exchange $exchange, int $bars, string $lastDay = '2026-09-18'): Stock
{
    return pulseStock($exchange, 'NEPSE', $bars, $lastDay, ['instrument_type' => InstrumentType::Index->value]);
}

it('sends the NEPSE index closes with the pulse, and never treats the index as a share', function () {
    $engine = new PulseFakeEngine(pulseResult());
    app()->instance(AnalysisEngine::class, $engine);
    $exchange = pulseExchange();
    pulseStock($exchange, 'PCBL', 250);
    pulseIndex($exchange, 400);

    app(BuildMarketPulse::class)();

    $request = $engine->requests[0];
    expect(array_column($request['stocks'], 'symbol'))->toBe(['PCBL'])
        ->and($request['index'])->toHaveCount(NepseIndex::RECENT)
        ->and($request['index'][NepseIndex::RECENT - 1])->toBe(['date' => '2026-09-18', 'close' => 102.0])
        ->and($request['index'][0]['date'] < $request['index'][1]['date'])->toBeTrue();
});

it('sends an empty index when none is stored, so the engine reports the backdrop as unknown', function () {
    $engine = new PulseFakeEngine(pulseResult());
    app()->instance(AnalysisEngine::class, $engine);
    pulseStock(pulseExchange(), 'PCBL', 250);

    app(BuildMarketPulse::class)();

    expect($engine->requests[0]['index'])->toBe([]);
});

it('sends the index from 120 sessions before the re-test window, to split trades by backdrop', function () {
    $engine = new PulseFakeEngine(pulseResult());
    app()->instance(AnalysisEngine::class, $engine);
    $exchange = pulseExchange();
    pulseStock($exchange, 'PCBL', 600);
    pulseIndex($exchange, 900);

    app(ReviewQuickTrend::class)(ReviewPeriod::Weekly);

    $index = $engine->summaryRequests[0]['index'];
    // Start 2025-09-18, minus 250 calendar days of warm-up.
    expect($index[0]['date'])->toBe('2025-01-11')
        ->and(end($index)['date'])->toBe('2026-09-18');
});

it('sends the index with the stock profile and rebuilds it when a new index bar lands', function () {
    $engine = new PulseFakeEngine(pulseResult());
    app()->instance(AnalysisEngine::class, $engine);
    $exchange = pulseExchange();
    $stock = pulseStock($exchange, 'PCBL', 300);
    $index = pulseIndex($exchange, 200, '2026-09-17');

    app(BuildStockProfile::class)($stock);
    expect($engine->profileRequests[0]['index'])->toHaveCount(200)
        ->and(end($engine->profileRequests[0]['index'])['date'])->toBe('2026-09-17');

    app(BuildStockProfile::class)($stock);
    expect($engine->profileRequests)->toHaveCount(1);

    PriceBar::query()->create([
        'stock_id' => $index->id, 'timeframe' => Timeframe::D1->value, 'bar_time' => '2026-09-18T00:00:00Z',
        'open' => 100, 'high' => 104, 'low' => 98, 'close' => 103, 'volume' => 0,
        'source' => PriceSource::Merolagani->value,
    ]);
    app(BuildStockProfile::class)($stock);
    expect($engine->profileRequests)->toHaveCount(2);
});
