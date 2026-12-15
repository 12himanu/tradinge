<?php

declare(strict_types=1);

use App\Application\Jobs\RunAlphaReviewJob;
use App\Application\Services\RunAlphaReview;
use App\Domain\Analysis\Contracts\AnalysisEngine;
use App\Domain\Analysis\ValueObjects\EngineHealth;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Enums\PriceSource;
use App\Domain\Market\Models\AlphaPosition;
use App\Domain\Market\Models\AlphaReview;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Carbon\CarbonImmutable;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\Http;

/**
 * Answers each alpha review with the next scripted result and records what it was sent.
 */
final class AlphaFakeEngine implements AnalysisEngine
{
    /** @var list<array<string, mixed>> */
    public array $requests = [];

    /** @param list<array<string, mixed>> $results */
    public function __construct(public array $results = []) {}

    public function alphaPortfolio(array $request): array
    {
        $this->requests[] = $request;

        return array_shift($this->results) ?? [];
    }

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

/**
 * @param  list<array<string, mixed>>  $entries
 * @param  list<array<string, mixed>>  $exits
 * @param  array<string, float>|null  $week
 * @return array<string, mixed>
 */
function alphaResult(string $asOf, array $entries = [], array $exits = [], ?array $week = null): array
{
    return [
        'as_of' => $asOf, 'next_review_on' => $asOf, 'universe' => 2, 'slots' => 10,
        'entries' => $entries, 'exits' => $exits, 'holdings' => [], 'watchlist' => [],
        'week' => $week, 'backtest' => null, 'rules' => [], 'caveats' => [],
    ];
}

/** @return array<string, mixed> */
function alphaEntry(string $symbol, float $price, int $rank): array
{
    return [
        'symbol' => $symbol, 'name' => "{$symbol} Ltd", 'sector' => 'Commercial Banks', 'price' => $price,
        'rank' => $rank, 'percentile' => 99.0, 'stop_price' => $price * 0.85, 'term_ends_on' => '2026-12-18',
        'reasons' => [['key' => 'low_vol', 'title' => 'Low volatility', 'contribution' => 0.1]],
        'why' => "Ranked {$rank} of 2 today: low volatility.",
    ];
}

/** @return array<string, mixed> */
function alphaExit(string $symbol, float $price, string $code): array
{
    return [
        'symbol' => $symbol, 'name' => null, 'sector' => null, 'opened_on' => '2026-09-18', 'entry_price' => 500.0,
        'price' => $price, 'weeks_held' => 1.0, 'return_pct' => -16.0, 'net_return_pct' => -16.6,
        'percentile' => 60.0, 'code' => $code, 'why' => 'Fell 15% below the entry price.',
    ];
}

/** Daily bars for a share up to `$last`. */
function alphaStock(Exchange $exchange, string $symbol, string $last = '2026-09-18', int $bars = 200): Stock
{
    $stock = Stock::factory()->create(['exchange_id' => $exchange->id, 'symbol' => $symbol, 'sector' => 'Commercial Banks']);
    alphaBars($stock, $last, $bars);

    return $stock;
}

function alphaBars(Stock $stock, string $last, int $bars): void
{
    $end = CarbonImmutable::parse("{$last}T00:00:00Z");
    $rows = [];
    for ($index = 0; $index < $bars; $index++) {
        $rows[] = [
            'stock_id' => $stock->id,
            'timeframe' => Timeframe::D1->value,
            'bar_time' => $end->subDays($bars - 1 - $index)->toIso8601String(),
            'open' => 500, 'high' => 510, 'low' => 490, 'close' => 500,
            'volume' => 10000, 'turnover' => null,
            'source' => PriceSource::Merolagani->value,
        ];
    }
    PriceBar::query()->upsert($rows, ['stock_id', 'timeframe', 'bar_time']);
}

beforeEach(function () {
    $this->exchange = Exchange::factory()->create(['code' => 'NEPSE', 'timezone' => 'Asia/Kathmandu']);
});

it('opens the first positions, then sells and buys on the next week\'s review', function () {
    $nabil = alphaStock($this->exchange, 'NABIL');
    alphaStock($this->exchange, 'EBL');
    $engine = new AlphaFakeEngine([
        alphaResult('2026-09-18', [alphaEntry('NABIL', 500.0, 1)]),
        alphaResult(
            '2026-09-25',
            [alphaEntry('EBL', 700.0, 1)],
            [alphaExit('NABIL', 420.0, 'stop')],
            ['return_pct' => -1.5, 'benchmark_pct' => 0.5],
        ),
    ]);
    app()->instance(AnalysisEngine::class, $engine);

    $first = app(RunAlphaReview::class)();

    expect($engine->requests[0]['holdings'])->toBe([])
        ->and($engine->requests[0]['previous_review'])->toBeNull()
        ->and(array_column($engine->requests[0]['stocks'], 'symbol'))->toEqualCanonicalizing(['NABIL', 'EBL'])
        ->and($first?->nav)->toBe(100.0)
        ->and($first?->entries)->toBe(1);
    $position = AlphaPosition::query()->sole();
    expect($position->stock_id)->toBe($nabil->id)
        ->and($position->entry_price)->toBe(500.0)
        ->and($position->entry_reasons[0]['key'] ?? null)->toBe('low_vol');

    // A new week of data arrives.
    foreach (Stock::query()->get() as $stock) {
        alphaBars($stock, '2026-09-25', 7);
    }
    $second = app(RunAlphaReview::class)();

    expect($engine->requests[1]['holdings'])->toBe([['symbol' => 'NABIL', 'opened_on' => '2026-09-18', 'entry_price' => 500.0]])
        ->and($engine->requests[1]['previous_review'])->toBe('2026-09-18')
        ->and($second?->nav)->toBe(98.5)
        ->and($second?->benchmark_nav)->toBe(100.5);
    $closed = AlphaPosition::query()->where('symbol', 'NABIL')->sole();
    expect($closed->closed_on?->toDateString())->toBe('2026-09-25')
        ->and($closed->exit_code)->toBe('stop')
        ->and($closed->net_return_pct)->toBe(-16.6)
        ->and(AlphaPosition::query()->open()->pluck('symbol')->all())->toBe(['EBL']);

    // The request matches the engine's contract: nothing it would reject as unknown.
    $schema = json_decode((string) file_get_contents(base_path('../ai-engine/contracts/alpha_portfolio_request.schema.json')), true);
    expect(array_diff(array_keys($engine->requests[1]), array_keys($schema['properties'])))->toBe([])
        ->and(array_keys($engine->requests[1]['holdings'][0]))->toEqualCanonicalizing(array_keys($schema['$defs']['AlphaHolding']['properties']));
});

it('does not review the same data twice, and --force replaces the review cleanly', function () {
    alphaStock($this->exchange, 'NABIL');
    $engine = new AlphaFakeEngine([
        alphaResult('2026-09-18', [alphaEntry('NABIL', 500.0, 1)]),
        alphaResult('2026-09-18', [alphaEntry('NABIL', 505.0, 1)]),
    ]);
    app()->instance(AnalysisEngine::class, $engine);

    $first = app(RunAlphaReview::class)();
    $again = app(RunAlphaReview::class)();

    expect($again?->id)->toBe($first?->id)
        ->and($engine->requests)->toHaveCount(1);

    $this->artisan('market:alpha', ['--force' => true])->assertSuccessful();

    expect($engine->requests)->toHaveCount(2)
        ->and($engine->requests[1]['holdings'])->toBe([]) // the forced run starts from before the undone review
        ->and(AlphaReview::query()->count())->toBe(1)
        ->and(AlphaPosition::query()->sole()->entry_price)->toBe(505.0);
});

it('serves the latest review with the record, the NAV series and the in-and-out log', function () {
    $this->getJson('/api/v1/alpha-portfolio')->assertUnauthorized();
    $user = User::factory()->create();
    $this->actingAs($user)->getJson('/api/v1/alpha-portfolio')
        ->assertNotFound()
        ->assertJsonPath('error.code', 'ALPHA_NOT_BUILT');

    alphaStock($this->exchange, 'NABIL');
    alphaStock($this->exchange, 'EBL');
    app()->instance(AnalysisEngine::class, new AlphaFakeEngine([
        alphaResult('2026-09-18', [alphaEntry('NABIL', 500.0, 1)]),
        alphaResult('2026-09-25', [alphaEntry('EBL', 700.0, 1)], [alphaExit('NABIL', 600.0, 'term')], ['return_pct' => 2.0, 'benchmark_pct' => 1.0]),
    ]));
    app(RunAlphaReview::class)();
    foreach (Stock::query()->get() as $stock) {
        alphaBars($stock, '2026-09-25', 7);
    }
    app(RunAlphaReview::class)();
    AlphaPosition::query()->where('symbol', 'NABIL')->update(['net_return_pct' => 18.9]);

    $this->actingAs($user)->getJson('/api/v1/alpha-portfolio')
        ->assertOk()
        ->assertJsonPath('meta.as_of', '2026-09-25')
        ->assertJsonPath('data.review.as_of', '2026-09-25')
        ->assertJsonPath('data.record.started_on', '2026-09-18')
        ->assertJsonPath('data.record.reviews', 2)
        ->assertJsonPath('data.record.return_pct', 2)
        ->assertJsonPath('data.record.closed_trades', 1)
        ->assertJsonPath('data.record.win_rate_pct', 100)
        ->assertJsonPath('data.record.open_positions', 1)
        ->assertJsonCount(2, 'data.nav')
        ->assertJsonPath('data.changes.0.as_of', '2026-09-25')
        ->assertJsonPath('data.changes.0.entries.0.symbol', 'EBL')
        ->assertJsonPath('data.changes.0.exits.0.symbol', 'NABIL')
        ->assertJsonPath('data.changes.0.exits.0.code', 'term')
        ->assertJsonPath('data.changes.1.entries.0.still_held', false);
});

it('the job reviews through the service and runs every Friday evening', function () {
    alphaStock($this->exchange, 'NABIL');
    app()->instance(AnalysisEngine::class, new AlphaFakeEngine([alphaResult('2026-09-18')]));

    (new RunAlphaReviewJob)->handle(app(RunAlphaReview::class));

    expect(AlphaReview::query()->count())->toBe(1);
    $events = collect(app(Schedule::class)->events())->keyBy(fn ($event) => $event->description);
    expect($events->get('alpha-portfolio')?->expression)->toBe('45 20 * * 5');
});

it('the engine client posts to the alpha-portfolio endpoint', function () {
    config(['stock_ai.engine.hmac_secret' => 'test-secret-that-is-at-least-32-chars', 'stock_ai.engine.url' => 'http://engine.test']);
    Http::fake(['engine.test/v1/alpha-portfolio' => Http::response(alphaResult('2026-09-18'))]);

    expect(app(AnalysisEngine::class)->alphaPortfolio(['stocks' => []])['as_of'])->toBe('2026-09-18');
});
