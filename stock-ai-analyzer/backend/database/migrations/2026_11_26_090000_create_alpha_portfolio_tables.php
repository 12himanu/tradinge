<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * The alpha portfolio (Phase 7.9): ten shares held about three months, reviewed every week.
 *
 * The engine is stateless, so the holdings live here. `alpha_reviews` holds one row per weekly
 * review with the engine's whole answer and the running value of the portfolio and the market.
 * `alpha_positions` holds every position ever taken, open or closed, so the in-and-out log is
 * a record that later reviews cannot rewrite.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('alpha_reviews', function (Blueprint $table) {
            $table->id();
            $table->date('as_of')->unique();
            $table->decimal('nav', 14, 4);
            $table->decimal('benchmark_nav', 14, 4);
            $table->decimal('week_return_pct', 8, 2)->nullable();
            $table->decimal('benchmark_week_pct', 8, 2)->nullable();
            $table->unsignedSmallInteger('entries')->default(0);
            $table->unsignedSmallInteger('exits')->default(0);
            $table->unsignedInteger('stock_count');
            $table->jsonb('payload');
            $table->timestamps();
        });

        Schema::create('alpha_positions', function (Blueprint $table) {
            $table->id();
            $table->foreignId('stock_id')->nullable()->constrained()->nullOnDelete();
            $table->string('symbol', 32);
            $table->string('name')->nullable();
            $table->string('sector')->nullable();

            $table->foreignId('opened_review_id')->constrained('alpha_reviews')->cascadeOnDelete();
            $table->date('opened_on');
            $table->decimal('entry_price', 14, 4);
            $table->unsignedInteger('entry_rank')->nullable();
            $table->decimal('entry_percentile', 5, 1)->nullable();
            $table->text('entry_why')->nullable();
            $table->jsonb('entry_reasons')->nullable();

            $table->foreignId('closed_review_id')->nullable()->constrained('alpha_reviews')->nullOnDelete();
            $table->date('closed_on')->nullable();
            $table->decimal('exit_price', 14, 4)->nullable();
            $table->string('exit_code', 16)->nullable();
            $table->text('exit_why')->nullable();
            $table->decimal('return_pct', 8, 2)->nullable();
            $table->decimal('net_return_pct', 8, 2)->nullable();
            $table->decimal('weeks_held', 6, 1)->nullable();
            $table->timestamps();

            $table->index('closed_on');
        });

        // A share is held at most once at a time, and a closed position carries its exit.
        DB::statement('create unique index alpha_positions_one_open_per_symbol on alpha_positions (symbol) where closed_on is null');
        DB::statement(<<<'SQL'
            alter table alpha_positions add constraint alpha_positions_closed_has_exit
            check ((closed_on is null) = (exit_price is null and exit_code is null and closed_review_id is null))
            SQL);
    }

    public function down(): void
    {
        Schema::dropIfExists('alpha_positions');
        Schema::dropIfExists('alpha_reviews');
    }
};
