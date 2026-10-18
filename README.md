# MMG Queueing System

A walk-in patient queueing system for Medical Mission Group Hospital. It's built from the Claude Design handoff (`MMG Queueing System`).

Built so far:
- **Login + Admin Dashboard** (Dashboard, Departments, Users).
- **Kiosk** (`/kiosk`).
- **Staff Counter** (`/staff`).
- **Display Board** (`/board`).

## Kiosk

Open **http://192.168.30.204:5193/kiosk** on the touchscreen. It needs no login.

Patient flow: **Get a queue number** → tap the patient type (it highlights for ~0.3 s and moves on; no Continue button) → tap the department (prints the ticket). The department screen shows the chosen type with **Change**; Back returns to the type screen; 45 s without a touch returns to the welcome screen. Run Chrome in kiosk mode, for example `chrome --kiosk --kiosk-printing http://…/kiosk?print=1`.

| URL option | Effect |
|---|---|
| `?print=1` | Opens the print dialog when the ticket is ready. With `--kiosk-printing` it prints silently to the default printer, and only the ticket prints. |
| `?return=15` | Seconds before returning to the welcome screen (5–60, default 15). |
| `?ahead=0` | Hides "Ahead of you" on the ticket. |

The kiosk uses two public API endpoints: `GET /api/kiosk/departments` and `POST /api/kiosk/tickets`. Issuing is throttled to 30 per minute per IP.

"Ahead of you" is the ticket's position in the department's call order (`App\Services\QueueRule`, see **Call order** below). The Staff Counter and Display Board use the same class.

## Call order

`QueueRule::pickNext()` is the single place that decides who is called next. Call Next, the Staff "Up next" list, the kiosk's "Ahead of you" and the board's "Next in line" all use it. Per department there are two FIFO lanes, regular (R) and priority (P), each ordered by arrival (`issued_at`, then id), never by ticket number. `run` is the number of regulars called since the last priority.

1. Both lanes empty → nobody. P empty → R[0]. R empty → P[0].
2. `run >= ratio` → P[0]. The ratio is a guaranteed minimum for priority, not a reason to hold priority back.
3. Otherwise, whichever head arrived first.
4. After each pick: `run = 0` for a priority, `run + 1` for a regular.

`run` is stored per department (`regular_run` plus `regular_run_date`) and reads as 0 on a new day. Every pick updates it, including an out-of-order Call and a recall from Skipped. Call Next does pick, dequeue and run update in one transaction with `SELECT … FOR UPDATE` on the department row. `tests/Feature/ConcurrentCallTest` proves two windows pressing at once never share a ticket; it runs against real MariaDB in a throwaway `mwc_queueing_test` DB. Previews ("Up next", "Next in line", "Ahead of you") run the same rule on a copy and write nothing.

Department icon and location are set in Admin → Departments → pencil icon. Both appear on the kiosk, and the location is printed on the ticket.

**Patients go to** (chosen in Add department, changeable on the department page): *Windows*, *Counters* or *Rooms* ("Please proceed to OPD, Room 2", one board tile each), or *One place* for departments without windows, e.g. an Emergency Room ("Please proceed to Emergency Room", one board tile showing the latest number called there). The place name is optional (empty = the department name, max 40 characters). In a One place department staff work from numbered **stations** (Station 1, 2…) so several people can call at once and never get the same patient; patients don't hear the station. Stored as `departments.unit_label` (Window/Counter/Room, a plain string since migration `2026_10_01_000005`), `call_to` (window/place) and `call_place`; `Department::stationLabel()` gives staff their label.

The "Please proceed to" box on the board shrinks its text (down to 40%) so the destination stays on one line on any screen shape; only names longer than that wrap.

**Custom numbers** (Room 482): click a window/counter/room number on the department page to change it (1–9999, unique in the department). "Add" continues after the highest number (483). Deleting closes up plain 1..n numbering as before, but leaves custom numbers alone.

## Stack

It follows the same setup as the sibling `mwc_gl-monitoring` project: React/Vite frontend (`frontend/`), Laravel 12 + Sanctum API (`backend/`), and MariaDB 10.11, all running in Docker from WSL (`Ubuntu`).

| Service | Container | Port |
|---|---|---|
| `node`: Vite dev server | `mwc_queue_node` | **5193** (LAN) |
| `app`: PHP 8.2, `php artisan serve` | `mwc_queue_app` | **8023** → 8000 (LAN) |
| `mysql`: MariaDB, volume `mysql_data`, DB `mwc_queueing` | `mwc_queue_mysql` | `127.0.0.1:3310` |
| `phpmyadmin` | `mwc_queue_phpmyadmin` | `127.0.0.1:8084` |

Start with `docker-dev.bat` and stop with `docker-stop.bat`. The app is at http://192.168.30.204:5193. The frontend calls the API on the same host at port 8023. Override that with `VITE_API_BASE_URL`.

