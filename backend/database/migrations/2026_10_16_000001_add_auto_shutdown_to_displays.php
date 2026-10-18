<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Scheduled shutdown per TV / kiosk (drawer → PC & remote → Auto shutdown). The PC's power
 * helper (started by the launcher) asks the server every minute. Additive only.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('displays', function (Blueprint $table) {
            $table->boolean('auto_shutdown')->default(false)->after('auto_woken_on');
            $table->string('auto_shutdown_time', 5)->nullable()->after('auto_shutdown'); // "18:00", server timezone
            $table->json('auto_shutdown_days')->nullable()->after('auto_shutdown_time'); // ISO weekdays: 1 = Mon … 7 = Sun
            $table->timestamp('auto_shut_down_at')->nullable()->after('auto_shutdown_days'); // last "shut down now" sent
            $table->timestamp('power_helper_seen_at')->nullable()->after('auto_shut_down_at'); // last check from the helper
        });
    }

    public function down(): void
    {
        Schema::table('displays', function (Blueprint $table) {
            $table->dropColumn(['auto_shutdown', 'auto_shutdown_time', 'auto_shutdown_days', 'auto_shut_down_at', 'power_helper_seen_at']);
        });
    }
};
