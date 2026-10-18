# Kiosk Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kiosk PCs auto-start the kiosk page and are paired, monitored, configured and remote-controlled from a new Admin → Kiosks page, like the TV displays.

**Architecture:** Kiosks are rows in the existing `displays` table with `kind = 'kiosk'`, so they reuse pairing, heartbeat, status, Wake-on-LAN, commands, Activity and MeshCentral links. Kiosk-only settings live in `displays.kiosk_settings` (JSON), and tickets remember the issuing kiosk (`tickets.kiosk_id`). The `/kiosk` page gains managed and pairing modes; plain `/kiosk` stays unchanged.

**Tech Stack:** Laravel 12 + Sanctum (PHP 8.4), MariaDB 10.11 (SQLite in-memory for tests), React 19 + Vite 8, Docker Compose in WSL, Windows batch launcher.

**Spec:** `docs/superpowers/specs/2026-09-30-kiosk-management-design.md`

**Not a git repo.** Wherever a task would commit, run the full test suite as a checkpoint instead. `git init` is tracked in `OPEN-ISSUES.md`.

## Global Constraints

- **Live database:** never run `migrate:fresh`, `db:seed` or `queue:demo`. Migrate only with `php artisan migrate --force`, after `bash tools/backup/backup.sh`.
- **Commands** (Git Bash): `MSYS_NO_PATHCONV=1 wsl.exe -d Ubuntu --cd /home/mmgsys/projects/mwc_queueing -- docker compose exec -T app php artisan …`
- **Tests:** `docker compose exec -T app php artisan test` (SQLite in-memory). **Frontend check:** `docker compose exec -T node npx vite build --outDir /tmp/qa-build --emptyOutDir`, then `rm -rf /tmp/qa-build`.
- **Existing TV displays must behave exactly as before:** `kind` defaults to `display`, and `GET /api/displays` without `?kind` returns only displays.
- **Plain `/kiosk`** (no token, no `?pair=1`) must behave exactly as today, including `?return=`, `?print=` and `?ahead=`.
- **Timing:** heartbeat every 5 s; stale after 30 s, offline after 120 s, wake window 90 s (unchanged `Display` constants).
- **Kiosk token:** stored in `localStorage` key `mmg-kiosk-token`, never `mmg-display-token`. Device calls (`/device/*`) never touch the admin session (`api.js` already skips them).
- **Kiosk settings defaults:** `{ print: true, return_sec: 15, show_ahead: true }`; `return_sec` must be 5–60.
- **Copy:**
  - *not offered:* "This kiosk doesn't offer that department."
  - *wrong kind:* "That code is for a TV display. Add it in Displays." / "That code is for a kiosk. Add it in Kiosks."
  - *attention, `launcher`:* "Not started by the launcher: printing will show a dialog."
  - *attention, `print`:* "Last ticket may not have printed."
- **Production mode:** `APP_DEBUG=false`. Error texts must be written for users; don't rely on debug output.

## Review Focus

1. **The kiosk's departments are changed in Admin while a patient is choosing.** The kiosk's department list is stale for up to 5 s, so the patient can pick a department the kiosk no longer offers. Expected: a clear 422 message; the kiosk shows it and the list refreshes. *Test: Task 3, `test_department_not_offered_is_refused_with_a_clear_message`.*
2. **A kiosk code is entered in Pair again on a TV display, or the reverse.** Expected: 422 with the wrong-kind message; the old token keeps working. *Test: Task 4, `test_pair_again_checks_the_kind`.*
3. **Heartbeat `printed_ticket_ids` with junk:** another kiosk's ticket, strings, more than 50 ids. Expected: foreign ids ignored, malformed input 422, heartbeat otherwise unaffected. *Test: Task 2, `test_print_reports_only_count_this_kiosks_tickets`.*
4. **The kiosk in use today (plain `/kiosk`, possibly with an admin logged in in the same browser).** Expected: ticket issued, `kiosk_id` null; a TV display's token sent by mistake is not treated as a kiosk. *Test: Task 3, `test_url_mode_and_foreign_tokens_still_issue_tickets`.*
5. **The kiosk is removed in Admin while a patient is on the ticket screen.** Expected: the ticket already issued stays on screen and prints; the pairing screen appears only after the ticket screen returns to the start. *Browser check: Task 6, Step 6.*

---

### Task 1: Data model: `kind`, kiosk settings, print time, ticket → kiosk

**Files:**
- Create: `backend/database/migrations/2026_10_01_000001_add_kiosks_to_displays.php`
- Modify: `backend/app/Models/Display.php`, `backend/app/Models/DisplayPairing.php`, `backend/app/Models/Ticket.php`
- Test: `backend/tests/Feature/KioskDeviceTest.php` (new)

**Interfaces:**
- Produces:
  - `Display::KIOSK_DEFAULTS` (array), `Display::KIOSK_CHECKLIST` (string[])
  - `Display::isKiosk(): bool`, `Display::checklistKeys(): array`, `Display::kioskSettings(): array`, `Display::offers(string $code): bool`
  - columns `displays.kind`, `displays.kiosk_settings`, `displays.last_print_at`, `display_pairings.kind`, `tickets.kiosk_id`
- Behaviour: `Display::status()` never returns `no-sound` for kiosks.

- [ ] **Step 1: Write the failing test**

```php
<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Display;
use App\Models\Ticket;
use App\Models\User;
use App\Services\TicketIssuer;
use App\Services\WakeOnLan;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class KioskDeviceTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
    }

    /** A paired kiosk created directly; returns [Display, plain token]. */
    private function kiosk(array $attrs = []): array
    {
        $token = Str::random(64);
        $kiosk = Display::create($attrs + [
            'kind' => 'kiosk', 'name' => 'Lobby Kiosk', 'departments' => 'ALL',
            'kiosk_settings' => Display::KIOSK_DEFAULTS, 'token_hash' => hash('sha256', $token),
            'checklist' => array_fill_keys(Display::KIOSK_CHECKLIST, false), 'last_state' => 'offline',
        ]);

        return [$kiosk, $token];
    }

    public function test_kiosks_have_defaults_and_no_sound_state(): void
    {
        [$kiosk] = $this->kiosk(['kiosk_settings' => ['return_sec' => 30, 'bogus' => 1]]);
        $kiosk->forceFill(['last_seen_at' => now(), 'sound_started' => false])->save();

        $this->assertSame('online', $kiosk->fresh()->status(), 'kiosks never report "no-sound"');
        $this->assertSame(['print' => true, 'return_sec' => 30, 'show_ahead' => true], $kiosk->kioskSettings());
        $this->assertContains('printer', $kiosk->checklistKeys());
        $this->assertTrue($kiosk->offers('OPD'));

        $tv = Display::create(['name' => 'TV', 'departments' => ['OPD'], 'last_seen_at' => now(), 'sound_started' => false]);
        $this->assertSame('display', $tv->fresh()->kind);
        $this->assertSame('no-sound', $tv->fresh()->status(), 'displays unchanged');
        $this->assertFalse($tv->offers('LAB'));
        $this->assertNotContains('printer', $tv->checklistKeys());
    }
}
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `… php artisan test --filter=KioskDeviceTest`
Expected: FAIL. `Display::KIOSK_DEFAULTS` is undefined, or the `kind` column is missing.

- [ ] **Step 3: Write the migration**

```php
<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Kiosks are displays with kind = 'kiosk' (Admin → Kiosks). Additive only. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('displays', function (Blueprint $table) {
            $table->enum('kind', ['display', 'kiosk'])->default('display')->after('id')->index();
            $table->json('kiosk_settings')->nullable()->after('repeat_announcement'); // {print, return_sec, show_ahead}
            $table->timestamp('last_print_at')->nullable()->after('last_seen_at');
        });

        Schema::table('display_pairings', function (Blueprint $table) {
            $table->enum('kind', ['display', 'kiosk'])->default('display')->after('code');
        });

        Schema::table('tickets', function (Blueprint $table) {
            $table->foreignId('kiosk_id')->nullable()->after('transferred_from_department_id')
                ->constrained('displays')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('tickets', function (Blueprint $table) {
            $table->dropConstrainedForeignId('kiosk_id');
        });
        Schema::table('display_pairings', function (Blueprint $table) {
            $table->dropColumn('kind');
        });
        Schema::table('displays', function (Blueprint $table) {
            $table->dropIndex(['kind']);
            $table->dropColumn(['kind', 'kiosk_settings', 'last_print_at']);
        });
    }
};
```

- [ ] **Step 4: Update the models**

`backend/app/Models/Display.php`: add below `public const CHECKLIST = …`:

```php
    /** Kiosks also track the ticket printer setup. */
    public const KIOSK_CHECKLIST = [...self::CHECKLIST, 'printer'];

    /** Kiosk settings when none are saved (also fills missing keys). */
    public const KIOSK_DEFAULTS = ['print' => true, 'return_sec' => 15, 'show_ahead' => true];

    protected $attributes = ['kind' => 'display'];
