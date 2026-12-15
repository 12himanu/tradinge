<?php

declare(strict_types=1);

namespace App\Application\Services\Terminal;

use App\Application\Services\FeeScheduleResolver;
use App\Application\Services\NepseIndex;
use App\Application\Services\Stats\PortfolioHeat;
use App\Domain\Analysis\Contracts\AnalysisEngine;
use App\Domain\Analysis\Exceptions\EngineRequestFailed;
use App\Domain\Analysis\Exceptions\EngineUnavailable;
use App\Domain\Identity\Models\User;
use App\Domain\Journal\Enums\TradeSide;
use App\Domain\Journal\Enums\TradeStatus;
use App\Domain\Journal\Models\TradeJournalEntry;
use App\Domain\Market\Models\PriceBar;
use App\Domain\Market\Models\Stock;
use App\Domain\Shared\Enums\Timeframe;
use Illuminate\Support\Facades\Cache;

/**
 * `PORT` (P8-17): the open journal trades as a book. Positions in the same share and side are
 * merged; each is priced at its last stored close. The engine's historical simulation gives the
 * book's VaR, beta and correlation; Laravel adds what the engine has no business knowing: P&L
 * against your entries, NEPSE's cost of selling now, sector weights, and the risk to your stops
 * (the P7-15 portfolio heat).
 */
