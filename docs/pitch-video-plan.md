# Leadhood: chaptered pitch video and deck

Two pieces that follow the same seven chapters, in the same order:

| | File | Source |
|---|---|---|
| Deck (14 slides, speaker notes) | [`docs/leadhood-deck.pptx`](leadhood-deck.pptx) | built with pptxgenjs, Leadhood theme (Bubbles, Bright Cyan, deep teal) |
| Video (1920×1080, 30 fps) | [`docs/media/leadhood-pitch.mp4`](media/leadhood-pitch.mp4) | Remotion composition `LeadhoodPitch` in `marketing/demo-video/src/pitch/` |

The 2-minute submission cut ([`demo-video-plan.md`](demo-video-plan.md)) stays as it is. The pitch
cut reuses its problem, solution and demo scenes and its voice lines, and adds a chapter card for
each chapter, a chapter label in the corner of every scene, and four new scenes.

## Chapters

| # | Chapter | Deck slides | Video scenes | Voice |
|---|---------|-------------|--------------|-------|
| 1 | **Problem statement** | 2 | card · 500 leads · hidden gaps · 15 clinics | "First, the problem." + s01–s03 |
| 2 | **Solution** | 3–4 | card · logo · how it works | "The solution." + s04–s05 |
| 3 | **API keys used** | 5–6 | card · **keys** (new) · 9 APIs | "The API keys we use." + *keys* + s12 |
| 4 | **Architecture** | 7–8 | card · **diagram** (new) · engineering | "The architecture." + *arch* + s13 |
| 5 | **Code structure** | 9 | card · **repo** (new) | "The code structure." + *code* |
| 6 | **Demo** | 10–12 | card · sign up + key · type a hunt · agent live · scores · brief · Android | "Now, a live demo." + s06–s11 |
| 7 | **Process** | 13 | card · **build steps** (new) | "And the process: how we built it." + *process* |
| | Close | 14 | links | s14 |

### New scenes

- **Keys** (`P03Keys`): the Scrapingdog key is typed as dots, *Test and save* is pressed, then three
  checks land: tested with `/account` (0 credits) before it is saved, every hunt spends your own
  credits, one key opens all 9 APIs. The optional AI key card shows the fallback order Claude →
  Gemini → fixed plan. Guardrail chips close it: never hard-coded or committed, never logged, never
  sent to the browser, cache key without the key, demo mode with no key.
- **Diagram** (`P04Arch`): the architecture from the README draws itself node by node (web and
  Android → NestJS API → HuntService → BullMQ → hunt agent → HuntToolbox → ScrapingdogClient →
  api.scrapingdog.com; signals and score → Postgres → live step log over SSE; monitor tick), then a
  request dot runs the whole path.
- **Repo** (`P05Code`): the repository tree types in and the prospecting paths light up, with the
  five files that matter beside it.
- **Build steps** (`P07Process`): a seven-step timeline (spec, standalone repo, docs first, agent and
  scoring, screens and Android, local-stack tests, Render deploy) and the checks run on every change.

## Sound

- Voice: Gemini TTS, voice *Charon*, as in the submission cut. New lines are in
  `marketing/demo-video/voice/make_voice_pitch.py` → `public/voice3/` and `src/voice3.json`.
- Music: `music/make_music.py` at the pitch's length → `public/music-pitch.m4a`, ducked under the voice.

## Render

```bash
cd marketing/demo-video
npm ci
npx remotion render LeadhoodPitch ../../docs/media/leadhood-pitch.mp4 --codec=h264 --crf=20
```
