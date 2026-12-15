<?php

declare(strict_types=1);

namespace App\Domain\Market\Models;

use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;

/**
 * The engine's quant model and investor-style screens for one trading day (see the migration).
 *
 * @property int $id
 * @property CarbonImmutable $as_of
 * @property int $stock_count
 * @property array<string, mixed> $payload
 * @property CarbonImmutable|null $created_at
 * @property CarbonImmutable|null $updated_at
 */
#[Fillable(['as_of', 'stock_count', 'payload'])]
class StrategyReport extends Model
{
    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'as_of' => 'immutable_date',
            'stock_count' => 'integer',
            'payload' => 'array',
        ];
    }
}
