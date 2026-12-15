<?php

declare(strict_types=1);

namespace App\Application\Services\Paper;

/**
 * One holding a model wants gone. `key` matches the PaperBuy that opened it; `code` is a short
 * machine reason for the closed-trades table, `reason` the sentence for the ledger.
 */
final readonly class PaperSell
{
    public function __construct(
        public string $key,
        public ?float $price,
        public ?string $reason,
        public ?string $code = null,
    ) {}
}
