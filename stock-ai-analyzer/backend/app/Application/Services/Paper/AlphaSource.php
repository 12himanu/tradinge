<?php

declare(strict_types=1);

namespace App\Application\Services\Paper;

use App\Domain\Market\Models\AlphaPosition;
use App\Domain\Market\Models\AlphaReview;
use App\Domain\Market\Models\Stock;
use Illuminate\Support\Collection;

/**
 * The alpha portfolio's weekly reviews as paper orders: each review's exits, then its entries.
 */
final class AlphaSource implements SignalSource
{
    /** @var Collection<int, AlphaReview>|null */
    private ?Collection $reviews = null;

    /** @var Collection<int, AlphaPosition>|null */
    private ?Collection $positions = null;

    /** @var array<int, int> position id => stock id */
    private array $stockIds = [];

    public function key(): string
    {
        return 'alpha';
    }

    public function meta(): array
    {
        return [
            'title' => 'Alpha portfolio',
            'short' => 'Alpha',
            'group' => 'Portfolio',
            'href' => '/alpha',
            'rules' => [
                'Owns the ten best-ranked shares on the quant score, re-checked every Friday.',
                'Sells on a weekly percentile fall, a trailing stop or a hard stop, as each review records.',
                'Each new share gets an equal tenth of the account.',
            ],
            'rebalance' => 'Weekly, after Friday\'s close',
        ];
    }

    public function dates(): array
    {
        return array_values(array_unique($this->reviews()->map(fn (AlphaReview $r): string => $r->as_of->toDateString())->all()));
    }

    public function universe(): array
    {
        $this->positions();

        return array_values(array_unique(array_filter($this->stockIds)));
    }

    public function decide(string $date, array $held): PaperRebalance
    {
        $review = $this->reviews()->first(fn (AlphaReview $r): bool => $r->as_of->toDateString() === $date);
        if ($review === null) {
            return new PaperRebalance($date, 10, [], []);
        }
        $positions = $this->positions();

        $sells = [];
        foreach ($positions->where('closed_review_id', $review->id) as $position) {
            $sells[] = new PaperSell("p{$position->id}", $position->exit_price, $position->exit_why ?? $position->exit_code, $position->exit_code);
        }
        $buys = [];
        foreach ($positions->where('opened_review_id', $review->id) as $position) {
            $buys[] = new PaperBuy(
                "p{$position->id}",
                $this->stockIds[$position->id] ?? 0,
                $position->symbol,
                $position->name,
                $position->sector,
                $position->entry_price,
                $position->entry_why,
                $position->id,
            );
        }

        return new PaperRebalance($date, (int) ($review->payload['slots'] ?? 10), $sells, $buys);
    }

    public function extras(): array
    {
        return [];
    }

    /**
     * @return Collection<int, AlphaReview>
     */
    private function reviews(): Collection
    {
        return $this->reviews ??= AlphaReview::query()->orderBy('as_of')->get(['id', 'as_of', 'payload']);
    }

    /**
     * @return Collection<int, AlphaPosition>
     */
    private function positions(): Collection
    {
        if ($this->positions !== null) {
            return $this->positions;
        }
        $this->positions = AlphaPosition::query()->orderBy('opened_on')->orderBy('entry_rank')->get();
        $bySymbol = Stock::query()->whereIn('symbol', $this->positions->pluck('symbol')->all())->pluck('id', 'symbol');
        foreach ($this->positions as $position) {
            $this->stockIds[$position->id] = $position->stock_id ?? (int) ($bySymbol[$position->symbol] ?? 0);
        }

        return $this->positions;
    }
}
