<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class DisplayCommand extends Model
{
    public const UPDATED_AT = null;

    protected $fillable = ['display_id', 'action', 'delivered_at'];

    protected function casts(): array
    {
        return ['delivered_at' => 'datetime'];
    }
}
