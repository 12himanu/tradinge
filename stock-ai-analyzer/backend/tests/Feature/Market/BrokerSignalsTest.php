<?php

declare(strict_types=1);

use App\Application\Services\Terminal\BrokerSignals;
use App\Application\Services\Terminal\EvaluateAlerts;
use App\Domain\Identity\Models\User;
use App\Domain\Journal\Models\TradeJournalEntry;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\Stock;
use App\Domain\Terminal\Models\Watchlist;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;

/** @return list<string> the last `$n` weekdays up to 2026-11-27, oldest first */
function p9Days(int $n): array
{
    $days = [];
    $d = CarbonImmutable::parse('2026-11-27');
    while (count($days) < $n) {
        if (! $d->isWeekend()) {
            $days[] = $d->toDateString();
        }
        $d = $d->subDay();
    }

    return array_reverse($days);
}

/**
 * @param  list<string>  $days
 * @param  list<float>  $closes  one per day
 * @param  list<float>  $volumes  one per day
 */
function p9Bars(Stock $stock, array $days, array $closes, array $volumes): void
{
    $rows = [];
    foreach ($days as $i => $day) {
        $c = $closes[$i];
        $rows[] = [
            'stock_id' => $stock->id, 'timeframe' => '1D', 'bar_time' => "{$day} 00:00:00+00",
            'open' => $c, 'high' => $c, 'low' => $c, 'close' => $c, 'volume' => $volumes[$i], 'source' => 'csv',
        ];
    }
    DB::table('price_bars')->insert($rows);
}

beforeEach(function () {
    $this->user = User::factory()->create();
    Sanctum::actingAs($this->user);
    $this->watcher = User::factory()->create();
    $nepse = Exchange::factory()->create(['code' => 'NEPSE']);
    $this->exchange = $nepse;
    $this->days = p9Days(90);

    // PUMPY: 80 quiet sessions, then +3% a day for ten on 5x volume: a markup on 2026-11-27.
    $this->pumpy = Stock::factory()->for($nepse)->create(['symbol' => 'PUMPY', 'name' => 'Pumpy Hydro', 'sector' => 'Hydro Power']);
    $closes = [...array_fill(0, 80, 100.0), ...array_map(static fn (int $k): float => round(100 * 1.03 ** $k, 2), range(1, 10))];
    p9Bars($this->pumpy, $this->days, $closes, [...array_fill(0, 80, 1000.0), ...array_fill(0, 10, 5000.0)]);

    // CALM: the same history without the run.
    $this->calm = Stock::factory()->for($nepse)->create(['symbol' => 'CALM']);
    p9Bars($this->calm, $this->days, array_fill(0, 90, 200.0), array_fill(0, 90, 1000.0));

    DB::table('floorsheet_days')->insert(['session' => '2026-11-27', 'status' => 'complete', 'fetched_at' => now(), 'created_at' => now(), 'updated_at' => now()]);
});

it('writes a markup for a fast run on heavy volume and nothing for a calm share', function () {
    $result = app(BrokerSignals::class)->compute();

    expect($result)->toMatchArray(['session' => '2026-11-27', 'stages' => ['markup' => 1]]);
    $row = DB::table('broker_signals')->where('stock_id', $this->pumpy->id)->first();
    $details = json_decode((string) $row->details, true);
    expect($row->stage)->toBe('markup')
        ->and($details['markup_date'])->toBe('2026-11-27')
        ->and($details['evidence']['run_pct'])->toEqual(34.4)
        ->and($details['news_since_run'])->toBe(0)
        ->and(DB::table('broker_signals')->where('stock_id', $this->calm->id)->exists())->toBeFalse();

    // Idempotent: a second run replaces the session's rows.
    app(BrokerSignals::class)->compute();
    expect(DB::table('broker_signals')->count())->toBe(1);
});

it('flags a share whose volume is the same broker on both sides, against the market', function () {
    // 60 shares trade 20 times each between different brokers; CROSSY trades only with itself.
    $trades = [];
    $contract = 1;
    for ($k = 0; $k < 60; $k++) {
        $stock = $k === 0 ? Stock::factory()->for($this->exchange)->create(['symbol' => 'CROSSY']) : Stock::factory()->for($this->exchange)->create();
        DB::table('price_bars')->insert(['stock_id' => $stock->id, 'timeframe' => '1D', 'bar_time' => '2026-11-27 00:00:00+00',
            'open' => 50, 'high' => 50, 'low' => 50, 'close' => 50, 'volume' => 2000, 'source' => 'csv']);
        for ($t = 0; $t < 20; $t++) {
            $buyer = $k === 0 ? 44 : 1 + ($t % 7);
            $seller = $k === 0 ? 44 : 20 + ($t % 5);
            $trades[] = ['contract_no' => $contract++, 'session' => '2026-11-27', 'stock_id' => $stock->id, 'symbol' => $stock->symbol,
                'buyer' => $buyer, 'seller' => $seller, 'quantity' => 100, 'rate' => 50, 'amount' => 5000];
        }
        if ($k === 0) {
            $this->crossy = $stock;
        }
    }
    DB::table('floorsheet_trades')->insert($trades);

    app(BrokerSignals::class)->compute();
    $details = json_decode((string) DB::table('broker_signals')->where('stock_id', $this->crossy->id)->value('details'), true);

    expect($details['flags']['crossing']['value_pct'])->toEqual(100)
        ->and($details['flags'])->toHaveKey('hhi')
        ->and(DB::table('broker_signals')->whereNotIn('stock_id', [$this->crossy->id, $this->pumpy->id])->count())->toBe(0);
});

