<?php

declare(strict_types=1);

namespace App\Domain\Prediction\Enums;

use App\Domain\Shared\Enums\Concerns\HasValues;

/** Where a prediction was made: a chart the user analysed, or the nightly market scan (P7-47). */
enum PredictionSource: string
{
    use HasValues;

    case Analysis = 'analysis';
    case Scan = 'scan';
}
