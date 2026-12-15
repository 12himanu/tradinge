<?php

declare(strict_types=1);

namespace App\Application\Services\Paper;

use App\Domain\Market\Models\Stock;
use Illuminate\Support\Facades\DB;

/**
 * The quant picks and investor-style fits of every stored strategies report, by date.
 *
 * Only the lists the paper accounts trade are read from the payload (not the whole report,
 * which carries every share's history-derived rows), so a year of daily snapshots stays cheap.
 */
final class StrategySnapshots
{
    /** @var array<string, array{picks: list<array<string, mixed>>, fits: array<string, list<array<string, mixed>>>}>|null */
    private ?array $days = null;

    /** @var array<string, int> */
    private array $stockIds = [];

    /**
     * @return array<string, array{picks: list<array<string, mixed>>, fits: array<string, list<array<string, mixed>>>}>
     */
    public function days(): array
    {
        if ($this->days !== null) {
            return $this->days;
        }

        $rows = DB::select(<<<'SQL'
            select as_of::text as d,
                   coalesce(payload->'quant'->'picks', '[]'::jsonb)::text as picks,
                   coalesce((select jsonb_object_agg(s->>'key', coalesce(s->'fits', '[]'::jsonb))
                             from jsonb_array_elements(coalesce(payload->'styles'->'styles', '[]'::jsonb)) s), '{}'::jsonb)::text as fits
            from strategy_reports
            order by as_of
            SQL);

        $this->days = [];
        $symbols = [];
        foreach ($rows as $row) {
            $picks = json_decode((string) $row->picks, true);
            $fits = json_decode((string) $row->fits, true);
            $picks = is_array($picks) ? array_values(array_filter($picks, 'is_array')) : [];
            $byStyle = [];
            foreach (is_array($fits) ? $fits : [] as $style => $list) {
                $byStyle[(string) $style] = is_array($list) ? array_values(array_filter($list, 'is_array')) : [];
                foreach ($byStyle[(string) $style] as $fit) {
                    $symbols[] = (string) ($fit['symbol'] ?? '');
                }
            }
            foreach ($picks as $pick) {
                $symbols[] = (string) ($pick['symbol'] ?? '');
            }
            $this->days[(string) $row->d] = ['picks' => $picks, 'fits' => $byStyle];
        }

        $this->stockIds = Stock::query()
            ->whereIn('symbol', array_values(array_unique(array_filter($symbols))))
            ->pluck('id', 'symbol')
            ->map(fn ($id): int => (int) $id)
            ->all();

        return $this->days;
    }

    public function stockId(string $symbol): int
    {
        $this->days();

        return $this->stockIds[$symbol] ?? 0;
    }

    /**
     * @return list<int>
     */
    public function stockIds(): array
    {
        $this->days();

        return array_values(array_unique(array_filter($this->stockIds)));
    }

    /**
     * The newest report's quant backtest, as the engine returned it.
     *
     * @return array<string, mixed>|null
     */
    public function backtest(): ?array
    {
        $row = DB::selectOne("select (payload->'quant'->'backtest')::text as b from strategy_reports order by as_of desc limit 1");
        $backtest = $row === null || $row->b === null ? null : json_decode((string) $row->b, true);

        return is_array($backtest) ? $backtest : null;
    }
}
