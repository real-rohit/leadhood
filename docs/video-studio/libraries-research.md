# AI + Human Video Studio: library research and recommendation

Research only (2026-11-10). This covers the open-source video, animation, recording, editor and AI-post
libraries for the VentaIQ **AI + Human Video Studio**: AI writes the script → the person records
1–3 takes against a teleprompter (web webcam or Flutter phone) → AI cuts, grades, adds B-roll
(product photos, AI showcases, Veo clips), captions and music → timeline editor → render →
post to social.

Sources and how the figures were collected:
- **Stars, license and last push** come from the GitHub search API.
- **Last release** is the latest npm version and date (registry.npmjs.org) or pub.dev version and
  date, all pulled on 2026-11-10.
- **Prices** come from vendor pages and third-party summaries. `ai.google.dev` was not reachable from
  this session, so confirm the Gemini/Veo/Imagen numbers on Google's pricing page before you budget
  with them.

---

## 0. What the repo already has (build on this, don't replace it)

| Piece | Where | Notes |
|---|---|---|
| HyperFrames renderer | `backend/src/modules/videos/hyperframes-renderer.service.ts` | `@hyperframes/producer` **0.9.8** pinned (latest is **0.9.31**, 2026-11-10). Headless Chromium seeks a paused GSAP timeline frame by frame, then ffmpeg encodes. `concurrency: 1`, 8 min timeout, mp4 / transparent webm / mov. |
| Composition builder | `video-composition.util.ts`, `video-overlay.html.ts`, `video-looks.util.ts` | Pure HTML builder: templates, Ken Burns, transitions, looks. GSAP is copied into each render folder (never a CDN). |
| ffmpeg fallback engine | `video-renderer.service.ts`, `video-plan.util.ts` | `VIDEO_ENGINE=ffmpeg`: overlay PNGs + ffmpeg filter graph. |
| Animated captions | `video-captions.service.ts`, `captions-align.util.ts`, `captions-composition.util.ts`, migration `0275_video_caption_settings.sql` | Gemini returns word timings, then **Needleman–Wunsch** aligns them to *our* script words (with Hinglish spelling variants). HyperFrames draws a transparent caption video and ffmpeg overlays it (`-crf 20 -preset veryfast`). Styles such as `bold_pop`, plus position, logo and a monthly limit. |
| Music | `video-music.service.ts`, `video_design_settings` | Up to 30 tracks per org (15 MB cap), Freesound key, loop + fade + volume mix in ffmpeg. MCP tools: `search_video_music`, `add_video_music_track`. |
| Queue | `videos.processor.ts` (`video-render`, `VIDEO_RENDER_CONCURRENCY` default 1), `heygen-videos.processor.ts`, `heygen-plan.processor.ts` (concurrency 1) | Already one render at a time. Keep it that way. |
| HeyGen avatar videos + plan | `backend/src/modules/heygen-videos/**`, `docs/heygen/heygen-mcp-spec.md`, `docs/videos/video-suite-v2.md` | |
| Docker | `backend/Dockerfile` | ffmpeg + fonts-noto-core + Chromium (`PUPPETEER_EXECUTABLE_PATH`). |
| Marketing films | `marketing/agent-video/`, `marketing/launch-video/` | Offline pipeline: Playwright frames → ffmpeg, −16 LUFS loudness. Good reference for `loudnorm`. |
| Mobile | `mobile/pubspec.yaml` | `record ^6.0.0` (latest 7.1.2), `video_player`, `speech_to_text ^7.5.0`. No camera package yet. |
| Web recording | `frontend/src/components/assistant/VoiceNote.tsx` | `MediaRecorder` audio only; reuse its permission and error handling. |

**Bottom line:** stay on **HyperFrames + GSAP + ffmpeg**. The studio adds a *recording* layer, a
*cut-list / timeline* model and more ffmpeg post steps. It does not need a new renderer.

---

## 1. Programmatic video / render