```

Add `'kind', 'kiosk_settings', 'last_print_at',` to `$fillable`, and to `casts()`:

```php
            'kiosk_settings' => 'array',
            'last_print_at' => 'datetime',
```

In `status()`, replace the last line `return $this->sound_started ? 'online' : 'no-sound';` with:

```php
        // Kiosks don't speak, so "sound off" doesn't apply to them.
        return $this->isKiosk() || $this->sound_started ? 'online' : 'no-sound';
```

Add the methods (before `log()`):

```php
    public function isKiosk(): bool
    {
        return $this->kind === 'kiosk';
    }

    public function checklistKeys(): array
    {
        return $this->isKiosk() ? self::KIOSK_CHECKLIST : self::CHECKLIST;
    }

    /** Saved kiosk settings, unknown keys dropped, missing ones defaulted. */
    public function kioskSettings(): array
    {
        return array_intersect_key($this->kiosk_settings ?? [], self::KIOSK_DEFAULTS) + self::KIOSK_DEFAULTS;
    }

    /** Whether this board/kiosk covers a department code ("ALL" covers every one). */
    public function offers(string $code): bool
    {
        return $this->departments === 'ALL' || in_array($code, (array) $this->departments, true);
    }
```

`backend/app/Models/DisplayPairing.php`: add `'kind'` to `$fillable`.
`backend/app/Models/Ticket.php`: add `'kiosk_id',` to `$fillable`.

- [ ] **Step 5: Run the tests**

Run: `… php artisan test --filter=KioskDeviceTest`, then the full suite `… php artisan test`
Expected: PASS, with all existing tests still passing (60 + 1).

---

### Task 2: Device endpoints know about kiosks

**Files:**
- Modify: `backend/app/Http/Controllers/DisplayDeviceController.php`
- Test: `backend/tests/Feature/KioskDeviceTest.php`

**Interfaces:**
- Consumes: Task 1 (`isKiosk()`, `kioskSettings()`, `display_pairings.kind`, `tickets.kiosk_id`).
- Produces:
  - `POST /api/device/pair` accepts `kind` (`display` default | `kiosk`).
  - `POST /api/device/heartbeat` from a kiosk:
    - `sound_started` is optional;
    - accepts `printed_ticket_ids: int[] (max 50)`;
    - returns `settings: { departments, print, return_sec, show_ahead }` and `display: { id, name, ip, kind }`.

- [ ] **Step 1: Write the failing tests** (add to `KioskDeviceTest`)

```php
    private function beat(string $token, array $data = []): \Illuminate\Testing\TestResponse
    {
        return $this->withHeader('X-Display-Token', $token)->postJson('/api/device/heartbeat', $data);
    }

    public function test_kiosk_pairing_and_heartbeat_settings(): void
    {
        $req = $this->postJson('/api/device/pair', ['kind' => 'kiosk', 'hostname' => 'KIOSK-1'])->assertCreated();
        $this->assertSame('kiosk', \App\Models\DisplayPairing::where('code', $req['code'])->value('kind'));
        $this->postJson('/api/device/pair', ['kind' => 'toaster'])->assertStatus(422);

        [$kiosk, $token] = $this->kiosk(['departments' => ['OPD', 'LAB'], 'kiosk_settings' => ['print' => false, 'return_sec' => 20]]);
        $this->beat($token, ['chrome_flags' => true])->assertOk()   // no sound_started needed
            ->assertJsonPath('display.kind', 'kiosk')
            ->assertJsonPath('settings', ['departments' => ['OPD', 'LAB'], 'print' => false, 'return_sec' => 20, 'show_ahead' => true]);

        // TV displays still require sound_started.
        $tvToken = Str::random(64);
        Display::create(['name' => 'TV', 'departments' => ['OPD'], 'token_hash' => hash('sha256', $tvToken)]);
        $this->beat($tvToken, [])->assertStatus(422);
    }

    public function test_print_reports_only_count_this_kiosks_tickets(): void
    {
        [$kiosk, $token] = $this->kiosk();
        [$other] = $this->kiosk(['name' => 'Other']);
        $opd = Department::where('code', 'OPD')->first();
        $mine = app(TicketIssuer::class)->issue($opd, 'regular', null, $kiosk->id);
        $theirs = app(TicketIssuer::class)->issue($opd, 'regular', null, $other->id);

        $this->beat($token, ['printed_ticket_ids' => [$theirs->id]])->assertOk();
        $this->assertNull($kiosk->fresh()->last_print_at, "another kiosk's ticket is ignored");

        $this->beat($token, ['printed_ticket_ids' => ['abc']])->assertStatus(422);
        $this->beat($token, ['printed_ticket_ids' => range(1, 51)])->assertStatus(422);

        $this->beat($token, ['printed_ticket_ids' => [$mine->id]])->assertOk();
        $this->assertNotNull($kiosk->fresh()->last_print_at);
    }
```

(`TicketIssuer::issue(…, $kioskId)` comes from Task 3. Implement Task 3's issuer change first if you run this test on its own, or accept it failing with "too many arguments" until Task 3.)

- [ ] **Step 2: Run and confirm they fail**

Run: `… php artisan test --filter=KioskDeviceTest`
Expected: FAIL. `display_pairings.kind` stays `display`, or `sound_started` is required.

- [ ] **Step 3: Implement**

In `requestPairing()`, add to the validation array:

```php
            'kind' => ['nullable', Rule::in(['display', 'kiosk'])],
```

and to `DisplayPairing::create([...])`:

```php
            'kind' => $data['kind'] ?? 'display',
```

(add `use Illuminate\Validation\Rule;` and `use App\Models\Ticket;` at the top).

In `heartbeat()`, change the rules:

```php
            'sound_started' => [$display->isKiosk() ? 'sometimes' : 'required', 'boolean'],
            'printed_ticket_ids' => ['sometimes', 'array', 'max:50'],
            'printed_ticket_ids.*' => ['integer'],
```

Right after `unset($data['ip'], $data['mac']);` add:

```php
        // Kiosks report tickets that finished printing ("afterprint"); only their own count.
        $printed = $data['printed_ticket_ids'] ?? [];
        unset($data['printed_ticket_ids']);
        if ($display->isKiosk() && $printed
            && Ticket::query()->whereIn('id', $printed)->where('kiosk_id', $display->id)->exists()) {
            $display->last_print_at = now();
        }
```

Change the response's `'display' => [...]` to include `'kind' => $display->kind`.
At the top of `settings()`, add:

```php
        if ($display->isKiosk()) {
            return ['departments' => $display->departments] + $display->kioskSettings();
        }
