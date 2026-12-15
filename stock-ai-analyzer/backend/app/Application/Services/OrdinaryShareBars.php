<?php

declare(strict_types=1);

namespace App\Application\Services;

use App\Application\Jobs\ScanMarketJob;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Daily bars of the current ordinary shares, shaped as the engine's `PulseStock`.
 *
 * One place decides which stocks count as "the market" (active NEPSE ordinary shares that traded
 * in the last 30 days, as the scanner does), so the daily pulse and the weekly and monthly
 * re-tests always look at the same set.
 */
final readonly class OrdinaryShareBars
{
    /**
     * @return Collection<int, Stock>
     */
    public function stocks(): Collection
    {
        $exchange = Exchange::query()->where('code', 'NEPSE')->first();
        $cutoff = ScanMarketJob::staleCutoff();

        if ($exchange === null || $cutoff === null) {
            return new Collection;
        }

        return Stock::query()
            ->where('exchange_id', $exchange->id)
            ->ordinaryShares()
            ->where('is_active', true)
            ->whereHas('priceBars', fn ($bars) => $bars
                ->where('timeframe', Timeframe::D1->value)
                ->where('bar_time', '>=', $cutoff))
            ->orderBy('symbol')
            ->get(['id', 'symbol', 'name', 'sector']);
    }

    /** The newest daily bar in the market, or null with none stored. */
    public function newestBar(): ?CarbonImmutable
    {
        $newest = PriceBar::query()->where('timeframe', Timeframe::D1->value)->max('bar_time');

        return is_string($newest) ? CarbonImmutable::parse($newest, 'UTC') : null;
    }

    /**
     * Bars for these stocks: the last `$last` of each, or every bar since `$since`, oldest first.
     * A stock with fewer than `$minBars` is left out.
     *
     * @param  Collection<int, Stock>  $stocks
     * @return list<array{symbol: string, name: string|null, sector: string|null, bars: list<array<string, mixed>>}>
     */
    public function bars(Collection $stocks, int $minBars, ?int $last = null, ?CarbonImmutable $since = null): array
    {
        if ($stocks->isEmpty()) {
            return [];
        }

        $recent = PriceBar::query()
            ->select(['stock_id', 'bar_time', 'open', 'high', 'low', 'close', 'volume'])
            ->selectRaw('row_number() over (partition by stock_id order by bar_time desc) as rn')
            ->where('timeframe', Timeframe::D1->value)
            ->whereIn('stock_id', $stocks->pluck('id'))
            ->when($since !== null, fn ($query) => $query->where('bar_time', '>=', $since));

        // One query for every stock, not one per stock.
        $rows = DB::query()
            ->fromSub($recent, 'recent')
            ->when($last !== null, fn ($query) => $query->where('rn', '<=', $last))
            ->orderBy('stock_id')
            ->orderBy('bar_time')
            ->get()
            ->groupBy('stock_id');

        $out = [];

        foreach ($stocks as $stock) {
            $bars = [];

            foreach ($rows->get($stock->id, collect()) as $row) {
                $bar = $this->bar((array) $row);

                if ($bar !== null) {
                    $bars[] = $bar;
                }
            }

            if (count($bars) < $minBars) {
                continue;
            }

            $out[] = [
                'symbol' => $stock->symbol,
                'name' => $stock->name,
                'sector' => $stock->sector,
                'bars' => $bars,
            ];
        }

        return $out;
    }

    /**
     * One bar as the engine validates it, or null for a row it would reject.
     *
     * @param  array<string, mixed>  $row
     * @return array<string, mixed>|null
     */
    private function bar(array $row): ?array
    {
        $open = (float) $row['open'];
        $high = (float) $row['high'];
        $low = (float) $row['low'];
        $close = (float) $row['close'];

        if (min($open, $high, $low, $close) <= 0 || $low > min($open, $close) || $high < max($open, $close)) {
            return null;
        }

        $time = $row['bar_time'];

        return [
            'date' => CarbonImmutable::parse(is_string($time) ? $time : 'now', 'UTC')->toIso8601ZuluString(),
            'open' => $open,
            'high' => $high,
            'low' => $low,
            'close' => $close,
            'volume' => $row['volume'] !== null ? max(0.0, (float) $row['volume']) : null,
        ];
    }
}
