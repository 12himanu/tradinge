<?php

declare(strict_types=1);

namespace App\Application\Services\Terminal;

use App\Domain\Market\Models\Stock;
use App\Infrastructure\MarketData\Merolagani\MerolaganiClient;
use App\Infrastructure\MarketData\Merolagani\MerolaganiUnavailable;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Sleep;

/**
 * News headlines from merolagani's English feed (P8-23, P8-25).
 *
 * Two ways in:
 *  - `market()`: the whole feed, newest first, page by page until a page brings nothing new.
 *    Items are tagged with the shares merolagani links in its own teaser.
 *  - `forSymbol()`: one company's feed, which merolagani tags itself. The `CN` panel asks for it
 *    when opened, so a company's news is complete without polling ~280 feeds every evening.
 *
 * Only the headline, a short teaser and the link are kept; the article stays on merolagani.
 * Keyword tags (dividend, AGM, issue, results, regulator, merger) are plain rules on the headline.
 * They stand in for the planned local-LLM tag (P8-25), which was too slow and unreliable here.
 */
final readonly class ImportNews
{
    public const string SOURCE = 'merolagani';

    public const int TEASER = 240;

    private const string ARTICLE = 'https://eng.merolagani.com/NewsDetail.aspx?newsID=';

    /** Keyword tags, tested against the headline in this order. */
    public const array TAGS = [
        'dividend' => '/\bdividends?\b|\bbonus shares?\b|\bbook clos/i',
        'agm' => '/\bAGM\b|\bSGM\b|general meeting/i',
        'issue' => '/\bright (shares?|issue)\b|\bIPO\b|\bFPO\b|\bauction\b|\ballot/i',
        'results' => '/\bquarter|\bprofit|\bnet income|\bearnings|\bfinancial (result|statement)/i',
        'regulator' => '/\bNRB\b|Rastra Bank|\bSEBON?\b|Securities Board|\bdirective|monetary policy/i',
        'merger' => '/\bmerg(er|e|ing)\b|\bacquisition|\bacquire/i',
    ];

    public function __construct(
        private MerolaganiClient $client,
        private int $spacingMs = 1000,
    ) {}

    /**
     * @return array{pages: int, seen: int, new: int}
     *
     * @throws MerolaganiUnavailable
     */
    public function market(int $maxPages = 3): array
    {
        $symbols = $this->symbols();
        $pages = 0;
        $seen = 0;
        $new = 0;
        for ($page = 1; $page <= $maxPages; $page++) {
            if ($page > 1 && $this->spacingMs > 0) {
                Sleep::for($this->spacingMs)->milliseconds();
            }
            $items = $this->client->news(null, $page);
            $pages++;
            if ($items === []) {
                break;
            }
            $added = $this->store($items, $symbols, null);
            $seen += count($items);
            $new += $added;
            // A page that brings nothing new means the rest is already stored.
            if ($added === 0) {
                break;
            }
        }

        return ['pages' => $pages, 'seen' => $seen, 'new' => $new];
    }

    /**
     * @return int new items stored
     *
     * @throws MerolaganiUnavailable
     */
    public function forSymbol(Stock $stock): int
    {
        return $this->store($this->client->news($stock->symbol, 1), $this->symbols(), $stock->id);
    }

    /**
     * Keyword tags for a headline.
     *
     * @return list<string>
     */
    public static function tags(string $title): array
    {
        $out = [];
        foreach (self::TAGS as $tag => $pattern) {
            if (preg_match($pattern, $title) === 1) {
                $out[] = $tag;
            }
        }

        return $out;
    }

    /**
     * The symbols merolagani links in a teaser. Each company link carries `data-symbol='NRIC'`;
     * matching on that attribute is safer than on the link text, because the link's popover
     * markup (`data-content`) holds `>` characters of its own.
     *
     * @return list<string>
     */
    public static function linkedSymbols(string $overview): array
    {
        preg_match_all('/data-symbol=[\'"]([A-Za-z0-9]{2,12})[\'"]/', $overview, $m);

        return array_values(array_unique(array_map(strtoupper(...), $m[1])));
    }

    public static function teaser(string $overview): ?string
    {
        $text = trim((string) preg_replace('/\s+/u', ' ', html_entity_decode(strip_tags($overview), ENT_QUOTES | ENT_HTML5)));
        if ($text === '') {
            return null;
        }
        if (mb_strlen($text) <= self::TEASER) {
            return $text;
        }
        $cut = mb_substr($text, 0, self::TEASER);
        $space = mb_strrpos($cut, ' ');

        return rtrim(mb_substr($cut, 0, $space === false ? self::TEASER : $space), ' ,.;:').'…';
    }

    /**
     * @return array<string, int>
     */
    private function symbols(): array
    {
        /** @var array<string, int> */
        return Stock::query()->pluck('id', 'symbol')->all();
    }

    /**
     * @param  list<array{id: int, title: string, overview: string, published_at: string}>  $items
     * @param  array<string, int>  $symbols
     * @return int items that were not stored before
     */
    private function store(array $items, array $symbols, ?int $stockId): int
    {
        if ($items === []) {
            return 0;
        }
        $known = DB::table('news_items')->where('source', self::SOURCE)->whereIn('source_id', array_column($items, 'id'))->pluck('id', 'source_id')->all();
        $now = now();
        $new = 0;

        foreach ($items as $item) {
            $id = $known[$item['id']] ?? null;
            if ($id === null) {
                $id = DB::table('news_items')->insertGetId([
                    'source' => self::SOURCE,
                    'source_id' => $item['id'],
                    'title' => mb_substr($item['title'], 0, 400),
                    'teaser' => self::teaser($item['overview']),
                    'url' => self::ARTICLE.$item['id'],
                    // Merolagani's times are Nepal time without an offset.
                    'published_at' => CarbonImmutable::parse($item['published_at'], 'Asia/Kathmandu')->utc(),
                    'tags' => json_encode(self::tags($item['title'])),
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
                $new++;
            }

            $stocks = array_values(array_filter(array_map(
                static fn (string $s): ?int => $symbols[$s] ?? null,
                self::linkedSymbols($item['overview']),
            )));
            if ($stockId !== null) {
                $stocks[] = $stockId;
            }
            if ($stocks !== []) {
                DB::table('news_item_stock')->insertOrIgnore(array_map(
                    static fn (int $s): array => ['news_item_id' => $id, 'stock_id' => $s],
                    array_values(array_unique($stocks)),
                ));
            }
        }

        return $new;
    }
}
