<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The board polls "today's calls" every 2 s. Without an index on created_at that reads the
 * whole call history (OPEN-ISSUES #23). Additive only.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('ticket_calls', function (Blueprint $table) {
            $table->index('created_at');
        });
    }

    public function down(): void
    {
        Schema::table('ticket_calls', function (Blueprint $table) {
            $table->dropIndex(['created_at']);
        });
    }
};
