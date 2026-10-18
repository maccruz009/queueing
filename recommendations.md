# Recommendations: MMG Queueing System

**Written:** 2026-10-01. Open problems and security to-dos are tracked separately in `OPEN-ISSUES.md`.

## A. Features

1. **Reports and daily history.** ✅ **Built 2026-10-01** (Admin → Reports: summary + daily history + CSV export; see README). The data is already recorded, but no screen shows past days.
   - Per department and day: tickets served, average and longest wait (issued → called) and service time (called → done), skipped and transferred counts, busiest hours.
   - Per window and staff member, with an Excel export.
2. **"Track my number" QR code on the ticket, with an estimated wait time.**
   - Patients scan it with their phone to see "5 ahead of you, about 20 min", and get alerted when called.
   - They can step away without missing their turn.
3. **Window "On break" status.** The board shows "On break, back 1:30 PM" instead of "Closed".
4. **Announcement banner on the TVs.** Admin sends a message ("Cashier system down, please wait") to all or chosen boards. It's read aloud once and has an expiry time.
5. **Auto-close yesterday's open tickets** at midnight, so windows start clean and reports stay accurate.
6. **Admin audit log:** who changed which setting, user, department or device, and when.
7. **Opening hours per department (supports 24-hour departments).** Discussed 2026-10-01; not started.
   - **Why:** the system assumes every department works within one calendar day.
     - At 00:00, waiting patients drop out of "Call next", the staff "Up next" list, the board's *Next in line* and the kiosk's waiting count, because those only look at **today's** tickets. This happens even without A5.
     - A5 then expires them on the first request after midnight.
     - Numbers also restart at 00:00, so a board can jump from R-149 to R-001 mid-shift.
   - **Design (Option 2):** one setting per department in Admin → Departments.
     - **Daily hours** (e.g. 7:00 AM–10:00 PM; OPD, Cashier…):
       - works as today, and leftovers expire after closing;
       - the kiosk can hide the department outside its hours.
     - **24 hours** (e.g. ER, Lab, Pharmacy if they run nights):
       - the queue never resets; waiting tickets stay in line across midnight, called in arrival order;
       - auto-close by **age** instead of date: a ticket expires only after waiting longer than a set limit (e.g. 12 hours);
       - the board, staff screen and kiosk show everything still open, not just "today's".
     - **Numbering:** keep the shared R-/P- counter restarting at midnight (a number from yesterday is long finished before today's counter reaches it again), or give 24-hour departments their own letter (e.g. **E-001**).
     - **Reports:** still grouped by the day a ticket was issued.
   - **Considered and set aside:**
     - Option 1, moving the whole hospital's day boundary to 5:00 AM (still cuts 24-hour departments at 5 AM).
     - Option 3, a per-department shift-change hour (only if handover reporting matters).
   - **For the universal product (section C), these become settings, not decisions:** each company or department chooses them. Defaults for MMG can be decided when it's built.
   - **Questions (now: settings and their defaults):**
     1. Which departments run 24 hours (current: Information, Cashier, Laboratory, Radiology, Outpatient; or new ones like ER/Pharmacy)?
     2. How long should a waiting ticket in a 24-hour department stay valid: 6, 12 or 24 hours?
     3. Should the kiosk hide departments outside their opening hours?
     4. For 24-hour departments: shared R-/P- numbers restarting at midnight, or their own letter?
   - **Touches:** queue logic (`QueueRule`, `QueueDesk`), auto-close (`StaleTicketCloser`), kiosk, board, staff screen, Admin → Departments. Needs its own written design and plan.
8. **Later:**
   - a Filipino/Tagalog option for the kiosk and announcements;
   - scheduled ad playlists (by time of day or date range);
   - "ID checked" for Senior/PWD tickets;
   - SMS when a patient is 3 away;
   - appointments;
   - real-time updates.

## B. Running the system reliably (highest priority first)

1. **MeshCentral security:** turn on 2-factor login for `mwc` and limit port 4430 to the TV and kiosk PCs plus the admin PC. That account controls every device PC. (OPEN-ISSUES #1–2)
2. **Start-up after a power cut:** make sure Docker Desktop starts at sign-in, turn on automatic sign-in on the server, and set "power on after AC loss" in the server's BIOS. Otherwise everything stays down until someone logs in. (OPEN-ISSUES #3)
3. **Backups off this PC:** copy the nightly backups to a network share or USB drive (`BACKUP_COPY_DIR`). Also keep a copy of the ad videos, which aren't in the backup. (OPEN-ISSUES #4)
4. **Move to a production build and add version control (git):** a proper build is faster and steadier all day, and removes the occasional double-start issues. Git means every change can be undone. (OPEN-ISSUES #5–6)
5. **Device alerts:** send a message (Telegram or email) when a TV or kiosk goes offline during clinic hours, or when a ticket may not have printed.
6. **Housekeeping:**
   - copy the updated launchers to the TV and kiosk PCs;
   - tick their setup checklists;
   - change the database root password (still `secret`);
   - run the hour-idle test on the real TV.

## C. Making it a universal product (planned)

The plan (2026-10-01) is to turn this into a queueing system that **any company** can adopt. New features should be built as **configurable settings with sensible defaults**, not as MMG-only choices.

What is specific to MMG in the code today and would need to become configurable (found by a code search, 2026-10-01; most of it is in `BoardPage.jsx` and `KioskPage.jsx`):

| Today (hard-coded) | Becomes |
|---|---|
| "Medical Mission Group Hospital", logo, "Outpatient Queueing", ticket footer text | Organization name, logo and texts (Admin → Settings) |
| Patient types Regular / Senior Citizen / PWD and the R-/P- lanes | Configurable customer types and lanes: names, priority yes/no, ID note, prefix letter |
| "Window" / "Counter" wording, "Departments", "patients" | Configurable terms ("Service", "Desk", "Teller", "customers"…) |
| One calendar day, midnight reset, Asia/Manila timezone | Opening hours or 24-hour operation per service (A7), timezone per organization |
| English voice and `en-US` formats | Languages and voice per board; date/time formats |
| Server IP `192.168.30.204` in the launchers | Server address set once (e.g. a config file next to the launcher) |
| One organization per installation and database | Decide: **one installation per company** (simplest, current model) or **multi-tenant SaaS** (one server, many companies, separate data). This choice comes first: it shapes the database, logins and devices |
| MeshCentral, the WoL relay and Docker setup tied to this server | An installer or setup guide, and optional modules (remote control, Wake-on-LAN, printing) |

Other product needs:
- a **setup wizard**: organization, services, counters, users, first device;
- **roles beyond admin/staff** (e.g. supervisor, viewer);
- **licensing/branding**;
- a **demo mode** with sample data (`queue:demo` exists, but must never touch a live database);
- **documentation for customers**;
- **automated tests for each configuration**.

### From the system check, 2026-10-01

7. ~~Kiosk offers only departments that are open~~: **not wanted** (2026-10-01). Patients may take numbers for a department before it opens; the kiosk keeps offering every department. (OPEN-ISSUES #22)
8. **Put the scheduler to work.** The `scheduler` container now runs every minute, so use it for:
   - checking every TV/kiosk each minute, so "Went offline" is recorded on time (#24) and duplicate "Came online" stops (#11);
   - nightly clean-up: expired sign-ins (#13), old pairing codes and device events (#32);
   - closing yesterday's tickets at 00:01, with the current middleware kept as a fallback (#28).
9. **A "Needs attention" panel on the Dashboard** (and later Telegram/email, B5): a device offline during clinic hours, a department with waiting patients but no open window, a ticket serving for over N minutes, a kiosk that may not have printed. Management sees problems without opening every page.
10. **Serving timer on the staff console:** "Serving for 25 min", turning amber after a set time, so forgotten "Done" presses get noticed (#26). Keeps the service-time numbers (and the coming reports, A1) honest.
11. ~~Fix the "today" queries now, while the tables are small~~ **Done 2026-10-01** (#23): index-friendly date ranges + `ticket_calls.created_at` index; ~90× faster on a year of history.
12. **Release routine:** with git (B4), every change goes test → commit → build → restart in one step, instead of files going live one at a time while staff are working (#25). Until then, schedule changes for quiet hours.
13. **Restore drill once a month** (re-tested OK on 2026-10-01) and keep the off-PC copy (B3) — a backup that has never been restored isn't a backup.

### From system check 2, 2026-10-01 afternoon

14. **A second admin account** (OPEN-ISSUES #33). One person is a single point of failure for every setting and password reset.
15. **Make "Done" stick (#26).** The serving timer and Dashboard alert now show forgotten tickets; next steps, in order of effort: a short word with staff; a "still serving?" pop-up on the staff console after 30 min with *Done* / *Still with patient*; and an end-of-day list of "not marked done" per staff member in Reports.
16. **Smaller ad videos (#36):** 1080p H.264 at ~5–8 Mbit/s instead of 186–334 MB files — faster to start on the TVs, less network load, and small enough to back up.
17. **Small fixes for Claude, one sitting:** tests not writing the housekeeping log (#27), clean up old no-expiry sign-ins (#34), a Delete playlist button (#35).
18. **After-hours restart** to switch on daily logs (#37) and, at the same time, do the cold-start test with `tools/check-after-reboot.bat` and the BIOS power-on setting (#3).

## Suggested order

1. **This week:** B14 (second admin), B15 first step (talk to staff about Done), B18 (one after-hours restart covers #3 and #37), B1, B2, B3 and the B6 housekeeping. They're quick, mostly settings, and protect what's already running. (B11 today queries: done.)
2. **Soon after:** B17 (small fixes: #27, #34, #35), B16 (smaller ad videos), then B8 / B5 (scheduler checks with Telegram or email alerts; the Dashboard panel and serving timer, B9–B10, are done).
3. **Next:** ~~A1 Reports~~ (done 2026-10-01).
4. **Then:**
   - A2 QR tracking with wait estimate;
   - A3 and A4;
   - A5 and A6;
   - A7 opening hours / 24-hour departments, as soon as any department needs to run past midnight.
5. **When there's a quiet afternoon:** B4, production build and git.

## Progress

| Item | Status |
|---|---|
| Quick fixes (#11, #13/#32, #27, #28) | **Done 2026-10-01.** No duplicate "Came online"; nightly clean-up 00:10 (expired sign-ins, unused pairing codes, device Activity > 90 days); tests no longer write the live log; midnight close retried on failure, also scheduled 00:01, logged to `housekeeping-<date>.log`; daily main log (14 days) after the next app restart. 112 tests passing. |
| Design round 2 | **Done 2026-10-01.** Staff serving timer amber/red + Done reminder (B10); Reports compare with previous period + one sticky toolbar; Users clearer actions + "Deactivate instead" (#31); Departments waiting badges + 15 s refresh; slim device summary strip; loading placeholders. 108 tests passing. |
| Design round 1 (Dashboard + readability) | **Done 2026-10-01.** Dashboard "Needs attention" panel (devices down today, tickets serving >30 min, waiting with no open window) = first part of B9; chart + departments side by side; chart hours stretch, zero labels hidden; text greys raised to WCAG AA; keyboard focus outlines. 107 tests passing. |
| System check 2 (afternoon) | **Done 2026-10-01.** 6 new findings → OPEN-ISSUES #33–#38, #27 re-opened (tests still write the housekeeping log); recommendations B14–B18. Everything renders with no JS errors; 113 tests passing. |
| A1 Reports and daily history | **Done 2026-10-01.** Admin → Reports: Summary (range presets, department filter, 6 figures, per-day and per-hour charts, by department, by staff, CSV) and Daily history (every ticket with outcome, wait, service, window, staff; filter, search, CSV). Read straight from live data, no copies or deletes. Year of synthetic history: 0.74 s / 48 MB. 102 tests passing. |
| B11 "today" queries use indexes (#23) | **Done 2026-10-01.** Plain date ranges + `ticket_calls.created_at` index. Board call query 21.7 ms → 0.25 ms on a year of synthetic history; same results live. 98 tests passing. |
| System check (whole system) | **Done 2026-10-01.** 11 new findings → OPEN-ISSUES #22–#32 (+ cause of #11 found; #22 later marked "by design"); process recommendations → B8–B13 (B7 not wanted). No code changed. Restore re-tested OK. 95 tests passing. |
| Call to a place (no windows, e.g. ER) + Rooms | **Done 2026-10-01.** One choice, "Patients go to: Windows · Counters · Rooms · One place", in Add department and on the department page. Place name optional (≤40 chars). Board says/shows the place, one tile; staff work from "Station N". 91 tests passing. |
| Scheduled auto wake (from the WoL work) | **Done 2026-10-01.** Per device: drawer → PC & remote → Auto wake (time + days). New `scheduler` Docker service runs `AutoWaker` every minute. Shutdown stays manual. Live test: TV and kiosk woken by schedule at 09:11, both online by 09:12. Later: per-type defaults, holidays. 83 tests passing. |
| A5 Auto-close yesterday's open tickets | **Done 2026-10-01.** New status `expired`; first request after midnight closes earlier-day waiting/serving/skipped tickets once per day. Live: Sep 30's P-010 and R-019 expired at 08:31. 75 tests passing. |
