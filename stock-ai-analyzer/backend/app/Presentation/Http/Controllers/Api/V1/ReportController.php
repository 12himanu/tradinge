<?php

declare(strict_types=1);

namespace App\Presentation\Http\Controllers\Api\V1;

use App\Application\Services\Reports\AlphaPositionDetail;
use App\Application\Services\Reports\AlphaReport;
use App\Application\Services\Reports\HotlistReport;
use App\Application\Services\Reports\PulseReport;
use App\Domain\Market\Models\AlphaPosition;
use App\Presentation\Http\ApiError;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Report cards: what the hotlist, the alpha portfolio and the daily pulse said, set against what
 * the market did afterwards. Shared reference data like the pages they grade: authentication only.
 */
final class ReportController
{
    private const int DEFAULT_PER_GROUP = 10;

    private const int MAX_PER_GROUP = 25;

    public function hotlist(Request $request, HotlistReport $report): JsonResponse
    {
        $request->validate([
            'on' => ['nullable', 'date_format:Y-m-d'],
            'per_group' => ['nullable', 'integer', 'min:1', 'max:'.self::MAX_PER_GROUP],
        ]);

        $data = $report->build(
            $request->string('on')->toString() ?: null,
            $request->integer('per_group', self::DEFAULT_PER_GROUP),
        );

        return $data === null
            ? ApiError::response('NOT_SCANNED', 'Nothing has been scanned yet.', 404)
            : new JsonResponse(['data' => $data]);
    }

    public function alpha(AlphaReport $report): JsonResponse
    {
        $data = $report->build();

        return $data === null
            ? ApiError::response('ALPHA_NOT_BUILT', 'The alpha portfolio has not been reviewed yet.', 404)
            : new JsonResponse(['data' => $data]);
    }

    public function alphaPosition(AlphaPosition $position, AlphaPositionDetail $detail): JsonResponse
    {
        return new JsonResponse(['data' => $detail->build($position)]);
    }

    /**
     * The alpha portfolio as an NPR paper account. Capital defaults to the account size in the
     * user's settings, so the numbers read like their own account.
     */
    public function pulse(Request $request, PulseReport $report): JsonResponse
    {
        $request->validate(['on' => ['nullable', 'date_format:Y-m-d']]);

        $data = $report->build($request->string('on')->toString() ?: null);

        return $data === null
            ? ApiError::response('PULSE_NOT_BUILT', 'No market pulse has been built yet.', 404)
            : new JsonResponse(['data' => $data]);
    }
}
