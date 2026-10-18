<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tickets', function (Blueprint $table) {
            $table->dateTime('skipped_at')->nullable()->after('called_at');
        });

        // Every call and recall — what the display boards announce.
        Schema::create('ticket_calls', function (Blueprint $table) {
            $table->id();
            $table->foreignId('ticket_id')->constrained()->cascadeOnDelete();
            $table->foreignId('department_id')->constrained()->cascadeOnDelete();
            $table->foreignId('service_point_id')->nullable()->constrained()->nullOnDelete();
            $table->foreignId('user_id')->nullable()->constrained()->nullOnDelete();
            $table->string('ticket_number', 8);
            $table->unsignedSmallInteger('service_point_number');
            $table->enum('kind', ['call', 'recall']);
            $table->timestamp('created_at')->useCurrent();

            $table->index(['department_id', 'id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('ticket_calls');
        Schema::table('tickets', function (Blueprint $table) {
            $table->dropColumn('skipped_at');
        });
    }
};
