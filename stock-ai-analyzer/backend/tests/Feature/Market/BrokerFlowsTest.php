<?php

declare(strict_types=1);

use App\Application\Services\Terminal\BrokerFlows;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\Stock;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;

beforeEach(function () {
    Sanctum::actingAs(User::factory()->create());
    $nepse = Exchange::factory()->create(['code' => 'NEPSE']);
    $this->nabil = Stock::factory()->for($nepse)->create(['symbol' => 'NABIL']);
    $this->upper = Stock::factory()->for($nepse)->create(['symbol' => 'UPPER']);

    DB::table('brokers')->insert([
        ['broker_no' => 58, 'name' => 'Naasa Securities', 'created_at' => now(), 'updated_at' => now()],
        ['broker_no' => 34, 'name' => 'Vision Securities', 'created_at' => now(), 'updated_at' => now()],
    ]);
    $flow = fn (Stock $s, string $session, int $broker, float $buy, float $sell, float $price = 100) => [
        'stock_id' => $s->id, 'session' => $session, 'broker_no' => $broker, 'buy_quantity' => $buy, 'sell_quantity' => $sell,
        'buy_amount' => $buy * $price, 'sell_amount' => $sell * $price, 'buy_trades' => 1, 'sell_trades' => 1,
    ];
    foreach (['2026-11-25', '2026-11-26', '2026-11-27'] as $day) {
        DB::table('floorsheet_days')->insert(['session' => $day, 'status' => 'complete', 'fetched_at' => now(), 'created_at' => now(), 'updated_at' => now()]);
    }
    DB::table('broker_flows')->insert([
        // 58 accumulates NABIL every day; 34 sells to it; 21 trades both ways.
        $flow($this->nabil, '2026-11-25', 58, 100, 0), $flow($this->nabil, '2026-11-25', 34, 0, 100),
        $flow($this->nabil, '2026-11-26', 58, 200, 0, 110), $flow($this->nabil, '2026-11-26', 34, 0, 150, 110), $flow($this->nabil, '2026-11-26', 21, 50, 100, 110),
        $flow($this->nabil, '2026-11-27', 58, 50, 0, 120), $flow($this->nabil, '2026-11-27', 21, 0, 50, 120),
        $flow($this->upper, '2026-11-27', 34, 1000, 0, 200), $flow($this->upper, '2026-11-27', 58, 0, 1000, 200),
    ]);
});

it('ranks a share\'s net buyers and sellers over the window', function () {
    $data = $this->getJson('/api/v1/terminal/brokers?symbol=nabil&window=5')->assertOk()->json('data');

    expect($data['session_count'])->toBe(3)
        ->and($data['volume'])->toEqual(400)
        ->and($data['top_buyers'][0])->toMatchArray(['broker_no' => 58, 'name' => 'Naasa Securities', 'net_quantity' => 350, 'average_buy' => 108.57])
        ->and($data['top_sellers'][0])->toMatchArray(['broker_no' => 34, 'net_quantity' => -250])
        ->and($data['top_sellers'][1])->toMatchArray(['broker_no' => 21, 'net_quantity' => -100])
        // Three brokers bought; the top five of them bought everything.
        ->and($data['buy_concentration_pct'])->toEqual(100)
        ->and($data['leaders'])->toBe([58])
        ->and(array_column($data['series'], 'leaders_cumulative'))->toEqual([100, 300, 350]);
});

it('narrows to the latest session with window 1', function () {
    $data = $this->getJson('/api/v1/terminal/brokers?symbol=NABIL&window=1')->assertOk()->json('data');

    expect($data['sessions'])->toBe(['2026-11-27', '2026-11-27'])
        ->and($data['volume'])->toEqual(50)
        ->and($data['top_buyers'][0]['broker_no'])->toBe(58);
});

it('ranks brokers across the market by turnover', function () {
    $data = $this->getJson('/api/v1/terminal/brokers?window=1')->assertOk()->json('data');

    // 2026-11-27 turnover (buy side): NABIL 50×120 + UPPER 1000×200 = 206,000.
    expect($data['turnover'])->toEqual(206000)
        ->and($data['brokers'][0])->toMatchArray(['broker_no' => 58, 'buy_amount' => 6000, 'sell_amount' => 200000])
        ->and(collect($data['brokers'])->firstWhere('broker_no', 34)['net_amount'])->toEqual(200000);
});

it('answers 404 for an unknown share and before any floorsheet exists', function () {
    $this->getJson('/api/v1/terminal/brokers?symbol=NOPE')->assertNotFound();
    $this->getJson('/api/v1/terminal/brokers?window=7')->assertUnprocessable();

    DB::table('floorsheet_days')->delete();
    $this->getJson('/api/v1/terminal/brokers?symbol=NABIL')->assertNotFound()->assertJsonPath('error.code', 'INSUFFICIENT_DATA');
});

