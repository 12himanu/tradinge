<?php

declare(strict_types=1);

use App\Application\Jobs\EvaluatePredictionsJob;
use App\Application\Services\Stats\CalibrationService;
use App\Application\Services\TrackScanBuy;
use App\Domain\Analysis\Enums\Decision;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Enums\InstrumentType;
use App\Domain\Market\Models\MarketScan;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use App\Domain\Prediction\Enums\OutcomeResult;
use App\Domain\Prediction\Enums\PredictionKind;
use App\Domain\Prediction\Enums\PredictionSource;
use App\Domain\Prediction\Enums\PredictionStatus;
use App\Domain\Prediction\Enums\TriggerType;
use App\Domain\Prediction\Models\Prediction;
use App\Domain\Prediction\Services\PredictionEvaluator;
use App\Domain\Shared\Enums\Timeframe;
use App\Domain\Shared\Enums\TradingStyle;
use Carbon\CarbonImmutable;

/**
 * Scanner BUYs are scored like any other prediction (P7-47): one per BUY, from the plan the stock
 * page shows, never twice for one session, never while the last pick on the stock is still open.
 */
beforeEach(function (): void {
    $this->user = User::factory()->create();
    $this->stock = Stock::factory()->create(['symbol' => 'LSL']);
});

/** A plan as the engine emits it: viable and triggered unless told otherwise. */
function scanPlan(array $overrides = []): array
{
    return [
        'direction' => 'long',
        'entry_type' => 'pullback',
        'entry_price' => 287.1,
        'trigger_type' => 'touch',
        'trigger_price' => 287.1,
        'stop_price' => 279.34,
        'targets' => [362.0, 390.0],
        'rr_net' => 6.88,
        'quantity' => 160,
        'viable' => true,
        'trigger_met' => true,
        'size_factor' => 1.0,
        ...$overrides,
    ];
}

function buyScan(Stock $stock, string $day, array $overrides = []): MarketScan
{
    return MarketScan::query()->create([
        'stock_id' => $stock->id,
        'scanned_on' => $day,
        'as_of' => CarbonImmutable::parse($day.'T00:00:00Z'),
        'timeframe' => Timeframe::D1,
        'trading_style' => TradingStyle::Swing,
        'last_price' => 289.9,
        'bar_count' => 400,
        'setup_score' => 88,
        'decision' => Decision::Buy,
        'plans' => [scanPlan()],
        'engine_version' => '0.1.0+cfg.scan',
        ...$overrides,
    ]);
}

it('files a scanner BUY as a trade-setup prediction from the ticket plan', function (): void {
    $scan = buyScan($this->stock, '2026-11-26', [
        // Not viable comes first in the list on purpose: the ticket plan is the first viable one.
        'plans' => [scanPlan(['viable' => false, 'entry_price' => 300]), scanPlan()],
    ]);

    expect(app(TrackScanBuy::class)($scan))->toBe(1);

    $prediction = Prediction::query()->sole();
    expect($prediction->source)->toBe(PredictionSource::Scan)
        ->and($prediction->analysis_id)->toBeNull()
        ->and($prediction->market_scan_id)->toBe($scan->id)
        ->and($prediction->user_id)->toBe($this->user->id)
        ->and($prediction->kind)->toBe(PredictionKind::TradeSetup)
        ->and($prediction->trigger_type)->toBe(TriggerType::Touch)
        ->and((float) $prediction->entry_price)->toBe(287.1)
        ->and((float) $prediction->stop_price)->toBe(279.34)
        ->and((float) $prediction->target_price_1)->toBe(362.0)
        ->and((float) $prediction->target_price_2)->toBe(390.0)
        ->and($prediction->setup_score)->toBe(88)
        ->and($prediction->horizon_bars)->toBe(20)
        ->and($prediction->status)->toBe(PredictionStatus::Pending)
        ->and($prediction->engine_version)->toBe('0.1.0+cfg.scan')
        ->and($prediction->expires_at->greaterThan($prediction->as_of))->toBeTrue();
});

it('files nothing for a WAIT, an error, or a BUY without a triggered plan', function (): void {
    $track = app(TrackScanBuy::class);

    expect($track(buyScan($this->stock, '2026-11-20', ['decision' => Decision::Wait])))->toBe(0)
        ->and($track(buyScan($this->stock, '2026-11-21', ['error_code' => 'ENGINE'])))->toBe(0)
        ->and($track(buyScan($this->stock, '2026-11-22', ['plans' => [scanPlan(['trigger_met' => false])]])))->toBe(0)
        ->and($track(buyScan($this->stock, '2026-11-23', ['plans' => [scanPlan(['quantity' => 0])]])))->toBe(0)
        ->and(Prediction::query()->count())->toBe(0);
});

