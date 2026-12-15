<?php

declare(strict_types=1);

namespace App\Domain\Market\Models;

use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * One weekly review of the alpha portfolio (Phase 7.9; see the migration).
 *
 * @property int $id
 * @property CarbonImmutable $as_of
 * @property float $nav
 * @property float $benchmark_nav
 * @property float|null $week_return_pct
 * @property float|null $benchmark_week_pct
 * @property int $entries
 * @property int $exits
 * @property int $stock_count
 * @property array<string, mixed> $payload
 * @property CarbonImmutable|null $created_at
 * @property CarbonImmutable|null $updated_at
 */
#[Fillable(['as_of', 'nav', 'benchmark_nav', 'week_return_pct', 'benchmark_week_pct', 'entries', 'exits', 'stock_count', 'payload'])]
class AlphaReview extends Model
{
    /** The value both the portfolio and the market start from. */
    public const float START_NAV = 100.0;

    /**
     * @return HasMany<AlphaPosition, $this>
     */
    public function opened(): HasMany
    {
        return $this->hasMany(AlphaPosition::class, 'opened_review_id');
    }

    /**
     * @return HasMany<AlphaPosition, $this>
     */
    public function closed(): HasMany
    {
        return $this->hasMany(AlphaPosition::class, 'closed_review_id');
    }

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'as_of' => 'immutable_date',
            'nav' => 'float',
            'benchmark_nav' => 'float',
            'week_return_pct' => 'float',
            'benchmark_week_pct' => 'float',
            'entries' => 'integer',
            'exits' => 'integer',
            'stock_count' => 'integer',
            'payload' => 'array',
        ];
    }
}
