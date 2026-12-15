<?php

declare(strict_types=1);

namespace App\Application\Services\Paper;

/**
 * What a model decided after the close of `date`: sells first, then buys, each buy sized to one
 * of `slots` equal parts of the account.
 */
final readonly class PaperRebalance
{
    /**
     * @param  list<PaperSell>  $sells
     * @param  list<PaperBuy>  $buys
     */
    public function __construct(
        public string $date,
        public int $slots,
        public array $sells,
        public array $buys,
    ) {}
}
