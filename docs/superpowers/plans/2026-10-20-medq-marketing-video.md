# MEDQ Marketing Video (v2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Produce `marketing/v2/medq-video.mp4`, a 90 s narrated, scored, animated MEDQ video for MMG Hospital management, built from real MEDQ screens filled with demo data.

**Architecture:**
- **Demo data.** Demo API answers are dumped from the backend's own test database: an in-memory SQLite with the seeders' fake staff and departments. They are never taken from the live system.
- **Screen captures.** A Node CDP script loads the real MEDQ pages in a throwaway Chrome. It answers every API call from those dumps and refuses everything else, then captures each UI *state* plus the screen position of each element it clicks.
- **Compositor.** A canvas/WebGL page, grown from the October `video_template.html`, animates between the states: a cursor moves and clicks, the screens react, and overlays, captions and camera moves are added.
- **Audio and timing.** The narration comes from `edge-tts`, with timings per word. Scene lengths follow the voice. The music is synthesized and ducks under the narration.
- **Encoding.** Headless Chrome encodes H.264 + AAC through WebCodecs.

**Tech Stack:**
- Node 26 (built-in `WebSocket`, `node:test`), Chrome (CDP).
- Python 3.12 plus `edge-tts` installed into a local `pylib/`.
- Laravel 12 PHPUnit (fixture dump only).
- WebGL/canvas, WebCodecs, `mp4-muxer@5.2.2` (CDN, as in October).

**Spec:** `docs/superpowers/specs/2026-10-20-medq-marketing-video-design.md`

## Global Constraints

- **Screens use demo data only.** No real patient, staff or network details appear. All API data comes from `marketing/v2/fixtures/*.json`, produced by the test database (seeders: Maria Santos, Jose Reyes, Ana Cruz…; IPs 192.168.30.x from tests are rewritten to 192.168.1.2x).
- **Nothing reaches the live API.** Every request to `:8023` is answered from fixtures, and any other non-local request is aborted. A capture run that sees an unanswered API request fails.
- **Only these real figures are claimed:** 98 patients · 215 queue visits · 5 departments · 12.9 min average wait · "Day one, October 17, 2026" · "Live at MMG Hospital since October 17, 2026".
- **No invented improvements** ("−24%" or before/after).
- **No exact device times** in the narration or on screen ("before the doors open", "at night").
- **Narration:** English, warm and confident. It is the 8 lines from the spec, verbatim (224 words).
- **Video:** 1920×1080, 30 fps, H.264 + AAC stereo, total length ≤ 95 s.
- **Folders:**
  - outputs in `marketing/v2/`, sources in `marketing/v2/source/`;
  - the October files stay untouched;
  - `edge-tts` lives only in `marketing/v2/source/pylib/`.
