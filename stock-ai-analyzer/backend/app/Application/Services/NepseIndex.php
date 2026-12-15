<?php

declare(strict_types=1);

namespace App\Application\Services;

use App\Domain\Market\Enums\InstrumentType;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Carbon\CarbonImmutable;

/**
 * The NEPSE index's daily closes, shaped as the engine's `IndexClose` (P7-13c).
 *
 * The quick-trend setup takes full size only while the index is up over 120 sessions; the engine
 * measures that from these closes. The index is synced from merolagani with the shares.
 */
final readonly class NepseIndex
{
    public const string SYMBOL = 'NEPSE';

    /** Enough for the 120-session check with room for holidays and a late bar. */
    public const int RECENT = 300;

    public function stock(): ?Stock
    {
        return Stock::query()
            ->where('symbol', self::SYMBOL)
            ->where('instrument_type', InstrumentType::Index->value)
            ->first();
    }

    /**
     * The last `$last` closes, or every close since `$since`, oldest first. Empty with no index.
     *
     * @return list<array{date: string, close: float}>
     */
    public function closes(?int $last = self::RECENT, ?CarbonImmutable $since = null): array
    {
        $stock = $this->stock();

        if ($stock === null) {
            return [];
        }

        $rows = PriceBar::query()
            ->where('stock_id', $stock->id)
            ->where('timeframe', Timeframe::D1->value)
            ->where('close', '>', 0)
            ->when($since !== null, fn ($query) => $query->where('bar_time', '>=', $since))
            ->orderByDesc('bar_time')
            ->when($since === null && $last !== null, fn ($query) => $query->limit((int) $last))
            ->get(['bar_time', 'close']);

        $out = [];

        foreach ($rows->reverse() as $row) {
            $out[] = ['date' => $row->bar_time->toDateString(), 'close' => (float) $row->close];
        }

        return $out;
    }

    /** The index's newest bar date, or null with none stored. */
    public function latestDate(): ?string
    {
        $stock = $this->stock();

        if ($stock === null) {
            return null;
        }

        $latest = PriceBar::query()
            ->where('stock_id', $stock->id)
            ->where('timeframe', Timeframe::D1->value)
            ->max('bar_time');

        return is_string($latest) ? CarbonImmutable::parse($latest, 'UTC')->toDateString() : null;
    }
}
