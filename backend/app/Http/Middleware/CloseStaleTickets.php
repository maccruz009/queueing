<?php

namespace App\Http\Middleware;

use App\Services\StaleTicketCloser;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** Every API request: close yesterday's open tickets once per day, before the request is handled. */
class CloseStaleTickets
{
    public function __construct(private StaleTicketCloser $closer) {}

    public function handle(Request $request, Closure $next): Response
    {
        $this->closer->closeOncePerDay();

        return $next($request);
    }
}
