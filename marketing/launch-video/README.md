# VentaIQ — launch film (20 s, 16:9, 1920×1080)

A product-led launch film for **VentaIQ — Agentic CRM**. It follows one real conversation
through the real product: a 10:14 PM enquiry, an instant AI reply, a context-aware reply, an AI
summary with buying signals and the next stage, a follow-up the AI will send, and the same thread
on the agent's phone the next morning. It closes on the lockup and *Start at ventaiq.si*.

> **How the product footage was made.** No screenshots were supplied, and the live site was blocked
> from this build environment. So every product frame is a **real render of this repository's own
> web and mobile code** with a demo workspace. Nothing is redrawn or mocked up. Details, and how to
> swap in live captures, are in [`docs/ASSET_INVENTORY.md`](docs/ASSET_INVENTORY.md).

## Deliverables — R2, listed in `output/MANIFEST.json`

The rendered files are too large for git, so they live in the public R2 bucket (product media
bucket, `marketing/launch-video/` prefix). `output/MANIFEST.json` lists each file's public URL,
size and SHA-256; download from there. `output/*.mp4` and `*.flac` are ignored by git.
Until the first `node render/publish.mjs` run writes that manifest, the current Ivory Crest render
is in git history: `git checkout 85db374 -- marketing/launch-video/output`, then publish.
The homepage's own 720p film and poster are small and stay in `frontend/public/marketing/`.

| File | Size | Spec | Use |
|---|---|---|---|
| `VentaIQ_Launch_1080p60_Master.mp4` | 38 MB | H.264 High, 1920×1080, 60 fps, CRF 12 (~16.5 Mbps), AAC 320 kbps | High-quality master (with sound) |
| `VentaIQ_Launch_1080p60_Web.mp4` | 8.7 MB | H.264 High, 1920×1080, 60 fps, CRF 19 (≤ 14 Mbps), AAC 256 kbps, fast-start | Website, YouTube, LinkedIn, X, presentations (with sound) |
| `VentaIQ_Launch_1080p60_Web_NoSound.mp4` | 8.1 MB | Same picture, no audio track | Autoplaying website hero, silent loops |
| `VentaIQ_Launch_1080p60_Web_Voiceover.mp4` | 8.7 MB | Same picture, VO mix | Optional voiceover version ([script & timing](docs/VOICEOVER.md)) |
| `preview/VentaIQ_Launch_preview_540p30.mp4` | 1.7 MB | 960×540, 30 fps | Quick review link |
| `audio/*.flac` | 14 MB | 48 kHz / 24-bit stems: `music`, `sfx`, `vo`, plus normalised `mix` and `mix_voiceover` | Re-editing, cut-downs, re-recording VO |

All mixes with sound: **−14 LUFS integrated, true peak ≤ −1.4 dBFS** (measured after AAC encoding).
Every file is exactly 20.0 s.

Supporting documents:

- [`docs/CREATIVE_DIRECTIONS.md`](docs/CREATIVE_DIRECTIONS.md): the three directions explored, why
  *Conversation-to-action* won, and the beat sheet.
- [`docs/contact-sheet/contact-sheet.png`](docs/contact-sheet/contact-sheet.png): one frame per beat,
  scored 1–10 on six criteria, v1 → v2. The three lowest frames were fixed before the full render.
- [`docs/ASSET_INVENTORY.md`](docs/ASSET_INVENTORY.md): every asset with type, product area, usage
  and limitations.
- [`docs/CREDITS_AND_USAGE.md`](docs/CREDITS_AND_USAGE.md): the final list of fonts, logos,
  screenshots, store badges and audio used.
- [`docs/VOICEOVER.md`](docs/VOICEOVER.md): VO lines, in-points and mix notes.

## Structure (120 BPM, 1 bar = 2 s)

| s | Beat | On screen |
|---|---|---|
| 0–2 | Problem | **Sales shouldn't feel scattered.** over drifting real inbox rows and chat bubbles |
| 2–5 | Product | Noise collapses to a gold line, rows snap into the real inbox, panes assemble, the AI panel switches on. **Meet VentaIQ.** → **Your Agentic CRM.** |
| 5–6.6 | 01 | **Respond with context.** AI auto-reply, then a reply that uses the customer's own details |
| 6.6–10.65 | 02 | **Automate the next move.** Real *Next Follow up* modal: notes and plan typed at a readable pace → *Save follow-up* → real success toasts |
| 10.65–12.8 | 03 | **Turn conversations into action.** AI summary, *Hot · 72* buying signals, *Moves to Qualified automatically* |
| 12.8–15.4 | Ecosystem | **Web. Mobile. Always in sync.** The same thread on the web app and on Priyanka's phone |
| 15.4–20 | Lockup | **Sell smarter with VentaIQ.** · *Your Agentic CRM for conversations, automation and growth.* · *Available on Web, Google Play and App Store* · **Start at ventaiq.si** |

## How it is built

```
capture/web/       Playwright drives the real Next.js frontend (frontend/) with demo API fixtures → assets/screens/web/*.png + geometry JSON
capture/mobile/    Flutter test harness renders the real mobile widgets (mobile/) with the same fixtures → assets/screens/mobile/*.png
capture/brand/     Transparent cut-out of the real logo mark
composition/       film.js — a deterministic timeline: renderAt(t) poses every layer; it also exports the sound cue sheet
render/            render.mjs (stills / frames → ffmpeg), contact_sheet.py, encode.sh (deliverables + loudness)
audio/             score.py — original music + sound design from the cue sheet; voiceover.py — optional TTS VO
```

