<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('media', function (Blueprint $table) {
            $table->id();
            $table->string('name');                 // original file name
            $table->string('path');                 // relative to frontend/public, e.g. media/abc123.mp4
            $table->enum('type', ['video', 'image']);
            $table->string('mime', 100);
            $table->unsignedBigInteger('size_bytes');
            $table->unsignedInteger('duration_sec')->nullable();
            $table->foreignId('uploaded_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
        });

        Schema::create('playlists', function (Blueprint $table) {
            $table->id();
            $table->string('name', 100);
            $table->timestamps();
        });

        Schema::create('playlist_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('playlist_id')->constrained()->cascadeOnDelete();
            $table->foreignId('media_id')->constrained('media')->cascadeOnDelete();
            $table->unsignedSmallInteger('position');
            $table->unsignedSmallInteger('seconds')->nullable(); // images only, 3–120
        });

        Schema::create('displays', function (Blueprint $table) {
            $table->id();
            $table->string('name', 100);
            $table->string('location', 150)->nullable();
            $table->json('departments');             // ["OPD","CSH"] or "ALL"
            $table->foreignId('playlist_id')->nullable()->constrained()->nullOnDelete();
            $table->boolean('show_ads')->default(true);
            $table->unsignedTinyInteger('ad_volume')->default(80);
            $table->boolean('ad_sound')->default(true);
            $table->decimal('voice_rate', 3, 2)->default(0.90);
            $table->boolean('repeat_announcement')->default(true);
            $table->string('hostname', 100)->nullable();
            $table->string('ip', 45)->nullable();
            $table->string('mac', 17)->nullable();
            $table->string('mesh_url', 500)->nullable();
            $table->json('checklist')->nullable();
            // Board identity: the board keeps the plain token; we store its hash.
            $table->string('token_hash', 64)->nullable()->unique();
            // Last heartbeat
            $table->timestamp('last_seen_at')->nullable();
            $table->string('last_ip', 45)->nullable();
            $table->string('board_version', 20)->nullable();
            $table->string('voice_name', 150)->nullable();
            $table->boolean('sound_started')->default(false);
            $table->boolean('chrome_flags')->default(false);
            $table->string('current_call', 60)->nullable();
            $table->unsignedInteger('uptime_sec')->nullable();
            $table->timestamp('wake_sent_at')->nullable();
            $table->string('last_state', 20)->nullable(); // for logging state transitions
            $table->unsignedInteger('settings_version')->default(1);
            $table->timestamps();
        });

        Schema::create('display_events', function (Blueprint $table) {
            $table->id();
            $table->foreignId('display_id')->constrained()->cascadeOnDelete();
            $table->string('type', 30);   // online, offline, sound, sound_off, woken, reloaded, settings, paired, added, restart, shutdown, wake_failed, identify
            $table->string('text', 200);
            $table->enum('tone', ['good', 'bad', 'warn', 'info'])->default('info');
            $table->foreignId('user_id')->nullable()->constrained()->nullOnDelete();
            $table->timestamp('created_at')->useCurrent();
            $table->index(['display_id', 'id']);
        });

        Schema::create('display_commands', function (Blueprint $table) {
            $table->id();
            $table->foreignId('display_id')->constrained()->cascadeOnDelete();
            $table->enum('action', ['reload', 'identify']);
            $table->timestamp('created_at')->useCurrent();
            $table->timestamp('delivered_at')->nullable();
        });

        Schema::create('display_pairings', function (Blueprint $table) {
            $table->id();
            $table->string('code', 6)->unique();          // shown as XXX-XXX
            $table->string('poll_token_hash', 64)->unique(); // the board polls with this
            $table->string('hostname', 100)->nullable();
            $table->string('ip', 45)->nullable();
            $table->foreignId('display_id')->nullable()->constrained()->cascadeOnDelete();
            $table->string('device_token', 80)->nullable(); // handed to the board once, then cleared
            $table->timestamp('expires_at');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('display_pairings');
        Schema::dropIfExists('display_commands');
        Schema::dropIfExists('display_events');
        Schema::dropIfExists('displays');
        Schema::dropIfExists('playlist_items');
        Schema::dropIfExists('playlists');
        Schema::dropIfExists('media');
    }
};
