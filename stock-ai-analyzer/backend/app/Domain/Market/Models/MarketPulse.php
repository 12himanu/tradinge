<?php

declare(strict_types=1);

namespace App\Domain\Market\Models;

use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;

/**
 * The engine's market pulse for one trading day (see the migration).
 *
 * @property int $id
 * @property CarbonImmutable $as_of
 * @property int $stock_count
 * @property int $signal_count
 * @property array<string, mixed> $payload
 * @property string|null $engine_version
 * @property CarbonImmutable|null $created_at
 * @property CarbonImmutable|null $updated_at
 */
#[Fillable(['as_of', 'stock_count', 'signal_count', 'payload', 'engine_version'])]
class MarketPulse extends Model
{
    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'as_of' => 'immutable_date',
            'stock_count' => 'integer',
            'signal_count' => 'integer',
            'payload' => 'array',
        ];
    }
}