- **Git:** the user commits only on request. The "Checkpoint" steps below mean "stop and report"; never commit unasked. The large outputs (`*.mp4`, `*.wav`, `*.mp3`), `pylib/`, the Chrome profiles and `frames/` are git-ignored.
- **When to render:** heavy rendering runs outside busy clinic hours (it shares the server PC's CPU).
- **What goes online:** only the narration text is sent online (Microsoft speech service).

## Review Focus

1. **An API call nobody planned for.**
   - The risk: a page polls a route the fixtures don't cover (for example `/me`, `/settings`). The request must be refused in the capture Chrome and reported, never passed through to `:8023`.
   - Test: Task 2 Step 4 (`unanswered === 0` assertion) and the `blocks unknown API routes` unit test.
2. **Narration longer than its scene.**
   - The risk: a line runs longer than its target time. The scene must stretch so the voice is never cut, and the build must stop with a clear message when the total passes 95 s.
   - Test: Task 4 `timeline` tests.
3. **Icons rendered as text in captures.**
   - The risk: in a fresh profile the Material Symbols font may not have loaded, and screenshots show words like "info".
   - Test: Task 2's `fontsReady` check before each capture fails the run otherwise.
4. **Clipping when voice and music overlap.**
   - The risk: the mix must stay under full scale.
   - Test: Task 7 asserts peak ≤ 0.98 on the final mix.
5. **edge-tts fails halfway** (network or a renamed voice).
   - The risk: no stale or partial line files may be used.
   - Test: Task 3 writes to a temp folder and swaps it in only when all 8 lines succeed. The `refuses partial output` test.

---

## File structure

| Path | Responsibility |
|---|---|
| `marketing/v2/source/fixtures/MarketingFixturesTest.php` | Kept here, copied into `backend/tests/Feature` only while running. It builds the demo world in the test DB and writes the JSON responses. |
| `marketing/v2/fixtures/*.json` | Demo API answers, one file per screen state. |
| `marketing/v2/source/cdp.mjs` | Minimal CDP client: launch Chrome, connect, `send`, `evaluate`, event hooks. |
| `marketing/v2/source/routes.mjs` | Maps `METHOD /api/path` + the capture's current state to a fixture file. Unknown routes return `null`. |
| `marketing/v2/source/capture.mjs` | Drives the real pages, captures PNG states and `targets.json`. |
| `marketing/v2/source/narration.py` | `samples` mode writes 4 voice samples. `lines` mode writes `audio/line-<id>.mp3` and `audio/timings.json`. |
| `marketing/v2/source/lines.json` | The 8 narration lines (id + text), verbatim from the spec. |
| `marketing/v2/source/timeline.mjs` | Pure function: narration timings → scene start/end times. |
| `marketing/v2/source/timeline.test.mjs` | `node:test` tests for the timeline. |
| `marketing/v2/source/music.js` | Soundtrack (October synth adapted): length from the timeline, ducking under the voice, hits at cues. |
| `marketing/v2/source/template.html` | The compositor: scenes, cursor, overlays, captions, audio mix, `drawAt(t)`, `encodeMp4()`. |
| `marketing/v2/source/build.mjs` | Embeds shots, targets, timings, narration audio, music and logo into `video.html`. |
| `marketing/v2/source/render.mjs` | Opens `video.html` in headless Chrome. `stills` mode gives one PNG per scene; `record` mode gives the MP4 and WAVs. |
| `marketing/v2/storyboard.md` | Final timings, captions, how to re-render. |

---

### Task 1: Demo fixtures from the test database

**Files:**
- Create: `marketing/v2/source/fixtures/MarketingFixturesTest.php`
- Create (output): `marketing/v2/fixtures/*.json`
- Modify: `.gitignore` (root)

**Interfaces:**
- Produces these fixture files, each holding the exact JSON body the real endpoint returns:
  - `kiosk-departments.json`, `kiosk-ticket.json` (POST /kiosk/tickets → P-012, senior, Laboratory);
  - `heartbeat-kiosk.json`, `heartbeat-board.json`;
  - `board-idle.json`, `board-called.json` (P-012 → Laboratory Window 1);
  - `staff-ready.json`, `staff-serving.json`, `staff-transferred.json`, `staff-done-tab.json`;
  - `dashboard.json`, `reports-summary.json`, `departments.json`;
  - `displays.json` (5 devices, all online), `playlists.json`, `flow.json`.

- [ ] **Step 1: Ignore the build outputs.** Append to the root `.gitignore`:

```
marketing/**/*.mp4
marketing/**/*.wav
marketing/**/*.mp3
marketing/v2/source/pylib/
marketing/v2/source/chrome-*/
marketing/v2/frames/
marketing/v2/source/video.html
```

- [ ] **Step 2: Write the fixture test.** It builds the demo world and asserts the facts later tasks depend on before writing each file.

```php
<?php

namespace Tests\Feature;

use App\Models\Department;
use App\Models\Display;
use App\Models\User;
use App\Services\TicketIssuer;
use Database\Seeders\DepartmentSeeder;
use Database\Seeders\SettingSeeder;
use Database\Seeders\UserSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * NOT part of the test suite: copied in by marketing/v2 Task 1, run once, deleted.
 * Builds a demo hospital in the in-memory test DB and writes the API answers the
 * marketing video's screens are filled with (storage/app/marketing-fixtures/*.json).
 */
class MarketingFixturesTest extends TestCase
{
    use RefreshDatabase;

    private string $out;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed([UserSeeder::class, DepartmentSeeder::class, SettingSeeder::class]);
        $this->out = storage_path('app/marketing-fixtures');
        @mkdir($this->out, 0777, true);
        $this->travelTo(today()->setTime(9, 40)); // a believable mid-morning
    }

    private function save(string $name, array $json): void
    {
        $text = json_encode($json, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $text = preg_replace('/192\.168\.30\.(\d+)/', '192.168.1.2$1', $text); // never the hospital's network range
        file_put_contents("{$this->out}/{$name}.json", $text);
    }

    private function as(string $username): void
    {
        $this->app['auth']->forgetGuards();
        Sanctum::actingAs(User::where('username', $username)->first());
    }

    /** Pair a device the way DisplayApiTest::pair() does; returns its token. */
    private function pair(string $kind, string $name, array $departments, string $ip): string
    {
        $req = $this->postJson('/api/device/pair', ['hostname' => strtoupper(str_replace(' ', '-', $name))])->assertCreated();
        $this->as('msantos');
        $this->postJson('/api/displays', [
            'code' => $req['code'], 'name' => $name, 'departments' => $departments, 'ip' => $ip, 'kind' => $kind,
        ])->assertCreated();

        return $this->getJson('/api/device/pair/'.$req['poll_token'])->assertOk()->json('token');
    }

    public function test_write_marketing_fixtures(): void
    {
        $issuer = app(TicketIssuer::class);
        $dept = fn (string $code) => Department::where('code', $code)->first();

        // A morning's queue: some served, some waiting, across departments.
        foreach (['OPD' => 9, 'CSH' => 6, 'LAB' => 4, 'XRY' => 3, 'INF' => 5] as $code => $n) {
            for ($i = 0; $i < $n; $i++) {
                $issuer->issue($dept($code), $i % 3 === 2 ? 'senior' : 'regular');
                $this->travel(2)->minutes();
            }
        }
        foreach ([['jreyes', 'OPD', 4], ['acruz', 'OPD', 3], ['mvillanueva', 'CSH', 3], ['gtan', 'LAB', 2], ['jbautista', 'INF', 3]] as [$user, $code, $n]) {
            $this->as($user);
            for ($i = 0; $i < $n; $i++) {
                $this->postJson('/api/staff/call')->assertOk();
                $this->travel(3)->minutes();
                $this->postJson('/api/staff/done')->assertOk();
            }
        }

        // Devices: 4 TVs + 1 kiosk, all online (a heartbeat each).
        $tokens = [];
        foreach ([['board', 'Information TV', ['INF'], '192.168.30.31'], ['board', 'Laboratory TV', ['LAB'], '192.168.30.32'],
                  ['board', 'Cashier TV', ['CSH'], '192.168.30.33'], ['board', 'OPD TV', ['OPD'], '192.168.30.34'],
                  ['kiosk', 'Lobby Kiosk', [], '192.168.30.35']] as [$kind, $name, $depts, $ip]) {
            $tokens[$name] = $this->pair($kind, $name, $depts, $ip);
            $this->withHeader('X-Display-Token', $tokens[$name])
                ->postJson('/api/device/heartbeat', ['sound_started' => true, 'board_version' => '2.0.0'])->assertOk();
        }
        $this->save('heartbeat-board', $this->withHeader('X-Display-Token', $tokens['Laboratory TV'])
            ->postJson('/api/device/heartbeat', ['sound_started' => true, 'board_version' => '2.0.0'])->json());
        $this->save('heartbeat-kiosk', $this->withHeader('X-Display-Token', $tokens['Lobby Kiosk'])
            ->postJson('/api/device/heartbeat', ['sound_started' => true])->json());

        // Kiosk: the hero patient P-012, senior, Laboratory.
        $this->app['auth']->forgetGuards();
        $this->save('kiosk-departments', $this->getJson('/api/kiosk/departments')->assertOk()->json());
        $this->save('board-idle', $this->getJson('/api/board?departments=LAB')->assertOk()->json());
        $ticket = $this->postJson('/api/kiosk/tickets', ['department_id' => $dept('LAB')->id, 'patient_type' => 'senior'])->assertCreated()->json();
        $this->assertStringStartsWith('P-', $ticket['number'] ?? $ticket['ticket']['number']);
        $this->save('kiosk-ticket', $ticket);

        // Staff at Laboratory Window 1 (Grace Tan) calls the hero patient.
        $this->as('gtan');
        $this->save('staff-ready', $this->getJson('/api/staff/console')->assertOk()->json());
        $hero = \App\Models\Ticket::latest('id')->first();
        $this->save('staff-serving', $this->postJson('/api/staff/call', ['ticket_id' => $hero->id])->assertOk()->json());
        $this->app['auth']->forgetGuards();
        $this->save('board-called', $this->getJson('/api/board?departments=LAB')->assertOk()->json());
        $this->as('gtan');
        $this->save('staff-transferred', $this->postJson('/api/staff/transfer', ['department_id' => $dept('CSH')->id])->assertOk()->json());
        $this->save('staff-done-tab', $this->getJson('/api/staff/console')->assertOk()->json());

        // Admin screens.
        $this->as('msantos');
        $this->save('dashboard', $this->getJson('/api/dashboard')->assertOk()->json());
        $this->save('reports-summary', $this->getJson('/api/reports/summary?preset=today')->assertOk()->json());
        $this->save('departments', $this->getJson('/api/departments')->assertOk()->json());
        $this->save('displays', $this->getJson('/api/displays')->assertOk()->json());
        $this->save('playlists', $this->getJson('/api/playlists')->assertOk()->json());
        $this->save('flow', $this->getJson('/api/flow')->assertOk()->json());

        $this->assertCount(17, glob("{$this->out}/*.json"));
    }
}
```

- [ ] **Step 3: Run it (in-memory DB, never the live one), collect the output, remove the test.**

```bash
P=~/projects/mwc_queueing
cp $P/marketing/v2/source/fixtures/MarketingFixturesTest.php $P/backend/tests/Feature/
docker exec mwc_queue_app php artisan test --filter=MarketingFixturesTest
mkdir -p $P/marketing/v2/fixtures && cp $P/backend/storage/app/marketing-fixtures/*.json $P/marketing/v2/fixtures/
rm $P/backend/tests/Feature/MarketingFixturesTest.php && rm -r $P/backend/storage/app/marketing-fixtures
```

Expected: `1 passed`; 17 JSON files in `marketing/v2/fixtures/`.

- **If a request field is rejected (422):** read the controller's `validate([...])` for that route and correct only that field. For example, `KioskController::issue` might name the field `type` instead of `patient_type`, and `DisplayController::store` might take `kind` differently. Re-run until it passes.
- **Live database check:** `php artisan test` uses SQLite in memory (`phpunit.xml`), so the live MariaDB is never touched. Confirm by checking that the ticket count on the live DB is unchanged before and after.

- [ ] **Step 4: Check that no real names leaked.**

```bash
cd ~/projects/mwc_queueing/marketing/v2/fixtures
grep -l "Jose Reyes\|Grace Tan" *.json | wc -l      # expected: ≥ 3 (demo names present)
docker exec -i mwc_queue_mysql sh -c 'mariadb -N -uroot -p"$MARIADB_ROOT_PASSWORD" mwc_queueing -e "select name from users where role=\"staff\""' \
  | while read -r n; do grep -l "$n" *.json; done | wc -l   # expected: 0 (no live staff name)
grep -c "192.168.30" *.json | grep -v ":0" | wc -l   # expected: 0
```

- [ ] **Step 5: Checkpoint.** Report the fixture list. Do not commit.

---

### Task 2: Capture real screens as states

**Files:**
- Create: `marketing/v2/source/cdp.mjs`, `marketing/v2/source/routes.mjs`, `marketing/v2/source/routes.test.mjs`, `marketing/v2/source/capture.mjs`
- Output: `marketing/v2/shots/<scene>/<nn-state>.png`, `marketing/v2/shots/targets.json`

**Interfaces:**
- Consumes: `marketing/v2/fixtures/*.json` (Task 1).
- Produces:
  - `targets.json` has the shape `{ "<scene>/<nn-state>": { "<target>": [x, y, w, h] } }`, in 1920×1080 page pixels. `<target>` is the element the cursor clicks next.
  - The states are:
    - `kiosk/01-welcome`, `kiosk/02-type`, `kiosk/03-department`, `kiosk/04-ticket`;
    - `board/01-idle`, `board/02-called`;
    - `staff/01-ready`, `staff/02-serving`, `staff/03-transfer`, `staff/04-transferred`, `staff/05-done-tab`, `staff/06-popout` (340×445);
    - `dashboard/01`, `flow/f000…f119` (120 frames), `reports/01`, `displays/01`, `kiosks/01`.

- [ ] **Step 1: Write the failing route-map tests** (`routes.test.mjs`).

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { answer } from './routes.mjs'

test('kiosk ticket POST answers the hero ticket', () => {
  assert.equal(answer('POST', '/api/kiosk/tickets', {}), 'kiosk-ticket')
})
test('staff console depends on the capture state', () => {
  assert.equal(answer('GET', '/api/staff/console', { staff: 'ready' }), 'staff-ready')
  assert.equal(answer('GET', '/api/staff/console', { staff: 'serving' }), 'staff-serving')
})
test('board query string is ignored', () => {
  assert.equal(answer('GET', '/api/board?departments=LAB', { board: 'called' }), 'board-called')
})
test('blocks unknown API routes', () => {
  assert.equal(answer('GET', '/api/me', {}), null)
  assert.equal(answer('DELETE', '/api/tickets/1', {}), null)
})
```

- [ ] **Step 2: Run them and confirm they fail:** `node --test marketing/v2/source/routes.test.mjs` → FAIL (`Cannot find module ./routes.mjs`).

- [ ] **Step 3: Implement `routes.mjs`.**

```js
// METHOD /api/path (+ the capture's current state) → fixture name, or null = refuse.
const TABLE = [
  ['GET', '/api/kiosk/departments', () => 'kiosk-departments'],
  ['POST', '/api/kiosk/tickets', () => 'kiosk-ticket'],
  ['POST', '/api/device/heartbeat', (s) => (s.device === 'kiosk' ? 'heartbeat-kiosk' : 'heartbeat-board')],
  ['GET', '/api/board', (s) => `board-${s.board || 'idle'}`],
  ['GET', '/api/staff/console', (s) => `staff-${s.staff || 'ready'}`],
  ['POST', '/api/staff/call', () => 'staff-serving'],
  ['POST', '/api/staff/transfer', () => 'staff-transferred'],
  ['GET', '/api/dashboard', () => 'dashboard'],
  ['GET', '/api/reports/summary', () => 'reports-summary'],
  ['GET', '/api/departments', () => 'departments'],
  ['GET', '/api/displays', () => 'displays'],
  ['GET', '/api/playlists', () => 'playlists'],
  ['GET', '/api/flow', () => 'flow'],
]

export function answer(method, url, state) {
  const path = new URL(url, 'http://x').pathname
  const row = TABLE.find(([m, p]) => m === method && p === path)
  return row ? row[2](state) : null
}
```

- [ ] **Step 4: Run the tests:** `node --test marketing/v2/source/routes.test.mjs` → 4 pass.

- [ ] **Step 5: Write `cdp.mjs`** (launch + client, reused by `render.mjs`).

```js
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Launches a throwaway Chrome (own profile, deleted on close) and returns a page client. */
export async function launch({ port, profile, headless = true, width = 1920, height = 1080, args = [] }) {
  const proc = spawn(CHROME, [
    ...(headless ? ['--headless=new'] : ['--window-position=-2400,0']),
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`,
    '--no-first-run', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', ...args, 'about:blank',
  ], { stdio: 'ignore' })
  let tabs
  for (let i = 0; i < 50 && !tabs; i++) {
    try { tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() } catch { await sleep(200) }
  }
  const page = await connect(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl)
  page.close = async () => { proc.kill(); await sleep(800); rmSync(profile, { recursive: true, force: true }) }
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  return page
}

export async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  await new Promise((r) => ws.addEventListener('open', r))
  let id = 0
  const waiters = new Map()
  const handlers = []
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id) } else handlers.forEach((h) => h(m))
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const my = ++id
    waiters.set(my, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)))
    ws.send(JSON.stringify({ id: my, method, params }))
  })
  const evaluate = async (expression, userGesture = false) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  return { send, evaluate, on: (h) => handlers.push(h), ws }
}
```

- [ ] **Step 6: Write `capture.mjs`.**
  - **Fail-closed interception:** every `:8023` request is answered from fixtures; anything else that isn't local or Google Fonts is aborted.
  - **Click helpers:** `clickText` and `box` find elements by visible text, so no internal CSS class names are needed.
  - **Fonts:** a check runs before every shot.

```js
// node capture.mjs  →  marketing/v2/shots/**  +  targets.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch } from './cdp.mjs'
import { answer } from './routes.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIX = join(HERE, '..', 'fixtures')
const SHOTS = join(HERE, '..', 'shots')
const APP = 'http://127.0.0.1:5193'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const state = {}            // current capture state, read by routes.mjs
const targets = {}
const problems = []

const page = await launch({ port: 9451, profile: join(HERE, 'chrome-cap'), headless: false })
await page.send('Page.enable')
await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
page.on(async (m) => {
  if (m.method !== 'Fetch.requestPaused') return
  const { requestId, request } = m.params
  const url = new URL(request.url)
  if (url.port === '8023') {
    const cors = [
      { name: 'Access-Control-Allow-Origin', value: APP },
      { name: 'Access-Control-Allow-Credentials', value: 'true' },
      { name: 'Access-Control-Allow-Headers', value: '*' },
      { name: 'Access-Control-Allow-Methods', value: 'GET,POST,PUT,PATCH,DELETE,OPTIONS' },
      { name: 'Content-Type', value: 'application/json' },
    ]
    if (request.method === 'OPTIONS') return page.send('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: cors })
    const name = answer(request.method, url.pathname + url.search, state)
    if (!name) {
      problems.push(`${request.method} ${url.pathname}`)
      return page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
    }
    const body = readFileSync(join(FIX, `${name}.json`))
    return page.send('Fetch.fulfillRequest', { requestId, responseCode: request.method === 'POST' && name === 'kiosk-ticket' ? 201 : 200, responseHeaders: cors, body: body.toString('base64') })
  }
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
  const fonts = /(^|\.)(fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(url.hostname)
  if (local || fonts || url.protocol === 'data:' || url.protocol === 'blob:') return page.send('Fetch.continueRequest', { requestId })
  problems.push(`external ${url.hostname}`)
  return page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
})

const go = async (path, storage = {}) => {
  await page.send('Page.navigate', { url: `${APP}/login` }); await sleep(1500)
  await page.evaluate(`localStorage.clear(); sessionStorage.clear(); ${Object.entries(storage).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('')} 1`)
  await page.send('Page.navigate', { url: APP + path }); await sleep(4000)
}
const fontsReady = async () => {
  const ok = await page.evaluate(`document.fonts.ready.then(() => document.fonts.check('24px "Material Symbols Rounded"'))`)
  if (!ok) throw new Error('icon font not loaded: screenshots would show icon names as text')
}
const box = (text) => page.evaluate(`(() => {
  const el = [...document.querySelectorAll('button, a, [role=button], .tile, li, div')].filter(e => e.offsetParent && e.innerText.trim().startsWith(${JSON.stringify(text)}))
    .sort((a, b) => a.innerText.length - b.innerText.length)[0]
  if (!el) return null
  const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]
})()`)
const shot = async (name, nextTarget) => {
  await fontsReady()
  if (nextTarget) {
    const b = await box(nextTarget)
    if (!b) throw new Error(`${name}: no element with text "${nextTarget}"`)
    targets[name] = { [nextTarget]: b }
  }
  const file = join(SHOTS, `${name}.png`); mkdirSync(dirname(file), { recursive: true })
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(file, Buffer.from(data, 'base64')); console.log('shot', name)
}
const clickText = async (text) => {
  const b = await box(text)
  const [x, y] = [b[0] + b[2] / 2, b[1] + b[3] / 2]
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
  await sleep(1500)
}
const STAFF_USER = JSON.stringify({ id: 6, name: 'Grace Tan', username: 'gtan', role: 'staff' })
const ADMIN_USER = JSON.stringify({ id: 1, name: 'Maria Santos', username: 'msantos', role: 'admin' })

// Kiosk (labels: read KioskPage.jsx for the exact button texts and adjust these 3 strings once)
Object.assign(state, { device: 'kiosk' })
await go('/kiosk', { 'mmg-kiosk-token': 'demo' })
await shot('kiosk/01-welcome', 'Get a number');    await clickText('Get a number')
await shot('kiosk/02-type', 'Senior Citizen');      await clickText('Senior Citizen')
await shot('kiosk/03-department', 'Laboratory');    await clickText('Laboratory')
await sleep(1500); await shot('kiosk/04-ticket')

// Board
Object.assign(state, { device: 'board', board: 'idle' })
await go('/board', { 'mmg-display-token': 'demo' })
await shot('board/01-idle')
state.board = 'called'; await sleep(6000)           // next poll picks up the call
await shot('board/02-called')

// Staff console
Object.assign(state, { staff: 'ready' })
await go('/staff', { 'mmg-token': 'demo', 'mmg-user': STAFF_USER })
await shot('staff/01-ready', 'Call next');          state.staff = 'serving'; await clickText('Call next')
await shot('staff/02-serving', 'Transfer');         await clickText('Transfer')
await shot('staff/03-transfer', 'Cashier');         await clickText('Cashier'); state.staff = 'transferred'
await clickText('Transfer'); await shot('staff/04-transferred')
state.staff = 'done-tab'; await sleep(5000); await clickText('Done'); await shot('staff/05-done-tab')
// Pop-out: open it (needs a user gesture), then copy its DOM into a 340×445 page and screenshot that.
await page.evaluate(`document.querySelector('button[class*=popout], .s-popout').click()`, true); await sleep(1500)
const popHtml = await page.evaluate(`documentPictureInPicture.window.document.documentElement.outerHTML`)
await page.send('Emulation.setDeviceMetricsOverride', { width: 340, height: 445, deviceScaleFactor: 2, mobile: false })
await page.send('Page.navigate', { url: `${APP}/login` }); await sleep(1000)
await page.evaluate(`document.open(); document.write(${JSON.stringify(popHtml)}); document.close(); 1`); await sleep(1500)
await shot('staff/06-popout')
await page.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false })

// Admin screens
for (const [path, name] of [['/dashboard', 'dashboard/01'], ['/reports', 'reports/01'], ['/displays', 'displays/01'], ['/kiosks', 'kiosks/01']]) {
  await go(path, { 'mmg-token': 'demo', 'mmg-user': ADMIN_USER })
  await shot(name, name === 'reports/01' ? 'Export' : undefined)
}

// Patient Flow: 120 frames at 30 fps of its own animation, using virtual time (exact, not CPU-bound).
await go('/flow')
await page.send('Emulation.setVirtualTimePolicy', { policy: 'pause' })
for (let i = 0; i < 120; i++) {
  await page.send('Emulation.setVirtualTimePolicy', { policy: 'advance', budget: 1000 / 30 }); await sleep(60)
  await shot(`flow/f${String(i).padStart(3, '0')}`)
}

writeFileSync(join(SHOTS, 'targets.json'), JSON.stringify(targets, null, 1))
await page.close()
if (problems.length) { console.error('UNANSWERED / BLOCKED:', [...new Set(problems)]); process.exit(1) }
console.log('unanswered === 0, external === 0')
```

- [ ] **Step 7: Run it and check.** Run `node marketing/v2/source/capture.mjs` with the dev server up (`127.0.0.1:5193`).
  - Expected: it ends with `unanswered === 0, external === 0`.
  - **If it stops with UNANSWERED:** add that route to `routes.mjs` with a fixture from Task 1 (add a `save()` line there and re-run Task 1), plus a test line in `routes.test.mjs`. Never let it pass through.
  - **If a button text differs:** fix the string in `capture.mjs` from the page source (`KioskPage.jsx`, `StaffPage.jsx`).
  - **If the `flow/` frames don't change:** the page's animation doesn't follow virtual time. Then replace that loop with 3 stills taken 1.5 s apart (`flow/f000`, `f001`, `f002`), and Task 6 crossfades them.

- [ ] **Step 8: Look at every PNG** (Read tool) and confirm the following:
  - demo names only (Grace Tan / Maria Santos…);
  - icons drawn as icons, not words;
  - `kiosk/04-ticket` shows a P- number;
  - `board/02-called` shows the call;
  - the pop-out looks like the real one.

- [ ] **Step 9: Checkpoint.** Report the state list. No commit.

---

### Task 3: Narration (voice samples → the user picks → lines)

**Files:**
- Create: `marketing/v2/source/lines.json`, `marketing/v2/source/narration.py`, `marketing/v2/source/narration_test.py`
- Output: `marketing/v2/audio/samples/*.mp3`, `marketing/v2/audio/line-<id>.mp3`, `marketing/v2/audio/timings.json`

**Interfaces:**
- Produces `timings.json` with the shape `[{ "id": "intro", "file": "line-intro.mp3", "duration": 7.42, "words": [{ "text": "Every", "start": 0.05, "end": 0.31 }, …] }, …]`. There are 8 entries in story order; the seconds are relative to the line start.

- [ ] **Step 1: Install edge-tts locally.** Run `python -m pip install --target marketing/v2/source/pylib edge-tts==7.0.2`.
  - Expected: `Successfully installed edge-tts-7.0.2 …`.
  - If that version is missing, use the newest 7.x and note it.

- [ ] **Step 2: Write `lines.json`.** It holds the spec's 8 lines verbatim. Numbers are written so the voice reads them right; captions show the same words.

```json
[
 {"id": "intro", "text": "Every patient who walks into MMG Hospital wants to know one thing: when is it my turn? Since October seventeenth, MEDQ answers that."},
 {"id": "kiosk", "text": "It starts at the kiosk. A few taps: patient type, department, and a numbered ticket prints in seconds. Seniors and PWDs go straight to the priority lane."},
 {"id": "board", "text": "When it's their turn, the TV flashes their number, a chime sounds, and a clear voice calls them to the right window. Between calls, the screens carry the hospital's own announcements."},
 {"id": "staff", "text": "Behind the counter, staff call the next patient with one tap, in a fair order. A small pop-out stays on top of their other work, and a gentle chime says someone new is waiting. Transfers keep the same number, and a wrong Done is fixed in two clicks."},
 {"id": "insight", "text": "For management, every queue is live on one dashboard. Patient Flow shows the whole hospital moving in real time, and Reports measure waiting and service times by department and by staff, ready to export."},
 {"id": "handsoff", "text": "And it runs itself. TVs and kiosks wake before the doors open and shut down at night, every device is monitored remotely, and at midnight every queue starts fresh."},
 {"id": "results", "text": "On its very first day, MEDQ guided ninety-eight patients through two hundred fifteen queue visits, across five departments."},
 {"id": "outro", "text": "Get your number. Watch the screen. We'll call you. MEDQ, live at MMG Hospital."}
]
```

- [ ] **Step 3: Write the failing tests** (`narration_test.py`, run with `python -m pytest` or plain `python narration_test.py`).

```python
import json, os, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(__file__))
import narration

class T(unittest.TestCase):
    def test_words_to_seconds(self):
        ev = {'type': 'WordBoundary', 'offset': 12_500_000, 'duration': 3_000_000, 'text': 'MEDQ'}
        self.assertEqual(narration.word(ev), {'text': 'MEDQ', 'start': 1.25, 'end': 1.55})

    def test_lines_match_spec_word_count(self):
        lines = json.load(open(os.path.join(os.path.dirname(__file__), 'lines.json'), encoding='utf-8'))
        self.assertEqual([l['id'] for l in lines], ['intro', 'kiosk', 'board', 'staff', 'insight', 'handsoff', 'results', 'outro'])
        self.assertEqual(sum(len(l['text'].split()) for l in lines), 224)

    def test_refuses_partial_output(self):
        out = tempfile.mkdtemp()
        open(os.path.join(out, 'keep.txt'), 'w').write('old')
        def boom(*a): raise RuntimeError('network down')
        with self.assertRaises(RuntimeError):
            narration.render_all([{'id': 'a', 'text': 'x'}], 'voice', out, synth=boom)
        self.assertEqual(os.listdir(out), ['keep.txt'])   # old files untouched, nothing half-written

if __name__ == '__main__':
    unittest.main()
```

Run `python marketing/v2/source/narration_test.py` → FAIL (`No module named narration`).

- [ ] **Step 4: Implement `narration.py`.**

```python
"""narration.py samples  -> audio/samples/<voice>.mp3 (4 voices, 1st two lines)
   narration.py lines <voice>  -> audio/line-<id>.mp3 + audio/timings.json
Only the script text is sent to Microsoft's online speech service."""
import asyncio, json, os, shutil, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'pylib'))
AUDIO = os.path.join(HERE, '..', 'audio')
VOICES = ['en-US-AvaMultilingualNeural', 'en-US-AndrewMultilingualNeural', 'en-PH-RosaNeural', 'en-PH-JamesNeural']
RATE = '-4%'   # a touch slower than default: warm, unhurried

def word(ev):
    s = ev['offset'] / 1e7
    return {'text': ev['text'], 'start': round(s, 3), 'end': round(s + ev['duration'] / 1e7, 3)}

async def synth(text, voice, mp3):
    import edge_tts
    words, audio = [], bytearray()
    async for ev in edge_tts.Communicate(text, voice, rate=RATE, boundary='WordBoundary').stream():
        if ev['type'] == 'audio': audio += ev['data']
        elif ev['type'] == 'WordBoundary': words.append(word(ev))
    if not audio or not words: raise RuntimeError(f'{voice}: empty result')
    open(mp3, 'wb').write(audio)
    return words

def render_all(lines, voice, out, synth=synth):
    tmp = tempfile.mkdtemp(dir=os.path.dirname(os.path.abspath(out)) if os.path.isdir(os.path.dirname(os.path.abspath(out))) else None)
    try:
        timings = []
        for l in lines:
            f = f"line-{l['id']}.mp3"
            words = asyncio.run(synth(l['text'], voice, os.path.join(tmp, f)))
            timings.append({'id': l['id'], 'file': f, 'duration': words[-1]['end'] + 0.25, 'words': words})
        json.dump(timings, open(os.path.join(tmp, 'timings.json'), 'w'), indent=1)
        for f in os.listdir(tmp): shutil.move(os.path.join(tmp, f), os.path.join(out, f))   # only after all succeeded
        return timings
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

if __name__ == '__main__':
    lines = json.load(open(os.path.join(HERE, 'lines.json'), encoding='utf-8'))
    if sys.argv[1] == 'samples':
        d = os.path.join(AUDIO, 'samples'); os.makedirs(d, exist_ok=True)
        for v in VOICES:
            asyncio.run(synth(lines[0]['text'] + ' ' + lines[1]['text'], v, os.path.join(d, f'{v}.mp3'))); print('sample', v)
    else:
        os.makedirs(AUDIO, exist_ok=True)
        t = render_all(lines, sys.argv[2], AUDIO)
        print('lines', len(t), 'total voice', round(sum(x['duration'] for x in t), 1), 's')
```

(`duration` = the last word's end + 0.25 s of breath. The MP3 itself may be slightly longer; Task 6 decodes the real buffer length for the mix.)

- [ ] **Step 5: Run the tests:** `python marketing/v2/source/narration_test.py` → 3 tests OK.

- [ ] **Step 6: Make the samples:** `python marketing/v2/source/narration.py samples` → 4 MP3s in `marketing/v2/audio/samples/`.

- [ ] **Step 7: Checkpoint, user choice (spec review step 1).** Send the 4 sample paths:
  - Ava (US, female);
  - Andrew (US, male);
  - Rosa (Philippine English, female);
  - James (Philippine English, male).

  **STOP until the user picks one.**

- [ ] **Step 8: Render the lines:** `python marketing/v2/source/narration.py lines <chosen voice>`.
  - Expected: `lines 8 total voice ≈ 80–92 s`, and `audio/timings.json` has 8 entries.

---

### Task 4: Timeline from the narration

**Files:**
- Create: `marketing/v2/source/timeline.mjs`, `marketing/v2/source/timeline.test.mjs`

**Interfaces:**
- Consumes: `timings.json` (Task 3).
- Produces: `timeline(timings) → { total, scenes: [{ id, start, end, voiceAt }] }`. `voiceAt` is the absolute time the line starts. It throws `Error('video would be <n> s (max 95)')` when the total is over 95 s.

- [ ] **Step 1: Write the failing tests.**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { timeline, LEAD, TAIL, MIN } from './timeline.mjs'

const t = (id, duration) => ({ id, duration, words: [] })
const ids = ['intro', 'kiosk', 'board', 'staff', 'insight', 'handsoff', 'results', 'outro']

test('scenes follow each other and voice starts after the lead-in', () => {
  const tl = timeline(ids.map((id) => t(id, 8)))
  assert.equal(tl.scenes[0].start, 0)
  assert.equal(tl.scenes[0].voiceAt, LEAD)
  for (let i = 1; i < 8; i++) assert.equal(tl.scenes[i].start, tl.scenes[i - 1].end)
  assert.equal(tl.total, tl.scenes[7].end)
})
test('a long line stretches its scene, never cut', () => {
  const tl = timeline(ids.map((id) => t(id, id === 'staff' ? 15.5 : 8)))
  const s = tl.scenes.find((x) => x.id === 'staff')
  assert.ok(s.end - s.voiceAt >= 15.5 + TAIL - 1e-9)
})
test('short lines still get the minimum scene length', () => {
  const tl = timeline(ids.map((id) => t(id, 2)))
  for (const s of tl.scenes) assert.ok(s.end - s.start >= (MIN[s.id] ?? 0) - 1e-9)
})
test('refuses a video over 95 s', () => {
  assert.throws(() => timeline(ids.map((id) => t(id, 12))), /max 95/)
})
test('refuses missing or reordered lines', () => {
  assert.throws(() => timeline(ids.slice(1).map((id) => t(id, 8))), /lines/)
})
```

- [ ] **Step 2: Run them:** `node --test marketing/v2/source/timeline.test.mjs` → FAIL (module not found).

- [ ] **Step 3: Implement it.**

```js
export const ORDER = ['intro', 'kiosk', 'board', 'staff', 'insight', 'handsoff', 'results', 'outro']
export const LEAD = 0.6          // picture starts, voice follows
export const TAIL = 0.9          // breath after the line before the cut
export const MIN = { intro: 7, kiosk: 9, board: 9, staff: 15, insight: 14, handsoff: 11, results: 11, outro: 8 }
export const MAX_TOTAL = 95

export function timeline(timings) {
  if (timings.map((x) => x.id).join() !== ORDER.join()) throw new Error(`narration lines must be ${ORDER.join(', ')}`)
  let at = 0
  const scenes = timings.map(({ id, duration }) => {
    const len = Math.max(MIN[id], LEAD + duration + TAIL)
    const s = { id, start: at, end: at + len, voiceAt: at + LEAD }
    at += len
    return s
  })
  if (at > MAX_TOTAL) throw new Error(`video would be ${at.toFixed(1)} s (max ${MAX_TOTAL})`)
  return { total: at, scenes }
}
```

- [ ] **Step 4: Run them:** → 5 pass. Then run against the real narration: `node -e "import('./marketing/v2/source/timeline.mjs').then(m=>console.log(m.timeline(JSON.parse(require('fs').readFileSync('marketing/v2/audio/timings.json')))))"`. Expected: total ≈ 88–95 s.
  - **If it's over 95 s:** set `RATE = '+0%'` in `narration.py`, re-run Task 3 Step 8, and tell the user.

---

### Task 5: Soundtrack that follows the timeline

**Files:**
- Create: `marketing/v2/source/music.js` (start from a copy of `marketing/source/music.js`)

**Interfaces:**
- Consumes these globals, set by the template: `TOTAL` (s), `SCENES_T` (Task 4 scenes), `VOICE` (`[{ at, end }]` absolute spans of speech), `CUES` (`[{ at, kind: 'hit' | 'whoosh' | 'riser' }]`).
- Produces: `async function buildMusic() → AudioBuffer` (stereo, 48 kHz, `TOTAL` s), music only.

- [ ] **Step 1: Copy and adapt the October synth** (`cp marketing/source/music.js marketing/v2/source/music.js`). Then change these four things:
  1. **Tempo:** `BPM = 112` (calmer for narration; a bar is about 2.14 s). Keep the chords, and make the arpeggio busier only from the `insight` scene on (`t >= SCENES_T[4].start`).
  2. **Arrangement:** delete the October `SCENE`/`INTRO` bar arithmetic. Every drum, bass and pad loop runs `for (let bar = 0; bar * BAR < TOTAL; bar++)`. Drop the drums out from `SCENES_T[6].start - BAR` (break before the results) and back in at `SCENES_T[6].start` with a crash.
  3. **Voice ducking:** after `music` and `drums` are created:

```js
// Duck under the narration: -8 dB with 150 ms ramps, back up in the gaps.
const duck = ac.createGain(); duck.gain.value = 1
music.disconnect(); drums.disconnect(); music.connect(duck); drums.connect(duck); duck.connect(master)
const DUCK = Math.pow(10, -8 / 20)
for (const v of VOICE) {
  duck.gain.setTargetAtTime(DUCK, Math.max(0, v.at - 0.15), 0.05)
  duck.gain.setTargetAtTime(1, v.end + 0.1, 0.12)
}
```

  4. **Cues:** replace the October fixed `fx` calls with `for (const c of CUES) ({ hit, whoosh, riser })[c.kind](c.at)`. These are the October `fx` helpers renamed (crash + sub boom, noise sweep, snare-roll riser).

- [ ] **Step 2: Verify in Task 6** (the template renders the music offline). Expected: `buildMusic()` returns a buffer of length `Math.ceil(TOTAL * 48000)`, and its peak is ≤ 0.9 before the voice is mixed.

---

### Task 6: Compositor (`template.html` + `build.mjs`) and preview stills

**Files:**
- Create: `marketing/v2/source/template.html` (start from `marketing/source/video_template.html`), `marketing/v2/source/build.mjs`, `marketing/v2/source/render.mjs`
- Output: `marketing/v2/source/video.html`, `marketing/v2/frames/<scene>.png`

**Interfaces:**
- Consumes: `shots/**` + `targets.json` (Task 2), `audio/*` (Task 3), `timeline()` (Task 4), `music.js` (Task 5).
- `build.mjs` replaces these placeholders in the template: `__TL__` (timeline), `__TIMINGS__`, `__SHOTS__` (`{ "<state>": dataURI }`), `__TARGETS__`, `__VOICE__` (`{ id: base64 mp3 }`), `__LOGO__` (`frontend/public/medq-logo.png`), `__MUSIC__` (the `music.js` source).
- Page globals used by `render.mjs`: `ready() → { total, frames }`, `drawAt(t)`, `encodeMp4() → { bytes, frames, peak, rms }`, `window.__vid` (base64 MP4), `window.__wav` (base64 WAV of the music) and `window.__mix` (base64 WAV of the final mix).

- [ ] **Step 1: `build.mjs`.**

```js
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { timeline } from './timeline.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const V2 = join(HERE, '..')
const ROOT = join(V2, '..', '..')
const timings = JSON.parse(readFileSync(join(V2, 'audio', 'timings.json')))
const tl = timeline(timings)
const shots = {}
const walk = (d) => readdirSync(d).forEach((f) => {
  const p = join(d, f)
  if (statSync(p).isDirectory()) walk(p)
  else if (f.endsWith('.png')) shots[relative(join(V2, 'shots'), p).replace(/\\/g, '/').replace(/\.png$/, '')] = 'data:image/png;base64,' + readFileSync(p).toString('base64')
})
walk(join(V2, 'shots'))
const voice = Object.fromEntries(timings.map((x) => [x.id, readFileSync(join(V2, 'audio', x.file)).toString('base64')]))
const html = readFileSync(join(HERE, 'template.html'), 'utf8')
  .replace('__TL__', JSON.stringify(tl)).replace('__TIMINGS__', JSON.stringify(timings))
  .replace('__SHOTS__', JSON.stringify(shots)).replace('__TARGETS__', readFileSync(join(V2, 'shots', 'targets.json'), 'utf8'))
  .replace('__VOICE__', JSON.stringify(voice))
  .replace('__LOGO__', JSON.stringify('data:image/png;base64,' + readFileSync(join(ROOT, 'frontend', 'public', 'medq-logo.png')).toString('base64')))
  .replace('__MUSIC__', readFileSync(join(HERE, 'music.js'), 'utf8'))
writeFileSync(join(HERE, 'video.html'), html)
console.log('video.html', (html.length / 1e6).toFixed(1), 'MB,', Object.keys(shots).length, 'states, total', tl.total.toFixed(1), 's')
```

- [ ] **Step 2: Template core.** Copy the October template, then replace its `SCENES`/`TOTAL` block and `drawAt` with a timeline-driven version. Keep these October functions unchanged:
  - `initGL`, `project` and `drawCards` (3D cards);
  - `background`, `text`, `rrect`, `popText`, `pulse`, `chip`, `streak`, `drawLogo`, `burst`, `wallCards`.

  New globals and helpers:

```js
const TL = __TL__, TIMINGS = __TIMINGS__, SHOTS = __SHOTS__, TARGETS = __TARGETS__, VOICE_MP3 = __VOICE__, LOGO = __LOGO__;
const TOTAL = TL.total, SCENES_T = TL.scenes;
const VOICE = TIMINGS.map((x, i) => ({ at: SCENES_T[i].voiceAt, end: SCENES_T[i].voiceAt + x.duration }));
const ease = (u) => u < .5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
const seg = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));   // 0→1 over [a, b]
const IMG = {};                                                         // state → HTMLImageElement, filled in ready()

// One scene = a list of beats on its local clock (0 … len). A beat shows a state image on the card
// and optionally moves the cursor to a target and clicks it at the end of the beat.
// Cursor: drawn arrow (white, navy outline, soft shadow) eased along a slight arc; on click
// it scales to .85 for 120 ms and a ring ripples out (radius 0→46 px, alpha .5→0, 450 ms).
function cursorAt(from, to, u) {
  const e = ease(u), lift = Math.sin(Math.PI * e) * 60;
  return [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e - lift];
}
function targetCenter(state, name) {
  const b = TARGETS[state]?.[name]; if (!b) throw new Error(`no target ${name} in ${state}`);
  return [b[0] + b[2] / 2, b[1] + b[3] / 2];
}
```

- [ ] **Step 3: Scene renderers.** These are one function per scene, `scene_<id>(lt, len)`, where `lt` is the local time.
  - Each one draws onto the existing card or overlay layers.
  - Captions use the October `caption()` style, but the words come from `TIMINGS[i].words`: each word rises in at `voiceAt + word.start` and the last word is highlighted.
  - Each scene must draw exactly the following:

| Scene | Card / states (beats, in local seconds, scaled to `len`) | Overlays |
|---|---|---|
| `intro` | No card. A flat illustrated lobby (canvas shapes): 14 rounded "people" in a jumble, drifting. "How long?" / "Am I next?" bubbles pop at 0.8 s and 1.6 s. At 55% of `len` a whoosh cue, then the people ease into 2 neat rows with P-/R- tags. The MEDQ logo bursts in (`burst`, `drawLogo`). | Cues: whoosh at 55%, hit at the logo. |
| `kiosk` | `kiosk/01-welcome` → cursor to "Get a number", click → `02-type` → click "Senior Citizen" (a gold ring pulse plus a "Priority lane" chip) → `03-department` → click "Laboratory" → `04-ticket`. Each beat is 22% of `len`. The cursor starts at the bottom-right. | When `04` lands, a drawn thermal ticket (white, 300×420, number **P-012**, "3 ahead of you") slides down out of a slot drawn above the card, with a printer whir (whoosh cue). Chips: Senior/PWD priority · Prints in seconds. |
| `board` | `board/01-idle` (card preset D, flies in) → at 40%: crossfade to `02-called`. The called tile flashes 3× (white overlay alpha 0 → .35 → 0, 0.5 s each). | Sound-wave rings from the TV speaker corner synced to a hit cue. A floating "Now calling P-012 → Window 1" lower-third. Chip: Ads between calls. |
| `staff` | 4 sub-beats: (a) 0–25% `staff/01-ready`, click "Call next" → `02-serving`, chip "1 priority after every 2 regular". (b) 25–55%: the card shrinks and moves left as a drawn spreadsheet window (grey grid, a few cells filled) fills the frame. `staff/06-popout` floats top-right (shadow, slight bob). At 40% a drawn taskbar button flashes orange 3× and a "● 1 new patient" toast pops, with a soft two-note chime cue (rising C5→E5, the same as the app). (c) 55–78%: back to the full card, `02-serving` → click "Transfer" → `03-transfer` → click "Cashier" → `04-transferred`. A ticket chip "P-012" flies from the Laboratory column to the Cashier column. (d) 78–100%: `05-done-tab`, a ring on the Transfer button, chip "Fixed in two clicks". | Cue: chime (synthesized like `chime.js`) at the toast. |
| `insight` | (a) 0–35% `dashboard/01`. Its number tiles get overlaid count-ups (draw over each tile's value position; the positions are read from the screenshot once and hard-coded in a `DASH_TILES` array in the template). (b) 35–65% whip-pan (horizontal motion blur via 6 offset low-alpha draws) to the `flow/f***` frames, played at 30 fps from the scene clock (or a crossfade of 3 stills). (c) 65–100% `reports/01`: the cursor clicks "Export" and a CSV file icon pops out and flies to the bottom-right corner. | Chips: Live dashboard · Patient Flow · Export to Excel. |
| `handsoff` | 5 quick cuts of `len/5`, each a small card plus a big drawn icon: (1) sunrise gradient + sun icon, then `displays/01` fades in from black ("Wake before the doors open"); (2) `displays/01` with green status dots pulsing ("Every device monitored"); (3) `kiosks/01` ("Kiosk ready"); (4) dusk gradient + moon icon, the card dims to black ("Shut down at night"); (5) a flip-clock 23:59 → 00:00, then three counters roll to **001** ("Fresh queue every midnight"). | Whoosh cue on each cut. |
| `results` | A 3D wall of all states (`wallCards`). Four big counters count up with ease-out over 1.2 s each, staggered by 0.5 s: **98** patients · **215** queue visits · **5** departments · **12.9 min** average wait. Label "Day one · October 17, 2026". | Riser into the scene start, hit on the first counter. |
| `outro` | Words pop one by one: "Get your number." / "Watch the screen." / "We'll call you." Then the MEDQ logo burst and "Live at MMG Hospital since October 17, 2026". Fade to black over the last 1.2 s. | Final hit, then the music fade. |

The `CUES` list is built from the table above in absolute time: `scene.start + fraction * len`.

- [ ] **Step 4: Audio mix in `encodeMp4()`.** Replace the October single-music track with music plus narration.

```js
async function buildMix() {
  const SR = 48000, ac = new OfflineAudioContext(2, Math.ceil(TOTAL * SR), SR);
  const music = await buildMusic();
  const m = ac.createBufferSource(); m.buffer = music; m.connect(ac.destination); m.start(0);
  const vGain = ac.createGain(); vGain.gain.value = 1.0; vGain.connect(ac.destination);
  for (let i = 0; i < TIMINGS.length; i++) {
    const bytes = Uint8Array.from(atob(VOICE_MP3[TIMINGS[i].id]), (c) => c.charCodeAt(0));
    const buf = await ac.decodeAudioData(bytes.buffer);
    const s = ac.createBufferSource(); s.buffer = buf; s.connect(vGain); s.start(SCENES_T[i].voiceAt);
  }
  const out = await ac.startRendering();
  let peak = 0; for (let c = 0; c < 2; c++) for (const x of out.getChannelData(c)) peak = Math.max(peak, Math.abs(x));
  if (peak > .98) { const k = .98 / peak; for (let c = 0; c < 2; c++) { const d = out.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= k } }
  return { out, music, peak: Math.min(peak, .98) };
}
```

Feed `out` to the AudioEncoder exactly as October fed the music buffer. Store `window.__wav` (the music alone) and `window.__mix` (the final mix) as base64 WAV, using the October WAV writer.

- [ ] **Step 5: `render.mjs`.**

```js
// node render.mjs stills   → marketing/v2/frames/<scene>.png (one per scene, at 60% of it)
// node render.mjs record   → marketing/v2/medq-video.mp4, medq-music.wav, medq-narration-mix.wav
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { launch } from './cdp.mjs'
const HERE = dirname(fileURLToPath(import.meta.url)), V2 = join(HERE, '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const page = await launch({ port: 9452, profile: join(HERE, 'chrome-render'), headless: true })
try {
  await page.send('Page.enable')
  await page.send('Page.navigate', { url: pathToFileURL(join(HERE, 'video.html')).href }); await sleep(3000)
  const info = await page.evaluate('ready()'); console.log('ready', info)
  const pull = async (name) => { const n = await page.evaluate(`window.${name}.length`); let s = ''; for (let i = 0; i < n; i += 4e6) s += await page.evaluate(`window.${name}.slice(${i}, ${i + 4e6})`); return Buffer.from(s, 'base64') }
  if (process.argv[2] === 'stills') {
    mkdirSync(join(V2, 'frames'), { recursive: true })
    for (const s of info.scenes) {
      await page.evaluate(`drawAt(${s.start + (s.end - s.start) * .6})`); await sleep(200)
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(V2, 'frames', `${s.id}.png`), Buffer.from(data, 'base64')); console.log('still', s.id)
    }
  } else {
    console.log('encoded', await page.evaluate('encodeMp4()'))
    writeFileSync(join(V2, 'medq-video.mp4'), await pull('__vid'))
    writeFileSync(join(V2, 'medq-music.wav'), await pull('__wav'))
    writeFileSync(join(V2, 'medq-narration-mix.wav'), await pull('__mix'))
  }
} finally { await page.close() }
```

`ready()` must return `{ total: TOTAL, frames: Math.round(TOTAL * 30), scenes: SCENES_T }`, after awaiting all `IMG` loads, `initGL` and `document.fonts.ready`.

- [ ] **Step 6: Build and render the stills.** Run:

```
node marketing/v2/source/build.mjs && node marketing/v2/source/render.mjs stills
```

  - Expected: `video.html` is a few tens of MB, and there are 8 PNGs in `marketing/v2/frames/`.
  - Look at each one (Read tool) against the scene table above.

- [ ] **Step 7: Checkpoint, user review (spec review step 2).** Send the 8 stills (an Artifact gallery page, or the file paths). **STOP until the user approves or asks for changes.** Changes go back into Step 3 for that scene only.

---

### Task 7: Final render, checks, docs

**Files:**
- Output: `marketing/v2/medq-video.mp4`, `marketing/v2/medq-music.wav`, `marketing/v2/medq-narration-mix.wav`
- Create: `marketing/v2/storyboard.md`
- Modify: `session.md` (new entry), `README.md` (marketing section, if one exists)

- [ ] **Step 1: Record.** Run `node marketing/v2/source/render.mjs record` outside clinic hours.
  - Expected: `encoded { bytes: …, frames: ≈2700, peak: ≤0.98 }`.

- [ ] **Step 2: Verify the file in a real player engine.** Open the MP4 in a headless Chrome page and read its properties:

```bash
node -e "
import('./marketing/v2/source/cdp.mjs').then(async ({ launch }) => {
  const p = await launch({ port: 9453, profile: 'marketing/v2/source/chrome-check' })
  const url = require('url').pathToFileURL(require('path').resolve('marketing/v2/medq-video.mp4')).href
  await p.send('Page.navigate', { url: 'about:blank' })
  const r = await p.evaluate(\`new Promise(res => { const v = document.createElement('video'); v.src = '\${url}'; v.onloadedmetadata = () => res({ d: v.duration, w: v.videoWidth, h: v.videoHeight }); v.onerror = () => res('error') })\`)
  console.log(r); await p.close()
})"
```

Expected: `{ d: ≤ 95, w: 1920, h: 1080 }`.

- [ ] **Step 3: Listen and watch** (it can't be judged by numbers alone). Extract 3 spot-check frames per scene with `render.mjs stills` (already done) and confirm the following:
  - the narration's word captions match the speech (`timings.json` start times against the caption beats in the template);
  - no demo screen shows a real name.

  Report honestly that the full playback still needs the user's eyes and ears.

- [ ] **Step 4: Docs.**
  - **`storyboard.md`:** final scene times from `timeline()`, the voice chosen, the 8 lines, the honesty rules, and how to re-render: `node build.mjs && node render.mjs record`.
  - **`session.md`:** a new entry with the outputs, the voice and the checks.
  - **Housekeeping:** delete `marketing/v2/source/chrome-*` if any are left.

- [ ] **Step 5: Checkpoint, user review (spec review step 3).** Give the path to `marketing/v2/medq-video.mp4` and its size. Revisions re-run only Task 6 Step 3 (one scene) or Task 3 Step 8 (one voice line, then `build` + `record`). No commit unless the user asks.
