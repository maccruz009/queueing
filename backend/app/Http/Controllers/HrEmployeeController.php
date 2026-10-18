<?php

namespace App\Http\Controllers;

use App\Services\Hr\HrClient;
use App\Services\Hr\HrUnreachable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** Employee search for the Add user dialog; HR's key stays on the server. */
class HrEmployeeController extends Controller
{
    public function index(Request $request, HrClient $hr): JsonResponse
    {
        $q = trim((string) $request->query('q', ''));
        if (mb_strlen($q) < 2) {
            return response()->json([]);
        }

        try {
            return response()->json($hr->employees($q));
        } catch (HrUnreachable) {
            return response()->json(['message' => "Can't reach HR right now."], 503);
        }
    }
}
