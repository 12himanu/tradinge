<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Fees and tax by date (P10-01). A trade pays the schedule in force on its own date, so a 2024
 * sale keeps the 7.5% gains tax while a sale after 2026-09-22 pays 5%.
 *
 * NEPSE's single `exchanges.fee_schedule` becomes three dated rows and its column is emptied ({});
 * exchanges without rows keep using the column (Exchange::feeScheduleOn).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('fee_schedules', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('exchange_id')->constrained()->cascadeOnDelete();
            $table->date('effective_from');
            $table->jsonb('schedule');
            $table->text('source_note');
            $table->string('source_url', 500)->nullable();
            $table->timestampTz('verified_at')->nullable();
            $table->timestampsTz();
            $table->unique(['exchange_id', 'effective_from']);
        });

        $nepse = DB::table('exchanges')->where('code', 'NEPSE')->first(['id', 'fee_schedule']);
        if ($nepse === null) {
            return; // a fresh database: the seeder writes the rows
        }
        $base = is_string($nepse->fee_schedule) ? json_decode($nepse->fee_schedule, true) : null;
        if (! is_array($base) || $base === []) {
            return;
        }

        $now = now();
        foreach (self::nepsePeriods($base) as $period) {
            DB::table('fee_schedules')->insert([
                'exchange_id' => $nepse->id,
                'effective_from' => $period['effective_from'],
                'schedule' => json_encode($period['schedule']),
                'source_note' => $period['source_note'],
                'source_url' => $period['source_url'],
                'verified_at' => $period['verified_at'],
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }
        DB::table('exchanges')->where('id', $nepse->id)->update(['fee_schedule' => '{}']);
    }

    public function down(): void
    {
        $first = DB::table('fee_schedules')
            ->join('exchanges', 'exchanges.id', '=', 'fee_schedules.exchange_id')
            ->where('exchanges.code', 'NEPSE')
            ->orderByDesc('effective_from')
            ->value('schedule');
        if (is_string($first)) {
            DB::table('exchanges')->where('code', 'NEPSE')->update(['fee_schedule' => $first]);
        }
        Schema::dropIfExists('fee_schedules');
    }

    /**
     * The same three periods as ExchangeSeeder::nepseFeePeriods, built on the stored schedule so a
     * hand-edited commission table carries over. Inlined because a migration must not depend on
     * application code that may change later.
     *
     * @param  array<string, mixed>  $base
     * @return list<array{effective_from: string, schedule: array<string, mixed>, source_note: string, source_url: string|null, verified_at: string|null}>
     */
    private static function nepsePeriods(array $base): array
    {
        $tax = fn (float $short, float $long): array => array_merge($base, [
            'capital_gains_tax_pct' => ['short_term' => $short, 'long_term' => $long, 'long_term_after_days' => 365],
        ]);

        return [
            [
                'effective_from' => '1900-01-01',
                'schedule' => $tax(7.5, 5.0),
                'source_note' => 'Commission slabs as cited in 2024 (SEBON, Jestha 2081). Gains tax 7.5% / 5%, the rates the app has always used; not verified for years before FY 2082/83.',
                'source_url' => null,
                'verified_at' => null,
            ],
            [
                'effective_from' => '2026-05-30',
                'schedule' => $tax(10.0, 7.5),
                'source_note' => 'FY 2083/84 budget raised gains tax to 10% (held 365 days or less) and 7.5% (longer). Start date assumed as the day after the 2026-05-29 budget speech; to verify.',
                'source_url' => 'https://www.sharesansar.com/newsdetail/government-increases-capital-gains-tax-on-stock-market-earnings-2026-05-29',
                'verified_at' => null,
            ],
            [
                'effective_from' => '2026-09-22',
                'schedule' => $tax(5.0, 3.75),
                'source_note' => 'Nepal Gazette 2026-09-22: resident individuals pay 5% (held 365 days or less) and 3.75% (longer). Rates confirmed by the user 2026-12-15; commission slabs still unverified.',
                'source_url' => 'https://www.sharesansar.com/newsdetail/capital-gains-tax-rates-reduced-decision-published-in-gazette-2026-09-22',
                'verified_at' => null,
            ],
        ];
    }
};