| Library | Stars | Last release | License | Fit for us |
|---|---|---|---|---|
| **HyperFrames** (`heygen-com/hyperframes`) | 82.3k | 0.9.31 · 2026-11-10 | Apache-2.0 | Already in prod. HTML + GSAP, Node 22 + Chromium + ffmpeg. The packages now include `@hyperframes/studio` (browser editor), `@hyperframes/player` (web component, ~0.5 MB) and `@hyperframes/shader-transitions` (WebGL). Ships agent skills. |
| Remotion (`remotion-dev/remotion`) | 72.2k | 4.0.542 · 2026-11-09 | **Remotion License (paid for companies)** | React-native video, strong ecosystem (`@remotion/captions` is MIT). **Company License:** Automators $0.01/render with a **$100/month minimum**, Creators $25/seat/month, Enterprise from $500/month. Free only for individuals and companies with ≤3 people. `@remotion/webcodecs` and `media-parser` fall under the same license. **Avoid.** |
| Revideo (`midrender/revideo`, was redotvideo) | 4.2k | @revideo/core 0.11.0 · 2026-07-10 | MIT | A Motion Canvas fork that renders headless. Fine, but it would be a second engine. Slowing down. |
| Motion Canvas | 19.8k | 3.17.2 · 2024-12-14 | MIT | Built for the editor UX. No release in nearly two years. Skip. |
| editly | 5.6k | 0.14.2 · 2022-12-23 | MIT | Declarative JSON → ffmpeg. Unmaintained. Read its JSON spec for ideas only. |
| ffmpeg (CLI, already in Docker) | — | distro | LGPL/GPL build | The workhorse for cut, concat, grade, denoise, loudnorm and encode. Keep spawning it directly (we already do). |
| fluent-ffmpeg | 8.2k | 2.1.3 · 2024-05-19 | MIT | **Archived/deprecated** upstream. Don't add it; our own `spawn` helpers are enough. |
| MoviePy | 15.1k | (Python) | MIT | Python. Doesn't fit the Node backend. |
| mediabunny (`Vanilagy/mediabunny`) | 7.5k | 1.65.2 · 2026-11-04 | **MPL-2.0** (file-level copyleft; using it unmodified is fine) | Pure-TS WebCodecs read/write/convert, mp4/webm/mov, tree-shakable. Use it in the browser to **trim/transcode a take before upload**, make a 540p proxy and pull audio for VAD. Also runs in Node. |
| ffmpeg.wasm | 18.0k | 0.12.15 · 2025-01-07 | MIT (core is LGPL ffmpeg) | ~30 MB WASM, single-thread unless COOP/COEP is set, slow. Only a fallback when WebCodecs is missing. |
| Diffusion Studio core | 1.3k | 4.0.3 · 2025-11-30 | MPL-2.0 | Browser WebCodecs compositor. Interesting, but a second engine. |
| WebAV (`WebAV-Tech/WebAV`) | 2.1k | av-cliper 1.2.8 · 2026-01-10 | MIT | WebCodecs editing SDK (Chinese docs). Backup option. |

**Top pick: HyperFrames (server render) + mediabunny (browser pre-processing) + plain ffmpeg.**
Reasons: Apache-2.0, already wired, queued and tested, built for AI agents (HTML is what LLMs write
best), and it has its own player and studio for preview. Upgrade 0.9.8 → 0.9.31 as a separate,
tested step: re-run the opt-in `*.render.spec.ts` specs with `VIDEO_RENDER_TEST=1`.

---

## 2. Animation and kinetic captions