```

- [ ] **Step 4: Run the tests** (after Task 3's `TicketIssuer` change, if you do them in order)

Run: `… php artisan test`
Expected: all PASS.

---

### Task 3: Tickets issued by a managed kiosk

**Files:**
- Modify: `backend/app/Services/TicketIssuer.php`, `backend/app/Http/Controllers/KioskController.php`
- Test: `backend/tests/Feature/KioskDeviceTest.php`

**Interfaces:**
- Consumes: Task 1 (`Display::offers()`, `tickets.kiosk_id`).
- Produces:
  - `TicketIssuer::issue(Department $department, string $patientType, ?CarbonInterface $at = null, ?int $kioskId = null): Ticket`
  - `POST /api/kiosk/tickets` with an optional `X-Display-Token`.

- [ ] **Step 1: Write the failing tests**

```php
    public function test_managed_kiosk_tickets_are_tagged(): void
    {
        [$kiosk, $token] = $this->kiosk(['departments' => ['OPD']]);
        $opd = Department::where('code', 'OPD')->first();

        $id = $this->withHeader('X-Display-Token', $token)
            ->postJson('/api/kiosk/tickets', ['department_id' => $opd->id, 'patient_type' => 'regular'])
            ->assertCreated()->json('id');
        $this->assertSame($kiosk->id, Ticket::find($id)->kiosk_id);
    }

    public function test_department_not_offered_is_refused_with_a_clear_message(): void
    {
        [, $token] = $this->kiosk(['departments' => ['OPD']]);
        $lab = Department::where('code', 'LAB')->first();

        $this->withHeader('X-Display-Token', $token)
            ->postJson('/api/kiosk/tickets', ['department_id' => $lab->id, 'patient_type' => 'regular'])
            ->assertStatus(422)->assertJsonPath('errors.department_id.0', "This kiosk doesn't offer that department.");
        $this->assertSame(0, Ticket::count());
    }

    public function test_url_mode_and_foreign_tokens_still_issue_tickets(): void
    {
        $opd = Department::where('code', 'OPD')->first();
        $tvToken = Str::random(64);
        Display::create(['name' => 'TV', 'departments' => ['LAB'], 'token_hash' => hash('sha256', $tvToken)]);

        foreach (['', 'not-a-real-token', $tvToken] as $token) {
            $req = $token === '' ? $this : $this->withHeader('X-Display-Token', $token);
            $id = $req->postJson('/api/kiosk/tickets', ['department_id' => $opd->id, 'patient_type' => 'regular'])
                ->assertCreated()->json('id');
            $this->assertNull(Ticket::find($id)->kiosk_id);
        }
    }
```

- [ ] **Step 2: Run and confirm they fail**

Run: `… php artisan test --filter=KioskDeviceTest`
Expected: FAIL. `kiosk_id` is null, and the LAB ticket is issued (201).

- [ ] **Step 3: Implement**

`TicketIssuer::issue()` gets a 4th parameter `?int $kioskId = null`. Add it to the closure's `use (…)` and to `Ticket::create([...])`:

```php
                'kiosk_id' => $kioskId,
```

`KioskController::issue()`: after `$department = …findOrFail(…)`:

```php
        // A paired kiosk (X-Display-Token) may only issue for the departments it offers.
        // No token, or one that isn't a kiosk's, is the plain URL kiosk: issue as before.
        $kiosk = $this->kiosk($request);
        if ($kiosk && ! $kiosk->offers($department->code)) {
            throw ValidationException::withMessages(['department_id' => "This kiosk doesn't offer that department."]);
        }
        $ticket = $issuer->issue($department, $data['patient_type'], null, $kiosk?->id);
```

(replacing the old `$ticket = $issuer->issue(...)` line), and add:

```php
    private function kiosk(Request $request): ?Display
    {
        $token = (string) $request->header('X-Display-Token');

        return $token === '' ? null : Display::query()
            ->where('kind', 'kiosk')->where('token_hash', hash('sha256', $token))->first();
    }
```

with `use App\Models\Display;` and `use Illuminate\Validation\ValidationException;`.

- [ ] **Step 4: Run the tests**

Run: `… php artisan test`
Expected: all PASS, including Task 2's.

---

### Task 4: Admin API for kiosks

**Files:**
- Modify: `backend/app/Http/Controllers/DisplayController.php`
- Test: `backend/tests/Feature/KioskDeviceTest.php`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces (all admin-only, existing routes):
  - `GET /api/displays?kind=kiosk`, `GET /api/displays/pairing/{code}?kind=kiosk`
  - `POST /api/displays` with `kind`, `kiosk_settings`
  - `PATCH /api/displays/{id}` with `kiosk_settings` (partial; merged)
  - `POST /api/displays/wake-offline?kind=kiosk`
  - Present adds: `kind`, `kiosk_settings` (null for displays), `last_print_at`, `tickets_today` (null for displays), `attention` (string[]: `launcher`, `print`)

- [ ] **Step 1: Write the failing tests**

```php
    private function admin(): void
    {
        Sanctum::actingAs(User::where('username', 'msantos')->first());
    }

    public function test_lists_are_separate_and_codes_match_their_kind(): void
    {
        $tvReq = $this->postJson('/api/device/pair', ['hostname' => 'TV-1'])->json();
        $kReq = $this->postJson('/api/device/pair', ['kind' => 'kiosk', 'hostname' => 'KIOSK-1'])->json();
        $this->admin();

        $this->getJson('/api/displays/pairing/'.$tvReq['code'].'?kind=kiosk')->assertStatus(422)
            ->assertJsonPath('errors.code.0', 'That code is for a TV display. Add it in Displays.');
        $this->getJson('/api/displays/pairing/'.$kReq['code'])->assertStatus(422)
            ->assertJsonPath('errors.code.0', 'That code is for a kiosk. Add it in Kiosks.');
        $this->getJson('/api/displays/pairing/'.$kReq['code'].'?kind=kiosk')->assertOk()->assertJsonPath('hostname', 'KIOSK-1');

        $id = $this->postJson('/api/displays', [
            'kind' => 'kiosk', 'code' => $kReq['code'], 'name' => 'Lobby Kiosk', 'departments' => ['OPD'],
            'kiosk_settings' => ['return_sec' => 20], 'voice_rate' => 1.2,   // TV-only field ignored for kiosks
        ])->assertCreated()->assertJsonPath('kind', 'kiosk')
            ->assertJsonPath('kiosk_settings', ['print' => true, 'return_sec' => 20, 'show_ahead' => true])
            ->assertJsonPath('checklist.printer', false)->json('id');
        $this->getJson('/api/device/pair/'.$kReq['poll_token'])->assertJsonPath('paired', true);

        $this->getJson('/api/displays')->assertJsonCount(0);
        $this->getJson('/api/displays?kind=kiosk')->assertJsonCount(1)->assertJsonPath('0.id', $id);
        $this->assertSame(0.9, Display::find($id)->voice_rate, 'voice_rate was not applied to the kiosk');

        // A fresh (unclaimed) kiosk code can't become a TV display.
        $this->app['auth']->forgetGuards();
        $k2 = $this->postJson('/api/device/pair', ['kind' => 'kiosk'])->json();
        $this->admin();
        $this->postJson('/api/displays', ['kind' => 'display', 'code' => $k2['code'], 'name' => 'x', 'departments' => ['OPD']])
            ->assertStatus(422)->assertJsonPath('errors.code.0', 'That code is for a kiosk. Add it in Kiosks.');
    }

    public function test_pair_again_checks_the_kind(): void
    {
        [$kiosk, $token] = $this->kiosk();
        $tvReq = $this->postJson('/api/device/pair')->json();
        $this->admin();

        $this->postJson("/api/displays/{$kiosk->id}/pair", ['code' => $tvReq['code']])->assertStatus(422)
            ->assertJsonPath('errors.code.0', 'That code is for a TV display. Add it in Displays.');
        $this->app['auth']->forgetGuards();
        $this->beat($token, [])->assertOk(); // old token still works
    }

    public function test_kiosk_settings_update_merges_and_bumps_the_version(): void
    {
        [$kiosk, $token] = $this->kiosk();
        $v1 = $this->beat($token)->json('settings_version');
        $this->admin();

        $this->patchJson("/api/displays/{$kiosk->id}", ['kiosk_settings' => ['return_sec' => 70]])->assertStatus(422);
        $this->patchJson("/api/displays/{$kiosk->id}", ['kiosk_settings' => ['print' => false]])->assertOk()
            ->assertJsonPath('kiosk_settings', ['print' => false, 'return_sec' => 15, 'show_ahead' => true]);

        $this->app['auth']->forgetGuards();
        $res = $this->beat($token);
        $this->assertSame($v1 + 1, $res->json('settings_version'));
        $res->assertJsonPath('settings.print', false);
    }

    public function test_attention_and_tickets_today(): void
    {
        [$kiosk, $token] = $this->kiosk();
        $this->beat($token, ['chrome_flags' => false]);
        $this->admin();
        $this->getJson('/api/displays?kind=kiosk')->assertJsonPath('0.attention', ['launcher']);

        $this->app['auth']->forgetGuards();
        $this->beat($token, ['chrome_flags' => true]);
        app(TicketIssuer::class)->issue(Department::where('code', 'OPD')->first(), 'regular', null, $kiosk->id);
        $this->travel(61)->seconds();
        $this->beat($token, ['chrome_flags' => true]);
        $this->admin();
        $this->getJson('/api/displays?kind=kiosk')->assertJsonPath('0.attention', ['print'])->assertJsonPath('0.tickets_today', 1);

        $this->app['auth']->forgetGuards();
        $this->beat($token, ['chrome_flags' => true, 'printed_ticket_ids' => [Ticket::first()->id]]);
        $this->admin();
        $this->getJson('/api/displays?kind=kiosk')->assertJsonPath('0.attention', []);
    }

    public function test_wake_offline_only_wakes_its_kind(): void
    {
        $this->kiosk(['mac' => '02:00:00:00:00:0A']);
        Display::create(['name' => 'TV', 'departments' => ['OPD'], 'mac' => '02:00:00:00:00:0B']);
        $sent = [];
        $this->app->instance(WakeOnLan::class, new class($sent) extends WakeOnLan
        {
            public function __construct(public array &$sent) {}

            public function send(string $mac, ?string $ip = null): array
            {
                $this->sent[] = $mac;

                return ['x'];
            }
        });
        $this->admin();

        $this->postJson('/api/displays/wake-offline?kind=kiosk')->assertOk()->assertJsonPath('woken', ['Lobby Kiosk']);
        $this->assertSame(['02:00:00:00:00:0A'], $sent);
    }
