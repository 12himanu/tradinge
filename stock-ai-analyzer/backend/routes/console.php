<?php

declare(strict_types=1);

use App\Application\Jobs\BuildMarketPulseJob;
use App\Application\Jobs\BuildStrategyReportJob;
use App\Application\Jobs\EvaluateAlertsJob;
use App\Application\Jobs\EvaluatePredictionsJob;
use App\Application\Jobs\ReviewQuickTrendJob;
use App\Application\Jobs\RunAlphaReviewJob;
use App\Application\Jobs\StuckAnalysisWatchdog;
use App\Application\Jobs\SyncMerolaganiPricesJob;
use App\Domain\Market\Enums\ReviewPeriod;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

// An analysis whose worker died would otherwise poll forever in the UI (P4D-08).
Schedule::job(new StuckAnalysisWatchdog)
    ->everyFiveMinutes()
    ->withoutOverlapping()
    ->name('analysis-watchdog');

// After the NEPSE close, score every open prediction against the day's bars.
// Nothing is evaluated on data the analysis could have seen: the evaluator only reads bars after
// `as_of`, so a late run is harmless and a missed day is picked up by the next one (P6-03).
Schedule::job(new EvaluatePredictionsJob)
    // NEPSE trades Monday to Friday since April 2026 (1 = Monday … 5 = Friday).
    ->days([1, 2, 3, 4, 5])
    // A safety net only: the merolagani sync below re-scores predictions as soon as the day's bars
    // land, which is after this runs. This catches a day whose sync never happened.
    ->dailyAt('16:00')
    ->timezone('Asia/Kathmandu')
    ->withoutOverlapping()
    ->name('evaluate-predictions');

// NEPSE closes at 15:00 Asia/Kathmandu; merolagani publishes the day's bar in the hours after that.
// 17:00 leaves it time to appear, and every run also re-asks for the previous `lookback_days`, so a
// late or restated bar is picked up by the next run rather than being lost. A stock with no bars yet
// is backfilled with its whole history on its first run, so no separate first-time step is needed.
// Runs daily: the trading week is Monday-Friday now but has changed before, and a day with no new
// bar costs one request that imports nothing.
Schedule::job(new SyncMerolaganiPricesJob(
    spacingSeconds: (int) config('stock_ai.market_data.merolagani.spacing_seconds'),
))
    ->dailyAt('17:00')
    ->timezone('Asia/Kathmandu')
    ->withoutOverlapping()
    ->name('sync-merolagani');

// What's working (Phase 7.5). Daily: the pulse is chained after the sync above; this is the
// safety net for an evening whose chain never fired. It rebuilds the same day in place, so running
// twice is harmless.
Schedule::job(new BuildMarketPulseJob)
    ->days([1, 2, 3, 4, 5])
    ->dailyAt('20:00')
    ->timezone('Asia/Kathmandu')
    ->withoutOverlapping()
    ->name('market-pulse');

// Floorsheet and broker flows (P8-20): merolagani's own data, final after the 15:00 close, so it
// does not wait on the price sync. A command rather than a job: a busy day is up to ~10 minutes of
// spaced page requests, longer than a queue worker may hold a job. Each run also fills any of the
// last five sessions that are missing or incomplete.
Schedule::command('market:floorsheet')
    ->days([1, 2, 3, 4, 5])
    ->dailyAt('18:00')
    ->timezone('Asia/Kathmandu')
    ->withoutOverlapping(60)
    ->runInBackground()
    ->name('floorsheet');

// Pump-and-dump watch (P9-08): run by `market:floorsheet` after the evening import; this is the
// safety net for an evening when the import stepped aside (another run held its lock). Idempotent.
Schedule::command('market:broker-signals')
    ->days([1, 2, 3, 4, 5])
    ->dailyAt('21:10')
    ->timezone('Asia/Kathmandu')
    ->withoutOverlapping(30)
    ->name('broker-signals');

// News headlines (P8-23): every two hours through the day, every day (news does not keep the
// trading week). Usually one request: it stops at the first page with nothing new.
Schedule::command('market:news')
    ->everyTwoHours()
    ->between('8:00', '21:00')
    ->timezone('Asia/Kathmandu')
    ->withoutOverlapping(10)
    ->name('news');

// Terminal alerts (Phase 8.4): chained after the scan; this is the safety net. Idempotent.
Schedule::job(new EvaluateAlertsJob)
    ->days([1, 2, 3, 4, 5])
    ->dailyAt('21:00')
    ->timezone('Asia/Kathmandu')
    ->withoutOverlapping()
    ->name('terminal-alerts');

// The quant model and investor-style screens (Phase 7.8): chained after the sync like the pulse;
// this is the safety net. Rebuilds the same day in place.
Schedule::job(new BuildStrategyReportJob)
    ->days([1, 2, 3, 4, 5])
    ->dailyAt('20:30')
    ->timezone('Asia/Kathmandu')
    ->withoutOverlapping()
    ->name('strategies');

// Weekly: the alpha portfolio's review (Phase 7.9), after the week's last session and the evening's
// strategies build. Retrying it is harmless: a review already filed for the latest data is kept.
Schedule::job(new RunAlphaReviewJob)
    ->weeklyOn(5, '20:45')
    ->timezone('Asia/Kathmandu')
    ->withoutOverlapping()
    ->name('alpha-portfolio');

// Weekly: re-test the quick-trend setup over the trailing 12 months, after the week's last session
// (NEPSE trades Monday to Friday). Its result decides whether new signals are live or watch-only.
Schedule::job(new ReviewQuickTrendJob(ReviewPeriod::Weekly))
    ->weeklyOn(5, '21:00')
    ->timezone('Asia/Kathmandu')
    ->withoutOverlapping()
    ->name('quick-trend-weekly');

// Monthly: the longer view, the trailing 3 years by year, on the 1st.
Schedule::job(new ReviewQuickTrendJob(ReviewPeriod::Monthly))
    ->monthlyOn(1, '21:30')
    ->timezone('Asia/Kathmandu')
    ->withoutOverlapping()
    ->name('quick-trend-monthly');
