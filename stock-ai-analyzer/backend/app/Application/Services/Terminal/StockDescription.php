<?php

declare(strict_types=1);

namespace App\Application\Services\Terminal;

use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Carbon\CarbonImmutable;

/**
 * The terminal's `DES` panel (P8-04): who the company is, its latest merolagani fundamentals, and
 * its last stored daily bar with the 52-week range worked out from our own bars.
 *
 * The quote comes from the stored bars, not from the snapshot's `last_price`: the bars are what
 * every other panel reads, so the numbers agree across the terminal.
 */
final readonly class StockDescription
{
    /** Sessions in a trading year, for the 52-week range. */
    public const int YEAR_SESSIONS = 250;

    /** Fundamentals older than this are flagged stale (a quarterly report has likely landed since). */
    public const int STALE_DAYS = 100;

    /** The metadata keys shown, in display order. */
    private const array FUNDAMENTALS = [
        'market_cap', 'shares_outstanding', 'eps', 'eps_fiscal_year', 'eps_quarter', 'pe_ratio',
        'book_value', 'pbv', 'cash_dividend_pct', 'bonus_dividend_pct', 'dividend_fiscal_year',
        'paidup_value', 'thirty_day_average_volume', 'one_twenty_day_average', 'one_eighty_day_average',
    ];

    /**
     * @return array<string, mixed>
     */
    public function __invoke(Stock $stock, ?CarbonImmutable $today = null): array
    {
        $today ??= CarbonImmutable::now('UTC');

        /** @var list<PriceBar> $bars newest first */
        $bars = PriceBar::query()
            ->where('stock_id', $stock->id)
            ->where('timeframe', Timeframe::D1->value)
            ->orderByDesc('bar_time')
            ->limit(self::YEAR_SESSIONS)
            ->get()
            ->all();

        $snapshot = is_array($stock->metadata['merolagani'] ?? null) ? $stock->metadata['merolagani'] : [];
        $fundamentals = [];
        foreach (self::FUNDAMENTALS as $key) {
            $value = $snapshot[$key] ?? null;
            $fundamentals[$key] = is_int($value) || is_float($value) || is_string($value) ? $value : null;
        }

        $fetched = is_string($snapshot['fetched_at'] ?? null) ? CarbonImmutable::parse($snapshot['fetched_at']) : null;

        return [
            'stock' => [
                'id' => $stock->id,
                'symbol' => $stock->symbol,
                'name' => $stock->name,
                'sector' => $stock->sector,
                'instrument_type' => $stock->instrument_type->value,
            ],
            'quote' => $this->quote($bars),
            'fundamentals' => $fundamentals,
            'fundamentals_as_of' => $fetched?->toDateString(),
            'fundamentals_stale' => $fetched === null || $fetched->lt($today->subDays(self::STALE_DAYS)),
        ];
    }

    /**
     * @param  list<PriceBar>  $bars  newest first
     * @return array<string, mixed>|null
     */
    private function quote(array $bars): ?array
    {
        $last = $bars[0] ?? null;
        if ($last === null) {
            return null;
        }

        $previous = $bars[1] ?? null;
        $close = (float) $last->close;
        $prevClose = $previous === null ? null : (float) $previous->close;

        $high = (float) $last->high;
        $low = (float) $last->low;
        foreach ($bars as $bar) {
            $high = max($high, (float) $bar->high);
            $low = min($low, (float) $bar->low);
        }

        return [
            'as_of' => $last->bar_time->toDateString(),
            'open' => (float) $last->open,
            'high' => (float) $last->high,
            'low' => (float) $last->low,
            'close' => $close,
            'volume' => $last->volume === null ? null : (float) $last->volume,
            'previous_close' => $prevClose,
            'change' => $prevClose === null ? null : round($close - $prevClose, 2),
            'change_pct' => $prevClose === null || $prevClose == 0.0 ? null : round(($close / $prevClose - 1) * 100, 2),
            'range_sessions' => count($bars),
            'high_52w' => $high,
            'low_52w' => $low,
            'range_position_pct' => $high > $low ? round(($close - $low) / ($high - $low) * 100, 1) : null,
        ];
    }
}
