<?php

declare(strict_types=1);

use App\Domain\Terminal\PumpStage;

/**
 * 80 quiet bars at 100 on volume 1000, then optional extra closes (each on `$volume`).
 *
 * @param  list<float>  $closes
 * @return list<array{high: float, low: float, close: float, volume: float}>
 */
function pumpBars(array $closes, float $volume = 5000): array
{
    $bars = [];
    for ($i = 0; $i < 80; $i++) {
        $bars[] = ['high' => 100.0, 'low' => 100.0, 'close' => 100.0, 'volume' => 1000.0];
    }
    foreach ($closes as $c) {
        $bars[] = ['high' => $c, 'low' => $c, 'close' => $c, 'volume' => $volume];
    }

    return $bars;
}

/** @return list<float> ten closes rising 3% a day from 100: +34% in all */
function pumpRun(): array
{
    return array_map(static fn (int $k): float => round(100 * 1.03 ** $k, 4), range(1, 10));
}

it('marks a fast run on heavy volume as a markup', function () {
    $bars = pumpBars(pumpRun());
    expect(PumpStage::markupAt($bars, 89))->toBeTrue()
        ->and(PumpStage::classify($bars, [], false))->toMatchArray(['stage' => PumpStage::MARKUP])
        ->and(PumpStage::classify($bars, [], false)['evidence']['run_pct'])->toEqual(34.4);
});

it('does not call the same run on ordinary volume a markup', function () {
    expect(PumpStage::markupAt(pumpBars(pumpRun(), 1000), 89))->toBeFalse();
});

it('counts three near-limit-up days as a markup even under a 25% run', function () {
    // Three +9.6% days, knocked back between them: the run is only +9.6%.
    $closes = [100.0, 100.0, 100.0, 100.0, 100.0, 109.6, 100.0, 109.6, 100.0, 109.6];
    expect(PumpStage::markupAt(pumpBars($closes), 89))->toBeTrue()
        // Two limit days are not enough.
        ->and(PumpStage::markupAt(pumpBars([...array_fill(0, 7, 100.0), 109.6, 100.0, 109.6]), 89))->toBeFalse();
});

it('ignores a jump beyond the daily band (a bonus or rights adjustment)', function () {
    $closes = array_fill(0, 10, 140.0);
    expect(PumpStage::markupAt(pumpBars($closes), 89))->toBeFalse();
});

it('calls distribution when the leaders sell near the high, collapse after a 20% fall', function () {
    $near = pumpBars([...pumpRun(), 132.0, 131.0, 130.0]);
    $selling = [-10.0, 5.0, -20.0, -5.0, 1.0];
    expect(PumpStage::classify($near, $selling, false)['stage'])->toBe(PumpStage::DISTRIBUTION)
        ->and(PumpStage::classify($near, [-1.0, 5.0, 5.0, 5.0, 1.0], false)['stage'])->toBe(PumpStage::MARKUP);

    $fallen = pumpBars([...pumpRun(), 120.0, 105.0]);
    expect(PumpStage::classify($fallen, [], false)['stage'])->toBe(PumpStage::COLLAPSE)
        ->and(PumpStage::classify($fallen, [], false)['evidence']['from_high_pct'])->toBeLessThan(-20);
});

it('calls quiet accumulation only near the low on ordinary volume', function () {
    $quiet = pumpBars([100.0, 100.0, 100.0], 1000);
    expect(PumpStage::classify($quiet, [], true)['stage'])->toBe(PumpStage::ACCUMULATION)
        ->and(PumpStage::classify($quiet, [], false)['stage'])->toBeNull();

    // 15% above the 20-session low: no longer "quiet".
    $risen = pumpBars([100.0, 108.0, 115.0], 1000);
    expect(PumpStage::classify($risen, [], true)['stage'])->toBeNull();
});
