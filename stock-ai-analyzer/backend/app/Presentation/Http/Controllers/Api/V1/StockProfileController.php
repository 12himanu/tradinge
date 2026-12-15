<?php

declare(strict_types=1);

namespace App\Presentation\Http\Controllers\Api\V1;

use App\Application\Services\BuildStockProfile;
use App\Domain\Analysis\Exceptions\EngineRequestFailed;
use App\Domain\Analysis\Exceptions\EngineUnavailable;
use App\Domain\Market\Models\Stock;
use App\Presentation\Http\ApiError;
use Illuminate\Http\JsonResponse;

/**
 * The trader's view of one stock: tickets, probability and the numbers a professional checks.
 */
final class StockProfileController
{
    public function __invoke(Stock $stock, BuildStockProfile $build): JsonResponse
    {
        try {
            $profile = $build($stock);
        } catch (EngineUnavailable) {
            return ApiError::response('ENGINE_UNAVAILABLE', 'The analysis engine is not reachable right now.', 503);
        } catch (EngineRequestFailed $e) {
            return ApiError::response($e->errorCode, $e->getMessage(), 502);
        }

        if ($profile === null) {
            return ApiError::response(
                'INSUFFICIENT_DATA',
                "{$stock->symbol} needs at least ".BuildStockProfile::MIN_BARS.' daily bars for a profile.',
                404,
            );
        }

        return new JsonResponse(['data' => $profile]);
    }
}
