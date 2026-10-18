<?php

namespace App\Services;

use App\Models\DisplayEvent;
use App\Models\DisplayPairing;
use Illuminate\Support\Facades\Log;
use Laravel\Sanctum\PersonalAccessToken;

/**
 * Nightly clean-up (routes/console.php, 00:10). Removes only what is expired or old; tickets
 * and call history are never touched (they are the Reports). OPEN-ISSUES #13 / #32.
 */
class Housekeeping
{
    /** Device Activity (Came online, Woken by …) is kept this long. */
    public const DEVICE_EVENT_DAYS = 90;

    /** @return array{tokens: int, pairings: int, device_events: int} */
    public function run(): array
    {
        $counts = [
            // Sign-ins that expired more than a day ago (expired ones stop working anyway).
            'tokens' => PersonalAccessToken::query()->where('expires_at', '<', now()->subDay())->delete(),
            // Pairing codes nobody used (a used one is deleted when the device collects its token).
            'pairings' => DisplayPairing::query()->whereNull('display_id')->where('expires_at', '<', now()->subHour())->delete(),
            'device_events' => DisplayEvent::query()->where('created_at', '<', now()->subDays(self::DEVICE_EVENT_DAYS))->delete(),
        ];

        Log::channel('housekeeping')->info('Nightly clean-up', $counts);

        return $counts;
    }
}
