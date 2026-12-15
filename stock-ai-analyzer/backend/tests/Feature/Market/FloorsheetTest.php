<?php

declare(strict_types=1);

use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\Stock;
use App\Infrastructure\MarketData\Merolagani\FloorsheetPage;
use Carbon\CarbonInterval;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;

/**
 * A floorsheet page in merolagani's real markup (tests/Fixtures/floorsheet/page1.html, cut from a
 * live page), with the session, pager, totals and trade rows swapped in.
 *
 * @param  list<array{0: string, 1: string, 2: int, 3: int, 4: float, 5: float}>  $trades  contract, symbol, buyer, seller, qty, rate
 */
function floorsheetHtml(string $session, int $first, int $records, int $pages, float $totalQty, array $trades): string
{
    $html = (string) file_get_contents(base_path('tests/Fixtures/floorsheet/page1.html'));
    $html = preg_replace('#As of \d{4}/\d{2}/\d{2}#', 'As of '.str_replace('-', '/', $session), $html);
    $last = $first + count($trades) - 1;
    $html = preg_replace('#Showing [^<]*#', "Showing {$first} - {$last} of {$records} records. [Total pages: {$pages}]", $html);
    $html = preg_replace('#(totalQty">)[^<]*#', '${1}'.number_format($totalQty), $html);

    $rows = '';
    foreach ($trades as $i => [$contract, $symbol, $buyer, $seller, $qty, $rate]) {
        $rows .= sprintf(
            '<tr><td>%d</td><td>%s</td><td><a title="%s Ltd" href="#">%s</a></td><td><a title="Broker %d Securities" href="#">%d</a></td><td><a title="Broker %d Securities" href="#">%d</a></td><td>%s</td><td>%s</td><td>%s</td></tr>',
            $first + $i, $contract, $symbol, $symbol, $buyer, $buyer, $seller, $seller, number_format($qty), number_format($rate, 2), number_format($qty * $rate, 2),
        );
    }

    return (string) preg_replace('#(<table[^>]*>\s*<tr>.*?</tr>).*?</table>#s', '${1}'.$rows.'</table>', $html);
}

beforeEach(function () {
    Sleep::fake();
    $nepse = Exchange::factory()->create(['code' => 'NEPSE']);
    $this->nabil = Stock::factory()->for($nepse)->create(['symbol' => 'NABIL']);
    $this->upper = Stock::factory()->for($nepse)->create(['symbol' => 'UPPER']);
});

it('parses the real page: session, pager, totals, rows, broker names and form state', function () {
    $page = FloorsheetPage::parse((string) file_get_contents(base_path('tests/Fixtures/floorsheet/page1.html')));

    expect($page->session?->toDateString())->toBe('2026-11-27')
        ->and($page->records)->toBe(42821)
        ->and($page->pages)->toBe(86)
        ->and($page->currentPage())->toBe(1)
        ->and($page->totalQuantity)->toEqual(13198757.0)
        ->and($page->totalAmount)->toEqual(4824732213.82)
        ->and($page->rows)->toHaveCount(3)
        ->and($page->rows[0])->toBe([
            'contract_no' => '2026112705011273', 'symbol' => 'MANDU', 'buyer' => 34, 'seller' => 59,
            'quantity' => 10.0, 'rate' => 880.0, 'amount' => 8800.0,
        ])
        ->and($page->brokers[34])->toBe('Vision Securities Pvt. Ltd.')
        ->and($page->hidden)->toHaveKey('__VIEWSTATE');
});

it('imports every page of the latest session into raw trades and broker flows', function () {
    $page1 = floorsheetHtml('2026-11-27', 1, 5, 2, 185, [
        ['2026112701000001', 'NABIL', 58, 34, 50, 550],
        ['2026112701000002', 'NABIL', 58, 21, 30, 551],
        ['2026112701000003', 'UPPER', 21, 58, 40, 190],
    ]);
    $page2 = floorsheetHtml('2026-11-27', 501, 5, 2, 185, [
        ['2026112701000004', 'NABIL', 34, 58, 20, 549],
        ['2026112701000005', 'SBIBD86', 21, 34, 45, 1000], // a debenture: not in `stocks`
    ]);
    Http::fake(['*Floorsheet.aspx' => Http::sequence()->push($page1)->push($page2)]);

    $this->artisan('market:floorsheet --date=2026-11-27')->assertSuccessful();

    $day = DB::table('floorsheet_days')->first();
    expect($day->status)->toBe('complete')
        ->and((int) $day->imported)->toBe(5)
        ->and((float) $day->unmatched_quantity)->toEqual(45.0)
        ->and(DB::table('floorsheet_trades')->count())->toBe(5);

    $flow = fn (int $stock, int $broker) => DB::table('broker_flows')->where(['stock_id' => $stock, 'broker_no' => $broker])->first();
    expect((float) $flow($this->nabil->id, 58)->buy_quantity)->toEqual(80.0)
        ->and((float) $flow($this->nabil->id, 58)->sell_quantity)->toEqual(20.0)
        ->and((int) $flow($this->nabil->id, 58)->buy_trades)->toBe(2)
        ->and((float) $flow($this->nabil->id, 58)->buy_amount)->toEqual(50 * 550 + 30 * 551)
        ->and((float) $flow($this->upper->id, 21)->buy_quantity)->toEqual(40.0)
        ->and(DB::table('brokers')->where('broker_no', 58)->value('name'))->toBe('Broker 58 Securities');

    // The second request was the page-2 postback, carrying the page's form state.
    Http::assertSent(fn (Request $r) => $r->method() === 'POST'
        && ($r['ctl00$ContentPlaceHolder1$PagerControl1$hdnCurrentPage'] ?? null) === '2'
        && isset($r['__VIEWSTATE']));
    Sleep::assertSleptTimes(1);
});

