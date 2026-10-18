<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Playlist extends Model
{
    protected $fillable = ['name', 'sync_boards'];

    protected $casts = ['sync_boards' => 'boolean'];

    /**
     * Synced playback places every ad on the server clock, so it needs every length:
     * a video whose length wasn't read at upload can't be placed.
     */
    public static function syncable(iterable $items): bool
    {
        foreach ($items as $item) {
            if ($item->media && $item->media->type === 'video' && ! $item->media->duration_sec) {
                return false;
            }
        }

        return true;
    }

    public function items(): HasMany
    {
        return $this->hasMany(PlaylistItem::class)->orderBy('position');
    }

    public function displays(): HasMany
    {
        return $this->hasMany(Display::class);
    }
}
