<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Display extends Model
{
    /** Setup checklist keys, in display order. */
    public const CHECKLIST = ['wol', 'ac', 'nic', 'fast', 'sleep', 'kiosk', 'mesh'];

    /** Kiosks also track the ticket printer setup. */
    public const KIOSK_CHECKLIST = [...self::CHECKLIST, 'printer'];

    /** Kiosk settings when none are saved (also fills missing keys). */
    /** one_button: a single "Get your number" button — Regular tickets for its one department only. */
    public const KIOSK_DEFAULTS = ['print' => true, 'return_sec' => 15, 'show_ahead' => true, 'one_button' => false];

    /** Heartbeat thresholds (seconds). */
    public const STALE_AFTER = 30;

    public const OFFLINE_AFTER = 120;

    public const WAKE_WINDOW = 300; // PCs can take 2+ min from Wake to a running board/kiosk

    /** The power helper checks every minute; quiet for longer than this = not running. */
    public const HELPER_STALE_AFTER = 180;

    /** After "shut down now": Windows' 2-minute warning, then the PC goes off within this many seconds. */
    public const SHUTDOWN_WINDOW = 600;

    protected $attributes = ['kind' => 'display'];

    protected $fillable = [
        'kind', 'kiosk_settings', 'last_print_at',
        'auto_wake', 'auto_wake_time', 'auto_wake_days', 'auto_woken_on',
        'auto_shutdown', 'auto_shutdown_time', 'auto_shutdown_days', 'auto_shut_down_at', 'power_helper_seen_at',
        'name', 'location', 'departments', 'playlist_id', 'show_ads', 'ad_volume', 'ad_sound',
        'voice_rate', 'repeat_announcement', 'hostname', 'ip', 'mac', 'mesh_url', 'checklist',
        'token_hash', 'last_seen_at', 'last_ip', 'board_version', 'voice_name', 'sound_started',
        'chrome_flags', 'current_call', 'uptime_sec', 'wake_sent_at', 'last_state', 'settings_version',
    ];

    protected function casts(): array
    {
        return [
            'departments' => 'json',
            'kiosk_settings' => 'array',
            'auto_wake' => 'boolean',
            'auto_wake_days' => 'array',
            'auto_woken_on' => 'date',
            'auto_shutdown' => 'boolean',
            'auto_shutdown_days' => 'array',
            'auto_shut_down_at' => 'datetime',
            'power_helper_seen_at' => 'datetime',
            'last_print_at' => 'datetime',
            'checklist' => 'array',
            'show_ads' => 'boolean',
            'ad_sound' => 'boolean',
            'repeat_announcement' => 'boolean',
            'sound_started' => 'boolean',
            'chrome_flags' => 'boolean',
            'voice_rate' => 'float',
            'last_seen_at' => 'datetime',
            'wake_sent_at' => 'datetime',
        ];
    }

    public function playlist(): BelongsTo
    {
        return $this->belongsTo(Playlist::class);
    }

    public function events(): HasMany
    {
        return $this->hasMany(DisplayEvent::class)->orderByDesc('id');
    }

    public function commands(): HasMany
    {
        return $this->hasMany(DisplayCommand::class);
    }

    /**
     * online | no-sound | stale | offline | waking | failed — from the last heartbeat.
     */
    public function status(): string
    {
        $seen = $this->last_seen_at;
        $age = $seen ? now()->getTimestamp() - $seen->getTimestamp() : PHP_INT_MAX;
        $woke = $this->wake_sent_at;
        $wokeAge = $woke ? now()->getTimestamp() - $woke->getTimestamp() : null;
        $heardSinceWake = $woke && $seen && $seen->gte($woke);

        if ($woke && ! $heardSinceWake) {
            if ($wokeAge <= self::WAKE_WINDOW) {
                return 'waking';
            }
            if ($age > self::OFFLINE_AFTER) {
                return 'failed';
            }
        }
        if ($age > self::OFFLINE_AFTER) {
            return 'offline';
        }
        if ($age > self::STALE_AFTER) {
            return 'stale';
        }

        // Kiosks don't speak, so "sound off" doesn't apply to them.
        return $this->isKiosk() || $this->sound_started ? 'online' : 'no-sound';
    }

    public function isLive(): bool
    {
        return in_array($this->status(), ['online', 'no-sound', 'stale'], true);
    }

    /**
     * Went off because Auto shutdown told it to: its last heartbeat came within SHUTDOWN_WINDOW
     * after the "shut down now". Not a problem, so not "Went offline" in Needs attention.
     */
    public function shutDownBySchedule(): bool
    {
        $at = $this->auto_shut_down_at;
        $seen = $this->last_seen_at;

        return $at && $seen && $seen->gte($at->copy()->subMinute()) && $seen->lte($at->copy()->addSeconds(self::SHUTDOWN_WINDOW));
    }

    /** The PC's power helper (started by the launcher) checked in recently. */
    public function powerHelperRunning(): bool
    {
        return $this->power_helper_seen_at !== null
            && now()->getTimestamp() - $this->power_helper_seen_at->getTimestamp() <= self::HELPER_STALE_AFTER;
    }

    public function isKiosk(): bool
    {
        return $this->kind === 'kiosk';
    }

    public function checklistKeys(): array
    {
        return $this->isKiosk() ? self::KIOSK_CHECKLIST : self::CHECKLIST;
    }

    /** Saved kiosk settings, unknown keys dropped, missing ones defaulted. */
    public function kioskSettings(): array
    {
        return array_merge(self::KIOSK_DEFAULTS, array_intersect_key($this->kiosk_settings ?? [], self::KIOSK_DEFAULTS));
    }

    /** Whether this board/kiosk covers a department code ("ALL" covers every one). */
    public function offers(string $code): bool
    {
        return $this->departments === 'ALL' || in_array($code, (array) $this->departments, true);
    }

    public function log(string $type, string $text, string $tone = 'info', ?int $userId = null): void
    {
        $this->events()->create(['type' => $type, 'text' => $text, 'tone' => $tone, 'user_id' => $userId]);
    }
}
