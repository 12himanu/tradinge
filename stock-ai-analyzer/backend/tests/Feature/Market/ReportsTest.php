<?php

declare(strict_types=1);

use App\Domain\Identity\Models\User;
use App\Domain\Market\Models\AlphaPosition;
use App\Domain\Market\Models\AlphaReview;
use App\Domain\Market\Models\MarketPulse;
use App\Domain\Market\Models\MarketScan;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;

/**
 * Two shares named on 20 Nov, then one session (23 Nov): ALFA closes +8% after touching 111,
 * BETA closes −2%. The market's median next-session move is therefore +3%.
 *
 * @return array{0: Stock, 1: Stock}
 */
function reportMarket(): array
{
    $alfa = Stock::factory()->create(['symbol' => 'ALFA', 'sector' => 'Commercial Banks']);
    $beta = Stock::factory()->create(['symbol' => 'BETA', 'sector' => 'Hydro Power']);

    $bar = fn (Stock $s, string $d, float $o, float $h, float $l, float $c) => PriceBar::factory()->create([
        'stock_id' => $s->id, 'timeframe' => '1D', 'bar_time' => "{$d} 00:00:00+00",
        'open' => $o, 'high' => $h, 'low' => $l, 'close' => $c, 'source' => 'csv',
    ]);
    $bar($alfa, '2026-11-20', 100, 100, 100, 100);
    $bar($beta, '2026-11-20', 100, 100, 100, 100);
    $bar($alfa, '2026-11-23', 101, 111, 99, 108);
    $bar($beta, '2026-11-23', 100, 100, 97, 98);

    return [$alfa, $beta];
}

function reportScan(Stock $stock, string $decision, array $plans = []): void
{
    MarketScan::query()->forceCreate([
        'stock_id' => $stock->id, 'scanned_on' => '2026-11-20', 'timeframe' => '1D',
        'trading_style' => 'swing', 'last_price' => 100, 'decision' => $decision, 'setup_score' => 70,
        'has_viable_plan' => $plans !== [], 'plans' => $plans, 'decision_rationale' => 'because',
    ]);
}

it('requires authentication for the reports', function () {
    $this->getJson('/api/v1/reports/hotlist')->assertUnauthorized();
    $this->getJson('/api/v1/reports/alpha')->assertUnauthorized();
    $this->getJson('/api/v1/reports/pulse')->assertUnauthorized();
});

it('says so when there is nothing to report yet', function () {
    $user = User::factory()->create();
    $this->actingAs($user)->getJson('/api/v1/reports/hotlist')->assertNotFound();
    $this->actingAs($user)->getJson('/api/v1/reports/alpha')->assertNotFound();
    $this->actingAs($user)->getJson('/api/v1/reports/pulse')->assertNotFound();
});

it('grades the hotlist against the next session and the market', function () {
    [$alfa, $beta] = reportMarket();
    reportScan($alfa, 'buy', [[
        'viable' => true, 'direction' => 'long', 'entry_type' => 'market', 'trigger_type' => 'immediate',
        'entry_price' => 100, 'stop_price' => 95, 'targets' => [110],
    ]]);
    reportScan($beta, 'avoid');

    $response = $this->actingAs(User::factory()->create())->getJson('/api/v1/reports/hotlist');

    $response->assertOk()
        ->assertJsonPath('data.session', '2026-11-20')
        ->assertJsonPath('data.market_next.date', '2026-11-23')
        ->assertJsonPath('data.market_next.median_pct', 3)
        ->assertJsonPath('data.groups.buy.picks.0.symbol', 'ALFA')
        ->assertJsonPath('data.groups.buy.picks.0.next.change_pct', 8)
        ->assertJsonPath('data.groups.buy.picks.0.vs_market_pct', 5)
        ->assertJsonPath('data.groups.buy.picks.0.call_right', true)
        ->assertJsonPath('data.groups.buy.picks.0.plan.status', 'target')
        ->assertJsonPath('data.groups.buy.picks.0.plan.r', 2)
        ->assertJsonPath('data.groups.avoid.picks.0.call_right', true)
        ->assertJsonPath('data.groups.avoid.summary.average_next_pct', -2)
        ->assertJsonPath('data.history.0.buy.average_pct', 8);
});