it('serves the pump watch for the market and for one share', function () {
    $this->getJson('/api/v1/terminal/pump')->assertNotFound()->assertJsonPath('error.code', 'INSUFFICIENT_DATA');
    app(BrokerSignals::class)->compute();

    $market = $this->getJson('/api/v1/terminal/pump')->assertOk()->json('data');
    expect($market['session'])->toBe('2026-11-27')
        ->and($market['rows'][0])->toMatchArray(['symbol' => 'PUMPY', 'stage' => 'markup', 'name' => 'Pumpy Hydro'])
        ->and($market['research']['collapse_after_markup_pct'])->toBe(25);

    $one = $this->getJson('/api/v1/terminal/pump?symbol=pumpy')->assertOk()->json('data');
    expect($one['current']['stage'])->toBe('markup')
        ->and($one['history'][0])->toBe(['session' => '2026-11-27', 'stage' => 'markup']);
    expect($this->getJson('/api/v1/terminal/pump?symbol=CALM')->assertOk()->json('data.current'))->toBeNull();
    $this->getJson('/api/v1/terminal/pump?symbol=NOPE')->assertNotFound();
});

it('warns holders and watchers once per stage of a pump episode', function () {
    app(BrokerSignals::class)->compute();
    TradeJournalEntry::factory()->for($this->user)->create([
        'stock_id' => $this->pumpy->id, 'side' => 'long', 'status' => 'open', 'entry_date' => '2026-11-02',
        'entry_price' => 100, 'quantity' => 10, 'stop_loss' => 95, 'target_price' => null,
    ]);
    $list = Watchlist::query()->create(['user_id' => $this->watcher->id, 'name' => 'Hydro']);
    DB::table('watchlist_items')->insert(['watchlist_id' => $list->id, 'stock_id' => $this->pumpy->id]);

    app(EvaluateAlerts::class)();
    $mine = DB::table('alert_notifications')->where('user_id', $this->user->id)->where('kind', 'pump_markup')->first();
    $theirs = DB::table('alert_notifications')->where('user_id', $this->watcher->id)->where('kind', 'pump_markup')->first();
    expect($mine->message)->toContain('PUMPY ran +34%')->toContain('You hold it')
        ->and($theirs->message)->not->toContain('You hold it');

    app(EvaluateAlerts::class)();
    expect(DB::table('alert_notifications')->where('kind', 'pump_markup')->count())->toBe(2);
});

it('measures price, volume and buyers before a linked headline', function () {
    // NEPSE flat; HOTTIP quiet, then +1% a day for the 10 sessions before news on 2x volume.
    $index = Stock::factory()->for($this->exchange)->create(['symbol' => 'NEPSE', 'instrument_type' => 'index']);
    p9Bars($index, $this->days, array_fill(0, 90, 2500.0), array_fill(0, 90, 0.0));
    $hot = Stock::factory()->for($this->exchange)->create(['symbol' => 'HOTTIP']);
    $closes = array_fill(0, 90, 100.0);
    $volumes = array_fill(0, 90, 1000.0);
    // Day 0 is index 85 (news before the close that day); sessions 75..84 rise.
    for ($i = 75; $i <= 89; $i++) {
        $closes[$i] = round(100 * 1.01 ** min($i - 74, 10), 4);
        $volumes[$i] = $i <= 84 ? 2000.0 : 1000.0;
    }
    p9Bars($hot, $this->days, $closes, $volumes);
    DB::table('broker_flows')->insert(['stock_id' => $hot->id, 'session' => $this->days[80], 'broker_no' => 58, 'buy_quantity' => 900,
        'sell_quantity' => 0, 'buy_amount' => 90000, 'sell_amount' => 0, 'buy_trades' => 3, 'sell_trades' => 0]);
    $newsId = DB::table('news_items')->insertGetId([
        'source' => 'merolagani', 'source_id' => 1, 'title' => 'HOTTIP declares 20% bonus', 'url' => 'https://example.test/1',
        // 11:00 Nepal time is 05:15 UTC: before the close, so day 0 is that session.
        'published_at' => $this->days[85].' 05:15:00+00', 'tags' => json_encode(['dividend']), 'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('news_item_stock')->insert(['news_item_id' => $newsId, 'stock_id' => $hot->id]);
    $this->travelTo(CarbonImmutable::parse('2026-11-28 12:00:00'));

    $event = $this->getJson('/api/v1/terminal/pre-news?symbol=HOTTIP')->assertOk()->json('data.events.0');

    expect($event['day0'])->toBe($this->days[85])
        ->and($event['pre_abnormal_pct'])->toEqual(10.46)
        ->and($event['volume_ratio'])->toEqual(2)
        ->and($event['worth_a_look'])->toBeTrue()
        ->and($event['top_buyers'][0])->toMatchArray(['broker_no' => 58, 'net_quantity' => 900])
        ->and($this->getJson('/api/v1/terminal/pre-news')->assertOk()->json('data.research.events'))->toBe(125);
});
