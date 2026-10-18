<?php

namespace App\Http\Controllers;

use App\Models\Department;
use App\Models\Ticket;
use App\Services\QueueStats;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class DepartmentController extends Controller
{
    /** Name keywords → icon for a new department (first match wins). Can be changed later in Admin. */
    private const ICON_BY_NAME = [
        'emergency|\ber\b|triage' => 'emergency',
        'cash|billing|payment|accounting' => 'payments',
        'lab' => 'biotech',
        'radiolog|x-?ray|imaging|ultrasound|ct scan|mri' => 'radiology',
        'pharma|drugstore' => 'local_pharmacy',
        'dental|dentist' => 'dentistry',
        'pediatric|children' => 'pediatrics',
        'ob-?gyn|maternity|prenatal|obstetric' => 'pregnant_woman',
        'cardio|heart|ecg' => 'cardiology',
        'eye|ophthal|optical' => 'ophthalmology',
        'vaccin|immuni' => 'vaccines',
        'admit|admission|registration' => 'how_to_reg',
        'outpatient|\bopd\b|consult|clinic|doctor' => 'stethoscope',
        'info|help desk|reception|inquir' => 'info',
    ];

    /** Unknown names get the first of these not used yet. */
    private const ICONS = ['medical_services', 'local_hospital', 'healing', 'monitor_heart', 'medication', 'receipt_long'];

    public function index(QueueStats $stats): JsonResponse
    {
        return response()->json($stats->departments()->values());
    }

    public function store(Request $request): JsonResponse
    {
        $request->merge([
            'name' => trim((string) $request->input('name')),
            'code' => substr(strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string) $request->input('code'))), 0, 4),
        ]);

        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'code' => ['required', 'string', 'max:4', Rule::unique('departments', 'code')],
            'unit_label' => ['sometimes', Rule::in(Department::UNITS)],
            'call_to' => ['sometimes', Rule::in(['window', 'place'])],
            'location' => ['nullable', 'string', 'max:100'],
        ], [
            'name.required' => 'Enter a department name and code.',
            'code.required' => 'Enter a department name and code.',
            'code.unique' => 'That code is already used by another department.',
        ]);

        $department = Department::create($data + [
            'icon' => self::iconFor($data['name']),
            'sort_order' => (int) Department::query()->max('sort_order') + 1,
        ]);

        return response()->json(['id' => $department->id, 'code' => $department->code], 201);
    }

    public function update(Request $request, Department $department): JsonResponse
    {
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:100'],
            'location' => ['sometimes', 'nullable', 'string', 'max:100'],
            'icon' => ['sometimes', 'string', 'max:50', 'regex:/^[a-z0-9_]+$/'],
            'unit_label' => ['sometimes', Rule::in(Department::UNITS)],
            'call_to' => ['sometimes', Rule::in(['window', 'place'])],
            'call_place' => ['sometimes', 'nullable', 'string', 'max:40'],
            'is_active' => ['sometimes', 'boolean'],
        ], [
            'call_place.max' => 'Keep the place name to 40 characters or fewer, so it fits on the board.',
        ]);
        if (array_key_exists('call_place', $data)) {
            $data['call_place'] = trim((string) $data['call_place']) ?: null; // blank → the department name
        }

        DB::transaction(function () use ($department, $data) {
            if (($data['is_active'] ?? true) === false && $department->is_active) {
                // Lock the row so a kiosk can't slip a ticket in between the check and the switch.
                $department = Department::query()->lockForUpdate()->findOrFail($department->id);
                if ($why = self::whyNotDeactivatable($department)) {
                    throw ValidationException::withMessages(['is_active' => $why]);
                }
            }
            $department->update($data);
        });

        return response()->json(['id' => $department->id]);
    }

    /**
     * Switching a department off is refused while it still has patients waiting or being
     * served today, or staff assigned to its windows: those are cleared on purpose first
     * (Dashboard → Move a number; Setup → unassign), never lost by accident.
     */
    private static function whyNotDeactivatable(Department $department): ?string
    {
        $reasons = [];

        $patients = Ticket::query()->today()
            ->where('department_id', $department->id)
            ->whereIn('status', ['waiting', 'serving'])
            ->orderBy('issued_at')
            ->pluck('number');
        if ($patients->isNotEmpty()) {
            $n = $patients->count();
            $reasons[] = $n.' '.($n === 1 ? 'patient is' : 'patients are').' still waiting or being served ('
                .$patients->take(5)->implode(', ').($n > 5 ? ', …' : '').'). Move or finish them first (Dashboard → Move a number).';
        }

        $staffed = $department->servicePoints()->whereNotNull('user_id')->with('user:id,name')->get();
        if ($staffed->isNotEmpty()) {
            $label = $department->stationLabel();
            $list = $staffed->map(fn ($p) => "{$label} {$p->number} ({$p->user?->name})")->implode(', ');
            $reasons[] = "Staff are still assigned: {$list}. Unassign them first.";
        }

        return $reasons ? "{$department->name} can't be switched off yet. ".implode(' ', $reasons) : null;
    }

    /** An icon that fits the name (Cashier → payments, Laboratory → biotech, …), else one not used yet. */
    private static function iconFor(string $name): string
    {
        $lower = strtolower($name);
        foreach (self::ICON_BY_NAME as $pattern => $icon) {
            if (preg_match('/'.$pattern.'/', $lower)) {
                return $icon;
            }
        }
        $used = Department::query()->pluck('icon')->all();

        return collect(self::ICONS)->first(fn ($i) => ! in_array($i, $used, true))
            ?? self::ICONS[Department::query()->count() % count(self::ICONS)];
    }
}
