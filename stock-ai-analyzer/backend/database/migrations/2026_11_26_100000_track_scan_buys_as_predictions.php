<?php

declare(strict_types=1);

use Database\Support\PgCheck;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Scanner BUYs become predictions too (P7-47), so the Performance page scores the app's daily
 * picks and not only the charts a user chose to analyse.
 *
 * A prediction now comes from one of two sources. An `analysis` prediction keeps its analysis;
 * a `scan` prediction points at the market-scan row it was read from, and that pointer may go
 * when old scans are pruned, because the prediction carries every price it is scored on.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('predictions', function (Blueprint $table): void {
            $table->string('source', 12)->default('analysis')->after('id');
            $table->foreignId('market_scan_id')->nullable()->after('analysis_id')
                ->constrained('market_scans')->nullOnDelete();
        });

        DB::statement('ALTER TABLE predictions ALTER COLUMN analysis_id DROP NOT NULL');
        PgCheck::in('predictions', 'source', ['analysis', 'scan']);
        PgCheck::raw('predictions', 'predictions_analysis_source_check', "source <> 'analysis' OR analysis_id IS NOT NULL");

        // One scanner pick per stock per session and user: a re-scan of the same bar revises the
        // reading, never the prediction made from it.
        DB::statement(
            "CREATE UNIQUE INDEX predictions_scan_unique ON predictions (user_id, stock_id, as_of) WHERE source = 'scan'"
        );
        DB::statement('CREATE INDEX predictions_source_index ON predictions (source)');
    }

    public function down(): void
    {
        DB::statement(
            "DELETE FROM outcomes WHERE prediction_id IN (SELECT id FROM predictions WHERE source = 'scan')"
        );
        DB::statement(
            "UPDATE trade_journal_entries SET prediction_id = NULL WHERE prediction_id IN (SELECT id FROM predictions WHERE source = 'scan')"
        );
        DB::statement("DELETE FROM predictions WHERE source = 'scan'");

        DB::statement('DROP INDEX IF EXISTS predictions_scan_unique');
        DB::statement('DROP INDEX IF EXISTS predictions_source_index');
        DB::statement('ALTER TABLE predictions DROP CONSTRAINT IF EXISTS predictions_analysis_source_check');
        DB::statement('ALTER TABLE predictions DROP CONSTRAINT IF EXISTS predictions_source_check');
        DB::statement('ALTER TABLE predictions ALTER COLUMN analysis_id SET NOT NULL');

        Schema::table('predictions', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('market_scan_id');
            $table->dropColumn('source');
        });
    }
};
