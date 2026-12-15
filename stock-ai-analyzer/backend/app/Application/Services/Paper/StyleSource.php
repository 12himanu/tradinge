<?php

declare(strict_types=1);

namespace App\Application\Services\Paper;

/**
 * One investor style (Buffett, Graham, Templeton, Simons, momentum) as an account.
 *
 * It starts on the first strategies report, then rebalances once a week on the week's last
 * report: it buys shares whose style score is at least `buyAt`% (best first, up to `maxHoldings`),
 * and sells a holding whose score fell below `sellBelow`% or that left the style's list. The gap
 * between the two levels stops a share near the line from being bought and sold every week.
 */
final readonly class StyleSource implements SignalSource
{
    public const array STYLES = [
        'buffett' => ['Warren Buffett', 'Quality businesses at a fair price'],
        'graham' => ['Benjamin Graham', 'Deep value with a margin of safety'],
        'templeton' => ['John Templeton', 'Bargains at the point of maximum pessimism'],
        'simons' => ['Jim Simons', 'Statistical signals, no opinions'],
        'momentum' => ['Momentum traders', 'Buy strength, cut weakness'],
    ];

    public function __construct(
        private StrategySnapshots $snapshots,
        private string $style,
        private float $buyAt = 80.0,
        private float $sellBelow = 70.0,
        private int $maxHoldings = 15,
    ) {}

    public function key(): string
    {
        return "style-{$this->style}";
    }

    public function meta(): array
    {
        [$investor, $idea] = self::STYLES[$this->style] ?? [ucfirst($this->style), ''];

        return [
            'title' => "{$investor} style",
            'short' => $investor,
            'group' => 'Investor style',
            'href' => '/investors',
            'rules' => [
                "Buys shares that pass at least {$this->buyAt}% of the {$investor} rules ({$idea}).",
                "Sells a holding once its score falls below {$this->sellBelow}% or it leaves the list.",
                "Holds at most {$this->maxHoldings} shares, an equal part each; any spare slot stays in cash.",
            ],
            'rebalance' => 'Weekly, after the week\'s last session',
        ];
    }

    public function dates(): array
    {
        $all = [];
        foreach ($this->snapshots->days() as $date => $day) {
            if (isset($day['fits'][$this->style])) {
                $all[] = (string) $date;
            }
        }
        if ($all === []) {
            return [];
        }

        $byWeek = [];
        foreach ($all as $date) {
            $byWeek[date('o-W', (int) strtotime($date))] = $date;
        }
        $lastWeek = date('o-W', (int) strtotime($all[count($all) - 1]));
        $dates = [$all[0]];
        foreach ($byWeek as $week => $date) {
            // A week still in progress has not had its last session yet, unless it is Friday's.
            $complete = $week !== $lastWeek || (int) date('N', (int) strtotime($date)) >= 5;
            if ($complete && $date > $all[0]) {
                $dates[] = $date;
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
        $fits = [];
        foreach ($this->snapshots->days()[$date]['fits'][$this->style] ?? [] as $fit) {
            $symbol = (string) ($fit['symbol'] ?? '');
            if ($symbol !== '') {
                $fits[$symbol] = $fit;
            }
        }

        $sells = [];
        $kept = 0;
        foreach ($held as $key) {
            $score = isset($fits[$key]) ? (float) ($fits[$key]['score_pct'] ?? 0) : null;
            if ($score === null) {
                $sells[] = new PaperSell($key, null, 'Left the style\'s list of fits', 'left_list');
            } elseif ($score < $this->sellBelow) {
                $sells[] = new PaperSell($key, null, sprintf('Score fell to %.0f%%, below %.0f%%', $score, $this->sellBelow), 'score_fell');
            } else {
                $kept++;
            }
        }

        $candidates = array_filter(
            $fits,
            fn (array $fit, string $symbol): bool => (float) ($fit['score_pct'] ?? 0) >= $this->buyAt && ! in_array($symbol, $held, true),
            ARRAY_FILTER_USE_BOTH,
        );
        uasort($candidates, fn (array $a, array $b): int => (float) ($b['score_pct'] ?? 0) <=> (float) ($a['score_pct'] ?? 0));

        $buys = [];
        foreach (array_slice($candidates, 0, max($this->maxHoldings - $kept, 0), true) as $symbol => $fit) {
            $buys[] = new PaperBuy(
                (string) $symbol,
                $this->snapshots->stockId((string) $symbol),
                (string) $symbol,
                isset($fit['name']) ? (string) $fit['name'] : null,
                isset($fit['sector']) ? (string) $fit['sector'] : null,
                is_numeric($fit['close'] ?? null) ? (float) $fit['close'] : null,
                $this->why($fit),
            );
        }

        return new PaperRebalance($date, $this->maxHoldings, $sells, $buys);
    }

    public function extras(): array
    {
        return ['thresholds' => ['buy_at' => $this->buyAt, 'sell_below' => $this->sellBelow, 'max_holdings' => $this->maxHoldings]];
    }

    /**
     * @param  array<string, mixed>  $fit
     */
    private function why(array $fit): string
    {
        $passed = [];
        $failed = [];
        foreach (is_array($fit['checks'] ?? null) ? $fit['checks'] : [] as $check) {
            if (! is_array($check)) {
                continue;
            }
            if (($check['passed'] ?? null) === true) {
                $passed[] = (string) ($check['label'] ?? '');
            } elseif (($check['passed'] ?? null) === false) {
                $failed[] = (string) ($check['label'] ?? '');
            }
        }

        return sprintf('Score %.0f%%', (float) ($fit['score_pct'] ?? 0))
            .($passed !== [] ? '. Passes: '.implode(', ', $passed) : '')
            .($failed !== [] ? '. Misses: '.implode(', ', $failed) : '');
    }
}
