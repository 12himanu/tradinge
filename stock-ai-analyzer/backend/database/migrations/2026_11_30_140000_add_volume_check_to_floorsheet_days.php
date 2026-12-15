<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * A floorsheet day is judged against the stored daily bars (P8-20): how many shares were compared,
 * and how many had flows that did not add up to their volume. Null on days imported before this.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('floorsheet_days', function (Blueprint $table) {
            $table->unsignedInteger('volume_checked')->nullable()->after('unmatched_quantity');
            $table->unsignedInteger('volume_mismatches')->nullable()->after('volume_checked');
        });
    }

    public function down(): void
    {
        Schema::table('floorsheet_days', function (Blueprint $table) {
            $table->dropColumn(['volume_checked', 'volume_mismatches']);
        });
    }
};
