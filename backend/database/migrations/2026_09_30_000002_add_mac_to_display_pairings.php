<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Reported by the TV launcher (start-board.bat passes ?ip=&mac=): behind Docker
        // Desktop the server only sees the Docker gateway, never the TV's real address.
        Schema::table('display_pairings', function (Blueprint $table) {
            $table->string('mac', 17)->nullable()->after('ip');
        });
    }

    public function down(): void
    {
        Schema::table('display_pairings', function (Blueprint $table) {
            $table->dropColumn('mac');
        });
    }
};
