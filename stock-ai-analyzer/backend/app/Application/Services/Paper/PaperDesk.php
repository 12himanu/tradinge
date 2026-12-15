<?php

declare(strict_types=1);

namespace App\Application\Services\Paper;

use App\Application\Services\NepseIndex;
use App\Application\Services\Reports\ForwardPrices;
use App\Domain\Market\Models\Exchange;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * Every model the app runs, each as a paper account under the same money rules, and the
 * comparison between them: which is ahead, by how much, at what risk, and whether it is too
 * early to tell.
 *
 * Results are cached until the data changes (a new price bar, strategies report or alpha review),
 * so the desk is computed once an evening rather than on every page view.
 */
final class PaperDesk
{
    /** @var list<string> */
    public const array KEYS = ['alpha', 'quant', 'style-buffett', 'style-graham', 'style-templeton', 'style-simons', 'style-momentum'];

    private ?StrategySnapshots $snapshots = null;

    /** @var array{market: array<string, array<string, mixed>>, sessions: list<string>, index: array<string, float>}|null */
    private ?array $context = null;

    public function __construct(
        private readonly PaperBroker $broker,
        private readonly PaperAnalytics $analytics,
        private readonly ForwardPrices $prices,
        private readonly NepseIndex $index,
    ) {}

    public function has(string $key): bool
    {
        return in_array($key, self::KEYS, true);
    }

    /**
     * One account in full: trades, holdings, curve and analytics. Null before its model's first
     * rebalance.
     *
     * @return array<string, mixed>|null
     */
    public function account(string $key, float $capital, ?Exchange $exchange, string $fill = PaperBroker::NEXT_OPEN): ?array
    {
        $cacheKey = implode(':', ['paper', $key, round($capital, 2), $fill, $exchange === null ? 0 : $exchange->id, $this->stamp($exchange)]);

        return Cache::remember($cacheKey, now()->addDay(), function () use ($key, $capital, $exchange, $fill): ?array {
            $context = $this->context();
            $result = $this->broker->run($this->source($key), $capital, $exchange, $context['market'], $context['index'], $fill);

            return $result === null ? null : $result + ['analytics' => $this->analytics->analyse($result)];
        });
    }

    /**
     * Every account side by side.
     *
     * @return array<string, mixed>
     */
    public function leaderboard(float $capital, ?Exchange $exchange, string $fill = PaperBroker::NEXT_OPEN): array
    {
        $accounts = [];
        foreach (self::KEYS as $key) {
            $account = $this->account($key, $capital, $exchange, $fill);
            if ($account !== null) {
                $accounts[$key] = $account;
            }
        }

        $rows = [];
        foreach ($accounts as $key => $account) {
            $a = $account['analytics'];
            $rows[] = [
                'key' => $key,
                'meta' => $account['meta'],
                'started_on' => $account['started_on'],
                'as_of' => $account['as_of'],
                'summary' => $account['summary'],
                'holdings' => count($account['holdings']),
                'pending' => count($account['pending']),
                'readiness' => $a['readiness'],
                'sessions' => $a['sessions'],
                'return' => $a['return'],
                'risk' => $a['risk'],
                'vs_market' => $a['vs_market'],
                'trades' => array_diff_key($a['trades'], ['best' => 1, 'worst' => 1]),
                'activity' => $a['activity'],
                'spark' => array_map(fn (array $c): array => ['date' => $c['date'], 'equity' => $c['equity']], $account['curve']),
            ];
        }

        return [
            'capital' => round($capital, 2),
            'fill' => $fill,
            'as_of' => $rows === [] ? null : max(array_column($rows, 'as_of')),
            'fee_note' => $accounts === [] ? null : reset($accounts)['fee_note'],
            'accounts' => $rows,
            'comparison' => $this->comparison($accounts),
            'correlation' => $this->correlationMatrix($accounts),
            'consensus' => $this->consensus($accounts),
            'method' => 'Each account starts with the same capital on its model\'s first signal and trades forward only: '
                .'decisions after a close fill at the next session\'s open, in whole shares, with the exchange\'s fees and capital gains tax. '
                .'Sharpe and Sortino use a zero risk-free rate and 240 sessions a year.',
        ];
    }

    private function source(string $key): SignalSource
    {
        $snapshots = $this->snapshots ??= new StrategySnapshots;

        return match (true) {
            $key === 'alpha' => new AlphaSource,
            $key === 'quant' => new QuantSource($snapshots, $this->context()['sessions']),
            str_starts_with($key, 'style-') => new StyleSource($snapshots, substr($key, 6)),
            default => throw new \InvalidArgumentException("Unknown paper account {$key}"),
        };
    }

    /**
     * @return array{market: array<string, array<string, mixed>>, sessions: list<string>, index: array<string, float>}
     */
    private function context(): array
    {
        if ($this->context !== null) {
            return $this->context;
        }
        $first = DB::selectOne('select least((select min(as_of) from alpha_reviews), (select min(as_of) from strategy_reports))::text as d');
        $start = is_string($first?->d) ? $first->d : CarbonImmutable::now()->subDays(30)->toDateString();
        $after = CarbonImmutable::parse($start)->subDays(10)->toDateString();

        $market = $this->prices->marketDays($after);
        $sessions = array_map('strval', array_keys(array_filter($market, fn (array $m): bool => ! $m['partial'])));
        sort($sessions);
        $index = [];
        foreach ($this->index->closes(null, CarbonImmutable::parse($after, 'UTC')) as $row) {
            $index[$row['date']] = $row['close'];
        }

        return $this->context = ['market' => $market, 'sessions' => $sessions, 'index' => $index];
    }

