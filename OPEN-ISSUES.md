# Open issues: MMG Queueing System

From the security and bug review on **2026-09-30**. These are the items that were **not fixed** that day, either because they need your decision or your hands on a PC.

Items fixed on 2026-09-30 are listed at the end for reference.

Priority: **High** = do soon · **Medium** = plan it · **Low** = when convenient.

---

## High

### 1. MeshCentral admin account has no 2-factor login
- **Why it matters:** the `mwc` account controls every TV PC with full (SYSTEM) rights: screen, files, command line. A guessed or stolen password is enough today.
- **Fix (you):**
  1. Open https://192.168.30.204:4430.
  2. Go to My Account → Account Security → **Authenticator App** and scan the code with an authenticator app on your phone.
- **Then (ask Claude):** make 2FA *required* for every MeshCentral account (`"force2factor": true` in `docker/meshcentral/config.json`).

### 2. MeshCentral is reachable from the whole LAN (port 4430)
- **Why it matters:** anyone on the hospital network can reach its login page and try passwords.
- **Fix (you, in an admin PowerShell on the server):** allow 4430 only from the TV PCs and your admin PC. Replace the addresses with your own:
  ```powershell
  New-NetFirewallRule -DisplayName "MeshCentral 4430 (TVs + admin only)" -Direction Inbound -Protocol TCP -LocalPort 4430 -RemoteAddress 192.168.30.20,<admin-pc-ip> -Action Allow
  ```
  Also check that no other rule already allows 4430 from everyone, e.g. the Docker Desktop rule. Ask Claude to review the rules.
- Add each new TV PC's and kiosk PC's IP to this rule when you add one.

### 3. Nothing starts until someone logs into Windows on the server
- **Why it matters:** these only start when a user signs in:
  - Docker Desktop, which runs the app, database, kiosk, board and MeshCentral,
  - the Wake-on-LAN relay,
  - the nightly backup task.

  The `scheduler` container (auto wake of TVs and kiosks) is part of Docker, so a server that's off or not logged in at 5:30 AM means no TV or kiosk wakes either. A wake missed by more than 15 minutes is skipped for that day.

  After a power cut or Windows Update restart, the **kiosk, staff screens and TVs stay down** until someone logs in.
- **Status 2026-10-01:**
  - ✅ Docker Desktop starts at sign-in (`AutoStart: true`, ticked by the user); every container restarts with Docker (`restart: unless-stopped`).
  - ✅ Wake-on-LAN relay starts at sign-in (shortcut in `shell:startup`).
  - ✅ Backup task runs while signed in and catches up if the PC was off at 23:30 (`StartWhenAvailable`); last run OK.
  - ✅ **Signs in by itself:** `MMGSYS` is the only enabled account, local, with no password, so Windows boots straight to the desktop (no `AutoAdminLogon` needed). A blank password can't be used over the network (`LimitBlankPasswordUse = 1`), only at the keyboard — so **keep the server in a locked room**; a lock-screen task would not help without a password.
  - ❓ BIOS "Restore on AC power loss" — check at the next restart (AMI BIOS, B760M board).
  - ❓ **Full cold-start test still to do:** the server last booted 2026-09-24, before go-live. After clinic hours: restart, wait ~3 min, run `tools/check-after-reboot.bat`.
  - New: `tools/check-after-reboot.bat` — double-click after a restart; checks Docker, all 6 containers, API, web pages, WoL relay and MeshCentral (all OK on 2026-10-01 14:33).
- **Check:** Docker Desktop → Settings → General → **"Start Docker Desktop when you sign in"** must be on. ✅
- **Options:**
  - **Simple:** turn on Windows automatic sign-in for this PC (`netplwiz`). Physical access to the PC then means access to the account, so keep it in a locked room.
  - **Better, more work:** run the stack without Docker Desktop, using Docker Engine inside WSL started by a Windows service. Ask Claude to plan it.
- Also set the BIOS "Restore on AC power loss" to **On**, so the PC turns itself back on after an outage.

