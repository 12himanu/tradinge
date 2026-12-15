<?php

declare(strict_types=1);

use App\Presentation\Http\Controllers\Api\V1\AlphaPortfolioController;
use App\Presentation\Http\Controllers\Api\V1\AnalysisController;
use App\Presentation\Http\Controllers\Api\V1\AuthController;
use App\Presentation\Http\Controllers\Api\V1\ChartUploadController;
use App\Presentation\Http\Controllers\Api\V1\HealthController;
use App\Presentation\Http\Controllers\Api\V1\MarketDataController;
use App\Presentation\Http\Controllers\Api\V1\MarketPulseController;
use App\Presentation\Http\Controllers\Api\V1\MarketScanController;
use App\Presentation\Http\Controllers\Api\V1\MeController;
use App\Presentation\Http\Controllers\Api\V1\PaperTradingController;
use App\Presentation\Http\Controllers\Api\V1\PredictionController;
use App\Presentation\Http\Controllers\Api\V1\PriceBarController;
use App\Presentation\Http\Controllers\Api\V1\ReportController;
use App\Presentation\Http\Controllers\Api\V1\StatsController;
use App\Presentation\Http\Controllers\Api\V1\StockController;
use App\Presentation\Http\Controllers\Api\V1\StockProfileController;
use App\Presentation\Http\Controllers\Api\V1\StrategyReportController;
use App\Presentation\Http\Controllers\Api\V1\TerminalBookController;
use App\Presentation\Http\Controllers\Api\V1\TerminalController;
use App\Presentation\Http\Controllers\Api\V1\TradeJournalController;
use Illuminate\Support\Facades\Route;

// Prefix /api/v1 is configured in bootstrap/app.php. Contract: docs/05-api-spec.md.

Route::get('health', HealthController::class)->name('api.health');

Route::post('auth/login', [AuthController::class, 'login'])
    ->middleware('throttle:login')
    ->name('api.auth.login');