```

- [ ] **Step 2: Run and confirm they fail**

Run: `… php artisan test --filter=KioskDeviceTest`
Expected: FAIL. The lists aren't separated and codes aren't checked by kind.

- [ ] **Step 3: Implement** in `DisplayController`

Add the helper:

```php
    /** ?kind= / "kind" field: 'kiosk' or 'display' (default, so the Displays page is unchanged). */
    private function kind(Request $request): string
    {
        return $request->input('kind', $request->query('kind')) === 'kiosk' ? 'kiosk' : 'display';
    }
```

`index(Request $request)`: add `->where('kind', $this->kind($request))`.

`lookupPairing(Request $request, string $code)`: `$pairing = $this->pendingPairing($code, $this->kind($request));`

`pendingPairing(string $code, string $kind)`: keep the query, change the not-found message, and add the kind check:

```php
        if (! $pairing) {
            throw ValidationException::withMessages(['code' => 'That code isn\'t valid or has expired. Check the code on the '.($kind === 'kiosk' ? 'kiosk' : 'TV').' screen.']);
        }
        if (($pairing->kind ?? 'display') !== $kind) {
            throw ValidationException::withMessages(['code' => $pairing->kind === 'kiosk'
                ? 'That code is for a kiosk. Add it in Kiosks.'
                : 'That code is for a TV display. Add it in Displays.']);
        }
```

`store()`:

```php
        $kind = $this->kind($request);
        $data = $this->validated($request, creating: true, kind: $kind);
        $pairing = ! empty($data['code']) ? $this->pendingPairing($data['code'], $kind) : null;
        unset($data['code']);

        $display = Display::create($data + [
            'kind' => $kind,
            'checklist' => array_fill_keys($kind === 'kiosk' ? Display::KIOSK_CHECKLIST : Display::CHECKLIST, false),
            'last_state' => 'offline',
        ]);
```

(the rest of `store()` is unchanged).

`update()`:

```php
        $data = $this->validated($request, creating: false, kind: $display->kind, display: $display);
        $boardKeys = $display->isKiosk()
            ? ['departments', 'kiosk_settings']
            : ['departments', 'playlist_id', 'show_ads', 'ad_volume', 'ad_sound', 'voice_rate', 'repeat_announcement'];
```

`repair()`: the "required" message becomes `'Enter the code shown on the '.($display->isKiosk() ? 'kiosk.' : 'TV.')`, and the pairing call becomes `$this->pendingPairing($request->input('code'), $display->kind)`.

`wakeOffline()`: `Display::query()->where('kind', $this->kind($request))->whereNotNull('mac')->get()`.

`validated(Request $request, bool $creating, string $kind = 'display', ?Display $display = null)`: add these rules to the array:

```php
            'kiosk_settings' => ['sometimes', 'array'],
            'kiosk_settings.print' => ['sometimes', 'boolean'],
            'kiosk_settings.return_sec' => ['sometimes', 'integer', 'between:5,60'],
            'kiosk_settings.show_ahead' => ['sometimes', 'boolean'],
```

and add this message:

```php
            'kiosk_settings.return_sec.between' => 'Return to start must be between 5 and 60 seconds.',
```

Replace the checklist block with a kind-aware one, followed by the kiosk/display split:

```php
        $keys = $kind === 'kiosk' ? Display::KIOSK_CHECKLIST : Display::CHECKLIST;
        if (isset($data['checklist'])) {
            $data['checklist'] = array_intersect_key($data['checklist'], array_flip($keys)) + array_fill_keys($keys, false);
        }

        if ($kind === 'kiosk') {
            // TV-only settings don't apply to kiosks.
            unset($data['playlist_id'], $data['show_ads'], $data['ad_volume'], $data['ad_sound'], $data['voice_rate'], $data['repeat_announcement']);
            if (isset($data['kiosk_settings']) || $creating) {
                $current = $display?->kioskSettings() ?? Display::KIOSK_DEFAULTS;
                $data['kiosk_settings'] = array_intersect_key($data['kiosk_settings'] ?? [], Display::KIOSK_DEFAULTS) + $current;
            }
        } else {
            unset($data['kiosk_settings']);
        }
```

`present()`: the checklist line becomes

```php
            'checklist' => ($d->checklist ?? []) + array_fill_keys($d->checklistKeys(), false),
```

and add:

```php
            'kind' => $d->kind,
            'kiosk_settings' => $d->isKiosk() ? $d->kioskSettings() : null,
            'last_print_at' => $d->last_print_at?->toIso8601String(),
            'tickets_today' => $d->isKiosk() ? Ticket::query()->today()->where('kiosk_id', $d->id)->count() : null,
            'attention' => $d->isKiosk() ? $this->kioskAttention($d, $status) : [],
