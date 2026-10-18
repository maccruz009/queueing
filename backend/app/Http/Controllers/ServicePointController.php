<?php

namespace App\Http\Controllers;

use App\Models\Department;
use App\Models\ServicePoint;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class ServicePointController extends Controller
{
    public function store(Department $department): JsonResponse
    {
        $point = DB::transaction(function () use ($department) {
            $last = (int) $department->servicePoints()->lockForUpdate()->max('number');

            return $department->servicePoints()->create(['number' => $last + 1, 'is_open' => false]);
        });

        return response()->json(['id' => $point->id, 'number' => $point->number], 201);
    }

    public function update(Request $request, ServicePoint $servicePoint): JsonResponse
    {
        $data = $request->validate([
            'user_id' => ['sometimes', 'nullable', 'integer', 'exists:users,id'],
            'is_open' => ['sometimes', 'boolean'],
            // The building's own number, e.g. Room 482 (unique within the department).
            'number' => ['sometimes', 'integer', 'between:1,9999'],
        ], [
            'number.integer' => 'Use a number from 1 to 9999.',
            'number.between' => 'Use a number from 1 to 9999.',
        ]);

        DB::transaction(function () use ($data, $servicePoint) {
            if (array_key_exists('user_id', $data)) {
                $userId = $data['user_id'];

                if ($userId) {
                    $user = User::query()->findOrFail($userId);
                    if ($user->role !== 'staff' || ! $user->is_active) {
                        throw ValidationException::withMessages(['user_id' => 'Only active staff can be assigned.']);
                    }
                    $department = $servicePoint->department;
                    if (! $department->is_active) {
                        throw ValidationException::withMessages(['user_id' => "{$department->name} is inactive. Switch it on in Setup before assigning staff."]);
                    }
                    // One user, one service point: free their previous one first.
                    ServicePoint::query()
                        ->where('user_id', $userId)
                        ->whereKeyNot($servicePoint->id)
                        ->update(['user_id' => null]);
                }

                $servicePoint->user_id = $userId;
            }

            if (array_key_exists('number', $data) && (int) $data['number'] !== $servicePoint->number) {
                $taken = ServicePoint::query()
                    ->where('department_id', $servicePoint->department_id)
                    ->where('number', $data['number'])
                    ->lockForUpdate()->exists();
                if ($taken) {
                    $label = $servicePoint->department->stationLabel();
                    throw ValidationException::withMessages(['number' => "{$label} {$data['number']} already exists in this department."]);
                }
                $servicePoint->number = (int) $data['number'];
            }

            if (array_key_exists('is_open', $data)) {
                $servicePoint->is_open = $data['is_open'];
            }

            $servicePoint->save();
        });

        return response()->json(['id' => $servicePoint->id]);
    }

    public function destroy(ServicePoint $servicePoint): JsonResponse
    {
        $department = $servicePoint->department;

        if ($serving = $servicePoint->servingTicket) {
            throw ValidationException::withMessages([
                'service_point' => "{$department->stationLabel()} {$servicePoint->number} is serving {$serving->number}. Finish it first.",
            ]);
        }

        DB::transaction(function () use ($servicePoint, $department) {
            // Plain Window 1..n numbering closes up after a delete (1, 2, 3 → 1, 2); custom
            // numbers (Room 482, 483…) are the building's own and are left alone.
            $numbers = $department->servicePoints()->pluck('number')->all();
            $plain = $numbers === range(1, count($numbers));
            $servicePoint->delete();
            if (! $plain) {
                return;
            }

            $department->servicePoints()->get()->each(function (ServicePoint $p, int $i) {
                if ($p->number !== $i + 1) {
                    $p->update(['number' => $i + 1]);
                }
            });
        });

        return response()->json(null, 204);
    }
}
