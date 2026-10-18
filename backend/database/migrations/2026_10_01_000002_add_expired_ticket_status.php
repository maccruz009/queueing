<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/** "expired": a ticket still waiting / serving / skipped when its day ended (closed on the next day's first request). */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tickets', function (Blueprint $table) {
            $table->enum('status', ['waiting', 'serving', 'skipped', 'done', 'transferred', 'expired'])->default('waiting')->change();
        });
    }

    public function down(): void
    {
        DB::table('tickets')->where('status', 'expired')->update(['status' => 'skipped']);
        Schema::table('tickets', function (Blueprint $table) {
            $table->enum('status', ['waiting', 'serving', 'skipped', 'done', 'transferred'])->default('waiting')->change();
        });
    }
};
