<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Media extends Model
{
    protected $table = 'media';

    protected $fillable = ['name', 'path', 'type', 'mime', 'size_bytes', 'duration_sec', 'uploaded_by'];

    /** URL path served by the frontend (Vite serves frontend/public with Range support). */
    public function url(): string
    {
        return '/'.$this->path;
    }
}
