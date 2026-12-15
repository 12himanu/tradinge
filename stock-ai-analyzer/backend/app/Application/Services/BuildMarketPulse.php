<?php

declare(strict_types=1);

namespace App\Application\Services;

use App\Domain\Analysis\Contracts\AnalysisEngine;
use App\Domain\Market\Models\MarketPulse;
use App\Domain\Market\Models\Stock;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Sends every current ordinary share's recent bars to the engine and files the market pulse.
 *
 * The engine does all the arithmetic (one definition of the quick-trend setup, shared with its
 * backtest); this only chooses which stocks go in and keeps the answer.
 */
final readonly class BuildMarketPulse
{
    /**
     * Bars per stock. The setup looks back 60 sessions; the rest is the track record the page
     * reports, roughly the last six months.
     */
    public const int BARS = 200;

    /** Fewer bars than this and the 60-session trend cannot be measured. */
    public const int MIN_BARS = 80;

    public function __construct(
        private AnalysisEngine $engine,
        private OrdinaryShareBars $market,
        private BuildStockProfile $profiles,
        private NepseIndex $index,
    ) {}

    public function __invoke(): ?MarketPulse
    {
        $stocks = $this->market->bars($this->market->stocks(), self::MIN_BARS, last: self::BARS);

        if ($stocks === []) {
            return null;
        }

        // The index's 120-session trend decides full or half size for new signals (P7-13c).
        $result = $this->engine->pulse(['stocks' => $stocks, 'index' => $this->index->closes()]);
        $asOf = $result['as_of'] ?? null;

        if (! is_string($asOf)) {
            return null;
        }

        foreach (['signals', 'open_trades'] as $list) {
            if (is_array($result[$list] ?? null)) {
                $result[$list] = array_map($this->withRead(...), $result[$list]);
            }
        }

        $signals = $result['signals'] ?? [];

        return MarketPulse::query()->updateOrCreate(
            ['as_of' => CarbonImmutable::parse($asOf)->toDateString()],
            [
                'stock_count' => count($stocks),
                'signal_count' => is_array($signals) ? count($signals) : 0,
                'payload' => $result,
                'engine_version' => null,
            ],
        );
    }

    /**
     * The opportunity-or-trap verdict comes from the stock's full-history profile, the same one its
     * page shows: the pulse's 200 bars are too short for the 200-day trend. Building it here also
     * warms the profile cache for the pages people open from the pulse.
     *
     * @param  mixed  $trade
     * @return mixed
     */
    private function withRead($trade)
    {
        if (! is_array($trade) || ! is_string($trade['symbol'] ?? null)) {
            return $trade;
        }

        $stock = Stock::query()->where('symbol', $trade['symbol'])->first();
        if ($stock === null) {
            return $trade;
        }

        try {
            $read = ($this->profiles)($stock)['read'] ?? null;
        } catch (Throwable $error) {
            Log::warning('pulse: no trade read', ['symbol' => $trade['symbol'], 'error' => $error->getMessage()]);

            return $trade;
        }

        if (is_array($read)) {
            $trade['read_verdict'] = $read['verdict'] ?? null;
            $trade['read_headline'] = $read['headline'] ?? null;
        }

        return $trade;
    }
}