Picture and sound share one source of truth: every click, pop, whoosh and type hit is a cue that
`film.js` registers next to the animation that causes it. `render.mjs cues` exports the cues, and
`score.py` builds the soundtrack from them.

### Re-render from scratch

```bash
# 0. once: frontend deps (cd frontend && npm ci), Playwright's Chromium (cd frontend && npx playwright install chromium),
#    ffmpeg, Python with pillow + numpy, and a Flutter SDK ≥ 3.44 on PATH.
#    Set CHROMIUM_PATH to use a different Chromium build.
# 1. web captures (needs the dev server: cd frontend && npx next dev -p 3100; add --webpack in a git worktree)
DPR=2 node marketing/launch-video/capture/web/capture.mjs
# 2. mobile captures
cd marketing/launch-video/capture/mobile && node export-fixtures.mjs && flutter pub get \
  && TZ=Asia/Kolkata flutter test test/capture_test.dart && cp out/mobile-*.png ../../assets/screens/mobile/ && cd -
# 3. cue sheet → soundtrack (→ optional VO, in a venv with kokoro-onnx)
cd marketing/launch-video
node render/render.mjs cues audio/cues.json
python3 audio/score.py audio/cues.json audio/out
#   <venv>/bin/python audio/voiceover.py kokoro-v1.0.onnx voices-v1.0.bin audio/out/vo.wav && python3 audio/score.py audio/cues.json audio/out
# 4. picture (≈17 min at 1080p60) → deliverables
node render/render.mjs video /tmp/master.mkv --fps 60 --crf 6 --pix yuv444p
render/encode.sh /tmp/master.mkv output
node render/publish.mjs   # upload output/ to R2 and rewrite output/MANIFEST.json (commit the manifest)
# Scrub in a browser: serve this folder and open composition/index.html?t=7.8 (or ?play)
# 5. homepage assets (frontend/public/marketing): product crops, the 720p film and its poster
python3 marketing/site-redesign/tools/make_assets.py
# (no local render? download VentaIQ_Launch_1080p60_Web.mp4 from its MANIFEST.json URL into output/ first)
ffmpeg -y -i marketing/launch-video/output/VentaIQ_Launch_1080p60_Web.mp4 -vf "scale=1280:720:flags=lanczos,fps=30" \
  -c:v libx264 -profile:v high -pix_fmt yuv420p -crf 26 -preset slow -movflags +faststart -c:a aac -b:a 128k \
  frontend/public/marketing/ventaiq-film-720p.mp4
ffmpeg -y -ss 4.6 -i marketing/launch-video/output/VentaIQ_Launch_1080p60_Web.mp4 -frames:v 1 \
  -vf scale=1280:720:flags=lanczos -q:v 3 frontend/public/marketing/ventaiq-film-poster.jpg
```

The film uses the Ivory Crest palette (logo navy + gold) from `design/tokens.json` (copied into `composition/film.css`
and the canvas colors in `film.js`), with Fraunces headings and Inter body text (`assets/fonts`, OFL).
If the app's colors change, recapture (steps 1–2) and re-render; if the brand palette changes, update
`film.css` / `film.js` to match.

If a homepage crop shifts after an app layout change, fix the capture, not the crop: the
`inbox-overview-ai`, `chat-autoreply-ai` and `inbox-overview-nav` shots scroll a panel so the fixed
rects in `make_assets.py` and the ring numbers in `frontend/src/components/marketing/crops.ts` stay valid.

## QA

- **Desktop:** full-resolution frame review at every beat (see contact sheet), plus filmstrips across
  every transition at 30 fps, to check type hand-offs, pane separation and toast timing. Frames pulled
  from the encoded web file confirm the *Save follow-up* press and ripple land on the 7.88 s
  click sound, with no banding on the end card.
- **Mobile-sized playback:** key frames downscaled to 390 px wide (a phone in portrait). Headlines,
  feature labels, the end-card lines and the URL stay legible. Dense product UI is read from the
  zoomed feature shots, not the wide shots.
- **Safe areas:** all type sits inside 16:9 title-safe (≥ 96 px from the sides, ≥ 54 px from top/bottom).
- **Audio:** −14 LUFS integrated, true peak ≤ −1.4 dBFS after encoding. Product sounds sit 1–7 dB over the music at their
  moments, and the voice sits 8–14 dB over the bed in the VO version (measured).

## Open items

1. **Live captures:** to film the production app instead of a local render, allow the live site (`ventaiq.si`)
   in the environment's network settings, or supply staging screenshots. Then re-run the capture
   scripts against it and re-render.
2. **Google Play badge:** add the official badge as `assets/badges/google-play-badge.png`. The
   Apple badge is already in `assets/badges/`, and the end card switches to showing both.
3. **App Store link:** not present in the repo (bundle id `com.aicrm.aicrmMobile`). The Play link is
   `https://play.google.com/store/apps/details?id=com.aicrm.aicrm_mobile`.
4. **Human VO:** the VO version uses a TTS voice. Re-record to the same in-points for broadcast.
