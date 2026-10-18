# Kiosk management: design

**Date:** 2026-09-30 · **Status:** approved in chat, awaiting spec review · **Approach:** A (reuse the display system with a `kind` column)

## Goal

1. A kiosk PC starts the kiosk page by itself at sign-in (launcher script plus a Startup shortcut).
2. Kiosks get the same management as TV displays, on their own **Admin → Kiosks** page:
   - pairing and status,
   - settings from Admin,
   - remote control (Reload, Identify, Wake, MeshCentral Remote / Restart / Shut down),
   - a printer status indicator.

## Non-goals

- Reading the printer's real state (paper, errors). Browsers can't. "Printer status" means print *reports* from the kiosk (see §4).
- Changing the plain `/kiosk` URL mode. It keeps working unchanged, so the kiosk in use today doesn't break.
- Renaming the `displays` tables or code to "devices".

## 1. Data (migration `2026_10_01_000001_add_kiosks_to_displays`, additive only)

| Table | Change |
|---|---|
| `displays` | `kind` enum(`display`,`kiosk`), default `display`, indexed. Existing rows stay displays. |
| `displays` | `kiosk_settings` JSON, nullable: `{ "print": bool, "return_sec": int 5–60, "show_ahead": bool }`. Defaults `{print: true, return_sec: 15, show_ahead: true}`. |
| `displays` | `last_print_at` timestamp, nullable. |
| `display_pairings` | `kind` enum(`display`,`kiosk`), default `display`. |
| `tickets` | `kiosk_id` nullable FK → `displays.id`, `nullOnDelete`, indexed. |

- A kiosk's offered departments reuse `displays.departments` (`["OPD","CSH"]` or `"ALL"`).
- TV-only columns (playlist, ads, voice) are left at their defaults on kiosk rows and never shown.
- **Checklist:** kiosks use `Display::CHECKLIST` plus `printer` ("Default printer is the ticket printer; test print done").

## 2. Kiosk page `/kiosk`: three modes

