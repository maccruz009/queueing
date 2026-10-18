# Claude Design prompt: Displays (TV fleet management)

Paste everything below the line into Claude Design, in the **MMG Queueing System** project.

---

Add a new **Displays** section to the existing **Admin Dashboard** (`Admin Dashboard.dc.html`) of the MMG Queueing System. Reuse the dashboard's existing shell, components and visual language exactly: the white 244px sidebar (76px icon-only below 900px), the page header with title, subtitle and date pill, white cards (radius 24, border `#E3EAF3`), pill toggles, segmented tabs, modals (radius 28, scrim `rgba(14,26,43,.45)`) and navy toasts. Add **Displays** to the sidebar nav between **Departments** and **Users** (Material Symbols Rounded icon `tv`, weight 300). High fidelity, same fidelity as the other files; put the logic in the `class Component` script with realistic sample data.

## Context

The hospital has several **TVs**, each driven by a **Windows 10 Pro mini PC** that runs the Display Board (`Display Board Compact.dc.html`) full screen in Chrome kiosk mode. Today each TV's settings live in its URL (`?dept=OPD&ads=…`), and IT has to walk to the TV to fix anything. The Displays page lets an admin **see, configure and control every TV from one place**:
- whether it's online;
- which departments it shows and which ads it plays;
- **wake** it with Wake-on-LAN;
- **reload** the board;
- **identify** which physical TV is which;
- **open a remote desktop** session through the hospital's self-hosted MeshCentral server, in a new tab.

## Data model (for sample data)

```
Display {
  id, name ("TV – OPD Lobby"), location ("Ground Floor, OPD waiting area"),
  departments: ['OPD'] | ['CSH','LAB'] | 'ALL',
  playlistId | null,
  adVolume 0–100 (default 80), adSound on/off, voiceRate 0.6–1.3 (default 0.9), repeatAnnouncement on/off,
  showAds on/off,
  pc: { hostname ("MMG-TV-OPD"), ip ("192.168.30.61"), mac ("3C:7C:3F:12:AB:9E"), meshNodeUrl | null },
  status: 'online' | 'offline' | 'waking' | 'no-sound' | 'stale',
  lastSeenAt, boardVersion, voiceName ("Microsoft Zira – English (United States)"),
  soundStarted: bool, currentCall ("R-012 → Window 2") | null, uptime
}
Playlist { id, name ("Default lobby loop"), items: [{ mediaId, seconds (images only) }] }
Media { id, name, type: 'video' | 'image', durationSec | null, sizeMB, thumbnail, uploadedAt }
```

Seed data: 5 displays.
- **TV – Information:** online, sound on.
- **TV – OPD Lobby:** online, sound on, currently flashing "R-012 → Window 2".
- **TV – Cashier & Lab** (CSH, LAB): online, **no sound**. "Start with sound" was never pressed after a reboot. Show a warning.
- **TV – Radiology:** offline, last seen "Yesterday, 6:02 PM".
- **TV – Main Lobby** (ALL): waking.

Seed media: `promo.mp4` (2:44, 322 MB), `clinic-hours.jpg`, `membership.mp4` (0:45), `flu-vaccine.png`, plus 2 playlists.

## Screens and states

**1. Displays list** (the main page). Title "Displays", subtitle "TV boards, ads and remote control".
- **Summary row** of 4 small KPI cards, in the same style as the dashboard KPIs: Online · Offline · Needs attention (no sound or stale) · Last check "just now".
- **Toolbar:** search (name, location, IP); a status filter as segmented tabs (All / Online / Offline / Attention); a secondary button "Wake all offline"; a primary button "Add display".
- **A responsive grid of display cards** (min 320px), each showing:
  - a thumbnail-like mini preview of what the board shows (department names and the current "Now calling" number, or a dark "Offline" placeholder with the last-seen time);
  - name, location, and department chips (blue `#EAF1FC/#1E63D6`);
  - a status pill:
    - online: green `#1FA463` dot, "Online";
    - offline: grey, "Offline · last seen 6:02 PM";
    - waking: blue, animated dots, "Waking…";
    - no sound: amber `#FFF1D6/#8A5A00`, "Sound off";
    - stale: amber, "Not responding";
  - small meta rows: IP · hostname, voice name, playlist name, uptime;
  - actions: **Wake** (only when offline), **Reload board**, **Identify**, **Remote desktop** (opens in a new tab; disabled with a tooltip if no MeshCentral link is set), and an overflow menu (Edit, Restart PC, Shut down PC, Remove).
- **Empty state** (no displays yet): an illustration using the `tv` icon, one line of copy, and "Add display".

