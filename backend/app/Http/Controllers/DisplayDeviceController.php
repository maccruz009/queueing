<?php

namespace App\Http\Controllers;

use App\Models\Display;
use App\Models\DisplayPairing;
use App\Models\Playlist;
use App\Models\Ticket;
use App\Services\AutoShutdown;
use App\Services\DisplayMonitor;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Endpoints the TV board itself calls (no user login).
 *  - An unpaired board asks for a pairing code and polls until an admin claims it.
 *  - A paired board sends a heartbeat every few seconds with its device token and
 *    gets back its settings and any pending commands (reload, identify).
 */
class DisplayDeviceController extends Controller
{
    /** No 0/O, 1/I/L — easy to read off a TV across a room. */
    private const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

    public function requestPairing(Request $request): JsonResponse
    {
        $data = $request->validate([
            'hostname' => ['nullable', 'string', 'max:100'],
            'ip' => ['nullable', 'ipv4'],
            'mac' => ['nullable', 'string', 'max:17'],
            'kind' => ['nullable', Rule::in(['display', 'kiosk'])],
        ]);

        DisplayPairing::query()->where('expires_at', '<', now())->whereNull('display_id')->delete();

        do {
            $code = '';
            for ($i = 0; $i < 6; $i++) {
                $code .= self::CODE_ALPHABET[random_int(0, strlen(self::CODE_ALPHABET) - 1)];
            }
        } while (DisplayPairing::query()->where('code', $code)->exists());

        $pollToken = Str::random(48);
        $pairing = DisplayPairing::create([
            'code' => $code,
            'kind' => $data['kind'] ?? 'display',
            'poll_token_hash' => hash('sha256', $pollToken),
            'hostname' => $data['hostname'] ?? null,
            // Only what the TV reports: behind Docker Desktop $request->ip() is the Docker gateway.
            'ip' => $data['ip'] ?? null,
            'mac' => self::mac($data['mac'] ?? null),
            'expires_at' => now()->addMinutes(config('displays.pairing_minutes')),
        ]);

        return response()->json([
            'code' => $code,
            'poll_token' => $pollToken,
            'expires_at' => $pairing->expires_at->toIso8601String(),
        ], 201);
    }

    public function pollPairing(string $pollToken): JsonResponse
    {
        $pairing = DisplayPairing::query()->where('poll_token_hash', hash('sha256', $pollToken))->first();

        if (! $pairing || (! $pairing->display_id && $pairing->expires_at->isPast())) {
            return response()->json(['message' => 'Pairing code expired.'], 410);
        }

        if ($pairing->display_id && $pairing->device_token) {
            // Hand the device token over exactly once.
            $token = $pairing->device_token;
            $pairing->delete();

            return response()->json(['paired' => true, 'token' => $token]);
        }

        return response()->json(['paired' => false, 'code' => $pairing->code]);
    }

    /**
     * The power helper on a TV/kiosk PC asks once a minute whether to shut down (Auto shutdown).
     * It has no device token (that lives in Chrome), so it's identified by its MAC: the worst
     * a stranger on the LAN can do is use up today's shutdown, never cause one.
     */
    public function powerCheck(Request $request, AutoShutdown $autoShutdown): JsonResponse
    {
        $request->merge(['mac' => strtoupper(str_replace('-', ':', trim((string) $request->input('mac'))))]);
        $data = $request->validate([
            'mac' => ['required', 'regex:/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/'],
        ]);

        return response()->json([
            'shutdown' => $autoShutdown->check($data['mac']),
            'warning_sec' => AutoShutdown::WARNING_SEC,
        ]);
    }