```

with the helper (and `use App\Models\Ticket;`):

```php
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
```

- [ ] **Step 4: Run the tests**

Run: `… php artisan test`
Expected: all PASS. Every existing `DisplayApiTest` test must still pass unchanged.

---

### Task 5: Share the drawer's PC & remote and Activity parts

Behaviour-neutral refactor, so the Kiosks drawer (Task 7) can reuse these parts.

**Files:**
- Create: `frontend/src/components/displays/DeviceParts.jsx`
- Modify: `frontend/src/components/displays/DisplayDrawer.jsx`, `frontend/src/components/displays/util.js`

**Interfaces:**
- Produces:
  - `Toggle({ on, title, sub, onClick })`
  - `PairAgain({ device, noun, onPaired })`
  - `PcTab({ draft, set, device, noun, versionLabel, flagsMissing, checklist, ckOpen, setCkOpen, onPaired })`
  - `ActivityList({ deviceId })`
  - in `util.js`: `KIOSK_CHECKLIST`

- [ ] **Step 1:** Create `DeviceParts.jsx`. Move `Toggle`, `PairAgain` and the Activity timeline (with its `TONES` and `EVENT_ICONS`) out of `DisplayDrawer.jsx`, **word for word**, with these parameter changes:
  - `PairAgain` takes `device` (was `display`) and a `noun`, used in "Enter the 6-character code shown on the {noun}." and "If this {noun} shows a pairing code…".
  - `ActivityList({ deviceId })` does its own fetch:

```jsx
export function ActivityList({ deviceId }) {
  const [events, setEvents] = useState(null)
  useEffect(() => {
    api.get(`/displays/${deviceId}/events`).then(({ data }) => setEvents(data)).catch(() => setEvents([]))
  }, [deviceId])
  return (
    <div className="tl">
      {events === null && <div className="loading">Loading activity…</div>}
      {events?.length === 0 && <div className="empty-row" style={{ borderTop: 0 }}>No activity yet.</div>}
      {events?.map((e, i) => {
        const [bg, fg] = TONES[e.tone] || TONES.info
        return (
          <div className="tl-row" key={e.id}>
            <div className="tl-rail"><div className="tl-dot" style={{ background: bg, color: fg }}><Icon name={EVENT_ICONS[e.type] || 'history'} /></div>{i < events.length - 1 && <div className="tl-line" />}</div>
            <div className="tl-text"><b>{e.text}</b><span>{relTime(e.at)}</span></div>
          </div>
        )
      })}
    </div>
  )
}
```

  - `PcTab` holds the whole `{tab === 'pc' && (...)}` block of `DisplayDrawer`, unchanged except:
    - "Board version" → `{versionLabel}`;
    - "Missing autoplay flag" → `{flagsMissing}`;
    - `CHECKLIST` → the `checklist` prop;
    - the hostname placeholder is "e.g. MMG-TV-OPD" for noun `TV` and "e.g. MMG-KIOSK-1" otherwise;
    - `ipBad` / `macBad` / `meshBad` / `ckDone` / `live` are computed inside `PcTab` from its props.

- [ ] **Step 2:** In `util.js`, add after `CHECKLIST`:

```js
export const KIOSK_CHECKLIST = [...CHECKLIST, ['printer', 'Ticket printer is the Windows default printer; test print done']]
```

- [ ] **Step 3:** In `DisplayDrawer.jsx`:
  - import `{ Toggle, PairAgain, PcTab, ActivityList }` from `./DeviceParts`;
  - delete the moved code, the `events` state and its effect;
  - render `{tab === 'pc' && <PcTab draft={draft} set={set} device={display} noun="TV" versionLabel="Board version" flagsMissing="Missing autoplay flag" checklist={CHECKLIST} ckOpen={ckOpen} setCkOpen={setCkOpen} onPaired={onPaired} />}` and `{tab === 'activity' && <ActivityList deviceId={display.id} />}`;
  - keep `export { DeptChips }` where it is (AddDisplayModal imports it).

- [ ] **Step 4: Verify there's no behaviour change**
  - Frontend build check (Global Constraints) passes.
  - In the browser (Admin → Displays → open the real "Information-TV" drawer, **read-only**: don't save): the PC & remote tab shows the same fields, the flags row and the checklist count; the Activity tab lists events; Pair again shows "Enter the 6-character code shown on the TV." for an empty code. Close with Cancel.

---

### Task 6: `/kiosk`: managed and pairing modes

**Files:**
- Modify: `frontend/src/pages/KioskPage.jsx`, `frontend/src/kiosk.css`

**Interfaces:**
- Consumes: `POST /api/device/pair` (`kind: 'kiosk'`), `GET /api/device/pair/{poll}`, `POST /api/device/heartbeat` (Task 2), `POST /api/kiosk/tickets` with `X-Display-Token` (Task 3).
- Produces: a managed kiosk that honours `settings.{departments, print, return_sec, show_ahead}`, runs `reload` and `identify`, and reports `printed_ticket_ids` and `chrome_flags` (= `?launcher=1`).

- [ ] **Step 1: Replace the module constants** (lines 8–18) with:

```jsx
/*
 * Patient self-service kiosk. Public — no login. Three modes:
 *  - Managed: paired in Admin → Kiosks (token in localStorage). Settings come from the
 *    heartbeat every 5 s; commands: reload, identify. Tickets are tagged with the kiosk.
 *  - Pairing: ?pair=1 (the launcher's first run), or the kiosk was removed in Admin.
 *  - URL (no token): as before — ?return=15 (5–60 s) · ?print=1 · ?ahead=0.
 * Always: ?host=&ip=&mac=&launcher=1 from start-kiosk.bat.
 */
const params = new URLSearchParams(window.location.search)
const HOST = params.get('host') || ''
const PC_IP = params.get('ip') || null
const PC_MAC = params.get('mac') || null
const LAUNCHER = params.get('launcher') === '1' // started by start-kiosk.bat (silent printing)
const TOKEN_KEY = 'mmg-kiosk-token'
const KIOSK_VERSION = '1.0.0'
const HEARTBEAT_MS = 5000
const PAIR_REQUESTED = params.has('pair')
if (PAIR_REQUESTED) {
  try { localStorage.removeItem(TOKEN_KEY) } catch { /* ignore */ }
  params.delete('pair') // so Admin → Reload keeps the pairing
  const qs = params.toString()
  window.history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''))
}
const storedToken = () => { try { return localStorage.getItem(TOKEN_KEY) } catch { return null } }

