<?php

namespace App\Models;

use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Laravel\Sanctum\HasApiTokens;

class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasApiTokens, HasFactory, Notifiable;

    protected $fillable = [
        'name',
        'username',
        'password',
        'role',
        'is_active',
        'last_login_at',
        'hr_user_id',
        'disabled_reason',
    ];

    protected $hidden = [
        'password',
        'remember_token',
    ];

    /** HR employee statuses that switch a queueing user off (on_leave does not). */
    public const HR_BLOCKED_STATUSES = ['inactive', 'suspended'];

    protected function casts(): array
    {
        return [
            'hr_user_id' => 'integer',
            'password' => 'hashed',
            'is_active' => 'boolean',
            'last_login_at' => 'datetime',
        ];
    }

    public function servicePoint(): HasOne
    {
        return $this->hasOne(ServicePoint::class);
    }

    public function isAdmin(): bool
    {
        return $this->role === 'admin';
    }
}
