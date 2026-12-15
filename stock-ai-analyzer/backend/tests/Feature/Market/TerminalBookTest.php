<?php

declare(strict_types=1);

use App\Application\Services\Terminal\EvaluateAlerts;
use App\Domain\Analysis\Contracts\AnalysisEngine;
use App\Domain\Identity\Models\User;
use App\Domain\Journal\Models\TradeJournalEntry;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\Stock;
use App\Domain\Terminal\Models\Alert;
use App\Domain\Terminal\Models\AlertNotification;
use App\Domain\Terminal\Models\Watchlist;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;

/** Two sessions per share: 2026-11-26 then 2026-11-27, with the given closes, highs and lows. */
function bookBars(Stock $stock, float $prev, float $close, ?float $high = null, ?float $low = null, float $volume = 100, float $lastVolume = 100): void
{
    $rows = [];
    // 20 quiet sessions first, so the volume median exists.
    for ($i = 0; $i < 20; $i++) {
        $rows[] = [
            'stock_id' => $stock->id, 'timeframe' => '1D', 'bar_time' => sprintf('2026-10-%02d 00:00:00+00', $i + 1),
            'open' => $prev, 'high' => $prev, 'low' => $prev, 'close' => $prev, 'volume' => $volume, 'source' => 'csv',
        ];
    }
    $rows[] = ['stock_id' => $stock->id, 'timeframe' => '1D', 'bar_time' => '2026-11-26 00:00:00+00',
        'open' => $prev, 'high' => $prev, 'low' => $prev, 'close' => $prev, 'volume' => $volume, 'source' => 'csv'];
    $rows[] = ['stock_id' => $stock->id, 'timeframe' => '1D', 'bar_time' => '2026-11-27 00:00:00+00',
        'open' => $close, 'high' => $high ?? $close, 'low' => $low ?? $close, 'close' => $close, 'volume' => $lastVolume, 'source' => 'csv'];
    DB::table('price_bars')->insert($rows);
}

beforeEach(function () {
    $this->user = User::factory()->create();
    Sanctum::actingAs($this->user);
    $this->other = User::factory()->create();

    $nepse = Exchange::factory()->create(['code' => 'NEPSE']);
    $make = fn (string $symbol, string $sector) => Stock::factory()->for($nepse)->create([
        'symbol' => $symbol, 'name' => "{$symbol} Ltd", 'sector' => $sector, 'instrument_type' => 'equity',
    ]);
    $this->nabil = $make('NABIL', 'Commercial Banks');
    $this->upper = $make('UPPER', 'Hydro Power');
    $this->nica = $make('NICA', 'Commercial Banks');

    bookBars($this->nabil, 495, 505, 510, 490);          // crosses up through 500
    bookBars($this->upper, 200, 190, 201, 185, 100, 500); // −5%, 5× volume
    bookBars($this->nica, 300, 300);
});

// ------------------------------------------------------------------------------------ watchlists

it('keeps watchlists per user, with shares added once each', function () {
    $id = $this->postJson('/api/v1/terminal/watchlists', ['name' => 'Banks'])->assertCreated()->json('data.id');
    $this->postJson('/api/v1/terminal/watchlists', ['name' => 'Banks'])->assertUnprocessable();

    $this->postJson("/api/v1/terminal/watchlists/{$id}/items", ['symbol' => 'nica'])->assertOk();
    $this->postJson("/api/v1/terminal/watchlists/{$id}/items", ['symbol' => 'NABIL'])->assertOk();
    $this->postJson("/api/v1/terminal/watchlists/{$id}/items", ['symbol' => 'NABIL'])->assertOk()
        ->assertJsonPath('data.symbols', ['NABIL', 'NICA']);
    $this->postJson("/api/v1/terminal/watchlists/{$id}/items", ['symbol' => 'NOPE'])->assertUnprocessable();
    $this->deleteJson("/api/v1/terminal/watchlists/{$id}/items/NICA")->assertOk()->assertJsonPath('data.symbols', ['NABIL']);

    $theirs = Watchlist::query()->create(['user_id' => $this->other->id, 'name' => 'Theirs']);
    $this->postJson("/api/v1/terminal/watchlists/{$theirs->id}/items", ['symbol' => 'NABIL'])->assertNotFound();
    $this->deleteJson("/api/v1/terminal/watchlists/{$theirs->id}")->assertNotFound();

    expect($this->getJson('/api/v1/terminal/watchlists')->assertOk()->json('data.*.name'))->toBe(['Banks']);
    $this->deleteJson("/api/v1/terminal/watchlists/{$id}")->assertNoContent();
});

