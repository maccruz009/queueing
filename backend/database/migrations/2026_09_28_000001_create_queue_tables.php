<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('departments', function (Blueprint $table) {
            $table->id();
            $table->string('code', 8)->unique();
            $table->string('name', 100);
            $table->string('icon', 50)->default('medical_services');
            $table->string('location', 100)->nullable();
            $table->enum('unit_label', ['Window', 'Counter'])->default('Window');
            $table->unsignedSmallInteger('sort_order')->default(0);
            // Regular tickets called since the last priority call (drives the N:1 queue rule).
            $table->unsignedSmallInteger('regular_run')->default(0);
            $table->timestamps();
        });

        Schema::create('service_points', function (Blueprint $table) {
            $table->id();
            $table->foreignId('department_id')->constrained()->cascadeOnDelete();
            $table->unsignedSmallInteger('number');
            // A user can be assigned to at most one service point.
            $table->foreignId('user_id')->nullable()->unique()->constrained()->nullOnDelete();
            $table->boolean('is_open')->default(false);
            $table->timestamps();

            $table->unique(['department_id', 'number']);
        });

        Schema::create('tickets', function (Blueprint $table) {
            $table->id();
            $table->string('number', 8); // R-001 / P-001
            $table->foreignId('department_id')->constrained()->cascadeOnDelete();
            $table->enum('lane', ['regular', 'priority']);
            $table->enum('patient_type', ['regular', 'senior', 'pwd']);
            $table->enum('status', ['waiting', 'serving', 'skipped', 'done', 'transferred'])->default('waiting');
            $table->date('issued_date');
            $table->dateTime('issued_at');
            $table->dateTime('called_at')->nullable();
            $table->foreignId('service_point_id')->nullable()->constrained()->nullOnDelete();
            $table->unsignedSmallInteger('recall_count')->default(0);
            $table->dateTime('completed_at')->nullable();
            $table->foreignId('transferred_from_department_id')->nullable()->constrained('departments')->nullOnDelete();
            $table->timestamps();

            $table->index(['department_id', 'issued_date', 'status']);
            $table->index(['issued_date', 'issued_at']);
        });

        // Daily per-department, per-lane number sequence (R-001, P-001 ...).
        Schema::create('ticket_counters', function (Blueprint $table) {
            $table->id();
            $table->foreignId('department_id')->constrained()->cascadeOnDelete();
            $table->enum('lane', ['regular', 'priority']);
            $table->date('counter_date');
            $table->unsignedInteger('last_number')->default(0);

            $table->unique(['department_id', 'lane', 'counter_date']);
        });

        Schema::create('settings', function (Blueprint $table) {
            $table->string('key', 64)->primary();
            $table->text('value')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('settings');
        Schema::dropIfExists('ticket_counters');
        Schema::dropIfExists('tickets');
        Schema::dropIfExists('service_points');
        Schema::dropIfExists('departments');
    }
};