/**
 * 60 shares over 5 sessions: each day broker 10 buys `10 × k` of share k from broker 20 and broker
 * 30 trades 50 both ways, so acc5 = 10k / (10k + 50), rising with k.
 *
 * @return list<Stock>
 */
function accumulationMarket(bool $withBars): array
{
    DB::table('broker_flows')->delete();
    DB::table('floorsheet_days')->delete();
    $days = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'];
    foreach ($days as $day) {
        DB::table('floorsheet_days')->insert(['session' => $day, 'status' => 'complete', 'fetched_at' => now(), 'created_at' => now(), 'updated_at' => now()]);
    }
    $nepse = Exchange::query()->where('code', 'NEPSE')->firstOrFail();
    $stocks = [];
    $flows = [];
    $bars = [];
    for ($k = 1; $k <= 60; $k++) {
        $stock = Stock::factory()->for($nepse)->create(['symbol' => "ACC{$k}"]);
        $stocks[] = $stock;
        foreach ($days as $day) {
            foreach ([[10, 10 * $k, 0], [20, 0, 10 * $k], [30, 50, 50]] as [$broker, $buy, $sell]) {
                $flows[] = [
                    'stock_id' => $stock->id, 'session' => $day, 'broker_no' => $broker, 'buy_quantity' => $buy, 'sell_quantity' => $sell,
                    'buy_amount' => $buy * 100, 'sell_amount' => $sell * 100, 'buy_trades' => 1, 'sell_trades' => 1,
                ];
            }
            if ($withBars) {
                // Turnover rises with k, so shares 31..60 form the liquid half.
                $bars[] = [
                    'stock_id' => $stock->id, 'timeframe' => '1D', 'bar_time' => "{$day} 00:00:00+00",
                    'open' => 100, 'high' => 100, 'low' => 100, 'close' => 100, 'volume' => 1000 * $k, 'source' => 'csv',
                ];
            }
        }
    }
    DB::table('broker_flows')->insert($flows);
    if ($bars !== []) {
        DB::table('price_bars')->insert($bars);
    }

    return $stocks;
}

it('ranks a share\'s 5-session top-buyer accumulation against the market', function () {
    $stocks = accumulationMarket(withBars: false);

    $top = $this->getJson("/api/v1/terminal/brokers?symbol={$stocks[59]->symbol}&window=5")->assertOk()->json('data.accumulation');
    expect($top)->toMatchArray(['acc5_pct' => 92.3, 'group' => 'all', 'rank' => 1, 'of' => 60, 'quintile' => 5, 'sessions' => ['2026-11-23', '2026-11-27']])
        ->and($top['research']['quintiles_pct'])->toBe([-1.92, -1.44, -1.19, -1.24, -0.93]);

    $bottom = $this->getJson("/api/v1/terminal/brokers?symbol={$stocks[0]->symbol}&window=1")->assertOk()->json('data.accumulation');
    expect($bottom)->toMatchArray(['acc5_pct' => 16.7, 'rank' => 60, 'quintile' => 1]);
});

it('ranks a liquid share among the liquid half and gives no quintile under 50 peers', function () {
    $stocks = accumulationMarket(withBars: true);

    $liquid = $this->getJson("/api/v1/terminal/brokers?symbol={$stocks[59]->symbol}")->assertOk()->json('data.accumulation');
    expect($liquid)->toMatchArray(['group' => 'liquid', 'rank' => 1, 'of' => 30, 'quintile' => null])
        ->and($liquid['research']['t'])->toEqual(4.4);

    $thin = $this->getJson("/api/v1/terminal/brokers?symbol={$stocks[0]->symbol}")->assertOk()->json('data.accumulation');
    expect($thin)->toMatchArray(['group' => 'all', 'of' => 60, 'quintile' => 1]);
});

it('gives no accumulation reading with fewer than 5 sessions or no trade on the latest', function () {
    // The shared fixture holds 3 sessions.
    expect($this->getJson('/api/v1/terminal/brokers?symbol=NABIL')->assertOk()->json('data.accumulation'))->toBeNull();

    $stocks = accumulationMarket(withBars: false);
    DB::table('broker_flows')->where('stock_id', $stocks[5]->id)->where('session', '2026-11-27')->delete();
    expect($this->getJson("/api/v1/terminal/brokers?symbol={$stocks[5]->symbol}")->assertOk()->json('data.accumulation'))->toBeNull();
});

it('splits into quintiles the way numpy array_split does', function () {
    $values = [1 => 0.1, 2 => 0.2, 3 => 0.3, 4 => 0.4, 5 => 0.5, 6 => 0.6, 7 => 0.7];
    // 7 values → parts of 2, 2, 1, 1, 1.
    expect(array_map(fn (int $id): int => BrokerFlows::quintile($values, $id)[1], array_keys($values)))->toBe([1, 1, 2, 2, 3, 4, 5]);
});