// ---------------------------------------------------------------------------------------- alerts

it('validates alerts', function () {
    $this->postJson('/api/v1/terminal/alerts', ['symbol' => 'NABIL', 'kind' => 'price_above'])
        ->assertUnprocessable()->assertJsonPath('error.details.threshold.0', 'This alert needs a number.');
    $this->postJson('/api/v1/terminal/alerts', ['symbol' => 'NOPE', 'kind' => 'scanner_buy'])->assertUnprocessable();
    $this->postJson('/api/v1/terminal/alerts', ['symbol' => 'NABIL', 'kind' => 'sometimes'])->assertUnprocessable();
    $this->postJson('/api/v1/terminal/alerts', ['symbol' => 'NABIL', 'kind' => 'scanner_buy', 'threshold' => 5])
        ->assertCreated()->assertJsonPath('data.threshold', null);
});

it('fires each kind of alert once per session, and price crosses only once', function () {
    $alert = fn (string $symbol, string $kind, ?float $t) => $this->postJson('/api/v1/terminal/alerts', [
        'symbol' => $symbol, 'kind' => $kind, 'threshold' => $t,
    ])->assertCreated()->json('data.id');

    $cross = $alert('NABIL', 'price_above', 500);
    $missed = $alert('NABIL', 'price_above', 520);       // close 505 is not through 520
    $below = $alert('UPPER', 'price_below', 195);
    $move = $alert('UPPER', 'move_pct', 4);
    $volume = $alert('UPPER', 'volume_surge', 3);
    $buy = $alert('NICA', 'scanner_buy', null);
    DB::table('market_scans')->insert([
        'stock_id' => $this->nica->id, 'scanned_on' => '2026-11-27', 'timeframe' => '1D', 'trading_style' => 'swing',
        'decision' => 'buy', 'created_at' => now(), 'updated_at' => now(),
    ]);

    $first = app(EvaluateAlerts::class)();
    expect($first['session'])->toBe('2026-11-27')
        ->and($first['created'])->toBe(5);

    $fired = AlertNotification::query()->pluck('alert_id')->all();
    expect($fired)->toContain($cross, $below, $move, $volume, $buy)->not->toContain($missed)
        ->and(Alert::query()->find($cross)->active)->toBeFalse()   // one-shot
        ->and(Alert::query()->find($move)->active)->toBeTrue()     // repeats
        ->and(AlertNotification::query()->where('alert_id', $move)->value('message'))->toBe('UPPER moved -5.00% on the session, beyond your 4% alert.');

    // The safety-net run on the same session adds nothing.
    expect(app(EvaluateAlerts::class)()['created'])->toBe(0);
});

it('checks open journal trades against their stop and target', function () {
    TradeJournalEntry::factory()->for($this->user)->create([
        'stock_id' => $this->upper->id, 'side' => 'long', 'status' => 'open', 'entry_date' => '2026-11-20',
        'entry_price' => 210, 'quantity' => 10, 'stop_loss' => 188, 'target_price' => 240,
    ]);
    TradeJournalEntry::factory()->for($this->user)->create([
        'stock_id' => $this->nabil->id, 'side' => 'long', 'status' => 'open', 'entry_date' => '2026-11-20',
        'entry_price' => 480, 'quantity' => 10, 'stop_loss' => 450, 'target_price' => 508,
    ]);
    // Entered on the session itself: that day's low (185) is below its stop, but does not count.
    TradeJournalEntry::factory()->for($this->user)->create([
        'stock_id' => $this->upper->id, 'side' => 'long', 'status' => 'open', 'entry_date' => '2026-11-27',
        'entry_price' => 190, 'quantity' => 10, 'stop_loss' => 186, 'target_price' => null,
    ]);

    expect(app(EvaluateAlerts::class)()['created'])->toBe(2);
    expect(AlertNotification::query()->orderBy('kind')->pluck('message')->all())->toBe([
        'UPPER touched your stop 188.00 (session low 185.00). Your plan says exit.',
        'NABIL reached your target 508.00 (session high 510.00). Take profit or trail the stop, as planned.',
    ]);
});

