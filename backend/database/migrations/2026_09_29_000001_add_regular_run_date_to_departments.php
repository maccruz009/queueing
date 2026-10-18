<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('departments', function (Blueprint $table) {
            // The day regular_run belongs to; a run from an earlier day reads as 0 (daily reset).
            $table->date('regular_run_date')->nullable()->after('regular_run');
        });
    }

    public function down(): void
    {
        Schema::table('departments', function (Blueprint $table) {
            $table->dropColumn('regular_run_date');
        });
    }
};
