<?php

declare(strict_types=1);

namespace App\Application\Services\Reports;

use App\Domain\Market\Enums\InstrumentType;
use App\Domain\Market\Models\MarketScan;
use Illuminate\Support\Facades\DB;

/**
 * The hotlist, marked to market: what it said on one session and what the market did next.
 *
 * Picks are chosen exactly as `GET /market-scan/hotlist` chose them that day (same groups, same
 * order: viable plan first, then setup score), so the report grades the list the user actually
 * saw rather than a reconstruction that happens to look better.
 */
final readonly class HotlistReport
{
    public const array DECISIONS = ['buy', 'hold', 'sell', 'wait', 'avoid'];

    /** Sessions of history on the trend chart. */
    private const int HISTORY_SESSIONS = 30;

    /** A session with fewer readings than this share of a normal one is a partial scan. */
    private const float PARTIAL_SHARE = 0.5;

    public function __construct(private ForwardPrices $prices) {}

    /**
     * @return array<string, mixed>|null Null when nothing has ever been scanned.
     */
    public function build(?string $on, int $perGroup): ?array
    {
        $sessions = $this->sessions();
        if ($sessions === []) {
            return null;
        }

        $lastBar = DB::table('price_bars')->where('timeframe', '1D')
            ->selectRaw("max((bar_time at time zone 'UTC')::date)::text as d")->value('d');
        $lastBar = is_string($lastBar) ? $lastBar : null;

        $dates = array_column($sessions, 'date');
        $explicit = $on !== null && in_array($on, $dates, true);
        $selected = $explicit ? $on : $dates[0];

        $oldest = min($selected, $dates[min(count($dates), self::HISTORY_SESSIONS) - 1]);
        $market = $this->prices->marketDays($oldest);

        if (! $explicit) {
            // The newest full session whose next session is fully synced, so it can be graded.
            foreach ($sessions as $session) {
                $next = $this->nextMarketDay($market, $session['date']);
                if (! $session['partial'] && $next !== null && ! $next['partial']) {
                    $selected = $session['date'];
                    break;
                }
            }
        }
        $on = $selected;

        $scans = $this->lightScans($oldest);
        $bars = $this->prices->after(array_values(array_unique(array_column($scans, 'stock_id'))), $oldest);

        return [
            'session' => $on,
            'last_bar' => $lastBar,
            'sessions' => $sessions,
            'market_next' => $this->nextMarketDay($market, $on),
            'groups' => $this->groups($on, $perGroup, $bars, $market),
            'history' => $this->history($sessions, $scans, $bars, $market, $perGroup),
            'per_group' => $perGroup,
        ];
    }

    /**
     * Every recent scanned session, newest first, with how complete it was.
     *
     * @return list<array{date: string, stocks: int, buys: int, partial: bool}>
     */
    private function sessions(): array
    {
        $rows = DB::table('market_scans as m')
            ->join('stocks as s', 's.id', '=', 'm.stock_id')
            ->where('s.instrument_type', InstrumentType::Equity->value)
            ->whereNull('m.error_code')
            ->selectRaw("m.scanned_on::text as d, count(*) as n, count(*) filter (where m.decision = 'buy') as buys")
            ->groupBy('m.scanned_on')
            ->orderByDesc('m.scanned_on')
            ->limit(90)
            ->get();

        $counts = $rows->pluck('n')->map(fn ($n): int => (int) $n)->sort()->values();
        $typical = $counts->isEmpty() ? 0 : $counts[intdiv($counts->count(), 2)];

        return array_values($rows->map(fn ($row): array => [
            'date' => (string) $row->d,
            'stocks' => (int) $row->n,
            'buys' => (int) $row->buys,
            'partial' => (int) $row->n < $typical * self::PARTIAL_SHARE,
        ])->all());
    }

    /**
     * Every equity reading since `$from`, without the heavy JSON, for ranking and the trend.
     *
     * @return list<array{stock_id: int, date: string, decision: string, score: int|null, viable: bool, price: float}>
     */
    private function lightScans(string $from): array
    {
        return array_values(DB::table('market_scans as m')
            ->join('stocks as s', 's.id', '=', 'm.stock_id')
            ->where('s.instrument_type', InstrumentType::Equity->value)
            ->whereNull('m.error_code')
            ->whereNotNull('m.decision')
            ->whereNotNull('m.last_price')
            ->where('m.scanned_on', '>=', $from)
            ->get(['m.stock_id', 'm.scanned_on', 'm.decision', 'm.setup_score', 'm.has_viable_plan', 'm.last_price'])
            ->map(fn ($row): array => [
                'stock_id' => (int) $row->stock_id,
                'date' => substr((string) $row->scanned_on, 0, 10),
                'decision' => (string) $row->decision,
                'score' => $row->setup_score === null ? null : (int) $row->setup_score,
                'viable' => (bool) $row->has_viable_plan,
                'price' => (float) $row->last_price,
            ])->all());
    }

    /**
     * @param  array<int, list<array{date: string, open: float, high: float, low: float, close: float}>>  $bars
     * @param  array<string, array<string, mixed>>  $market
     * @return array<string, array<string, mixed>>
     */
    private function groups(string $on, int $perGroup, array $bars, array $market): array
    {
        $groups = [];
        foreach (self::DECISIONS as $decision) {
            $scans = MarketScan::query()
                ->with('stock:id,symbol,name,sector')
                ->whereHas('stock', fn ($q) => $q->where('instrument_type', InstrumentType::Equity->value))
                ->where('scanned_on', $on)
                ->whereNull('error_code')
                ->where('decision', $decision)
                ->orderByDesc('has_viable_plan')
                ->orderByRaw('setup_score desc nulls last')
                ->orderBy('stock_id')
                ->limit($perGroup)
                ->get();

            $picks = [];
            foreach ($scans as $scan) {
                $base = (float) $scan->last_price;
                $forward = $this->sliceAfter($bars[$scan->stock_id] ?? [], $on);
                $outcome = $this->prices->outcome($base, $forward);
                $next = $outcome['next']['change_pct'] ?? null;

                $picks[] = [
                    'symbol' => $scan->stock?->symbol,
                    'name' => $scan->stock?->name,
                    'sector' => $scan->stock?->sector,
                    'price' => $base,
                    'setup_score' => $scan->setup_score,
                    'bias' => $scan->bias?->value,
                    'rationale' => $scan->decision_rationale,
                    'has_viable_plan' => $scan->has_viable_plan,
                    ...$outcome,
                    'vs_market_pct' => $next === null || ! isset($outcome['next']['date'], $market[$outcome['next']['date']])
                        ? null
                        : round($next - $market[$outcome['next']['date']]['median_pct'], 2),
                    'call_right' => $this->callRight($decision, $next),
                    'plan' => $this->planOutcome($scan->plans, $forward),
                ];
            }

            $groups[$decision] = ['picks' => $picks, 'summary' => $this->summarise($picks)];
        }

        return $groups;
    }

    /**
     * Did the next session go the way the decision implies? Wait says nothing about direction.
     */
    private function callRight(string $decision, ?float $next): ?bool
    {
        if ($next === null || $decision === 'wait') {
            return null;
        }

        return in_array($decision, ['buy', 'hold'], true) ? $next > 0 : $next < 0;
    }

    /**
     * The first viable long plan, walked forward to its stop or target.
     *
     * @param  list<array<string, mixed>>  $plans
     * @param  list<array{date: string, open: float, high: float, low: float, close: float}>  $forward
     * @return array<string, mixed>|null
     */
    private function planOutcome(array $plans, array $forward): ?array
    {
        foreach ($plans as $plan) {
            if (! ($plan['viable'] ?? false) || ($plan['direction'] ?? 'long') !== 'long') {
                continue;
            }
            $entry = (float) ($plan['entry_price'] ?? 0);
            $stop = (float) ($plan['stop_price'] ?? 0);
            $target = isset($plan['targets'][0]) ? (float) $plan['targets'][0] : null;
            $trigger = (string) ($plan['trigger_type'] ?? 'immediate');
            $triggerPrice = isset($plan['trigger_price']) ? (float) $plan['trigger_price'] : null;

            return [
                'entry_type' => $plan['entry_type'] ?? null,
                'entry' => round($entry, 2),
                'stop' => round($stop, 2),
                'target' => $target === null ? null : round($target, 2),
                ...$this->prices->walkPlan($forward, $entry, $stop, $target, $trigger, $triggerPrice),
            ];
        }

        return null;
    }

    /**
     * @param  list<array<string, mixed>>  $picks
     * @return array<string, mixed>
     */
    private function summarise(array $picks): array
    {
        $next = array_values(array_filter(array_map(fn ($p) => $p['next']['change_pct'] ?? null, $picks), 'is_float'));
        $toDate = array_values(array_filter(array_map(fn ($p) => $p['to_date']['change_pct'] ?? null, $picks), 'is_float'));
        $calls = array_values(array_filter(array_map(fn ($p) => $p['call_right'], $picks), 'is_bool'));

        return [
            'picks' => count($picks),
            'graded' => count($next),
            'up' => count(array_filter($next, fn (float $v): bool => $v > 0)),
            'down' => count(array_filter($next, fn (float $v): bool => $v < 0)),
            'average_next_pct' => ForwardPrices::average($next),
            'average_to_date_pct' => ForwardPrices::average($toDate),
            'right_pct' => $calls === [] ? null : round(count(array_filter($calls)) / count($calls) * 100, 1),
        ];
    }

    /**
     * Per session: the average next-session move of each group's top picks against the market.
     *
     * @param  list<array{date: string, stocks: int, buys: int, partial: bool}>  $sessions
     * @param  list<array<string, mixed>>  $scans
     * @param  array<int, list<array{date: string, open: float, high: float, low: float, close: float}>>  $bars
     * @param  array<string, array<string, mixed>>  $market
     * @return list<array<string, mixed>>
     */
    private function history(array $sessions, array $scans, array $bars, array $market, int $perGroup): array
    {
        $bySession = [];
        foreach ($scans as $scan) {
            $bySession[$scan['date']][$scan['decision']][] = $scan;
        }

        $history = [];
        foreach (array_reverse(array_slice($sessions, 0, self::HISTORY_SESSIONS)) as $session) {
            if ($session['partial']) {
                continue;
            }
            $date = $session['date'];
            $marketNext = $this->nextMarketDay($market, $date);
            if ($marketNext === null || $marketNext['partial']) {
                continue;
            }

            $row = ['session' => $date, 'next_session' => $marketNext['date'], 'market_pct' => $marketNext['median_pct']];
            foreach (self::DECISIONS as $decision) {
                $group = $bySession[$date][$decision] ?? [];
                usort($group, fn (array $a, array $b): int => [$b['viable'], $b['score'] ?? -1, $a['stock_id']]
                    <=> [$a['viable'], $a['score'] ?? -1, $b['stock_id']]);
                $moves = [];
                foreach (array_slice($group, 0, $perGroup) as $scan) {
                    $first = $this->sliceAfter($bars[$scan['stock_id']] ?? [], $date)[0] ?? null;
                    if ($first !== null) {
                        $moves[] = ForwardPrices::pct($first['close'], $scan['price']);
                    }
                }
                $row[$decision] = ['picks' => count($moves), 'average_pct' => ForwardPrices::average($moves)];
            }
            $history[] = $row;
        }

        return $history;
    }

    /**
     * @param  list<array{date: string, open: float, high: float, low: float, close: float}>  $bars
     * @return list<array{date: string, open: float, high: float, low: float, close: float}>
     */
    private function sliceAfter(array $bars, string $date): array
    {
        return array_values(array_filter($bars, fn (array $bar): bool => $bar['date'] > $date));
    }

    /**
     * @param  array<string, array<string, mixed>>  $market
     * @return array<string, mixed>|null
     */
    private function nextMarketDay(array $market, string $date): ?array
    {
        foreach ($market as $day => $move) {
            if ($day > $date) {
                return ['date' => $day, ...$move];
            }
        }

        return null;
    }
}
