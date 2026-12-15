<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * The weekly and monthly re-tests of the quick-trend setup (P7-23).
 *
 * Kept as dated history rather than overwritten: whether the setup is still paying is exactly the
 * question that needs a trail, and the latest weekly row is what switches new signals to
 * watch-only when the trailing year turns negative.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('quick_trend_reviews', function (Blueprint $table) {
            $table->id();
            $table->string('period', 16);
            $table->date('as_of');
            $table->date('starts_on');
            $table->unsignedInteger('stock_count');
            $table->unsignedInteger('trade_count');
            $table->decimal('average_r', 8, 3)->nullable();
            $table->jsonb('summary');
            $table->timestamps();

            $table->unique(['period', 'as_of']);
        });

        DB::statement(
            'ALTER TABLE quick_trend_reviews ADD CONSTRAINT quick_trend_reviews_period_check '
            ."CHECK (period IN ('weekly', 'monthly'))"
        );
    }

    public function down(): void
    {
        Schema::dropIfExists('quick_trend_reviews');
    }
};
