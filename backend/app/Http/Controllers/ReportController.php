<?php

namespace App\Http\Controllers;

use App\Services\ReportBuilder;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/** Admin → Reports: summary for a date range, and the ticket history of one day. */
class ReportController extends Controller
{
    private const MAX_DAYS = 366;

    public function __construct(private ReportBuilder $reports) {}

    public function summary(Request $request): JsonResponse
    {
        $data = $request->validate([
            'from' => ['required', 'date_format:Y-m-d'],
            'to' => ['required', 'date_format:Y-m-d'],
            'department_id' => ['nullable', 'integer', Rule::exists('departments', 'id')],
        ], $this->messages());

        $from = $this->date($data['from']);
        $to = $this->date($data['to']);
        if ($to->lt($from)) {
            throw ValidationException::withMessages(['to' => 'The end date must be on or after the start date.']);
        }
        if ($from->diffInDays($to) + 1 > self::MAX_DAYS) {
            throw ValidationException::withMessages(['to' => 'Pick a range of at most '.self::MAX_DAYS.' days.']);
        }

        return response()->json($this->reports->summary($from, $to, $data['department_id'] ?? null));
    }

    public function tickets(Request $request): JsonResponse
    {
        $data = $request->validate([
            'date' => ['required', 'date_format:Y-m-d'],
            'department_id' => ['nullable', 'integer', Rule::exists('departments', 'id')],
        ], $this->messages());

        $date = $this->date($data['date']);

        return response()->json([
            'date' => $date->toDateString(),
            'tickets' => $this->reports->day($date, $data['department_id'] ?? null),
        ]);
    }

    private function date(string $value): CarbonImmutable
    {
        return CarbonImmutable::createFromFormat('Y-m-d', $value, config('app.timezone'))->startOfDay();
    }

    private function messages(): array
    {
        return [
            'from.required' => 'Pick a start date.',
            'to.required' => 'Pick an end date.',
            'date.required' => 'Pick a date.',
            '*.date_format' => 'Use a date like 2026-10-01.',
        ];
    }
}
