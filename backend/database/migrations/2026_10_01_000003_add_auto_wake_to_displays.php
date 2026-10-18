<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Scheduled Wake-on-LAN per TV / kiosk (drawer → PC & remote → Auto wake). Additive only. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('displays', function (Blueprint $table) {
            $table->boolean('auto_wake')->default(false)->after('mesh_url');
            $table->string('auto_wake_time', 5)->nullable()->after('auto_wake'); // "05:30", server timezone
            $table->json('auto_wake_days')->nullable()->after('auto_wake_time'); // ISO weekdays: 1 = Mon … 7 = Sun
            $table->date('auto_woken_on')->nullable()->after('auto_wake_days');  // handled today → never twice a day
        });
    }

    public function down(): void
    {
        Schema::table('displays', function (Blueprint $table) {
            $table->dropColumn(['auto_wake', 'auto_wake_time', 'auto_wake_days', 'auto_woken_on']);
        });
    }
};
