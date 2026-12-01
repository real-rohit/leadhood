# Shooting the Leadhood demo

A screen recording of the real app, cut together with the motion-graphic video in
`marketing/demo-video` (`out/leadhood-demo.mp4`). Aim for 2–3 minutes in total.

## The story in one line

"Find businesses ready to grow — and show them how." Every shot should prove one of these three:
1. it finds the right businesses (live Scrapingdog data),
2. it shows what each one should improve, with the proof,
3. it opens the conversation by offering that fix, and only after you approve it.

## Before you record

- **Run it locally** (`README.md` → Quick start). Start the backend with `NODE_USE_ENV_PROXY=1` only
  if your network needs a proxy.
- **Log in with a clean account:** `node --env-file=.env dist-tmp/src/scripts/leadhood-demo-account.js`
  in `backend` (prints the email and a one-time password).
- **Warm the cache:** run the three demo hunts once (`leadhood-demo-hunts.ts`), then pin them.
  For the take itself, either record live or set `LEADHOOD_DEMO_MODE=true` so nothing can fail on camera.
  Demo mode uses no Scrapingdog credits.
- **Screen setup:**
  - Browser at 1920×1080, zoom 110%, in light theme.
  - Hide the bookmarks bar and extensions, close other tabs, and turn on Do Not Disturb.
  - Use a clean cursor. A cursor-highlight tool helps.
- **Record** at 1080p 30 fps (OBS or Screen Studio), in one long take per scene. Cut later.

## Shot list (about 2:30)

| # | Time | Show | Say (or caption) |
|---|------|------|------------------|
| 1 | 0:00–0:15 | Motion video: hook scene | "Some businesses are ready to grow right now…" |
| 2 | 0:15–0:30 | Landing page, slow scroll to the live console | "Leadhood finds them, and shows them how." |
| 3 | 0:30–0:50 | Prospecting → New hunt; type *"Dental clinics in Pune with weak websites"* | "Tell it who you want to help, in plain words." |
| 4 | 0:50–1:20 | Hunt log streaming; hover a Scrapingdog badge | "The agent plans each search: Maps, Search, AI Mode, reviews, jobs, news." |
| 5 | 1:20–1:45 | Companies list; open the top hot one (score 43) | "Every point is a gap or a buying moment, linked to its source." |
| 6 | 1:45–2:05 | Research brief (gaps with sources) → opener; click **Approve** | "The opener offers a real fix. Nothing goes out until you approve it." |
| 7 | 2:05–2:20 | Usage tab (credits per endpoint, cache hits) and a monitor | "Every credit is counted, answers are cached, monitors keep watching." |
| 8 | 2:20–2:30 | Motion video: closing scene | "Leadhood. Built on Scrapingdog." |

## Tips that make it look best

- **Show the proof.** Click at least one signal and let its source page open. This is the moment judges remember.
- **Say "Scrapingdog" on screen and out loud.** Point at the API badges and the usage panel, because the prize is for the best use of its API.
- **Keep it quiet and slow.** Move the mouse deliberately and pause about 1 s after each click. Speed up the waiting parts of the hunt log 2–4×, but never the results.
- **Zoom in** to 150% in the editor on the score, the signal and the opener line, then zoom back out.
- **Audio:** re-use `public/music.m4a` under the screen parts at about −30 dB. Record your voice in a quiet room, about 15 cm from the microphone, or re-use the Gemini voice lines.
- **Captions:** burn in short captions. Many judges watch muted.
- **Finish on the GitHub link and the product name.** Keep it on screen for 3 s.
