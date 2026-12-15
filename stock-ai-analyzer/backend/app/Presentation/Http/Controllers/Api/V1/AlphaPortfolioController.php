<?php

declare(strict_types=1);

namespace App\Presentation\Http\Controllers\Api\V1;

use App\Domain\Market\Models\AlphaPosition;
use App\Domain\Market\Models\AlphaReview;
use App\Presentation\Http\ApiError;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The alpha portfolio (Phase 7.9): the latest weekly review, the running record since the first
 * review, and the log of what came in and went out each week. Shared reference data, like the
 * strategies report: authentication only.
 */
final class AlphaPortfolioController
{
    /** Weeks of the in-and-out log returned (about a year). */
    private const int LOG_WEEKS = 52;

    /**
     * `?as_of=YYYY-MM-DD` opens an earlier week's review exactly as it stood then: the record,
     * the NAV chain and the log stop at that review.
     */
    public function show(Request $request): JsonResponse
    {
        $request->validate(['as_of' => ['nullable', 'date_format:Y-m-d']]);
        $asOf = $request->string('as_of')->toString() ?: null;

        $latest = AlphaReview::query()
            ->when($asOf !== null, fn ($q) => $q->where('as_of', $asOf))
            ->orderByDesc('as_of')
            ->first();

        if ($latest === null) {
            return ApiError::response(
                'ALPHA_NOT_BUILT',
                'The alpha portfolio has not been reviewed yet. It is reviewed every Friday evening.',
                404,
            );
        }

        $cutoff = $latest->as_of->toDateString();
        $reviews = AlphaReview::query()
            ->where('as_of', '<=', $cutoff)
            ->orderBy('as_of')
            ->get(['id', 'as_of', 'nav', 'benchmark_nav', 'week_return_pct', 'benchmark_week_pct', 'entries', 'exits']);
        $first = $reviews->first();
        $closed = AlphaPosition::query()->whereNotNull('closed_on')->where('closed_on', '<=', $cutoff)->get(['net_return_pct']);
        $wins = $closed->filter(fn (AlphaPosition $p): bool => ($p->net_return_pct ?? 0.0) > 0)->count();

        $logged = $reviews->filter(fn (AlphaReview $r): bool => $r->entries + $r->exits > 0)
            ->sortByDesc('as_of')
            ->take(self::LOG_WEEKS);
        $ids = $logged->pluck('id');
        $opened = AlphaPosition::query()->whereIn('opened_review_id', $ids)->orderBy('entry_rank')->get()->groupBy('opened_review_id');
        $exited = AlphaPosition::query()->whereIn('closed_review_id', $ids)->orderBy('symbol')->get()->groupBy('closed_review_id');

        return new JsonResponse([
            'data' => [
                'review' => $latest->payload,
                'record' => [
                    'started_on' => $first?->as_of->toDateString(),
                    'reviews' => $reviews->count(),
                    'nav' => round($latest->nav, 2),
                    'benchmark_nav' => round($latest->benchmark_nav, 2),
                    'return_pct' => round($latest->nav / AlphaReview::START_NAV * 100 - 100, 2),
                    'benchmark_return_pct' => round($latest->benchmark_nav / AlphaReview::START_NAV * 100 - 100, 2),
                    'open_positions' => AlphaPosition::query()->where('opened_on', '<=', $cutoff)
                        ->where(fn ($q) => $q->whereNull('closed_on')->orWhere('closed_on', '>', $cutoff))->count(),
                    'closed_trades' => $closed->count(),
                    'win_rate_pct' => $closed->isEmpty() ? null : round($wins / $closed->count() * 100, 1),
                    'average_net_pct' => $closed->isEmpty() ? null : round((float) $closed->avg('net_return_pct'), 2),
                ],
                'nav' => $reviews->map(fn (AlphaReview $r): array => [
                    'as_of' => $r->as_of->toDateString(),
                    'nav' => round($r->nav, 2),
                    'benchmark_nav' => round($r->benchmark_nav, 2),
                    'week_return_pct' => $r->week_return_pct,
                    'benchmark_week_pct' => $r->benchmark_week_pct,
                ])->values()->all(),
                'changes' => $logged->map(fn (AlphaReview $r): array => [
                    'as_of' => $r->as_of->toDateString(),
                    'entries' => $opened->get($r->id, collect())->map(fn (AlphaPosition $p): array => [
                        'symbol' => $p->symbol,
                        'name' => $p->name,
                        'sector' => $p->sector,
                        'price' => $p->entry_price,
                        'rank' => $p->entry_rank,
                        'why' => $p->entry_why,
                        'still_held' => $p->closed_on === null,
                    ])->values()->all(),
                    'exits' => $exited->get($r->id, collect())->map(fn (AlphaPosition $p): array => [
                        'symbol' => $p->symbol,
                        'name' => $p->name,
                        'sector' => $p->sector,
                        'opened_on' => $p->opened_on->toDateString(),
                        'entry_price' => $p->entry_price,
                        'price' => $p->exit_price,
                        'net_return_pct' => $p->net_return_pct,
                        'weeks_held' => $p->weeks_held,
                        'code' => $p->exit_code,
                        'why' => $p->exit_why,
                    ])->values()->all(),
                ])->values()->all(),
            ],
            'meta' => [
                'as_of' => $latest->as_of->toDateString(),
                'built_at' => $latest->updated_at?->toIso8601ZuluString(),
                'stocks' => $latest->stock_count,
            ],
        ]);
    }
}
