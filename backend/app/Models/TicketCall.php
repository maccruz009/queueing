<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class TicketCall extends Model
{
    public const UPDATED_AT = null;

    protected $fillable = [
        'ticket_id',
        'department_id',
        'service_point_id',
        'user_id',
        'ticket_number',
        'service_point_number',
        'kind',
    ];

    public function ticket(): BelongsTo
    {
        return $this->belongsTo(Ticket::class);
    }
}
