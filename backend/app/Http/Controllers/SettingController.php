<?php

namespace App\Http\Controllers;

use App\Models\Setting;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class SettingController extends Controller
{
    public function show(): JsonResponse
    {
        return response()->json([
            'priority_ratio' => Setting::priorityRatio(),
            'ticket_numbering' => Setting::get(Setting::TICKET_NUMBERING),
        ]);
    }

    public function update(Request $request): JsonResponse
    {
        $data = $request->validate([
            'priority_ratio' => ['required_without:ticket_numbering', 'integer', 'between:1,9'],
            'ticket_numbering' => ['required_without:priority_ratio', Rule::in(Setting::NUMBERING_MODES)],
        ]);

        foreach ($data as $key => $value) {
            Setting::put($key, (string) $value);
        }

        return $this->show();
    }
}