    /** Changes whenever anything an account is built from changes. */
    private function stamp(?Exchange $exchange): string
    {
        $row = DB::selectOne(<<<'SQL'
            select (select max(id) from price_bars)::text as bars,
                   (select count(*) || ':' || coalesce(sum(close), 0)::text from price_bars
                     where bar_time >= (select max(bar_time) from price_bars) - interval '3 days') as recent_bars,
                   (select count(*) || ':' || coalesce(max(updated_at)::text, '') from strategy_reports) as strategies,
                   (select count(*) || ':' || coalesce(max(updated_at)::text, '') from alpha_reviews) as reviews,
                   (select count(*) || ':' || coalesce(max(updated_at)::text, '') from alpha_positions) as positions
            SQL);

        $fees = $exchange?->feeSchedules->map(fn ($f): array => [$f->effective_from->toDateString(), $f->schedule])->all();

        return md5(json_encode([(array) $row, $exchange?->fee_schedule, $fees]) ?: '');
    }

    /**
     * Every account rebased to 100 on its own first day, with the market rebased on the earliest.
     *
     * @param  array<string, array<string, mixed>>  $accounts
     * @return list<array<string, float|string|null>>
     */
    private function comparison(array $accounts): array
    {
        $rows = [];
        $marketBase = null;
        $marketFrom = null;
        foreach ($accounts as $key => $account) {
            $curve = $account['curve'];
            $base = (float) $curve[0]['equity'];
            foreach ($curve as $point) {
                $rows[$point['date']][$key] = $base > 0 ? round($point['equity'] / $base * 100, 3) : null;
            }
            if ($marketFrom === null || $curve[0]['date'] < $marketFrom) {
                $marketFrom = $curve[0]['date'];
                $marketBase = $curve;
            }
        }
        if ($marketBase !== null) {
            $first = (float) $marketBase[0]['market'];
            $indexFirst = $marketBase[0]['index'] ?? null;
            foreach ($marketBase as $point) {
                $rows[$point['date']]['market'] = $first > 0 ? round($point['market'] / $first * 100, 3) : null;
                $rows[$point['date']]['index'] = $indexFirst && $point['index'] !== null ? round($point['index'] / $indexFirst * 100, 3) : null;
            }
        }
        ksort($rows);

        $out = [];
        foreach ($rows as $date => $values) {
            $out[] = ['date' => (string) $date] + $values;
        }

        return $out;
    }

    /**
     * Correlation of daily returns between every pair of accounts, on the days both traded.
     *
     * @param  array<string, array<string, mixed>>  $accounts
     * @return array{keys: list<string>, values: list<list<float|null>>}
     */
    private function correlationMatrix(array $accounts): array
    {
        $daily = [];
        foreach ($accounts as $key => $account) {
            foreach ($account['analytics']['daily'] as $d) {
                $daily[$key][$d['date']] = (float) $d['return_pct'];
            }
        }
        $keys = array_keys($accounts);
        $values = [];
        foreach ($keys as $a) {
            $row = [];
            foreach ($keys as $b) {
                $common = array_intersect_key($daily[$a] ?? [], $daily[$b] ?? []);
                $x = array_values($common);
                $y = array_values(array_intersect_key($daily[$b] ?? [], $common));
                $c = $a === $b ? 1.0 : $this->analytics->correlation($x, $y);
                $row[] = $c === null ? null : round($c, 2);
            }
            $values[] = $row;
        }

        return ['keys' => array_map('strval', $keys), 'values' => $values];
    }

    /**
     * Shares that two or more accounts hold right now: where independent methods agree.
     *
     * @param  array<string, array<string, mixed>>  $accounts
     * @return list<array<string, mixed>>
     */
    private function consensus(array $accounts): array
    {
        $by = [];
        foreach ($accounts as $key => $account) {
            foreach ($account['holdings'] as $h) {
                $s = (string) $h['symbol'];
                $by[$s] ??= ['symbol' => $s, 'name' => $h['name'], 'sector' => $h['sector'], 'price' => $h['price'], 'accounts' => [], 'pnl_pct' => []];
                $by[$s]['accounts'][] = (string) $key;
                $by[$s]['pnl_pct'][] = (float) $h['pnl_pct'];
            }
        }
        $rows = [];
        foreach ($by as $row) {
            if (count($row['accounts']) < 2) {
                continue;
            }
            $row['count'] = count($row['accounts']);
            $row['average_pnl_pct'] = round(array_sum($row['pnl_pct']) / count($row['pnl_pct']), 2);
            unset($row['pnl_pct']);
            $rows[] = $row;
        }
        usort($rows, fn (array $a, array $b): int => [$b['count'], $b['average_pnl_pct']] <=> [$a['count'], $a['average_pnl_pct']]);

        return $rows;
    }
}
