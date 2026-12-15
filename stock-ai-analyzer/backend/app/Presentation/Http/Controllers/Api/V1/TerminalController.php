<?php

declare(strict_types=1);

namespace App\Presentation\Http\Controllers\Api\V1;

use App\Application\Services\Terminal\BrokerFlows;
use App\Application\Services\Terminal\BrokerSignals;
use App\Application\Services\Terminal\ImportNews;
use App\Application\Services\Terminal\MarketMonitor;
use App\Application\Services\Terminal\PreNews;
use App\Application\Services\Terminal\ScreenUniverse;
use App\Application\Services\Terminal\StockDescription;
use App\Application\Services\Terminal\TerminalStats;
use App\Domain\Analysis\Exceptions\EngineRequestFailed;
use App\Domain\Analysis\Exceptions\EngineUnavailable;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Models\Stock;
use App\Domain\Terminal\Models\SavedScreen;
use App\Infrastructure\MarketData\Merolagani\MerolaganiUnavailable;
use App\Presentation\Http\ApiError;
use App\Presentation\Http\Requests\SaveScreenRequest;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * The `/terminal` workspace's functions (Phase 8). Each panel mnemonic that needs data of its own,
 * rather than an existing endpoint's, is served from here.
 */
final class TerminalController
{
    /** A company's news feed is asked of merolagani at most this often, whatever the traffic. */
    private const int NEWS_REFRESH_HOURS = 6;

    /** `DES`: the company, its fundamentals and its last stored bar. */
    public function description(Stock $stock, StockDescription $describe): JsonResponse
    {
        return new JsonResponse(['data' => $describe($stock)]);
    }

    /** `MOST`, `IMAP`, `BRDTH` and `SECT`: one end-of-day reading of the whole market. */
    public function monitor(MarketMonitor $monitor): JsonResponse
    {
        $reading = $monitor();

        if ($reading === null) {
            return ApiError::response('INSUFFICIENT_DATA', 'No NEPSE share has daily bars yet. Sync market data first.', 404);
        }

        return new JsonResponse(['data' => $reading]);
    }

    /**
     * `COMP`, `CORR`, `HRA` and `BETA`: statistics for a few shares, always with NEPSE beside them.
     * Takes `symbols` (comma separated) or `sector` (its largest shares by market cap).
     */
    public function stats(Request $request, TerminalStats $stats): JsonResponse
    {
        $input = $request->validate([
            'symbols' => ['required_without:sector', 'nullable', 'string', 'max:300'],
            'sector' => ['required_without:symbols', 'nullable', 'string', 'max:120'],
            'window' => ['sometimes', 'integer', Rule::in(TerminalStats::CORRELATION_WINDOWS)],
        ]);

        $symbols = is_string($input['symbols'] ?? null)
            ? explode(',', $input['symbols'])
            : $stats->sectorSymbols((string) $input['sector']);

        try {
            $out = $stats->forSymbols($symbols, (int) ($input['window'] ?? 120));
        } catch (EngineUnavailable) {
            return ApiError::response('ENGINE_UNAVAILABLE', 'The analysis engine is not reachable right now.', 503);
        } catch (EngineRequestFailed $e) {
            return ApiError::response($e->errorCode, $e->getMessage(), 502);
        }

        if ($out['result'] === null) {
            return ApiError::response(
                'INSUFFICIENT_DATA',
                $out['unknown'] === [] ? 'None of these shares has daily bars yet.' : 'No share found: '.implode(', ', $out['unknown']).'.',
                404,
            );
        }

        return new JsonResponse(['data' => $out['result'], 'meta' => ['unknown' => $out['unknown']]]);
    }

