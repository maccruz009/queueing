# MEDQ marketing video v2: storyboard (as rendered)

Output: `marketing/v2/medq-video.mp4` (1920x1080, 30 fps, H.264 + AAC, 93.7 s, ~72 MB; git-ignored). Also `medq-music.wav` (music alone) and `medq-narration-mix.wav` (final mix).
Spec: `docs/superpowers/specs/2026-10-20-medq-marketing-video-design.md`.

**Voice:** Microsoft neural `en-PH-RosaNeural` via edge-tts 7.3.1, rate +10% (the user picked Rosa on 2026-10-21; at the sample speed the video would have been ~108 s). Voice sits ~10 dB above the music; the music ducks 8 dB under speech.

| # | Scene | Time | Narration |
|---|---|---|---|
| 1 | intro | 0:00.0–0:10.1 | Every patient who walks into MMG Hospital wants to know one thing: when is it my turn? Since October seventeenth, MEDQ answers that. |
| 2 | kiosk | 0:10.1–0:22.4 | It starts at the kiosk. A few taps: patient type, department, and a numbered ticket prints in seconds. Seniors and PWDs go straight to the priority lane. |
| 3 | board | 0:22.4–0:34.6 | When it's their turn, the TV flashes their number, a chime sounds, and a clear voice calls them to the right window. Between calls, the screens carry the hospital's own announcements. |
| 4 | staff | 0:34.6–0:50.9 | Behind the counter, staff call the next patient with one tap, in a fair order. A small pop-out stays on top of their other work, and a gentle chime says someone new is waiting. Transfers keep the same number, and a wrong Done is fixed in two clicks. |
| 5 | insight | 0:50.9–1:04.4 | For management, every queue is live on one dashboard. Patient Flow shows the whole hospital moving in real time, and Reports measure waiting and service times by department and by staff, ready to export. |
| 6 | handsoff | 1:04.4–1:16.0 | And it runs itself. TVs and kiosks wake before the doors open and shut down at night, every device is monitored remotely, and at midnight every queue starts fresh. |
| 7 | results | 1:16.0–1:25.0 | On its very first day, MEDQ guided ninety-eight patients through two hundred fifteen queue visits, across five departments. |
| 8 | outro | 1:25.0–1:33.7 | Get your number. Watch the screen. We'll call you. MEDQ, live at MMG Hospital. |

## Honesty rules

- Screens show **demo data** only (a simulated hospital morning in the in-memory test DB: seeders' fake staff, 192.168.1.2x IPs). A "Screens show sample data" tag is on every scene that shows a screen.
- The only real figures are the day-one results for 2026-10-17, read from the live DB on 2026-10-20: 98 patients, 215 queue visits (98 new + 117 transfers), 5 departments, 12.9 min average wait. No before/after or improvement claims.
- No live system was touched: every API call during capture was answered from `marketing/v2/fixtures`; unknown routes and outside hosts were refused. Only the narration text went online (Microsoft speech service).

## How to re-render

From `marketing/v2/source/` (dev server not needed; Chrome must be installed):

- Change a scene: edit `template.html`, then `node build.mjs && node render.mjs stills` (8 PNGs in `../frames/`) or `node render.mjs at <seconds…>`.
- Final video: `node build.mjs && node render.mjs record` (~2.5 min CPU).
- Change a voice line: edit `lines.json`, `python narration.py lines en-PH-RosaNeural` (re-renders all 8 and `audio/timings.json`; scene timing follows), then build + record. `node --test timeline.test.mjs` / `python narration_test.py` check the timing rules (max 95 s).
- Re-capture screens: `node capture.mjs [scene…]` with the dev server on 127.0.0.1:5193 (fixtures from `fixtures/MarketingFixturesTest.php`, see the plan, Task 1).