/** URL-mode settings (and a managed kiosk's defaults before its first heartbeat). */
const URL_CONFIG = {
  departments: 'ALL',
  print: params.get('print') === '1',
  return_sec: Math.min(60, Math.max(5, Number(params.get('return')) || 15)),
  show_ahead: params.get('ahead') !== '0',
}
const PRINT_MS = 2200
const REFRESH_MS = 30000
```

- [ ] **Step 2: State and effects.** Inside `KioskPage`, after the existing state:

```jsx
  const [mode, setMode] = useState(() => (storedToken() ? 'managed' : PAIR_REQUESTED ? 'pairing' : 'url'))
  const [cfg, setCfg] = useState(URL_CONFIG)
  const cfgRef = useRef(cfg)
  cfgRef.current = cfg
  const [identify, setIdentify] = useState(null) // { name, ip, until }
  const [pairing, setPairing] = useState(null)
  const printedIds = useRef([]) // tickets that finished printing, sent with the next heartbeat
  const bootedAt = useRef(Date.now())

  // Managed: heartbeat → settings + commands. A 401 means it was removed in Admin.
  useEffect(() => {
    if (mode !== 'managed') return undefined
    let stop = false
    let version = null
    const beat = async () => {
      const token = storedToken()
      if (!token) return setMode('pairing')
      const sending = printedIds.current.slice(0, 50)
      try {
        const { data: res } = await api.post('/device/heartbeat', {
          chrome_flags: LAUNCHER,
          uptime_sec: Math.round((Date.now() - bootedAt.current) / 1000),
          board_version: KIOSK_VERSION,
          ip: PC_IP,
          mac: PC_MAC,
          ...(sending.length ? { printed_ticket_ids: sending } : {}),
        }, { headers: { 'X-Display-Token': token }, timeout: 8000 })
        if (stop) return
        printedIds.current = printedIds.current.filter((id) => !sending.includes(id))
        if (res.settings_version !== version) {
          version = res.settings_version
          setCfg({ departments: res.settings.departments, print: res.settings.print, return_sec: res.settings.return_sec, show_ahead: res.settings.show_ahead })
        }
        for (const cmd of res.commands) {
          if (cmd === 'reload') { window.location.reload(); return }
          if (cmd === 'identify') setIdentify({ name: res.display.name, ip: res.display.ip || '', until: Date.now() + 10000 })
        }
      } catch (err) {
        if (err.response?.status === 401) {
          try { localStorage.removeItem(TOKEN_KEY) } catch { /* ignore */ }
          if (!stop) setMode('pairing')
        }
      }
    }
    beat()
    const id = setInterval(beat, HEARTBEAT_MS)
    return () => { stop = true; clearInterval(id) }
  }, [mode])

  // Pairing: show a code until an admin adds this kiosk.
  useEffect(() => {
    if (mode !== 'pairing') return undefined
    let stop = false
    let current = null
    const request = async () => {
      try {
        const { data: res } = await api.post('/device/pair', { kind: 'kiosk', hostname: HOST || null, ip: PC_IP, mac: PC_MAC }, { timeout: 8000 })
        current = res
        if (!stop) setPairing(res)
      } catch { /* retry on the next tick */ }
    }
    const poll = async () => {
      if (!current) return request()
      try {
        const { data: res } = await api.get(`/device/pair/${current.poll_token}`, { timeout: 8000 })
        if (res.paired && !stop) {
          try { localStorage.setItem(TOKEN_KEY, res.token) } catch { /* ignore */ }
          setPairing(null)
          setMode('managed')
        }
      } catch (err) {
        if (err.response?.status === 410) { current = null; request() }
      }
    }
    request()
    const id = setInterval(poll, 3000)
    return () => { stop = true; clearInterval(id) }
  }, [mode])

  // Identify overlay countdown
  const [, forceTick] = useState(0)
  useEffect(() => {
    if (!identify) return undefined
    const id = setInterval(() => (Date.now() >= identify.until ? setIdentify(null) : forceTick((n) => n + 1)), 250)
    return () => clearInterval(id)
  }, [identify])

  // Report prints: "afterprint" fires once the (silent) print job is handed to the printer.
  const printingId = useRef(null)
  useEffect(() => {
    const done = () => {
      if (printingId.current) printedIds.current.push(printingId.current)
      printingId.current = null
    }
    window.addEventListener('afterprint', done)
    return () => window.removeEventListener('afterprint', done)
  }, [])
```

- [ ] **Step 3: Use `cfg` instead of the old constants.** Change `print` to take the ticket id and read `cfgRef`:

```jsx
  const print = useCallback((ticketId) => {
    clearTimers()
    setPrinted(false)
    timers.current.print = setTimeout(() => {
      setPrinted(true)
      setCountdown(cfgRef.current.return_sec)
      if (cfgRef.current.print) {
        printingId.current = ticketId
        setTimeout(() => window.print(), 50)
      }
      timers.current.countdown = setInterval(() => setCountdown((c) => c - 1), 1000)
    }, PRINT_MS)
  }, [])
