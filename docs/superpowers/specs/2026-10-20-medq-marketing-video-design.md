# MEDQ marketing video (v2): design

Date: 2026-10-20 · Status: draft for the user's review

## Brief (agreed in chat)

- **For:** MMG Hospital management. **Goal:** they see what the hospital now has and the value it brings.
- **Length:** 90 s (upper end of the agreed 60–90 s, because all four feature groups were chosen). 1920×1080, 30 fps, MP4 (H.264 + AAC).
- **Story:** one patient's journey, then the payoff for management: kiosk → TV call → counter → management view → results.
- **Features:** fairness and priority, staff tools, management insight, hands-off operation (fast montage).
- **Look:** eye-catching motion graphics. Real MEDQ screens with demo data, made to feel interactive: an animated cursor clicks, screens react, a ticket prints, the TV flashes and chimes, numbers count up.
- **Narration:** English, warm and confident. Microsoft neural voice via `edge-tts`. The user picks from a female and a male sample. Word-by-word captions on screen.
- **Music:** original, composed in code (like `marketing/source/music.js`). Upbeat and inspiring, lowered under the voice, with accents on key moments.
- **Ending:** MEDQ logo, "Live at MMG Hospital since October 17, 2026", and real day-one results.

## Honesty rules

- **Demo data on screen.** Screens use invented numbers, names and IPs. No real patient, staff or network details.
- **Real figures only in factual claims.** The only real figures are the day-one results, read from the live database on 2026-10-20 (Oct 17):
  - 98 patients;
  - 215 queue visits (98 new + 117 transfers between departments);
  - 5 departments and 7 windows in use;
  - 12.9 min average wait (issued → called, over all queue visits).
- **No invented improvements.** No "−24%" or before/after claims, because there is no pre-MEDQ baseline.
- **Settings stated generically.** Times that change (wake 05:45, shutdown 19:00 today) are said as "before the doors open" and "at night". Priority 1 after every 2 regular is the live setting.

## Approach (option 1, chosen)

1. **Footage.** Real MEDQ pages run in a separate headless Chrome on the server PC (127.0.0.1:5193), with CDP `Fetch` interception answering every API call with demo JSON.
   - A recorder script drives each scene: it moves a drawn cursor along eased paths, clicks real buttons (against the simulated API) and captures frames at fixed virtual time steps. Frames are exact and not affected by CPU load.
   - Nothing reaches the live API, so no tickets, calls, board announcements or logins are created.
2. **Composite.** An extended `video_template.html` (canvas + WebGL, as in October) places each clip on a 3D card:
   - camera moves, light sweeps and gloss;
   - pop-in badges and pulsing rings on the key spot;
   - word-by-word captions synced to the narration;
   - an illustrated intro scene.
3. **Narration.** `edge-tts` renders the script one line per file and returns word timings. Scene lengths follow the voice: each scene lasts as long as its line plus a beat.
4. **Music.** `music.js` is extended to the new length and tempo. It lowers by about 8 dB while the voice speaks (sidechain ducking from the narration timings), with hits on the logo, the ticket print, the TV call and the results.
5. **Encode.** Headless Chrome WebCodecs + mp4-muxer as before (no ffmpeg install), mixing music and voice into AAC stereo.

**Where the files go:**
- New sources in `marketing/v2/source/`; output `marketing/v2/medq-video.mp4` plus `medq-music.wav` and `medq-narration.wav`.
- The October video stays untouched.
- `edge-tts` goes into a local `marketing/v2/source/pylib/` (not system-wide).
- The large outputs are git-ignored like before (`marketing/*.mp4` and `.wav` patterns extended to `marketing/**`).

