<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Where patients are sent when called (Admin → Departments): numbered windows/counters, or
 * one place such as an Emergency Room ("Please proceed to Emergency Room"). Additive only.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('departments', function (Blueprint $table) {
            $table->string('call_to', 10)->default('window')->after('unit_label'); // window | place
            $table->string('call_place', 100)->nullable()->after('call_to');        // null = the department name
        });
    }

    public function down(): void
    {
        Schema::table('departments', function (Blueprint $table) {
            $table->dropColumn(['call_to', 'call_place']);
        });
    }
};
