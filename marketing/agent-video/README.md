# VentaIQ AI Agent — product film (≈100 s, 16:9, 1920×1080, 30 fps)

A walkthrough of the new **AI Agent** for owners and teams: the Morning Edition, live thinking,
one lead at a time with a pre-call brief, Autopilot, smart reply drafts and product picks, a paper
slip read into a form, and the owner's tools (one-line commands, instructions with a voice note,
Agent Watch, team board, impact). It closes on *Off by default · switch on per member · Gemini
Flash-Lite, about ₹0.25 per chat turn*.

Built the same way as the launch film (`marketing/launch-video/`): **every product frame is a real
render of this repository's own web and phone code with a demo workspace**, then a deterministic
timeline adds cameras, crossfades, highlights, a cursor and captions. Nothing in the UI is redrawn.

## Deliverables (`output/`, not in git)

| File | Spec |
|---|---|
| `VentaIQ_AI_Agent_Demo_1080p.mp4` | H.264 High, 1920×1080, 30 fps, CRF 18, AAC 192 kbps, −16 LUFS, voiceover + soft music + UI sounds |
| `VentaIQ_AI_Agent_Demo_540p_preview.mp4` | 960×540 review copy |
| `VentaIQ_AI_Agent_contact_sheet.png` | one frame per beat (a small copy is in `docs/contact-sheet.jpg`) |
| `VentaIQ_AI_Agent_mix_-16LUFS.wav` | the final audio mix |

## How it is built

```
capture/media/     make_media.py — generated demo media: marble product photos, a handwritten packing slip, the owner's voice note
capture/web/       Playwright drives the real Next.js app (frontend/) against a fake API (fixtures.mjs) → assets/screens/web/*.png + boxes JSON
capture/mobile/    Flutter test harness renders the real AgentScreen (mobile/) with the same story → assets/screens/mobile/*.png
composition/       film.js — deterministic timeline: renderAt(t) poses every layer; it also exports the sound + VO cue sheet
audio/             vo_script.json + voiceover.py (macOS `say`, voice Rishi, en_IN) · score.py (soft bed, UI sounds, ducking, mix)
render/            render.mjs (stills / frames → ffmpeg) · encode.sh (deliverables, loudness) · contact_sheet.py
```

- **Demo data only.** `capture/web/fixtures.mjs` is a made-up marble & granite trader in Kishangarh
  ("Shree Marble House": owner Harshit, members Saurabh, Ankit, Neha; leads like *Sharma Builders,
  Jaipur*, *Rahul Verma*, three UAE buyers). No database is touched. Step labels are the backend's own
  English strings (`backend/src/modules/task-engine/i18n/messages.ts`); block shapes follow
  `docs/ai-agent/CONTRACT.md`.
- **Live thinking** is filmed for real: the capture answers `POST /assistant/chat/stream` from inside the
  page (a `fetch` shim in the test only) and pushes the SSE `step` / `message` events one at a time,
  screenshotting the app between events. Autopilot's `run-item` calls are held by the fake API and
  released one by one for the progress shots.
- **The slip flow** uses the real camera sheet: the capture puts `capture/media/out/packing-slip.jpg`
  into the sheet's file input, sends it, and the stream returns the filled form (3 rows).

### Re-render from scratch

```bash
# 0. once: frontend deps (frontend/node_modules), Playwright Chromium (or CHROMIUM_PATH=…/Google Chrome),
#    ffmpeg, a Python with numpy + pillow (e.g. python3 -m venv /tmp/v && /tmp/v/bin/pip install numpy pillow),
#    Flutter at ~/development/flutter/bin. Check memory first: memory_pressure | tail -1
cd marketing/agent-video
PY=/tmp/v/bin/python

# 1. demo media
$PY capture/media/make_media.py capture/media/out

# 2. web captures (fake API base; Playwright intercepts it). Stop the server afterwards.
(cd ../../frontend && NEXT_PUBLIC_API_URL=http://localhost:4199/api npx next dev --webpack -p 3100) &
node capture/web/capture.mjs            # or: node capture/web/capture.mjs think autopilot …
#    shots: edition think autopilot draft slip owner directives impact

# 3. phone captures (uses the app's own lockfile so versions match)
cd capture/mobile && node export-fixtures.mjs && cp ../../../../mobile/pubspec.lock . \
  && ~/development/flutter/bin/flutter pub get && TZ=Asia/Kolkata ~/development/flutter/bin/flutter test test/capture_test.dart \
  && mkdir -p ../../assets/screens/mobile && cp out/phone-*.png ../../assets/screens/mobile/ && cd ../..

# 4. cue sheet → voiceover → music + mix
node render/render.mjs cues audio/cues.json
python3 audio/voiceover.py lines        # synthesise each line (prints durations)
python3 audio/voiceover.py place audio/cues.json
$PY audio/score.py audio/cues.json audio/out

# 5. picture (≈15–25 min) → deliverables → contact sheet
node render/render.mjs video /tmp/agent-master.mkv --fps 30 --crf 12 --pix yuv420p --preset fast
render/encode.sh /tmp/agent-master.mkv output
node render/render.mjs stills "$($PY render/contact_sheet.py --times)" /tmp/agent-stills --scale 0.5 --jpg
$PY render/contact_sheet.py /tmp/agent-stills output/VentaIQ_AI_Agent_contact_sheet.png
# Scrub in a browser: serve marketing/ and open agent-video/composition/index.html?t=42 (or ?play)
```

