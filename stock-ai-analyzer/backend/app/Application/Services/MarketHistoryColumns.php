<?php

declare(strict_types=1);

namespace App\Application\Services;

use App\Domain\Market\Models\Stock;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Collection;

/**
 * Every current ordinary share's whole daily history as the engine's `QuantStock` columns, with its
 * latest merolagani fundamentals. Both the strategies report (Phase 7.8) and the alpha portfolio
 * (Phase 7.9) rank the whole market at once, so both send this.
 *
 * The bars go as columns (dates, opens, closes, volumes), which keeps about 280 shares' full
 * history to a request of roughly 15 MB.
 */
final readonly class MarketHistoryColumns
{
    /** Stocks read from the database at a time, to keep memory flat while the columns are built. */
    public const int CHUNK = 25;

    /** Fewer bars than this and the model cannot rank the share (it needs about six months). */
    public const int MIN_BARS = 130;

    /** The merolagani snapshot keys the engine's `Fundamentals` accepts. */
    private const array FUNDAMENTALS = [
        'eps', 'eps_fiscal_year', 'eps_quarter', 'pe_ratio', 'book_value', 'pbv', 'market_cap',
        'cash_dividend_pct', 'bonus_dividend_pct', 'dividend_fiscal_year',
    ];

    public function __construct(private OrdinaryShareBars $market) {}

    /**
     * @param  list<int>  $alsoStockIds  shares to include even if they are no longer "current" (a
     *                                   held position whose share stopped trading must still be priced)
     * @return list<array<string, mixed>>
     */
    public function build(array $alsoStockIds = []): array
    {
        $stocks = $this->market->stocks();
        $missing = array_values(array_diff($alsoStockIds, $stocks->pluck('id')->all()));

        if ($missing !== []) {
            $stocks = new Collection([
                ...$stocks->all(),
                ...Stock::query()->whereIn('id', $missing)->get(['id', 'symbol', 'name', 'sector'])->all(),
            ]);
        }

        if ($stocks->isEmpty()) {
            return [];
        }

        $metadata = Stock::query()->whereIn('id', $stocks->pluck('id'))->pluck('metadata', 'id');
        $columns = [];

        foreach ($stocks->chunk(self::CHUNK) as $chunk) {
            foreach ($this->market->bars($chunk->values(), self::MIN_BARS) as $stock) {
                $id = $chunk->firstWhere('symbol', $stock['symbol'])?->id;
                $meta = $id !== null ? $metadata->get($id) : null;
                $columns[] = $this->columns($stock, is_array($meta) ? $meta : []);
            }
        }

        return $columns;
    }

    /**
     * @param  array{symbol: string, name: string|null, sector: string|null, bars: list<array<string, mixed>>}  $stock
     * @param  array<string, mixed>  $metadata
     * @return array<string, mixed>
     */
    private function columns(array $stock, array $metadata): array
    {
        $dates = $open = $close = $volume = [];

        foreach ($stock['bars'] as $bar) {
            $date = $bar['date'] ?? null;
            $dates[] = CarbonImmutable::parse(is_string($date) ? $date : 'now', 'UTC')->toDateString();
            $open[] = $bar['open'];
            $close[] = $bar['close'];
            $volume[] = $bar['volume'] ?? 0.0;
        }

        $snapshot = is_array($metadata['merolagani'] ?? null) ? $metadata['merolagani'] : [];
        $fundamentals = [];

        foreach (self::FUNDAMENTALS as $key) {
            $value = $snapshot[$key] ?? null;
            if (is_int($value) || is_float($value)) {
                $fundamentals[$key] = (float) $value;
            } elseif (is_string($value) && $value !== '') {
                $fundamentals[$key] = $value;
            }
        }

        return [
            'symbol' => $stock['symbol'],
            'name' => $stock['name'],
            'sector' => $stock['sector'],
            'dates' => $dates,
            'open' => $open,
            'close' => $close,
            'volume' => $volume,
            'fundamentals' => $fundamentals === [] ? null : $fundamentals,
        ];
    }
}
