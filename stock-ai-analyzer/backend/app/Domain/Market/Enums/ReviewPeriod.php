<?php

declare(strict_types=1);

namespace App\Domain\Market\Enums;

/**
 * How far back a scheduled quick-trend re-test looks (P7-23).
 */
enum ReviewPeriod: string
{
    /** Run every week over the trailing 12 months; decides whether signals are live. */
    case Weekly = 'weekly';

    /** Run every month over the trailing 3 years; the longer view, by year. */
    case Monthly = 'monthly';

    public function months(): int
    {
        return match ($this) {
            self::Weekly => 12,
            self::Monthly => 36,
        };
    }

    public function label(): string
    {
        return match ($this) {
            self::Weekly => 'last 12 months',
            self::Monthly => 'last 3 years',
        };
    }
}