it('never files a second pick for the same session when the stock is re-scanned', function (): void {
    $scan = buyScan($this->stock, '2026-11-26');
    $track = app(TrackScanBuy::class);

    $track($scan);
    $scan->update(['setup_score' => 91]);
    $track($scan);

    expect(Prediction::query()->count())->toBe(1)
        ->and(Prediction::query()->sole()->setup_score)->toBe(88);
});

it('skips a new BUY while the last pick on the stock is still running, and files once it has ended', function (): void {
    $track = app(TrackScanBuy::class);
    $track(buyScan($this->stock, '2026-11-02'));

    // Two sessions later the same trade is still open: a repeat, not a new pick.
    expect($track(buyScan($this->stock, '2026-11-04')))->toBe(0);

    // Once the first pick resolved, the next BUY is a new trade.
    Prediction::query()->sole()->forceFill([
        'status' => PredictionStatus::Stopped,
        'resolved_at' => CarbonImmutable::parse('2026-11-10T00:00:00Z'),
    ])->save();

    expect($track(buyScan($this->stock, '2026-11-12')))->toBe(1)
        ->and(Prediction::query()->count())->toBe(2);
});

it('files nothing for a debenture or a fund, which no longer get the bars to resolve it', function (): void {
    $debenture = Stock::factory()->create(['symbol' => 'KBLD90', 'instrument_type' => InstrumentType::Debenture]);

    expect(app(TrackScanBuy::class)(buyScan($debenture, '2026-09-15')))->toBe(0)
        ->and(Prediction::query()->count())->toBe(0);
});

it('files one pick per user', function (): void {
    User::factory()->create();

    expect(app(TrackScanBuy::class)(buyScan($this->stock, '2026-11-26')))->toBe(2);
});

it('back-fills past BUYs oldest first, leaving out readings of stale data', function (): void {
    buyScan($this->stock, '2026-11-02');
    buyScan(Stock::factory()->create(['symbol' => 'NBL']), '2026-11-10');
    // A scan filed long after its last bar was never a live pick.
    $stale = buyScan(Stock::factory()->create(['symbol' => 'OLD']), '2016-08-31');
    $stale->forceFill(['created_at' => CarbonImmutable::parse('2026-11-20')])->save();

    $this->artisan('market:track-scan-buys')
        ->expectsOutputToContain('2 scanner BUY(s) read, 2 prediction(s) filed.')
        ->assertSuccessful();

    expect(Prediction::query()->where('source', 'scan')->count())->toBe(2);
});

it('is scored by the evening evaluator like any other prediction', function (): void {
    $scan = buyScan($this->stock, '2026-09-10', [
        'plans' => [scanPlan(['trigger_type' => 'immediate', 'trigger_price' => null, 'entry_price' => 290, 'stop_price' => 280, 'targets' => [310.0]])],
    ]);
    app(TrackScanBuy::class)($scan);

    foreach ([['2026-09-13', 291, 312, 289, 311]] as [$day, $open, $high, $low, $close]) {
        PriceBar::factory()->create([
            'stock_id' => $this->stock->id,
            'timeframe' => Timeframe::D1,
            'bar_time' => CarbonImmutable::parse($day.'T00:00:00Z'),
            'open' => $open, 'high' => $high, 'low' => $low, 'close' => $close,
        ]);
    }

    (new EvaluatePredictionsJob)->handle(app(PredictionEvaluator::class), app(CalibrationService::class));

    $prediction = Prediction::query()->sole()->load('outcome');
    expect($prediction->status)->toBe(PredictionStatus::TargetHit)
        ->and($prediction->outcome?->result)->toBe(OutcomeResult::Win);
});

it('can be shown apart from analyses on the Performance page', function (): void {
    app(TrackScanBuy::class)(buyScan($this->stock, '2026-11-26'));
    $this->actingAs($this->user);

    $this->getJson('/api/v1/stats/performance?source=scan')
        ->assertOk()
        ->assertJsonPath('data.filters.source', 'scan')
        ->assertJsonPath('data.overall.predictions', 1);

    $this->getJson('/api/v1/stats/performance?source=analysis')
        ->assertOk()
        ->assertJsonPath('data.overall.predictions', 0);

    $this->getJson('/api/v1/stats/performance?group_by=source')
        ->assertOk()
        ->assertJsonPath('data.groups.0.group', 'scan');
});
