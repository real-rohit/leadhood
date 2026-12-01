# Video Studio: skills, reference videos and the comment → re-process loop (research)

Research date: 2026-11-12. Stars, license and last push come from the GitHub API on that day;
npm versions come from `npm view`. This adds to `libraries-research.md` (render, captions,
recorder, AI post-production). Read that first; it still holds.

## 0. What the best products do today (and the gap we fill)

| Product | What it does well | What it lacks for our users |
|---|---|---|
| CapCut | Timeline, trendy captions, templates, AI cutouts | No shared review loop; you fix every comment by hand |
| Descript | Edit by editing the transcript; comments pinned to the exact word and time | Not built for AI B-roll, Flow/Veo scenes or business brand rules |
| Frame.io | Frame-accurate comments, drawing on the frame, versions, side-by-side compare | A review tool only: no AI that acts on the comments |
| invideo / Vizard / ReelMimic | "Match the edit of this reference video" | Closed, generic, no CRM, no skill files, no brand assets |
| OpenVids (Apache-2.0) | Every agent result lands as a reviewable change on a real timeline | Desktop app, early (43 stars) |

**Our gap:** nobody joins the following in one place:
1. A reusable **skill** (house rules + prompt templates + brand assets).
2. A **reference video** whose style is copied.
3. Frame.io-style **comments** that an **AI turns into edits**, renders again and saves as a new version, until the user approves.
4. MCP, so the owner's own AI can do the same.

## 1. Skills (video-type packs)

**Format:** use the Claude skill layout the owner already uses (`VentaIQ-Flow-Reel-Skill.zip`):
- `SKILL.md` with `name` / `description` frontmatter
- extra `.txt` / `.md` files (prompt templates, team workflow)
- `assets/` holding the real logo and app screenshots

Fixed sections to pull out when we parse (with free text as the fallback):

| Section | Example from the owner's skill | Used by |
|---|---|---|
| Output steps | 9 steps: variety pick → trim list → script → beat sheet → Flow prompts → assembly → caption → QA → cost log | Planner order |
| Prompt templates with `[SLOTS]` | `=== A. STUDIO BACKGROUND ===`, `B. 3D CUTAWAY CLIP`, `C. LOGO REVEAL (Frames to video)` | Per-scene Flow / Veo prompts |
| Brand rules | "Use only the real logo; never generate logo/text/numbers/dashboards with AI" | Hard guard on every AI prompt + QA |
| Layout rules | Hook in 3 s, cards only in the lower third, nothing in the bottom 220 px, end card 3 s | Timeline builder + QA |
| QA checklist | No halo on face, logo never cut, ≥2 app screenshots, 1080×1920 30 fps | Final AI QA (ticks and crosses) |
| Variety rules | "Different theme, colours, caption style, music from the last reel" | Variety memory per skill |
| Assets | `ventaiq-mark.png`, `app-inbox.png` … | Logo reveal start frame, screenshot cards |

**Safe zip import:**
- Parse on the server with a streaming unzip. `yauzl` (MIT) is common; check whether the repo already has a zip library.
- Limits: total ≤ 25 MB, ≤ 60 files, text file ≤ 200 KB.
- Reject `..`, absolute paths and symlinks.
- Keep only `.md` `.txt` `.json` `.png` `.jpg` `.webp` `.svg` (sanitise SVG or turn it into PNG).
- Never run anything.

**Skill sources to learn from (ideas and prompts only):**
- `social-media-skills:*` (installed here): `reels-script`, `hook-writer`, `talking-head-and-piece-to-camera`, `veo-3`, `platform-specs-and-validation`. Good starter skills.
- `kurbaitaev/ghost-editor` (MIT, 431 stars): talking-head take to finished reel.
- HyperFrames skills (Apache-2.0, 83k stars): composition rules and ~450 blocks.

## 2. Reference videos ("make it like this")

Do not ask the AI to "copy this video". Pull out numbers in code and let the AI read the meaning;
store both in one **style profile**.

