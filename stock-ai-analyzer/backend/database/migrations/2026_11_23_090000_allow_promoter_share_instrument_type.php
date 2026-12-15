<?php

declare(strict_types=1);

use Database\Support\PgCheck;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::statement('ALTER TABLE stocks DROP CONSTRAINT stocks_instrument_type_check');
        PgCheck::in('stocks', 'instrument_type', ['equity', 'mutual_fund', 'debenture', 'index', 'etf', 'promoter_share']);
    }

    public function down(): void
    {
        DB::table('stocks')->where('instrument_type', 'promoter_share')->update(['instrument_type' => 'equity']);

        DB::statement('ALTER TABLE stocks DROP CONSTRAINT stocks_instrument_type_check');
        PgCheck::in('stocks', 'instrument_type', ['equity', 'mutual_fund', 'debenture', 'index', 'etf']);
    }
};
