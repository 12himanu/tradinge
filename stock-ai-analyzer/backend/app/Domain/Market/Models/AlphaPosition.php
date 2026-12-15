<?php

declare(strict_types=1);

namespace App\Domain\Market\Models;

use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One position the alpha portfolio took (Phase 7.9): open while `closed_on` is null.
 *
 * @property int $id
 * @property int|null $stock_id
 * @property string $symbol
 * @property string|null $name
 * @property string|null $sector
 * @property int $opened_review_id
 * @property CarbonImmutable $opened_on
 * @property float $entry_price
 * @property int|null $entry_rank
 * @property float|null $entry_percentile
 * @property string|null $entry_why
 * @property list<array<string, mixed>>|null $entry_reasons
 * @property int|null $closed_review_id
 * @property CarbonImmutable|null $closed_on
 * @property float|null $exit_price
 * @property string|null $exit_code
 * @property string|null $exit_why
 * @property float|null $return_pct
 * @property float|null $net_return_pct
 * @property float|null $weeks_held
 * @property CarbonImmutable|null $created_at
 * @property CarbonImmutable|null $updated_at
 */
#[Fillable([
    'stock_id', 'symbol', 'name', 'sector',
    'opened_review_id', 'opened_on', 'entry_price', 'entry_rank', 'entry_percentile', 'entry_why', 'entry_reasons',
    'closed_review_id', 'closed_on', 'exit_price', 'exit_code', 'exit_why', 'return_pct', 'net_return_pct', 'weeks_held',
])]
class AlphaPosition extends Model
{
    /**
     * @param  Builder<AlphaPosition>  $query
     * @return Builder<AlphaPosition>
     */
    public function scopeOpen(Builder $query): Builder
    {
        return $query->whereNull('closed_on');
    }

    /**
     * @return BelongsTo<Stock, $this>
     */
    public function stock(): BelongsTo
    {
        return $this->belongsTo(Stock::class);
    }

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'opened_on' => 'immutable_date',
            'closed_on' => 'immutable_date',
            'entry_price' => 'float',
            'entry_rank' => 'integer',
            'entry_percentile' => 'float',
            'entry_reasons' => 'array',
            'exit_price' => 'float',
            'return_pct' => 'float',
            'net_return_pct' => 'float',
            'weeks_held' => 'float',
        ];
    }
}
