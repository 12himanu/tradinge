<?php

declare(strict_types=1);

namespace App\Presentation\Http\Controllers\Api\V1;

use App\Application\Services\Terminal\TerminalPortfolio;
use App\Domain\Analysis\Exceptions\EngineRequestFailed;
use App\Domain\Analysis\Exceptions\EngineUnavailable;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Models\Stock;
use App\Domain\Terminal\Enums\AlertKind;
use App\Domain\Terminal\Models\Alert;
use App\Domain\Terminal\Models\AlertNotification;
use App\Domain\Terminal\Models\Watchlist;
use App\Presentation\Http\ApiError;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

/**
 * The terminal's personal functions (Phase 8.4): watchlists (`WL`), the book (`PORT`) and alerts
 * (`ALRT`). Every row belongs to one user; another user's id answers 404, not 403, so ids do not
 * leak whether something exists.
 */
final class TerminalBookController
{
    private const string NAME_RULE = 'regex:/^[A-Za-z0-9][A-Za-z0-9 _-]*$/';

    // ------------------------------------------------------------------------------ watchlists

    public function watchlists(Request $request): JsonResponse
    {
        $lists = Watchlist::query()->where('user_id', $this->user($request)->id)->with('stocks:id,symbol')->orderBy('name')->get();

        return new JsonResponse(['data' => $lists->map(fn (Watchlist $w): array => $this->watchlistJson($w))->all()]);
    }

    public function createWatchlist(Request $request): JsonResponse
    {
        $user = $this->user($request);
        $input = $request->validate([
            'name' => ['required', 'string', 'max:40', self::NAME_RULE, Rule::unique('watchlists')->where('user_id', $user->id)],
        ]);
        $list = Watchlist::query()->create(['user_id' => $user->id, 'name' => trim((string) $input['name'])]);

        return new JsonResponse(['data' => $this->watchlistJson($list->load('stocks:id,symbol'))], 201);
    }

    public function deleteWatchlist(Request $request, Watchlist $watchlist): JsonResponse
    {
        if ($watchlist->user_id !== $this->user($request)->id) {
            return $this->notFound();
        }
        $watchlist->delete();

        return new JsonResponse(null, 204);
    }

    public function addItem(Request $request, Watchlist $watchlist): JsonResponse
    {
        if ($watchlist->user_id !== $this->user($request)->id) {
            return $this->notFound();
        }
        $input = $request->validate(['symbol' => ['required', 'string', 'max:20']]);
        $stock = Stock::query()->where('symbol', strtoupper(trim((string) $input['symbol'])))->first();
        if ($stock === null) {
            return ApiError::response('VALIDATION_FAILED', "No share called {$input['symbol']}.", 422);
        }
        if ($watchlist->stocks()->count() >= Watchlist::MAX_ITEMS) {
            return ApiError::response('VALIDATION_FAILED', 'A watchlist holds at most '.Watchlist::MAX_ITEMS.' shares.', 422);
        }
        $watchlist->stocks()->syncWithoutDetaching([$stock->id]);

        return new JsonResponse(['data' => $this->watchlistJson($watchlist->load('stocks:id,symbol'))]);
    }

    public function removeItem(Request $request, Watchlist $watchlist, string $symbol): JsonResponse
    {
        if ($watchlist->user_id !== $this->user($request)->id) {
            return $this->notFound();
        }
        $stock = Stock::query()->where('symbol', strtoupper($symbol))->first();
        if ($stock !== null) {
            $watchlist->stocks()->detach($stock->id);
        }

        return new JsonResponse(['data' => $this->watchlistJson($watchlist->load('stocks:id,symbol'))]);
    }

    // ------------------------------------------------------------------------------- portfolio

    public function portfolio(Request $request, TerminalPortfolio $portfolio): JsonResponse
    {
        try {
            return new JsonResponse(['data' => $portfolio($this->user($request))]);
        } catch (EngineUnavailable) {
            return ApiError::response('ENGINE_UNAVAILABLE', 'The analysis engine is not reachable right now.', 503);
        } catch (EngineRequestFailed $e) {
            return ApiError::response($e->errorCode, $e->getMessage(), 502);
        }
    }

