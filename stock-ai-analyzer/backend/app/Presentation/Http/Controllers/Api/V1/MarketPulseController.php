<?php

declare(strict_types=1);

namespace App\Presentation\Http\Controllers\Api\V1;

use App\Application\Services\QuickTrendHealth;
use App\Domain\Market\Models\MarketPulse;
use App\Presentation\Http\ApiError;
use Illuminate\Http\JsonResponse;

/**
 * The latest market pulse: shared reference data like the scanner, so authentication only.
 */
final class MarketPulseController
{
    public function show(QuickTrendHealth $health): JsonResponse
    {
        $pulse = MarketPulse::query()->orderByDesc('as_of')->first();

        if ($pulse === null) {
            return ApiError::response(
                'PULSE_NOT_BUILT',
                'The market pulse has not been built yet. It is built after each nightly price sync.',
                404,
            );
        }

        return new JsonResponse([
            'data' => $pulse->payload,
            'meta' => [
                'as_of' => $pulse->as_of->toDateString(),
                'built_at' => $pulse->updated_at?->toIso8601ZuluString(),
                // Whether the setup is still paying, from the weekly and monthly re-tests.
                'health' => $health(),
            ],
        ]);
    }
}
