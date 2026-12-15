<?php

declare(strict_types=1);

namespace App\Application\Services\Paper;

use App\Application\Services\BuildStockProfile;
use App\Application\Services\Reports\ForwardPrices;
use App\Domain\Market\Models\AlphaPosition;
use App\Domain\Market\Models\AlphaReview;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\MarketScan;
use App\Domain\Market\Models\Stock;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * One share as the paper desk saw it: what every paper account did with it, how each model's
 * view of it changed, how it traded against the market since the first paper buy, its risk, and
 * the honest range of what it has done over the next weeks in its own history.
 *
 * "What's working" and "what's not" are facts with their source, not opinions: each line names
 * the measurement behind it, so the reader can weigh it. The forward ranges are the share's own
 * past (every overlapping window), not a forecast.
 */
final readonly class PaperStockReport
{
    public const int CHART_BARS = 260;

    public const int HISTORY_BARS = 1500;

    public const array HORIZONS = [5 => '1 week', 20 => '1 month', 60 => '3 months'];

    public function __construct(
        private PaperDesk $desk,
        private ForwardPrices $prices,
        private PaperAnalytics $stats,
        private BuildStockProfile $profiles,
    ) {}

    /**
     * @return array<string, mixed>|null Null when the share is unknown.
     */
    public function build(string $symbol, float $capital, ?Exchange $exchange, string $fill): ?array
    {
        $stock = Stock::query()->where('symbol', strtoupper($symbol))->first();
        if ($stock === null) {
            return null;
        }

        $bars = $this->bars($stock->id);
        $paper = $this->paper($stock->symbol, $capital, $exchange, $fill);
        $firstBuy = $paper['first_buy'];
        $last = $bars === [] ? null : $bars[count($bars) - 1];

        $market = $this->prices->marketDays(date('Y-m-d', (int) strtotime(($bars[max(0, count($bars) - self::CHART_BARS)]['date'] ?? date('Y-m-d')).' -1 day')));
        $technicals = $this->technicals($bars);
        $risk = $this->risk($bars, $market, $paper['position']['value'] ?? 0.0);
        $models = $this->models($stock->symbol);
        $alpha = $this->alpha($stock->symbol);
        $scan = MarketScan::query()->where('stock_id', $stock->id)->orderByDesc('scanned_on')->first();
        $profile = $this->profile($stock);
        $trades = $this->tradeAnalytics($paper['trades'], $bars, $market);
        $relative = $firstBuy === null ? [] : $this->relative($bars, $market, $firstBuy);
        $prospects = $this->prospects($bars);

        [$working, $notWorking] = $this->evidence($paper, $technicals, $risk, $models, $relative, $trades, $scan, $profile, $prospects);

        return [
            'symbol' => $stock->symbol,
            'name' => $stock->name,
            'sector' => $stock->sector,
            'stock_id' => $stock->id,
            'as_of' => $last['date'] ?? null,
            'last_close' => $last['close'] ?? null,
            'change_pct' => count($bars) > 1 ? round(($bars[count($bars) - 1]['close'] / $bars[count($bars) - 2]['close'] - 1) * 100, 2) : null,
            'capital' => round($capital, 2),
            'fill' => $fill,
            'paper' => $paper,
            'trade_analytics' => $trades,
            'relative' => $relative,
            'technicals' => $technicals,
            'risk' => $risk,
            'models' => $models,
            'alpha' => $alpha,
            'scan' => $scan === null ? null : [
                'scanned_on' => $scan->scanned_on->toDateString(),
                'decision' => $scan->decision?->value,
                'rationale' => $scan->decision_rationale,
                'setup_score' => $scan->setup_score,
                'bias' => $scan->bias?->value,
                'structure' => $scan->structure,
                'last_event' => $scan->last_event,
                'range_zone' => $scan->range_zone,
                'warnings' => $scan->warnings,
                'outlook' => array_map(fn (array $o): array => array_diff_key($o, ['base_rates' => 1]), $scan->outlook),
                'levels' => $scan->levels,
                'plans' => $scan->plans,
            ],
            'profile' => $profile === null ? null : [
                'trend' => $profile['trend'] ?? null,
                'read' => isset($profile['read']) && is_array($profile['read']) ? array_diff_key($profile['read'], ['hits' => 1]) + ['hits' => array_slice(is_array($profile['read']['hits'] ?? null) ? $profile['read']['hits'] : [], 0, 6)] : null,
                'quick_trend' => isset($profile['quick_trend']) && is_array($profile['quick_trend'])
                    ? array_intersect_key($profile['quick_trend'], ['state' => 1, 'headline' => 1, 'probability' => 1, 'trade' => 1])
                    : null,
                'performance' => $profile['performance'] ?? [],
                'liquidity' => $profile['liquidity'] ?? null,
            ],
            'prospects' => $prospects,
            'working' => $working,
            'not_working' => $notWorking,
            'balance' => $this->balance($working, $notWorking),
            'bars' => array_slice($bars, -self::CHART_BARS),
        ];
    }

    /**
     * Every paper account's dealings with this share.
     *
     * @return array<string, mixed>
     */
    private function paper(string $symbol, float $capital, ?Exchange $exchange, string $fill): array
    {
        $accounts = [];
        $ledger = [];
        $pending = [];
        $trades = [];
        $position = ['qty' => 0, 'cost' => 0.0, 'value' => 0.0, 'pnl' => 0.0];
        $realised = 0.0;
        $fees = 0.0;
        $firstBuy = null;

        foreach (PaperDesk::KEYS as $key) {
            $account = $this->desk->account($key, $capital, $exchange, $fill);
            if ($account === null) {
                continue;
            }
            $holding = self::first($account['holdings'], 'symbol', $symbol);
            $closed = array_values(array_filter($account['closed'], fn (array $t): bool => $t['symbol'] === $symbol));
            $orders = array_values(array_filter($account['ledger'], fn (array $l): bool => $l['symbol'] === $symbol));
            $waiting = array_values(array_filter($account['pending'], fn (array $p): bool => $p['symbol'] === $symbol));
            $pnl = (float) ($holding['pnl'] ?? 0) + array_sum(array_column($closed, 'pnl'));

            foreach ($orders as $order) {
                $ledger[] = $order + ['account' => $key, 'account_title' => $account['meta']['title']];
                $fees += (float) $order['fees'] + (float) $order['tax'];
                if ($order['side'] === 'buy' && ($firstBuy === null || $order['date'] < $firstBuy)) {
                    $firstBuy = $order['date'];
                }
            }
            foreach ($waiting as $p) {
                $pending[] = $p + ['account' => $key, 'account_title' => $account['meta']['title']];
            }
            foreach ($closed as $t) {
                $trades[] = ['account' => $key, 'open' => false] + $t;
                $realised += (float) $t['pnl'];
            }
            if ($holding !== null) {
                $trades[] = ['account' => $key, 'open' => true, 'closed_on' => null, 'exit_price' => null, 'pnl_pct' => $holding['pnl_pct'],
                    'opened_on' => $holding['opened_on'], 'entry_price' => $holding['average_cost'], 'qty' => $holding['qty'], 'pnl' => $holding['pnl'],
                    'days_held' => $holding['days_held'], 'reason' => $holding['reason']];
                $position['qty'] += (int) $holding['qty'];
                $position['cost'] += (float) $holding['cost'];
                $position['value'] += (float) $holding['value'];
                $position['pnl'] += (float) $holding['pnl'];
            }

            $status = $holding !== null ? 'holding' : ($waiting !== [] ? 'pending' : ($closed !== [] ? 'closed' : 'never'));
            $accounts[] = [
                'key' => $key,
                'meta' => $account['meta'],
                'status' => $status,
                'qty' => $holding['qty'] ?? 0,
                'average_cost' => $holding['average_cost'] ?? null,
                'price' => $holding['price'] ?? null,
                'value' => $holding['value'] ?? null,
                'weight_pct' => $holding['weight_pct'] ?? null,
                'opened_on' => $holding['opened_on'] ?? null,
                'days_held' => $holding['days_held'] ?? null,
                'pnl' => round($pnl, 2),
                'pnl_pct' => $holding['pnl_pct'] ?? ($closed[0]['pnl_pct'] ?? null),
                'pts' => round($pnl / max((float) $account['capital'], 1) * 100, 3),
                'closed_trades' => count($closed),
                'why_bought' => $holding['reason'] ?? ($orders === [] ? null : self::first($orders, 'side', 'buy')['note'] ?? null),
                'why_sold' => $closed[0]['reason'] ?? null,
                'pending' => $waiting,
                'account_return_pct' => $account['summary']['return_pct'],
            ];
        }
        usort($ledger, fn (array $a, array $b): int => [$b['date'], $a['account']] <=> [$a['date'], $b['account']]);

        $holdingCount = count(array_filter($accounts, fn (array $a): bool => $a['status'] === 'holding'));

        return [
            'traded' => $ledger !== [],
            'first_buy' => $firstBuy,
            'holding_accounts' => $holdingCount,
            'accounts' => $accounts,
            'position' => $position['qty'] > 0 ? [
                'qty' => $position['qty'],
                'cost' => round($position['cost'], 2),
                'value' => round($position['value'], 2),
                'average_cost' => round($position['cost'] / $position['qty'], 2),
                'pnl' => round($position['pnl'], 2),
                'pnl_pct' => $position['cost'] > 0 ? round(($position['value'] / $position['cost'] - 1) * 100, 2) : null,
            ] : null,
            'realised_pnl' => round($realised, 2),
            'total_pnl' => round($realised + $position['pnl'], 2),
            'costs_paid' => round($fees, 2),
            'trades' => $trades,
            'ledger' => $ledger,
            'pending' => $pending,
        ];
    }

    /**
     * @return list<array{date: string, open: float, high: float, low: float, close: float, volume: float}>
     */
    private function bars(int $stockId): array
    {
        $rows = DB::table('price_bars')
            ->selectRaw("(bar_time at time zone 'UTC')::date::text as d, open, high, low, close, coalesce(volume, 0) as volume")
            ->where('stock_id', $stockId)
            ->where('timeframe', '1D')
            ->where('close', '>', 0)
            ->orderByDesc('bar_time')
            ->limit(self::HISTORY_BARS)
            ->get();

        $bars = [];
        foreach ($rows->reverse() as $row) {
            $bars[] = ['date' => (string) $row->d, 'open' => (float) $row->open, 'high' => (float) $row->high, 'low' => (float) $row->low, 'close' => (float) $row->close, 'volume' => (float) $row->volume];
        }

        return $bars;
    }

    /**
     * Trend, momentum and range, measured on the daily closes.
     *
     * @param  list<array{date: string, open: float, high: float, low: float, close: float, volume: float}>  $bars
     * @return array<string, mixed>
     */
    private function technicals(array $bars): array
    {
        $closes = array_column($bars, 'close');
        $n = count($closes);
        if ($n < 2) {
            return ['available' => false];
        }
        $last = $closes[$n - 1];
        $year = array_slice($bars, -240);
        $high = max([...array_column($year, 'high'), $last]);
        $low = min([...array_column($year, 'low'), $last]);
        $ret = fn (int $s): ?float => $n > $s ? round(($last / $closes[$n - 1 - $s] - 1) * 100, 2) : null;
        $ema = fn (int $p): ?float => $n >= $p ? round($this->ema($closes, $p), 2) : null;
        $volumes = array_column(array_slice($bars, -20), 'volume');
        $volume5 = array_column(array_slice($bars, -5), 'volume');

        return [
            'available' => true,
            'close' => $last,
            'ema21' => $ema(21),
            'ema50' => $ema(50),
            'ema200' => $ema(200),
            'rsi14' => $n > 15 ? round($this->rsi($closes, 14), 1) : null,
            'atr14' => $n > 15 ? round($this->atr(array_slice($bars, -60), 14), 2) : null,
            'atr_pct' => $n > 15 ? round($this->atr(array_slice($bars, -60), 14) / $last * 100, 2) : null,
            'high_52w' => $high,
            'low_52w' => $low,
            'range_position_pct' => $high > $low ? round(($last - $low) / ($high - $low) * 100, 1) : null,
            'from_high_pct' => round(($last / $high - 1) * 100, 2),
            'returns' => [
                ['label' => '1 week', 'pct' => $ret(5)],
                ['label' => '1 month', 'pct' => $ret(20)],
                ['label' => '3 months', 'pct' => $ret(60)],
                ['label' => '6 months', 'pct' => $ret(120)],
                ['label' => '1 year', 'pct' => $ret(240)],
            ],
            'average_volume_20' => round($this->stats->mean($volumes), 0),
            'average_turnover_20' => round($this->stats->mean(array_map(fn (array $b): float => $b['close'] * $b['volume'], array_slice($bars, -20))), 0),
            'volume_ratio' => $this->stats->mean($volumes) > 0 ? round($this->stats->mean($volume5) / $this->stats->mean($volumes), 2) : null,
        ];
    }

    /**
     * Risk of the share itself and of the paper position in it.
     *
     * @param  list<array{date: string, open: float, high: float, low: float, close: float, volume: float}>  $bars
     * @param  array<string, array<string, mixed>>  $market
     * @return array<string, mixed>
     */
    private function risk(array $bars, array $market, float $positionValue): array
    {
        $recent = array_slice($bars, -121);
        $r = [];
        $m = [];
        for ($i = 1; $i < count($recent); $i++) {
            $ret = $recent[$i]['close'] / $recent[$i - 1]['close'] - 1;
            if (abs($ret) >= 0.5) {
                continue;
            }
            $day = $market[$recent[$i]['date']] ?? null;
            if ($day !== null && ! $day['partial']) {
                $r[] = $ret;
                $m[] = (float) $day['average_pct'] / 100;
            }
        }
        $all = [];
        for ($i = 1; $i < count($recent); $i++) {
            $all[] = $recent[$i]['close'] / $recent[$i - 1]['close'] - 1;
        }
        sort($all);
        $var = $all === [] ? null : $all[(int) floor(count($all) * 0.05)];
        $sd = $this->stats->sd($all);
        $dd = $this->stats->drawdowns(array_column(array_slice($bars, -240), 'close'));
        $avgVolume = $this->stats->mean(array_column(array_slice($bars, -20), 'volume'));
        $lastClose = $bars === [] ? 0.0 : $bars[count($bars) - 1]['close'];
        $sharesHeld = $lastClose > 0 ? $positionValue / $lastClose : 0.0;
        $zeroDays = count(array_filter(array_slice($bars, -60), fn (array $b): bool => $b['volume'] <= 0));

        return [
            'sessions' => count($all),
            'volatility_pct' => $sd === null ? null : round($sd * sqrt(PaperAnalytics::SESSIONS_A_YEAR) * 100, 1),
            'beta' => ($b = $this->stats->beta($r, $m)) === null ? null : round($b, 2),
            'correlation' => ($c = $this->stats->correlation($r, $m)) === null ? null : round($c, 2),
            'var95_pct' => $var === null ? null : round($var * 100, 2),
            'var95_npr' => $var === null || $positionValue <= 0 ? null : round($var * $positionValue, 0),
            'max_drawdown_1y_pct' => $dd['max_pct'],
            'from_peak_pct' => $dd['current_pct'],
            // Selling no more than a tenth of a normal day's volume, so the exit does not move the price.
            'days_to_exit' => $avgVolume > 0 && $sharesHeld > 0 ? round($sharesHeld / ($avgVolume * 0.1), 1) : null,
            'no_trade_days_60' => $zeroDays,
        ];
    }

    /**
     * The quant model's percentile and each style's score on every stored report, and today's
     * rule checks.
     *
     * @return array<string, mixed>
     */
    private function models(string $symbol): array
    {
        $rows = DB::select(<<<'SQL'
            select as_of::text as d,
                   (payload->'quant'->'scores'->>?)::float as quant,
                   (select (r->'scores')::text from jsonb_array_elements(coalesce(payload->'styles'->'rows', '[]'::jsonb)) r where r->>'symbol' = ? limit 1) as styles,
                   (select p::text from jsonb_array_elements(coalesce(payload->'quant'->'picks', '[]'::jsonb)) p where p->>'symbol' = ? limit 1) as pick,
                   (select jsonb_object_agg(s->>'key', f)::text
                      from jsonb_array_elements(coalesce(payload->'styles'->'styles', '[]'::jsonb)) s,
                           jsonb_array_elements(coalesce(s->'fits', '[]'::jsonb)) f
                     where f->>'symbol' = ?) as fits
            from strategy_reports
            order by as_of
            SQL, [$symbol, $symbol, $symbol, $symbol]);

        $history = [];
        $latest = null;
        foreach ($rows as $row) {
            $styles = json_decode((string) ($row->styles ?? 'null'), true);
            $rowFits = json_decode((string) ($row->fits ?? 'null'), true);
            $point = ['date' => (string) $row->d, 'quant' => $row->quant === null ? null : round((float) $row->quant, 1)];
            foreach (array_keys(StyleSource::STYLES) as $style) {
                $fitScore = is_array($rowFits) ? ($rowFits[$style]['score_pct'] ?? null) : null;
                $point[$style] = is_array($styles) && is_numeric($styles[$style] ?? null)
                    ? (float) $styles[$style]
                    : (is_numeric($fitScore) ? (float) $fitScore : null);
            }
            $history[] = $point;
            $latest = $row;
        }

        $fits = $latest === null ? [] : json_decode((string) ($latest->fits ?? 'null'), true);
        $pick = $latest === null ? null : json_decode((string) ($latest->pick ?? 'null'), true);
        $now = $history === [] ? null : $history[count($history) - 1];
        $styles = [];
        foreach (StyleSource::STYLES as $key => [$investor, $idea]) {
            $fit = is_array($fits) && is_array($fits[$key] ?? null) ? $fits[$key] : null;
            $styles[] = [
                'key' => $key,
                'account' => "style-{$key}",
                'investor' => $investor,
                'idea' => $idea,
                'score_pct' => $now[$key] ?? null,
                'first_score_pct' => $history[0][$key] ?? null,
                'checks' => is_array($fit['checks'] ?? null) ? $fit['checks'] : [],
                'in_list' => $fit !== null,
            ];
        }

        return [
            'history' => $history,
            'quant' => [
                'percentile' => $now['quant'] ?? null,
                'first_percentile' => $history[0]['quant'] ?? null,
                'rank' => is_array($pick) ? ($pick['rank'] ?? null) : null,
                'reasons' => is_array($pick) && is_array($pick['reasons'] ?? null) ? $pick['reasons'] : [],
            ],
            'styles' => $styles,
        ];
    }

    /**
     * The alpha portfolio's own positions in this share, with the live stop from the newest review.
     *
     * @return list<array<string, mixed>>
     */
    private function alpha(string $symbol): array
    {
        $latest = AlphaReview::query()->orderByDesc('as_of')->first();
        $holdings = $latest !== null && is_array($latest->payload['holdings'] ?? null) ? $latest->payload['holdings'] : [];
        $live = self::first($holdings, 'symbol', $symbol);

        return array_values(AlphaPosition::query()->where('symbol', $symbol)->orderByDesc('opened_on')->get()->map(fn (AlphaPosition $p): array => [
            'id' => $p->id,
            'opened_on' => $p->opened_on->toDateString(),
            'entry_price' => $p->entry_price,
            'entry_rank' => $p->entry_rank,
            'entry_why' => $p->entry_why,
            'closed_on' => $p->closed_on?->toDateString(),
            'exit_price' => $p->exit_price,
            'exit_code' => $p->exit_code,
            'exit_why' => $p->exit_why,
            'stop_price' => $p->closed_on === null && is_array($live) ? ($live['stop_price'] ?? null) : null,
            'trail_price' => $p->closed_on === null && is_array($live) ? ($live['trail_price'] ?? null) : null,
            'term_ends_on' => $p->closed_on === null && is_array($live) ? ($live['term_ends_on'] ?? null) : null,
        ])->all());
    }

    /**
     * @param  array<array-key, mixed>  $rows
     * @return array<string, mixed>|null
     */
    private static function first(array $rows, string $field, mixed $value): ?array
    {
        foreach ($rows as $row) {
            if (is_array($row) && ($row[$field] ?? null) === $value) {
                return $row;
            }
        }

        return null;
    }

    /**
     * @return array<string, mixed>|null
     */
    private function profile(Stock $stock): ?array
    {
        try {
            return ($this->profiles)($stock);
        } catch (Throwable) {
            // The engine being down must not take the paper report with it.
            return null;
        }
    }

    /**
     * For each paper trade: the best and worst it got while held (MFE / MAE), and the share
     * against the market over the same days.
     *
     * @param  list<array<string, mixed>>  $trades
     * @param  list<array{date: string, open: float, high: float, low: float, close: float, volume: float}>  $bars
     * @param  array<string, array<string, mixed>>  $market
     * @return list<array<string, mixed>>
     */
    private function tradeAnalytics(array $trades, array $bars, array $market): array
    {
        $out = [];
        foreach ($trades as $t) {
            $from = (string) $t['opened_on'];
            $to = $t['closed_on'] === null ? null : (string) $t['closed_on'];
            $entry = (float) $t['entry_price'];
            $window = array_values(array_filter($bars, fn (array $b): bool => $b['date'] >= $from && ($to === null || $b['date'] <= $to)));
            if ($window === [] || $entry <= 0) {
                continue;
            }
            $end = $to === null ? $window[count($window) - 1]['close'] : (float) $t['exit_price'];
            $mkt = 1.0;
            foreach ($market as $date => $day) {
                if ($date > $from && ($to === null || $date <= $to) && ! $day['partial']) {
                    $mkt *= 1 + (float) $day['average_pct'] / 100;
                }
            }
            $move = ($end / $entry - 1) * 100;
            $out[] = [
                'account' => $t['account'],
                'open' => $t['open'],
                'opened_on' => $from,
                'closed_on' => $to,
                'days_held' => $t['days_held'],
                'entry_price' => round($entry, 2),
                'last_price' => round($end, 2),
                'move_pct' => round($move, 2),
                'market_pct' => round(($mkt - 1) * 100, 2),
                'excess_pct' => round($move - ($mkt - 1) * 100, 2),
                'mfe_pct' => round((max(array_column($window, 'high')) / $entry - 1) * 100, 2),
                'mae_pct' => round((min(array_column($window, 'low')) / $entry - 1) * 100, 2),
                'pnl' => $t['pnl'],
                'pnl_pct' => $t['pnl_pct'],
            ];
        }

        return $out;
    }

    /**
     * The share and the whole market rebased to 100 from the session before the first paper buy.
     *
     * @param  list<array{date: string, open: float, high: float, low: float, close: float, volume: float}>  $bars
     * @param  array<string, array<string, mixed>>  $market
     * @return list<array{date: string, stock: float, market: float}>
     */
    private function relative(array $bars, array $market, string $firstBuy): array
    {
        $base = null;
        $out = [];
        $mkt = 100.0;
        foreach ($bars as $bar) {
            if ($bar['date'] < $firstBuy) {
                $base = $bar['close'];

                continue;
            }
            $base ??= $bar['open'];
            if (isset($market[$bar['date']]) && ! $market[$bar['date']]['partial'] && $out !== []) {
                $mkt *= 1 + (float) $market[$bar['date']]['average_pct'] / 100;
            }
            if ($out === []) {
                $out[] = ['date' => $bar['date'], 'stock' => round($bar['close'] / $base * 100, 2), 'market' => 100.0];

                continue;
            }
            $out[] = ['date' => $bar['date'], 'stock' => round($bar['close'] / $base * 100, 2), 'market' => round($mkt, 2)];
        }

        return $out;
    }

    /**
     * What the share did over the following week, month and quarter, across every overlapping
     * window of its own history: how often it rose, the middle outcome and the bad and good tenth.
     * Applied to today's close, these give a bear, base and bull range: a description of the
     * past, not a forecast.
     *
     * @param  list<array{date: string, open: float, high: float, low: float, close: float, volume: float}>  $bars
     * @return array<string, mixed>
     */
    private function prospects(array $bars): array
    {
        $closes = array_column($bars, 'close');
        $n = count($closes);
        $last = $n > 0 ? $closes[$n - 1] : 0.0;
        $horizons = [];
        foreach (self::HORIZONS as $h => $label) {
            $moves = [];
            for ($i = 0; $i + $h < $n; $i++) {
                $move = $closes[$i + $h] / $closes[$i] - 1;
                if (abs($move) < 1.5) {
                    $moves[] = $move;
                }
            }
            if (count($moves) < 30) {
                $horizons[] = ['sessions' => $h, 'label' => $label, 'windows' => count($moves), 'enough' => false];

                continue;
            }
            sort($moves);
            $q = fn (float $p): float => $moves[(int) floor($p * (count($moves) - 1))];
            $horizons[] = [
                'sessions' => $h,
                'label' => $label,
                'windows' => count($moves),
                'enough' => true,
                'up_pct' => round(count(array_filter($moves, fn (float $m): bool => $m > 0)) / count($moves) * 100, 1),
                'p10_pct' => round($q(0.1) * 100, 2),
                'p25_pct' => round($q(0.25) * 100, 2),
                'median_pct' => round($q(0.5) * 100, 2),
                'p75_pct' => round($q(0.75) * 100, 2),
                'p90_pct' => round($q(0.9) * 100, 2),
                'bear_price' => round($last * (1 + $q(0.1)), 2),
                'base_price' => round($last * (1 + $q(0.5)), 2),
                'bull_price' => round($last * (1 + $q(0.9)), 2),
            ];
        }

        return [
            'from' => $bars[0]['date'] ?? null,
            'sessions' => $n,
            'horizons' => $horizons,
            'note' => 'Every overlapping window of this share\'s own daily history, before costs. A range of what has happened, not a prediction.',
        ];
    }

    /**
     * The facts for and against, each with where it comes from.
     *
     * @param  array<string, mixed>  $paper
     * @param  array<string, mixed>  $technicals
     * @param  array<string, mixed>  $risk
     * @param  array<string, mixed>  $models
     * @param  list<array<string, mixed>>  $relative
     * @param  list<array<string, mixed>>  $trades
     * @param  array<string, mixed>|null  $profile
     * @param  array<string, mixed>  $prospects
     * @return array{0: list<array{text: string, source: string}>, 1: list<array{text: string, source: string}>}
     */
    private function evidence(array $paper, array $technicals, array $risk, array $models, array $relative, array $trades, ?MarketScan $scan, ?array $profile, array $prospects): array
    {
        $good = [];
        $bad = [];
        $add = function (bool $positive, string $text, string $source) use (&$good, &$bad): void {
            if ($positive) {
                $good[] = ['text' => $text, 'source' => $source];
            } else {
                $bad[] = ['text' => $text, 'source' => $source];
            }
        };

        // Paper record.
        if ($paper['traded']) {
            $pnl = (float) $paper['total_pnl'];
            $add($pnl >= 0, sprintf('Paper accounts are %s NPR %s on it after costs.', $pnl >= 0 ? 'up' : 'down', number_format(abs($pnl))), 'Paper record');
        }
        if ($relative !== []) {
            $end = $relative[count($relative) - 1];
            $gap = $end['stock'] - $end['market'];
            $add($gap >= 0, sprintf('%s the whole market by %.2f pts since the first paper buy.', $gap >= 0 ? 'Ahead of' : 'Behind', abs($gap)), 'Relative strength');
        }
        foreach ($trades as $t) {
            if ($t['open'] && $t['mfe_pct'] > 3 && $t['move_pct'] < $t['mfe_pct'] / 3) {
                $add(false, sprintf('Gave back most of a %.1f%% gain in the %s account (now %+.1f%%).', $t['mfe_pct'], $t['account'], $t['move_pct']), 'Trade path');
                break;
            }
        }

        // Models.
        $q = $models['quant'];
        if ($q['percentile'] !== null) {
            $add($q['percentile'] >= 80, sprintf('Quant model ranks it in the %s (percentile %.0f).', $q['percentile'] >= 80 ? 'top fifth of the market' : ($q['percentile'] >= 50 ? 'upper half' : 'lower half'), $q['percentile']), 'Quant model');
            if ($q['first_percentile'] !== null && abs($q['percentile'] - $q['first_percentile']) >= 10) {
                $add($q['percentile'] > $q['first_percentile'], sprintf('Its quant percentile moved from %.0f to %.0f over the stored reports.', $q['first_percentile'], $q['percentile']), 'Quant model');
            }
        }
        foreach ($models['styles'] as $s) {
            if ($s['score_pct'] === null) {
                continue;
            }
            if ($s['score_pct'] >= 80) {
                $add(true, sprintf('Fits the %s rules (%.0f%%).', $s['investor'], $s['score_pct']), 'Investor styles');
            }
            $failed = array_values(array_filter($s['checks'], fn ($c): bool => is_array($c) && ($c['passed'] ?? null) === false));
            if ($s['score_pct'] >= 60 && $failed !== []) {
                $add(false, sprintf('Misses %s for %s: %s.', count($failed) === 1 ? 'one rule' : count($failed).' rules', $s['investor'], implode(', ', array_map(fn (array $c): string => (string) ($c['label'] ?? ''), array_slice($failed, 0, 3)))), 'Investor styles');
            }
        }

        // Price.
        if ($technicals['available'] ?? false) {
            $close = (float) $technicals['close'];
            if ($technicals['ema200'] !== null) {
                $add($close >= $technicals['ema200'], sprintf('Price is %s its 200-day average (%.2f): the long trend is %s.', $close >= $technicals['ema200'] ? 'above' : 'below', $technicals['ema200'], $close >= $technicals['ema200'] ? 'up' : 'down'), 'Trend');
            }
            if ($technicals['ema50'] !== null) {
                $add($close >= $technicals['ema50'], sprintf('Price is %s its 50-day average (%.2f).', $close >= $technicals['ema50'] ? 'above' : 'below', $technicals['ema50']), 'Trend');
            }
            $rsi = $technicals['rsi14'];
            if ($rsi !== null && ($rsi >= 70 || $rsi <= 30)) {
                $add($rsi <= 30, sprintf('RSI %.0f: %s.', $rsi, $rsi >= 70 ? 'overbought, so a pause or pullback is common from here' : 'oversold, where bounces are common but not certain'), 'Momentum');
            }
            if (($technicals['range_position_pct'] ?? null) !== null && $technicals['range_position_pct'] >= 85) {
                $add(true, sprintf('Near its 52-week high (%.1f%% below it): strength.', abs((float) $technicals['from_high_pct'])), '52-week range');
            } elseif (($technicals['range_position_pct'] ?? null) !== null && $technicals['range_position_pct'] <= 15) {
                $add(false, sprintf('Near its 52-week low, %.1f%% below the high.', abs((float) $technicals['from_high_pct'])), '52-week range');
            }
            if (($technicals['volume_ratio'] ?? null) !== null && $technicals['volume_ratio'] >= 1.5) {
                $add(($technicals['returns'][0]['pct'] ?? 0) >= 0, sprintf('Volume is %.1f× its 20-day average this week.', $technicals['volume_ratio']), 'Volume');
            }
        }

        // Risk and liquidity.
        if (($risk['no_trade_days_60'] ?? 0) >= 5) {
            $add(false, sprintf('Did not trade on %d of the last 60 sessions: exits can be slow.', $risk['no_trade_days_60']), 'Liquidity');
        }
        if (($risk['days_to_exit'] ?? null) !== null && $risk['days_to_exit'] > 3) {
            $add(false, sprintf('The paper position is %.1f days of a tenth of normal volume: a real exit would take time.', $risk['days_to_exit']), 'Liquidity');
        }
        if (($risk['beta'] ?? null) !== null && $risk['beta'] > 1.3) {
            $add(false, sprintf('Beta %.2f: it swings harder than the market both ways.', $risk['beta']), 'Risk');
        }

        // Scanner and engine.
        if ($scan !== null && $scan->decision !== null) {
            $decision = $scan->decision->value;
            if (in_array($decision, ['buy', 'avoid', 'sell'], true)) {
                $add($decision === 'buy', sprintf('Scanner says %s (setup score %d): %s', strtoupper($decision), (int) $scan->setup_score, rtrim((string) $scan->decision_rationale, '.').'.'), 'Scanner '.$scan->scanned_on->toDateString());
            }
        }
        $read = is_array($profile['read'] ?? null) ? $profile['read'] : null;
        if ($read !== null && is_string($read['headline'] ?? null) && in_array($read['verdict'] ?? null, ['opportunity', 'trap', 'avoid', 'caution'], true)) {
            $add($read['verdict'] === 'opportunity', (string) $read['headline'], 'Pattern read');
        }
        $month = self::first($prospects['horizons'], 'sessions', 20);
        if (is_array($month) && $month['enough']) {
            $add($month['up_pct'] >= 50, sprintf('In its own history it rose over a month %.0f%% of the time (middle outcome %+.1f%%).', $month['up_pct'], $month['median_pct']), 'History');
        }

        return [$good, $bad];
    }

    /**
     * @param  list<array<string, string>>  $working
     * @param  list<array<string, string>>  $notWorking
     * @return array{label: string, tone: string, for: int, against: int}
     */
    private function balance(array $working, array $notWorking): array
    {
        $for = count($working);
        $against = count($notWorking);
        $label = match (true) {
            $for >= $against * 2 && $for >= 3 => 'Evidence leans positive',
            $against >= $for * 2 && $against >= 3 => 'Evidence leans negative',
            default => 'Evidence is mixed',
        };

        return ['label' => $label, 'tone' => str_contains($label, 'positive') ? 'good' : (str_contains($label, 'negative') ? 'bad' : 'neutral'), 'for' => $for, 'against' => $against];
    }

    /**
     * @param  list<float>  $values
     */
    private function ema(array $values, int $period): float
    {
        $k = 2 / ($period + 1);
        $ema = array_sum(array_slice($values, 0, $period)) / $period;
        foreach (array_slice($values, $period) as $v) {
            $ema = $v * $k + $ema * (1 - $k);
        }

        return $ema;
    }

    /**
     * Wilder's RSI.
     *
     * @param  list<float>  $closes
     */
    private function rsi(array $closes, int $period): float
    {
        $gain = 0.0;
        $loss = 0.0;
        for ($i = 1; $i <= $period; $i++) {
            $d = $closes[$i] - $closes[$i - 1];
            $gain += max($d, 0);
            $loss += max(-$d, 0);
        }
        $gain /= $period;
        $loss /= $period;
        for ($i = $period + 1; $i < count($closes); $i++) {
            $d = $closes[$i] - $closes[$i - 1];
            $gain = ($gain * ($period - 1) + max($d, 0)) / $period;
            $loss = ($loss * ($period - 1) + max(-$d, 0)) / $period;
        }

        return $loss == 0.0 ? 100.0 : 100 - 100 / (1 + $gain / $loss);
    }

    /**
     * @param  list<array{date: string, open: float, high: float, low: float, close: float, volume: float}>  $bars
     */
    private function atr(array $bars, int $period): float
    {
        $tr = [];
        for ($i = 1; $i < count($bars); $i++) {
            $prev = $bars[$i - 1]['close'];
            $tr[] = max($bars[$i]['high'] - $bars[$i]['low'], abs($bars[$i]['high'] - $prev), abs($bars[$i]['low'] - $prev));
        }

        return $this->stats->mean(array_slice($tr, -$period));
    }
}
