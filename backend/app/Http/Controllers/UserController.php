<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\Hr\HrClient;
use App\Services\Hr\HrUnreachable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class UserController extends Controller
{
    public function index(): JsonResponse
    {
        $users = User::query()
            ->with('servicePoint.department:id,name,unit_label,call_to')
            ->orderBy('id')
            ->get()
            ->map(function (User $u) {
                $point = $u->servicePoint;

                return [
                    'id' => $u->id,
                    'hr_user_id' => $u->hr_user_id,
                    'name' => $u->name,
                    'username' => $u->username,
                    'role' => $u->role,
                    'is_active' => $u->is_active,
                    'disabled_reason' => $u->disabled_reason,
                    'last_login_at' => $u->last_login_at?->toIso8601String(),
                    'assignment' => $point ? "{$point->department->name} · {$point->department->stationLabel()} {$point->number}" : null,
                ];
            });

        return response()->json($users);
    }

    /**
     * Add an HR employee. HR is asked again on save, so a search result from a minute
     * ago can't add someone who has just left. The employee ID becomes the sign-in name.
     */
    public function store(Request $request, HrClient $hr): JsonResponse
    {
        $data = $request->validate([
            'employee_id' => ['required', 'string', 'max:50'],
            'password' => ['required', 'string', 'min:8', 'confirmed'],
            'role' => ['required', Rule::in(['admin', 'staff'])],
        ], [
            'employee_id.required' => 'Pick an employee from HR.',
            'password.required' => 'Password must be at least 8 characters.',
            'password.min' => 'Password must be at least 8 characters.',
            'password.confirmed' => 'Passwords do not match.',
        ]);

        try {
            $employee = $hr->employee(trim($data['employee_id']));
        } catch (HrUnreachable) {
            self::notAdded("Can't reach HR right now, so the user wasn't added. Try again in a moment.");
        }

        if (! $employee || ! is_int($employee['user_id'] ?? null) || in_array($employee['status'] ?? null, User::HR_BLOCKED_STATUSES, true)) {
            self::notAdded('That employee is not active in HR.');
        }

        $username = strtolower($employee['employee_id']);
        if (User::query()->where('hr_user_id', $employee['user_id'])->orWhere('username', $username)->exists()) {
            self::notAdded("{$employee['full_name']} already has a queueing account.");
        }

        $user = User::create([
            'hr_user_id' => $employee['user_id'],
            'name' => $employee['full_name'],
            'username' => $username,
            'password' => $data['password'],
            'role' => $data['role'],
            'is_active' => true,
        ]);

        return response()->json(['id' => $user->id], 201);
    }

    private static function notAdded(string $message): never
    {
        throw ValidationException::withMessages(['employee_id' => $message]);
    }

    public function update(Request $request, User $user): JsonResponse
    {
        $data = $request->validate([
            'is_active' => ['required', 'boolean'],
        ]);

        if (! $data['is_active'] && $user->is($request->user())) {
            throw ValidationException::withMessages(['is_active' => "You can't deactivate your own account."]);
        }

        // Switching someone back on clears why they were switched off.
        $user->update($data + ($data['is_active'] ? ['disabled_reason' => null] : []));

        if (! $user->is_active) {
            $user->tokens()->delete();
        }

        return response()->json(['id' => $user->id]);
    }

    public function password(Request $request, User $user): JsonResponse
    {
        $request->validate([
            'password' => ['required', 'string', 'min:8', 'confirmed'],
        ], [
            'password.required' => 'Password must be at least 8 characters.',
            'password.min' => 'Password must be at least 8 characters.',
            'password.confirmed' => 'Passwords do not match.',
        ]);

        $user->update(['password' => $request->input('password')]);
        RateLimiter::clear(AuthController::lockKey($user->username)); // a reset unlocks the account

        // Sign the user out of other devices so the old password stops working right away.
        $currentId = data_get($request->user()->currentAccessToken(), 'id');
        $user->tokens()->when($user->is($request->user()), fn ($q) => $q->whereKeyNot($currentId))->delete();

        return response()->json(['id' => $user->id]);
    }

    public function destroy(Request $request, User $user): JsonResponse
    {
        if ($user->is($request->user())) {
            throw ValidationException::withMessages(['user' => "You can't delete your own account."]);
        }

        DB::transaction(function () use ($user) {
            $user->tokens()->delete();
            $user->delete();
        });

        return response()->json(null, 204);
    }
}