| Signal | Tool | Notes |
|---|---|---|
| Cuts / shot lengths | ffmpeg `select='gt(scene,0.3)'` (already in the stack) | Cheap on CPU. PySceneDetect (BSD-3, 5.4k) is better, but it is Python. TransNetV2 (MIT) is the most accurate (F1 ≈ 0.81 vs 0.76 in a 2026 benchmark), but it wants a GPU, so it can come later on a worker box. |
| Pacing | From the cut list: average/median shot length, cuts per 10 s, how fast the first 3 s are | Short references with few cuts give weak numbers: say so on the card |
| Silence / loudness | ffmpeg `silencedetect`, `ebur128` | Already used |
| Music beat / BPM | **`@audio/beat` 3.1.0 (MIT)**: onsets + tempo + beat tracking; `web-audio-beat-detector` (MIT) as plan B | Lets cuts snap to beats. **Avoid essentia.js (AGPL)** and aubio (GPL). |
| Meaning: hook type, structure beats, caption look (place, words/line, colours, animation), transitions, face vs B-roll ratio, text cards, CTA, camera moves | **Gemini watches → Claude decides** (see "Who does what" below) | Gemini sees motion and audio; Claude turns the notes into the style profile |
| On-screen text | Gemini notes + Claude on key frames | No separate OCR needed |
| Spoken words | The studio's existing transcript step (`studio-transcribe.service.ts`) | Audio only; Claude reads the transcript text with word times |

### Who does what (owner rule 2026-11-12: each model does what it is best at)

