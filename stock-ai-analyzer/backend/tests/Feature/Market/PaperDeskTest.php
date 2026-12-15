<?php

declare(strict_types=1);

use App\Application\Services\Paper\PaperAnalytics;
use App\Application\Services\Paper\QuantSource;
use App\Application\Services\Paper\StrategySnapshots;
use App\Application\Services\Paper\StyleSource;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Models\AlphaPosition;
use App\Domain\Market\Models\AlphaReview;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\FeeSchedule;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use App\Domain\Market\Models\StrategyReport;

/**
 * A share with one daily bar per given date: [open, close].
 *
 * @param  array<string, array{0: float, 1: float}>  $bars
 */
function paperStock(string $symbol, array $bars): Stock
{
    $stock = Stock::factory()->create(['symbol' => $symbol, 'sector' => 'Hydro Power']);
    foreach ($bars as $date => [$open, $close]) {
        PriceBar::factory()->create([
            'stock_id' => $stock->id, 'timeframe' => '1D', 'bar_time' => "{$date} 00:00:00+00",
            'open' => $open, 'high' => max($open, $close), 'low' => min($open, $close), 'close' => $close, 'source' => 'csv',
        ]);
    }

    return $stock;
}

/**
 * @param  array<string, list<array<string, mixed>>>  $fits  style key => fits
 * @param  list<array<string, mixed>>  $picks
 */
function paperSnapshot(string $date, array $fits = [], array $picks = []): void
{
    StrategyReport::query()->forceCreate([
        'as_of' => $date,
        'stock_count' => 3,
        'payload' => [
            'quant' => ['as_of' => $date, 'picks' => $picks, 'backtest' => ['start' => '2017-01-01', 'top_n' => 20]],
            'styles' => ['styles' => array_map(fn (string $key, array $list): array => ['key' => $key, 'fits' => $list], array_keys($fits), array_values($fits))],
        ],
    ]);
}

function paperFit(string $symbol, float $score): array
{
    return ['symbol' => $symbol, 'name' => $symbol, 'sector' => 'Hydro Power', 'close' => 100, 'score_pct' => $score, 'level' => 'strong',
        'checks' => [['key' => 'roe', 'label' => 'ROE above 15%', 'passed' => true, 'value' => '18%']]];
}

