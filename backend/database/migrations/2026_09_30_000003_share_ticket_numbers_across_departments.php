<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Ticket numbers become unique across departments: one R- and one P- sequence per
 * day for the whole hospital (was per department).
 *
 * No unique index on tickets(issued_date, number): a transfer adds a row in the new
 * department with the same number (the patient keeps their number), so repeats are
 * expected there. The locked sequence row is what keeps issued numbers unique.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('ticket_sequences', function (Blueprint $table) {
            $table->id();
            $table->enum('lane', ['regular', 'priority']);
            $table->date('sequence_date');
            $table->unsignedInteger('last_number')->default(0);
            $table->unique(['lane', 'sequence_date']);
        });

        // Continue today's numbering from the highest number already issued in any department.
        $today = now()->toDateString();
        foreach (['regular' => 'R-', 'priority' => 'P-'] as $lane => $prefix) {
            $max = DB::table('tickets')->where('issued_date', $today)->where('number', 'like', $prefix.'%')->pluck('number')
                ->map(fn ($n) => (int) substr($n, 2))->max();
            if ($max) {
                DB::table('ticket_sequences')->insert(['lane' => $lane, 'sequence_date' => $today, 'last_number' => $max]);
            }
        }

        Schema::dropIfExists('ticket_counters');
    }

    public function down(): void
    {
        Schema::create('ticket_counters', function (Blueprint $table) {
            $table->id();
            $table->foreignId('department_id')->constrained()->cascadeOnDelete();
            $table->enum('lane', ['regular', 'priority']);
            $table->date('counter_date');
            $table->unsignedInteger('last_number')->default(0);
            $table->unique(['department_id', 'lane', 'counter_date']);
        });

        Schema::dropIfExists('ticket_sequences');
    }
};
