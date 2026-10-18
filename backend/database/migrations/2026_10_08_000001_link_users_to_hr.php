<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

// Users are HR employees now: the HR account they belong to, and why the HR sync
// switched them off ("Suspended in HR"), shown on the Users page.
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->unsignedBigInteger('hr_user_id')->nullable()->unique()->after('id');
            $table->string('disabled_reason', 100)->nullable()->after('is_active');
        });
    }

    public function down(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->dropUnique(['hr_user_id']);
            $table->dropColumn(['hr_user_id', 'disabled_reason']);
        });
    }
};