If a VO line changes, re-run step 4 and check the printed durations: each line must end before the
next in-point in `composition/film.js` (search `vo(`), and captions are timed to the same table.

## Beat sheet and voiceover (Indian English, macOS `say -v Rishi`)

| s | Beat | On screen (real capture unless noted) | Voiceover |
|---|---|---|---|
| 0–6.2 | 1 Hook | The agent's orb (crop of the real hero) · **Your team's AI co-pilot.** · *It makes sure nothing is missed.* | Meet the VentaIQ AI Agent. Your team's co-pilot — it makes sure nothing is missed. |
| 6.2–23.2 | 2 Morning Edition | Web: hero + Focus strip → masthead → Harshit's instruction with voice note → Today's plan → Waiting for your reply + pulse → recap. Then the same edition on the phone. | Every morning, each member gets a ready-made Morning Edition — starting with the boss's instruction, and a voice note. / Then today's plan, the customers waiting for a reply, the day's pulse, and yesterday's recap. / The same page is waiting on the phone. |
| 23.2–30.4 | 3 Live thinking | "Who should I call first today?" → Thinking… ✓ → Picking your next lead… ✓ 5 found → Putting it together… → answer + lead card | Just ask — and watch it work, step by step. |
| 30.4–41.4 | 4 One lead at a time | Focus card *Lead 1 of 5*, **Hot** pill, "Why now" brief → Call popup with *Before you call* brief → **Call back later** tapped → **Call saved · follow-up tomorrow 11:00** | It works your leads one at a time, and tells you why this one, now. / Tap Call, read the brief, then tap how it went. Saved — with tomorrow's follow-up set. |
| 41.4–55.0 | 5 Autopilot | Hero **Autopilot** → plan with 7 items (2 Hinglish replies, 2 follow-ups, 2 calls, 1 reminder) → a draft opened → **Approve all (7)** → progress → 7 of 7 done + confetti | Or say: do my work. Autopilot prepares replies in the customer's own language, follow-ups, calls and reminders. / Check them, then approve all — with one tap. |
| 55.0–61.6 | 6 Replies & products | **Draft reply** for Rahul Verma (Hinglish draft) → "Send Rahul the white marble designs" → product picker with 3 marbles ticked | It drafts smart replies, and opens the product picker with the right designs already selected. |
| 61.6–68.4 | 7 Paper to form | Camera sheet with the slip photo → Reading the photo… 3 rows → filled *Packing entry* (party, PI, lot, 3 rows) → Submit + confetti | Photograph a paper slip, and the form fills itself — every row. Check it, and submit. |
| 68.4–90.8 | 8 Owner power | "Give the UAE leads to Ankit and tell him to call today" → confirm card with the 3 names → done chips · instructions page (voice notes, seen/done, Agent Watch settings) · Agent Watch: real urgent + critical Focus cards and a **designed** escalation ladder · Team yesterday board · Impact page | Owners just say it: give the UAE leads to Ankit, and tell him to call today. One confirm — done. / Give instructions with a voice note. See who saw them, and who finished. / Agent Watch keeps nudging: first a push, then an alarm, then the manager. / And the team board and impact page show what really changed. |
| 90.8–100.6 | 9 Close | **VentaIQ AI Agent** lockup · *Off by default* · *Switch on per member* · *Runs on Gemini Flash-Lite · about ₹0.25 per chat turn* | Off by default, switched on per member. Runs on Gemini Flash-Lite — about twenty-five paise per chat turn. / VentaIQ AI Agent. |

The ₹0.25 figure is the owner guide's ~$0.002–0.004 per chat turn (`docs/ai-agent/README.md`) at
≈₹84/$ (₹0.17–0.34).

## What is simulated rather than captured

- All data (people, leads, chats, numbers, products, the impact figures) is demo data; a
  *Demo workspace · sample data* chip stays on screen during the product beats.
- Product photos, the packing slip and the voice note are generated (`capture/media/make_media.py`).
- The agent's replies are fixtures, not live Gemini output; the UI that shows them is real.
- The Agent Watch **escalation ladder** (Heads-up → Push → Alarm → Manager) is a designed explainer
  built from CONTRACT §7; push notifications and alarms on a phone were not filmed. The Focus cards
  above it are real captures.
- Capture-only CSS: the urgent / critical Focus cards are forced visible (see "App issue" below).
- On the phone, the bottom of the screen (a test-environment note "Voice typing is not available on
  this phone") is cropped off, and the token fonts fall back to Roboto, as on a real device today.
- The cursor, click ripples and gold highlight boxes are overlays.

## App issue found while filming (not fixed here)

On the web agent screen, **urgent and critical Focus cards are invisible** (opacity 0): in
`frontend/src/components/assistant/assistant.css`, `.vq-focus__item[data-urgency='urgent'|'critical']`
sets `animation: vq-focus-pulse …`, which replaces the `vq-rise` entrance animation that fades the
card in, so the card never reaches opacity 1 — exactly the nudges that matter most. A fix is to run
both animations (`animation: vq-rise …, vq-focus-pulse …`) or put the pulse on a pseudo-element.
`capture/web/capture.mjs` (`FILM_FIX`) works around it for the film only.

## QA

- Frames reviewed at every beat (contact sheet) for legibility, overlaps and hand-offs; captions are
  ≥ 36 px body / 74 px headlines so they stay readable on a phone, and sit in title-safe margins.
- Each VO line ends before the next in-point; the music ducks ≈ 7 dB under the voice.
