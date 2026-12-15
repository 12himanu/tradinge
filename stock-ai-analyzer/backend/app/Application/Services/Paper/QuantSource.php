<?php

declare(strict_types=1);

namespace App\Application\Services\Paper;

/**
 * The quant model as an account, traded the way its own backtest holds it: the top `topN` ranked
 * shares, equal weight, rebalanced every `holdingSessions` market sessions. At a rebalance a name
 * still in the top list is kept (no trimming back to equal weight, which would only pay fees);
 * names that left it are sold and the new ones bought.
 */
final readonly class QuantSource implements SignalSource
{
    /**
     * @param  list<string>  $sessions  full market sessions, oldest first
     */
    public function __construct(
        private StrategySnapshots $snapshots,
        private array $sessions,
        private int $topN = 20,
        private int $holdingSessions = 10,
    ) {}

    public function key(): string
    {
        return 'quant';
    }

    public function meta(): array
    {
        return [
            'title' => 'Quant model',
            'short' => 'Quant',
            'group' => 'Model',
            'href' => '/quant',
            'rules' => [
                "Owns the top {$this->topN} shares on the quant model's combined score, an equal part each.",
                "Rebalances every {$this->holdingSessions} market sessions, as the model's backtest does.",
                "Keeps a share still in the top {$this->topN}; sells those that dropped out and buys the new ones.",
            ],
            'rebalance' => "Every {$this->holdingSessions} sessions",
        ];
    }

    public function dates(): array
    {
        $dates = [];
        $last = null;
        foreach ($this->snapshots->days() as $date => $day) {
            if ($day['picks'] === []) {
                continue;
            }
            if ($last === null || $this->sessionsBetween($last, (string) $date) >= $this->holdingSessions) {
                $dates[] = (string) $date;
                $last = (string) $date;
            }
        }

        return $dates;
    }

    public function universe(): array
    {
        return $this->snapshots->stockIds();
    }

    public function decide(string $date, array $held): PaperRebalance
    {
        $picks = array_slice($this->snapshots->days()[$date]['picks'] ?? [], 0, $this->topN);
        $target = [];
        foreach ($picks as $pick) {
            $symbol = (string) ($pick['symbol'] ?? '');
            if ($symbol !== '') {
                $target[$symbol] = $pick;
            }
        }

        $sells = [];
        foreach ($held as $key) {
            if (! isset($target[$key])) {
                $sells[] = new PaperSell($key, null, "Dropped out of the quant model's top {$this->topN}", 'left_top');
            }
        }
        $buys = [];
        foreach ($target as $symbol => $pick) {
            if (in_array($symbol, $held, true)) {
                continue;
            }
            $reasons = [];
            foreach (is_array($pick['reasons'] ?? null) ? $pick['reasons'] : [] as $reason) {
                if (is_array($reason) && count($reasons) < 3) {
                    $reasons[] = (string) ($reason['title'] ?? $reason['key'] ?? '');
                }
            }
            $buys[] = new PaperBuy(
                (string) $symbol,
                $this->snapshots->stockId((string) $symbol),
                (string) $symbol,
                isset($pick['name']) ? (string) $pick['name'] : null,
                isset($pick['sector']) ? (string) $pick['sector'] : null,
                is_numeric($pick['close'] ?? null) ? (float) $pick['close'] : null,
                sprintf('Rank %d of the market', (int) ($pick['rank'] ?? 0))
                    .($reasons !== [] ? ': '.implode(', ', $reasons) : ''),
            );
        }

        return new PaperRebalance($date, $this->topN, $sells, $buys);
    }

    public function extras(): array
    {
        return ['backtest' => $this->snapshots->backtest()];
    }

    private function sessionsBetween(string $from, string $to): int
    {
        return count(array_filter($this->sessions, fn (string $s): bool => $s > $from && $s <= $to));
    }
}
