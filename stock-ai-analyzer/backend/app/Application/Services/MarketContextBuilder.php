<?php

declare(strict_types=1);

namespace App\Application\Services;

use App\Domain\Market\Enums\InstrumentType;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * The engine's `market_context`: NEPSE index closes and the stock's sector standing (P7-09, P7-10).
 *
 * The engine sees one stock per request, so it cannot rank sectors. This ranks every sector once
 * per session by the median 20-session return of its ordinary shares, and the engine turns the
 * result into relative strength, a sector band and plain-language notes. Nothing here decides
 * anything: rule 12 (liquidity) is measured by the engine on the stock's own bars.
 */
final readonly class MarketContextBuilder
{
    /** Sessions behind the sector return; mirrors SECTOR_SESSIONS in the engine's replay. */
    public const int SECTOR_SESSIONS = 20;

    /** A sector with fewer shares trading that day is not ranked: one share is not a sector. */
    public const int MIN_SHARES_PER_SECTOR = 3;

    /** Index closes sent: 60 sessions back with room for holidays and a late bar. */
    public const int INDEX_CLOSES = 120;

    /** Sectors that are catch-alls, not industries. */
    private const array UNRANKED = ['', 'Other', 'Others'];

    public function __construct(private NepseIndex $index) {}

    /**
     * The context as of `$day` (the stock's last bar), or null when there is nothing to send.
     *
     * @return array{index_closes: list<array{date: string, close: float}>, sector: array<string, mixed>|null}|null
     */
    public function forStock(Stock $stock, ?CarbonImmutable $day): ?array
    {
        if ($day === null) {
            return null;
        }

        $closes = array_values(array_filter(
            $this->indexCloses(),
            static fn (array $row): bool => $row['date'] <= $day->toDateString(),
        ));
        $closes = array_slice($closes, -self::INDEX_CLOSES);

        $sector = null;
        $name = trim((string) $stock->sector);

        if (! in_array($name, self::UNRANKED, true)) {
            $sector = $this->sectors($day)[$name] ?? null;
        }

        if ($closes === [] && $sector === null) {
            return null;
        }

        return ['index_closes' => $closes, 'sector' => $sector];
    }

    /**
     * Every ranked sector's standing on `$day`, keyed by sector name. Cached for the day: a market
     * scan asks once per stock, and every stock on the same session gets the same table.
     *
     * @return array<string, array{name: string, return_20d_pct: float, rank: int, count: int, as_of: string}>
     */
    public function sectors(CarbonImmutable $day): array
    {
        $date = $day->toDateString();
        // The evening sync fills a session over a while; keying on its bar count means a table read
        // half-way through is not served for the rest of the day.
        $bars = PriceBar::query()
            ->where('timeframe', Timeframe::D1->value)
            ->where('bar_time', '>=', $date)
            ->where('bar_time', '<', $day->addDay()->toDateString())
            ->count();

        /** @var array<string, array{name: string, return_20d_pct: float, rank: int, count: int, as_of: string}> */
        return Cache::remember(
            "market-context:sectors:v1:{$date}:{$bars}",
            now()->addDay(),
            fn (): array => $this->rankSectors($date),
        );
    }

    /**
     * @return array<string, array{name: string, return_20d_pct: float, rank: int, count: int, as_of: string}>
     */
    private function rankSectors(string $date): array
    {
        // 20 sessions are about a month; 90 calendar days cover Dashain and Tihar closures too.
        $since = CarbonImmutable::parse($date, 'UTC')->subDays(90)->toDateString();

        $rows = DB::select(
            <<<'SQL'
            with windowed as (
                select p.stock_id,
                       p.bar_time::date as day,
                       p.close,
                       lag(p.close, ?) over (partition by p.stock_id order by p.bar_time) as before
                from price_bars p
                join stocks s on s.id = p.stock_id
                where s.instrument_type = ?
                  and p.timeframe = ?
                  and p.bar_time >= ?
                  and p.bar_time < (?::date + 1)
            )
            select s.sector,
                   percentile_cont(0.5) within group (order by w.close / w.before - 1) as median_return,
                   count(*) as shares
            from windowed w
            join stocks s on s.id = w.stock_id
            where w.day = ?::date
              and w.before > 0
              and coalesce(trim(s.sector), '') not in ('', 'Other', 'Others')
            group by s.sector
            having count(*) >= ?
            SQL,
            [
                self::SECTOR_SESSIONS,
                InstrumentType::Equity->value,
                Timeframe::D1->value,
                $since,
                $date,
                $date,
                self::MIN_SHARES_PER_SECTOR,
            ],
        );

        $medians = [];

        foreach ($rows as $row) {
            $medians[(string) $row->sector] = (float) $row->median_return;
        }

        // Strongest first; ties broken by name so the ranking is stable between runs.
        uksort($medians, static fn (string $a, string $b): int => [$medians[$b], $a] <=> [$medians[$a], $b]);

        $out = [];
        $rank = 0;

        foreach ($medians as $name => $median) {
            $out[$name] = [
                'name' => $name,
                'return_20d_pct' => round(100 * $median, 2),
                'rank' => ++$rank,
                'count' => count($medians),
                'as_of' => $date,
            ];
        }

        return $out;
    }

    /**
     * @return list<array{date: string, close: float}>
     */
    private function indexCloses(): array
    {
        $latest = $this->index->latestDate() ?? 'none';

        /** @var list<array{date: string, close: float}> */
        return Cache::remember(
            "market-context:index:v1:{$latest}",
            now()->addDay(),
            fn (): array => $this->index->closes(NepseIndex::RECENT),
        );
    }
}
