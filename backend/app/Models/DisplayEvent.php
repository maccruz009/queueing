<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class DisplayEvent extends Model
{
    public const UPDATED_AT = null;

    protected $fillable = ['display_id', 'type', 'text', 'tone', 'user_id', 'created_at'];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