const PAPER_DAYS = ['2026-11-20', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-30'];

it('fills the alpha portfolio at the next session\'s open', function () {
    $alfa = paperStock('ALFA', ['2026-11-20' => [100, 100], '2026-11-23' => [101, 108], '2026-11-24' => [110, 112]]);
    paperStock('BETA', ['2026-11-20' => [100, 100], '2026-11-23' => [100, 98], '2026-11-24' => [98, 99]]);
    $first = AlphaReview::query()->forceCreate(['as_of' => '2026-11-20', 'nav' => 100, 'benchmark_nav' => 100, 'entries' => 1, 'exits' => 0, 'stock_count' => 2, 'payload' => ['slots' => 10]]);
    $second = AlphaReview::query()->forceCreate(['as_of' => '2026-11-23', 'nav' => 100, 'benchmark_nav' => 100, 'entries' => 0, 'exits' => 1, 'stock_count' => 2, 'payload' => ['slots' => 10]]);
    AlphaPosition::query()->forceCreate([
        'stock_id' => $alfa->id, 'symbol' => 'ALFA', 'opened_review_id' => $first->id, 'opened_on' => '2026-11-20', 'entry_price' => 100,
        'closed_review_id' => $second->id, 'closed_on' => '2026-11-23', 'exit_price' => 108, 'exit_code' => 'decay',
    ]);

    // Flat 0.4% a side: a 100,000 slot buys floor(100000 / (101 × 1.004)) = 986 shares at Monday's open.
    $this->actingAs(User::factory()->create())->getJson('/api/v1/paper/accounts/alpha?capital=1000000')
        ->assertOk()
        ->assertJsonPath('data.fill', 'next_open')
        ->assertJsonPath('data.ledger.0.side', 'sell')
        ->assertJsonPath('data.ledger.0.date', '2026-11-24')
        ->assertJsonPath('data.ledger.0.price', 110)
        ->assertJsonPath('data.ledger.1.side', 'buy')
        ->assertJsonPath('data.ledger.1.date', '2026-11-23')
        ->assertJsonPath('data.ledger.1.signal_date', '2026-11-20')
        ->assertJsonPath('data.ledger.1.qty', 986)
        ->assertJsonPath('data.ledger.1.price', 101)
        ->assertJsonPath('data.closed.0.days_held', 1)
        ->assertJsonPath('data.analytics.trades.closed', 1)
        ->assertJsonPath('data.analytics.readiness.level', 'too_early');
});

it('runs a style account weekly: buys at 80, holds at 75, sells below 70', function () {
    $bars = array_fill_keys(PAPER_DAYS, [100.0, 100.0]);
    foreach (['AAA', 'BBB', 'CCC', 'DDD'] as $symbol) {
        paperStock($symbol, $bars);
    }
    paperSnapshot('2026-11-23', ['buffett' => [paperFit('AAA', 85), paperFit('BBB', 75), paperFit('CCC', 82)]]);
    // Mid-week: AAA's score dips, but the account only acts on the week's last report.
    paperSnapshot('2026-11-25', ['buffett' => [paperFit('AAA', 50), paperFit('CCC', 82)]]);
    paperSnapshot('2026-11-27', ['buffett' => [paperFit('AAA', 65), paperFit('CCC', 75), paperFit('DDD', 90)]]);

    $data = $this->actingAs(User::factory()->create())->getJson('/api/v1/paper/accounts/style-buffett')
        ->assertOk()
        ->json('data');

    $orders = collect($data['ledger'])->map(fn (array $l): string => "{$l['date']} {$l['side']} {$l['symbol']}")->all();
    expect($orders)->toBe([
        '2026-11-30 sell AAA',
        '2026-11-30 buy DDD',
        '2026-11-24 buy AAA',
        '2026-11-24 buy CCC',
    ])
        ->and(collect($data['holdings'])->pluck('symbol')->sort()->values()->all())->toBe(['CCC', 'DDD'])
        ->and($data['closed'][0]['reason'])->toBe('score_fell')
        ->and($data['meta']['href'])->toBe('/investors');
});

it('reports orders whose fill session has not come yet as pending', function () {
    paperStock('AAA', ['2026-11-26' => [100, 100], '2026-11-27' => [100, 100]]);
    paperStock('BBB', ['2026-11-26' => [100, 100], '2026-11-27' => [100, 100]]);
    paperSnapshot('2026-11-27', ['momentum' => [paperFit('AAA', 95)]]);

    $this->actingAs(User::factory()->create())->getJson('/api/v1/paper/accounts/style-momentum')
        ->assertOk()
        ->assertJsonPath('data.pending.0.side', 'buy')
        ->assertJsonPath('data.pending.0.symbol', 'AAA')
        ->assertJsonPath('data.ledger', []);
});

it('skips a buy when the share does not trade at the fill session', function () {
    paperStock('AAA', ['2026-11-23' => [100, 100], '2026-11-25' => [100, 100]]);
    paperStock('BBB', ['2026-11-23' => [100, 100], '2026-11-24' => [100, 100], '2026-11-25' => [100, 100]]);
    paperSnapshot('2026-11-23', ['graham' => [paperFit('AAA', 90)]]);

    $this->actingAs(User::factory()->create())->getJson('/api/v1/paper/accounts/style-graham')
        ->assertOk()
        ->assertJsonPath('data.ledger.0.side', 'skip')
        ->assertJsonPath('data.ledger.0.date', '2026-11-24');
});

it('caps a style account at fifteen holdings, best scores first', function () {
    $fits = [];
    for ($i = 1; $i <= 20; $i++) {
        $fits[] = paperFit(sprintf('S%02d', $i), 80 + $i / 2);
    }
    paperSnapshot('2026-11-23', ['simons' => $fits]);

    $decision = (new StyleSource(new StrategySnapshots, 'simons'))->decide('2026-11-23', []);

    expect($decision->buys)->toHaveCount(15)
        ->and($decision->buys[0]->symbol)->toBe('S20')
        ->and($decision->slots)->toBe(15);
});

it('rebalances the quant account every ten sessions and swaps names out of the top list', function () {
    $pick = fn (string $s, int $rank): array => ['rank' => $rank, 'symbol' => $s, 'close' => 100, 'percentile' => 99, 'reasons' => [['key' => 'mom', 'title' => 'Momentum']]];
    paperSnapshot('2026-11-02', [], [$pick('AAA', 1), $pick('BBB', 2)]);
    paperSnapshot('2026-11-06', [], [$pick('CCC', 1)]);
    paperSnapshot('2026-11-16', [], [$pick('AAA', 1), $pick('CCC', 2)]);
    $sessions = ['2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16'];

    $source = new QuantSource(new StrategySnapshots, $sessions, topN: 2);
    $decision = $source->decide('2026-11-16', ['AAA', 'BBB']);

    expect($source->dates())->toBe(['2026-11-02', '2026-11-16'])
        ->and(array_map(fn ($s) => $s->key, $decision->sells))->toBe(['BBB'])
        ->and(array_map(fn ($b) => $b->symbol, $decision->buys))->toBe(['CCC'])
        ->and($source->extras()['backtest']['top_n'])->toBe(20);
});

it('measures drawdown, correlation, beta and readiness', function () {
    $a = new PaperAnalytics;
    $dd = $a->drawdowns([100, 120, 90, 95], ['a', 'b', 'c', 'd']);

    expect($dd['max_pct'])->toBe(-25.0)
        ->and($dd['current_pct'])->toBe(-20.83)
        ->and($dd['longest'])->toBe(2)
        ->and($dd['series'][2])->toBe(['date' => 'c', 'drawdown_pct' => -25.0])
        ->and($a->correlation([1.0, 2.0, 3.0], [2.0, 4.0, 6.0]))->toEqualWithDelta(1.0, 1e-9)
        ->and($a->beta([0.02, -0.04, 0.06], [0.01, -0.02, 0.03]))->toEqualWithDelta(2.0, 1e-9)
        ->and($a->readiness(30, 40)['level'])->toBe('too_early')
        ->and($a->readiness(80, 5)['level'])->toBe('too_early')
        ->and($a->readiness(80, 25)['level'])->toBe('early')
        ->and($a->readiness(150, 25)['level'])->toBe('meaningful');
});

it('compares every account on the desk', function () {
    foreach (['AAA', 'BBB'] as $symbol) {
        paperStock($symbol, array_fill_keys(PAPER_DAYS, [100.0, 100.0]));
    }
    paperSnapshot('2026-11-23', ['buffett' => [paperFit('AAA', 90)], 'templeton' => [paperFit('AAA', 88)]], [['rank' => 1, 'symbol' => 'AAA', 'close' => 100]]);

    $data = $this->actingAs(User::factory()->create())->getJson('/api/v1/paper/accounts?capital=500000')
        ->assertOk()
        ->json('data');

    expect(array_column($data['accounts'], 'key'))->toBe(['quant', 'style-buffett', 'style-templeton'])
        ->and($data['capital'])->toEqual(500000)
        ->and($data['consensus'][0]['symbol'])->toBe('AAA')
        ->and($data['consensus'][0]['count'])->toBe(3)
        ->and($data['correlation']['keys'])->toHaveCount(3)
        ->and($data['comparison'][0])->toHaveKeys(['date', 'quant', 'market']);
});

it('guards the desk endpoints', function () {
    $this->getJson('/api/v1/paper/accounts')->assertUnauthorized();

    $user = User::factory()->create();
    $this->actingAs($user)->getJson('/api/v1/paper/accounts/style-nobody')->assertNotFound()
        ->assertJsonPath('error.code', 'PAPER_ACCOUNT_NOT_FOUND');
    $this->actingAs($user)->getJson('/api/v1/paper/accounts/alpha')->assertNotFound()
        ->assertJsonPath('error.code', 'PAPER_ACCOUNT_EMPTY');
    $this->actingAs($user)->getJson('/api/v1/paper/accounts?capital=5')->assertUnprocessable();
    $this->actingAs($user)->getJson('/api/v1/paper/accounts?fill=whenever')->assertUnprocessable();
});

it('reports one share through the paper desk: accounts, path, models, risk and prospects', function () {
    // 70 rising sessions before the strategies report, then the week of PAPER_DAYS.
    $bars = [];
    $day = new DateTimeImmutable('2026-08-10');
    for ($i = 0; count($bars) < 70; $i++) {
        $date = $day->modify("+{$i} days");
        if ((int) $date->format('N') <= 5 && $date->format('Y-m-d') < '2026-11-20') {
            $bars[$date->format('Y-m-d')] = [80.0 + count($bars) * 0.25, 80.25 + count($bars) * 0.25];
        }
    }
    foreach (PAPER_DAYS as $k => $date) {
        $bars[$date] = [100.0 + $k, 101.0 + $k];
    }
    paperStock('AAA', $bars);
    paperStock('BBB', array_fill_keys(PAPER_DAYS, [100.0, 100.0]));
    paperSnapshot('2026-11-23', ['buffett' => [paperFit('AAA', 90)], 'graham' => [paperFit('BBB', 95)]], [['rank' => 1, 'symbol' => 'AAA', 'close' => 101, 'reasons' => [['key' => 'mom', 'title' => 'Momentum']]]]);

    $data = $this->actingAs(User::factory()->create())->getJson('/api/v1/paper/stocks/aaa')
        ->assertOk()
        ->json('data');

    expect($data['symbol'])->toBe('AAA')
        ->and($data['paper']['holding_accounts'])->toBe(2)
        ->and($data['paper']['first_buy'])->toBe('2026-11-24')
        ->and(collect($data['paper']['accounts'])->firstWhere('key', 'style-graham')['status'])->toBe('never')
        ->and($data['trade_analytics'])->toHaveCount(2)
        ->and($data['trade_analytics'][0]['mfe_pct'])->toBeGreaterThanOrEqual($data['trade_analytics'][0]['move_pct'])
        ->and($data['relative'][0]['market'])->toEqual(100)
        ->and($data['models']['history'][0]['buffett'])->toEqual(90)
        ->and($data['models']['quant']['rank'])->toBe(1)
        ->and($data['technicals']['ema50'])->not->toBeNull()
        ->and($data['prospects']['horizons'][0]['enough'])->toBeTrue()
        ->and($data['prospects']['horizons'][0]['up_pct'])->toEqual(100)
        ->and(collect($data['working'])->pluck('source'))->toContain('Investor styles', 'Trend')
        ->and($data['bars'])->not->toBeEmpty();

    $this->actingAs(User::factory()->create())->getJson('/api/v1/paper/stocks/NOPE')
        ->assertNotFound()->assertJsonPath('error.code', 'STOCK_NOT_FOUND');
});

it('charges each sale the capital gains tax in force on its own date', function () {
    $nepse = Exchange::factory()->create(['code' => 'NEPSE', 'fee_schedule' => []]);
    $flat = ['broker_commission' => [['up_to' => null, 'rate_pct' => 0.4]], 'regulator_fee_pct' => 0, 'dp_charge_per_scrip' => 0];
    foreach (['1900-01-01' => [7.5, 5.0], '2026-11-24' => [5.0, 3.75]] as $from => [$short, $long]) {
        FeeSchedule::query()->create([
            'exchange_id' => $nepse->id, 'effective_from' => $from, 'source_note' => 'test',
            'schedule' => $flat + ['capital_gains_tax_pct' => ['short_term' => $short, 'long_term' => $long, 'long_term_after_days' => 365]],
        ]);
    }
    $alfa = paperStock('ALFA', ['2026-11-20' => [100, 100], '2026-11-23' => [101, 108], '2026-11-24' => [110, 112]]);
    $first = AlphaReview::query()->forceCreate(['as_of' => '2026-11-20', 'nav' => 100, 'benchmark_nav' => 100, 'entries' => 1, 'exits' => 0, 'stock_count' => 1, 'payload' => ['slots' => 10]]);
    $second = AlphaReview::query()->forceCreate(['as_of' => '2026-11-23', 'nav' => 100, 'benchmark_nav' => 100, 'entries' => 0, 'exits' => 1, 'stock_count' => 1, 'payload' => ['slots' => 10]]);
    AlphaPosition::query()->forceCreate([
        'stock_id' => $alfa->id, 'symbol' => 'ALFA', 'opened_review_id' => $first->id, 'opened_on' => '2026-11-20', 'entry_price' => 100,
        'closed_review_id' => $second->id, 'closed_on' => '2026-11-23', 'exit_price' => 108, 'exit_code' => 'decay',
    ]);

    // Bought 986 at 101 on 11-23 (cost 986 × 101 × 1.004 = 99,984.34); sold at 110 on 11-24:
    // 108,460 less 433.84 commission is a gain of 8,041.82, taxed at 5% (the row from 11-24) = 402.09.
    // Under the older 7.5% row it would have been 603.14.
    $this->actingAs(User::factory()->create())->getJson('/api/v1/paper/accounts/alpha?capital=1000000')
        ->assertOk()
        ->assertJsonPath('data.ledger.0.side', 'sell')
        ->assertJsonPath('data.ledger.0.date', '2026-11-24')
        ->assertJsonPath('data.ledger.0.tax', 402.09)
        ->assertJsonPath('data.gains_tax_pct', 5);
});
