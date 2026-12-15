<?php

declare(strict_types=1);

namespace Database\Seeders;

use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\FeeSchedule;
use Illuminate\Database\Seeder;

/**
 * Exchange rules are configuration. Values marked `verified: false` are commonly cited figures that
 * must be checked against current NEPSE/SEBON circulars before net R:R is relied on.
 */
class ExchangeSeeder extends Seeder
{
    public function run(): void
    {
        foreach ($this->exchanges() as $exchange) {
            Exchange::query()->updateOrCreate(['code' => $exchange['code']], $exchange);
        }

        $nepse = Exchange::query()->where('code', 'NEPSE')->firstOrFail();
        foreach (self::nepseFeePeriods() as $period) {
            // verified_at is left alone on re-seed, so a schedule checked by hand stays checked.
            FeeSchedule::query()->updateOrCreate(
                ['exchange_id' => $nepse->id, 'effective_from' => $period['effective_from']],
                $period,
            );
        }
    }

    /**
     * NEPSE fees and capital gains tax by date (P10-01). A trade pays the row in force on its own
     * date. Gains tax is for resident individuals; the long-term rate applies to shares held more
     * than 365 days. Mirrored by the engine's config/gains_tax.yaml.
     *
     * @return list<array{effective_from: string, schedule: array<string, mixed>, source_note: string, source_url: string|null}>
     */
    public static function nepseFeePeriods(): array
    {
        $base = [
            'verified' => false,
            'broker_commission' => [
                ['up_to' => 50_000, 'rate_pct' => 0.36],
                ['up_to' => 500_000, 'rate_pct' => 0.33],
                ['up_to' => 2_000_000, 'rate_pct' => 0.31],
                ['up_to' => 10_000_000, 'rate_pct' => 0.27],
                ['up_to' => null, 'rate_pct' => 0.24],
            ],
            'min_commission' => 10,
            'regulator_fee_pct' => 0.015,
            'dp_charge_per_scrip' => 25,
        ];
        $tax = fn (float $short, float $long): array => $base + [
            'capital_gains_tax_pct' => ['short_term' => $short, 'long_term' => $long, 'long_term_after_days' => 365],
        ];

        return [
            [
                'effective_from' => '1900-01-01',
                'schedule' => $tax(7.5, 5.0),
                'source_note' => 'Commission slabs as cited in 2024 (SEBON, Jestha 2081). Gains tax 7.5% / 5%, the rates the app has always used; not verified for years before FY 2082/83.',
                'source_url' => null,
            ],
            [
                'effective_from' => '2026-05-30',
                'schedule' => $tax(10.0, 7.5),
                'source_note' => 'FY 2083/84 budget raised gains tax to 10% (held 365 days or less) and 7.5% (longer). Start date assumed as the day after the 2026-05-29 budget speech; to verify.',
                'source_url' => 'https://www.sharesansar.com/newsdetail/government-increases-capital-gains-tax-on-stock-market-earnings-2026-05-29',
            ],
            [
                'effective_from' => '2026-09-22',
                'schedule' => $tax(5.0, 3.75),
                'source_note' => 'Nepal Gazette 2026-09-22: resident individuals pay 5% (held 365 days or less) and 3.75% (longer). Rates confirmed by the user 2026-12-15; commission slabs still unverified.',
                'source_url' => 'https://www.sharesansar.com/newsdetail/capital-gains-tax-rates-reduced-decision-published-in-gazette-2026-09-22',
            ],
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function exchanges(): array
    {
        return [
            [
                'code' => 'NEPSE',
                'name' => 'Nepal Stock Exchange',
                'country' => 'NP',
                'timezone' => 'Asia/Kathmandu',
                'currency' => 'NPR',
                // Monday–Friday (ISO weekday numbers). NEPSE moved off the Sunday–Thursday week in
                // April 2026; see 2026_09_19_090100_correct_nepse_trading_days.
                'trading_days' => [1, 2, 3, 4, 5],
                'session_open' => '11:00:00',
                'session_close' => '15:00:00',
                'price_band_pct' => 10.00,
                'tick_size' => 0.1,
                'lot_size' => 10,
                'allows_short_selling' => false,
                // Fees and tax by date live in `fee_schedules` (nepseFeePeriods).
                'fee_schedule' => [],
                'holidays' => [],
            ],
            [
                'code' => 'NASDAQ',
                'name' => 'Nasdaq Stock Market',
                'country' => 'US',
                'timezone' => 'America/New_York',
                'currency' => 'USD',
                'trading_days' => [1, 2, 3, 4, 5],
                'session_open' => '09:30:00',
                'session_close' => '16:00:00',
                'price_band_pct' => null,
                'tick_size' => 0.01,
                'lot_size' => 1,
                'allows_short_selling' => true,
                'fee_schedule' => ['verified' => false],
                'holidays' => [],
            ],
            [
                'code' => 'NSE',
                'name' => 'National Stock Exchange of India',
                'country' => 'IN',
                'timezone' => 'Asia/Kolkata',
                'currency' => 'INR',
                'trading_days' => [1, 2, 3, 4, 5],
                'session_open' => '09:15:00',
                'session_close' => '15:30:00',
                'price_band_pct' => null,
                'tick_size' => 0.05,
                'lot_size' => 1,
                'allows_short_selling' => true,
                'fee_schedule' => ['verified' => false],
                'holidays' => [],
            ],
        ];
    }
}