```

In `issue()`, send the token when managed and pass the id to `print`. Also refresh the department list when the server refuses one (Review Focus #1):

```jsx
      const token = mode === 'managed' ? storedToken() : null
      const { data } = await api.post('/kiosk/tickets', { department_id: dept.id, patient_type: type },
        token ? { headers: { 'X-Display-Token': token } } : undefined)
      setTicket(data)
      setStep('ticket')
      requestAnimationFrame(() => print(data.id))
      loadDepts()
    } catch (err) {
      setError(errorMessage(err, 'We could not print your ticket. Please try again or ask at the Information Desk.'))
      loadDepts()
```

Replace `{SHOW_AHEAD && …}` with `{cfg.show_ahead && …}`. Where the department cards map over `depts`, map over `offered` instead, defined next to `selType`:

```jsx
  const offered = cfg.departments === 'ALL' ? depts : depts.filter((d) => cfg.departments.includes(d.code))
```

- [ ] **Step 4: Overlays.** Before the closing `</div>` of `.kiosk`, add these. The pairing screen waits while a patient is on the ticket screen (Review Focus #5):

```jsx
      {mode === 'pairing' && step !== 'ticket' && (
        <div className="k-pair-scrim">
          <div className="k-pair">
            <div className="k-pair-icon"><Icon name="point_of_sale" /></div>
            <b>Pair this kiosk</b>
            <span className="k-pair-code">{pairing ? `${pairing.code.slice(0, 3)}-${pairing.code.slice(3)}` : '···-···'}</span>
            <span className="k-pair-sub">Enter this code in <strong>Admin → Kiosks → Add kiosk</strong></span>
            {HOST && <span className="k-pair-host"><Icon name="computer" />{HOST}</span>}
          </div>
        </div>
      )}
      {identify && (
        <div className="k-identify">
          <span className="k-id-label"><Icon name="center_focus_strong" />IDENTIFY</span>
          <span className="k-id-name">{identify.name}</span>
          {identify.ip && <span className="k-id-ip">{identify.ip}</span>}
          <span className="k-id-count">Back to the kiosk in {Math.max(1, Math.ceil((identify.until - Date.now()) / 1000))} s</span>
        </div>
      )}
```

Append to `kiosk.css` (with `data-noprint` so overlays never print):

```css
/* Pairing + Identify (managed kiosks) */
.k-pair-scrim, .k-identify { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; }
.k-pair-scrim { background: rgba(11,27,51,.82); }
.k-pair { background: #fff; border-radius: 32px; padding: 48px 64px; display: flex; flex-direction: column; align-items: center; gap: 20px; text-align: center; box-shadow: 0 30px 80px rgba(0,0,0,.3); }
.k-pair-icon { width: 76px; height: 76px; border-radius: 50%; background: #EAF1FC; color: #1E63D6; display: flex; align-items: center; justify-content: center; }
.k-pair-icon .ms { font-size: 40px; }
.k-pair > b { font-size: 34px; font-weight: 800; color: #0B1B33; }
.k-pair-code { padding: 20px 40px; border-radius: 24px; background: #EAF1FC; color: #0B1B33; font-size: 96px; font-weight: 800; letter-spacing: 10px; line-height: 1; white-space: nowrap; }
.k-pair-sub { font-size: 22px; color: #4A5A72; }
.k-pair-sub strong { color: #0B1B33; }
.k-pair-host { display: flex; align-items: center; gap: 8px; padding: 8px 18px; border-radius: 999px; background: #F2F5F9; color: #4A5A72; font-size: 18px; font-weight: 600; }
.k-identify { flex-direction: column; gap: 26px; background: rgba(11,27,51,.95); color: #fff; text-align: center; padding: 48px; }
.k-id-label { display: flex; align-items: center; gap: 12px; font-size: 24px; font-weight: 700; letter-spacing: 5px; color: #9EC0F5; }
.k-id-name { font-size: 110px; font-weight: 800; letter-spacing: -3px; line-height: 1.05; }
.k-id-ip { font-size: 40px; font-weight: 600; color: #C9D8EE; }
.k-id-count { margin-top: 16px; padding: 12px 28px; border-radius: 999px; background: rgba(255,255,255,.1); font-size: 22px; font-weight: 600; }
@media print { .k-pair-scrim, .k-identify { display: none !important; } }
```

- [ ] **Step 5:** Frontend build check passes.

- [ ] **Step 6: Browser check** (the backend from Tasks 1–4 must be migrated; Task 9 does that on live, so for this check use the QA fixture from Task 9, Step 3):
  - `/kiosk` with no params works as before: tickets issue, and `ahead`/`return` behave per the URL.
  - `/kiosk?pair=1&launcher=1&host=QA-KIOSK` shows the pairing code. After adding it through the API (Task 4), the kiosk switches to managed within about 3 s.
  - Changing departments in Admin (API) is reflected within about 5 s.
  - **Review Focus #5:** go to the ticket screen, delete the kiosk through the API, and confirm the ticket stays on screen and the pairing screen appears only after it returns to the start.

---

### Task 7: Admin → Kiosks page

**Files:**
- Create: `frontend/src/pages/KiosksPage.jsx`, `frontend/src/components/displays/KioskDrawer.jsx`, `frontend/src/components/displays/KioskPreview.jsx`
- Modify: `frontend/src/components/displays/AddDisplayModal.jsx`, `frontend/src/components/AdminLayout.jsx`, `frontend/src/App.jsx`, `frontend/src/displays.css`

**Interfaces:**
- Consumes: Task 4 API; Task 5 `DeviceParts` and `KIOSK_CHECKLIST`; `DeptChips`, `ConfirmModal` and the `util.js` helpers (`LIVE`, `GROUPS`, `statusInfo`, `deptNames`, `relTime`, `uptime`).
- Produces: route `/kiosks`, sidebar item "Kiosks" (icon `point_of_sale`), and `AddDisplayModal` with a `kind` prop (default `'display'`).

- [ ] **Step 1: Navigation.** In `AdminLayout.jsx`, add `['/kiosks', 'Kiosks', 'point_of_sale'],` after the Displays item in `NAV`, and `'/kiosks': ['Kiosks', 'Self-service kiosks, printing and remote control'],` to `TITLES`. In `App.jsx`, `import KiosksPage from './pages/KiosksPage'` and add `<Route path="/kiosks" element={<KiosksPage />} />` after `/displays`.

- [ ] **Step 2: `AddDisplayModal` gets a `kind` prop.** Signature `AddDisplayModal({ depts, onClose, onAdded, kind = 'display' })`, with:

```jsx
  const kiosk = kind === 'kiosk'
  const noun = kiosk ? 'kiosk' : 'TV'
  const STEPS = ['Pair', kiosk ? 'Kiosk' : 'Board', 'PC details']
```

(move `STEPS` inside the component; delete the module-level one) and `f` initial state adds `print: true`. Changes:
- The lookup call becomes `api.get(`/displays/pairing/${raw}`, { params: { kind } })`.
- Step 1 text: `kiosk ? 'Run start-kiosk.bat pair on the kiosk PC (or open /kiosk?pair=1). Enter the 6-character code it shows.' : "Open the Display Board on the TV's PC. Enter the 6-character code it shows."`, and the error `Enter the 6-character code shown on the ${noun}.`.
- Step 2 labels: "Kiosk name" / "Departments offered" when `kiosk`. When `kiosk`, also show the print toggle, using the same markup as `Toggle` from `DeviceParts` (import it):
  `<Toggle on={f.print} title="Print tickets" sub="Silent printing needs the kiosk launcher" onClick={() => set({ print: !f.print })} />`
- The title is `Add {kiosk ? 'kiosk' : 'display'}`, and so is the final button.
- The POST body adds `kind` and, when `kiosk`, `kiosk_settings: { print: f.print }`.
- The `add-ok` text becomes `Paired with ${f.hostname || `the ${noun}`}. ${kiosk ? 'The kiosk' : 'The TV'} will …`: "show the board" for TVs, "switch to managed mode" for kiosks.

- [ ] **Step 3: `KioskPreview.jsx`** (a mini kiosk welcome screen for cards and the drawer):

```jsx
import { Icon } from '../ui'

/** Tiny picture of the kiosk's welcome screen (department count, printing on/off). */
export default function KioskPreview({ k, depts }) {
  const n = k.departments === 'ALL' ? depts.length : k.departments.length
  const off = !['online', 'stale'].includes(k.status)
  return (
    <div className={`kpv${off ? ' off' : ''}`}>
      <div className="kpv-top"><span /><Icon name="point_of_sale" /></div>
      <b>Welcome!</b>
      <div className="kpv-rows">{Array.from({ length: Math.min(n, 4) }, (_, i) => <i key={i} />)}</div>
      <span className="kpv-print"><Icon name={k.kiosk_settings?.print ? 'print' : 'print_disabled'} />{k.kiosk_settings?.print ? 'Printing on' : 'Printing off'}</span>
      {off && <div className="kpv-off"><Icon name="desktop_access_disabled" />Offline</div>}
    </div>
  )
}
```

Append to `displays.css`:

```css
/* Kiosk mini preview */
.kpv { position: relative; aspect-ratio: 16 / 10; border-radius: 16px; background: linear-gradient(160deg,#1E63D6,#0B1B33); color: #fff; padding: 12px 14px; display: flex; flex-direction: column; gap: 6px; overflow: hidden; text-align: left; }
.kpv-top { display: flex; justify-content: space-between; align-items: center; }
.kpv-top span { width: 40%; height: 6px; border-radius: 3px; background: rgba(255,255,255,.5); }
.kpv > b { font-size: 16px; font-weight: 800; }
.kpv-rows { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; }
.kpv-rows i { height: 14px; border-radius: 4px; background: rgba(255,255,255,.22); }
.kpv-print { margin-top: auto; display: flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 700; opacity: .85; }
.kpv-print .ms { font-size: 14px; }
.kpv-off { position: absolute; inset: 0; background: rgba(11,27,51,.85); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; font-size: 13px; font-weight: 700; }
```

- [ ] **Step 4: `KioskDrawer.jsx`.** Same shell as `DisplayDrawer`: `dr-scrim`, `drawer`, `dr-head` (icon `point_of_sale`), `dr-tabs`, `dr-body`, `dr-foot`, the discard confirm, and Save → `PATCH /displays/{id}`. It uses:

```jsx
const TABS = [{ value: 'kiosk', label: 'Kiosk' }, { value: 'pc', label: 'PC & remote' }, { value: 'activity', label: 'Activity' }]
const EDITABLE = ['name', 'location', 'departments', 'kiosk_settings', 'hostname', 'ip', 'mac', 'mesh_url', 'checklist']
const pick = (k) => Object.fromEntries(EDITABLE.map((x) => [x, x === 'checklist' || x === 'kiosk_settings' ? { ...k[x] } : k[x]]))
const norm = (x) => JSON.stringify(EDITABLE.map((k) => (x[k] === '' ? null : x[k])))
```

**Kiosk tab**, below a `<KioskPreview k={{ ...kiosk, ...draft, status: 'online' }} depts={depts} />`:
- "Kiosk name" and "Location" inputs (same markup as DisplayDrawer).
- "Departments offered" `<DeptChips …>`.
- `<Toggle on={ks.print} title="Print tickets" sub="Prints each ticket on the kiosk's default printer" onClick={() => setKs({ print: !ks.print })} />`
- A "Return to start" range 5–60, step 5, showing `{ks.return_sec} s`.
- `<Toggle on={ks.show_ahead} title='Show "Ahead of you"' sub="How many patients are before this ticket" onClick={() => setKs({ show_ahead: !ks.show_ahead })} />`

where `const ks = draft.kiosk_settings` and `const setKs = (p) => set({ kiosk_settings: { ...draft.kiosk_settings, ...p } })`.

**PC tab:** `<PcTab draft={draft} set={set} device={kiosk} noun="kiosk" versionLabel="Kiosk version" flagsMissing="Not started by the launcher" checklist={KIOSK_CHECKLIST} ckOpen={ckOpen} setCkOpen={setCkOpen} onPaired={onPaired} />`

**Activity tab:** `<ActivityList deviceId={kiosk.id} />`

**Save** validation: the name is required, and at least one department (same messages as DisplayDrawer, with "kiosk"). Flash on save: "Settings saved. The kiosk updates within a few seconds."

- [ ] **Step 5: `KiosksPage.jsx`.** Built from `DisplaysPage.jsx`, with these differences (everything not listed is the same code with "display" → "kiosk" in texts):
  - No tabs, playlists, `MediaTab`, `BoardPreview` or `callSeen`.
  - `load`: `api.get('/displays', { params: { kind: 'kiosk' } })`.
  - Grouping, with attention reasons counted:

```jsx
const needsAttention = (k) => ['stale', 'failed'].includes(k.status) || k.attention.length > 0
const inGroup = (k, f) => f === 'All' || (f === 'Attention' ? needsAttention(k) : GROUPS[f].includes(k.status))
const WARN = {
  launcher: { cls: 'amber', icon: 'print_disabled', text: 'Not started by the launcher: printing will show a dialog.', link: 'Open setup checklist' },
  print: { cls: 'amber', icon: 'print', text: 'Last ticket may not have printed.', link: 'Check printer' },
}
```

  - KPIs: Online `x of n` (icon `point_of_sale`), Offline, Needs attention (`kiosks.filter(needsAttention).length`), Last check.
  - `wakeAll` posts `api.post('/displays/wake-offline', null, { params: { kind: 'kiosk' } })`, with texts "Wake n offline kiosk(s)?" and "…will start and open the kiosk (about 1 minute)."
  - Card:
    - `<button className="d-card-pv" …><KioskPreview k={k} depts={depts} /></button>`;
    - name, location and status pill as in Displays;
    - `d-chips` of departments;
    - warn: failed/stale as in Displays, else `WARN[k.attention[0]]`;
    - `d-meta` rows:
      - `lan` → IP · host;
      - `receipt_long` → `${k.tickets_today} ticket${k.tickets_today === 1 ? '' : 's'} today`;
      - `print` → `k.kiosk_settings.print ? (k.last_print_at ? `Last printed ${relTime(k.last_print_at)}` : 'Nothing printed yet') : 'Printing off'`;
      - `schedule` → uptime / last seen;
    - the same Wake button, actions (Reload, Identify, Remote) and ⋮ menu.
  - Power confirm texts: restart "The kiosk screen goes blank while the PC restarts; it reopens in about 1–2 minutes…"; shut down "The kiosk stays off until the PC is turned on again…".
  - Remove text: "The kiosk goes back to the pairing screen. Its settings and activity are deleted. Tickets it issued are kept."
  - Empty state: icon `point_of_sale`, "No kiosks yet", "Run start-kiosk.bat pair on the kiosk PC, then enter the pairing code it shows."
  - `<KioskDrawer …>` and `<AddDisplayModal kind="kiosk" …>` wired like Displays' drawer and modal; `onPaired` flash "…paired again. The kiosk switches over within a few seconds."

- [ ] **Step 6:** Frontend build check passes. The Displays page still shows only TVs (browser, read-only).

---

### Task 8: Kiosk launcher and documentation

**Files:**
- Create: `tools/kiosk-launcher/start-kiosk.bat`
- Modify: `README.md`, `session.md`, `OPEN-ISSUES.md`

- [ ] **Step 1: The launcher.** Copy `tools/tv-launcher/start-board.bat` to `tools/kiosk-launcher/start-kiosk.bat` and change:
  - the header comment: "Kiosk launcher … silent printing to the default printer … `start-kiosk.bat pair`";
  - the URL lines:

```bat
set "URL=http://%SERVER%:5193/kiosk?launcher=1&host=%COMPUTERNAME%&ip=%IP%&mac=%MAC%"
if /i "%~1"=="pair" set "URL=%URL%&pair=1"
```

  - the Chrome line:

```bat
start "" "%CHROME%" --kiosk --kiosk-printing --disable-pinch --overscroll-history-navigation=0 ^
  --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows ^
  --noerrdialogs --disable-session-crashed-bubble --disable-infobars --no-first-run ^
  --user-data-dir="%LOCALAPPDATA%\MMGKiosk" "%URL%"
```

  Make sure the file uses CRLF line endings (`unix2dos` or save from a Windows editor).

- [ ] **Step 2: README.** Add a "Kiosks (Admin → Kiosks)" section after "Displays":
  - the three modes, and that plain `/kiosk` still works;
  - the settings;
  - the printer status rules, including the browser limitation;
  - the launcher and flags;
  - the **kiosk PC checklist:**
    1. copy `start-kiosk.bat` to `C:\MMG\` and run `start-kiosk.bat pair` once;
    2. add it in Admin → Kiosks;
    3. put a shortcut in `shell:startup`;
    4. set the ticket printer as the Windows **default printer** and print a Windows test page;
    5. set sleep, screen-off and screensaver to **Never**;
    6. turn on automatic sign-in (`netplwiz`);
    7. in the BIOS, set Restore on AC power loss = On and enable Wake-on-LAN;
    8. install the MeshCentral agent into "MMG TVs" (or a new "MMG Kiosks" group) and paste its Desktop link.

  Add the schema lines for `displays.kind`, `kiosk_settings`, `last_print_at`, `display_pairings.kind` and `tickets.kiosk_id`.
- [ ] **Step 3:** `session.md`: add a "Kiosk management" entry (what was built, tests, rollout state). `OPEN-ISSUES.md`: add "Kiosk printer status is inferred from print reports: paper-out/jams aren't visible (browser limitation)" under Low, and add the kiosk PCs to the item 2 firewall rule note.

---

### Task 9: Live rollout and end-to-end check

- [ ] **Step 1: Backup.** `bash tools/backup/backup.sh`, then confirm a new "OK" line in `backups/daily/backup.log`.
- [ ] **Step 2: Migrate.** `… php artisan migrate --force`. Confirm the existing TV kept `kind = display` and the counts are unchanged:

```sql
select id, name, kind from displays;
select (select count(*) from users) u, (select count(*) from departments) d, (select count(*) from displays) dp, (select count(*) from tickets) t;
```

Then run the full tests again: `… php artisan test`, all PASS.
- [ ] **Step 3: QA fixture** (temporary). Create `qa.admin` (admin, password `qa-pass-12345`) with a script in `backend/storage/qa.php`, as on 2026-09-30.
- [ ] **Step 4: End-to-end in Chrome**, in a new tab group:
  1. `/kiosk?pair=1&launcher=1&host=QA-KIOSK&ip=192.168.30.251&mac=02-00-00-00-00-0C` shows a code.
  2. Admin → Kiosks → Add kiosk with that code → "QA Kiosk", departments = Information only, Print on. The kiosk goes managed.
  3. The card shows Online, Printing on, "Nothing printed yet", 0 tickets today.
  4. On the kiosk, only Information is offered. Stub `window.print` to fire `afterprint` (`window.print = () => window.dispatchEvent(new Event('afterprint'))`) and issue a ticket. Within 5 s, the card shows "1 ticket today · Last printed Just now".
  5. The drawer shows "Return to start 30 s" and "Ahead" off; save. On the kiosk, the next ticket screen counts down from 30 and hides "Ahead of you".
  6. Identify shows the overlay; Reload reloads and stays managed.
  7. Remove sends the kiosk to the pairing screen (Review Focus #5: while on the ticket screen, only after it returns to the start).
  8. Plain `/kiosk` issues a ticket with no kiosk association.
  9. The Displays page still shows only the real TV.
- [ ] **Step 5: Cleanup.**
  - Delete the QA kiosk (if not already removed), its pairings (`hostname = 'QA-KIOSK'`), the QA tickets (`kiosk_id` of the QA kiosk, plus the plain-kiosk test ticket, identified by number and time) together with their calls, `qa.admin` and its tokens, and `backend/storage/qa.php`.
  - Close the tabs.
  - Confirm the counts match Step 2's.
- [ ] **Step 6: Report to the user.** Next they need to:
  1. copy `start-kiosk.bat` to the kiosk PC,
  2. run it with `pair`,
  3. add the kiosk in Admin → Kiosks,
  4. put the shortcut in `shell:startup`,
  5. set the default printer,
  6. install the MeshCentral agent and paste the link.
