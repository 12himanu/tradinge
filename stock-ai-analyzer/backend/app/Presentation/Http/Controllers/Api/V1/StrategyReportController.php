<?php

declare(strict_types=1);

namespace App\Presentation\Http\Controllers\Api\V1;

use App\Domain\Market\Models\StrategyReport;
use App\Presentation\Http\ApiError;
use Illuminate\Http\JsonResponse;

/**
 * The latest quant model and investor-style screens: shared reference data, authentication only.
 */
final class StrategyReportController
{
    public function show(): JsonResponse
    {
        $report = StrategyReport::query()->orderByDesc('as_of')->first();

        if ($report === null) {
            return ApiError::response(
                'STRATEGIES_NOT_BUILT',
                'The strategies report has not been built yet. It is built after each nightly price sync.',
                404,
            );
        }

        return new JsonResponse([
            'data' => $report->payload,
            'meta' => [
                'as_of' => $report->as_of->toDateString(),
                'built_at' => $report->updated_at?->toIso8601ZuluString(),
                'stocks' => $report->stock_count,
            ],
        ]);
    }
}
