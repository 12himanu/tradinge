<?php

declare(strict_types=1);

namespace App\Application\Services\Terminal;

use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * `PRE` "Before the news" (P9-13): for each recent headline linked to a share, what its price,
 * volume and brokers did in the 10 sessions before it, measured the way P9-06 measured it.
 *
 * Day 0 is the first session that could react: the publication day when the item came out before
 * the 15:00 close (Nepal time), else the next session. The pre-news move is the share's return over
 * sessions -10..-1 minus NEPSE's; volume is the mean of those sessions over the 60-session median.
 *
 * A run before news fits leaked information, but also rumour, a sector move or chance. P9-06 found
 * no market-wide sign of it (2026-12-01). An event is marked "worth a look" only on a large run
 * with heavy volume, and the panel says what that does and does not mean.
 */
final readonly class PreNews
{
    public const int WINDOW = 10;

    public const int VOLUME_BASE = 60;

    public const int MARKET_CLOSE_HOUR = 15;

    public const int LOOKBACK_DAYS = 120;

    /** "Worth a look": a pre-news run at least this far ahead of NEPSE, on at least this volume. */
    public const float LOOK_RUN_PCT = 5.0;

    public const float LOOK_VOLUME = 1.5;

    public const array RESEARCH = [
        'tested' => '2026-12-01',
        'events' => 125,
        'summary' => 'Across 125 linked headlines (Aug–Nov 2026) prices did not run ahead of the news more than on ordinary days (−0.8% vs a matched control, t −1.1), and top-buyer accumulation the day before was at its usual level. Volume was higher before dividend and AGM news (about 1.7×), which fits the announcement cycle.',
    ];

    /**
     * @return array<string, mixed>
     */
    public function __invoke(?Stock $stock, int $limit = 40): array
    {
        $latest = DB::table('news_items')->max('published_at');
        $key = sprintf('terminal:prenews:v1:%s:%s:%d', $stock === null ? 'all' : $stock->id, is_string($latest) ? $latest : '-', $limit);

        return Cache::remember($key, now()->addHours(6), fn (): array => $this->build($stock, $limit));
    }

    /**
     * @return array<string, mixed>
     */
    private function build(?Stock $stock, int $limit): array
    {
        $items = DB::table('news_items as n')
            ->join('news_item_stock as l', 'l.news_item_id', '=', 'n.id')
            ->join('stocks as s', 's.id', '=', 'l.stock_id')
            ->where('s.instrument_type', 'equity')
            ->where('n.published_at', '>=', now()->subDays(self::LOOKBACK_DAYS))
            ->when($stock !== null, fn ($q) => $q->where('l.stock_id', $stock?->id))
            ->orderByDesc('n.published_at')
            ->limit($limit)
            ->get(['n.id', 'n.title', 'n.url', 'n.published_at', 'n.tags', 'l.stock_id', 's.symbol']);

        $index = $this->closes($this->indexId());
        $events = [];
        foreach ($items as $item) {
            $bars = $this->bars((int) $item->stock_id);
            $published = CarbonImmutable::parse((string) $item->published_at)->setTimezone('Asia/Kathmandu');
            $tags = json_decode((string) $item->tags, true);
            $event = [
                'id' => (int) $item->id,
                'symbol' => (string) $item->symbol,
                'title' => (string) $item->title,
                'url' => (string) $item->url,
                'published_at' => $published->toIso8601String(),
                'tags' => is_array($tags) ? array_values($tags) : [],
                'day0' => null,
                'pre_abnormal_pct' => null,
                'volume_ratio' => null,
                'reaction_pct' => null,
                'top_buyers' => [],
                'worth_a_look' => false,
            ];
            $z = $this->dayZero($bars, $published);
            if ($z !== null) {
                $event = [...$event, ...$this->measure($bars, $index, $z, (int) $item->stock_id)];
            }
            $events[] = $event;
        }

        return ['events' => $events, 'research' => self::RESEARCH];
    }

    /**
     * @param  list<array{date: string, close: float, volume: float}>  $bars
     * @param  array<string, float>  $index
     * @return array<string, mixed>
     */
    private function measure(array $bars, array $index, int $z, int $stockId): array
    {
        $out = ['day0' => $bars[$z]['date']];
        $a = $z - self::WINDOW - 1;
        $b = $z - 1;
        if ($a < 0) {
            return $out;
        }
        $ia = $index[$bars[$a]['date']] ?? null;
        $ib = $index[$bars[$b]['date']] ?? null;
        if ($ia !== null && $ib !== null && $ia > 0) {
            $out['pre_abnormal_pct'] = round((($bars[$b]['close'] / $bars[$a]['close'] - 1) - ($ib / $ia - 1)) * 100, 2);
        }
        $base = array_map(static fn (array $x): float => $x['volume'], array_slice($bars, max(0, $a - self::VOLUME_BASE + 1), min($a + 1, self::VOLUME_BASE)));
        sort($base);
        $median = $base === [] ? 0.0 : $base[intdiv(count($base), 2)];
        if ($median > 0) {
            $pre = array_map(static fn (array $x): float => $x['volume'], array_slice($bars, $a + 1, self::WINDOW));
            $out['volume_ratio'] = round(array_sum($pre) / max(1, count($pre)) / $median, 2);
        }
        $after = min(count($bars) - 1, $z + 5);
        if ($after > $z) {
            $iz = $index[$bars[$b]['date']] ?? null;
            $i5 = $index[$bars[$after]['date']] ?? null;
            if ($iz !== null && $i5 !== null && $iz > 0) {
                $out['reaction_pct'] = round((($bars[$after]['close'] / $bars[$b]['close'] - 1) - ($i5 / $iz - 1)) * 100, 2);
            }
        }
        $out['top_buyers'] = DB::table('broker_flows as f')
            ->leftJoin('brokers as k', 'k.broker_no', '=', 'f.broker_no')
            ->where('f.stock_id', $stockId)
            ->where('f.session', '>', $bars[$a]['date'])
            ->where('f.session', '<=', $bars[$b]['date'])
            ->groupBy('f.broker_no', 'k.name')
            ->havingRaw('sum(f.buy_quantity - f.sell_quantity) > 0')
            ->orderByRaw('sum(f.buy_quantity - f.sell_quantity) desc')
            ->limit(3)
            ->selectRaw('f.broker_no, k.name, sum(f.buy_quantity - f.sell_quantity)::float8 as net')
            ->get()
            ->map(static fn (object $r): array => ['broker_no' => (int) $r->broker_no, 'name' => $r->name === null ? null : (string) $r->name, 'net_quantity' => round((float) $r->net)])
            ->all();
        $out['worth_a_look'] = ($out['pre_abnormal_pct'] ?? 0) >= self::LOOK_RUN_PCT && ($out['volume_ratio'] ?? 0) >= self::LOOK_VOLUME;

        return $out;
    }

    /**
     * @param  list<array{date: string, close: float, volume: float}>  $bars
     */
    private function dayZero(array $bars, CarbonImmutable $published): ?int
    {
        $day = $published->toDateString();
        foreach ($bars as $i => $bar) {
            if ($bar['date'] > $day || ($bar['date'] === $day && $published->hour < self::MARKET_CLOSE_HOUR)) {
                return $i;
            }
        }

        return null;
    }

    private function indexId(): ?int
    {
        $id = DB::table('stocks')->where('symbol', 'NEPSE')->value('id');

        return $id === null ? null : (int) $id;
    }

    /**
     * @return array<string, float> date => close
     */
    private function closes(?int $stockId): array
    {
        if ($stockId === null) {
            return [];
        }

        return array_map(floatval(...), array_column($this->bars($stockId), 'close', 'date'));
    }

    /**
     * @return list<array{date: string, close: float, volume: float}>
     */
    private function bars(int $stockId): array
    {
        return array_values(DB::table('price_bars')
            ->where('stock_id', $stockId)
            ->where('timeframe', Timeframe::D1->value)
            ->where('bar_time', '>=', now()->subDays(self::LOOKBACK_DAYS + 150))
            ->orderBy('bar_time')
            ->selectRaw("(bar_time at time zone 'UTC')::date::text as date, close::float8 as close, coalesce(volume, 0)::float8 as volume")
            ->get()
            ->map(static fn (object $r): array => ['date' => (string) $r->date, 'close' => (float) $r->close, 'volume' => (float) $r->volume])
            ->values()
            ->all());
    }
}
