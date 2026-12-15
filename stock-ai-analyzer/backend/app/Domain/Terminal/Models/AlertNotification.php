<?php

declare(strict_types=1);

namespace App\Domain\Terminal\Models;

use App\Domain\Market\Models\Stock;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Something an alert or a journal trade's stop/target found on a session (P8-18).
 *
 * @property int $id
 * @property int $user_id
 * @property int|null $alert_id
 * @property int|null $stock_id
 * @property string $kind
 * @property CarbonImmutable $session
 * @property string $message
 * @property string $dedupe_key
 * @property CarbonImmutable|null $read_at
 * @property CarbonImmutable $created_at
 * @property-read Stock|null $stock
 */
#[Fillable(['user_id', 'alert_id', 'stock_id', 'kind', 'session', 'message', 'dedupe_key', 'read_at'])]
final class AlertNotification extends Model
{
    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'session' => 'immutable_date',
            'read_at' => 'immutable_datetime',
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