| Job | Best tool | Why |
|---|---|---|
| **Watching** a reference or our own render: motion, camera moves, timing, audio, music mood, spoken words with times | **Gemini** (native video + audio input, timestamps; raise fps for fast reels) | Claude takes images only (no video or audio), so Gemini sees what Claude can't |
| Exact numbers: cuts, shot lengths, silence, loudness, beats | **ffmpeg + `@audio/beat`** in code | Free, exact, checks the models' times |
| **Thinking and deciding:** style profile from Gemini's notes + numbers + key frames, script, scene plan, applying skill rules, comments → edit ops, the critic's "is this comment fixed?", QA judgment, product-honesty check | **Claude** (`claude-opus-5-5` by default; Haiku for small text) | Best reasoning, follows long skill rules, strict JSON. Gets key frames / contact sheets as images when it must see something itself |
| **Making clips** from prompts and ingredients (product photo, logo start frame) | **Google Flow** (member's Chrome, 0 VentaIQ credits) → **Veo 3.1** API as paid fallback | Best video generation |
| **Making / editing stills** (room with the product, studio background, thumbnails) | **Nano Banana** (Gemini image) | Best image edit with a reference photo |
| Voice | Own take / ElevenLabs | As today |

Flow of a reference analysis:
1. ffmpeg numbers
2. Gemini watches and writes timed notes in a fixed JSON
3. Claude reads the notes, numbers, transcript and ~8 key frames, then writes the style profile and checks every time against the shot list

Each review round uses the same split: Gemini watches the new render, and Claude decides.

**Models:** each of these is a dropdown in Studio settings, following the per-service model
settings (`get_ai_model_settings`). If an org has no Gemini key, Claude works from frames alone
(contact sheets with MM:SS labels; ~1,300 visual tokens per 1000×1000 image, so a 60 s reel is
about $0.12 on Opus 5.5).

**Rule:** the planner follows pacing, structure and look only. It never copies the reference's
people, logos, words or footage. Show this on the card.

Projects to read (ideas only, all small):
- `CarlAmine/AI_Editor` (MIT): reference + clips → JSON edit plan
- `dvschultz/algorithmic-filmmaking` (MIT): shot types, pacing metrics, Gemini camera-move detection
- `eluo28/reflect` (no license, so read only): style extractor that exports `.otio`

## 3. Timeline editor (pro look)

| Pick | Version · license | Why |
|---|---|---|
| **`@xzdarcy/react-timeline-editor`** | 1.0.0 · MIT | Rows, drag/resize, cursor, scale. Build our tracks on it |
| **`wavesurfer.js`** | BSD-3, 10.5k | Voice and music waveform, silence regions |
| **`@hyperframes/player`** | 0.9.37 (repo Apache-2.0) | The preview is the same format as the render |
| `mediabunny` | MPL-2.0, 7.5k | Scene thumbnails and frame grabs in the browser |
| `fabric.js` | MIT, 31.6k | Drawing / pins on the paused frame |
| UX to borrow | OpenCut (MIT, 98k), FreeCut (MIT, 2.3k), `MartinDelophy/ai-video-editor` (MIT, 965; "creators and agents edit the same timeline") | Snapping, track model, agent ↔ timeline JSON |

**Don't use:**
- OpenChatCut: AGPL
- Ektie/react-video-timeline-editor: AGPL
- Twick: no-SaaS license
- `openvideodev/react-video-editor`: no clear license, company license
- Remotion editor: paid
- Palmier: GPL

## 4. Comments → AI edits → new version

**Comment model:** Frame.io plus Descript.
- A time range (`startMs`–`endMs`), an optional pin on the frame (`x`,`y` in 0–1), and an optional track or clip.
- Threads, resolve / unresolve, and the author.
- Small helper: `react-video-comments` 0.2.0 (MIT) is very young; building our own is about as fast.

**How the AI applies comments.** The research (Cassette-Editor, arXiv 2610.37690; EditDuet, arXiv
2509.10761; PatchBoard) agrees on a pattern:
1. Each comment becomes **explicit edit operations**, not a free re-make. Use typed ops on our timeline JSON:
   - `trim`, `split`, `delete`, `move`, `reorder`, `speed`
   - `replaceScene`, `regenerateScene{tool,prompt}`
   - `captionText`, `captionStyle`
   - `overlayMove`, `overlayRemove`
   - `music{track,volume}`
   - `grade`
2. Point at clips by **stable ids**, never array index (models get indexes wrong).
3. Check every op against a schema and the skill's rules **before** it is applied, and accept or reject it as a whole batch (atomic).
4. Show the plan with credit cost. The user confirms paid generations.
5. Re-render only the changed scenes, then save a **new version** (v1, v2 …). Manual edits and AI ops go into one shared history, so either can be undone.
6. Optional critic pass: the AI looks at frames of the new render against the open comments and the skill QA (EditDuet's Editor + Critic), then marks each comment "done?" for the user to confirm.

**Versions:** keep the timeline JSON + render per version. Compare two versions side by side with
a synced playhead, restore an old one, and mark the video Approved. Export the timeline as
OpenTimelineIO (Apache-2.0, 2.1k) later, for editors who want Premiere/Resolve.

Similar agent tools to read:
- `anato13/cutagent` (MIT): declarative JSON edits over FFmpeg
- `WyattBlue/auto-editor` (Unlicense, 5.9k): silence thresholds

## 5. Small extras that make it feel world-class

- **"Turn this comment into a rule":** saves the comment into the skill, so the next video avoids the mistake.
- **Variety memory per skill:** theme, colours, caption style, music and prompts already used.
- **AI QA before publish:** the skill checklist shown as ticks and crosses, with "fix all" as one click that creates edit ops.
- **Beat snap:** scene cuts land on music beats (`@audio/beat`).
- **Safe-zone overlay:** the bottom 220 px and the IG/YT UI zones are drawn on the preview (`platform-specs-and-validation`).
- **Phone:** watch versions and leave comments in the Flutter studio. Editing stays on web.

## 6. Limits on our server

Prod has 2 CPUs shared with Postgres. All analysis and render jobs go on the existing render
queue at concurrency 1. No TransNetV2, Whisper or other GPU models on prod. Gemini watches,
Claude decides, ffmpeg does the numbers.

## 7. Adopt list

- **npm (frontend, exact pins):**
  - `@xzdarcy/react-timeline-editor@1.0.0`
  - `wavesurfer.js@8.x`
  - `@hyperframes/player@0.9.37` (match the backend producer version)
  - `fabric@6.x`
  - `mediabunny`
- **npm (backend):**
  - `@audio/beat@3.1.0`
  - a zip reader (`yauzl`, MIT), unless the repo already has one
- **No new Python on prod.**

## Sources

- OpenVids: https://www.everydev.ai/tools/openvids · repo github.com/bazodev/open-vids
- OpenChatCut (AGPL): https://github.com/0xsline/OpenChatCut
- Cassette-Editor: https://arxiv.org/html/2610.37690
- EditDuet: https://arxiv.org/pdf/2509.10761
- Shotstack, agentic pipeline: https://shotstack.io/learn/how-an-agentic-video-editing-pipeline-works/
- CutAgent: https://github.com/anato13/cutagent
- TransNetV2 vs PySceneDetect: https://arxiv.org/html/2604.24762v1 · https://github.com/soCzech/TransNetV2
- Claude vision (limits, token cost): https://platform.claude.com/docs/en/build-with-claude/vision
- AI_Editor: https://github.com/CarlAmine/AI_Editor
- Reference-style guides: https://invideo.io/make/style-and-motion-reference/ · https://agent.vizard.ai/how-to/work-out-the-editing-rules-behind-a-video-you-admire.html
- @audio/beat: https://www.npmjs.com/package/@audio/beat · web-audio-beat-detector: https://www.npmjs.com/package/web-audio-beat-detector
- Frame.io-style comments: https://dev.to/astrodevil/how-to-implement-frameio-style-comments-in-your-video-player-app-2nhf · https://www.pkgstats.com/pkg:react-video-comments
- Descript comments: https://www.descript.com/blog/article/how-to-use-capcut-to-edit-videos
- React editors roundup: https://img.ly/blog/best-open-source-video-editor-sdks-2025-roundup/

## 8. Catalog products inside the video (owner ask 2026-11-12)

Today, products are a multi-select in the New Project dialog. They are used only as photo
B-roll slots, or as the reference photo for an AI slot. The owner wants a product to *drive*
a scene. Example: "show Alaska Granite in a home".

- **@product in any text box:** the script, the brief, a scene prompt or a comment. Typing `@` opens a search over the catalog with photo thumbnails (`search_products`). The chip carries the product id, name, colour and finish, and its best photos.
- **Product scene types:** the planner and the per-scene tool can pick:
  - **In a room:** kitchen counter, floor, bathroom wall, staircase, elevation. The product photo goes in as the **ingredient/reference image** for Flow "Ingredients", Veo 3.1 "ingredients", or a Nano Banana image edit followed by Ken Burns. The prompt always says the surface must keep the product's real colour and pattern.
  - **Texture close-up:** a slow push-in on the real product photo. No AI, so it is free.
  - **Before / after:** the same room, plain floor first, then with this product.
  - **Slab reveal / showroom walk:** from real product videos when the catalog has them.
- **Skills can name product roles**, for example "scene 3 = hero product in a living room".
- **Comments can swap products:** "use @Alaska White here instead" becomes a `replaceScene` op with the new product as the reference.
- **Honesty guard:** the AI QA checks each product scene against the product photo (Claude compares the frames). It flags a scene where the stone looks different from the real product, because a customer may order from what they see.

## 9. UX: why it feels confusing and what to do

**What is wrong today (from the code):**
- The New Project dialog asks up to ten things before anything happens: way (quick / brainstorm), mode, topic, brief, offer, idea, length, aspect, tone and products.
- The workspace then adds a 5-step stepper (Script → Record/Voice/Avatar → AI edit → Edit → Publish).
- Many settings cards sit on top of that: build, Flow, faceless polish, generate-with.
- People must understand our engine (modes, slots, tools) before they see a video.

**Principles** (Anthropic `frontend-design` / Design plugin, and how CapCut, Descript and Captions.app onboard):
1. **One box to start.** "What video do you want?", with chips under it: `@product`, skill, reference video, length, presenter (me / avatar / none). Everything else has a smart default and sits in an "Advanced" drawer that most people never open.
2. **Show, don't ask.** Within seconds the AI returns a **storyboard**: one card per scene, each with a thumbnail, the line, the tool and the credit cost. People fix the plan by tapping a card or typing a comment, not by filling forms.
3. **One screen for making the video.** Preview at the top, timeline at the bottom, a side panel that changes with what is selected (scene, caption, music, comment). No separate pages per step. The steps become a thin progress line ("Plan → Shoot → Make → Review → Post") that shows where you are without being something you must click through.
4. **Plain words.** Say "scene", "voice", "music", "your clip", not "B-roll slot", "A-roll", "faceless" or "build". Write every label for a showroom owner, not an editor.
5. **One primary button per moment:** Make video → Apply comments → Approve → Post. Costs show on the button ("Make video · 12 credits").
6. **Progress you can watch.** Scenes fill in live as they finish (sockets already exist), so nobody faces a blank wait.
7. **Phone first for review.** Watch, comment by tapping the video, and approve on the phone. Detailed editing stays on web.
8. **Empty states teach.** The first visit shows three starter cards ("Product in a home", "Talking reel with AI cutaways", "Offer reel") that pre-fill the box.

**Process for the UI work:**
- Use the **frontend-design** skill and the **Design** plugin (`design-critique`, `ux-copy`, `accessibility-review`) on every studio screen.
- Use the **UI Design Review** plugin to review the rendered pages on phone and desktop width before merging.
- Take before and after screenshots of each screen in the doc.
- Keep the repo's design tokens (`design/tokens.json`); no colour literals.