it('lists notifications with an unread count and marks them read', function () {
    AlertNotification::query()->create([
        'user_id' => $this->user->id, 'stock_id' => $this->nabil->id, 'kind' => 'move_pct',
        'session' => '2026-11-27', 'message' => 'Mine', 'dedupe_key' => 'x:1',
    ]);
    AlertNotification::query()->create([
        'user_id' => $this->other->id, 'kind' => 'move_pct', 'session' => '2026-11-27', 'message' => 'Theirs', 'dedupe_key' => 'x:1',
    ]);

    $this->getJson('/api/v1/terminal/alerts')->assertOk()
        ->assertJsonPath('data.unread', 1)
        ->assertJsonPath('data.notifications.0.message', 'Mine')
        ->assertJsonPath('data.notifications.0.symbol', 'NABIL')
        ->assertJsonCount(1, 'data.notifications');

    $this->postJson('/api/v1/terminal/alerts/read')->assertNoContent();
    $this->getJson('/api/v1/terminal/alerts')->assertJsonPath('data.unread', 0);
    expect(AlertNotification::query()->where('user_id', $this->other->id)->whereNull('read_at')->count())->toBe(1);
});

// ------------------------------------------------------------------------------------- portfolio

it('merges positions, prices them and asks the engine for the book\'s risk', function () {
    $requests = [];
    $this->mock(AnalysisEngine::class, function ($mock) use (&$requests) {
        $mock->shouldReceive('portfolioRisk')->andReturnUsing(function (array $request) use (&$requests) {
            $requests[] = $request;

            return ['var_95_pct' => 1.5];
        });
    });
    foreach ([[500, 10], [520, 10]] as [$price, $qty]) {
        TradeJournalEntry::factory()->for($this->user)->create([
            'stock_id' => $this->nabil->id, 'side' => 'long', 'status' => 'open', 'entry_date' => '2026-11-20',
            'entry_price' => $price, 'quantity' => $qty, 'stop_loss' => 480, 'target_price' => null,
        ]);
    }
    TradeJournalEntry::factory()->for($this->user)->create([
        'stock_id' => $this->upper->id, 'side' => 'long', 'status' => 'open', 'entry_date' => '2026-11-20',
        'entry_price' => 200, 'quantity' => 50, 'stop_loss' => null, 'target_price' => null,
    ]);
    TradeJournalEntry::factory()->for($this->other)->create([
        'stock_id' => $this->nica->id, 'side' => 'long', 'status' => 'open', 'entry_date' => '2026-11-20',
        'entry_price' => 300, 'quantity' => 5, 'stop_loss' => null, 'target_price' => null,
    ]);

    $data = $this->getJson('/api/v1/terminal/portfolio')->assertOk()->json('data');
    $positions = collect($data['positions'])->keyBy('symbol');

    expect($positions->keys()->all())->toBe(['NABIL', 'UPPER'])
        ->and($positions['NABIL'])->toMatchArray(['quantity' => 20, 'trades' => 2, 'average_entry' => 510, 'last_close' => 505, 'unrealised_pnl' => -100])
        ->and($positions['UPPER']['unrealised_pnl'])->toEqual(-500)
        ->and($data['totals']['market_value'])->toEqual(19600)
        ->and(collect($data['sectors'])->pluck('weight_pct', 'sector')->all())->toEqual(['Commercial Banks' => 51.5, 'Hydro Power' => 48.5])
        ->and($data['risk'])->toBe(['var_95_pct' => 1.5])
        ->and($data['heat']['incomplete'])->toBeTrue();

    expect(array_column(array_column($requests[0]['holdings'], 'series'), 'key'))->toBe(['NABIL', 'UPPER'])
        ->and($requests[0]['holdings'][0]['quantity'])->toEqual(20)
        ->and($requests[0]['benchmark'])->toBeNull();
});

it('answers an empty book without calling the engine', function () {
    $this->mock(AnalysisEngine::class, fn ($mock) => $mock->shouldNotReceive('portfolioRisk'));

    $this->getJson('/api/v1/terminal/portfolio')->assertOk()
        ->assertJsonPath('data.positions', [])
        ->assertJsonPath('data.risk', null);
});
