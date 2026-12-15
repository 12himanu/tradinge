<?php

declare(strict_types=1);

namespace App\Application\Services;

use App\Domain\Market\Enums\ReviewPeriod;
use App\Domain\Market\Models\QuickTrendReview;

/**
 * Is the quick-trend setup still paying? (P7-23)
 *
 * The rule, fixed before any live result was seen: if the latest weekly re-test (trailing 12
 * months) averaged below 0R over at least MIN_TRADES finished trades, new signals are shown as
 * watch-only until a later re-test turns positive again. Fewer trades than that is too small a
 * sample to switch anything off. Running trades are always managed: an exit is never paused.
 */
final readonly class QuickTrendHealth
{
    public const int MIN_TRADES = 30;

    /**
     * @return array{status: 'active'|'paused'|'unreviewed', reason: string, weekly: array<string, mixed>|null, monthly: array<string, mixed>|null}
     */
    public function __invoke(): array
    {
        $weekly = QuickTrendReview::latestFor(ReviewPeriod::Weekly);
        $monthly = QuickTrendReview::latestFor(ReviewPeriod::Monthly);

        if ($weekly === null) {
            $status = 'unreviewed';
            $reason = 'Not re-tested yet: the weekly re-test runs on Friday evenings.';
        } elseif ($weekly->trade_count < self::MIN_TRADES || $weekly->average_r === null) {
            $status = 'active';
            $reason = sprintf(
                'Only %d finished trades in the last 12 months, too few to judge; signals stay on.',
                $weekly->trade_count,
            );
        } elseif ((float) $weekly->average_r < 0) {
            $status = 'paused';
            $reason = sprintf(
                'Paused: over the last 12 months the setup averaged %+.2fR across %d trades. New '
                .'signals are shown as watch-only until a weekly re-test is positive again.',
                (float) $weekly->average_r,
                $weekly->trade_count,
            );
        } else {
            $status = 'active';
            $reason = sprintf(
                'Still paying: %+.2fR a trade across %d trades over the last 12 months.',
                (float) $weekly->average_r,
                $weekly->trade_count,
            );
        }

        return [
            'status' => $status,
            'reason' => $reason,
            'weekly' => $this->describe($weekly),
            'monthly' => $this->describe($monthly),
        ];
    }

    /**
     * @return array<string, mixed>|null
     */
    private function describe(?QuickTrendReview $review): ?array
    {
        if ($review === null) {
            return null;
        }

        return [
            ...$review->summary,
            'period' => $review->period->value,
            'label' => $review->period->label(),
            'as_of' => $review->as_of->toDateString(),
            'starts_on' => $review->starts_on->toDateString(),
            'tested_at' => $review->updated_at?->toIso8601ZuluString(),
            'stocks' => $review->stock_count,
        ];
    }
}
