<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Pump-and-dump watch (P9-08): one row per share and floorsheet session that shows a pump-like
 * stage (accumulation, markup, distribution, collapse) or a raw-trade red flag. Kept as history,
 * so a change of stage can raise an alert. A pattern, never a finding of manipulation.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('broker_signals', function (Blueprint $table) {
            $table->id();
            $table->foreignId('stock_id')->constrained()->cascadeOnDelete();
            $table->date('session');
            $table->string('stage', 16)->nullable();
            $table->jsonb('details');
            $table->timestampsTz();

            $table->unique(['stock_id', 'session']);
            $table->index(['session', 'stage']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('broker_signals');
    }
};
