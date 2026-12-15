<?php

declare(strict_types=1);

namespace App\Application\Services\Terminal;

use App\Domain\Journal\Enums\TradeSide;
use App\Domain\Journal\Enums\TradeStatus;
use App\Domain\Journal\Models\TradeJournalEntry;
use App\Domain\Terminal\Enums\AlertKind;
use App\Domain\Terminal\Models\Alert;
use App\Domain\Terminal\Models\AlertNotification;
use Illuminate\Support\Facades\DB;

/**
 * The evening alert check (P8-18): every active alert, and every open journal trade's stop and
 * target, against the last complete session.
 *
 * Idempotent: each notification has a per-user `dedupe_key` naming the alert or trade and the
 * session, so running the check twice (the chained run and the scheduled safety net) notifies once.
 * Price-cross alerts are one-shot and switch themselves off when they fire; the others repeat on
 * every session that meets them.
 */
final readonly class EvaluateAlerts
{
    public function __construct(private MarketMonitor $monitor) {}

    /**
     * @return array{session: string|null, alerts: int, trades: int, created: int}
     */
    public function __invoke(): array
    {
        $reading = ($this->monitor)();
        if ($reading === null) {
            return ['session' => null, 'alerts' => 0, 'trades' => 0, 'created' => 0];
        }

        /** @var string $session */
        $session = $reading['as_of'];
        $shares = [];
        foreach ($reading['shares'] as $row) {
            $shares[$row['symbol']] = $row;
        }
        $buys = DB::table('market_scans')
            ->join('stocks', 'stocks.id', '=', 'market_scans.stock_id')
            ->where('scanned_on', $session)
            ->where('decision', 'buy')
            ->pluck('stocks.symbol')
            ->flip()
            ->all();

        $created = 0;
        $alerts = Alert::query()->where('active', true)->whereNotNull('stock_id')->with('stock')->get();
        foreach ($alerts as $alert) {
            $symbol = $alert->stock?->symbol;
            $row = $symbol === null ? null : ($shares[$symbol] ?? null);
            if ($row === null || ! $row['traded'] || $row['suspect']) {
                continue;
            }
            $message = $this->check($alert, $row, isset($buys[$symbol]));
            if ($message === null) {
                continue;
            }
            $created += $this->notify($alert->user_id, $alert->id, $alert->stock_id, $alert->kind->value, $session, $message, "alert:{$alert->id}:{$session}");
            $oneShot = in_array($alert->kind, [AlertKind::PriceAbove, AlertKind::PriceBelow], true);
            $alert->forceFill(['last_triggered_on' => $session, 'active' => ! $oneShot])->save();
        }

        $trades = TradeJournalEntry::query()
            ->where('status', TradeStatus::Open->value)
            ->whereNotNull('stock_id')
            ->where(fn ($q) => $q->whereNotNull('stop_loss')->orWhereNotNull('target_price'))
            ->with('stock')
            ->get();
        foreach ($trades as $trade) {
            $symbol = $trade->stock?->symbol;
            $row = $symbol === null ? null : ($shares[$symbol] ?? null);
            // Only sessions after the entry: the entry day's own range is how the trade was taken.
            if ($row === null || ! $row['traded'] || ($trade->entry_date !== null && $trade->entry_date->toDateString() >= $session)) {
                continue;
            }
            foreach ($this->levels($trade, $row) as $kind => $message) {
                $created += $this->notify($trade->user_id, null, $trade->stock_id, $kind, $session, $message, "trade:{$trade->id}:{$kind}:{$session}");
            }
        }

        $created += $this->pumpWarnings();

        return ['session' => $session, 'alerts' => $alerts->count(), 'trades' => $trades->count(), 'created' => $created];
    }

    /**
     * P9-10: a pump-like stage on a share the user holds (an open long journal trade) or watches.
     * Defensive, so it needs no research gate. One notification per stage per markup episode
     * (keyed by the markup's date), not one every session the stage lasts.
     *
     * @return int notifications created
     */
    private function pumpWarnings(): int
    {
        $session = DB::table('broker_signals')->max('session');
        if (! is_string($session)) {
            return 0;
        }
        $session = substr($session, 0, 10);
        $signals = DB::table('broker_signals as b')
            ->join('stocks as s', 's.id', '=', 'b.stock_id')
            ->where('b.session', $session)
            ->whereIn('b.stage', array_keys(self::PUMP_MESSAGES))
            ->get(['b.stock_id', 'b.stage', 'b.details', 's.symbol'])
            ->keyBy('stock_id');
        if ($signals->isEmpty()) {
            return 0;
        }

        $holders = TradeJournalEntry::query()
            ->where('status', TradeStatus::Open->value)
            ->where('side', TradeSide::Long->value)
            ->whereIn('stock_id', $signals->keys())
            ->get(['user_id', 'stock_id'])
            ->map(static fn (TradeJournalEntry $t): array => [(int) $t->user_id, (int) $t->stock_id, true]);
        $watchers = DB::table('watchlist_items as i')
            ->join('watchlists as w', 'w.id', '=', 'i.watchlist_id')
            ->whereIn('i.stock_id', $signals->keys())
            ->get(['w.user_id', 'i.stock_id'])
            ->map(static fn (object $r): array => [(int) $r->user_id, (int) $r->stock_id, false]);

        $created = 0;
        $seen = [];
        foreach ([...$holders->all(), ...$watchers->all()] as [$userId, $stockId, $held]) {
            if (isset($seen["{$userId}:{$stockId}"])) {
                continue;
            }
            $seen["{$userId}:{$stockId}"] = true;
            $signal = $signals->get($stockId);
            if ($signal === null) {
                continue;
            }
            $details = json_decode((string) $signal->details, true);
            $evidence = is_array($details) && is_array($details['evidence'] ?? null) ? $details['evidence'] : [];
            $episode = is_array($details) && is_string($details['markup_date'] ?? null) ? $details['markup_date'] : $session;
            $stage = (string) $signal->stage;
            $message = sprintf(self::PUMP_MESSAGES[$stage], (string) $signal->symbol, (float) ($evidence['run_pct'] ?? 0), (float) ($evidence['from_high_pct'] ?? 0))
                .($held ? ' You hold it: check your stop.' : '');
            $created += $this->notify($userId, null, $stockId, "pump_{$stage}", $session, $message, "pump:{$stockId}:{$stage}:{$episode}");
        }

        return $created;
    }

    /** sprintf(symbol, run %, from-high %). Patterns, not findings; the PUMP panel has the evidence. */
    private const array PUMP_MESSAGES = [
        'markup' => '%s ran %+.0f%% in 10 sessions on heavy volume (now %+.0f%% from its high). After such runs NEPSE shares fell 20%% or more within a month about 1 time in 4.',
        'distribution' => '%s: the brokers who bought before its %+.0f%% run are now selling (price %+.0f%% from its high). A pump-like pattern; see PUMP.',
        'collapse' => '%s has fallen hard after its %+.0f%% run (%+.0f%% from the high). A pump-like pattern; see PUMP.',
    ];

    /**
     * @param  array<string, mixed>  $row
     */
    private function check(Alert $alert, array $row, bool $scannerBuy): ?string
    {
        $symbol = (string) $row['symbol'];
        $close = (float) $row['close'];
        $previous = is_float($row['previous_close']) ? $row['previous_close'] : null;
        $t = $alert->threshold === null ? null : (float) $alert->threshold;
        $price = static fn (float $v): string => number_format($v, 2);

        return match ($alert->kind) {
            AlertKind::PriceAbove => $t !== null && $previous !== null && $previous < $t && $close >= $t
                ? "{$symbol} closed at {$price($close)}, up through your {$price($t)} level (previous close {$price($previous)})." : null,
            AlertKind::PriceBelow => $t !== null && $previous !== null && $previous > $t && $close <= $t
                ? "{$symbol} closed at {$price($close)}, down through your {$price($t)} level (previous close {$price($previous)})." : null,
            AlertKind::MovePct => $t !== null && is_float($row['change_pct']) && abs($row['change_pct']) >= $t
                ? sprintf('%s moved %+.2f%% on the session, beyond your %s%% alert.', $symbol, $row['change_pct'], rtrim(rtrim(number_format($t, 2), '0'), '.')) : null,
            AlertKind::VolumeSurge => $t !== null && is_float($row['volume_ratio']) && $row['volume_ratio'] >= $t
                ? sprintf('%s traded %.1f× its usual volume (your alert: %s×).', $symbol, $row['volume_ratio'], rtrim(rtrim(number_format($t, 2), '0'), '.')) : null,
            AlertKind::ScannerBuy => $scannerBuy
                ? "The scanner says BUY for {$symbol} on this session. Open its ticket before acting." : null,
        };
    }

    /**
     * Stop and target touches for one open trade, mirrored for a short.
     *
     * @param  array<string, mixed>  $row
     * @return array<string, string> kind => message
     */
    private function levels(TradeJournalEntry $trade, array $row): array
    {
        $symbol = (string) $row['symbol'];
        $high = is_float($row['day_high']) ? $row['day_high'] : (float) $row['close'];
        $low = is_float($row['day_low']) ? $row['day_low'] : (float) $row['close'];
        $short = $trade->side === TradeSide::Short;
        $out = [];

        if ($trade->stop_loss !== null) {
            $stop = (float) $trade->stop_loss;
            if ($short ? $high >= $stop : $low <= $stop) {
                $out['stop_hit'] = sprintf(
                    '%s touched your stop %s (session %s %s). Your plan says exit.',
                    $symbol, number_format($stop, 2), $short ? 'high' : 'low', number_format($short ? $high : $low, 2),
                );
            }
        }
        if ($trade->target_price !== null) {
            $target = (float) $trade->target_price;
            if ($short ? $low <= $target : $high >= $target) {
                $out['target_hit'] = sprintf(
                    '%s reached your target %s (session %s %s). Take profit or trail the stop, as planned.',
                    $symbol, number_format($target, 2), $short ? 'low' : 'high', number_format($short ? $low : $high, 2),
                );
            }
        }

        return $out;
    }

    /** @return int 1 when a new notification was written, 0 when it already existed */
    private function notify(int $userId, ?int $alertId, ?int $stockId, string $kind, string $session, string $message, string $key): int
    {
        $notification = AlertNotification::query()->firstOrCreate(
            ['user_id' => $userId, 'dedupe_key' => $key],
            ['alert_id' => $alertId, 'stock_id' => $stockId, 'kind' => $kind, 'session' => $session, 'message' => $message],
        );

        return $notification->wasRecentlyCreated ? 1 : 0;
    }
}
