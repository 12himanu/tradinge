<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Phase 8.4: watchlists (`WL`), user alerts (`ALRT`) and the notifications both alerts and the
 * journal's stop/target checks write.
 *
 * A notification carries a `dedupe_key` unique per user ("alert:12:2026-11-27",
 * "trade:01H…:stop:2026-11-27"), so re-running the evening check can never notify twice.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('watchlists', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('name', 40);
            $table->timestampsTz();

            $table->unique(['user_id', 'name']);
        });

        Schema::create('watchlist_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('watchlist_id')->constrained()->cascadeOnDelete();
            $table->foreignId('stock_id')->constrained()->cascadeOnDelete();
            $table->timestampTz('created_at')->useCurrent();

            $table->unique(['watchlist_id', 'stock_id']);
        });

        Schema::create('alerts', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->foreignId('stock_id')->nullable()->constrained()->cascadeOnDelete();
            $table->string('kind', 24);
            $table->decimal('threshold', 14, 4)->nullable();
            $table->boolean('active')->default(true);
            $table->date('last_triggered_on')->nullable();
            $table->timestampsTz();

            $table->index(['active', 'kind']);
        });

        Schema::create('alert_notifications', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->foreignId('alert_id')->nullable()->constrained()->nullOnDelete();
            $table->foreignId('stock_id')->nullable()->constrained()->nullOnDelete();
            $table->string('kind', 24);
            $table->date('session');
            $table->text('message');
            $table->string('dedupe_key', 120);
            $table->timestampTz('read_at')->nullable();
            $table->timestampsTz();

            $table->unique(['user_id', 'dedupe_key']);
            $table->index(['user_id', 'read_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('alert_notifications');
        Schema::dropIfExists('alerts');
        Schema::dropIfExists('watchlist_items');
        Schema::dropIfExists('watchlists');
    }
};
