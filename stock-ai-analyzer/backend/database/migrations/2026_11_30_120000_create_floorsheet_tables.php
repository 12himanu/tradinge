<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Floorsheet and broker flows (P8-20), from merolagani's daily floorsheet.
 *
 * - `floorsheet_days`: one row per session fetched, with merolagani's stated totals and what was
 *   imported, so a day is "complete" only when the two agree, and a backfill can resume.
 * - `floorsheet_trades`: the raw trades, kept 30 days (40k–86k a session).
 * - `broker_flows`: what each broker bought and sold of each share each session; this is what the
 *   `BRKR` panel reads, and it is kept.
 * - `brokers`: broker numbers and the names merolagani shows for them.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('brokers', function (Blueprint $table) {
            $table->unsignedSmallInteger('broker_no')->primary();
            $table->string('name', 160);
            $table->timestampsTz();
        });

        Schema::create('floorsheet_days', function (Blueprint $table) {
            $table->date('session')->primary();
            $table->string('status', 12); // complete | partial | empty
            $table->unsignedInteger('records')->default(0);
            $table->unsignedInteger('imported')->default(0);
            $table->decimal('stated_quantity', 18, 2)->nullable();
            $table->decimal('imported_quantity', 18, 2)->default(0);
            $table->decimal('stated_amount', 20, 2)->nullable();
            $table->decimal('unmatched_quantity', 18, 2)->default(0);
            $table->timestampTz('fetched_at');
            $table->timestampsTz();
        });

        Schema::create('floorsheet_trades', function (Blueprint $table) {
            $table->unsignedBigInteger('contract_no')->primary();
            $table->date('session');
            $table->foreignId('stock_id')->nullable()->constrained()->nullOnDelete();
            $table->string('symbol', 24);
            $table->unsignedSmallInteger('buyer');
            $table->unsignedSmallInteger('seller');
            $table->decimal('quantity', 14, 2);
            $table->decimal('rate', 14, 2);
            $table->decimal('amount', 18, 2);

            $table->index('session');
            $table->index(['stock_id', 'session']);
        });

        Schema::create('broker_flows', function (Blueprint $table) {
            $table->id();
            $table->foreignId('stock_id')->constrained()->cascadeOnDelete();
            $table->date('session');
            $table->unsignedSmallInteger('broker_no');
            $table->decimal('buy_quantity', 16, 2)->default(0);
            $table->decimal('sell_quantity', 16, 2)->default(0);
            $table->decimal('buy_amount', 18, 2)->default(0);
            $table->decimal('sell_amount', 18, 2)->default(0);
            $table->unsignedInteger('buy_trades')->default(0);
            $table->unsignedInteger('sell_trades')->default(0);

            $table->unique(['stock_id', 'session', 'broker_no']);
            $table->index('session');
            $table->index(['broker_no', 'session']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('broker_flows');
        Schema::dropIfExists('floorsheet_trades');
        Schema::dropIfExists('floorsheet_days');
        Schema::dropIfExists('brokers');
    }
};
