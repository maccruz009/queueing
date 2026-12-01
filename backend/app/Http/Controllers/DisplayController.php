<?php

namespace App\Http\Controllers;

use App\Models\Department;
use App\Models\Display;
use App\Models\DisplayPairing;
use App\Models\Ticket;
use App\Services\DisplayMonitor;
use App\Services\DeviceWaker;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use RuntimeException;

/** Admin → Displays: see, configure and control every TV board. */
class DisplayController extends Controller
{
    public function __construct(private DisplayMonitor $monitor) {}

    public function index(Request $request): JsonResponse
    {
        $displays = Display::query()->where('kind', $this->kind($request))->with('playlist:id,name')->orderBy('id')->get();

        return response()->json($displays->map(fn (Display $d) => $this->present($d))->values());
    }

    public function events(Display $display): JsonResponse
    {
        return response()->json($display->events()->with('user:id,name')->limit(20)->get()->map(fn ($e) => [
            'id' => $e->id,
            'type' => $e->type,
            'text' => $e->text,
            'tone' => $e->tone,
            'at' => $e->created_at->toIso8601String(),
        ]));
    }

    /** Step 1 of Add display: look up a pairing code shown on a TV. */
    public function lookupPairing(Request $request, string $code): JsonResponse
    {
        $pairing = $this->pendingPairing($code, $this->kind($request));

        return response()->json(['code' => $pairing->code, 'hostname' => $pairing->hostname, 'ip' => $pairing->ip, 'mac' => $pairing->mac]);
    }

    public function store(Request $request): JsonResponse
    {
        $kind = $this->kind($request);
        $data = $this->validated($request, creating: true, kind: $kind);
        $pairing = ! empty($data['code']) ? $this->pendingPairing($data['code'], $kind) : null;
        unset($data['code']);

        $display = Display::create($data + [
            'kind' => $kind,
            'checklist' => array_fill_keys($kind === 'kiosk' ? Display::KIOSK_CHECKLIST : Display::CHECKLIST, false),
            'last_state' => 'offline',
        ]);

        if ($pairing) {
            $token = Str::random(64);
            $display->update(['token_hash' => hash('sha256', $token)]);
            $pairing->update(['display_id' => $display->id, 'device_token' => $token]);
            $display->log('paired', 'Paired by '.$request->user()->name, 'good', $request->user()->id);
        } else {
            $display->log('added', 'Added manually by '.$request->user()->name, 'good', $request->user()->id);
        }

        return response()->json($this->present($display->fresh('playlist')), 201);
    }

    public function update(Request $request, Display $display): JsonResponse
    {
        $data = $this->validated($request, creating: false, kind: $display->kind, display: $display);
        $boardKeys = $display->isKiosk()
            ? ['departments', 'kiosk_settings']
            : ['departments', 'playlist_id', 'show_ads', 'ad_volume', 'ad_sound', 'voice_rate', 'repeat_announcement'];

        $display->fill($data);
        $boardChanged = $display->isDirty($boardKeys);
        $changed = $display->isDirty();
        if ($boardChanged) {
            $display->settings_version++;
        }
        $display->save();

        if ($changed) {
            $display->log('settings', 'Settings changed by '.$request->user()->name, 'info', $request->user()->id);
        }

        return response()->json($this->present($display->fresh('playlist')));
    }

    /** Re-pair an existing display (browser data cleared, PC replaced) — keeps its settings. */
    public function repair(Request $request, Display $display): JsonResponse
    {
        $request->validate(['code' => ['required', 'string', 'max:10']], ['code.required' => 'Enter the code shown on the '.($display->isKiosk() ? 'kiosk.' : 'TV.')]);
        $pairing = $this->pendingPairing($request->input('code'), $display->kind);

        $token = Str::random(64);
        $display->update([
            'token_hash' => hash('sha256', $token), // the old token stops working
            'hostname' => $display->hostname ?: $pairing->hostname,
            'ip' => $display->ip ?: $pairing->ip,
            'mac' => $display->mac ?: $pairing->mac,
        ]);
        $pairing->update(['display_id' => $display->id, 'device_token' => $token]);
        $display->log('paired', 'Paired again by '.$request->user()->name, 'good', $request->user()->id);

        return response()->json($this->present($display->fresh('playlist')));
    }

    public function destroy(Display $display): JsonResponse
    {
        $display->delete(); // the board's token stops working → it shows the pairing screen

        return response()->json(null, 204);
    }

    public function wake(Request $request, Display $display, DeviceWaker $waker): JsonResponse
    {
        $this->wakeOne($request, $display, $waker);

        return response()->json($this->present($display->fresh('playlist')));
    }

