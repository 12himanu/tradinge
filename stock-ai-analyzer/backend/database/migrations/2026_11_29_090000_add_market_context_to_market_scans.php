<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The engine's market context per scan (P7-09..P7-11): median turnover and whether the share is
 * liquid enough to trade, relative strength against NEPSE over 20 and 60 sessions, and the sector's
 * rank that day. Null on scans made before it existed, and when the engine had no bars to read.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('market_scans', function (Blueprint $table) {
            $table->jsonb('market_context')->nullable()->after('outlook');
        });
    }

    public function down(): void
    {
        Schema::table('market_scans', function (Blueprint $table) {
            $table->dropColumn('market_context');
        });
    }
};