## Commands (from WSL, in this folder)

```sh
docker compose exec app php artisan migrate --force  # apply migrations (--force: the live app runs in production mode)
docker compose exec app php artisan test             # feature tests (sqlite in-memory)
bash tools/backup/backup.sh                          # backup now (also runs nightly, see below)
# NOT on the live DB: migrate:fresh --seed, db:seed, queue:demo (they wipe or fake data)
```

## Live settings, security and backups

- **Production mode:** `backend/.env` has `APP_ENV=production`, `APP_DEBUG=false` (errors don't show internals), and `LOG_LEVEL=warning`. Restart the app container after editing `.env`.
- **Sign-ins:** expire 12 hours after signing in, or with "Keep me signed in" after 7 days **without using the system** (the 7 days restart on every use, saved at most hourly: `AuthController::keepSignedIn`, `AppServiceProvider`; `config/sanctum.php` has no cap from sign-in). Passwords need 8+ characters. **10 wrong passwords lock that account for 15 minutes**; an admin password reset in Admin → Users unlocks it.
- **Rate limits** (`AppServiceProvider`): behind Docker Desktop every PC has the same IP (the Docker gateway), so limits are per username (login), per display (heartbeat) or per pairing, never per IP.
- **Uploads** are saved with an extension from their detected type, never the uploaded file name.
- **Backups:** Windows task **MMG Queue Backup** runs `tools/backup/backup.sh` nightly at 11:30 PM (or as soon as the PC is back on). It saves the database, MeshCentral's data and `backend/.env` to `backups/daily/`, keeps 14 days, and logs to `backups/daily/backup.log`. Set `BACKUP_COPY_DIR` to also copy off this PC. Uploaded ad media isn't included.
  - **After a server restart:** double-click `tools/check-after-reboot.bat` a few minutes after signing in. It only looks (Docker, the 6 containers, API, web pages, WoL relay, MeshCentral) and says what to do if something isn't back.
- **Restore the database:** `zcat backups/daily/mwc_queueing-<date>.sql.gz | docker compose exec -T mysql mariadb -uroot -psecret mwc_queueing`. Test into a scratch database first (last done 2026-10-01: the 11:20 backup restored completely).
  - **Restore MeshCentral:** stop the `meshcentral` service, extract the `.tar.gz` into the `meshcentral_data` volume, and start it again.
- **Open security items and other known issues:** see [OPEN-ISSUES.md](OPEN-ISSUES.md). The whole-system checks of 2026-10-01 added #22–#32 (morning) and #33–#38 (afternoon: one admin only, large ad videos, no Delete playlist button, daily logs waiting for an app restart); #22 is by design. The matching process recommendations are B7–B18 in [recommendations.md](recommendations.md).

## Seed data

`php artisan db:seed` creates sample users (password **`password`**), the design's five departments with their windows, the queue rule setting, and (only when `APP_ENV=local`) `DemoTicketSeeder`, which fills *today* with realistic tickets from 7 AM to now. The live database was reset on 2026-09-28 and only has real departments and users entered through the admin screens. Don't run the full seeder or `queue:demo` against it.

## Staff Counter

Staff sign in at `/login` and land on `/staff`. The page shows their assigned window or counter. Unassigned staff see "Ask an admin to assign you", and the page picks up the assignment by itself once it's made.

- **Call next** follows the call order (`QueueRule::upNext`). **Call** on a row calls that number out of order, and **Recall** on a Skipped row calls it back. All three update the run (priority → 0, regular → +1).
- Every call and recall locks the department row, so two windows can't take the same ticket. Every call and recall is also written to `ticket_calls`, which the Display Board reads.
- **Transfer** closes the ticket as `transferred` and creates a new waiting ticket in the target department. It has the same number and lane, **`issued_at` set to the time of the transfer** (so it joins the back of the new department's queue; changed on 2026-09-30, it used to keep the original arrival time), and `transferred_from_department_id` set. The dashboard doesn't count it as newly issued.
- **Done tab** (next to Up next / Skipped): today's numbers marked Done in this department, any window, latest first (up to 100), with time, window and who served. **Transfer** on a row fixes a Done pressed instead of Transfer (`POST /api/staff/done/{ticket}/transfer`, `QueueDesk::transferDone`): same result as Transfer / the admin's Move a number (old row `transferred`, so it stops counting as served; copy waiting at the back of the target queue, `moved_by_user_id` = the staff member). Any staff of the department can do it, today only, while it is still Done; works while serving someone else.
- **Pop out** (header button, optional): a small always-on-top window (Chrome Document Picture-in-Picture, `components/StaffPopout.jsx`) with Now serving + timer, Recall / Skip / Done, Call next, Open (when closed), waiting counts, "N new" badge, a **Transfer** button with its own department picker (select, then Transfer; Cancel), and **Up next / Skipped / Done lists** (bottom row) with the same row actions as the console: Call, Recall, and Transfer to fix a wrong Done. The arrow at the top brings the full console to the front. Same React state as the console (no second sign-in); closing it changes nothing; it closes with the console. Chrome keeps it open only on a genuinely secure address (https or localhost; the `--unsafely-treat-insecure-origin-as-secure` flag shows the button but Chrome closes the window at once). So `install-staff-shortcut.bat` **run as administrator** (e.g. from MeshCentral) also forwards the PC's `localhost:5193` and `localhost:8023` (IPv4 + IPv6) to the server with `netsh interface portproxy` (kept across restarts by the IP Helper service; undo: `netsh interface portproxy reset`), and `staff-console.bat` opens `http://localhost:5193/staff` whenever `127.0.0.1:5193` answers (that forwarding, or the server PC itself, which must not get the forwarding since its own ports already listen), else the server address as before (no Pop out button). New address = staff sign in once more. The launcher must not pass `--window-size`: Chrome gives the pop-out that size too. The API allows any origin (Laravel default CORS), so nothing changes on the server.
- The console polls `GET /api/staff/console` every 4 s (a Web Worker tick, `src/ticker.js`, so minimized windows aren't slowed to once a minute). Every action returns the refreshed console.
- **New patient alert:** while the console isn't the window being looked at and the window is **Open**, each number that joins the department's queue (kiosk or transfer in) makes the tab title blink "● N new patients" until staff click back in, and plays a short soft chime (rising C5→E5, quieter than and opposite to the board's falling call chime; `frontend/src/chime.js`), once per refresh that brought someone new. Chrome only plays sound after a click on the page; the staff launcher passes `--autoplay-policy=no-user-gesture-required`, and without it the first click in the console or pop-out (e.g. Open) unlocks it.
- **Staff PC shortcut** (`tools/staff-shortcut/`): copy both .bat files to the PC (or push them with MeshCentral) and run `install-staff-shortcut.bat` (add `startup` to also open it when Windows starts). It installs `staff-console.bat` to `%ProgramData%\MEDQ` (all users, when run as admin/SYSTEM) or `%LOCALAPPDATA%\MEDQ`, downloads `/medq.ico` from the server and creates a **"MEDQ Staff Console"** shortcut on the Desktop and in the Start menu. The shortcut opens the console as a Chrome **app window** (no tabs or address bar) with its own profile (`%LOCALAPPDATA%\MEDQStaff`): its own taskbar button, sign-in kept apart from normal browsing (sign in once with "Keep me signed in"), and Chrome's background throttling turned off. Known: the taskbar icon is a bit blurry (plain `--app` windows use the 16 px tab icon); the user accepted that over a Chrome policy install. Change `SERVER` in both .bat files if the server IP changes.
- **Taskbar flash** (`tools/staff-shortcut/flash-watch.ps1`, copied by the installer, started hidden by `staff-console.bat`): no server access or sign-in; twice a second it looks for a window titled "MEDQ Staff Console" / "● N new patient(s)" and, when the page's new-patient blink shows, calls `FlashWindowEx` (flash until the window comes to the front), so the taskbar button flashes orange. One watcher per user (mutex); it exits 15 s after the console window closes. Troubleshoot with `powershell -ExecutionPolicy Bypass -File flash-watch.ps1 -Log "%TEMP%\medq-flash.log"`.
- **Change password:** `PUT /api/me/password` (current, new, confirm). It signs the user out of other devices.

## Display Board

**Preferred:** run `tools/tv-launcher/start-board.bat` on the TV PC and pair it in **Admin → Displays** (see **Displays** below). Its settings then come from Admin instead of the URL.

**URL mode** (still works): open **http://192.168.30.204:5193/board?dept=OPD** full screen on each TV (`chrome --kiosk --autoplay-policy=no-user-gesture-required …`). It needs no login. It's drawn at 1920×1080 and scaled to fill any screen.

**Recommended TV launch** (Windows shortcut target):

```
chrome.exe --kiosk --autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows "http://192.168.30.204:5193/board?dept=OPD"
```

Also turn off Windows sleep, screen-off and the screensaver on the TV PC, and turn off Chrome's Memory Saver. When the screen turns off or the tab is hidden, Chrome slows its timers to once a minute, which delays calls.

**Long-idle hardening.** The board is built to keep working after hours idle, without a refresh:
- **Chime:** before each chime, a suspended or closed AudioContext is resumed or recreated.
- **Voice:** stuck speech is cancelled before each announcement, and after a length-based timeout.
- **Voice choice:** installed (local) voices are preferred over network voices like "Google US English", which need internet and are the ones that go silent after idle.
- **Queue:** a failure in the chime or voice never stalls it. A watchdog resets any announcement stuck for more than 60 s, and an idle keep-alive wakes the audio and speech engines every 3 minutes.
- **Polling:** one request at a time, aborted after 8 s. A request stuck for more than 20 s never blocks polling.
- **Queue reset:** the board detects that the call log's IDs restarted and keeps announcing.

Press **Start with sound** once after boot. Browsers block audio until a click; the `--autoplay-policy` flag above skips that on dedicated TVs.

| URL option | Effect |
|---|---|
| `?dept=OPD` · `?dept=CSH,LAB` · `?dept=ALL` | Which departments to show. Default is ALL; 4 or more departments shows "Queue Board". |
| `?ads=/ads/promo.jpg,/ads/clip.mp4` | Ad playlist. Put the files in `frontend/public/ads/` or use full URLs. Images show for `adSeconds`; videos play to the end, then the next item plays. The playlist loops forever, and a single-video playlist repeats that video. |
| `?adVolume=0.8` · `?adSound=0` | Video ad volume (0–1, default 0.8), or mute ads. Ads stay silent until **Start with sound** is pressed, and are fully muted while numbers are being called (chime, voice, repeat). They unmute once the last queued call finishes. |
| `?adSeconds=8` · `?showAds=0` | Image duration, or hide the ad panel (Recently called then shows 12 rows). |
| `?repeat=0` · `?rate=0.9` | Say each call once, or change the voice speed (0.6–1.3). |

**Next in line** (added in the design revision of 2026-09-29) shows each department's next 6 numbers, or 4 each when several departments share a board. The first chip is highlighted and priority numbers are amber. The order comes from `QueueRule::upNext`, the same order the Staff Counter's **Call next** follows, so the board never predicts a different order than the windows use. Boards showing 4 or more departments switch to a compact layout (smaller Now Calling number, chips and tiles) so everything fits at 1080p.

The board polls `GET /api/board?dept=…` every 2 s. Any `ticket_calls` row newer than the last one it saw is queued and announced without overlapping: chime (E5 then C5), then "Now calling R, 0 6 1. Please proceed to O P D, Window 1.", said twice. Department names of 2–5 capital letters are spelled out. Calls made before the board booted are shown but not announced. Pressing **Start with sound** replays the last call once as a sound check; a board whose sound starts by itself (launcher flags) doesn't, so a boot or Reload never repeats the last number. If the API is unreachable, the footer shows "Reconnecting…". The board also keeps the screen awake (Wake Lock).

## Patient Flow screen (`/flow`)

A live side view of the hospital lane (drawing and animations from `patient-flow.html`, restyled in the system's design: blue gradient header with the hospital logo and clock like the TV boards, white rounded cards, Figtree + Material icons, light only): entrance, kiosk with the guard, then every department in **Admin → Departments order**, one counter per window (staff shown only at open windows). Public, no login, like `/board`. It polls `GET /api/flow` every 3 s (no real-time events exist) and animates each change: a new ticket enters and gets its number at the kiosk; a call flashes the department screen and the patient walks to that window; a recall flashes again; a transfer walks to the next department's waiting area; a skip stands aside as "missed"; done walks out through the entrance and is removed from the page. On first load, after a changed department setup, or after more than 30 s without a good poll, everyone is placed where they are without replaying history.

- **Departments** pill in the header: tick which departments to show (bigger figures; all 9 in one lane is small on a 1080p TV), and **drag** the ⠿ handle or use the ▲▼ arrows to change their left-to-right order (lane and queue boards). The order is for this screen only; Admin → Departments order, the kiosk and boards don't change. **Reset order** goes back to the Admin order; **All** shows every department. At least one department stays ticked.
- **Activity** pill in the header: opens the activity log (last 9 events + today's totals) as a panel sliding in from the right over the page; ✕, the pill again or Esc closes it (clicking outside doesn't, so it can stay open on a TV). Hidden by default; while closed the pill counts new events. Open/closed is remembered on that PC (`mwc-flow-activity`). Queue boards use the full width.
- Remembered on that PC (`localStorage` `mwc-flow-depts` = shown, `mwc-flow-order` = order) and mirrored in the address: `?dept=CSH,INF,LAB` means "these, in this order", so a link works too and wins on load. A list already in Admin order counts as a selection only. Departments added later in Admin go last in a custom order.
- `/api/flow` sends ticket numbers only: number, priority flag, department code, status, issued/called time, window id, latest call id. 30 fps cap, activity log trimmed to 9 lines.
- Code: `frontend/src/flow/` (`scene.js` engine, `diff.js` change detection + `diff.test.js`: `node --test src/flow/diff.test.js` in the node container), `FlowController`.


## Scheduled jobs and logs

The `scheduler` container runs: **auto wake** (every minute), **daily reset** (00:01; the first API request after midnight does it too: yesterday's open tickets expire, **every window/counter is set to Closed** so staff press Open at the start of their shift, and numbers restart at 001; the windows part runs once per day, remembered in the `windows_closed_on` setting so a cache clear mid-day can't close windows) and the **nightly clean-up** (00:10: sign-ins expired over a day ago, unused pairing codes, device Activity older than 90 days — tickets and call history are never removed). Routine runs are logged to `backend/storage/logs/housekeeping-<date>.log` (90 days); errors go to `laravel-<date>.log` (14 days, `LOG_STACK=daily`).

## About (Admin → About)

Version (**3.0.0**), developer, development start and deployment dates, and the tech stack with each one's official logo (kiosk versions are on Admin → Kiosks). Edit `frontend/src/about.js` to change any of it; on a new release bump `APP_VERSION` there and `version` in `frontend/package.json`. The sidebar shows the version under "Queue Admin" and links here.

## Dashboard (Admin → Dashboard)

Today's figures, then **Needs attention** (or "All clear"): a TV/kiosk that went offline today or didn't wake up (devices simply off since yesterday aren't listed), a ticket serving for over 30 minutes (likely a forgotten Done), and patients waiting at a department with no open window. Then "Tickets issued per hour" (7 AM–4 PM, stretched to any earlier/later ticket) beside the departments overview on wide screens. Refreshes every 15 s.

**Move a number** (button at the top): fixes a wrong Done or Skip, or a patient waiting in the wrong department. Type the number (`R-014`, `r14` and `R 14` all work), check its status, pick a department, Move. The patient keeps their number and lane and joins the **back** of that queue. Only today's Done, Skipped or Waiting numbers can be moved; the same department is allowed for Done/Skipped (not for Waiting). The old record becomes "Transferred", so a wrong Done stops counting as served. Reports → ticket list shows "from X · moved by <admin>" (CSV column "Moved by").

**Staff console:** the "Serving for …" timer turns amber after 15 min and red after 30 min (with a "Patient already gone? Press Done" reminder), matching the Dashboard's 30-minute alert.

**Departments:** each department in the list shows a "N waiting" badge (amber when no window is open); the page refreshes every 15 s. **Users:** clearer Reset-password/Delete buttons; the Delete dialog offers **Deactivate instead** (keeps the person's name on past calls in Reports). **Displays/Kiosks:** the summary is one slim strip. Pages show grey placeholders shaped like the page while loading (`Skeleton` in `components/ui.jsx`).

**Readability:** text greys meet WCAG AA (`--muted` #52627A 6.2:1, `--faint` #617088 5.0:1 on white); `--faded` is for decoration/inactive states only (the board's closed tiles). Keyboard focus shows a blue outline on every button and link.

## Reports (Admin → Reports)

Read-only; nothing is copied or deleted (the live `tickets` / `ticket_calls` rows are the history, read through their date indexes).

- One toolbar (tabs, department, range or day, Export) stays at the top while scrolling.
- **Summary** for Today, Yesterday, 7/30 days, Month or custom dates (up to 366 days), all or one department: tickets issued (new patients; transfers counted separately), served, average/longest wait (issued → called), average service (called → Done), no-shows (skipped, never served), not called (day ended while waiting); patients per day (click a day → its tickets), arrivals by hour; tables by department and by staff (served = tickets whose last call was theirs and that were marked Done). **Export** CSV (opens in Excel). Each figure compares with the period just before ("▲ 12% vs previous 7 days"; green = better, red = worse; for waits and no-shows lower is better).
- **Daily history:** every ticket of a day in arrival order with type, department (and "from" for transfers), issued/called times, wait, service, window and staff, and outcome (Served, Transferred to …, No-show, Not called, Not marked done, Waiting, Serving). Filter by outcome, search a number, export CSV.
- API (admin): `GET /api/reports/summary?from=&to=&department_id=`, `GET /api/reports/tickets?date=&department_id=` (`App\Services\ReportBuilder`). Tested on a scratch copy with a year of synthetic history (146k tickets): year summary 0.74 s / 48 MB, 30 days ~0.1 s, one day 6 ms.

## Displays (Admin → Displays)

Manages the TV boards, their ads and their PCs.

**Board modes** (`BoardPage.jsx`):
- **Paired:** the board has a device token (localStorage `mmg-display-token`). It sends a heartbeat every 5 s and gets back its settings (departments, ads, volume, voice speed, repeat) and any pending commands.
- **URL:** no token but `?dept=` or `?ads=` given. Works as before, with no Admin control.
- **Pairing:** neither. It shows a 6-character code (e.g. `854-SJF`, valid 30 min) to enter in **Add display**. `?pair=1` forgets the token and pairs again, then drops itself from the address.
- `?host=&ip=&mac=` (set by the launcher) are reported to the server, so Admin fills in the PC's name, IP and MAC.

**Admin actions:**
- **Add display:** enter the TV's code, name it, pick departments.
- **Edit** (drawer): Board, Ads, PC & remote, and Activity tabs. Board settings bump `settings_version` and reach the TV on its next heartbeat. PC-only fields (hostname, checklist) don't.
- **Reload / Identify:** queued commands, delivered once on the next heartbeat. After a reload the ads carry on where they were (same ad, same second of a video; saved in the browser's session storage, so a Chrome restart, or a spot older than 2 minutes, starts the playlist from the beginning; a changed playlist also starts from the beginning). Identify shows the display's name and IP full screen for a few seconds. They need the board to be online.
- **Pair again** (drawer → PC & remote): for a TV whose browser data was cleared or whose PC was replaced. Enter the new code; settings and activity are kept, the old token stops working, and empty hostname, IP or MAC are filled from the TV.
- **Remove:** deletes the display. The board gets a 401 on its next heartbeat and goes back to the pairing screen.
- **Wake / Wake all offline:** Wake-on-LAN magic packet to the saved MAC. Status goes *waking*, then *failed* ("Didn't wake up") if no heartbeat within 5 minutes (a PC can take 2–3 minutes from Wake to a running board or kiosk).
- **Auto wake** (drawer → PC & remote): turn the PC on at a set time on chosen days (e.g. 5:30 AM, Mon–Sat). The server sends the same Wake as the button, logged "Woken by schedule". It is skipped if the device is already on, runs at most once a day, and catches up if the server missed the time by up to 15 minutes (later than that, that day is skipped). Changing the time or days lets it run again the same day. Needs the MAC. It runs in the `scheduler` Docker service (`php artisan schedule:work` → `routes/console.php` → `App\Services\AutoWaker`), so **the server PC must be on**. Shutting down stays manual (Shut down PC).
- **Auto shutdown** (drawer → PC & remote): shut the PC down at a set time on chosen days (e.g. 6:00 PM, Mon–Sat), even with patients waiting. The server can't switch a PC off, so a hidden **power helper** on the PC (`frontend/public/device/power-helper.ps1`, served at `http://SERVER:5193/device/power-helper.ps1`) asks `POST /api/device/power-check` with its MAC once a minute; when due, Windows shows a 2-minute warning and shuts down (cancel at the PC with `shutdown /a`). Logged "Shut down by schedule"; the later "Went offline (scheduled shutdown)" is not a Dashboard alert. Same 15-minute catch-up window as Auto wake; a PC switched on again that evening stays on. Needs a MAC. The launchers (`start-board.bat`, `start-kiosk.bat`) download the latest helper at every start and run it hidden (one copy at a time); the drawer says "Helper running" or "Helper not running" (no check for 3 minutes). Updating a PC = copying the new launcher over the old one once (e.g. MeshCentral → Files) and restarting it.
- **Remote / Restart PC / Shut down PC:** open the PC in MeshCentral (its link is set per display, see **MeshCentral** below). Restart and shut down are then done from MeshCentral's Power menu.
- **Status:** online, no-sound ("Start with sound" not pressed), stale (no heartbeat for 30 s), offline (2 min), waking, failed.

**Playlists & media tab** (Admin → Displays), two cards: *Playlists* (top) — list on the left, the selected playlist on the right (name, which TVs use it, items in play order: drag to reorder, × to remove, seconds per image); **Add media** opens a picker with thumbnails of everything not yet in that playlist (tick several, Upload new from inside it). *Media library* — all files, **Upload** button or drop files anywhere on the library. Upload JPG, PNG, WebP, GIF, MP4 or WebM (up to 1 GB, `docker/php/uploads.ini`). Files are stored in `frontend/public/media` (mounted in the app container as `public_media`), so Vite serves them with HTTP Range. Build playlists (images have a per-item duration; videos play to the end) and pick one per display in the drawer's Ads tab. Deleting a file removes it from its playlists and updates the boards.

**Play in sync** (switch in the playlist editor, off by default): every TV on that playlist shows the same ad at the same moment. The boards don't count time themselves; each one works out the spot from the server clock (`server time mod loop length`, the server time comes with every heartbeat, corrected for the PC's own clock), so a TV that boots late, reloads or stalls lands back on the shared spot. A video that's a little off plays up to 10% faster/slower until it matches (no visible jump); over 1 s off it jumps. The next video is pre-loaded a few seconds before its turn so it starts on time. Needs every video's length (read in the browser at upload); if one is unknown the editor says so and the TVs play unsynced. Lengths are whole seconds, so a video can be cut or held up to half a second at its end. Tested with two boards (one starting 12 s late with its clock 37 s off): within ~0.05 s of each other. Not used in the `?ads=` URL mode, and a synced board doesn't resume its saved spot after a reload (the clock decides).

**TV launcher** `tools/tv-launcher/start-board.bat`: opens Chrome in kiosk mode with the autoplay and no-throttling flags and its own profile (`%LOCALAPPDATA%\MMGBoard`), passing the PC's name, IP and MAC. Put a shortcut in the TV PC's `shell:startup`. Run `start-board.bat pair` to pair again. Set `SERVER` at the top if the server's IP changes. It waits until the server's API answers (every 5 s, up to 10 minutes) before opening Chrome, so a power cut that brings the TV up before the server doesn't leave an error page.

**Wake-on-LAN relay** `tools/wol-relay/`: Docker Desktop containers can't broadcast to the LAN, so the app sends wake requests to a small Python relay on the Windows host (`127.0.0.1:8025`, reached as `host.docker.internal`). Set `WOL_RELAY_URL` and `WOL_RELAY_TOKEN` (from `wol_relay.token`) in `backend/.env` and restart the app container. **Put a shortcut to `start-wol-relay.bat` in the server's `shell:startup`**, or Wake stops working after a reboot. Without the relay, the app broadcasts directly (`WOL_BROADCAST`, `WOL_PORTS` in `config/displays.php`).

**MeshCentral** (remote desktop and power for the TV PCs): the `meshcentral` service in `docker-compose.yml`, at **https://192.168.30.204:4430** (self-signed certificate, so browsers warn once).
- Settings are in `docker/meshcentral/config.json`: LAN only, sign-up off, no session recording. The image's env vars are **not** used (they only apply to a config it generates itself). Data, certificates and accounts are in the `meshcentral_data` volume. **Deleting that volume or changing `cert` breaks every installed agent.**
- The first account created becomes the site admin; after that, sign-up is closed. Turn on 2-factor login for it.
- **Adding a TV PC:** in MeshCentral, create a device group (e.g. "MMG TVs"). In its settings, turn off user consent and the notification bar so remote viewing doesn't pop anything up on the TV. Use **Add Agent** → Windows → download and run the installer on the TV PC as administrator → **Install**. It runs as a Windows service, starts at boot and works while the board is showing.
- **Linking it:** open the PC in MeshCentral, click **Desktop**, copy the address bar (`…/?gotonode=…&viewmode=11`) into Admin → Displays → PC & remote → MeshCentral device link, and tick "MeshCentral agent installed".
- MeshCentral can also wake a PC through another agent on the same network (device → Power → Wake-up), which helps where the server's broadcast doesn't reach.

**Rate limits** are named per route group (AppServiceProvider), so board polling from a PC never locks the admin login on the same PC.

**Heads-up:** the admin session and a board opened in the same browser share `localStorage`. Board calls (`/device/*`) never use or clear the admin session.

## Kiosks (Admin → Kiosks)

Patient kiosks are managed like the TV displays: pairing, status, settings, Reload, Identify, Wake and MeshCentral. In the database, a kiosk is a `displays` row with `kind = 'kiosk'`, so it shares that code.

**Kiosk page modes** (`KioskPage.jsx`):
- **Managed:** a kiosk token is stored (`localStorage` key `mmg-kiosk-token`). It sends a heartbeat every 5 s and gets its settings back: departments offered, print on/off, return-to-start seconds, show "Ahead of you". It also runs Reload and Identify commands. Its tickets are tagged with the kiosk (`tickets.kiosk_id`), and the server refuses departments it doesn't offer.
- **Pairing:** it shows a code for Admin → Kiosks → Add kiosk. This happens with `?pair=1` (the launcher's `pair` run), after the kiosk is removed in Admin, or **whenever the launcher (`launcher=1`) starts without a token**. A launcher kiosk never falls back to URL mode, where printing would be off and Admin couldn't see it. A patient already on the ticket screen finishes first. Until its first heartbeat, a managed kiosk uses the defaults (printing on).
- **URL (no token):** plain `/kiosk` works exactly as before, with `?return=`, `?print=1` and `?ahead=0`.

**Printer status.** A browser can't see the printer's paper or errors. After each ticket prints (the `afterprint` event), the kiosk reports it, and the card shows "N tickets today · Last printed …". A kiosk **needs attention** when:
- printing is on but it wasn't started by the launcher (Chrome would show a print dialog and block the kiosk), or
- its last ticket wasn't reported printed within 60 s.

**Kiosk launcher** `tools/kiosk-launcher/start-kiosk.bat`: Chrome in kiosk mode with `--kiosk-printing`, which prints silently to the **default printer**. It also disables pinch-zoom and swipe-back, uses its own profile (`%LOCALAPPDATA%\MMGKiosk`), and passes `?launcher=1&host=&ip=&mac=`. Like the TV launcher, it waits for the server's API before opening Chrome.

**Setting up a kiosk PC:**
1. Copy `start-kiosk.bat` to `C:\MMG\`. Check `SERVER` at the top.
2. Set the ticket printer as the Windows **default printer** and print a Windows test page.
3. Run `start-kiosk.bat pair`, then add the code in **Admin → Kiosks → Add kiosk**.
4. Put a shortcut to `start-kiosk.bat` in `shell:startup` (Win+R → `shell:startup`).
5. Set sleep, screen-off and screensaver to **Never**. Turn on automatic sign-in (`netplwiz`).
6. In the BIOS: Restore on AC power loss = **On**, Wake-on-LAN enabled. Add the MAC in the kiosk's PC & remote tab.
   - **Wake from a full shutdown needs all of these** (confirmed on the Dell OptiPlex 3060 kiosk, 2026-09-30):
     - BIOS → Power Management → **Wake on LAN = LAN Only** and **Deep Sleep Control = Disabled**. On other makes, set **ErP/EuP = Disabled**. Otherwise the network card has no power when the PC is off; check whether the port lights stay on.
     - Device Manager → the network adapter → Advanced → **Shutdown Wake-On-Lan = Enabled** (Realtek), **Wake on Magic Packet = Enabled**, Energy Efficient / Green Ethernet = Disabled. Power Management: allow this device to wake the computer (magic packet only).
     - **Fast Startup off** (`powercfg /h off` as admin, or Power Options).
   - Allow about 3 minutes from Wake to a running kiosk. Admin shows "Didn't wake up" only after 5 minutes.
7. Install the MeshCentral agent and paste the Desktop link into PC & remote. Then tick the setup checklist.

## Schema

- `departments`: code, name, icon, location, `unit_label` (Window/Counter), `regular_run` plus `regular_run_date` (call-order run, resets daily); `is_active` (Admin → Departments → Active switch, default on). Inactive = hidden from the kiosk (and refused there), TV boards and `/flow` (even if a TV's settings still list it), staff transfers, Move a number and the Dashboard; still in Setup (greyed, "Inactive"), Reports and the TV/kiosk department pickers (tagged "inactive"). Switching off is refused while it has patients waiting/serving today or staff assigned to its windows; staff can't be assigned while it's off. Switching on is never blocked
- `service_points`: department, number (kept contiguous 1..n), `user_id` (**unique**, so one user maps to one point), `is_open`
- `users`: username (unique, lowercase), bcrypt password, role `admin|staff`, `is_active`, `last_login_at`
- `tickets`: `R-/P-NNN` number, lane, patient_type, status (`waiting`, `serving`, `skipped`, `done`, `transferred`, `expired`), issued/called/skipped/completed times, service point, transfer source. A transfer adds a row in the new department with the **same number** (the patient keeps it). `kiosk_id`: the managed kiosk that issued it. **Daily close:** the first API request after midnight sets every earlier-day ticket still `waiting`, `serving` or `skipped` to `expired` (`completed_at` = when it was closed; `called_at` is kept), once per day (`StaleTicketCloser`, `CloseStaleTickets` middleware). Windows start each day empty, and reports can tell "never closed" apart from served.
- `ticket_sequences`: one sequence per lane per day **shared by all departments** (since 2026-09-30), row-locked when issuing (`App\Services\TicketIssuer`). So R-001 at Information and R-002 at Outpatient: a number is never in two departments at once, and each department's queue skips numbers.
- `ticket_calls`: log of each call and recall, for the display boards
- `settings`: key/value, `priority_ratio` (1–9, default 2), global queue rule; `ticket_numbering` (`per_lane` default: R-001 and P-001 both exist / `shared`: one counter, R-001, P-002 …; Admin → Departments → Ticket numbers). Live: `shared` since 2026-10-13. `ticket_sequences.lane` is `regular`/`priority`/`shared`; the issuer never goes below today's highest issued number for the letter(s), so switching mid-day can't repeat a number
- `displays`: `kind` (`display` = TV, `kiosk`), `kiosk_settings` (print, return_sec, show_ahead), `last_print_at`, name, location, departments, board settings plus `settings_version`, playlist, hostname, IP, MAC, MeshCentral link, setup checklist, `token_hash`, last heartbeat state
- `display_pairings`: pending codes with `kind` (display or kiosk) and the device's reported hostname, IP and MAC; unclaimed expired codes are pruned on the next request
- `display_events` (Activity tab) and `display_commands` (reload, identify; delivered once)
- `media` and `playlists`/`playlist_items`: ad files and their order; `playlists.sync_boards` = Play in sync

## Differences from the prototype

- Passwords are hashed, and auth uses Sanctum bearer tokens. "Keep me signed in" stores the token in localStorage; otherwise it goes in sessionStorage.
- Only **active staff** can be assigned to a window or counter. Admins show "Not applicable".
- Deleting a user asks for confirmation. You can't deactivate or delete your own account. A window that is serving a ticket can't be removed.
- Departments have an Edit form (name, location, icon), which isn't in the design.
- Live updates use polling: dashboard every 15 s, Staff Counter every 4 s, Display Board every 2 s. WebSockets (e.g. Laravel Reverb) can replace this later.
