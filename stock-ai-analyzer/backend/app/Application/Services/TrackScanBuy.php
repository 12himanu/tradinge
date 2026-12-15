<?php

declare(strict_types=1);

namespace App\Application\Services;

use App\Domain\Analysis\Enums\Decision;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Enums\InstrumentType;
use App\Domain\Market\Models\MarketScan;
use App\Domain\Market\ValueObjects\TradingCalendar;
use App\Domain\Prediction\Enums\PredictionKind;
use App\Domain\Prediction\Enums\PredictionSource;
use App\Domain\Prediction\Enums\PredictionStatus;
use App\Domain\Prediction\Enums\Scenario;
use App\Domain\Prediction\Enums\TradeDirection;
use App\Domain\Prediction\Enums\TriggerType;
use App\Domain\Prediction\Models\Prediction;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Files a scanner BUY as a trade-setup prediction, so the evening evaluator scores it (P7-47).
 *
 * Until now only charts a user chose to analyse were scored, which left the app's own daily picks
 * with no live record at all: the Performance page sat empty while the scanner said "buy" every
 * evening. Each BUY now becomes one prediction per user, built from the plan the stock page shows
 * (the first viable, triggered long plan), so the record measures exactly what the user was told.
 *
 * The rules follow the policy backtest (P7-12) so the two records compare:
 * - one pick per stock per session: a re-scan of the same bar never files a second one;
 * - one open pick per stock: while an earlier pick on the stock is still running, a new BUY is a
 *   repeat of the same trade, not a new one, and is not filed.
 *
 * Predictions are immutable once written (docs/04 §10): a later scan that drops the BUY does not
 * withdraw the pick, because the user may already have acted on it.
 */
final readonly class TrackScanBuy
{
    /** Returns how many predictions were filed (one per user at most). */
    public function __invoke(MarketScan $scan): int
    {
        if ($scan->decision !== Decision::Buy || $scan->error_code !== null || $scan->as_of === null) {
            return 0;
        }

        // Ordinary shares only, as the scanner itself: debentures and funds stopped syncing in
        // P7-01, so a pick on one would never get the bars that resolve it.
        if ($scan->loadMissing('stock')->stock?->instrument_type !== InstrumentType::Equity) {
            return 0;
        }

        $plan = $this->plan($scan->plans);
        $reference = is_numeric($scan->last_price) ? (float) $scan->last_price : null;
        if ($plan === null || $reference === null || $reference <= 0) {
            return 0;
        }

        $asOf = CarbonImmutable::parse($scan->as_of);
        $horizon = $scan->trading_style->horizonBars();
        $expiresAt = $this->calendar($scan)->addTradingDays($asOf, $horizon);
        $trigger = TriggerType::tryFrom(is_string($plan['trigger_type'] ?? null) ? $plan['trigger_type'] : '')
            ?? TriggerType::Immediate;
        $targets = array_values(array_filter($plan['targets'], is_numeric(...)));

        $filed = 0;
        foreach (User::query()->orderBy('id')->get() as $user) {
            $filed += DB::transaction(function () use (
                $scan, $user, $plan, $trigger, $targets, $reference, $asOf, $horizon, $expiresAt
            ): int {
                if ($this->stillRunning($user, $scan, $asOf)) {
                    return 0;
                }

                $prediction = new Prediction([
                    'source' => PredictionSource::Scan,
                    'analysis_id' => null,
                    'market_scan_id' => $scan->id,
                    'user_id' => $user->id,
                    'stock_id' => $scan->stock_id,
                    'kind' => PredictionKind::TradeSetup,
                    'scenario' => Scenario::Bullish,
                    'direction' => TradeDirection::Long,
                    'timeframe' => $scan->timeframe,
                    'trigger_type' => $trigger,
                    'trigger_price' => $trigger === TriggerType::Immediate ? null : $this->number($plan['trigger_price'] ?? null),
                    'entry_price' => $this->number($plan['entry_price']),
                    'stop_price' => $this->number($plan['stop_price']),
                    'target_price_1' => (float) $targets[0],
                    'target_price_2' => isset($targets[1]) ? (float) $targets[1] : null,
                    'invalidation_price' => $this->number($plan['stop_price']),
                    'reference_price' => $reference,
                    'as_of' => $asOf,
                    'horizon_bars' => $horizon,
                    'expires_at' => $expiresAt,
                    'setup_score' => $scan->setup_score,
                    'probability' => null,
                    'risk_reward' => $this->number($plan['rr_net'] ?? null),
                    'status' => $trigger === TriggerType::Immediate
                        ? PredictionStatus::Active
                        : PredictionStatus::Pending,
                    'engine_version' => $scan->engine_version ?? 'unknown',
                ]);
                $prediction->id = (string) Str::ulid();
                $prediction->save();

                return 1;
            });
        }

        return $filed;
    }

    /**
     * The plan the stock page puts on the ticket: viable, its trigger met, a size, a target.
     *
     * @param  list<array<string, mixed>>  $plans
     * @return array{entry_price: float, stop_price: float, targets: list<mixed>, trigger_type?: mixed, trigger_price?: mixed, rr_net?: mixed}|null
     */
    private function plan(array $plans): ?array
    {
        foreach ($plans as $plan) {
            $entry = $this->number($plan['entry_price'] ?? null);
            $stop = $this->number($plan['stop_price'] ?? null);
            $targets = is_array($plan['targets'] ?? null) ? array_values($plan['targets']) : [];
            $first = $targets[0] ?? null;

            if (
                ($plan['direction'] ?? 'long') !== 'long'
                || ($plan['viable'] ?? false) !== true
                || ($plan['trigger_met'] ?? false) !== true
                || ! is_numeric($plan['quantity'] ?? null) || (float) $plan['quantity'] <= 0
                || $entry === null || $stop === null || ! is_numeric($first)
                // The table enforces stop < entry < target for a long; a plan that breaks it is
                // malformed, and filing it would only fail the insert.
                || ! ($stop < $entry && $entry < (float) $first)
            ) {
                continue;
            }

            return [
                'entry_price' => $entry,
                'stop_price' => $stop,
                'targets' => $targets,
                'trigger_type' => $plan['trigger_type'] ?? null,
                'trigger_price' => $plan['trigger_price'] ?? null,
                'rr_net' => $plan['rr_net'] ?? null,
            ];
        }

        return null;
    }

    /**
     * True when this session already has a pick, or an earlier pick on the stock is still running
     * at this session's close. "Running" is judged at `as_of`, not now, so a back-fill in date order
     * gives the same answer the nightly scan would have.
     */
    private function stillRunning(User $user, MarketScan $scan, CarbonImmutable $asOf): bool
    {
        return Prediction::query()
            ->where('source', PredictionSource::Scan->value)
            ->where('user_id', $user->id)
            ->where('stock_id', $scan->stock_id)
            ->where('as_of', '<=', $asOf)
            ->where(function ($query) use ($asOf): void {
                $query->where('as_of', $asOf)
                    ->orWhere(function ($running) use ($asOf): void {
                        $running->where('expires_at', '>', $asOf)
                            ->where(fn ($open) => $open->whereNull('resolved_at')->orWhere('resolved_at', '>', $asOf));
                    });
            })
            ->lockForUpdate()
            ->exists();
    }

    private function calendar(MarketScan $scan): TradingCalendar
    {
        $exchange = $scan->loadMissing('stock.exchange')->stock?->exchange;

        return $exchange === null ? TradingCalendar::everyWeekday() : TradingCalendar::forExchange($exchange);
    }

    private function number(mixed $value): ?float
    {
        return is_numeric($value) ? (float) $value : null;
    }
}
