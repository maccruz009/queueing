<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Setting extends Model
{
    public const PRIORITY_RATIO = 'priority_ratio';

    /** 'per_lane': R-001 and P-001 both exist. 'shared': one counter, R-001, P-002, R-003 … */
    public const TICKET_NUMBERING = 'ticket_numbering';

    public const NUMBERING_MODES = ['per_lane', 'shared'];

    public const DEFAULTS = [
        self::PRIORITY_RATIO => '2',
        self::TICKET_NUMBERING => 'per_lane',
    ];

    protected $primaryKey = 'key';

    public $incrementing = false;

    protected $keyType = 'string';

    protected $fillable = ['key', 'value'];

    public static function get(string $key): ?string
    {
        return static::query()->find($key)?->value ?? (self::DEFAULTS[$key] ?? null);
    }

    public static function put(string $key, string $value): void
    {
        static::query()->updateOrCreate(['key' => $key], ['value' => $value]);
    }

    public static function priorityRatio(): int
    {
        return (int) static::get(self::PRIORITY_RATIO);
    }

    public static function sharedNumbering(): bool
    {
        return static::get(self::TICKET_NUMBERING) === 'shared';
    }
}
