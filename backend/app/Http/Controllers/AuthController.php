<?php

namespace App\Http\Controllers;

use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Laravel\Sanctum\PersonalAccessToken;

class AuthController extends Controller
{
    /** "Keep me signed in": signed out after this many days without using the system. */
    public const REMEMBER_DAYS = 7;

    /** Without it: signed out this many hours after signing in. */
    public const SESSION_HOURS = 12;

    /** Wrong passwords allowed per account before it's locked for LOCK_SECONDS. */
    public const MAX_FAILURES = 10;

    public const LOCK_SECONDS = 900;

    public function login(Request $request): JsonResponse
    {
        $username = strtolower(ltrim(trim((string) $request->input('username')), '@'));
        $password = (string) $request->input('password');

        if ($username === '' || $password === '') {
            return response()->json(['message' => 'Please enter your employee ID and password.'], 422);
        }

        // Lock the account (not the PC: every client has the same IP behind Docker)
        // after repeated wrong passwords. An admin password reset lifts it.
        $lockKey = self::lockKey($username);
        if (RateLimiter::tooManyAttempts($lockKey, self::MAX_FAILURES)) {
            $minutes = (int) ceil(RateLimiter::availableIn($lockKey) / 60);

            return response()->json(['message' => "Too many failed sign-in attempts. Try again in {$minutes} minute".($minutes === 1 ? '' : 's').' or ask an administrator to reset your password.'], 429);
        }

        $user = User::query()->where('username', $username)->first();

        if (! $user || ! Hash::check($password, $user->password)) {
            RateLimiter::hit($lockKey, self::LOCK_SECONDS);

            return response()->json(['message' => 'Incorrect username or password.'], 422);
        }

        RateLimiter::clear($lockKey);

        if (! $user->is_active) {
            return response()->json(['message' => 'Your account is disabled. Ask an administrator.'], 403);
        }

        $user->forceFill(['last_login_at' => now()])->save();

        // Sign-ins expire: 12 hours, or 7 days with "Keep me signed in" (restarted on use, keepSignedIn).
        $expires = $request->boolean('remember') ? now()->addDays(self::REMEMBER_DAYS) : now()->addHours(self::SESSION_HOURS);

        return response()->json([
            'user' => $this->present($user),
            'token' => $user->createToken('mmg-queue', ['*'], $expires)->plainTextToken,
        ]);
    }

    /**
     * A "Keep me signed in" sign-in (one that runs longer than SESSION_HOURS) restarts its
     * REMEMBER_DAYS on every use, so staff are only signed out after a week away, never in
     * the middle of a shift. Saved at most once an hour: the consoles poll every few seconds.
     */
    public static function keepSignedIn(PersonalAccessToken $token): void
    {
        if (! $token->expires_at || $token->expires_at->lte($token->created_at->copy()->addHours(self::SESSION_HOURS))) {
            return; // 12-hour sign-in: fixed
        }
        $renewed = now()->addDays(self::REMEMBER_DAYS);
        if ($token->expires_at->lt($renewed->copy()->subHour())) {
            $token->forceFill(['expires_at' => $renewed])->save();
        }
    }

    public static function lockKey(string $username): string
    {
        return 'login-failures|'.strtolower($username);
    }

    public function logout(Request $request): JsonResponse
    {
        $request->user()->currentAccessToken()->delete();

        return response()->json(['message' => 'Logged out.']);
    }

    public function me(Request $request): JsonResponse
    {
        return response()->json($this->present($request->user()));
    }

    public function changePassword(Request $request): JsonResponse
    {
        $request->validate([
            'current_password' => ['required', 'string'],
            'password' => ['required', 'string', 'min:8', 'different:current_password', 'confirmed'],
        ], [
            'current_password.required' => 'Enter your current password.',
            'password.required' => 'New password must be at least 8 characters.',
            'password.min' => 'New password must be at least 8 characters.',
            'password.different' => 'New password must be different from the current one.',
            'password.confirmed' => 'New passwords do not match.',
        ]);

        $user = $request->user();

        if (! Hash::check($request->input('current_password'), $user->password)) {
            return response()->json(['message' => 'Your current password is incorrect.'], 422);
        }

        $user->update(['password' => $request->input('password')]);
        // Sign out every other device; keep this session.
        $user->tokens()->whereKeyNot(data_get($user->currentAccessToken(), 'id'))->delete();

        return response()->json(['message' => 'Password updated.']);
    }

    private function present(User $user): array
    {
        return [
            'id' => $user->id,
            'name' => $user->name,
            'username' => $user->username,
            'role' => $user->role,
        ];
    }
}