### 4. Backups stay on the same PC
- The nightly backup (see "Fixed" below) writes to `backups/daily/` on **this PC's disk**. A disk failure, theft or ransomware would take the backups with it.
- **Fix:**
  1. Map a network share or plug in a USB drive.
  2. Set the copy folder in the task. In Task Scheduler → **MMG Queue Backup** → Actions → Edit, change the arguments to:
     ```
     -d Ubuntu --cd /home/mmgsys/projects/mwc_queueing -- env BACKUP_COPY_DIR=/mnt/z/mmg-queue-backups bash tools/backup/backup.sh
     ```
     (`/mnt/z` = drive Z: seen from WSL.)
- **Not included in the backup:** the uploaded ad videos and images (`frontend/public/media`, several hundred MB). Keep your original files somewhere safe, or copy that folder off the PC once.

---

## Medium

### 5. The app runs on development servers
- `php artisan serve` (API) and Vite's dev server (the web pages) are made for development. They work, but they're slower, they serve the frontend source code, and they aren't built for months of uptime.
- **Fix (ask Claude, about half a day):** build the frontend (`npm run build`) and serve it plus the API through nginx and PHP-FPM containers, on the same ports. Test it on a Sunday or after hours.

### 6. No version control
- The project is not a git repository, so nothing can be rolled back. Many changes were made on 2026-09-28 to 09-30.
- **Fix (ask Claude, 5 minutes):** `git init`, check that `.gitignore` covers `.env`, `backups/`, media and tokens, and make a first commit. Pushing to a private GitHub/GitLab repo also gives you an off-site copy of the code.

### 7. Anyone can lock a staff account for 15 minutes
- This comes with the new login lockout: 10 wrong passwords lock that username for 15 minutes. Someone who knows a username could lock it on purpose.
- **Workaround:** an admin resets the password in Admin → Users, which unlocks it immediately.
- If it happens often: lower the lock time, or ask Claude to add an "Unlock" button.

### 8. Database root password is `secret`
- MySQL (`127.0.0.1:3310`) and phpMyAdmin (`127.0.0.1:8084`) only listen on this PC, so the risk is low. Anyone who can use this PC gets full database access, though.
- **Fix (ask Claude):** set a strong password in `.env` and `docker-compose.yml`, update `backend/.env` and the backup script, and restart. Needs a few minutes of downtime.

---

## Low

### 9. The kiosk and board need no login
- Anyone on the LAN can issue tickets (limited to 120 per minute in total) or read the queue. No names or personal data are exposed: only ticket numbers, lane and senior/PWD type.
- Fine on a trusted LAN. If guest Wi-Fi shares this network, add a kiosk/board key (ask Claude).

### 10. ~~A patient left "serving" at midnight carries over~~ (fixed 2026-10-01)
- Tickets still waiting, serving or skipped from an earlier day are now set to **expired** on the first API request after midnight (`StaleTicketCloser` + `CloseStaleTickets` middleware). Windows start each day empty.

### 11. ~~Duplicate "Came online" entries in a display's Activity~~ (fixed 2026-10-01)
- Cause: the heartbeat and the Admin page both recorded the same status change at the same moment. Now `DisplayMonitor` claims the change with a conditional update (`… WHERE last_state = <old>`) and only the request that moved it logs. Test: `HousekeepingTest`.

### 12. ~~Two copies of the Wake-on-LAN relay were running~~ (fixed 2026-10-01)
- Seen again on 2026-10-01: two `pythonw` relays from Sep 30 10:25, both bound to port 8025 (Windows allows it; requests went to either). The duplicate was stopped; Wake checked from the app container afterwards.
- `start-wol-relay.bat` now does nothing if a relay already answers on `http://127.0.0.1:8025/health`, so a double-click or a second Startup entry can't start a second copy. Tested: running it with a relay up leaves one copy; with none running it starts one.
- After a restart nothing needs to be run by hand: the Startup shortcut starts it once Windows signs in.

