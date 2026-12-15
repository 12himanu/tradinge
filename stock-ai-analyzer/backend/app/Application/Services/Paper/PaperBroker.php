<?php

declare(strict_types=1);

namespace App\Application\Services\Paper;

use App\Application\Services\FeeScheduleResolver;
use App\Application\Services\Reports\ForwardPrices;
use App\Domain\Market\Models\Exchange;

/**
 * Runs one model as an NPR account with real money rules.
 *
 * It starts with the given capital and acts on each of the model's rebalances in order: first the
 * sells, then the buys, each new share sized to an equal slot of the account's value, rounded down
 * to whole shares and never more than the cash left. Every trade pays the exchange's broker
 * commission, regulator fee and DP charge, and every winning sale pays capital gains tax.
 *
 * Fills are taken at the next session's open by default (`next_open`): a decision made after
 * Friday's close can only be traded on Monday. `signal_close` fills at the price the model decided
 * on instead, which is how the alpha portfolio's own record is kept. A share with no bar at the
 * fill session is skipped (buy) or sold at its next bar (sell). A rebalance whose fill session is
 * not in yet is reported as pending orders. Between rebalances the account is marked to each
 * day's close.
 */
final readonly class PaperBroker
{
    /** NEPSE capital gains tax for an individual holding under a year, on the gain only. */
    public const float GAINS_TAX_PCT = 7.5;

    public const string NEXT_OPEN = 'next_open';

    public const string SIGNAL_CLOSE = 'signal_close';

    public function __construct(
        private ForwardPrices $prices,
        private FeeScheduleResolver $fees,
    ) {}

    /**
     * @param  array<string, array<string, mixed>>  $market  ForwardPrices::marketDays() from before the first date
     * @param  array<string, float>  $index  NEPSE index close by date
     * @return array<string, mixed>|null Null when the model has never rebalanced.
     */
    public function run(
        SignalSource $source,
        float $capital,
        ?Exchange $exchange,
        array $market,
        array $index = [],
        string $fill = self::NEXT_OPEN,
        float $slippageBps = 0.0,
    ): ?array {
        $dates = $source->dates();
        if ($dates === []) {
            return null;
        }
        $start = $dates[0];
        $sessions = array_keys(array_filter($market, fn (array $m): bool => ! $m['partial']));
        sort($sessions);

        $bars = $this->prices->after($source->universe(), $this->daysBefore($start, 10));
        $closes = [];
        foreach ($bars as $stockId => $series) {
            foreach ($series as $bar) {
                $closes[$stockId][$bar['date']] = $bar['close'];
            }
        }

        $cash = $capital;
        /** @var array<string, array{key: string, symbol: string, name: string|null, sector: string|null, stock_id: int, position_id: int|null, qty: int, cost: float, price: float, opened_on: string, reason: string|null}> $book */
        $book = [];
        $ledger = [];
        $closedTrades = [];
        $pending = [];
        $totals = ['fees' => 0.0, 'tax' => 0.0, 'realised' => 0.0, 'traded' => 0.0];
        $events = [$start => ['cash' => $cash, 'book' => $book]];
        $slip = $slippageBps / 10000;

        foreach ($dates as $date) {
            $decision = $source->decide($date, array_keys($book));
            $fillDate = $fill === self::SIGNAL_CLOSE ? $date : $this->nextSession($sessions, $date);

            if ($fillDate === null) {
                foreach ($decision->sells as $sell) {
                    if (isset($book[$sell->key])) {
                        $pending[] = ['signal_date' => $date, 'side' => 'sell', 'symbol' => $book[$sell->key]['symbol'], 'qty' => $book[$sell->key]['qty'], 'note' => $sell->reason];
                    }
                }
                foreach ($decision->buys as $buy) {
                    $pending[] = ['signal_date' => $date, 'side' => 'buy', 'symbol' => $buy->symbol, 'qty' => null, 'note' => $buy->reason];
                }

                break;
            }

            foreach ($decision->sells as $sell) {
                if (! isset($book[$sell->key])) {
                    continue;
                }
                $holding = $book[$sell->key];
                [$price, $soldOn] = $fill === self::SIGNAL_CLOSE
                    ? [$sell->price ?? $this->closeOn($closes[$holding['stock_id']] ?? [], $date) ?? $holding['price'], $date]
                    : $this->openAfter($bars[$holding['stock_id']] ?? [], $date);
                if ($price === null || $soldOn === null) {
                    $pending[] = ['signal_date' => $date, 'side' => 'sell', 'symbol' => $holding['symbol'], 'qty' => $holding['qty'], 'note' => 'No trade in this share since the signal: sells at its next open.'];

                    continue;
                }
                $price *= 1 - $slip;
                $gross = $holding['qty'] * $price;
                $fee = $gross * $this->fees->resolve($exchange, $gross, $soldOn)['sell_pct'] / 100;
                $gain = $gross - $fee - $holding['cost'];
                $tax = max($gain, 0.0) * $this->gainsTaxPct($exchange, $holding['opened_on'], $soldOn) / 100;
                $net = $gross - $fee - $tax;
                $cash += $net;
                $totals['fees'] += $fee;
                $totals['tax'] += $tax;
                $totals['realised'] += $net - $holding['cost'];
                $totals['traded'] += $gross;

                $ledger[] = $this->entry($soldOn, $date, 'sell', $holding['symbol'], $holding['qty'], $price, $gross, $fee, $tax, $net, $cash, $sell->reason ?? $sell->code);
                $closedTrades[] = [
                    'key' => $holding['key'],
                    'position_id' => $holding['position_id'],
                    'symbol' => $holding['symbol'],
                    'sector' => $holding['sector'],
                    'opened_on' => $holding['opened_on'],
                    'closed_on' => $soldOn,
                    'days_held' => $this->daysBetween($holding['opened_on'], $soldOn),
                    'qty' => $holding['qty'],
                    'entry_price' => round($holding['price'], 2),
                    'exit_price' => round($price, 2),
                    'cost' => round($holding['cost'], 2),
                    'proceeds' => round($net, 2),
                    'fees' => round($fee, 2),
                    'tax' => round($tax, 2),
                    'pnl' => round($net - $holding['cost'], 2),
                    'pnl_pct' => $holding['cost'] > 0 ? round(($net / $holding['cost'] - 1) * 100, 2) : null,
                    'reason' => $sell->code ?? $sell->reason,
                ];
                unset($book[$sell->key]);
            }

            // Slots are sized on the account's value at the signal close, after the sells.
            $equity = $cash + $this->bookValue($book, $closes, $date);
            $slot = $equity / max($decision->slots, 1);
            foreach ($decision->buys as $buy) {
                if (isset($book[$buy->key])) {
                    continue;
                }
                if ($fill === self::SIGNAL_CLOSE) {
                    $price = $buy->price ?? $this->closeOn($closes[$buy->stockId] ?? [], $date);
                } else {
                    [$price, $on] = $this->openAfter($bars[$buy->stockId] ?? [], $date);
                    $price = $on === $fillDate ? $price : null;
                }
                if ($price === null || $price <= 0) {
                    $ledger[] = $this->entry($fillDate, $date, 'skip', $buy->symbol, 0, 0, 0, 0, 0, 0, $cash, 'Did not trade at the fill session');

                    continue;
                }
                $price *= 1 + $slip;
                $budget = min($slot, $cash);
                $buyPct = $this->fees->resolve($exchange, $budget, $fillDate)['buy_pct'];
                $qty = (int) floor($budget / ($price * (1 + $buyPct / 100)));
                if ($qty <= 0) {
                    $ledger[] = $this->entry($fillDate, $date, 'skip', $buy->symbol, 0, $price, 0, 0, 0, 0, $cash, 'Not enough cash for one share');

                    continue;
                }
                $gross = $qty * $price;
                $fee = $gross * $this->fees->resolve($exchange, $gross, $fillDate)['buy_pct'] / 100;
                $cash -= $gross + $fee;
                $totals['fees'] += $fee;
                $totals['traded'] += $gross;
                $book[$buy->key] = [
                    'key' => $buy->key,
                    'symbol' => $buy->symbol,
                    'name' => $buy->name,
                    'sector' => $buy->sector,
                    'stock_id' => $buy->stockId,
                    'position_id' => $buy->positionId,
                    'qty' => $qty,
                    'cost' => $gross + $fee,
                    'price' => $price,
                    'opened_on' => $fillDate,
                    'reason' => $buy->reason,
                ];
                $ledger[] = $this->entry($fillDate, $date, 'buy', $buy->symbol, $qty, $price, $gross, $fee, 0, -($gross + $fee), $cash, $buy->reason);
            }

            $events[$fillDate] = ['cash' => $cash, 'book' => $book];
        }

        $curve = $this->curve($events, $closes, $market, $index, $start, $capital);
        $last = $curve[count($curve) - 1];
        $lastDate = $last['date'];
        $holdings = [];
        foreach ($book as $holding) {
            $price = $this->closeOn($closes[$holding['stock_id']] ?? [], $lastDate) ?? $holding['price'];
            $value = $holding['qty'] * $price;
            $holdings[] = [
                'key' => $holding['key'],
                'position_id' => $holding['position_id'],
                'symbol' => $holding['symbol'],
                'name' => $holding['name'],
                'sector' => $holding['sector'],
                'opened_on' => $holding['opened_on'],
                'days_held' => $this->daysBetween($holding['opened_on'], $lastDate),
                'qty' => $holding['qty'],
                'average_cost' => round($holding['cost'] / $holding['qty'], 2),
                'cost' => round($holding['cost'], 2),
                'price' => round($price, 2),
                'value' => round($value, 2),
                'pnl' => round($value - $holding['cost'], 2),
                'pnl_pct' => round(($value / $holding['cost'] - 1) * 100, 2),
                'weight_pct' => $last['equity'] > 0 ? round($value / $last['equity'] * 100, 1) : 0.0,
                'reason' => $holding['reason'],
            ];
        }
        usort($holdings, fn (array $a, array $b): int => $b['pnl_pct'] <=> $a['pnl_pct']);
        $holdingsValue = array_sum(array_column($holdings, 'value'));

        return [
            'key' => $source->key(),
            'meta' => $source->meta(),
            'capital' => round($capital, 2),
            'fill' => $fill,
            'slippage_bps' => $slippageBps,
            'as_of' => $lastDate,
            'started_on' => $start,
            // The short-term rate in force on the last session; each sale paid its own date's rate.
            'gains_tax_pct' => $this->gainsTaxPct($exchange, $lastDate, $lastDate),
            'fee_note' => $exchange?->feeScheduleOn($lastDate)
                ? "{$exchange->code} fee schedule: broker commission by trade size, regulator fee and DP charge on each trade."
                : 'No exchange fee schedule found, so a flat '.FeeScheduleResolver::DEFAULT_PCT.'% a side is assumed.',
            'summary' => [
                'equity' => round($last['equity'], 2),
                'cash' => round($last['cash'], 2),
                'holdings_value' => round($holdingsValue, 2),
                'return_pct' => round(($last['equity'] / $capital - 1) * 100, 2),
                'market_equity' => round($last['market'], 2),
                'market_return_pct' => round(($last['market'] / $capital - 1) * 100, 2),
                'index_return_pct' => $last['index'] === null ? null : round(($last['index'] / $capital - 1) * 100, 2),
                'realised_pnl' => round($totals['realised'], 2),
                'unrealised_pnl' => round(array_sum(array_column($holdings, 'pnl')), 2),
                'fees_paid' => round($totals['fees'], 2),
                'tax_paid' => round($totals['tax'], 2),
                'traded_value' => round($totals['traded'], 2),
                'trades' => count(array_filter($ledger, fn (array $l): bool => $l['side'] !== 'skip')),
                'skipped' => count(array_filter($ledger, fn (array $l): bool => $l['side'] === 'skip')),
                'closed_trades' => count($closedTrades),
                'winning_trades' => count(array_filter($closedTrades, fn (array $t): bool => $t['pnl'] > 0)),
                'max_drawdown_pct' => $this->maxDrawdown(array_column($curve, 'equity')),
            ],
            'holdings' => $holdings,
            'closed' => array_reverse($closedTrades),
            // Newest day first, but each day's orders in the order they were placed (sells, then
            // buys by rank), so the cash-after column reads straight down within a day.
            'ledger' => $this->newestDayFirst($ledger),
            'pending' => $pending,
            'curve' => $curve,
            'extras' => $source->extras(),
        ];
    }

    /**
     * @param  list<string>  $sessions
     */
    private function nextSession(array $sessions, string $date): ?string
    {
        foreach ($sessions as $session) {
            if ($session > $date) {
                return $session;
            }
        }

        return null;
    }

    /**
     * The open of a share's first bar after a date, and that bar's date.
     *
     * @param  list<array{date: string, open: float, high: float, low: float, close: float}>  $bars
     * @return array{0: float|null, 1: string|null}
     */
    private function openAfter(array $bars, string $date): array
    {
        foreach ($bars as $bar) {
            if ($bar['date'] > $date) {
                return [$bar['open'] > 0 ? $bar['open'] : $bar['close'], $bar['date']];
            }
        }

        return [null, null];
    }

    /**
     * @param  array<string, array{cash: float, book: array<string, array<string, mixed>>}>  $events
     * @param  array<int, array<string, float>>  $closes
     * @param  array<string, array<string, mixed>>  $market
     * @param  array<string, float>  $index
     * @return list<array{date: string, equity: float, cash: float, invested: float, market: float, index: float|null}>
     */
    private function curve(array $events, array $closes, array $market, array $index, string $start, float $capital): array
    {
        $dates = array_values(array_unique([...array_keys($events), ...array_keys(array_filter($market, fn (array $m): bool => ! $m['partial']))]));
        sort($dates);

        $base = null;
        foreach ($index as $day => $close) {
            if ($day <= $start) {
                $base = $close;
            }
        }

        $curve = [];
        $state = null;
        $bench = $capital;
        foreach ($dates as $date) {
            if ($date < $start) {
                continue;
            }
            $state = $events[$date] ?? $state;
            if ($state === null) {
                continue;
            }
            if (isset($market[$date]) && $date > $start && ! $market[$date]['partial']) {
                $bench *= 1 + (float) $market[$date]['average_pct'] / 100;
            }
            $invested = $this->bookValue($state['book'], $closes, $date);
            $indexClose = $this->closeOn($index, $date);
            $curve[] = [
                'date' => $date,
                'equity' => round($state['cash'] + $invested, 2),
                'cash' => round($state['cash'], 2),
                'invested' => round($invested, 2),
                'market' => round($bench, 2),
                'index' => $base !== null && $base > 0 && $indexClose !== null ? round($capital * $indexClose / $base, 2) : null,
            ];
        }

        return $curve;
    }

    /**
     * @param  array<string, array<string, mixed>>  $book
     * @param  array<int, array<string, float>>  $closes
     */
    private function bookValue(array $book, array $closes, string $date): float
    {
        $value = 0.0;
        foreach ($book as $holding) {
            $price = $this->closeOn($closes[(int) $holding['stock_id']] ?? [], $date) ?? (float) $holding['price'];
            $value += (int) $holding['qty'] * $price;
        }

        return $value;
    }

    /**
     * The last close on or before a date (a share that did not trade keeps its last price).
     *
     * @param  array<string, float>  $closes
     */
    private function closeOn(array $closes, string $date): ?float
    {
        $found = null;
        foreach ($closes as $day => $close) {
            if ($day > $date) {
                break;
            }
            $found = $close;
        }

        return $found;
    }

    /**
     * @param  list<float>  $values
     */
    private function maxDrawdown(array $values): float
    {
        $peak = 0.0;
        $worst = 0.0;
        foreach ($values as $value) {
            $peak = max($peak, $value);
            if ($peak > 0) {
                $worst = min($worst, $value / $peak - 1);
            }
        }

        return round($worst * 100, 2);
    }

    /**
     * @return array<string, mixed>
     */
    private function entry(string $date, string $signal, string $side, string $symbol, int $qty, float $price, float $gross, float $fee, float $tax, float $net, float $cash, ?string $why): array
    {
        return [
            'date' => $date,
            'signal_date' => $signal,
            'side' => $side,
            'symbol' => $symbol,
            'qty' => $qty,
            'price' => round($price, 2),
            'gross' => round($gross, 2),
            'fees' => round($fee, 2),
            'tax' => round($tax, 2),
            'net_cash' => round($net, 2),
            'cash_after' => round($cash, 2),
            'note' => $why,
        ];
    }

    /**
     * The capital gains tax in force on the sale date for a holding of this length: the
     * short-term rate up to `long_term_after_days` (365) days, the long-term rate for longer
     * holdings. Falls back to 7.5% with no schedule.
     */
    private function gainsTaxPct(?Exchange $exchange, string $opened, string $closed): float
    {
        $tax = $exchange?->feeScheduleOn($closed)['capital_gains_tax_pct'] ?? null;
        if (! is_array($tax)) {
            return self::GAINS_TAX_PCT;
        }
        $longAfter = is_numeric($tax['long_term_after_days'] ?? null) ? (float) $tax['long_term_after_days'] : 365.0;
        $rate = $this->daysBetween($opened, $closed) > $longAfter ? ($tax['long_term'] ?? null) : ($tax['short_term'] ?? null);

        return is_numeric($rate) ? (float) $rate : self::GAINS_TAX_PCT;
    }

    /**
     * @param  list<array<string, mixed>>  $ledger
     * @return list<array<string, mixed>>
     */
    private function newestDayFirst(array $ledger): array
    {
        $byDay = [];
        foreach ($ledger as $row) {
            $byDay[(string) $row['date']][] = $row;
        }
        krsort($byDay);

        return $byDay === [] ? [] : array_merge(...array_values($byDay));
    }

    private function daysBetween(string $from, string $to): int
    {
        return (int) round(((int) strtotime($to) - (int) strtotime($from)) / 86400);
    }

    private function daysBefore(string $date, int $days): string
    {
        return date('Y-m-d', (int) strtotime("{$date} -{$days} days"));
    }
}
