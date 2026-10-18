<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PlaylistItem extends Model
{
    public $timestamps = false;

    protected $fillable = ['playlist_id', 'media_id', 'position', 'seconds'];

    public function media(): BelongsTo
    {
        return $this->belongsTo(Media::class);
    }
}