    /**
     * `BRKR`: broker flows from the floorsheet, for one share (`symbol`) or the whole market, over
     * the last 1, 5 or 20 imported sessions. Context only until P8-22 says otherwise.
     */
    public function brokers(Request $request, BrokerFlows $flows): JsonResponse
    {
        $input = $request->validate([
            'symbol' => ['sometimes', 'nullable', 'string', 'max:20'],
            'window' => ['sometimes', 'integer', Rule::in(BrokerFlows::WINDOWS)],
        ]);
        $window = (int) ($input['window'] ?? 5);
        $symbol = is_string($input['symbol'] ?? null) ? strtoupper(trim($input['symbol'])) : '';

        if ($symbol !== '') {
            $stock = Stock::query()->where('symbol', $symbol)->first();
            if ($stock === null) {
                return ApiError::response('NOT_FOUND', "No share called {$symbol}.", 404);
            }
            $data = $flows->forStock($stock, $window);
        } else {
            $data = $flows->forMarket($window);
        }

        if ($data === null) {
            return ApiError::response('INSUFFICIENT_DATA', 'No floorsheet imported yet. Run `php artisan market:floorsheet`.', 404);
        }

        return new JsonResponse(['data' => $data]);
    }

    /**
     * `PUMP` (P9-11): pump-like stages and raw-trade red flags on the newest computed session, for
     * the market or one share (`symbol`). Patterns to look at, never a finding of manipulation.
     */
    public function pump(Request $request, BrokerSignals $signals): JsonResponse
    {
        $input = $request->validate(['symbol' => ['sometimes', 'nullable', 'string', 'max:20']]);
        $symbol = is_string($input['symbol'] ?? null) ? strtoupper(trim($input['symbol'])) : '';
        if ($symbol !== '') {
            $stock = Stock::query()->where('symbol', $symbol)->first();
            if ($stock === null) {
                return ApiError::response('NOT_FOUND', "No share called {$symbol}.", 404);
            }

            return new JsonResponse(['data' => $signals->stock($stock)]);
        }
        $data = $signals->market();
        if ($data === null) {
            return ApiError::response('INSUFFICIENT_DATA', 'The pump watch has not run yet. Run `php artisan market:broker-signals`.', 404);
        }

        return new JsonResponse(['data' => $data]);
    }

    /**
     * `PRE` (P9-13): what price, volume and brokers did before recent linked headlines, for the
     * market or one share (`symbol`).
     */
    public function preNews(Request $request, PreNews $preNews): JsonResponse
    {
        $input = $request->validate([
            'symbol' => ['sometimes', 'nullable', 'string', 'max:20'],
            'limit' => ['sometimes', 'integer', 'min:1', 'max:80'],
        ]);
        $symbol = is_string($input['symbol'] ?? null) ? strtoupper(trim($input['symbol'])) : '';
        $stock = null;
        if ($symbol !== '') {
            $stock = Stock::query()->where('symbol', $symbol)->first();
            if ($stock === null) {
                return ApiError::response('NOT_FOUND', "No share called {$symbol}.", 404);
            }
        }

        return new JsonResponse(['data' => $preNews($stock, (int) ($input['limit'] ?? 40))]);
    }

