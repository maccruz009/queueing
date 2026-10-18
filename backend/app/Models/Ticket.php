<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Ticket extends Model
{
    protected $fillable = [
        'number',
        'department_id',
        'kiosk_id',
        'lane',
        'patient_type',
        'status',
        'issued_date',
        'issued_at',
        'called_at',
        'skipped_at',
        'service_point_id',
        'recall_count',
        'completed_at',
        'transferred_from_department_id',
        'moved_by_user_id',
    ];

    protected function casts(): array
    {
        return [
            'issued_date' => 'date',
            'issued_at' => 'datetime',
            'called_at' => 'datetime',
            'skipped_at' => 'datetime',
            'completed_at' => 'datetime',
        ];
    }

    public function department(): BelongsTo
    {
        return $this->belongsTo(Department::class);
    }

    public function transferredFrom(): BelongsTo
    {
        return $this->belongsTo(Department::class, 'transferred_from_department_id');
    }

    /** The admin who put this ticket into its queue (Dashboard → Move a number). */
    public function movedBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'moved_by_user_id');
    }

    public function servicePoint(): BelongsTo
    {
        return $this->belongsTo(ServicePoint::class);
    }

    /**
     * Today's tickets. A plain range on the column (not whereDate(), which wraps it in DATE()
     * and stops MariaDB using the index): boards and staff screens poll this every few seconds.
     */
    public function scopeToday(Builder $query): Builder
    {
        return $query->where('issued_date', '>=', today()->toDateString())
            ->where('issued_date', '<', today()->addDay()->toDateString());
    }
}
