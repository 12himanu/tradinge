<?php

declare(strict_types=1);

namespace App\Application\Services\Stats;

use App\Domain\Identity\Models\User;
use App\Domain\Journal\Enums\TradeSide;
use App\Domain\Journal\Enums\TradeStatus;
use App\Domain\Journal\Models\TradeJournalEntry;
use Illuminate\Support\Collection;

/**
 * Portfolio heat (P7-15): what all open journal positions lose together if every stop is hit.
 *
 * Each position risks (entry − stop) × quantity, mirrored for a short. The total is compared with
 * the account size from the user's settings, and above `LIMIT_PCT` the app warns: several
 * positions that each risk 1% look small one by one, but on NEPSE shares tend to fall together.
 *
 * A position without a stop has no defined risk. It is listed on its own with its full value,
 * never counted as zero, so the heat figure is never quietly lower than the truth.
 */
final readonly class PortfolioHeat
{
    /** Above this share of the account at risk the heat is a warning. */
    public const float LIMIT_PCT = 6.0;

    /**
     * @param  float  $addRisk  Risk of a trade being considered, so the page can show the heat after it.
     * @return array<string, mixed>
     */
    public function build(User $user, float $addRisk = 0.0): array
    {
        /** @var Collection<int, TradeJournalEntry> $open */
        $open = TradeJournalEntry::query()
            ->whereBelongsTo($user)
            ->where('status', TradeStatus::Open->value)
            ->with('stock')
            ->orderBy('entry_date')
            ->get();

        $settings = is_array($user->settings) ? $user->settings : [];
        $accountSize = is_numeric($settings['account_size'] ?? null) && (float) $settings['account_size'] > 0
            ? (float) $settings['account_size']
            : null;

        $positions = [];
        $noStop = [];
        $total = 0.0;

        foreach ($open as $trade) {
            $entry = (float) $trade->entry_price;
            $quantity = (float) $trade->quantity;
            $value = $entry * $quantity;
            $symbol = $trade->stock?->symbol;

            if ($trade->stop_loss === null) {
                $noStop[] = [
                    'trade_id' => $trade->id,
                    'symbol' => $symbol,
                    'side' => $trade->side->value,
                    'quantity' => $quantity,
                    'entry_price' => $entry,
                    'position_value' => round($value, 2),
                ];

                continue;
            }

            $stop = (float) $trade->stop_loss;
            $perShare = $trade->side === TradeSide::Short ? $stop - $entry : $entry - $stop;
            $risk = max(0.0, $perShare * $quantity);
            $total += $risk;

            $positions[] = [
                'trade_id' => $trade->id,
                'symbol' => $symbol,
                'side' => $trade->side->value,
                'quantity' => $quantity,
                'entry_price' => $entry,
                'stop_loss' => $stop,
                'position_value' => round($value, 2),
                'risk' => round($risk, 2),
                'risk_pct' => $accountSize === null ? null : round(100 * $risk / $accountSize, 2),
            ];
        }

        usort($positions, static fn (array $a, array $b): int => $b['risk'] <=> $a['risk']);

        $heatPct = $accountSize === null ? null : round(100 * $total / $accountSize, 2);
        $addRisk = max(0.0, $addRisk);
        $projected = null;

        if ($addRisk > 0) {
            $after = $accountSize === null ? null : round(100 * ($total + $addRisk) / $accountSize, 2);
            $projected = [
                'add_risk' => round($addRisk, 2),
                'total_risk' => round($total + $addRisk, 2),
                'heat_pct' => $after,
                'status' => $this->status($after),
            ];
        }

        return [
            'account_size' => $accountSize,
            'limit_pct' => self::LIMIT_PCT,
            'open_positions' => $open->count(),
            'total_risk' => round($total, 2),
            'heat_pct' => $heatPct,
            'status' => $this->status($heatPct),
            'incomplete' => $noStop !== [],
            'positions' => $positions,
            'no_stop' => $noStop,
            'projected' => $projected,
            'note' => $this->note($heatPct, $noStop !== [], $accountSize),
        ];
    }

    private function status(?float $heatPct): string
    {
        if ($heatPct === null) {
            return 'unknown';
        }

        return $heatPct > self::LIMIT_PCT ? 'over' : 'ok';
    }

    private function note(?float $heatPct, bool $incomplete, ?float $accountSize): string
    {
        if ($accountSize === null) {
            return 'Set your account size in Settings to see how much of the account is at risk.';
        }

        $text = $heatPct > self::LIMIT_PCT
            ? sprintf(
                '%.1f%% of the account is at risk across open positions, above the %.0f%% limit. NEPSE shares '
                .'tend to fall together, so tighten stops or skip new trades until some risk comes off.',
                $heatPct,
                self::LIMIT_PCT,
            )
            : sprintf(
                '%.1f%% of the account is at risk if every stop is hit (limit %.0f%%).',
                $heatPct ?? 0.0,
                self::LIMIT_PCT,
            );

        if ($incomplete) {
            $text .= ' Some positions have no stop, so their risk is not counted: set one to make this complete.';
        }

        return $text;
    }
}