final readonly class TerminalPortfolio
{
    private const string CACHE_VERSION = 'v1';

    /** Closes sent per share: the 250-session window plus room for gaps. */
    private const int BARS = 400;

    public function __construct(
        private AnalysisEngine $engine,
        private NepseIndex $index,
        private FeeScheduleResolver $fees,
        private PortfolioHeat $heat,
    ) {}

    /**
     * @return array<string, mixed>
     *
     * @throws EngineUnavailable
     * @throws EngineRequestFailed
     */
    public function __invoke(User $user): array
    {
        $trades = TradeJournalEntry::query()
            ->whereBelongsTo($user)
            ->where('status', TradeStatus::Open->value)
            ->whereNotNull('stock_id')
            ->with('stock.exchange')
            ->orderBy('entry_date')
            ->get();

        /** @var array<string, array{stock: Stock, side: TradeSide, quantity: float, cost: float, trades: int}> $positions */
        $positions = [];
        foreach ($trades as $trade) {
            $stock = $trade->stock;
            if ($stock === null) {
                continue;
            }
            $key = $stock->symbol.($trade->side === TradeSide::Short ? '-S' : '');
            $positions[$key] ??= ['stock' => $stock, 'side' => $trade->side, 'quantity' => 0.0, 'cost' => 0.0, 'trades' => 0];
            $positions[$key]['quantity'] += (float) $trade->quantity;
            $positions[$key]['cost'] += (float) $trade->quantity * (float) $trade->entry_price;
            $positions[$key]['trades']++;
        }

        $heat = $this->heat->build($user);
        if ($positions === []) {
            return ['positions' => [], 'unpriced' => [], 'risk' => null, 'sectors' => [], 'heat' => $heat, 'totals' => null];
        }

        $series = [];
        $unpriced = [];
        foreach ($positions as $key => $position) {
            $closes = $this->closes($position['stock']);
            if (count($closes['dates']) < 2) {
                $unpriced[] = $position['stock']->symbol;

                continue;
            }
            $series[$key] = ['key' => $key, 'label' => $position['stock']->name, ...$closes];
        }

        $rows = [];
        $totals = ['market_value' => 0.0, 'cost' => 0.0, 'unrealised_pnl' => 0.0, 'exit_costs' => 0.0];
        foreach ($positions as $key => $position) {
            if (! isset($series[$key])) {
                continue;
            }
            $last = (float) end($series[$key]['closes']);
            $quantity = $position['quantity'];
            $short = $position['side'] === TradeSide::Short;
            $value = $last * $quantity;
            $average = $position['cost'] / $quantity;
            $pnl = ($short ? $average - $last : $last - $average) * $quantity;
            $sellPct = $this->fees->resolve($position['stock']->exchange, $value)['sell_pct'];
            $exit = $value * $sellPct / 100;

            $rows[] = [
                'key' => $key,
                'symbol' => $position['stock']->symbol,
                'name' => $position['stock']->name,
                'sector' => $position['stock']->sector,
                'side' => $position['side']->value,
                'trades' => $position['trades'],
                'quantity' => $quantity,
                'average_entry' => round($average, 2),
                'last_close' => $last,
                'last_date' => end($series[$key]['dates']),
                'market_value' => round($value, 2),
                'unrealised_pnl' => round($pnl, 2),
                'unrealised_pct' => round(($short ? $average / $last - 1 : $last / $average - 1) * 100, 2),
                'exit_costs' => round($exit, 2),
            ];
            $totals['market_value'] += $value;
            $totals['cost'] += $position['cost'];
            $totals['unrealised_pnl'] += $pnl;
            $totals['exit_costs'] += $exit;
        }

        $risk = $series === [] ? null : $this->risk($user, array_values($series), $positions);

        $sectors = [];
        foreach ($rows as $row) {
            $sector = $row['sector'] ?? 'Other';
            $sectors[$sector] = ($sectors[$sector] ?? 0.0) + $row['market_value'];
        }
        arsort($sectors);
        $gross = array_sum($sectors) ?: 1.0;

        return [
            'positions' => $rows,
            'unpriced' => $unpriced,
            'risk' => $risk,
            'sectors' => array_map(
                static fn (string $sector, float $value): array => ['sector' => $sector, 'value' => round($value, 2), 'weight_pct' => round($value / $gross * 100, 1)],
                array_keys($sectors),
                array_values($sectors),
            ),
            'heat' => $heat,
            'totals' => array_map(static fn (float $v): float => round($v, 2), $totals),
        ];
    }

    /**
     * @param  list<array{key: string, label: string, dates: list<string>, closes: list<float>}>  $series
     * @param  array<string, array{stock: Stock, side: TradeSide, quantity: float, cost: float, trades: int}>  $positions
     * @return array<string, mixed>
     */
    private function risk(User $user, array $series, array $positions): array
    {
        $index = $this->index->stock();
        $benchmark = null;
        if ($index !== null) {
            $closes = $this->closes($index);
            if (count($closes['dates']) >= 2) {
                $benchmark = ['key' => $index->symbol, 'label' => 'NEPSE index', ...$closes];
            }
        }

        $holdings = array_map(static fn (array $s): array => [
            'series' => $s,
            'quantity' => $positions[$s['key']]['quantity'],
            'side' => $positions[$s['key']]['side']->value,
        ], $series);

        $fingerprint = md5((string) json_encode([
            array_map(static fn (array $h): array => [$h['series']['key'], $h['quantity'], $h['side'], end($h['series']['dates'])], $holdings),
            $benchmark === null ? null : end($benchmark['dates']),
        ]));

        /** @var array<string, mixed> */
        return Cache::remember(
            'terminal:portfolio:'.self::CACHE_VERSION.":{$user->id}:{$fingerprint}",
            now()->addDay(),
            fn (): array => $this->engine->portfolioRisk(['holdings' => $holdings, 'benchmark' => $benchmark]),
        );
    }

    /**
     * The last BARS positive daily closes, oldest first, one per day.
     *
     * @return array{dates: list<string>, closes: list<float>}
     */
    private function closes(Stock $stock): array
    {
        $rows = PriceBar::query()
            ->where('stock_id', $stock->id)
            ->where('timeframe', Timeframe::D1->value)
            ->where('close', '>', 0)
            ->orderByDesc('bar_time')
            ->limit(self::BARS)
            ->get(['bar_time', 'close'])
            ->reverse();

        $dates = [];
        $closes = [];
        foreach ($rows as $row) {
            $day = $row->bar_time->toDateString();
            if ($dates !== [] && end($dates) === $day) {
                $closes[count($closes) - 1] = (float) $row->close;

                continue;
            }
            $dates[] = $day;
            $closes[] = (float) $row->close;
        }

        return ['dates' => $dates, 'closes' => $closes];
    }
}
