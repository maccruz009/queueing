<?php

use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->alias([
            'role' => \App\Http\Middleware\EnsureUserHasRole::class,
        ]);
        // Signed-out API requests get a JSON 401, never a redirect: the login page is in the React
        // app, there's no Laravel "login" route (a browser opening an API URL used to get a 500).
        $middleware->redirectGuestsTo(fn ($request) => $request->is('api/*') ? null : '/login');
        // Yesterday's waiting/serving/skipped tickets → "expired", once per day (first request after midnight).
        $middleware->appendToGroup('api', \App\Http\Middleware\CloseStaleTickets::class);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(fn ($request) => $request->is('api/*'));
    })->create();