### 13. ~~Expired sign-in tokens are never deleted~~ (fixed 2026-10-01)
- Nightly clean-up at 00:10 (`App\Services\Housekeeping`, scheduler) deletes sign-ins expired more than a day ago, unused pairing codes, and device Activity older than 90 days. Tickets and call history are never touched. First live run: 5 old pairing codes removed, nothing else.

### 14. The transfer lock isn't tested under real concurrency
- The new lock on Transfer is covered by a sequential test (SQLite), not a real two-PCs-at-once test on MariaDB like `ConcurrentCallTest`. It's the same locking pattern as Call, which *is* tested that way.

### 15. Kiosk printer status is inferred, not read from the printer
- Browsers can't see paper-out, jams or an offline printer. Admin → Kiosks only knows that the kiosk handed each ticket to the printer (the `afterprint` event).
- It flags "Last ticket may not have printed" when that report doesn't arrive within 60 s. An empty printer that still accepts jobs looks fine.
- Staff should still glance at the kiosk's paper roll. A real check would need a small print agent on the kiosk PC, which is out of scope for now.

### 16. Kiosk screen froze after printing (seen once)
- On 2026-09-30 ~15:12 the kiosk stayed on "Please take your ticket", with the paper-slide animation and countdown stopped.
- The page itself was still running: heartbeats every 5 s, print reports arriving, taps working. So Chrome most likely stopped repainting after silent printing (`window.print()` with `--kiosk-printing`).
- It went away without a code change, and the cause isn't confirmed.
- **If it comes back:** print the ticket from a hidden iframe instead of the page (ask Claude; a small change in `KioskPage.jsx`).

