<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * departments.unit_label was ENUM('Window','Counter'); "Room" is now allowed too. A plain
 * string (validated in DepartmentController) so new labels don't need a schema change.
 * Existing values are kept.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('departments', function (Blueprint $table) {
            $table->string('unit_label', 20)->default('Window')->change();
        });
    }

    public function down(): void
    {
        Schema::table('departments', function (Blueprint $table) {
            $table->enum('unit_label', ['Window', 'Counter'])->default('Window')->change();
        });
    }
};