    // ---------------------------------------------------------------------------------- alerts

    public function alerts(Request $request): JsonResponse
    {
        $user = $this->user($request);
        $alerts = Alert::query()->where('user_id', $user->id)->with('stock:id,symbol')->orderByDesc('active')->orderByDesc('id')->get();
        $notifications = AlertNotification::query()->where('user_id', $user->id)->with('stock:id,symbol')
            ->orderByDesc('session')->orderByDesc('id')->limit(50)->get();

        return new JsonResponse(['data' => [
            'alerts' => $alerts->map(fn (Alert $a): array => $this->alertJson($a))->all(),
            'notifications' => $notifications->map(static fn (AlertNotification $n): array => [
                'id' => $n->id,
                'kind' => $n->kind,
                'symbol' => $n->stock?->symbol,
                'session' => $n->session->toDateString(),
                'message' => $n->message,
                'read' => $n->read_at !== null,
                'created_at' => $n->created_at->toIso8601String(),
            ])->all(),
            'unread' => AlertNotification::query()->where('user_id', $user->id)->whereNull('read_at')->count(),
        ]]);
    }

    public function createAlert(Request $request): JsonResponse
    {
        $user = $this->user($request);
        $input = $request->validate([
            'symbol' => ['required', 'string', 'max:20'],
            'kind' => ['required', Rule::enum(AlertKind::class)],
            'threshold' => ['nullable', 'numeric', 'gt:0', 'max:100000000'],
        ]);
        $kind = AlertKind::from((string) $input['kind']);
        if ($kind->needsThreshold() && ! isset($input['threshold'])) {
            return ApiError::response('VALIDATION_FAILED', 'This alert needs a number.', 422, ['threshold' => ['This alert needs a number.']]);
        }
        $stock = Stock::query()->where('symbol', strtoupper(trim((string) $input['symbol'])))->first();
        if ($stock === null) {
            return ApiError::response('VALIDATION_FAILED', "No share called {$input['symbol']}.", 422, ['symbol' => ['Unknown share.']]);
        }
        if (Alert::query()->where('user_id', $user->id)->count() >= Alert::MAX_PER_USER) {
            return ApiError::response('VALIDATION_FAILED', 'You can keep at most '.Alert::MAX_PER_USER.' alerts. Delete some first.', 422);
        }

        $alert = Alert::query()->create([
            'user_id' => $user->id,
            'stock_id' => $stock->id,
            'kind' => $kind,
            'threshold' => $kind->needsThreshold() ? $input['threshold'] : null,
            'active' => true,
        ]);

        return new JsonResponse(['data' => $this->alertJson($alert->load('stock:id,symbol'))], 201);
    }

    public function deleteAlert(Request $request, Alert $alert): JsonResponse
    {
        if ($alert->user_id !== $this->user($request)->id) {
            return $this->notFound();
        }
        $alert->delete();

        return new JsonResponse(null, 204);
    }

    public function markRead(Request $request): JsonResponse
    {
        AlertNotification::query()->where('user_id', $this->user($request)->id)->whereNull('read_at')->update(['read_at' => now()]);

        return new JsonResponse(null, 204);
    }

    // --------------------------------------------------------------------------------- helpers

    private function user(Request $request): User
    {
        /** @var User */
        return $request->user();
    }

    private function notFound(): JsonResponse
    {
        return ApiError::response('NOT_FOUND', 'Not found.', 404);
    }

    /**
     * @return array<string, mixed>
     */
    private function watchlistJson(Watchlist $list): array
    {
        return ['id' => $list->id, 'name' => $list->name, 'symbols' => $list->stocks->pluck('symbol')->values()->all()];
    }

    /**
     * @return array<string, mixed>
     */
    private function alertJson(Alert $alert): array
    {
        return [
            'id' => $alert->id,
            'symbol' => $alert->stock?->symbol,
            'kind' => $alert->kind->value,
            'threshold' => $alert->threshold === null ? null : (float) $alert->threshold,
            'active' => $alert->active,
            'last_triggered_on' => $alert->last_triggered_on?->toDateString(),
        ];
    }
}
