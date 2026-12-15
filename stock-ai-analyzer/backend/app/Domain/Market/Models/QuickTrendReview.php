<?php

declare(strict_types=1);

namespace App\Domain\Market\Models;

use App\Domain\Market\Enums\ReviewPeriod;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;

/**
 * One scheduled re-test of the quick-trend setup (see the migration).
 *
 * @property int $id
 * @property ReviewPeriod $period
 * @property CarbonImmutable $as_of
 * @property CarbonImmutable $starts_on
 * @property int $stock_count
 * @property int $trade_count
 * @property numeric-string|null $average_r
 * @property array<string, mixed> $summary
 * @property CarbonImmutable|null $created_at
 * @property CarbonImmutable|null $updated_at
 */
#[Fillable(['period', 'as_of', 'starts_on', 'stock_count', 'trade_count', 'average_r', 'summary'])]
class QuickTrendReview extends Model
{
    public static function latestFor(ReviewPeriod $period): ?self
    {
        return self::query()->where('period', $period->value)->orderByDesc('as_of')->first();
    }

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'period' => ReviewPeriod::class,
            'as_of' => 'immutable_date',
            'starts_on' => 'immutable_date',
            'stock_count' => 'integer',
            'trade_count' => 'integer',
            'average_r' => 'decimal:3',
            'summary' => 'array',
        ];
    }
}
