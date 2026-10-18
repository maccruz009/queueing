<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class DisplayPairing extends Model
{
    protected $fillable = ['code', 'kind', 'poll_token_hash', 'hostname', 'ip', 'mac', 'display_id', 'device_token', 'expires_at'];

    protected function casts(): array
    {
        return ['expires_at' => 'datetime'];
    }
}