### 17. Kiosk "Last ticket may not have printed" can be wrong
- **False "OK":** a late print report for an *older* ticket moves "last printed" past a newer ticket that never printed, so no warning shows.
- **False warning:** turning printing on shortly after tickets were issued with it off can flag the older ticket until the next one prints.
- **Out of paper:** a printer with no paper still reports "printed" (browser limit, see #15).
- **Fix idea:** store "printed" per ticket instead of one "last printed" time per kiosk.

### 18. Commands and pairing codes at the moment a kiosk/board page loads
- The app runs on the Vite dev server with React StrictMode. That starts each effect twice at page load.
- Effects:
  - every pairing screen creates one extra, unused pairing code (it expires after 30 minutes);
  - a Reload or Identify sent in the first second after the page loads can be lost.
- Goes away with a production build (see #5); otherwise harmless.

### 19. One rejected print report would stall a kiosk's heartbeat
- If a heartbeat carrying `printed_ticket_ids` were ever rejected (HTTP 422), the kiosk would resend the same batch every 5 s. Every heartbeat would fail and the kiosk would drift to "offline" while still working.
- The ids come from the server, so this shouldn't happen.
- **Fix:** drop the batch on a 422 (one line in `KioskPage.jsx`).

### 20. Housekeeping
- "Came online" is sometimes logged twice in the same second (displays and kiosks; see #11).
- Expired pairing codes stay in `display_pairings` until the next pairing request prunes them. This is harmless.
- **Lobby Kiosk's setup checklist is all unticked**, although WoL, Fast Startup and the NIC settings are done. Tick them in Admin → Kiosks → Lobby Kiosk → PC & remote. The TV's checklist is also unticked.
- Missing tests:
  - a department change on a kiosk bumps its settings version;
  - kiosk settings sent to a TV row are ignored.
- The Admin → Kiosks drawer can show "Unsaved changes" by itself when a heartbeat fills in an empty IP/MAC while the drawer is open. Same on Displays.

### 21. Open questions from the client brief
- Password policy beyond "8 characters minimum" (expiry? complexity?)
- An admin audit log (who changed which setting, user or display)
- ~~Daily reports / history screen~~ — built 2026-10-01 (Admin → Reports)

## System check, 2026-10-01

Whole-system review: code, live data, logs, query plans, backups (restore re-tested) and the patient/staff flow. Nothing was changed by the check itself. Numbers continue from above.

### 22. ~~The kiosk issues numbers for departments where no window is open~~ (by design)
- The kiosk offers every department even when none of its windows is open (e.g. Cashier with 0 of 3 open). **Decided 2026-10-01: this is intended**; patients may take a number before a department opens. Not to be changed.

### 23. ~~"Today's tickets" queries read the whole table~~ (fixed 2026-10-01)
- `Ticket::today()` and the midnight closer used `whereDate(...)`, which wraps the column in `DATE()` so MariaDB can't use the index (EXPLAIN: **type ALL**). The board's "today's calls" query read the whole call history.
- **Fixed:** plain date ranges (`issued_date >= today AND < tomorrow`, `created_at >= today`) plus a new index on `ticket_calls.created_at` (migration `2026_10_01_000006`, applied after backup). Live EXPLAIN now shows **range** on the ticket index; same results as before (8 tickets, 19 calls today). On a scratch copy with a year of synthetic history (110k calls) the board's call query went from 21.7 ms to 0.25 ms. Test: `IndexFriendlyQueriesTest` (fails if any poll uses a date-wrapped column).

### 24. Nobody is told when a TV or kiosk goes offline (Medium)
- A device's status (and its "Went offline" Activity entry) is only worked out when the device sends a heartbeat or when someone has Admin → Displays/Kiosks open. A TV that dies at night with nobody on that page has no "Went offline" entry until someone looks, and nobody is alerted.
- **Fix:** the new `scheduler` container can check every device every minute, record the change at the right time, and raise an alert (see recommendations B8–B9).

### 25. Saved code is live instantly, mid-edit (Medium; adds evidence to #5–#6)
- At **10:58:27 today** one request failed with `Call to undefined method Department::place()`: a board polled between two files of the same change being saved (the controller was saved before the model). It fixed itself a second later, but on a busy morning the same thing could hit a staff "Call next".
- **Fix:** git plus a release step (test, then build, then restart in one go), i.e. #5 and #6. Until then, changes should be made when the clinics are quiet.

### 26. Tickets left "Serving" for a long time (Medium, process)
- At 11:45 **R-001 (Radiology) had been "serving" since 10:45 and R-002 (Information) since 10:54.** Either those were long consultations or "Done" wasn't pressed. Unclosed tickets make the average service time wrong and hide the real queue state. A ticket stays "serving" until Done, a transfer, or midnight.
- **Fix:** show "Serving for 25 min" on the staff console (amber after a threshold) and list long-serving tickets on the Dashboard (recommendation B10). Talk to staff about pressing Done.

### 27. Running the tests writes into the live logs (Low) — **re-opened 2026-10-01 afternoon**
- Fixed for `laravel.log` (`phpunit.xml` `LOG_CHANNEL=null`), but the **housekeeping** log is a named channel, so test runs still write "testing.INFO: Closed N ticket(s)…" lines into `storage/logs/housekeeping-<date>.log` (4 test runs today). The check only looked at `laravel.log`.
- **Fix (ask Claude):** point the housekeeping channel at the null driver in tests (e.g. `LOG_HOUSEKEEPING_CHANNEL` env in `phpunit.xml`), and clear the test lines from today's file.

### 28. ~~A failed midnight close isn't retried or logged~~ (fixed 2026-10-01)
- The day is marked done only after the close succeeds, so a failure is retried on the next request; the scheduler also runs it at 00:01. Each close writes "Closed N ticket(s) from earlier days" to `storage/logs/housekeeping-<date>.log` (own log file, info level, 90 days). Test: `HousekeepingTest`.

### 29. Relabelling during the day changes earlier calls on the board (Low)
- Switching a department's "Patients go to" (e.g. to One place) or changing a room number mid-day relabels calls already made: "Recently called" shows the new place for numbers that were sent to Window 2, and a renumbered room's tile isn't highlighted for calls made before the change.
- **Fix:** store the destination text on each call (`ticket_calls`) when it's made. Or simply make such changes before opening.

### 30. Auto wake can't catch up across midnight (Low)
- The 15-minute catch-up window ends at midnight: a 23:55 wake missed by 10 minutes is skipped. Only matters for late-night schedules.

### 31. Deleting a user erases their name from history (Low)
- `ticket_calls.user_id` is set to empty when a user is deleted, so past calls lose who made them (and future reports would too). There's no warning.
- **Fix:** in Users, suggest **Deactivate** instead of Delete for anyone who has served patients.

### 32. Admin gaps (Low)
- No way in Admin to: reorder departments (kiosk and board order), delete a department, rename a user or change their role.
- ~~`laravel.log` never rotates; `display_events` grows forever~~ — fixed 2026-10-01: `LOG_STACK=daily` (14 days; takes effect at the next app-container restart) and device Activity is pruned after 90 days (#13). `ticket_calls` is history and is kept.

### Checked and fine
- All 95 tests pass. Production mode, debug off, database and phpMyAdmin bound to 127.0.0.1, disk 1% used, all 6 containers up.
- **Restore re-tested:** the 11:20 backup restored completely into a throwaway database (32 tickets, 10 users, 2 devices, 14 migrations; the 15th was applied after it), then the throwaway database was dropped.
- Kiosk and staff buttons are protected against double clicks; ticket numbers are locked per lane, so two kiosks never share a number; indexes exist for the main lookups (when used directly, see #23).
- Error log since 2026-09-28: only past development errors and the 10:58 moment in #25. No errors from devices, kiosks or staff use.

---

## System check 2, 2026-10-01 afternoon

Second full check after the day's changes (Reports, Dashboard alerts, rooms / "One place", custom numbers, nightly jobs, media page, relay). Tests 113/113, all 6 containers up, every Admin page plus kiosk and board render with no JavaScript errors, error log clean apart from the known 10:58 entry (#25). Nothing was changed by the check.

### 33. Only one active admin account (Medium)
- `mac` is the only active admin. If that password is forgotten, the account is locked (10 wrong tries), or the person is away, nobody can manage departments, users or devices — and only an admin can reset passwords.
- **Fix (you):** create a second admin (e.g. the IT person or a supervisor) with its own password, kept in a sealed envelope or password manager.

### 34. Old sign-ins without an expiry date are never cleaned up (Low)
- 10 of 14 sign-in tokens are from before 2026-09-30 and have no `expires_at`. They no longer work (Sanctum rejects tokens older than 7 days), but the nightly clean-up (#13) only deletes by `expires_at`, so they stay forever.
- **Fix (ask Claude):** the clean-up also deletes tokens with no expiry that are older than 8 days (or run `sanctum:prune-expired`, which uses the 7-day setting).

### 35. No way to delete a playlist in Admin (Low)
- The server supports deleting a playlist (`DELETE /api/playlists/{id}`), but the Playlists & media tab has no button for it. A test or old playlist can only be renamed.
- **Fix (ask Claude):** a delete button in the playlist editor, with a confirm that says which TVs use it (they fall back to "No playlist").

### 36. Ad videos are very large (Medium)
- The three ad videos are 186, 322 and 334 MB (marked "may load slowly on TVs"). The TV downloads each one when it plays; on a busy network or after a reload that can stall or show black. They're also not in the nightly backup (#4).
- **Fix (you or ask Claude for the steps):** re-export at 1080p H.264, ~5–8 Mbit/s (a 3-minute video ≈ 100–150 MB, or 720p ≈ 50 MB), then replace them in the library; keep the originals somewhere safe.

### 37. Daily log files not switched on yet (Low, pending)
- `.env` now says `LOG_STACK=daily` (14 days), but the web app only reads `.env` when it starts, so `laravel.log` is still one growing file until the **app container is restarted** (a few seconds; boards show "Reconnecting…").
- **Fix:** restart the app container after clinic hours (or let the planned cold-start test #3 do it).

### 38. Auto wake: kiosk on, TV off (Low, check)
- Lobby Kiosk wakes at 07:00 every day; Information-TV has auto wake **off** (its time is still the 15:05 left from testing). If the TV should come on with the kiosk, switch it on in Admin → Displays → Information-TV → PC & remote.

### Still open from the morning check
- **#26 forgotten "Done":** at 16:00 R-001 (Radiology) had been "Serving" for **5 h** and R-002 (Information) for **4 h 50 min**. The Dashboard and the staff timer now show it in red; it still needs a word with the staff. These two will be closed as "Not marked done" at midnight.
- **#22 (by design):** one patient waiting at Cashier with all 3 windows closed — visible in Dashboard → Needs attention and as an amber "1 waiting" badge on Departments.

---

## Full system audit, 2026-10-15 13:40 (before go-live on Monday 2026-10-19)

Read-only audit: containers, config, logs, backups, data, devices, security, dependencies, tests, speed. Nothing in the live system was changed by it.

**Checked and fine:** all 6 containers up 29 h with `restart: unless-stopped`; `APP_ENV=production`, `APP_DEBUG=false`; MariaDB and phpMyAdmin only on 127.0.0.1; tests **164/164** + flow diff tests 6/6; `vite build` OK; `composer audit` and production `npm audit` clean; API answers in 7–18 ms (`/api/board`, `/api/flow`, `/api/kiosk/departments`); 305 GB free; nightly backup ran 10-14 23:30 (OK, 14 days kept, 363 MB); 4 TVs + kiosk online (seen 3–4 s ago), current versions (board 2.1.0, kiosk 1.1.0), TV sound on; no unclosed tickets from earlier days, no orphan calls; every active staff user has a window; sign-ins expire (12 h / 7 days); the HR API key never reaches the browser; Vite refuses files outside the frontend (`/@fs/etc/passwd` → 403); clock and time zone right (Asia/Manila). **#37 is done** (daily `laravel-<date>.log` files are on) and **#38 is done** (all 5 devices have auto wake on).

### 39. Kiosk printing is OFF (High, before Monday)
- Lobby Kiosk `print: false`. Patients get a number on screen but **no paper ticket**. (Also in session.md's to-do list since 10-05.)
- **Fix (you):** if paper tickets are wanted: Admin → Kiosks → Lobby Kiosk → Printing on, then print one test ticket (80 mm paper, see the printer to-do).

### 40. Yakap's calls are shown on no TV (High, before Monday)
- The kiosk offers **Yakap** and Yakap Window 1 is open and staffed, but no TV shows YKP (Cashier-TV: CSH+BILL, Information-TV: INF+OPD, Laboratory-TV: LAB+RAD, Radiology-TV: RAD). When Yakap calls a number, **no screen shows it and no voice announces it**. R-008 is waiting at Yakap right now.
- **Fix (you):** Admin → Displays → pick the TV nearest Yakap → Departments → tick Yakap (or take Yakap off the kiosk if it isn't a walk-in department).

### 41. Departments staff can transfer to, but nobody can serve (High, before Monday)
- **Philhealth** has **no window at all**; **Admitting** and **Billing** have a window but no staff; Radiology Window 2 has no staff. The kiosk doesn't offer PHC/ADM/BILL, but **staff Transfer** and Admin "Move a number" do, and a patient sent there waits forever. ADM and PHC are also on no TV.
- **Fix (you):** for each one either add a window + staff (and a TV), or decide it isn't used yet. (Hiding departments from the Transfer list would be a code change: ask Claude.)

### 42. Cashier Window 2 is Open with nobody assigned (Medium)
- It counts as an open window on the Dashboard ("points open") and the boards, and the Dashboard's "waiting with no window open" warning won't fire for Cashier, but nobody can call from it.
- **Fix (you):** Admin → Departments → Cashier → close Window 2, or assign its staff member.

### 43. Patients waiting ~2 hours today in Cashier, Laboratory and Radiology (Medium, process)
- Since 11:45 Information has been transferring patients on (6 transfers), but **no one has called anyone** in Cashier (R-001, P-005), Laboratory (P-003, R-006) or Radiology (P-004, P-002, R-010) — P-003 / P-004 for **111 minutes**. 10 waiting, 0 served today. Probably testing, but on Monday every department needs its Staff console open (the new taskbar flash helps: `tools/staff-shortcut/`). These test tickets close by themselves at midnight.

### 44. Server cold start still untested (High risk, known #3)
- Server up 1 day 5 h; the after-hours restart test (#3: nothing starts until someone logs into Windows; BIOS "Restore on AC power loss") hasn't been done. The kiosk's own setup checklist still has **AC power-on** and **network wake** unticked. A power cut on Monday morning could leave the queue down until someone logs in.
- **Fix (you):** one evening restart with the checklist in #3 before Monday; tick the kiosk's remaining checklist items in Admin → Kiosks.

### 45. ~~Admin API addresses answer "500 Server Error" when opened without signing in~~ (fixed 2026-10-15)
- **Fixed:** `bootstrap/app.php` `redirectGuestsTo()` returns no redirect for `api/*`, so signed-out API requests always get JSON 401 "Unauthenticated." (test `test_signed_out_api_requests_get_401_json_even_from_a_browser`). Original report:
- e.g. opening `http://192.168.30.204:8023/api/dashboard` in a browser gives 500 (Laravel looks for a `login` route that doesn't exist) and writes an error to the log; the app itself (which asks for JSON) gets the proper 401, so users never see it. Only scanners or curious visitors do.
- **Fix (ask Claude):** make API requests always answer JSON 401 (one line in `bootstrap/app.php`), with a test.

### 46. One high-severity advisory in a development package (Low)
- `source-map-js` < 1.2.2 (GHSA-68fv-2mgg-jv7q, denial of service via a crafted source map). Used only by Vite on the app's own files: not reachable from the network. Production packages: 0 advisories.
- **Fix:** `npm audit fix` in the node container at a quiet time (changes `package-lock.json`; the dev server restarts its dependency scan).

### 47. Leftovers from 2026-10-15 work (Low)
- `index.html` still links `/staff.webmanifest` (from the abandoned Chrome-policy install, harmless); remove it the next time index.html changes anyway (saving index.html reloads every screen).
- This server PC's Chrome is signed in as a **staff** account (from the blink test); sign in as admin again for admin work. Its Staff console shortcut and taskbar flash are installed; staff PCs aren't yet.
- `patient-flow.html` (design source) and `ads-backup/` (323 MB original video) sit in the project folder; fine to keep, not in backups.

### 48. Information-TV ad video froze when two counters called at once (Medium, user investigating)
- **Reported 2026-10-15 afternoon:** Information Counter 1 and 2 pressed Call next at the same time; the ad on **Information-TV** (DESKTOP-H7V65F2, departments INF/OPD/YKP, playlist "MMG Coop AD", ad sound off) froze and **stayed frozen until Reload board** (event log: reload by Mac Cruz 15:52). Other TVs not checked; they had no calls to announce in that test, so "only that board" is not proven.
- **Local repro failed:** an unpaired URL-mode board on the server PC (same departments, same 3 videos, ad sound off, real Start click) got two fake Information calls in one poll (injected in the browser only); tone + speech for both ran and the video advanced 1 s per second throughout. So the board code alone doesn't stop the video; the trigger is on the TV PC (Chrome/GPU/audio while speaking + decoding ~16 Mbps video; files are 186–350 MB).
- **Why it never recovered (confirmed in code, `BoardPage.jsx`):** the video watchdogs only handle *paused* (play again), *readyState < 2 for 12 s* (reload) and the 15-min stalled-ad timeout. A video that reports playing with data loaded but whose `currentTime` stops is caught by none of them.
- **Proposed fix (not done, user is investigating first):** a frozen-video check (active ad's `currentTime` unmoved 6 s → nudge pause/play/seek; still stuck 6 s later → `load()` + resume at the same spot; else next ad) and a report of each recovery in the heartbeat → TV event log ("Ad video froze at 1:42 during an announcement; restarted it"). If the log stays empty while the picture freezes, it's picture-only (GPU) on that PC. Backend field first, then BoardPage (saving it reloads the TVs once).
- **Things to check on the TV:** does it freeze with one call too; Task Manager CPU/GPU during an announcement; `chrome://gpu` (hardware video decode on?); a smaller re-encoded video (e.g. 1080p ~5 Mbps); whether other TVs freeze when their own departments are called.

### Still open from earlier checks (re-checked today)
- **#1–2 MeshCentral:** still no 2-factor login and open to the whole LAN on 4430 — it can remote-control every TV and kiosk PC. Highest security risk.
- **#4 backups:** still only on this PC; ad media (843 MB in `public/media`) still not backed up (#36).
- **#5 / #6 / #25:** still on development servers with no version control; every save is live and an `index.html` save reloads every screen (happened several times on 10-14/15, always recovered).
- **#8:** database root password is still `secret` (only reachable from this PC).
- **#24:** still no alert when a TV or kiosk goes offline.
- **#27:** running the tests still writes "Closed 1 ticket(s)" lines into the **live** housekeeping log (seen today 11:59, `testing.INFO`).
- **#33:** still one admin account. **#34:** 5 old sign-ins with no expiry date still kept.

---

## Kiosk audit fixes, 2026-09-30 afternoon (for reference)

| Problem | Fix |
|---|---|
| A patient walking away mid-way left the kiosk on the type/department screen, with their choice pre-selected for the next person | Back to the welcome screen after 45 s without a touch. Touching resets the timer |
| A ticket could be issued but never printed (Home/logo tapped, or Admin → Reload, during the ~2 s print step) | Home and logo are disabled until it has printed. A Reload is held until the kiosk is back on the welcome screen |
| After a power cut, the launcher opened Chrome before the server was up (error page) | `start-kiosk.bat` and `start-board.bat` wait until the server's API answers (every 5 s, up to 10 min) |
| Activity said "Board reloaded" for kiosks; Add-kiosk hostname hint was a TV name | "Kiosk reloaded by …"; hint "e.g. MMG-KIOSK-2" |
| The kiosk's print styles applied to every page (Admin printed with no margins) | Scoped to the kiosk (named `@page kiosk`, `.kiosk` selectors). Checked by printing both to PDF |

## Fixed on 2026-09-30 (for reference)

| # | Problem | Fix |
|---|---|---|
| 1 | Live app in development mode: public error responses showed stack traces | `APP_ENV=production`, `APP_DEBUG=false`, `LOG_LEVEL=warning`. Old `.env` kept in `backups/backend.env.before-production-*` |
| 2 | No automatic backups | `tools/backup/backup.sh` (database, MeshCentral data, `.env`; 14 days), Windows task **MMG Queue Backup** at 11:30 PM (runs later if the PC was off). Restore tested into a throwaway database: all counts matched |
| 3 | Rate limits were one counter for the whole hospital (all PCs look like one IP behind Docker) | Login limited per username, TV heartbeat per display, pairing poll per pairing. Kiosk raised to 120/min and pairing to 30/min in total |
| 5 | Sign-ins never expired | 12 hours, or 7 days with "Keep me signed in". Older tokens expire after 7 days |
| 6 | Uploads kept their original extension (`x.html` would be served as a web page) | Extension now comes from the detected file type |
| 7 | Weak passwords, no lockout | 8 characters minimum for new/changed passwords. 10 wrong passwords lock that account for 15 minutes; an admin password reset unlocks it |
| 11 | `?dept[]=…` crashed the board API | Ignored (shows all departments) |
| 12 | Two transfers at the same moment could duplicate a patient | The ticket is locked and re-checked during a transfer |

Tests: `backend/tests/Feature/SecurityHardeningTest.php` (11 tests). Full suite: 60 passing.
