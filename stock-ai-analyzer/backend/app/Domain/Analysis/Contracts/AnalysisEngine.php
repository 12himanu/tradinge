<?php

declare(strict_types=1);

namespace App\Domain\Analysis\Contracts;

use App\Domain\Analysis\Exceptions\EngineBusy;
use App\Domain\Analysis\Exceptions\EngineRequestFailed;
use App\Domain\Analysis\Exceptions\EngineStreamTimedOut;
use App\Domain\Analysis\Exceptions\EngineUnavailable;
use App\Domain\Analysis\ValueObjects\EngineEvent;
use App\Domain\Analysis\ValueObjects\EngineHealth;
use Closure;

/**
 * The analysis engine boundary, implemented by the Python FastAPI service client.
 */
interface AnalysisEngine
{
    /**
     * Never throws: an unreachable engine is reported as a health status.
     */
    public function health(): EngineHealth;

    /**
     * Active model profile and install status (signed request).
     *
     * @return array<string, mixed>
     *
     * @throws EngineUnavailable
     * @throws EngineRequestFailed
     */
    public function models(): array;

    /**
     * Run one analysis, streaming progress.
     *
     * `$onEvent` is called for every event as it arrives (stage progress included), so the caller
     * can publish progress without waiting for the run to finish. The returned array is the
     * engine's `AnalysisResult`.
     *
     * @param  array<string, mixed>  $request  an `AnalysisRequest` (ai-engine/contracts/analysis_request.schema.json)
     * @param  Closure(EngineEvent): void|null  $onEvent
     * @return array<string, mixed>
     *
     * @throws EngineUnavailable the engine could not be reached
     * @throws EngineBusy every analysis slot is occupied
     * @throws EngineStreamTimedOut accepted, then went quiet
     * @throws EngineRequestFailed the engine reported an error event or a non-2xx status
     */
    public function analyze(array $request, ?Closure $onEvent = null): array;

    /**
     * The market pulse: what is working today, this week and this month, plus the quick-trend
     * signals and running trades (Phase 7.5). One synchronous, signed JSON call.
     *
     * @param  array<string, mixed>  $request  a `PulseRequest` (ai-engine/contracts/pulse_request.schema.json)
     * @return array<string, mixed> a `PulseResult`
     *
     * @throws EngineUnavailable
     * @throws EngineRequestFailed
     */
    public function pulse(array $request): array;

    /**
     * Finished quick-trend trades for one batch of stocks (P7-23 re-test).
     *
     * @param  array<string, mixed>  $request  a `ReviewTradesRequest` (contracts/quick_trend_trades_request.schema.json)
     * @return array<string, mixed> a `ReviewTradesResult`
     *
     * @throws EngineUnavailable
     * @throws EngineRequestFailed
     */
    public function quickTrendTrades(array $request): array;

    /**
     * The statistics of every trade a re-test collected.
     *
     * @param  array<string, mixed>  $request  a `ReviewSummaryRequest` (contracts/quick_trend_summary_request.schema.json)
     * @return array<string, mixed> a `ReviewSummary`
     *
     * @throws EngineUnavailable
     * @throws EngineRequestFailed
     */
    public function quickTrendSummary(array $request): array;

    /**
     * One stock as a professional trader reads it: performance, range, trend, volatility,
     * liquidity and the quick-trend ticket with its probability (Phase 7.6).
     *
     * @param  array<string, mixed>  $request  a `ProfileRequest` (contracts/stock_profile_request.schema.json)
     * @return array<string, mixed> a `StockProfile`
     *
     * @throws EngineUnavailable
     * @throws EngineRequestFailed
     */
    public function stockProfile(array $request): array;

    /**
     * Compare and statistics for close series: returns table, calendar years, seasonality,
     * volatility, drawdown, beta against the benchmark, a correlation matrix and a rebased
     * comparison (Phase 8.2).
     *
     * @param  array<string, mixed>  $request  a `StatsRequest` (contracts/stats_request.schema.json)
     * @return array<string, mixed> a `StatsResult`
     *
     * @throws EngineUnavailable
     * @throws EngineRequestFailed
     */
    public function stats(array $request): array;

    /**
     * The risk of holding today's book: historical 1-day VaR and CVaR, beta, volatility, worst
     * fall and correlation of the holdings (Phase 8.4).
     *
     * @param  array<string, mixed>  $request  a `PortfolioRequest` (contracts/portfolio_risk_request.schema.json)
     * @return array<string, mixed> a `PortfolioRisk`
     *
     * @throws EngineUnavailable
     * @throws EngineRequestFailed
     */
    public function portfolioRisk(array $request): array;

    /**
     * The Simons-style quant model with its walk-forward backtest, and the investor-style screens
     * (Buffett, Graham, Templeton, Simons, momentum), from every ordinary share's whole history and
     * latest fundamentals (Phase 7.8).
     *
     * @param  array<string, mixed>  $request  a `QuantRequest` (contracts/strategies_request.schema.json)
     * @return array<string, mixed> a `StrategiesResult`
     *
     * @throws EngineUnavailable
     * @throws EngineRequestFailed
     */
    public function strategies(array $request): array;

    /**
     * The weekly review of the alpha portfolio: what leaves, what joins and why, the holdings with
     * their stops, and the same rules replayed over the whole history (Phase 7.9).
     *
     * @param  array<string, mixed>  $request  an `AlphaRequest` (contracts/alpha_portfolio_request.schema.json)
     * @return array<string, mixed> an `AlphaResult`
     *
     * @throws EngineUnavailable
     * @throws EngineRequestFailed
     */
    public function alphaPortfolio(array $request): array;
}