/** NABIL's stored daily bar on 2026-11-27, the volume a complete floorsheet must add up to. */
function floorsheetBar(Stock $stock, float $volume): void
{
    DB::table('price_bars')->insert([
        'stock_id' => $stock->id, 'timeframe' => '1D', 'bar_time' => '2026-11-27 00:00:00+00',
        'open' => 550, 'high' => 551, 'low' => 549, 'close' => 550, 'volume' => $volume, 'source' => 'csv',
    ]);
}

it('marks a day partial when a share\'s flows miss its stored volume, and replaces it on a re-run', function () {
    floorsheetBar($this->nabil, 100);
    // The first fetch lost NABIL's third trade (20 shares): 80 of the bar's 100.
    $short = floorsheetHtml('2026-11-27', 1, 2, 1, 80, [['2026112701000001', 'NABIL', 58, 34, 50, 550], ['2026112701000002', 'NABIL', 58, 21, 30, 551]]);
    $good = floorsheetHtml('2026-11-27', 1, 3, 1, 100, [['2026112701000001', 'NABIL', 58, 34, 50, 550], ['2026112701000002', 'NABIL', 58, 21, 30, 551], ['2026112701000003', 'NABIL', 21, 58, 20, 550]]);
    Http::fake(['*Floorsheet.aspx' => Http::sequence()->push($short)->push($good)]);

    $this->artisan('market:floorsheet --date=2026-11-27')->assertSuccessful();
    $day = DB::table('floorsheet_days')->first();
    expect($day->status)->toBe('partial')
        ->and((int) $day->volume_checked)->toBe(1)
        ->and((int) $day->volume_mismatches)->toBe(1);

    $this->artisan('market:floorsheet --date=2026-11-27')->assertSuccessful();
    expect(DB::table('floorsheet_days')->value('status'))->toBe('complete')
        ->and(DB::table('broker_flows')->count())->toBe(3)
        ->and(DB::table('floorsheet_trades')->count())->toBe(3);
});

it('keeps a day complete when the missing trades are a block in an untracked debenture', function () {
    floorsheetBar($this->nabil, 80);
    // merolagani says 3 rows and 98,080 units; the debenture's 98,000-unit block never arrived.
    // A quantity test would call this partial; every tracked share still adds up.
    $page = floorsheetHtml('2026-11-27', 1, 2, 1, 98080, [['2026112701000001', 'NABIL', 58, 34, 50, 550], ['2026112701000002', 'NABIL', 58, 21, 30, 551]]);
    Http::fake(['*Floorsheet.aspx' => Http::response($page)]);

    $this->artisan('market:floorsheet --date=2026-11-27')->assertSuccessful();
    expect(DB::table('floorsheet_days')->value('status'))->toBe('complete');
});

it('checks ordinary shares only: a debenture missing from the pages does not make a day partial', function () {
    floorsheetBar($this->nabil, 80);
    $debenture = Stock::factory()->for(Exchange::query()->firstOrFail())->create(['symbol' => 'NIBD84', 'instrument_type' => 'debenture']);
    floorsheetBar($debenture, 96803);
    Http::fake(['*Floorsheet.aspx' => Http::response(floorsheetHtml('2026-11-27', 1, 2, 1, 80, [['2026112701000001', 'NABIL', 58, 34, 50, 550], ['2026112701000002', 'NABIL', 58, 21, 30, 551]]))]);

    $this->artisan('market:floorsheet --date=2026-11-27')->assertSuccessful();
    expect(DB::table('floorsheet_days')->first())->status->toBe('complete')->volume_checked->toBe(1);
});

it('re-judges stored days from the database alone', function () {
    $page = floorsheetHtml('2026-11-27', 1, 2, 1, 80, [['2026112701000001', 'NABIL', 58, 34, 50, 550], ['2026112701000002', 'NABIL', 58, 21, 30, 551]]);
    Http::fake(['*Floorsheet.aspx' => Http::response($page)]);
    // Imported before the evening's price sync: no bar to check against yet, so rows decide.
    $this->artisan('market:floorsheet --date=2026-11-27')->assertSuccessful();
    expect(DB::table('floorsheet_days')->value('status'))->toBe('complete');

    // The sync then stores a bar the flows do not add up to.
    floorsheetBar($this->nabil, 500);
    $this->artisan('market:floorsheet --verify')
        ->expectsOutputToContain('2026-11-27: partial (1 of 1 shares off their volume)')
        ->assertSuccessful();
    Http::assertSentCount(1);
});