**2. Display detail / edit** (a right-side drawer or a full modal, whichever fits the design system better). Tabs:
- **Board:**
  - name and location;
  - departments multi-select (checkbox chips, plus an "All departments" option);
  - voice rate slider with a "Test voice" button;
  - "Repeat each call" toggle;
  - a live preview of the board layout that updates as the settings change.
- **Ads:**
  - toggle "Show ads";
  - playlist picker;
  - ad volume slider (0–100) and an "Ad sound" toggle;
  - a note: "Ads are muted automatically while a number is being called."
- **PC & remote:**
  - hostname, IP and MAC address inputs, with validation and a MAC format hint;
  - MeshCentral device link (URL input);
  - read-only "Last seen", "Board version" and "Chrome launched with required flags ✓/✗";
  - a collapsible **Setup checklist** (items are checkable and saved per display):
    - Wake on LAN enabled in BIOS
    - "Restore on AC power loss" = On
    - NIC power options set
    - Fast Startup off
    - Sleep and display-off set to Never
    - Chrome kiosk shortcut installed
    - MeshCentral agent installed
- **Activity:** a timeline of the last 20 events (Came online, Went offline, Woken by Mac Cruz, Board reloaded, Settings changed, Sound started).
- **Footer:** Cancel / Save. Show a dirty-state indicator when there are unsaved changes.

**3. Media library** (a second tab on the Displays page: "Displays | Media & playlists").
- **Upload:** drag-and-drop area for images and videos, with an upload progress list. Show a warning chip on large videos ("322 MB · may load slowly on TVs").
- **Media grid:** thumbnail, name, type and duration, size, "Used in 2 playlists", delete (confirm if in use).
- **Playlists:** a list plus an editor.
  - Add media to a playlist and reorder items by drag handle.
  - Images get a per-item "seconds" input; videos show their duration.
  - Show the total loop length, and which displays use the playlist.

**4. Confirmations and feedback.**
- **Modals:**
  - Wake: "Wake TV – Radiology? The PC will start and open the board (about 1 minute)."
  - Restart PC and Shut down PC use danger styling. Shut down warns that WoL must work to bring it back.
  - Remove display.
  - Unsaved changes.
- **Toasts** (navy, bottom center):
  - "Wake signal sent to TV – Radiology";
  - "TV – OPD Lobby reloaded";
  - "Identifying TV – Cashier & Lab…";
  - "Settings saved. The board updates within a few seconds."
- **Waking flow:** the card shows "Waking…" with a subtle progress animation for up to about 90 s. It then turns Online, or "Didn't wake up — check WoL setup" with a link to the setup checklist.

**5. Board-side overlays** (small additions to `Display Board Compact.dc.html`, at 1920×1080):
- **Identify overlay:** a full-screen navy scrim with the display's name in very large type, its IP, and a 10-second countdown. Shown when the admin presses Identify.
- **Pairing screen:** shown when a board opens with no display assigned. It shows a large 6-character pairing code (e.g. "K7Q-4MD"), the text "Enter this code in Admin → Displays → Add display", and the PC's hostname. Style it like the existing "Start display board" overlay.
- **Sound warning** on the board footer when "Start with sound" hasn't been pressed: the existing footer's "Sound off" becomes an amber chip.

**6. Add display flow** (modal):
- **Step 1:** enter the pairing code shown on the TV, or choose "Add manually".
- **Step 2:** name, location and departments.
- **Step 3:** PC details (hostname, IP, MAC, MeshCentral link). The MAC is optional but required for Wake.

## Behaviour notes for the prototype

- **Statuses:** simulate them live. The "waking" display turns online after about 8 s, and a random online display occasionally blips to stale and back.
- **Remote desktop:** open `pc.meshNodeUrl` in a new tab. Explain in a tooltip that it views the same screen without logging the TV out.
- **Permissions:** only Admin sees the Displays page.
- **Relative times:** use "Today 7:02 AM", "Yesterday 6:02 PM" and "Never", the same as the Users page's last-login column.

## Deliverables

1. **The updated `Admin Dashboard.dc.html`**, with the Displays page, media library, all modals, the drawer and all states reachable from the sample data.
2. **The updated `Display Board Compact.dc.html`**, with the Identify overlay, the pairing screen and the sound-off chip (toggle them with props).
3. **A section in `design_handoff_mmg_queueing_system/README.md`** documenting:
   - the Displays screens;
   - the data model above;
   - the new real-time events (`display.heartbeat`, `display.command` with `reload | identify | settings`, `display.paired`);
   - the open questions.
