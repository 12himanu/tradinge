<?php

declare(strict_types=1);

namespace App\Domain\Terminal\Models;

use App\Domain\Market\Models\Stock;
use App\Domain\Terminal\Enums\AlertKind;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One `ALRT` alert (P8-18).
 *
 * @property int $id
 * @property int $user_id
 * @property int|null $stock_id
 * @property AlertKind $kind
 * @property numeric-string|null $threshold
 * @property bool $active
 * @property CarbonImmutable|null $last_triggered_on
 * @property CarbonImmutable $created_at
 * @property CarbonImmutable $updated_at
 * @property-read Stock|null $stock
 */
#[Fillable(['user_id', 'stock_id', 'kind', 'threshold', 'active', 'last_triggered_on'])]
final class Alert extends Model
{
    public const int MAX_PER_USER = 100;

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'kind' => AlertKind::class,
            'active' => 'boolean',
            'last_triggered_on' => 'immutable_date',
            'created_at' => 'immutable_datetime',
            'updated_at' => 'immutable_datetime',
        ];
    }

    /**
     * @return BelongsTo<Stock, $this>
     */
    public function stock(): BelongsTo
    {
        return $this->belongsTo(Stock::class);
    }
}