    public function wakeOffline(Request $request, DeviceWaker $waker): JsonResponse
    {
        $woken = [];
        foreach (Display::query()->where('kind', $this->kind($request))->whereNotNull('mac')->get() as $display) {
            if (in_array($this->monitor->sync($display), ['offline', 'failed'], true)) {
                $this->wakeOne($request, $display, $waker);
                $woken[] = $display->name;
            }
        }

        return response()->json(['woken' => $woken]);
    }

    public function command(Request $request, Display $display): JsonResponse
    {
        $data = $request->validate(['action' => ['required', Rule::in(['reload', 'identify'])]]);

        if (! $display->isLive()) {
            throw ValidationException::withMessages(['display' => "{$display->name} is offline."]);
        }

        $display->commands()->create(['action' => $data['action']]);
        if ($data['action'] === 'reload') {
            $display->log('reloaded', ($display->isKiosk() ? 'Kiosk' : 'Board').' reloaded by '.$request->user()->name, 'info', $request->user()->id);
        }

        return response()->json(['queued' => $data['action']]);
    }

    private function wakeOne(Request $request, Display $display, DeviceWaker $waker): void
    {
        if (! $display->mac) {
            throw ValidationException::withMessages(['mac' => "Add the MAC address of {$display->name} to use Wake."]);
        }

        try {
            $waker->wake($display, $request->user()->name, $request->user()->id);
        } catch (RuntimeException $e) {
            throw ValidationException::withMessages(['wake' => $e->getMessage()]);
        }
    }

    /** ?kind= / "kind" field: 'kiosk' or 'display' (default, so the Displays page is unchanged). */
    private function kind(Request $request): string
    {
        return $request->input('kind', $request->query('kind')) === 'kiosk' ? 'kiosk' : 'display';
    }