**Running it:**
- Rendering takes a few minutes of CPU on the server PC. Run it outside busy clinic hours.
- Only the script text goes online (to Microsoft's speech service).

## Storyboard and narration script (224 words ≈ 90 s at 150 words/min)

| # | Time | Scene (what moves) | Narration |
|---|---|---|---|
| 1 | 0:00–0:07 | **Intro, illustrated.** A busy lobby in flat motion graphics: people pile up, question marks pop ("How long?", "Am I next?"). A swoosh brings the MEDQ logo; the crowd snaps into neat numbered rows. | "Every patient who walks into MMG Hospital wants to know one thing: when is it my turn? Since October seventeenth, MEDQ answers that." |
| 2 | 0:07–0:17 | **Kiosk.** The cursor taps *Get a number* → *Senior Citizen* (a priority badge glows) → *Laboratory* (live "4 waiting" count ticks). A ticket slides out of a drawn printer: **P-012**, "3 ahead of you". | "It starts at the kiosk. A few taps: patient type, department, and a numbered ticket prints in seconds. Seniors and PWDs go straight to the priority lane." |
| 3 | 0:17–0:27 | **TV board.** The board cycles an ad, then cuts to the call: **P-012 → Window 2** flashes, sound-wave rings pulse with the chime, and the "Next in line" list slides up. | "When it's their turn, the TV flashes their number, a chime sounds, and a clear voice calls them to the right window. Between calls, the screens carry the hospital's own announcements." |
| 4 | 0:27–0:43 | **Staff tools.** (a) Console: cursor clicks *Call next*; the serving timer starts. Badge: "1 priority after every 2 regular". (b) The console shrinks into the **pop-out**, floating over a spreadsheet; a new patient arrives, the taskbar button flashes, a chime toast pops up. (c) *Transfer* → *Cashier*: the ticket flies to the Cashier column, keeping **P-012**. (d) The Done tab: a number marked Done by mistake → *Transfer*, fixed. | "Behind the counter, staff call the next patient with one tap, in a fair order. A small pop-out stays on top of their other work, and a gentle chime says someone new is waiting. Transfers keep the same number, and a wrong Done is fixed in two clicks." |
| 5 | 0:43–0:58 | **Management insight.** Dashboard tiles count up (waiting, served, open windows). A whip-pan to **Patient Flow**: dots move through departments live. Then **Reports**: the wait-time chart draws itself, the cursor clicks *Export*, and a CSV icon flies out. | "For management, every queue is live on one dashboard. Patient Flow shows the whole hospital moving in real time, and Reports measure waiting and service times by department and by staff, ready to export." |
| 6 | 0:58–1:10 | **Hands-off montage.** Quick 2 s cuts: a TV and kiosk wake at sunrise (a sun icon, the screen fades in); the Displays page shows all devices green; an ad playlist scrolls; at night the devices power down (a moon icon); a midnight clock flips and counters reset to **001**. | "And it runs itself. TVs and kiosks wake before the doors open and shut down at night, every device is monitored remotely, and at midnight every queue starts fresh." |
| 7 | 1:10–1:22 | **Results.** Big counters on a 3D wall of screens: **98** patients · **215** queue visits · **5** departments · **12.9 min** average wait. Label: "Day one, October 17, 2026". | "On its very first day, MEDQ guided ninety-eight patients through two hundred fifteen queue visits, across five departments." |
| 8 | 1:22–1:30 | **Outro.** "Get your number. Watch the screen. We'll call you." The MEDQ logo burst, then "Live at MMG Hospital since October 17, 2026". Fade. | "Get your number. Watch the screen. We'll call you. MEDQ, live at MMG Hospital." |

The times are targets; the final timing follows the rendered narration (±5 s overall, capped at 95 s).

## Demo data

- The patient's number is **P-012** (senior, Laboratory → Cashier).
- Other numbers are R-0xx and P-0xx; the waiting counts are small and believable.
- Staff names are invented (for example "Ana R."), and IPs use 192.168.1.2x.
- Departments come from the live list (names only).

## Review steps (the user sees these before the final render)

1. **Voice samples:** two 10-second clips, one female and one male voice → the user picks.
2. **Preview stills:** one frame per scene (8 PNGs) → the user approves the look.
3. **Final video:** `marketing/v2/medq-video.mp4`. Revisions are re-renders of single scenes or lines.

## Out of scope

- Real camera footage.
- Filipino/Taglish versions.
- A 30-second teaser. It can be cut from the same project later if wanted.
