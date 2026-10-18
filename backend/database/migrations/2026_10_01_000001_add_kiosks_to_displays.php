<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Kiosks are displays with kind = 'kiosk' (Admin → Kiosks). Additive only. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('displays', function (Blueprint $table) {
            $table->enum('kind', ['display', 'kiosk'])->default('display')->after('id')->index();
            $table->json('kiosk_settings')->nullable()->after('repeat_announcement'); // {print, return_sec, show_ahead}
            $table->timestamp('last_print_at')->nullable()->after('last_seen_at');
        });

        Schema::table('display_pairings', function (Blueprint $table) {
            $table->enum('kind', ['display', 'kiosk'])->default('display')->after('code');
        });

        Schema::table('tickets', function (Blueprint $table) {
            $table->foreignId('kiosk_id')->nullable()->after('transferred_from_department_id')
                ->constrained('displays')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('tickets', function (Blueprint $table) {
            $table->dropConstrainedForeignId('kiosk_id');
        });
        Schema::table('display_pairings', function (Blueprint $table) {
            $table->dropColumn('kind');
        });
        Schema::table('displays', function (Blueprint $table) {
            $table->dropIndex(['kind']);
            $table->dropColumn(['kind', 'kiosk_settings', 'last_print_at']);
        });
    }
};
