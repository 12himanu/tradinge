<?php

declare(strict_types=1);

namespace App\Domain\Terminal\Models;

use App\Domain\Identity\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * A named `EQS` screen (P8-14).
 *
 * @property int $id
 * @property int $user_id
 * @property string $name
 * @property list<array{field: string, op: string, value: mixed}> $filters
 * @property array{field: string, dir: string}|null $sort
 * @property CarbonImmutable $created_at
 * @property CarbonImmutable $updated_at
 * @property-read User $user
 */
#[Fillable(['user_id', 'name', 'filters', 'sort'])]
final class SavedScreen extends Model
{
    /**
     * Every field a filter may test, by kind. Mirrored in frontend features/terminal/screen.ts.
     */
    public const array NUMBER_FIELDS = [
        'close', 'change_pct', 'return_1w_pct', 'return_1m_pct', 'return_3m_pct', 'turnover',
        'volume_ratio', 'market_cap', 'pe_ratio', 'pbv', 'eps', 'book_value', 'dividend_yield_pct',
        'bonus_dividend_pct', 'rsi14', 'vs_sma50_pct', 'vs_sma200_pct', 'range_52w_pct', 'setup_score',
        'quant_pct',
    ];

    public const array TEXT_FIELDS = ['sector', 'decision', 'bias'];

    public const array BOOLEAN_FIELDS = ['above_sma50', 'above_sma200', 'new_high', 'new_low', 'traded'];

    public const int MAX_FILTERS = 20;

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'filters' => 'array',
            'sort' => 'array',
            'created_at' => 'immutable_datetime',
            'updated_at' => 'immutable_datetime',
        ];
    }

    /**
     * @return BelongsTo<User, $this>
     */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
