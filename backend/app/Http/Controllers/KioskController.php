<?php

namespace App\Http\Controllers;

use App\Models\Department;
use App\Models\Display;
use App\Models\Ticket;
use App\Services\QueueRule;
use App\Services\TicketIssuer;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/** Public endpoints for the patient self-service kiosk (no login). */
class KioskController extends Controller
{
    public function departments(): JsonResponse
    {
        $waiting = Ticket::query()->today()
            ->where('status', 'waiting')
            ->selectRaw('department_id, COUNT(*) AS n')
            ->groupBy('department_id')
            ->pluck('n', 'department_id');

        $departments = Department::query()->active()
            ->orderBy('sort_order')->orderBy('id')
            ->get(['id', 'code', 'name', 'icon', 'location'])
            ->map(fn (Department $d) => [
                'id' => $d->id,
                'code' => $d->code,
                'name' => $d->name,
                'icon' => $d->icon,
                'location' => $d->location,
                'waiting' => (int) ($waiting[$d->id] ?? 0),
            ]);

        return response()->json($departments);
    }

    public function issue(Request $request, TicketIssuer $issuer, QueueRule $rule): JsonResponse
    {
        $data = $request->validate([
            'department_id' => ['required', 'integer', Rule::exists('departments', 'id')],
            'patient_type' => ['required', Rule::in(['regular', 'senior', 'pwd'])],
        ]);

        $department = Department::query()->findOrFail($data['department_id']);
        $department->assertTakingPatients('department_id'); // an old kiosk screen may still show it

        // A paired kiosk (X-Display-Token) may only issue for the departments it offers.
        // No token, or one that isn't a kiosk's, is the plain URL kiosk: issue as before.
        $kiosk = $this->kiosk($request);
        if ($kiosk && ! $kiosk->offers($department->code)) {
            throw ValidationException::withMessages(['department_id' => "This kiosk doesn't offer that department."]);
        }
        if ($kiosk && $kiosk->kioskSettings()['one_button'] && $data['patient_type'] !== 'regular') {
            throw ValidationException::withMessages(['patient_type' => 'This kiosk issues Regular tickets only.']);
        }
        $ticket = $issuer->issue($department, $data['patient_type'], null, $kiosk?->id);
        $ticket->setRelation('department', $department);

        return response()->json([
            'id' => $ticket->id,
            'number' => $ticket->number,
            'lane' => $ticket->lane,
            'patient_type' => $ticket->patient_type,
            'issued_at' => $ticket->issued_at->toIso8601String(),
            'ahead' => $rule->callsAhead($ticket),
            'department' => [
                'id' => $department->id,
                'code' => $department->code,
                'name' => $department->name,
                'location' => $department->location,
            ],
        ], 201);
    }

    private function kiosk(Request $request): ?Display
    {
        $token = (string) $request->header('X-Display-Token');

        return $token === '' ? null : Display::query()
            ->where('kind', 'kiosk')->where('token_hash', hash('sha256', $token))->first();
    }
}