Route::middleware('auth:sanctum')->group(function (): void {
    Route::post('auth/logout', [AuthController::class, 'logout'])->name('api.auth.logout');
    Route::get('me', MeController::class)->name('api.me');
    Route::patch('me/settings', [MeController::class, 'updateSettings'])->name('api.me.settings');

    // Running the scraper on demand, and what it is doing.
    Route::get('market-data/status', [MarketDataController::class, 'status'])->name('api.market-data.status');
    Route::post('market-data/sync', [MarketDataController::class, 'sync'])
        ->middleware('throttle:6,1')->name('api.market-data.sync');
    Route::post('market-data/scan', [MarketDataController::class, 'scan'])
        ->middleware('throttle:6,1')->name('api.market-data.scan');

    // The market scanner: shared reference readings, like price bars.
    Route::get('market-pulse', [MarketPulseController::class, 'show'])->name('api.market-pulse.show');
    Route::get('strategies', [StrategyReportController::class, 'show'])->name('api.strategies.show');
    Route::get('alpha-portfolio', [AlphaPortfolioController::class, 'show'])->name('api.alpha-portfolio.show');
    // Report cards: what each page said, against what the market did next.
    Route::get('reports/hotlist', [ReportController::class, 'hotlist'])->name('api.reports.hotlist');
    Route::get('reports/alpha', [ReportController::class, 'alpha'])->name('api.reports.alpha');
    Route::get('paper/accounts', [PaperTradingController::class, 'index'])->name('api.paper.index');
    Route::get('paper/stocks/{symbol}', [PaperTradingController::class, 'stock'])
        ->where('symbol', '[A-Za-z0-9._-]+')->name('api.paper.stock');
    Route::get('paper/accounts/{account}', [PaperTradingController::class, 'show'])
        ->where('account', '[a-z-]+')->name('api.paper.show');
    Route::get('reports/alpha/positions/{position}', [ReportController::class, 'alphaPosition'])
        ->whereNumber('position')->name('api.reports.alpha.position');
    Route::get('reports/pulse', [ReportController::class, 'pulse'])->name('api.reports.pulse');
    Route::get('market-scan', [MarketScanController::class, 'index'])->name('api.market-scan.index');
    // Before the {stock} route, which is numeric-only, so the two can never collide.
    Route::get('market-scan/hotlist', [MarketScanController::class, 'hotlist'])->name('api.market-scan.hotlist');
    Route::get('market-scan/{stock}', [MarketScanController::class, 'show'])
        ->whereNumber('stock')->name('api.market-scan.show');

    Route::get('stocks', [StockController::class, 'index'])->name('api.stocks.index');
    Route::get('stocks/symbol/{symbol}', [StockController::class, 'showBySymbol'])->name('api.stocks.by-symbol');
    Route::get('stocks/{stock}', [StockController::class, 'show'])->whereNumber('stock')->name('api.stocks.show');
    Route::get('stocks/{stock}/profile', StockProfileController::class)->whereNumber('stock')->name('api.stocks.profile');

    // The /terminal workspace (Phase 8).
    Route::get('terminal/stocks/{stock}/description', [TerminalController::class, 'description'])
        ->whereNumber('stock')->name('api.terminal.description');
    Route::get('terminal/monitor', [TerminalController::class, 'monitor'])->name('api.terminal.monitor');
    Route::get('terminal/stats', [TerminalController::class, 'stats'])->name('api.terminal.stats');
    Route::get('terminal/screen', [TerminalController::class, 'screen'])->name('api.terminal.screen');
    Route::get('terminal/screens', [TerminalController::class, 'screens'])->name('api.terminal.screens');
    Route::post('terminal/screens', [TerminalController::class, 'saveScreen'])->name('api.terminal.screens.save');
    Route::delete('terminal/screens/{screen}', [TerminalController::class, 'deleteScreen'])
        ->whereNumber('screen')->name('api.terminal.screens.delete');

    Route::get('terminal/brokers', [TerminalController::class, 'brokers'])->name('api.terminal.brokers');
    Route::get('terminal/pump', [TerminalController::class, 'pump'])->name('api.terminal.pump');
    Route::get('terminal/pre-news', [TerminalController::class, 'preNews'])->name('api.terminal.pre-news');
    Route::get('terminal/news', [TerminalController::class, 'news'])->name('api.terminal.news');
    Route::post('terminal/news/refresh', [TerminalController::class, 'refreshNews'])
        ->middleware('throttle:6,1')->name('api.terminal.news.refresh');

    // The terminal's personal functions (Phase 8.4): WL, PORT, ALRT.
    Route::get('terminal/watchlists', [TerminalBookController::class, 'watchlists'])->name('api.terminal.watchlists');
    Route::post('terminal/watchlists', [TerminalBookController::class, 'createWatchlist'])->name('api.terminal.watchlists.create');
    Route::delete('terminal/watchlists/{watchlist}', [TerminalBookController::class, 'deleteWatchlist'])
        ->whereNumber('watchlist')->name('api.terminal.watchlists.delete');
    Route::post('terminal/watchlists/{watchlist}/items', [TerminalBookController::class, 'addItem'])
        ->whereNumber('watchlist')->name('api.terminal.watchlists.items.add');
    Route::delete('terminal/watchlists/{watchlist}/items/{symbol}', [TerminalBookController::class, 'removeItem'])
        ->whereNumber('watchlist')->name('api.terminal.watchlists.items.remove');
    Route::get('terminal/portfolio', [TerminalBookController::class, 'portfolio'])->name('api.terminal.portfolio');
    Route::get('terminal/alerts', [TerminalBookController::class, 'alerts'])->name('api.terminal.alerts');
    Route::post('terminal/alerts', [TerminalBookController::class, 'createAlert'])->name('api.terminal.alerts.create');
    Route::post('terminal/alerts/read', [TerminalBookController::class, 'markRead'])->name('api.terminal.alerts.read');
    Route::delete('terminal/alerts/{alert}', [TerminalBookController::class, 'deleteAlert'])
        ->whereNumber('alert')->name('api.terminal.alerts.delete');

    Route::get('stocks/{stock}/prices', [PriceBarController::class, 'index'])->whereNumber('stock')->name('api.stocks.prices');
    Route::post('stocks/{stock}/prices/import', [PriceBarController::class, 'import'])
        ->whereNumber('stock')
        ->middleware('throttle:upload')
        ->name('api.stocks.prices.import');

    Route::post('charts/upload', [ChartUploadController::class, 'upload'])
        ->middleware('throttle:upload')
        ->name('api.charts.upload');
    Route::get('charts/{chartUpload}', [ChartUploadController::class, 'show'])->whereUlid('chartUpload')->name('api.charts.show');
    Route::get('charts/{chartUpload}/image', [ChartUploadController::class, 'image'])->whereUlid('chartUpload')->name('api.charts.image');
    Route::delete('charts/{chartUpload}', [ChartUploadController::class, 'destroy'])->whereUlid('chartUpload')->name('api.charts.destroy');

    Route::post('charts/{chartUpload}/analyze', [AnalysisController::class, 'store'])
        ->whereUlid('chartUpload')
        ->middleware('throttle:analyze')
        ->name('api.charts.analyze');

    Route::get('history', [AnalysisController::class, 'history'])->name('api.history');
    Route::get('analysis/{analysis}', [AnalysisController::class, 'show'])->whereUlid('analysis')->name('api.analysis.show');
    Route::get('analysis/{analysis}/status', [AnalysisController::class, 'status'])->whereUlid('analysis')->name('api.analysis.status');
    Route::post('analysis/{analysis}/cancel', [AnalysisController::class, 'cancel'])->whereUlid('analysis')->name('api.analysis.cancel');
    Route::post('analysis/{analysis}/feedback', [AnalysisController::class, 'feedback'])->whereUlid('analysis')->name('api.analysis.feedback');
    Route::get('analysis/{analysis}/price-path', [AnalysisController::class, 'pricePath'])->whereUlid('analysis')->name('api.analysis.price-path');

    Route::get('predictions', [PredictionController::class, 'index'])->name('api.predictions.index');
    Route::get('predictions/{prediction}', [PredictionController::class, 'show'])->whereUlid('prediction')->name('api.predictions.show');
    Route::post('predictions/{prediction}/cancel', [PredictionController::class, 'cancel'])->whereUlid('prediction')->name('api.predictions.cancel');

    Route::get('trades', [TradeJournalController::class, 'index'])->name('api.trades.index');
    Route::post('trades', [TradeJournalController::class, 'store'])->name('api.trades.store');
    Route::get('trades/{trade}', [TradeJournalController::class, 'show'])->whereUlid('trade')->name('api.trades.show');
    Route::patch('trades/{trade}', [TradeJournalController::class, 'update'])->whereUlid('trade')->name('api.trades.update');
    Route::post('trades/{trade}/close', [TradeJournalController::class, 'close'])->whereUlid('trade')->name('api.trades.close');
    Route::delete('trades/{trade}', [TradeJournalController::class, 'destroy'])->whereUlid('trade')->name('api.trades.destroy');

    Route::get('stats/performance', [StatsController::class, 'performance'])->name('api.stats.performance');
    Route::get('stats/journal', [StatsController::class, 'journal'])->name('api.stats.journal');
    Route::get('stats/heat', [StatsController::class, 'heat'])->name('api.stats.heat');
    Route::get('stats/odds-drift', [StatsController::class, 'oddsDrift'])->name('api.stats.odds-drift');
    Route::get('stats/calibration', [StatsController::class, 'calibration'])->name('api.stats.calibration');
});