it('counts a session that touches both stop and target as stopped', function () {
    [$alfa] = reportMarket();
    reportScan($alfa, 'buy', [[
        'viable' => true, 'direction' => 'long', 'trigger_type' => 'immediate',
        'entry_price' => 100, 'stop_price' => 99.5, 'targets' => [110],
    ]]);

    $this->actingAs(User::factory()->create())->getJson('/api/v1/reports/hotlist')
        ->assertJsonPath('data.groups.buy.picks.0.plan.status', 'stop')
        ->assertJsonPath('data.groups.buy.picks.0.plan.r', -1);
});

it('follows every alpha pick from its entry and marks the portfolio daily', function () {
    [$alfa] = reportMarket();
    $review = AlphaReview::query()->forceCreate([
        'as_of' => '2026-11-20', 'nav' => 100, 'benchmark_nav' => 100, 'entries' => 1, 'exits' => 0,
        'stock_count' => 2, 'payload' => ['slots' => 10, 'holdings' => [['symbol' => 'ALFA', 'stop_price' => 85.0, 'status' => 'new']]],
    ]);
    AlphaPosition::query()->forceCreate([
        'stock_id' => $alfa->id, 'symbol' => 'ALFA', 'opened_review_id' => $review->id,
        'opened_on' => '2026-11-20', 'entry_price' => 100, 'entry_rank' => 1,
    ]);

    $this->actingAs(User::factory()->create())->getJson('/api/v1/reports/alpha')
        ->assertOk()
        ->assertJsonPath('data.positions.0.return_pct', 8)
        ->assertJsonPath('data.positions.0.path.1.date', '2026-11-23')
        ->assertJsonPath('data.positions.0.stop_price', 85)
        ->assertJsonPath('data.batches.0.count', 1)
        ->assertJsonPath('data.batches.0.average_pct', 8)
        // One of ten slots up 8%, the rest cash; the market averaged +3%.
        ->assertJsonPath('data.daily.1.portfolio', 100.8)
        ->assertJsonPath('data.daily.1.benchmark', 103);
});

it('grades the pulse lists and walks its signals from the next open', function () {
    reportMarket();
    MarketPulse::query()->forceCreate([
        'as_of' => '2026-11-20', 'stock_count' => 2, 'signal_count' => 1,
        'payload' => [
            'signals' => [['symbol' => 'ALFA', 'reference_close' => 100, 'stop' => 95, 'target' => 104]],
            'aligned' => [['symbol' => 'ALFA', 'close' => 100, 'day_pct' => 1.0]],
            'windows' => [[
                'key' => 'day', 'label' => 'Today', 'sectors' => [],
                'market' => ['breadth_pct' => 50.0, 'median_return_pct' => 0.0, 'advancers' => 1, 'stocks' => 2],
                'gainers' => [['symbol' => 'BETA', 'close' => 100, 'return_pct' => 2.0]],
                'losers' => [],
            ]],
            'track_record' => ['total_r' => 1.5],
        ],
    ]);

    $this->actingAs(User::factory()->create())->getJson('/api/v1/reports/pulse')
        ->assertOk()
        ->assertJsonPath('data.session', '2026-11-20')
        ->assertJsonPath('data.signals.0.entry', 101)
        ->assertJsonPath('data.signals.0.status', 'target')
        ->assertJsonPath('data.aligned.summary.average_next_pct', 8)
        ->assertJsonPath('data.gainers.summary.average_next_pct', -2)
        ->assertJsonPath('data.gainers.summary.vs_market_pct', -5)
        ->assertJsonPath('data.history.0.market_next_pct', 3);
});

/**
 * ALFA bought on 20 Nov at 100 by the first review and sold at 108 by a second on 23 Nov.
 */
