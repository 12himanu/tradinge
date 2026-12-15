<?php

declare(strict_types=1);

namespace App\Application\Services\Paper;

/**
 * One share a model wants to own after a rebalance. `price` is the signal's own price (the close
 * it was decided on), used only when fills are taken at the signal close.
 */
final readonly class PaperBuy
{
    public function __construct(
        public string $key,
        public int $stockId,
        public string $symbol,
        public ?string $name,
        public ?string $sector,
        public ?float $price,
        public ?string $reason,
        public ?int $positionId = null,
    ) {}
}