it('asks for a past date by postback, and records a holiday as empty', function () {
    $latest = floorsheetHtml('2026-11-27', 1, 1, 1, 50, [['2026112701000001', 'NABIL', 58, 34, 50, 550]]);
    $past = floorsheetHtml('2026-11-20', 1, 1, 1, 10, [['2026112001000009', 'NABIL', 1, 2, 10, 540]]);
    $none = floorsheetHtml('2026-11-27', 0, 0, 0, 0, []);
    Http::fake(['*Floorsheet.aspx' => Http::sequence()->push($latest)->push($past)->push($latest)->push($none)]);

    $this->artisan('market:floorsheet --date=2026-11-20')->assertSuccessful();
    expect(DB::table('floorsheet_trades')->value('session'))->toStartWith('2026-11-20');
    Http::assertSent(fn (Request $r) => ($r['ctl00$ContentPlaceHolder1$txtFloorsheetDateFilter'] ?? null) === '11/20/2026'
        && $r['__EVENTTARGET'] === 'ctl00$ContentPlaceHolder1$lbtnSearchFloorsheet');

    $this->artisan('market:floorsheet --date=2026-11-22')->assertSuccessful();
    expect(DB::table('floorsheet_days')->where('session', '2026-11-22')->value('status'))->toBe('empty');
});

it('stops at the first failure instead of hammering the site', function () {
    Http::fake(['*Floorsheet.aspx' => Http::response('busy', 503)]);

    $this->artisan('market:floorsheet --date=2026-11-27')->assertFailed();
    expect(DB::table('floorsheet_days')->count())->toBe(0);
});

it('steps aside while another import holds the lock', function () {
    Http::fake();
    $lock = Cache::lock('market:floorsheet', 60);
    $lock->get();

    $this->artisan('market:floorsheet --date=2026-11-27')
        ->expectsOutputToContain('Another floorsheet import is running')
        ->assertSuccessful();
    Http::assertNothingSent();

    $lock->release();
});

/** True for a faked sleep of exactly `$ms` milliseconds. */
function sleptMs(int $ms): Closure
{
    return fn (CarbonInterval $d): bool => (int) $d->totalMilliseconds === $ms;
}

it('waits two minutes and tries once more when merolagani cannot be reached', function () {
    $page = floorsheetHtml('2026-11-27', 1, 1, 1, 50, [['2026112701000001', 'NABIL', 58, 34, 50, 550]]);
    // The HTTP client's own three quick tries all fail; the retry two minutes later works.
    Http::fake(['*Floorsheet.aspx' => Http::sequence()->pushFailedConnection()->pushFailedConnection()->pushFailedConnection()->push($page)]);

    $this->artisan('market:floorsheet --date=2026-11-27')->assertSuccessful();
    expect(DB::table('floorsheet_days')->value('status'))->toBe('complete');
    Sleep::assertSlept(sleptMs(120_000), 1);
});

it('gives up after the second failure', function () {
    // Down for good: every attempt fails, however many quick tries the HTTP client makes.
    Http::fake(['*Floorsheet.aspx' => fn () => throw new ConnectionException('down')]);
    $this->artisan('market:floorsheet --date=2026-11-27')->expectsOutputToContain('Stopping; re-run to resume')->assertFailed();
    Sleep::assertSlept(sleptMs(120_000), 1);
});

it('never retries a refusal', function () {
    Http::fake(['*Floorsheet.aspx' => Http::response('no', 403)]);
    $this->artisan('market:floorsheet --date=2026-11-27')->assertFailed();
    Sleep::assertSlept(sleptMs(120_000), 0);
});

it('waits while the evening price sync is using merolagani', function () {
    DB::table('job_batches')->insert([
        'id' => 'sync-1', 'name' => 'merolagani-sync', 'total_jobs' => 280, 'pending_jobs' => 40, 'failed_jobs' => 0,
        'failed_job_ids' => '[]', 'options' => '', 'created_at' => time(), 'cancelled_at' => null, 'finished_at' => null,
    ]);
    // The sync finishes during the first wait.
    Sleep::whenFakingSleep(function (): void {
        DB::table('job_batches')->update(['finished_at' => time()]);
    });
    Http::fake(['*Floorsheet.aspx' => Http::response(floorsheetHtml('2026-11-27', 1, 1, 1, 50, [['2026112701000001', 'NABIL', 58, 34, 50, 550]]))]);

    $this->artisan('market:floorsheet --date=2026-11-27')->assertSuccessful();
    Sleep::assertSlept(sleptMs(30_000), 1);
    Http::assertSentCount(1);
});
