<?php

namespace App\Providers;

use App\Http\Controllers\AuthController;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\RateLimiter;
use Laravel\Sanctum\Events\TokenAuthenticated;
use Laravel\Sanctum\Sanctum;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        // Named limiters, each with its own counter. Behind Docker Desktop every
        // client has the same IP (the Docker gateway), so an IP-keyed limit is one
        // counter for the whole hospital. Key by what identifies the caller instead.
        $limit = fn (string $name, int $perMinute, callable $by) => RateLimiter::for($name,
            fn (Request $r) => Limit::perMinute($perMinute)->by($name.'|'.$by($r)));

        // Per account (the lockout after repeated wrong passwords is in AuthController).
        $limit('login', 20, fn (Request $r) => strtolower(ltrim(trim((string) $r->input('username')), '@')));
        // Per display / per pairing: a board beats every 5 s (12/min).
        $limit('device-heartbeat', 30, fn (Request $r) => hash('sha256', (string) $r->header('X-Display-Token')));
        $limit('device-poll', 30, fn (Request $r) => (string) $r->route('pollToken'));
        // Per PC: the power helper checks once a minute.
        $limit('device-power', 10, fn (Request $r) => strtoupper((string) $r->input('mac')));
        // No caller identity on these: one shared counter, sized for all kiosks / boards together.
        $limit('kiosk-issue', 120, fn () => 'all');
        $limit('device-pair', 30, fn () => 'all');

        // Sign-ins: tokens from before expiries existed (no expires_at) stop 7 days after
        // sign-in; "Keep me signed in" restarts its 7 days whenever it's used.
        Sanctum::authenticateAccessTokensUsing(fn ($token, bool $isValid) => $isValid
            && ($token->expires_at || $token->created_at->gt(now()->subDays(AuthController::REMEMBER_DAYS))));
        Event::listen(TokenAuthenticated::class, fn (TokenAuthenticated $e) => AuthController::keepSignedIn($e->token));
    }
}