function reportAlphaRoundTrip(Stock $alfa): AlphaPosition
{
    $first = AlphaReview::query()->forceCreate([
        'as_of' => '2026-11-20', 'nav' => 100, 'benchmark_nav' => 100, 'entries' => 1, 'exits' => 0,
        'stock_count' => 2, 'payload' => ['slots' => 10, 'holdings' => [['symbol' => 'ALFA', 'percentile' => 99, 'status' => 'new', 'stop_price' => 85.0]]],
    ]);
    $second = AlphaReview::query()->forceCreate([
        'as_of' => '2026-11-23', 'nav' => 100.8, 'benchmark_nav' => 103, 'entries' => 0, 'exits' => 1,
        'stock_count' => 2, 'payload' => ['slots' => 10, 'holdings' => [], 'exits' => [['symbol' => 'ALFA', 'price' => 108, 'percentile' => 20, 'why' => 'Fell out of favour']]],
    ]);

    return AlphaPosition::query()->forceCreate([
        'stock_id' => $alfa->id, 'symbol' => 'ALFA', 'opened_review_id' => $first->id,
        'opened_on' => '2026-11-20', 'entry_price' => 100, 'entry_rank' => 1,
        'entry_reasons' => [['key' => 'low_vol', 'title' => 'Low volatility', 'contribution' => 0.2]],
        'closed_review_id' => $second->id, 'closed_on' => '2026-11-23', 'exit_price' => 108, 'exit_code' => 'decay',
    ]);
}

it('paper trades the alpha portfolio with whole shares, fees and gains tax', function () {
    [$alfa] = reportMarket();
    reportAlphaRoundTrip($alfa);

    // Flat 0.4% a side with no fee schedule: a 100,000 slot buys 996 shares at 100.
    $response = $this->actingAs(User::factory()->create())->getJson('/api/v1/paper/accounts/alpha?capital=1000000&fill=signal_close');

    $gross = 996 * 108;
    $fee = $gross * 0.004;
    $cost = 996 * 100 * 1.004;
    $tax = ($gross - $fee - $cost) * 0.075;

    $response->assertOk()
        ->assertJsonPath('data.ledger.0.side', 'sell')
        ->assertJsonPath('data.ledger.1.side', 'buy')
        ->assertJsonPath('data.ledger.1.qty', 996)
        ->assertJsonPath('data.summary.closed_trades', 1)
        ->assertJsonPath('data.summary.winning_trades', 1)
        ->assertJsonPath('data.summary.tax_paid', round($tax, 2))
        ->assertJsonPath('data.summary.realised_pnl', round($gross - $fee - $tax - $cost, 2))
        ->assertJsonPath('data.holdings', []);
});

it('details one alpha position with its reasons, weekly verdicts and bars', function () {
    [$alfa] = reportMarket();
    $position = reportAlphaRoundTrip($alfa);

    $this->actingAs(User::factory()->create())->getJson("/api/v1/reports/alpha/positions/{$position->id}")
        ->assertOk()
        ->assertJsonPath('data.symbol', 'ALFA')
        ->assertJsonPath('data.return_pct', 8)
        ->assertJsonPath('data.entry_reasons.0.title', 'Low volatility')
        ->assertJsonPath('data.weeks.0.status', 'new')
        ->assertJsonPath('data.weeks.1.status', 'sold')
        ->assertJsonPath('data.weeks.1.note', 'Fell out of favour')
        ->assertJsonPath('data.high_since_entry', 111)
        ->assertJsonCount(2, 'data.bars');
});

it('opens an earlier alpha review as it stood then', function () {
    [$alfa] = reportMarket();
    reportAlphaRoundTrip($alfa);
    AlphaReview::query()->where('as_of', '2026-11-20')->update(['payload' => json_encode([
        'as_of' => '2026-11-20', 'slots' => 10, 'entries' => [], 'exits' => [], 'holdings' => [], 'watchlist' => [], 'rules' => [], 'caveats' => [],
    ])]);

    $this->actingAs(User::factory()->create())->getJson('/api/v1/alpha-portfolio?as_of=2026-11-20')
        ->assertOk()
        ->assertJsonPath('meta.as_of', '2026-11-20')
        ->assertJsonPath('data.record.reviews', 1)
        ->assertJsonPath('data.record.closed_trades', 0)
        ->assertJsonPath('data.record.open_positions', 1);
});