| Library | Stars | Last release | License | Fit |
|---|---|---|---|---|
| **GSAP** | 30.4k | 3.15.1 · 2026-11-04 (we pin 3.15.0) | **"Standard no-charge" license (Webflow)**: free incl. SplitText/MorphSVG, *but* "Prohibited Uses" covers tools that let users **build visual animations without code** that compete with Webflow. | HyperFrames' timeline engine. Fine for **our fixed templates**. Risky for a user-facing keyframe editor (see Risks). |
| Motion (framer) (`motiondivision/motion`) | 35.1k | 14.12.0 · 2026-11-10 | MIT | Web UI animation (studio panels, teleprompter UI). Not a frame-seekable render engine for us. |
| anime.js v4 | 74.5k | 4.5.0 · 2026-06-22 | MIT | Seekable timelines, MIT. **Plan B engine** if GSAP's clause blocks the editor. Check whether HyperFrames' frame adapters (`@hyperframes/core`) take it. |
| Lottie / dotLottie | lottie-web 32.4k (last 2025-05); dotlottie-web 0.9k | dotlottie-web 0.82.1 · 2026-11-02 | MIT | Ready-made stickers, lower-thirds and logo stings (LottieFiles free library). dotLottie (Rust/WASM) is the maintained player. Flutter: `lottie` 3.8.2. |
| Rive | rive-wasm 1.0k, rive-flutter 1.5k | @rive-app/canvas 2.50.0 · 2026-11-09; `rive` (pub) 0.14.11 | MIT runtimes (editor is paid SaaS) | Interactive UI animation. Overkill for video overlays. Skip for render. |
| Theatre.js | 13.0k | 0.7.2 · 2024-05-19 | Apache-2.0 (studio AGPL) | Stalled. Skip. |
| `@remotion/captions` | (Remotion repo) | 4.0.542 | MIT | Caption-page grouping helpers. MIT, but we already have `captions-composition.util.ts`. Just borrow the idea of TikTok-style "pages". |

**Kinetic captions (TikTok/Reels word-by-word).** We already have the hard part: word timings
aligned to the script. Add more *styles* as HyperFrames HTML: active-word highlight, pop/scale per
word, karaoke fill, emoji/keyword accents and two-line pages of 3–5 words. Use the HyperFrames
registry caption blocks (`/hyperframes-registry`, ~450 blocks) as the starting point; they are
Apache-2.0 source we can copy into `captions-composition.util.ts`.

**Top pick: keep GSAP for template animations. Add Lottie (dotLottie) for stickers and lower-thirds.**
Keep anime.js ready as the editor's engine if Webflow's clause bites.

---

## 3. Browser recording + teleprompter

| Need | Library / API | Stars · release · license | Pick and why |
|---|---|---|---|
| Capture | **MediaRecorder** + `getUserMedia` | Web platform | Chrome ≥126 and Safari record **MP4/H.264 + AAC** (`video/mp4;codecs=avc1,mp4a`). Fall back to WebM/VP9 elsewhere. Record 1080×1920 at 30 fps with `timeslice` chunks and upload chunks so a crash keeps the take. |
| Pre-upload trim / proxy | **mediabunny** | 7.5k · 1.65.2 · MPL-2.0 | Trim the dead head/tail, make a 540p proxy for the editor, extract 16 kHz mono audio for VAD and STT. |
| Face / framing | **MediaPipe Tasks Vision** (`@mediapipe/tasks-vision`, Face Detector / Face Landmarker) | 37.6k · 1.2.2 · 2026-11-03 · Apache-2.0 | GPU (WebGL/WebGPU), ~5 MB model, runs at 30 fps on laptops. Gives centred / too close / looking away / head tilt. The landmarks also drive **auto-reframe (smart crop) later**. |
| | face-api.js / @vladmandic/face-api / human | 18.0k (dead since 2024) / 1.1k / 3.4k | Older TF.js stacks. Skip. |
| Voice-following scroll | **Web Speech API** (`SpeechRecognition`, `interimResults`) | Chrome/Edge/Safari | Zero-cost, streaming. Match interim words to the script with the **same normalised-word logic as `captions-align.util.ts`** (share the util) and scroll to the matched word. Newer Chrome can run recognition on-device (`processLocally`). Feature-detect and fall back to cloud. Firefox has none, so fall back to fixed-speed scroll. |
| | Whisper in browser: `@huggingface/transformers` v4 (WebGPU), `browser-whisper`, Moonshine | 16.4k · 4.3.2 · 2026-10-27 · Apache-2.0 / 230 · MIT / 11.5k (license: check) | Too heavy for live scroll (40–150 MB model download). Use only as an **offline "transcribe this take in the browser"** option that spares the server. |
| Noise check | WebAudio `AnalyserNode` (RMS / noise floor during a 3 s silence), optional RNNoise WASM (`@jitsi/rnnoise-wasm`, `@shiguredo/rnnoise-wasm`) | xiph/rnnoise 6.0k · BSD-3 | Pre-flight: "too noisy / too quiet / clipping". RNNoise in an AudioWorklet can also give a VAD probability. |
| Light check | Canvas sample of the video frame: mean luma, clipped %, face-box luma (from MediaPipe) vs background | — | "Face too dark / backlit / overexposed", with simple tips. No library needed. |

