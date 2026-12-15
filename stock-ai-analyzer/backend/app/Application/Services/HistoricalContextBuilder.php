<?php

declare(strict_types=1);

namespace App\Application\Services;

use App\Domain\Analysis\Models\Analysis;
use App\Domain\Identity\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * Your own live record, passed to the engine as evidence (P6-12, docs/04 §10).
 *
 * The engine scores the setup only after this request is built, so it cannot be told "the record
 * for this setup's band" in advance. Instead it gets the record of every score band with enough
 * resolved trades, keyed `live_record_<band>`, and quotes the band its own score falls in next to
 * the backtest odds. The bands mirror `score_band` in the engine's `analysis/odds.py`.
 *
 * Only trades that actually triggered count: a setup that never filled says nothing about how the
 * plan performs. A band with fewer than `MIN_SAMPLE` trades is left out rather than shown with a
 * confident-looking rate.
 *
 * @phpstan-type ContextItem array{key: string, text: string, value: float|null, unit: string, sample_size: int}
 */
final readonly class HistoricalContextBuilder
{
    public const int MIN_SAMPLE = 30;

    /**
     * @return list<ContextItem>
     */
    public function build(Analysis $analysis): array
    {
        $analysis->loadMissing('user');

        return $this->forUser($analysis->user);
    }

    /**
     * @return list<ContextItem>
     */
    public function forUser(?User $user): array
    {
        if ($user === null) {
            return [];
        }

        $rows = DB::select(
            <<<'SQL'
            select case
                       when p.setup_score >= 90 then '90+'
                       when p.setup_score >= 80 then '80-89'
                       when p.setup_score >= 70 then '70-79'
                       when p.setup_score >= 60 then '60-69'
                       else '<60'
                   end as band,
                   count(*) as trades,
                   count(*) filter (where o.r_multiple > 0) as wins,
                   avg(o.r_multiple) as avg_r
            from predictions p
            join outcomes o on o.prediction_id = p.id
            where p.user_id = ?
              and p.kind = 'trade_setup'
              and p.direction = 'long'
              and p.setup_score is not null
              and o.triggered_at is not null
              and o.r_multiple is not null
            group by 1
            SQL,
            [$user->id],
        );

        $items = [];

        foreach ($rows as $row) {
            $trades = (int) $row->trades;

            if ($trades < self::MIN_SAMPLE) {
                continue;
            }

            $winRate = (int) $row->wins / $trades;
            $avgR = (float) $row->avg_r;
            $items[] = [
                'key' => 'live_record_'.$row->band,
                'text' => sprintf(
                    'Your live record for setups scoring %s: %d of %d won (%.0f%%), averaging %+.2fR.',
                    $row->band,
                    (int) $row->wins,
                    $trades,
                    100 * $winRate,
                    $avgR,
                ),
                'value' => round(100 * $winRate, 1),
                'unit' => 'percent',
                'sample_size' => $trades,
            ];
        }

        usort($items, static fn (array $a, array $b): int => strcmp($a['key'], $b['key']));

        return $items;
    }
}
