<?php

declare(strict_types=1);

namespace App\Domain\Terminal\Enums;

/**
 * What an `ALRT` alert watches for (P8-18). Each is checked once per complete session, after the
 * evening's sync and scan. Mirrored in frontend features/terminal/alerts.ts.
 */
enum AlertKind: string
{
    /** The close crosses up through the threshold price (yesterday below, today at or above). */
    case PriceAbove = 'price_above';
    /** The close crosses down through the threshold price. */
    case PriceBelow = 'price_below';
    /** The session's move is at least the threshold, in percent, either way. */
    case MovePct = 'move_pct';
    /** The session's volume is at least the threshold times its 20-session median. */
    case VolumeSurge = 'volume_surge';
    /** The scanner says BUY for the share on the session. No threshold. */
    case ScannerBuy = 'scanner_buy';

    /** Whether the alert needs a threshold number. */
    public function needsThreshold(): bool
    {
        return $this !== self::ScannerBuy;
    }
}