Mode is chosen at load, like the board (`storedToken` key `mmg-kiosk-token`, separate from the board's):

| Mode | When | Behaviour |
|---|---|---|
| **Managed** | a kiosk token is stored | Heartbeat every 5 s: `POST /api/device/heartbeat` with `X-Display-Token`. Applies `settings`: departments filter, print, return seconds, show ahead. Runs commands: `reload`, `identify` (overlay with name + IP, auto-close). Sends the token when issuing tickets. 401 on heartbeat → token cleared → pairing screen. |
| **Pairing** | `?pair=1`, or a 401 while managed | `POST /api/device/pair` with `kind: "kiosk"`, `hostname`, `ip`, `mac`. Shows the code, polls until claimed, stores the token, switches to managed. `?pair=1` is removed from the address after use. |
| **URL** | no token and no `?pair=1` | Exactly as today: `?return=`, `?print=`, `?ahead=`. |

- **Launcher params** `?host=&ip=&mac=&launcher=1` are reported in pairing and heartbeat. `launcher=1` sets `chrome_flags = true` (the launcher always passes `--kiosk-printing`).
- **Print reporting:** after `window.print()`, the `afterprint` event marks that ticket as printed. The next heartbeat sends `printed_ticket_ids: [..]`, and the server sets `last_print_at`. Nothing is sent when printing is off.
- **Pairing screen and Identify overlay:** reuse the board's look (same component style), sized for the kiosk.
- The admin session in the same browser is never touched: `/device/*` is already excluded in `api.js`.

## 3. Backend

**Device endpoints (existing, now kind-aware)**
- `POST /api/device/pair`: accepts `kind` (default `display`), stored on the pairing.
- `POST /api/device/heartbeat`:
  - kiosk heartbeats may send `printed_ticket_ids` (int[], max 50). Only this kiosk's tickets count, and the latest print time goes to `last_print_at`.
  - Response `settings` depends on kind. Kiosk: `{ departments, print, return_sec, show_ahead }`.
- The `sound_started` field isn't required from kiosks.

**Kiosk tickets**
- `POST /api/kiosk/tickets`: optional `X-Display-Token`.
  - If it matches a **kiosk**: the department must be in its `departments` (else 422 "This kiosk doesn't offer that department.") and `tickets.kiosk_id` is set.
  - An unknown or invalid token → treated as URL mode (no kiosk_id). The kiosk must never dead-end.
- `GET /api/kiosk/departments`: unchanged. The managed kiosk filters client-side, and the server enforces on issue.

**Admin (reuse `DisplayController`, routes unchanged)**
- `GET /api/displays?kind=display|kiosk`: default `display`, so the existing Displays page is unchanged.
- `POST /api/displays`:
  - requires `kind`, and the pairing code must be of the same kind (else 422 "That code is for a TV display / kiosk.");
  - kiosk validation: `name`, `departments`, `kiosk_settings.*`, PC fields. TV-only fields are ignored.
- `PATCH /api/displays/{id}`: validation by the row's kind. Kiosk setting changes bump `settings_version`.
- `POST /api/displays/{id}/pair` (Pair again): the code must match the row's kind.
- `POST /api/displays/wake-offline?kind=`: wakes only that kind.
- **Present (kiosk extras):** `kind`, `kiosk_settings`, `tickets_today` (count by `kiosk_id`, today), `last_print_at`, `attention` (list of reasons, below).

**Status**
- `Display::status()`: kiosks never return `no-sound`. Heard means `online`.
- Thresholds are unchanged: stale 30 s, offline 120 s, wake window 90 s.
- `DisplayMonitor` logs the same events, minus the sound ones for kiosks.

## 4. Printer status and "Needs attention" (kiosks)

`attention` reasons, computed on present:

| Reason | Rule |
|---|---|
| `launcher` | `print` on and `chrome_flags` false while live. Text: "Not started by the launcher: printing will show a dialog." |
| `print` | `print` on, the kiosk's latest ticket is older than 60 s, and `last_print_at` is null or earlier than that ticket's `issued_at`. Text: "Last ticket may not have printed." |
| `stale` / `failed` | as for displays |

- The **Attention** filter counts kiosks with any reason.
- **Card line:** "Printing on · 12 tickets today · last printed 10:42", or "Printing off".

## 5. Admin UI: **Kiosks** page

- **Sidebar:** "Kiosks" (icon `point_of_sale`), after Displays. Route `/kiosks`, admin only.
- **`KiosksPage.jsx`:** the same structure as `DisplaysPage` (tiles, filters, grid, empty state).
  - **Card:** status chip, departments, the printing line, IP · host, uptime, attention banner.
  - **Actions:** Reload, Identify, Remote, and a ⋮ menu (Edit, Restart PC, Shut down PC, Remove). **Wake** replaces the actions when offline.
- **`KioskDrawer.jsx`, three tabs:**
  - **Kiosk:** name, location, departments (the `DeptChips` from `DisplayDrawer`), Print tickets toggle, Return to start (5–60 s), Show "Ahead of you" toggle, plus a small preview of the kiosk welcome screen.
  - **PC & remote:** the same fields and Pair again as displays, and the checklist with `printer`.
  - **Activity.**
- **`AddKioskModal.jsx`:** the 3-step flow (code → kiosk settings → PC details) with kind `kiosk`.
- **Shared code:** reuse `util.js`, `ConfirmModal`, the status helpers and the MeshCentral link help. Small shared pieces may move to `components/devices/` if that's cleaner. No behaviour change for Displays.

## 6. Launcher: `tools/kiosk-launcher/start-kiosk.bat`

- A copy of `start-board.bat`, with these changes:
  - URL `http://%SERVER%:5193/kiosk?launcher=1&host=%COMPUTERNAME%&ip=%IP%&mac=%MAC%`, plus `&pair=1` when run as `start-kiosk.bat pair`;
  - profile `%LOCALAPPDATA%\MMGKiosk`;
  - Chrome flags `--kiosk --kiosk-printing --disable-pinch --overscroll-history-navigation=0 --noerrdialogs --disable-session-crashed-bubble --disable-infobars --no-first-run --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows`.
- **README kiosk PC checklist:**
  - shortcut in `shell:startup`,
  - ticket printer as the Windows default printer, with a test print,
  - Windows sleep, screen-off and screensaver off,
  - automatic sign-in (`netplwiz`),
  - BIOS power-on after power loss, Wake-on-LAN,
  - MeshCentral agent.

## 7. Testing

**Backend feature tests** (`tests/Feature/KioskDeviceTest.php`):
1. A kiosk pairing code can't be claimed by Add display (and the reverse), and Pair again checks the kind.
2. The heartbeat returns kiosk settings, a settings change bumps the version, and no `no-sound` state appears for kiosks.
3. A managed ticket gets `kiosk_id`; a department not offered → 422; a bad token → still issued, without `kiosk_id`.
4. `printed_ticket_ids` updates `last_print_at`, and another kiosk's ticket id is ignored.
5. The `attention` reasons: `launcher`, and `print` after 60 s without a print report.
6. `GET /displays` lists only displays and `?kind=kiosk` only kiosks; wake-offline is scoped by kind.
7. Existing Display tests keep passing unchanged.

**Browser (QA fixtures, deleted afterwards):**
- pair a kiosk through `/kiosk?pair=1&launcher=1…`;
- see it Online in Admin → Kiosks;
- change departments and see the kiosk update;
- Identify, Reload;
- issue a ticket and check "tickets today" plus the print line (in automation, `window.print` is stubbed and `afterprint` fired by hand);
- Remove → pairing screen.
- Check that plain `/kiosk` still works as before.

## 8. Rollout on the live system

1. `bash tools/backup/backup.sh`
2. `php artisan migrate --force` (additive columns; the existing TV row gets `kind = display`).
3. Frontend changes go live through Vite.
4. The existing kiosk at `/kiosk` keeps working. To manage it: run `start-kiosk.bat pair` on the kiosk PC, add it in Admin → Kiosks, and move the Startup shortcut.
