<?php

declare(strict_types=1);

use App\Application\Services\Terminal\ImportNews;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\Stock;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;
use Laravel\Sanctum\Sanctum;

/** A company link exactly as merolagani writes it in a teaser (its popover holds `>` too). */
const NEWS_LINK = "<a href='javascript:void(0);' target='_blank' tab-index='0' title='Company Detail' data-toggle='popover' data-content='Loading ... <button class=&quot;btn&quot; type=&quot;button&quot;>Close</button>' data-html='true' data-type='company' data-symbol='%s' data-href='/CompanyDetail.aspx?symbol=%s'>%s</a>";

function newsItem(int $id, string $title, string $overview = '', string $at = '2026-11-30T10:57:43.64'): array
{
    return ['newsID' => $id, 'newsTitle' => $title, 'newsOverview' => $overview, 'newsDateAD' => $at, 'imagePath' => '', 'viewCount' => 1, 'featured' => false];
}

beforeEach(function () {
    Sleep::fake();
    Sanctum::actingAs(User::factory()->create());
    $nepse = Exchange::factory()->create(['code' => 'NEPSE']);
    $this->nabil = Stock::factory()->for($nepse)->create(['symbol' => 'NABIL']);
    $this->nric = Stock::factory()->for($nepse)->create(['symbol' => 'NRIC']);
});

it('tags headlines by keyword and finds the shares merolagani links', function () {
    expect(ImportNews::tags('Nabil Bank Calls Out AGM to Approve 10% Cash Dividend'))->toBe(['dividend', 'agm'])
        ->and(ImportNews::tags('NRB issues new directive on margin lending'))->toBe(['regulator'])
        ->and(ImportNews::tags('Cabinet meeting today'))->toBe([])
        ->and(ImportNews::linkedSymbols('<p>Nepal Reinsurance ('.sprintf(NEWS_LINK, 'NRIC', 'NRIC', 'NRIC').') and ('.sprintf(NEWS_LINK, 'nabil', 'NABIL', 'NABIL').')</p>'))->toBe(['NRIC', 'NABIL'])
        ->and(ImportNews::teaser('<p style="x">Nepal&nbsp;Reinsurance   is set to <b>issue</b></p>'))->toBe('Nepal Reinsurance is set to issue')
        ->and(mb_strlen((string) ImportNews::teaser(str_repeat('word ', 200))))->toBeLessThanOrEqual(ImportNews::TEASER + 1);
});

it('imports the market feed until a page brings nothing new, in Nepal time', function () {
    $page1 = [newsItem(3, 'NRIC to issue right shares', 'Nepal Reinsurance ('.sprintf(NEWS_LINK, 'NRIC', 'NRIC', 'NRIC').')'), newsItem(2, 'Cabinet meeting today')];
    Http::fake([
        '*get_news*page=1*' => Http::response($page1),
        '*get_news*page=2*' => Http::response([newsItem(1, 'Older news', '', '2026-11-29T09:00:00')]),
        '*get_news*page=3*' => Http::response([newsItem(1, 'Older news', '', '2026-11-29T09:00:00')]),
    ]);

    $this->artisan('market:news --pages=5')->expectsOutputToContain('3 new')->assertSuccessful();
    // Page 3 repeated what page 2 brought, so the import stopped there.
    Http::assertSentCount(3);

    $item = DB::table('news_items')->where('source_id', 3)->first();
    expect($item->url)->toBe('https://eng.merolagani.com/NewsDetail.aspx?newsID=3')
        ->and(json_decode($item->tags, true))->toBe(['issue'])
        // 10:57 in Kathmandu (UTC+5:45) is 05:12 UTC.
        ->and(substr((string) $item->published_at, 0, 16))->toBe('2026-11-30 05:12')
        ->and(DB::table('news_item_stock')->where('news_item_id', $item->id)->value('stock_id'))->toBe($this->nric->id);

    // The next run reads one page and stops.
    $this->artisan('market:news')->expectsOutputToContain('0 new')->assertSuccessful();
});

it('serves a company\'s news, refreshing its own feed at most every six hours', function () {
    Http::fake(['*get_news*symbol=NABIL*' => Http::response([newsItem(10, 'Nabil Bank Announces Dividend')]), '*' => Http::response([])]);

    $this->getJson('/api/v1/terminal/news?symbol=nabil')->assertOk()
        ->assertJsonPath('data.0.title', 'Nabil Bank Announces Dividend')
        ->assertJsonPath('data.0.symbols', ['NABIL'])
        ->assertJsonPath('data.0.tags', ['dividend'])
        ->assertJsonPath('meta.stale', false);
    $this->getJson('/api/v1/terminal/news?symbol=NABIL')->assertOk();
    Http::assertSentCount(1);

    $this->getJson('/api/v1/terminal/news?tag=dividend')->assertOk()->assertJsonCount(1, 'data');
    $this->getJson('/api/v1/terminal/news?tag=agm')->assertOk()->assertJsonCount(0, 'data');
    $this->getJson('/api/v1/terminal/news?tag=gossip')->assertUnprocessable();
});

it('still shows stored headlines, flagged stale, when merolagani is down', function () {
    DB::table('news_items')->insert(['source' => 'merolagani', 'source_id' => 5, 'title' => 'Stored', 'url' => 'u', 'published_at' => now(), 'tags' => '[]', 'created_at' => now(), 'updated_at' => now()]);
    DB::table('news_item_stock')->insert(['news_item_id' => DB::table('news_items')->value('id'), 'stock_id' => $this->nabil->id]);
    Http::fake(['*' => Http::response('down', 503)]);

    $this->getJson('/api/v1/terminal/news?symbol=NABIL')->assertOk()
        ->assertJsonPath('data.0.title', 'Stored')
        ->assertJsonPath('meta.stale', true);
    $this->postJson('/api/v1/terminal/news/refresh')->assertStatus(503);
    $this->getJson('/api/v1/terminal/news?symbol=NOPE')->assertNotFound();
});

it('refreshes the newest headlines on demand', function () {
    Http::fake(['*' => Http::response([newsItem(7, 'Fresh headline')])]);

    $this->postJson('/api/v1/terminal/news/refresh')->assertOk()->assertJsonPath('data.new', 1);
    Http::assertSent(fn (Request $r) => str_contains($r->url(), 'type=get_news') && str_contains($r->url(), 'languageType=EN'));
});
