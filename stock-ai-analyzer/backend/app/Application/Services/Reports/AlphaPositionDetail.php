<?php

declare(strict_types=1);

namespace App\Application\Services\Reports;

use App\Domain\Market\Models\AlphaPosition;
use App\Domain\Market\Models\AlphaReview;
use App\Domain\Market\Models\Stock;

/**
 * Everything about one alpha position: why it came in, every week's verdict while it was held,
 * the daily bars around it (a month of context before the entry, and on past the exit, so the
 * reader can see whether selling was right), and the levels that would have taken it out.
 */
final readonly class AlphaPositionDetail
{
    private const int CONTEXT_DAYS = 45;

    public function __construct(private ForwardPrices $prices) {}

    /**
     * @return array<string, mixed>
     */
    public function build(AlphaPosition $position): array
    {
        $stockId = $position->stock_id ?? Stock::query()->where('symbol', $position->symbol)->value('id');
        $opened = $position->opened_on->toDateString();
        $closed = $position->closed_on?->toDateString();
        $entry = (float) $position->entry_price;

        $from = date('Y-m-d', (int) strtotime("{$opened} -".self::CONTEXT_DAYS.' days'));
        $bars = $stockId === null ? [] : ($this->prices->after([(int) $stockId], $from)[(int) $stockId] ?? []);

        $held = array_values(array_filter($bars, fn (array $b): bool => $b['date'] > $opened && ($closed === null || $b['date'] <= $closed)));
        $after = $closed === null ? [] : array_values(array_filter($bars, fn (array $b): bool => $b['date'] > $closed));
        $last = $bars === [] ? null : $bars[count($bars) - 1];
        $price = $closed !== null && $position->exit_price !== null ? (float) $position->exit_price : ($last['close'] ?? $entry);
        $high = $held === [] ? $entry : max($entry, ...array_column($held, 'high'));
        $low = $held === [] ? $entry : min($entry, ...array_column($held, 'low'));

        return [
            'id' => $position->id,
            'symbol' => $position->symbol,
            'name' => $position->name,
            'sector' => $position->sector,
            'opened_on' => $opened,
            'closed_on' => $closed,
            'entry_price' => round($entry, 2),
            'entry_rank' => $position->entry_rank,
            'entry_percentile' => $position->entry_percentile,
            'entry_why' => $position->entry_why,
            'entry_reasons' => $position->entry_reasons ?? [],
            'exit_price' => $position->exit_price === null ? null : round((float) $position->exit_price, 2),
            'exit_code' => $position->exit_code,
            'exit_why' => $position->exit_why,
            'price' => round($price, 2),
            'return_pct' => ForwardPrices::pct($price, $entry),
            'net_return_pct' => $position->net_return_pct,
            'weeks_held' => $position->weeks_held,
            'sessions' => count($held),
            'high_since_entry' => round($high, 2),
            'low_since_entry' => round($low, 2),
            'best_pct' => ForwardPrices::pct($high, $entry),
            'worst_pct' => ForwardPrices::pct($low, $entry),
            // After the sale: what the share did next, so a good exit can be told from a bad one.
            'after_exit' => $closed === null || $after === [] || $position->exit_price === null ? null : [
                'sessions' => count($after),
                'last_date' => $after[count($after) - 1]['date'],
                'last_close' => $after[count($after) - 1]['close'],
                'change_pct' => ForwardPrices::pct($after[count($after) - 1]['close'], (float) $position->exit_price),
            ],
            'weeks' => $this->weeks($position),
            'bars' => $bars,
        ];
    }

    /**
     * The verdict of every weekly review while the share was held.
     *
     * @return list<array<string, mixed>>
     */
    private function weeks(AlphaPosition $position): array
    {
        $reviews = AlphaReview::query()
            ->where('as_of', '>=', $position->opened_on->toDateString())
            ->when($position->closed_on !== null, fn ($q) => $q->where('as_of', '<=', $position->closed_on?->toDateString()))
            ->orderBy('as_of')
            ->get(['id', 'as_of', 'payload']);

        $weeks = [];
        foreach ($reviews as $review) {
            $holding = null;
            foreach ($review->payload['holdings'] ?? [] as $row) {
                if (($row['symbol'] ?? null) === $position->symbol) {
                    $holding = $row;
                    break;
                }
            }
            $exit = null;
            foreach ($review->payload['exits'] ?? [] as $row) {
                if (($row['symbol'] ?? null) === $position->symbol) {
                    $exit = $row;
                    break;
                }
            }
            if ($holding === null && $exit === null) {
                continue;
            }
            $row = $holding ?? $exit;
            $weeks[] = [
                'as_of' => $review->as_of->toDateString(),
                'price' => $row['price'] ?? null,
                'return_pct' => $row['return_pct'] ?? null,
                'net_return_pct' => $row['net_return_pct'] ?? null,
                'percentile' => $row['percentile'] ?? null,
                'stop_price' => $holding['stop_price'] ?? null,
                'trail_price' => $holding['trail_price'] ?? null,
                'status' => $exit !== null ? 'sold' : ($holding['status'] ?? 'holding'),
                'note' => $exit['why'] ?? $holding['note'] ?? null,
            ];
        }

        return $weeks;
    }
}