    /**
     * `N` and `<SYMBOL> CN`: headlines, newest first. A company's own feed is refreshed from
     * merolagani at most every NEWS_REFRESH_HOURS when asked for; if that fails the stored
     * headlines are still shown, flagged `stale`.
     */
    public function news(Request $request, ImportNews $import): JsonResponse
    {
        $input = $request->validate([
            'symbol' => ['sometimes', 'nullable', 'string', 'max:20'],
            'tag' => ['sometimes', 'nullable', Rule::in(array_keys(ImportNews::TAGS))],
            'limit' => ['sometimes', 'integer', 'min:1', 'max:100'],
        ]);
        $symbol = is_string($input['symbol'] ?? null) ? strtoupper(trim($input['symbol'])) : '';
        $stale = false;
        $stock = null;

        if ($symbol !== '') {
            $stock = Stock::query()->where('symbol', $symbol)->first();
            if ($stock === null) {
                return ApiError::response('NOT_FOUND', "No share called {$symbol}.", 404);
            }
            if (Cache::add("terminal:news:refreshed:{$stock->id}", true, now()->addHours(self::NEWS_REFRESH_HOURS))) {
                try {
                    $import->forSymbol($stock);
                } catch (MerolaganiUnavailable) {
                    $stale = true;
                    Cache::forget("terminal:news:refreshed:{$stock->id}");
                }
            }
        }

        $items = DB::table('news_items as n')
            ->when($stock !== null, fn ($q) => $q->whereExists(fn ($e) => $e->from('news_item_stock')
                ->whereColumn('news_item_stock.news_item_id', 'n.id')->where('news_item_stock.stock_id', $stock?->id)))
            // `@>` (contains), not jsonb's `?` operator, which PDO would read as a placeholder.
            ->when(is_string($input['tag'] ?? null), fn ($q) => $q->whereRaw('n.tags @> ?::jsonb', [json_encode([$input['tag']])]))
            ->orderByDesc('n.published_at')
            ->limit((int) ($input['limit'] ?? 40))
            ->get(['n.id', 'n.title', 'n.teaser', 'n.url', 'n.published_at', 'n.tags']);

        $symbols = DB::table('news_item_stock')->join('stocks', 'stocks.id', '=', 'news_item_stock.stock_id')
            ->whereIn('news_item_id', $items->pluck('id'))
            ->get(['news_item_id', 'stocks.symbol'])
            ->groupBy('news_item_id');

        return new JsonResponse([
            'data' => $items->map(static fn (object $n): array => [
                'id' => (int) $n->id,
                'title' => (string) $n->title,
                'teaser' => $n->teaser === null ? null : (string) $n->teaser,
                'url' => (string) $n->url,
                'published_at' => CarbonImmutable::parse((string) $n->published_at)->toIso8601String(),
                'tags' => json_decode((string) $n->tags, true),
                'symbols' => $symbols->get($n->id, collect())->pluck('symbol')->values()->all(),
            ])->all(),
            'meta' => ['symbol' => $stock?->symbol, 'stale' => $stale, 'source' => 'merolagani'],
        ]);
    }

    /** Fetch the newest headlines now (the panel's refresh button). */
    public function refreshNews(ImportNews $import): JsonResponse
    {
        try {
            return new JsonResponse(['data' => $import->market(1)]);
        } catch (MerolaganiUnavailable $e) {
            return ApiError::response('UPSTREAM_UNAVAILABLE', $e->getMessage(), 503);
        }
    }

    /** `EQS` and `RV`: every current share with the fields a screen can test. */
    public function screen(ScreenUniverse $universe): JsonResponse
    {
        $data = $universe();

        if ($data === null) {
            return ApiError::response('INSUFFICIENT_DATA', 'No NEPSE share has daily bars yet. Sync market data first.', 404);
        }

        return new JsonResponse(['data' => $data]);
    }

    /** The signed-in user's saved screens, by name. */
    public function screens(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $screens = SavedScreen::query()->where('user_id', $user->id)->orderBy('name')->get();

        return new JsonResponse(['data' => $screens->map(fn (SavedScreen $s): array => $this->screenJson($s))->all()]);
    }

    /** Save a screen; saving under an existing name (in any case) replaces it. */
    public function saveScreen(SaveScreenRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $input = $request->screen();

        // Names compare without case: `EQS value` must find "Value".
        $screen = SavedScreen::query()
            ->where('user_id', $user->id)
            ->whereRaw('lower(name) = ?', [mb_strtolower($input['name'])])
            ->first() ?? new SavedScreen(['user_id' => $user->id]);
        $screen->fill($input)->save();

        return new JsonResponse(['data' => $this->screenJson($screen)], $screen->wasRecentlyCreated ? 201 : 200);
    }

    public function deleteScreen(Request $request, SavedScreen $screen): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        if ($screen->user_id !== $user->id) {
            return ApiError::response('NOT_FOUND', 'No such screen.', 404);
        }
        $screen->delete();

        return new JsonResponse(null, 204);
    }

    /**
     * @return array<string, mixed>
     */
    private function screenJson(SavedScreen $screen): array
    {
        return [
            'id' => $screen->id,
            'name' => $screen->name,
            'filters' => $screen->filters,
            'sort' => $screen->sort,
            'updated_at' => $screen->updated_at->toIso8601String(),
        ];
    }
}
