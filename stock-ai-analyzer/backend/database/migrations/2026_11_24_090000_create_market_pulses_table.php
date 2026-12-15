<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * One market pulse per trading day (Phase 7.5): what is working today, this week and this month,
 * and the quick-trend signals and running trades.
 *
 * Stored whole, as the engine returned it. It is read as one page and never queried by field, and
 * keeping the engine's exact answer means the page shows what was computed that evening, not a
 * reconstruction.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('market_pulses', function (Blueprint $table) {
            $table->id();
            $table->date('as_of')->unique();
            $table->unsignedInteger('stock_count');
            $table->unsignedInteger('signal_count')->default(0);
            $table->jsonb('payload');
            $table->string('engine_version', 64)->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('market_pulses');
    }
};
