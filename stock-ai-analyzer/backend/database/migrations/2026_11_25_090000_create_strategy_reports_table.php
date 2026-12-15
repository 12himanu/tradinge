<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The engine's daily strategies report (Phase 7.8): the Simons-style quant model with its
 * walk-forward backtest, and the investor-style screens.
 *
 * Stored whole, as the engine returned it, for the same reason as the market pulse: it is read as
 * one page, never queried by field, and the page should show what was computed that evening.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('strategy_reports', function (Blueprint $table) {
            $table->id();
            $table->date('as_of')->unique();
            $table->unsignedInteger('stock_count');
            $table->jsonb('payload');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('strategy_reports');
    }
};
