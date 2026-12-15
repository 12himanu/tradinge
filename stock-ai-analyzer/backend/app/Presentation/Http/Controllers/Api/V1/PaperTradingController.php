<?php

declare(strict_types=1);

namespace App\Presentation\Http\Controllers\Api\V1;

use App\Application\Services\Paper\PaperBroker;
use App\Application\Services\Paper\PaperDesk;
use App\Application\Services\Paper\PaperStockReport;
use App\Domain\Identity\Models\User;
use App\Domain\Market\Models\Exchange;
use App\Presentation\Http\ApiError;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The paper-trading desk: every model run as an NPR account, and the comparison between them.
 * The starting capital defaults to the user's account size; the fees are their exchange's.
 */
final class PaperTradingController
{
    public const float DEFAULT_CAPITAL = 1_000_000.0;

    public function index(Request $request, PaperDesk $desk): JsonResponse
    {
        [$capital, $exchange, $fill] = $this->settings($request);

        return new JsonResponse(['data' => $desk->leaderboard($capital, $exchange, $fill)]);
    }

    public function show(Request $request, string $account, PaperDesk $desk): JsonResponse
    {
        if (! $desk->has($account)) {
            return ApiError::response('PAPER_ACCOUNT_NOT_FOUND', "There is no paper account called {$account}.", 404);
        }
        [$capital, $exchange, $fill] = $this->settings($request);
        $data = $desk->account($account, $capital, $exchange, $fill);

        return $data === null
            ? ApiError::response('PAPER_ACCOUNT_EMPTY', 'This model has not given a signal yet, so its paper account has not started.', 404)
            : new JsonResponse(['data' => $data]);
    }

    public function stock(Request $request, string $symbol, PaperStockReport $report): JsonResponse
    {
        [$capital, $exchange, $fill] = $this->settings($request);
        $data = $report->build($symbol, $capital, $exchange, $fill);

        return $data === null
            ? ApiError::response('STOCK_NOT_FOUND', "There is no share called {$symbol}.", 404)
            : new JsonResponse(['data' => $data]);
    }

    /**
     * @return array{0: float, 1: Exchange|null, 2: string}
     */
    private function settings(Request $request): array
    {
        $request->validate([
            'capital' => ['nullable', 'numeric', 'min:10000', 'max:1000000000'],
            'fill' => ['nullable', 'in:'.PaperBroker::NEXT_OPEN.','.PaperBroker::SIGNAL_CLOSE],
        ]);
        /** @var User $user */
        $user = $request->user();
        $settings = is_array($user->settings) ? $user->settings : [];
        $default = is_numeric($settings['account_size'] ?? null) && (float) $settings['account_size'] >= 10000
            ? (float) $settings['account_size']
            : self::DEFAULT_CAPITAL;
        $capital = $request->filled('capital') ? (float) $request->input('capital') : $default;
        $exchange = $user->defaultExchange ?? Exchange::query()->where('code', 'NEPSE')->first();

        return [$capital, $exchange, $request->string('fill')->toString() ?: PaperBroker::NEXT_OPEN];
    }
}
