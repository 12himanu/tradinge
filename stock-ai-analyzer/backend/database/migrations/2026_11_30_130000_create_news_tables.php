<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * News headlines (P8-23) from merolagani's English feed: the headline, a short teaser, the time,
 * a link to the article, keyword tags, and the shares merolagani itself tagged. Article text is
 * not stored: the terminal links out.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('news_items', function (Blueprint $table) {
            $table->id();
            $table->string('source', 16);
            $table->unsignedBigInteger('source_id');
            $table->string('title', 400);
            $table->string('teaser', 300)->nullable();
            $table->string('url', 300);
            $table->timestampTz('published_at');
            $table->jsonb('tags')->default('[]');
            $table->timestampsTz();

            $table->unique(['source', 'source_id']);
            $table->index('published_at');
        });

        Schema::create('news_item_stock', function (Blueprint $table) {
            $table->foreignId('news_item_id')->constrained()->cascadeOnDelete();
            $table->foreignId('stock_id')->constrained()->cascadeOnDelete();

            $table->primary(['news_item_id', 'stock_id']);
            $table->index('stock_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('news_item_stock');
        Schema::dropIfExists('news_items');
    }
};
