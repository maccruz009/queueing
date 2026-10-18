<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** Last ticket number issued per lane per day, shared by all departments. */
class TicketSequence extends Model
{
    public $timestamps = false;

    protected $fillable = ['lane', 'sequence_date', 'last_number'];

    protected function casts(): array
    {
        return ['sequence_date' => 'date'];
    }
}
