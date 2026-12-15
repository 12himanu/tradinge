<?php

declare(strict_types=1);

namespace App\Domain\Terminal\Models;

use App\Domain\Market\Models\Stock;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;

/**
 * A named list of shares for the `WL` panel (P8-16).
 *
 * @property int $id
 * @property int $user_id
 * @property string $name
 * @property CarbonImmutable $created_at
 * @property CarbonImmutable $updated_at
 * @property-read Collection<int, Stock> $stocks
 */
#[Fillable(['user_id', 'name'])]
final class Watchlist extends Model
{
    public const int MAX_ITEMS = 60;

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return ['created_at' => 'immutable_datetime', 'updated_at' => 'immutable_datetime'];
    }

    /**
     * @return BelongsToMany<Stock, $this>
     */
    public function stocks(): BelongsToMany
    {
        return $this->belongsToMany(Stock::class, 'watchlist_items')->withPivot('created_at')->orderBy('symbol');
    }
}