    private function pendingPairing(string $code, string $kind = 'display'): DisplayPairing
    {
        $clean = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $code));
        $pairing = DisplayPairing::query()
            ->where('code', $clean)
            ->whereNull('display_id')
            ->where('expires_at', '>', now())
            ->first();

        if (! $pairing) {
            throw ValidationException::withMessages(['code' => 'That code isn\'t valid or has expired. Check the code on the '.($kind === 'kiosk' ? 'kiosk.' : 'TV.')]);
        }
        if (($pairing->kind ?? 'display') !== $kind) {
            throw ValidationException::withMessages(['code' => $pairing->kind === 'kiosk'
                ? 'That code is for a kiosk. Add it in Kiosks.'
                : 'That code is for a TV display. Add it in Displays.']);
        }

        return $pairing;
    }

    private function validated(Request $request, bool $creating, string $kind = 'display', ?Display $display = null): array
    {
        $req = $creating ? 'required' : 'sometimes';

        if ($request->has('mac')) {
            $request->merge(['mac' => ($m = trim((string) $request->input('mac'))) === '' ? null : strtoupper(str_replace('-', ':', $m))]);
        }
        foreach (['location', 'hostname', 'ip', 'mesh_url'] as $k) {
            if ($request->has($k) && trim((string) $request->input($k)) === '') {
                $request->merge([$k => null]);
            }
        }

        $data = $request->validate([
            'code' => ['nullable', 'string', 'max:10'],
            'name' => [$req, 'string', 'max:100'],
            'location' => ['sometimes', 'nullable', 'string', 'max:150'],
            'departments' => [$req, function ($attr, $value, $fail) {
                if ($value === 'ALL') {
                    return;
                }
                if (! is_array($value) || ! $value) {
                    return $fail('Choose at least one department.');
                }
                $known = Department::query()->pluck('code')->all();
                if (array_diff($value, $known)) {
                    $fail('Unknown department.');
                }
            }],
            'playlist_id' => ['sometimes', 'nullable', 'integer', Rule::exists('playlists', 'id')],
            'show_ads' => ['sometimes', 'boolean'],
            'ad_volume' => ['sometimes', 'integer', 'between:0,100'],
            'ad_sound' => ['sometimes', 'boolean'],
            'voice_rate' => ['sometimes', 'numeric', 'between:0.6,1.3'],
            'repeat_announcement' => ['sometimes', 'boolean'],
            'hostname' => ['sometimes', 'nullable', 'string', 'max:100'],
            'ip' => ['sometimes', 'nullable', 'ipv4'],
            'mac' => ['sometimes', 'nullable', 'regex:/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/'],
            'mesh_url' => ['sometimes', 'nullable', 'url:http,https', 'max:500'],
            'checklist' => ['sometimes', 'array'],
            'checklist.*' => ['boolean'],
            'kiosk_settings' => ['sometimes', 'array'],
            'kiosk_settings.print' => ['sometimes', 'boolean'],
            'kiosk_settings.return_sec' => ['sometimes', 'integer', 'between:5,60'],
            'kiosk_settings.show_ahead' => ['sometimes', 'boolean'],
            'kiosk_settings.one_button' => ['sometimes', 'boolean'],
            'auto_wake' => ['sometimes', 'boolean'],
            'auto_wake_time' => ['sometimes', 'nullable', 'regex:/^([01]\d|2[0-3]):[0-5]\d$/'],
            'auto_wake_days' => ['sometimes', 'nullable', 'array'],
            'auto_wake_days.*' => ['integer', 'between:1,7'],
            'auto_shutdown' => ['sometimes', 'boolean'],
            'auto_shutdown_time' => ['sometimes', 'nullable', 'regex:/^([01]\d|2[0-3]):[0-5]\d$/'],
            'auto_shutdown_days' => ['sometimes', 'nullable', 'array'],
            'auto_shutdown_days.*' => ['integer', 'between:1,7'],
        ], [
            'auto_shutdown_time.regex' => 'Enter a time like 18:00.',
            'auto_shutdown_days.*.between' => 'Days run from 1 (Mon) to 7 (Sun).',
            'auto_wake_time.regex' => 'Enter a time like 05:30.',
            'auto_wake_days.*.between' => 'Days run from 1 (Mon) to 7 (Sun).',
            'kiosk_settings.return_sec.between' => 'Return to start must be between 5 and 60 seconds.',
            'name.required' => 'Enter a name for this display.',
            'ip.ipv4' => 'Enter a valid IP address, e.g. 192.168.30.61.',
            'mac.regex' => 'MAC address must look like 3C:7C:3F:12:AB:9E.',
            'mesh_url.url' => 'MeshCentral link must start with https://',
        ]);

        if (isset($data['name'])) {
            $data['name'] = trim($data['name']);
        }
        foreach (['auto_wake_days', 'auto_shutdown_days'] as $k) {
            if (isset($data[$k])) {
                $data[$k] = array_values(array_unique(array_map('intval', $data[$k])));
                sort($data[$k]);
            }
        }
        // Switching auto wake on (or keeping it on) needs a time and at least one day.
        if ($data['auto_wake'] ?? $display?->auto_wake ?? false) {
            if (! (array_key_exists('mac', $data) ? $data['mac'] : $display?->mac)) {
                throw ValidationException::withMessages(['mac' => 'Auto wake needs the MAC address of this PC.']);
            }
            if (! ($data['auto_wake_time'] ?? (array_key_exists('auto_wake_time', $data) ? null : $display?->auto_wake_time))) {
                throw ValidationException::withMessages(['auto_wake_time' => 'Enter a time like 05:30.']);
            }
            if (! ($data['auto_wake_days'] ?? (array_key_exists('auto_wake_days', $data) ? null : $display?->auto_wake_days))) {
                throw ValidationException::withMessages(['auto_wake_days' => 'Choose at least one day.']);
            }
        }
        // Same for Auto shutdown: the PC's helper is found by its MAC.
        if ($data['auto_shutdown'] ?? $display?->auto_shutdown ?? false) {
            if (! (array_key_exists('mac', $data) ? $data['mac'] : $display?->mac)) {
                throw ValidationException::withMessages(['mac' => 'Auto shutdown needs the MAC address of this PC.']);
            }
            if (! ($data['auto_shutdown_time'] ?? (array_key_exists('auto_shutdown_time', $data) ? null : $display?->auto_shutdown_time))) {
                throw ValidationException::withMessages(['auto_shutdown_time' => 'Enter a time like 18:00.']);
            }
            if (! ($data['auto_shutdown_days'] ?? (array_key_exists('auto_shutdown_days', $data) ? null : $display?->auto_shutdown_days))) {
                throw ValidationException::withMessages(['auto_shutdown_days' => 'Choose at least one day.']);
            }
        }
        // A new time or days is a new schedule: it may run again today.
        if ($display && ((isset($data['auto_wake_time']) && $data['auto_wake_time'] !== $display->auto_wake_time)
            || (isset($data['auto_wake_days']) && $data['auto_wake_days'] !== $display->auto_wake_days))) {
            $data['auto_woken_on'] = null;
        }
        $keys = $kind === 'kiosk' ? Display::KIOSK_CHECKLIST : Display::CHECKLIST;
        if (isset($data['checklist'])) {
            $data['checklist'] = array_intersect_key($data['checklist'], array_flip($keys)) + array_fill_keys($keys, false);
        }

        if ($kind === 'kiosk') {
            // TV-only settings don't apply to kiosks.
            unset($data['playlist_id'], $data['show_ads'], $data['ad_volume'], $data['ad_sound'], $data['voice_rate'], $data['repeat_announcement']);
            if (isset($data['kiosk_settings']) || $creating) {
                // Partial updates keep the other settings (same key order as the defaults).
                $current = $display?->kioskSettings() ?? Display::KIOSK_DEFAULTS;
                $data['kiosk_settings'] = array_merge($current, array_intersect_key($data['kiosk_settings'] ?? [], Display::KIOSK_DEFAULTS));
            }
            // A one-button kiosk issues for exactly one department.
            $settings = $data['kiosk_settings'] ?? $display?->kioskSettings() ?? Display::KIOSK_DEFAULTS;
            $offered = array_key_exists('departments', $data) ? $data['departments'] : $display?->departments;
            if ($settings['one_button'] && (! is_array($offered) || count($offered) !== 1)) {
                throw ValidationException::withMessages(['departments' => 'A one-button kiosk must offer exactly one department.']);
            }
        } else {
            unset($data['kiosk_settings']);
        }

        return $data;
    }

    /** Why a kiosk needs attention (beyond stale/failed): launcher, print. */
    private function kioskAttention(Display $d, string $status): array
    {
        $reasons = [];
        if (! $d->kioskSettings()['print']) {
            return $reasons;
        }
        if (in_array($status, ['online', 'stale'], true) && ! $d->chrome_flags) {
            $reasons[] = 'launcher';
        }
        $last = Ticket::query()->today()->where('kiosk_id', $d->id)->latest('issued_at')->first();
        if ($last && $last->issued_at->lt(now()->subSeconds(60))
            && (! $d->last_print_at || $d->last_print_at->lt($last->issued_at))) {
            $reasons[] = 'print';
        }

        return $reasons;
    }

    private function present(Display $d): array
    {
        $status = $this->monitor->sync($d);

        return [
            'id' => $d->id,
            'name' => $d->name,
            'location' => $d->location,
            'departments' => $d->departments,
            'playlist_id' => $d->playlist_id,
            'playlist_name' => $d->playlist?->name,
            'show_ads' => $d->show_ads,
            'ad_volume' => $d->ad_volume,
            'ad_sound' => $d->ad_sound,
            'voice_rate' => $d->voice_rate,
            'repeat_announcement' => $d->repeat_announcement,
            'hostname' => $d->hostname,
            'ip' => $d->ip,
            'mac' => $d->mac,
            'mesh_url' => $d->mesh_url,
            'auto_wake' => $d->auto_wake,
            'auto_wake_time' => $d->auto_wake_time,
            'auto_wake_days' => $d->auto_wake_days ?? [],
            'auto_woken_on' => $d->auto_woken_on?->toDateString(),
            'auto_shutdown' => $d->auto_shutdown,
            'auto_shutdown_time' => $d->auto_shutdown_time,
            'auto_shutdown_days' => $d->auto_shutdown_days ?? [],
            'auto_shut_down_at' => $d->auto_shut_down_at?->toIso8601String(),
            'power_helper_seen_at' => $d->power_helper_seen_at?->toIso8601String(),
            'power_helper_running' => $d->powerHelperRunning(),
            'checklist' => ($d->checklist ?? []) + array_fill_keys($d->checklistKeys(), false),
            'kind' => $d->kind,
            'kiosk_settings' => $d->isKiosk() ? $d->kioskSettings() : null,
            'last_print_at' => $d->last_print_at?->toIso8601String(),
            'tickets_today' => $d->isKiosk() ? Ticket::query()->today()->where('kiosk_id', $d->id)->count() : null,
            'attention' => $d->isKiosk() ? $this->kioskAttention($d, $status) : [],
            'status' => $status,
            'paired' => $d->token_hash !== null,
            'last_seen_at' => $d->last_seen_at?->toIso8601String(),
            'wake_sent_at' => $d->wake_sent_at?->toIso8601String(),
            'board_version' => $d->board_version,
            'voice_name' => $d->voice_name,
            'sound_started' => $d->sound_started,
            'chrome_flags' => $d->chrome_flags,
            'current_call' => $d->current_call,
            'uptime_sec' => $d->uptime_sec,
        ];
    }
}
