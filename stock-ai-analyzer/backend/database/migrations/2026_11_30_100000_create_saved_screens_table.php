<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Saved `EQS` screens (P8-14): a named list of filters and a sort, per user, runnable from the
 * terminal's command bar as `EQS <name>`.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('saved_screens', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('name', 40);
            $table->jsonb('filters');
            $table->jsonb('sort')->nullable();
            $table->timestampsTz();

            $table->unique(['user_id', 'name']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('saved_screens');
    }
};
