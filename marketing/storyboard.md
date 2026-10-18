# MMG Queue — marketing video

`mmg-queue-video.mp4` — 1920×1080, 30 fps, H.264 + AAC stereo, 76.8 s, captions with background music.
`mmg-queue-music.wav` — the soundtrack on its own.
It plays everywhere: Windows Media Player, Films & TV, VLC, PowerPoint, phones, Facebook and YouTube.

All screens are the real app with **demo data**: no real patient, staff or network details.
The screenshots were taken with the browser's API calls intercepted; no tickets or calls were created.
They are in `shots/`.

## Music

The soundtrack is an original piece, synthesized in code (`source/music.js`): no samples, no stock track, nothing to license.
It runs at 150 BPM, so every scene is exactly 4 bars and every cut lands on a bar line.
The chords are Am – F – C – G, with drums, pumping bass, pads and a plucked arpeggio that gets busier as the video goes on.
It follows the picture:
- a synth stab on each intro question
- a snare roll and riser into a drop (crash and sub boom) at the logo reveal
- a whoosh and cymbal on every cut
- a break before the outro, then a final hit, ringing out on C major into the fade

## Style

- **Intro:** kinetic questions pop on screen ("Long lines?", "Crowded lobby?", "Missed your number?", "Not anymore.").
  A flash reveals the logo with a burst, over a tilted 3D wall of screenshots.
- **Scenes:** each screenshot is a 3D card. It swings, rises or flies in, drifts at an angle, then flies out as the next arrives.
  A light sweep marks each cut, and a gloss shines across each card as it lands.
- **Badges:** feature badges pop in beside the card; the dashboard badges count up.
  Pulsing rings mark the key spot (button, ticket number, called number…).
- **Captions:** the words rise in one by one, and the last word is highlighted.
- **Background:** animated navy with drifting light and particles. A progress bar runs along the bottom.
- **Outro:** "Get your number. / Watch the screen. / We'll call you." over the 3D wall, then fade to black.

| Time | Screen | Tag | Caption | Subtitle | Badges |
|---|---|---|---|---|---|
| 0:00 | Intro | | Medical Mission Group Hospital | Queueing made simple | |
| 0:06 | `01-kiosk-welcome` | Self-service kiosk | Skip the line. Tap the kiosk. | Your queue number in seconds | Tap to start · Under a minute · 3 simple steps |
| 0:12 | `02-kiosk-type` | Priority lane | Seniors & PWD? Priority lane. | One tap to choose, no forms to fill | Senior Citizen · PWD · Served first, fairly |
| 0:19 | `03-kiosk-department` | Pick a department | Pick where you're going. | See how many are waiting, live | 8 departments · Live waiting count |
| 0:25 | `04-kiosk-ticket` | Your ticket | Your number. Printed. | Know exactly how many are ahead of you | R-024 · 3 ahead of you · Printed instantly |
| 0:32 | `05-board` | TV display board | Now calling: you. | Number and window on screen, announced aloud | Called aloud · Next in line on screen · Ads between calls |
| 0:38 | `06-staff` | Staff console | One tap. Next patient. | Fair order: a priority patient after every 2 regular | Call · Recall · Skip · Transfer departments · Serving timer |
| 0:44 | `07-dashboard` | Live dashboard | Every queue. One screen. | Waiting, served and open windows, live | Tickets today 58 · Waiting now 13 · Served 45 |
| 0:51 | `08-reports` | Reports | Waiting times you can measure. | Daily history by department and by staff | Avg wait −24% · Daily history · Export to CSV |
| 0:57 | `09-displays` | Displays | Every TV, under control. | Reload, identify and remote in from the admin | Remote reload · Live status · Remote control |
| 1:04 | `10-kiosks` | Kiosks | Ready before the doors open. | Auto wake each morning, alerts when offline | Auto wake 7:00 AM · Offline alerts · Printer status |
| 1:10 | Outro | | Get your number. Watch the screen. We'll call you. | MMG Hospital Queueing System | |

## How it was made

The video is a canvas + WebGL animation (`source/video_template.html`).
Headless Chrome renders it frame by frame and encodes the frames into MP4 (WebCodecs H.264 + mp4-muxer).
No software was installed.
To change a caption, badge or camera move, edit the `SCENES` list in `source/video_build.py`.
Then re-run `video_build.py` and `video_run.py record`.
