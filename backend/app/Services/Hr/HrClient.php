<?php

namespace App\Services\Hr;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Http;

/** What queueing reads from HR's employee directory, over HR's external API (X-Api-Key). */
class HrClient
{
    private function http(): PendingRequest
    {
        return Http::baseUrl(rtrim((string) config('hr.url'), '/'))
            ->withHeaders(['X-Api-Key' => (string) config('hr.key')])
            ->acceptJson()
            ->timeout(config('hr.timeout'));
    }

    /** Active employees matching a name or employee ID, trimmed to what the Users page shows. */
    public function employees(string $search, int $limit = 15): array
    {
        try {
            $r = $this->http()->get('/external/employees', ['status' => 'active', 'search' => $search, 'per_page' => $limit]);
        } catch (ConnectionException) {
            throw new HrUnreachable('HR did not answer');
        }

        if (! $r->ok() || ! is_array($r->json('data'))) {
            throw new HrUnreachable("HR answered {$r->status()}");
        }

        return array_map(fn (array $e) => [
            'employee_id'     => (string) ($e['employee_id'] ?? ''),
            'full_name'       => (string) ($e['full_name'] ?? ''),
            'position'        => $e['position'] ?? null,
            'department_name' => $e['department_name'] ?? null,
        ], $r->json('data'));
    }

    /** One employee by employee ID; null if HR doesn't know them. */
    public function employee(string $employeeId): ?array
    {
        try {
            $r = $this->http()->get('/external/employees/'.rawurlencode($employeeId));
        } catch (ConnectionException) {
            throw new HrUnreachable('HR did not answer');
        }

        if ($r->status() === 404) {
            // Only HR's own answer means the employee is gone. Any other 404 (wrong HR_API_URL,
            // a renamed route, another app on the port) would otherwise disable everyone at once.
            if ($r->json('message') === 'Employee not found.') {
                return null;
            }
            throw new HrUnreachable('HR answered 404 without its "Employee not found." reply');
        }
        if (! $r->ok() || ! is_string($r->json('employee_id'))) {
            throw new HrUnreachable("HR answered {$r->status()}");
        }

        return $r->json();
    }
}