    public function heartbeat(Request $request, DisplayMonitor $monitor): JsonResponse
    {
        $display = $this->display($request);
        if (! $display) {
            return response()->json(['message' => 'This display is not registered. Pair it again.'], 401);
        }

        $data = $request->validate([
            'sound_started' => [$display->isKiosk() ? 'sometimes' : 'required', 'boolean'],
            'printed_ticket_ids' => ['sometimes', 'array', 'max:50'],
            'printed_ticket_ids.*' => ['integer'],
            'chrome_flags' => ['sometimes', 'boolean'],
            'current_call' => ['nullable', 'string', 'max:60'],
            'voice_name' => ['nullable', 'string', 'max:150'],
            'uptime_sec' => ['nullable', 'integer', 'min:0'],
            'board_version' => ['nullable', 'string', 'max:20'],
            'ip' => ['nullable', 'ipv4'],
            'mac' => ['nullable', 'string', 'max:17'],
        ]);

        // The launcher reports the PC's real IP/MAC; fill them in if the admin hasn't.
        $reported = ['ip' => $data['ip'] ?? null, 'mac' => self::mac($data['mac'] ?? null)];
        unset($data['ip'], $data['mac']);

        // Kiosks report tickets that finished printing ("afterprint"); only their own count.
        $printed = $data['printed_ticket_ids'] ?? [];
        unset($data['printed_ticket_ids']);
        if ($display->isKiosk() && $printed
            && Ticket::query()->whereIn('id', $printed)->where('kiosk_id', $display->id)->exists()) {
            $display->last_print_at = now();
        }
        foreach ($reported as $k => $v) {
            if ($v && ! $display->{$k}) {
                $display->{$k} = $v;
            }
        }

        $display->fill($data + ['last_seen_at' => now(), 'last_ip' => $reported['ip']]);
        $display->save();
        $monitor->sync($display);

        $commands = $display->commands()->whereNull('delivered_at')->orderBy('id')->get();
        if ($commands->isNotEmpty()) {
            $display->commands()->whereIn('id', $commands->pluck('id'))->update(['delivered_at' => now()]);
        }

        return response()->json([
            'display' => ['id' => $display->id, 'name' => $display->name, 'ip' => $display->ip, 'kind' => $display->kind],
            'settings_version' => $display->settings_version,
            'settings' => $this->settings($display),
            'commands' => $commands->pluck('action')->values(),
            'server_time' => (int) floor(microtime(true) * 1000), // ms: synced ads run on this clock
        ]);
    }

    /** "3c-7c-3f-12-ab-9e" → "3C:7C:3F:12:AB:9E"; anything else → null. */
    private static function mac(?string $mac): ?string
    {
        $hex = strtoupper(preg_replace('/[^0-9A-Fa-f]/', '', (string) $mac));

        return strlen($hex) === 12 ? implode(':', str_split($hex, 2)) : null;
    }

    private function display(Request $request): ?Display
    {
        $token = (string) $request->header('X-Display-Token');

        return $token === '' ? null : Display::query()->where('token_hash', hash('sha256', $token))->first();
    }

    /** Everything the board needs to render — replaces the old ?dept=&ads= URL options. */
    private function settings(Display $display): array
    {
        if ($display->isKiosk()) {
            return ['departments' => $display->departments] + $display->kioskSettings();
        }

        $items = $display->playlist?->items()->with('media')->get()->filter(fn ($i) => $i->media) ?? collect();

        return [
            'departments' => $display->departments,
            'show_ads' => $display->show_ads,
            'ad_volume' => $display->ad_volume,
            'ad_sound' => $display->ad_sound,
            'voice_rate' => $display->voice_rate,
            'repeat' => $display->repeat_announcement,
            'sync' => (bool) $display->playlist?->sync_boards && $items->isNotEmpty() && Playlist::syncable($items),
            'ads' => $items->map(fn ($i) => [
                'type' => $i->media->type,
                'src' => $i->media->url(),
                'seconds' => $i->media->type === 'image' ? ($i->seconds ?: 8) : null,
                'duration' => $i->media->type === 'video' ? $i->media->duration_sec : null,
            ])->values(),
        ];
    }
}
