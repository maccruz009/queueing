<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * ticket_sequences.lane was ENUM('regular','priority'); it can now also be 'shared', the
 * one counter both lanes draw from when the "ticket_numbering" setting is 'shared'
 * (R-001, P-002, R-003 …). A plain string (validated by TicketIssuer) like unit_label.
 * Existing rows are kept.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('ticket_sequences', function (Blueprint $table) {
            $table->string('lane', 10)->change();
        });
    }

    public function down(): void
    {
        DB::table('ticket_sequences')->where('lane', 'shared')->delete();

        Schema::table('ticket_sequences', function (Blueprint $table) {
            $table->enum('lane', ['regular', 'priority'])->change();
        });
    }
};
