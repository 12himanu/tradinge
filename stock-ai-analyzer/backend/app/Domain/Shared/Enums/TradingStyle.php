<?php

declare(strict_types=1);

namespace App\Domain\Shared\Enums;

use App\Domain\Shared\Enums\Concerns\HasValues;

enum TradingStyle: string
{
    use HasValues;

    case Swing = 'swing';
    case Positional = 'positional';
    case Investing = 'investing';
    case Intraday = 'intraday';

    /**
     * Bars a trade in this style is given before it counts as expired. Mirrors `horizon_bars` in
     * the engine's config/styles.yaml; the engine sends its own value on an analysis, and this one
     * is for scanner picks, which keep only the plan.
     */
    public function horizonBars(): int
    {
        return match ($this) {
            self::Intraday => 30,
            self::Swing => 20,
            self::Positional => 60,
            self::Investing => 52,
        };
    }
}
