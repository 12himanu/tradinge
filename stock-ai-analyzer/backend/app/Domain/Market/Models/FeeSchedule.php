<?php

declare(strict_types=1);

namespace App\Domain\Market\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * An exchange's fees and capital gains tax from one date until the next row starts (P10-01).
 *
 * @property int $id
 * @property int $exchange_id
 * @property Carbon $effective_from
 * @property array<string, mixed> $schedule
 * @property string $source_note
 * @property string|null $source_url
 * @property Carbon|null $verified_at
 */
#[Fillable(['exchange_id', 'effective_from', 'schedule', 'source_note', 'source_url', 'verified_at'])]
class FeeSchedule extends Model
{
    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'effective_from' => 'date',
            'schedule' => 'array',
            'verified_at' => 'datetime',
        ];
    }

    /** @return BelongsTo<Exchange, $this> */
    public function exchange(): BelongsTo
    {
        return $this->belongsTo(Exchange::class);
    }
}