**Top pick:** MediaRecorder + MediaPipe Face Landmarker + Web Speech API (with the shared
script-alignment util) + WebAudio meters, then mediabunny for trim/proxy before upload.
Everything runs on the user's device, so prod pays no CPU.

Teleprompter UX references (ideas, not code): `f/textream` (4.3k, MIT, macOS, highlights the
spoken word), `Cuperino/QPrompt-Teleprompter` (GPL, don't copy), `manifestinteractive/teleprompter`.

---

## 4. Timeline editor UI (React / Next.js)

| Project | Stars | Last release | License | Fit |
|---|---|---|---|---|
| **@xzdarcy/react-timeline-editor** | 0.8k | 1.0.0 · 2026-01-25 | MIT | Small headless-ish timeline (rows, actions, drag/resize, cursor, scale). The best **component** to build our own editor on. |
| **@hyperframes/studio** + **@hyperframes/player** | (HyperFrames repo) | 0.9.31 · 2026-11-10 | Apache-2.0 (license field empty on npm; repo is Apache-2.0) | Same composition format as our renderer, so preview equals the render. Studio is ~24 MB unpacked and "evolving". Use **player** for preview now and review studio for embedding later. |
| wavesurfer.js | 10.5k | 8.0.5 · 2026-11-02 | BSD-3 | Waveform + regions for the audio track and silence marks. |
| OpenCut (`OpenCut-app/OpenCut`) | 98.0k | app (no npm) | MIT | Full CapCut-style app, Next.js. Too big to embed, but MIT, so we may **borrow code/UX** (snapping, track model). |
| FreeCut (`walterlow/freecut`) | 2.3k | app | MIT | Browser NLE on WebCodecs. Code to borrow. |
| ai-video-editor (`MartinDelophy`) | 1.0k | app | MIT | "Creators and AI agents edit the same timeline": worth reading for the agent ↔ timeline JSON contract. |
| Twick (`ncounterspecialist/twick`) | 0.5k | @twick/* 0.15.31 · 2026-05-07 | **Sustainable Use License**: no hosted/SaaS use without a commercial agreement | **Don't use** (we are SaaS). |
| openvideodev/react-video-editor (designcombo) | 1.8k | — | **Dual: Company License for >3 employees** | **Don't use.** |
| fabric-video-editor | 0.6k | app | MIT | Fabric.js canvas editor. Reference only. |

**Top pick:** our own editor = **@xzdarcy/react-timeline-editor** (tracks: take, B-roll, captions,
music, overlays) + **@hyperframes/player** preview + **wavesurfer.js** for audio. The timeline is a
JSON cut list that the backend turns into a HyperFrames composition plus ffmpeg steps. The same JSON
is what MCP tools and the AI edit. Borrow UX from OpenCut/FreeCut (MIT).

---

## 5. AI post-production

| Step | Tool | Stars · license | How (server, queued) |
|---|---|---|---|
| Transcript + word times | **Gemini** (already used for captions) | — | Reuse `video-captions.service.ts` timings. Self-hosted alternatives: whisper.cpp (55.1k, MIT), faster-whisper (26.7k, MIT), WhisperX (25.2k, BSD-2, word-level). Too slow for prod's 2 CPUs (≈1× realtime for base/small); only on a separate worker box. |
| Silence cut | ffmpeg `silencedetect` (+ word gaps from the transcript) | — | Cut gaps > ~0.45 s, keep 0.1–0.15 s padding. **auto-editor** (5.8k, Unlicense, single binary, very active) is a good CLI to copy thresholds from or call directly. |
| Filler / retake cut | Transcript words ("umm", "matlab", "basically", "so") + repeated phrases | — | Mark them in the cut list. The user confirms in the editor. Reference: `kurbaitaev/ghost-editor` (MIT, Claude Code, talking-head → reel), `AndersonAdelino/skills`. |
| **Best-take picking** | Our code | — | Score each take by script match ratio (**`captions-align.util.ts` already returns `matchRatio`**), filler count, words per minute, face-in-frame % and eye-line (MediaPipe stats sent with the upload), loudness/clipping, and blur (ffmpeg `blurdetect`). Pick per *sentence*, not only per take, then splice the best sentences. |
| Scene / shot detect for B-roll | ffmpeg `select='gt(scene,0.3)'`; PySceneDetect (5.4k, BSD-3, Python) | | Only needed for uploaded long videos. |
| Color grade | ffmpeg `lut3d=file.cube`, `eq` (brightness/contrast/saturation/gamma), `colorbalance`, `colortemperature`, `curves`, `normalize` | — | Ship 4–6 `.cube` LUTs (warm showroom, neutral, cool marble, punchy) from free CC0 packs. **Auto:** measure the face-region mean (from MediaPipe boxes) and use `signalstats`, then pick white balance and exposure so skin lands in range, then apply the LUT at 60–80 % (`lut3d` + `blend`). An "AI grade" can be Gemini picking LUT + strength from 3 frames. Cheap, and no GPU model needed. |
| Audio cleanup | ffmpeg `highpass=f=80`, **`arnndn=m=<model>.rnnn`** (RNNoise models from `GregorR/rnnoise-models`, BSD-like) or `afftdn`, `acompressor`, **`loudnorm=I=-14:TP=-1:LRA=11`** two-pass (social), music ducking via `sidechaincompress` | rnnoise 6.0k BSD-3 | All CPU-light. DeepFilterNet (5.0k, MIT/Apache) sounds better but is heavier. Keep it as an option. |
| B-roll: AI video | **Gemini Veo 3.1** | — | Per-second pricing (third-party figures, verify): **Standard $0.40/s** (720p/1080p), $0.60/s 4K; **Fast $0.10–0.12/s**; **Lite $0.05–0.08/s**. Clips are short (≈4–8 s), and the API has **no free tier for video**. Tier-1 quota is low (forum reports: ~2 RPM / 10 per day, plus spurious 429s). So queue it, cap it per org per month (like `monthlyLimit` on captions) and cache by prompt. An 8 s Lite clip ≈ $0.40–0.64; an 8 s Standard clip ≈ $3.20. Default to **Lite/Fast, image-to-video from the product photo**. |
| B-roll: AI stills | **Imagen 4** $0.02 Fast / $0.04 Standard / $0.06 Ultra per image; Gemini image ("Nano Banana") is used today for product media at ~$0.04 per photo (`generate_product_media`) | — | Use the product photos first (free), then generated showcase stills with Ken Burns in HyperFrames, and Veo only for hero shots. |
| Music | Existing `video-music.service.ts` + Freesound | — | Add beat-aware cut points later (aubio, GPL; or ffmpeg `ebur128` energy). |

**Top pick:** a single ffmpeg "post" pass driven by the cut list (cut → concat → grade → denoise →
loudnorm → captions overlay → music duck), with Gemini for transcript, filler marks and
grade choice, and Veo Lite/Fast for capped B-roll.

---

## 6. Flutter (mobile)

| Package | Pub version · date | Popularity | License | Fit |
|---|---|---|---|---|
| **camera** (official) | 0.12.2 · 2026-10-27 | 2,606 likes · 1.07M dl/30d | BSD-3 | Record front camera 1080p. Pick this. |
| camerawesome | 2.5.0 · 2025-06-13 | 1,155 likes | MIT | Nicer UI, slower updates. Backup. |
| **speech_to_text** (already in app) | 7.5.0 · 2026-09-14 | 1,626 likes | BSD-3 | Voice-following scroll. Note: on Android, recording audio and speech recognition **at the same time can clash** (mic focus). Test early. If it clashes, fall back to timed scroll and align afterwards. |
| **google_mlkit_face_detection** | 1.0.2 · 2026-11-10 | 329 likes | MIT (ML Kit itself is Google ToS) | On-device framing checks from camera image streams. |
| record (already) | 7.1.2 · 2026-10-09 | | BSD-3 | Audio meters for the noise check (`getAmplitude`). Upgrade from ^6 when convenient. |
| ffmpeg_kit_flutter_new | 4.6.8 · 2026-11-03 | 204 likes | **LGPL-3.0 (GPL builds exist)** | Community fork after arthenica retired ffmpeg-kit (2025). Adds ~20–60 MB to the APK. **Avoid on device**: upload raw takes and process on the server. |
| pro_video_editor | 2.53.0 · 2026-11-10 | 97 likes · 51k dl/30d | BSD-3 | Native trim/merge without ffmpeg. Only if we want on-phone trim. |
| teleprompter (pub) | 0.1.3 · 2026-09-26 | tiny | MIT | Too small and young. **Build our own** (a `ScrollController` driven by speech matches, mirror mode, speed and font settings). |
| lottie | 3.8.2 · 2026-11-02 | 4,583 likes | MIT | Matches the web Lottie stickers in previews. |
| whisper_ggml | 2.9.0 · 2026-11-05 | | MIT | On-device whisper.cpp. Heavy. Later, maybe. |

**Top pick:** `camera` + our own teleprompter widget + `speech_to_text` + `google_mlkit_face_detection`.
Upload takes with resumable chunks, and do all edit/render on the server queue.

---

## 7. Agent skills (Claude) and what to adapt

| Repo / skill | Stars | License | Adapt? |
|---|---|---|---|
| **heygen-com/hyperframes** skills: `/hyperframes`, `/hyperframes-cli`, `/hyperframes-registry` (~450 blocks), `/media-use` (TTS, music, SFX, transcripts, **color grades**), `/remotion-to-hyperframes`, `/figma`, `/slideshow`; Pro-only: `/reverse-any-video`, `/style-sampling` | 82.3k | Apache-2.0 | **Yes, the core set.** Install for developers: `npx skills add heygen-com/hyperframes --all`, or `npx hyperframes skills update` for agents. Use them to author new caption styles and templates and to lint compositions. Also feed their composition rules into the **script-to-scene prompt** our backend AI uses. |
| HyperFrames MCP (HeyGen hosted) | — | HeyGen ToS | Not for server renders (we self-host). Fine for owners making one-off projects. |
| heygen-com/skills | 0.5k | MIT | Avatar video via the v3 Video Agent. We already have HeyGen modules. Use it as a reference for prompts. |
| remotion-dev/skills | 6.8k | (skills free; Remotion is paid) | No (Remotion license). |
| kajisho5/ffmpeg-skill | 5.0k | MIT | **Yes, as a reference**: 42 ffmpeg tools with a machine-readable contract and an MCP server. Borrow the filter recipes (grade, denoise, loudnorm, silence) for our post pass. |
| kurbaitaev/ghost-editor | 0.4k | MIT | **Yes, as a reference**: talking-head take → finished reel with Claude Code. The same flow as ours (cut fillers, captions, B-roll). |
| nateherkai/herk-edit-kit | 2.7k | NOASSERTION | Read only (unclear license). |
| OpenMontageInc/OpenMontage | 79.4k | **AGPL-3.0** | Ideas only. **Never copy code** (AGPL would force us to open-source the backend). |
| Vincentwei1021/video-shotcraft / video-talkcraft | 18.5k / 2.3k | Apache / NOASSERTION | Remotion-based. Use only the shot-recipe ideas for B-roll prompts. |
| bangtutorial/bang-motion | 2.0k | MIT | Kinetic typography recipes. Port the ideas to HyperFrames. |
| social-media-skills (installed here): `talking-head-and-piece-to-camera`, `reels-script`, `short-form-video-script`, `hook-writer`, `captions-and-clipping`, `veo-3`, `platform-specs-and-validation`, `instagram-reels-publishing`, `youtube-shorts` | — | — | **Yes, for the AI script step**: hook-first 20–45 s structure, one CTA, and platform specs (safe zones, lengths, sizes) for render presets and post validation. |

---

## 8. Recommended stack (one line per area)

| Area | Pick |
|---|---|
| Render | HyperFrames (upgrade to 0.9.31) + ffmpeg, one job at a time on the `video-render` queue |
| Browser media | mediabunny (trim/proxy/audio extract), MediaRecorder for capture |
| Animation | GSAP inside fixed templates; dotLottie stickers; anime.js as plan B for the editor |
| Captions | Existing Gemini + `captions-align.util.ts`, more kinetic styles from HyperFrames registry blocks |
| Teleprompter (web) | Web Speech API + shared script-align util; MediaPipe Face Landmarker; WebAudio meters |
| Timeline editor | @xzdarcy/react-timeline-editor + @hyperframes/player + wavesurfer.js, our own JSON cut list |
| AI post | ffmpeg silencedetect / lut3d / eq / colorbalance / arnndn / loudnorm; Gemini for transcript, fillers, best take and grade choice |
| B-roll | Product photos → Imagen/Gemini stills → Veo 3.1 Lite/Fast (capped, queued, cached) |
| Flutter | camera + own teleprompter + speech_to_text + google_mlkit_face_detection; server-side processing |
| Skills | HyperFrames core skills; ffmpeg-skill and ghost-editor as references; social-media-skills for scripts |

---

## 9. Risks

**Licenses**
- **Remotion**: company license ($100/month minimum on Automators, or $25/seat). Also covers
  `@remotion/webcodecs` and `media-parser`. Don't add any `@remotion/*` package except the MIT ones,
  and avoid those too to keep things simple.
- **GSAP**: free, but "Prohibited Uses" covers *no-code visual animation builders* that compete
  with Webflow. A timeline that edits **cuts, clips, captions and template choices** is low risk.
  A **free-form keyframe/easing animation editor** for users is the risky part. Mitigation: keep
  user animation to presets, or use anime.js (MIT) for user keyframes, or ask Webflow in writing.
- **Twick** (Sustainable Use License, no SaaS) and **openvideodev/designcombo** (company license
  >3 employees): don't use.
- **AGPL** (OpenMontage, Theatre studio, opensubs) and **GPL** (QPrompt, etro, aubio): don't copy code.
- **MPL-2.0** (mediabunny, Diffusion Studio): fine to use. If we *modify* their files, we must
  publish those files.
- **ffmpeg builds**: the Debian ffmpeg is GPL-enabled (libx264). That's fine server-side (no
  distribution). On mobile (ffmpeg_kit LGPL/GPL) it would ship inside the APK, which is another
  reason to keep ffmpeg off the phone.
- HeyGen/Google/LottieFiles assets: check the ToS per asset (Lottie free library items vary).

**Size**
- `@hyperframes/studio` ≈ 24 MB unpacked: lazy-load it on the studio route only.
- MediaPipe model ≈ 5 MB and ffmpeg.wasm ≈ 30 MB: lazy-load and cache. Prefer mediabunny over
  ffmpeg.wasm.
- Browser Whisper models 40–150 MB: opt-in only.
- Each Chromium render ≈ 530 MB RSS (spike in `docs/videos/video-suite-v2.md`).

**Server CPU (prod: 2 CPUs, shared with Postgres/Redis)**
- Every render/post step stays on the queue with **concurrency 1** (`VIDEO_RENDER_CONCURRENCY`).
  The studio's new jobs (post pass, best-take scoring, grade previews) go on the **same**
  `video-render` queue, never a parallel one.
- Encode with `-preset veryfast` (as today), cap at 1080×1920 30 fps and at 90 s per studio video,
  and use `nice -n 10` for ffmpeg/Chromium children.
- Do the cheap analysis **on the device** (face/light/noise stats, trim, proxy) and send the stats
  with the upload.
- No self-hosted Whisper/DeepFilterNet/AI grading on prod. Use Gemini, or a separate worker box later.
- Grade preview = one ffmpeg frame (`-frames:v 1`), not a full render.
- Plan a separate render worker (another VPS, or HyperFrames' `@hyperframes/aws-lambda`) once
  volume grows. The queue design already allows it.

**Cost / quota**
- Veo has no free tier and low Tier-1 quotas with reported spurious 429s. Retry with backoff,
  set a per-org monthly cap, show the cost before generating (as `generate_product_media` does with
  `dryRun`), and default to Lite/Fast.

**Other**
- Web Speech API sends audio to Google/Apple unless on-device is available. Say so in the UI.
  Firefox has no support.
- Android: `camera` recording + `speech_to_text` together may fight for the mic. Prototype first.
- `@hyperframes/*` is pre-1.0 and changes fast (0.9.8 → 0.9.31 in a week). Pin exact versions and
  upgrade only behind the render specs.

---

## 10. Concrete adopt list

npm (frontend, exact pins):
- `mediabunny@1.65.2`: trim/proxy/audio extract before upload
- `@mediapipe/tasks-vision@1.2.2`: framing, light and auto-reframe data
- `@xzdarcy/react-timeline-editor@1.0.0`: timeline
- `wavesurfer.js@8.0.5`: audio track and silence regions
- `@hyperframes/player@0.9.31`: preview (same format as the renderer)
- `@lottiefiles/dotlottie-web@0.82.1`: stickers/lower-thirds (optional)

npm (backend):
- `@hyperframes/producer` 0.9.8 → **0.9.31** (separate, tested upgrade); keep `gsap` exact pinned.

Server files (no new packages):
- RNNoise model file(s) from `GregorR/rnnoise-models` for `arnndn`, and 4–6 CC0 `.cube` LUTs,
  stored in the backend image.

Flutter:
- `camera ^0.12.2`, `google_mlkit_face_detection ^1.0.2`; `record` ^6 → ^7.1.2; keep `speech_to_text`.

Skills / references:
- `npx skills add heygen-com/hyperframes --all` (dev machines, for building templates and caption styles)
- Read and borrow: `kajisho5/ffmpeg-skill` (MIT), `kurbaitaev/ghost-editor` (MIT),
  `OpenCut-app/OpenCut` (MIT), `walterlow/freecut` (MIT), `MartinDelophy/ai-video-editor` (MIT),
  `WyattBlue/auto-editor` (Unlicense) for silence thresholds.
- Repo skills already installed: `social-media-skills:talking-head-and-piece-to-camera`,
  `reels-script`, `hook-writer`, `captions-and-clipping`, `veo-3`, `platform-specs-and-validation`.

Code to reuse inside the repo:
- `captions-align.util.ts`: move the word normaliser and aligner into a shared util so the web
  teleprompter (live scroll), best-take scoring (`matchRatio`) and captions all use one matcher.
- `video-music.service.ts`: extend the mix with `sidechaincompress` ducking under speech.
- `videos.processor.ts` queue: add studio job types here (no new queue).

Do not adopt: Remotion (any paid package), Twick, openvideodev/react-video-editor, fluent-ffmpeg
(deprecated), editly / Motion Canvas / Theatre.js (stale), OpenMontage code (AGPL), ffmpeg on the phone.
