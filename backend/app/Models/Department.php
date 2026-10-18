<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Validation\ValidationException;

class Department extends Model
{
    /** How numbered service points are called (Admin → Departments → Patients go to). */
    public const UNITS = ['Window', 'Counter', 'Room'];

    protected $fillable = [
        'code',
        'name',
        'icon',
        'location',
        'unit_label',
        'call_to',
        'call_place',
        'sort_order',
        'is_active',
        'regular_run',
        'regular_run_date',
    ];

    /** New departments are active (matches the column default before the row is re-read). */
    protected $attributes = ['is_active' => true];

    protected function casts(): array
    {
        return ['regular_run_date' => 'date', 'is_active' => 'boolean'];
    }

    /** Departments using the system (Admin → Setup → Active). Inactive ones only appear in Setup and Reports. */
    public function scopeActive(Builder $query): void
    {
        $query->where('is_active', true);
    }

    /** Refuse new patients for an inactive department (kiosk, transfer, Move a number). */
    public function assertTakingPatients(string $field): void
    {
        if (! $this->is_active) {
            throw ValidationException::withMessages([$field => "{$this->name} is not taking patients right now."]);
        }
    }

    /** Regulars called since the last priority, today. Resets to 0 at day rollover. */
    public function runToday(): int
    {
        return $this->regular_run_date?->isToday() ? $this->regular_run : 0;
    }

    /** Record a call from the queue: priority resets the run, regular extends it. */
    public function recordCall(string $lane): void
    {
        $this->regular_run = $lane === 'priority' ? 0 : $this->runToday() + 1;
        $this->regular_run_date = today();
        $this->save();
    }

    /**
     * Where a called patient goes when the department has no numbered windows (an Emergency
     * Room…): its place name, or the department name. Null for window/counter departments.
     */
    public function place(): ?string
    {
        return $this->call_to === 'place' ? ($this->call_place ?: $this->name) : null;
    }

    /**
     * What staff call their own spot: "Window" / "Counter" / "Room", or "Station" in a
     * department called to one place (patients never hear it there).
     */
    public function stationLabel(): string
    {
        return $this->call_to === 'place' ? 'Station' : $this->unit_label;
    }

    public function servicePoints(): HasMany
    {
        return $this->hasMany(ServicePoint::class)->orderBy('number');
    }

    public function tickets(): HasMany
    {
        return $this->hasMany(Ticket::class);
    }
}
