<?php

declare(strict_types=1);

namespace App\Application\Services\Paper;

/**
 * A model the paper desk can follow: when it rebalances, and what it does given what the account
 * actually holds (a share the account could not buy is not "held", so it is offered again).
 */
interface SignalSource
{
    public function key(): string;

    /**
     * @return array{title: string, short: string, group: string, href: string, rules: list<string>, rebalance: string}
     */
    public function meta(): array;

    /**
     * The dates (YYYY-MM-DD, oldest first) after whose close the model rebalances.
     *
     * @return list<string>
     */
    public function dates(): array;

    /**
     * Every stock id the model may trade, so prices load in one query.
     *
     * @return list<int>
     */
    public function universe(): array;

    /**
     * @param  list<string>  $held  keys of the holdings the account has before this rebalance
     */
    public function decide(string $date, array $held): PaperRebalance;

    /**
     * Anything the account page shows besides the trading (the quant model's backtest).
     *
     * @return array<string, mixed>
     */
    public function extras(): array;
}
