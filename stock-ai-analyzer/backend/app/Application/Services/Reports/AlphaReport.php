<?php

declare(strict_types=1);

namespace App\Application\Services\Reports;

use App\Domain\Market\Models\AlphaPosition;
use App\Domain\Market\Models\AlphaReview;
use App\Domain\Market\Models\Stock;

/**
 * Every share the alpha portfolio ever took, and how each one has done day by day since.
 *
 * The weekly review records the official after-cost NAV. This report adds the daily view in
 * between: each position's path from its entry, each week's additions as a batch, and an
 * equal-weight daily NAV (before costs) against the whole market so the reader sees the shape
 * of the run, not only the Friday snapshots.
 */
final readonly class AlphaReport
{
    public function __construct(private ForwardPrices $prices) {}

    /**
     * @return array<string, mixed>|null Null before the first review.
     */
    public function build(): ?array
    {
        $first = AlphaReview::query()->orderBy('as_of')->first();
        $latest = AlphaReview::query()->orderByDesc('as_of')->first();
        if ($first === null || $latest === null) {
            return null;
        }

        $start = $first->as_of->toDateString();
        $positions = AlphaPosition::query()->orderBy('opened_on')->orderBy('entry_rank')->get();
        $ids = $this->stockIds(array_values($positions->all()));
        $bars = $this->prices->after(array_values(array_filter($ids)), $start);
        $market = $this->prices->marketDays($start);

        $live = [];
        foreach ($latest->payload['holdings'] ?? [] as $holding) {
            $live[(string) $holding['symbol']] = $holding;
        }
        $slots = (int) ($latest->payload['slots'] ?? 10);

        $rows = [];
        foreach ($positions as $position) {
            $rows[] = $this->position($position, $bars[$ids[$position->id] ?? 0] ?? [], $live[$position->symbol] ?? null);
        }

        return [
            'started_on' => $start,
            'as_of' => $latest->as_of->toDateString(),
            'slots' => $slots,
            'positions' => $rows,
            'batches' => $this->batches($rows),
            'sectors' => $this->sectors($rows),
            'daily' => $this->daily($rows, $market, $start, $slots),
            'weekly' => AlphaReview::query()->orderBy('as_of')->get()->map(fn (AlphaReview $r): array => [
                'date' => $r->as_of->toDateString(),
                'nav' => round($r->nav, 2),
                'benchmark_nav' => round($r->benchmark_nav, 2),
                'entries' => $r->entries,
                'exits' => $r->exits,
            ])->all(),
        ];
    }

    /**
     * Stock id per position; older rows may have lost the link, so fall back to the symbol.
     *
     * @param  list<AlphaPosition>  $positions
     * @return array<int, int>
     */
    private function stockIds(array $positions): array
    {
        $bySymbol = Stock::query()
            ->whereIn('symbol', array_map(fn (AlphaPosition $p): string => $p->symbol, $positions))
            ->pluck('id', 'symbol');

        $ids = [];
        foreach ($positions as $position) {
            $ids[$position->id] = $position->stock_id ?? (int) ($bySymbol[$position->symbol] ?? 0);
        }

        return $ids;
    }

    /**
     * @param  list<array{date: string, open: float, high: float, low: float, close: float}>  $bars
     * @param  array<string, mixed>|null  $live
     * @return array<string, mixed>
     */
    private function position(AlphaPosition $position, array $bars, ?array $live): array
    {
        $opened = $position->opened_on->toDateString();
        $closed = $position->closed_on?->toDateString();
        $entry = (float) $position->entry_price;

        $path = [['date' => $opened, 'close' => round($entry, 2), 'pct' => 0.0]];
        foreach ($bars as $bar) {
            if ($bar['date'] <= $opened || ($closed !== null && $bar['date'] > $closed)) {
                continue;
            }
            $path[] = ['date' => $bar['date'], 'close' => $bar['close'], 'pct' => ForwardPrices::pct($bar['close'], $entry)];
        }

        $price = $closed !== null && $position->exit_price !== null ? (float) $position->exit_price : $path[count($path) - 1]['close'];
        $pcts = array_column($path, 'pct');

        return [
            'id' => $position->id,
            'symbol' => $position->symbol,
            'name' => $position->name,
            'sector' => $position->sector,
            'opened_on' => $opened,
            'closed_on' => $closed,
            'entry_price' => round($entry, 2),
            'entry_rank' => $position->entry_rank,
            'entry_why' => $position->entry_why,
            'price' => round($price, 2),
            'return_pct' => ForwardPrices::pct($price, $entry),
            'net_return_pct' => $position->net_return_pct,
            'best_pct' => max($pcts),
            'worst_pct' => min($pcts),
            'sessions' => count($path) - 1,
            'exit_code' => $position->exit_code,
            'exit_why' => $position->exit_why,
            'stop_price' => $live['stop_price'] ?? null,
            'trail_price' => $live['trail_price'] ?? null,
            'status' => $closed !== null ? 'closed' : ($live['status'] ?? 'holding'),
            'note' => $live['note'] ?? null,
            'path' => $path,
        ];
    }

    /**
     * Each week's additions as one batch: how that week's picks have done together.
     *
     * @param  list<array<string, mixed>>  $rows
     * @return list<array<string, mixed>>
     */
    private function batches(array $rows): array
    {
        $batches = [];
        foreach (collect($rows)->groupBy('opened_on') as $date => $group) {
            $returns = $group->pluck('return_pct')->map(fn ($v): float => (float) $v)->all();
            $best = $group->sortByDesc('return_pct')->first();
            $worst = $group->sortBy('return_pct')->first();
            $batches[] = [
                'opened_on' => (string) $date,
                'count' => $group->count(),
                'still_held' => $group->whereNull('closed_on')->count(),
                'average_pct' => ForwardPrices::average($returns),
                'up' => count(array_filter($returns, fn (float $v): bool => $v > 0)),
                'best' => $best === null ? null : ['symbol' => $best['symbol'], 'return_pct' => $best['return_pct']],
                'worst' => $worst === null ? null : ['symbol' => $worst['symbol'], 'return_pct' => $worst['return_pct']],
                'symbols' => $group->pluck('symbol')->all(),
            ];
        }

        return array_reverse($batches);
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     * @return list<array<string, mixed>>
     */
    private function sectors(array $rows): array
    {
        return array_values(collect($rows)->groupBy(fn (array $r): string => (string) ($r['sector'] ?? 'Unknown'))
            ->map(fn ($group, $sector): array => [
                'sector' => (string) $sector,
                'positions' => $group->count(),
                'average_pct' => ForwardPrices::average($group->pluck('return_pct')->map(fn ($v): float => (float) $v)->all()),
            ])
            ->sortByDesc('average_pct')->all());
    }

    /**
     * Daily NAV from 100: each held share's day move, equal weight over the slots (an empty slot
     * is cash at 0%), against every ordinary share at equal weight. Before costs.
     *
     * @param  list<array<string, mixed>>  $rows
     * @param  array<string, array<string, mixed>>  $market
     * @return list<array{date: string, portfolio: float, benchmark: float, held: int}>
     */
    private function daily(array $rows, array $market, string $start, int $slots): array
    {
        $closes = [];
        foreach ($rows as $i => $row) {
            foreach ($row['path'] as $point) {
                $closes[$i][$point['date']] = (float) $point['close'];
            }
        }

        $nav = 100.0;
        $bench = 100.0;
        $series = [['date' => $start, 'portfolio' => 100.0, 'benchmark' => 100.0, 'held' => 0]];
        $prev = [];
        foreach ($market as $date => $move) {
            if ($move['partial']) {
                continue;
            }
            $sum = 0.0;
            $held = 0;
            foreach ($rows as $i => $row) {
                if ($row['opened_on'] >= $date || ($row['closed_on'] !== null && $row['closed_on'] < $date)) {
                    continue;
                }
                $close = $closes[$i][$date] ?? null;
                $before = $prev[$i] ?? (float) $row['entry_price'];
                if ($close !== null) {
                    $sum += $close / $before - 1;
                    $prev[$i] = $close;
                }
                $held++;
            }
            $nav *= 1 + $sum / max($slots, $held, 1);
            $bench *= 1 + $move['average_pct'] / 100;
            $series[] = ['date' => $date, 'portfolio' => round($nav, 2), 'benchmark' => round($bench, 2), 'held' => $held];
        }

        return $series;
    }
}
