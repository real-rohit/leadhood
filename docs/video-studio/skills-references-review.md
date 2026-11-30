# Video Studio: skills, reference videos, brief inputs and the review loop

Owner ask (2026-11-12): make the studio the best AI suite for business social videos, with
**uploadable skills** per video type, **reference videos** whose style the AI copies, and a
**pro timeline review** where time-pinned comments are turned into edits, version after version,
until the video is approved.

Research and owner rules: `skills-references-review-research.md` (who does what: **Gemini watches,
Claude decides, Flow makes**; @product scenes; the simpler UX). Owner additions (2026-11-12):
reference **photos** as well as videos; **edit a video I already have** (upload or library);
**translate a video with AI lip sync** (Hindi → English and back) — `translate.md`.

Built on the flexible build (`flexible-build.md`): presets, Pure AI, per-scene tools,
`studio-build.util.ts`. Nothing there is replaced; every new input is optional, so a project
without skills, references or comments behaves exactly as before.

## 0. Pieces at a glance

| Piece | Where |
| --- | --- |
| Tables `studio_skills`, `studio_skill_variety`, `studio_references`, `studio_comments`, `studio_versions` | migration `0376_studio_skills_review.sql`, schema `core/database/schema/video_studio.ts` |
| Zip / SKILL.md parser (no dependency, own safe zip reader) | `video-studio/skills/studio-skill-zip.util.ts`, `studio-skill-parse.util.ts` |
| Starter skills (4, English, not brand-specific) | `video-studio/skills/studio-skill-starters.ts` |
| Skills service + routes | `skills/studio-skills.service.ts`, `skills/studio-skills.controller.ts` |
| Reference videos: ffmpeg stats, style profile builder, analysis job | `references/studio-reference-stats.util.ts`, `references/studio-style-profile.util.ts`, `references/studio-references.service.ts` |
| Guidance (skills + references + variety → text for every AI step) | `studio-guidance.util.ts` |
| Comments, revision planner, versions, QA | `review/studio-revision.util.ts`, `review/studio-review.service.ts`, `review/studio-review.controller.ts` |
| MCP | `mcp/mcp-video-studio-review.tools.ts` (+ executor helper), part of the studio tool set (hidden while the module is off) |
| Web | Studio home → Skills / References tabs; Script step → Brief card; Edit step → Review (comments, versions, apply); Publish step → QA card; Settings → Library limits |

## 1. Video skills (per org)

A skill describes one kind of video. Shape (`StudioSkill`, `skills/studio-skill.types.ts`):

| Field | What |
| --- | --- |
| `name`, `slug`, `description` | From `SKILL.md` frontmatter, or typed |
| `instructions` | Markdown body of `SKILL.md` (≤ 20 000 chars) |
| `outputSteps[]` | The "Output (in order)" list (≤ 30) |
| `promptTemplates[]` | `{ id, title, body, slots[] }`: `=== A. STUDIO BACKGROUND ===` sections; `[BRACKET]` slots are found automatically |
| `brandRules[]` | "Use only the real logo / screenshots; never let AI generate a logo, text, numbers or dashboards" (RULES lists and rule-ish lines) |
| `qaChecklist[]` | QA checklist items |
| `varietyRules[]` | "Different theme, colours, caption style and music from the last video" |
| `docs[]` | Other `.md` / `.txt` files kept as reference text (README, Gem instructions), each ≤ 20 000 chars, ≤ 12 files |
| `assets[]` | `{ id, key, name, role: logo / screenshot / end_card / other, mime, bytes }` in R2 under `studio/<org>/skills/…` |
| `learnedRules[]` | Rules saved from review comments (`{ text, commentId, at }`) |

### Ways to make one

1. **Zip** (Claude-skill format): `SKILL.md` + any `.md` / `.txt` + `assets/*.png|jpg|webp`.
2. **Single `SKILL.md` or text file.**
3. **Written in the UI** (form with each part).
4. **AI draft from a plain description** (one structured AI call, `video_studio_skill_draft`; dry
   run gives a template draft).

Every import is **two steps**: `POST /video-studio/skills/parse` (raw bytes) returns the parsed
parts and stores the images under `studio/<org>/skills/pending/<token>/`; the person reviews and
edits them, then `POST /video-studio/skills` saves. Nothing is saved by the parse step itself.

### Zip safety (`studio-skill-zip.util.ts`)

- Own reader of the zip central directory (no package, nothing executed). Only methods 0 (stored)
  and 8 (deflate). Encrypted, zip64 and multi-disk archives are refused.
- Limits (settings, below): zip ≤ 20 MB by default; ≤ 60 entries; each text file ≤ 256 KB; each
  image ≤ 5 MB; total unpacked ≤ 40 MB. Inflate runs with `maxOutputLength`, so a zip bomb stops
  at the limit, and the declared size must match.
- Paths: no absolute paths, no `..`, no backslashes, no drive letters, no NUL; `__MACOSX/` and dot
  files are skipped. A single top folder (`my-skill/SKILL.md`) is stripped.
- Kept: `.md`, `.txt`, `.json` (UTF-8, control characters removed) and images whose **magic
  bytes** are PNG, JPEG or WebP. A real SVG is turned into a PNG with sharp (the SVG itself is never
  stored or served). Everything else (scripts, HTML, executables, fake images) is listed as skipped.
- Limits: zip ≤ 25 MB (plan cap), ≤ 60 files, text file ≤ 200 KB, total unpacked ≤ 25 MB.

### Starter skills

Four built-ins in code (no prod data): "Talking-head reel with AI cutaways", "Product showcase",
"Customer testimonial" and "Founder story". They show in the list with `starter: true` and an id
`starter:<slug>`; a project can pick them directly, and "Copy to my skills" makes an editable copy.

### Skills in a project

`studio_projects.source` gains `skillIds[]` (≤ 3), `referenceIds[]` (≤ 3), `userScript`,
`extraAssetKeys[]` (≤ 10) next to the existing `instructions`. No column change.
`studio-guidance.util.ts` turns the picks into one guidance block that every AI step gets:

| Step | How the guidance gets in |
| --- | --- |
| Brainstorm | Added to the brainstorm system prompt |
| Script | Added to the script build rules (`writeScript`'s `buildRules`) |
| Scene plan / per-scene prompts | `planBroll` gets `style` (brand rules, reference look, template); the AI clip / picture prompt gets a "Style:" and "Rules:" line, and Flow / Veo / fal prompts all come from it |
| Captions (post text) | Added to the caption prompt |
| Music | The variety memory's last tracks are avoided when the music is picked |
| QA | `POST /projects/:id/qa` checks the script + timeline against every picked skill's checklist (and brand rules); result ticks / crosses, stored in `timelineMeta.qa`, shown before publishing |

**Variety memory** (`studio_skill_variety`): when a version is approved, its picks per skill are
saved (look preset as theme, caption style + colours, music track, the scene prompts). The next
video's guidance says "Last videos used: …; pick something different" when the skill has variety
rules.

## 2. Reference videos

- Upload an MP4 / MOV / WebM (raw bytes, ≤ plan limit, default 140 MB (the upload body limit), ≤ 3 minutes) or paste a
  **direct https video file link** (optional; `safeHttpsUrl`, no redirects off https, the same size
  cap, `video/*` only; page links such as YouTube are refused with a plain message).
- `POST /references/:id/analyze` queues `analyze-reference` on the existing `video-studio` queue
  (concurrency 1, the render worker). Steps:
  1. ffprobe; ffmpeg `select='gt(scene,0.3)',showinfo` → cut times → shot-length stats (count, mean,
     median, shortest, longest, cuts per 10 s).
  2. `silencedetect` + `ebur128` → silence share, integrated loudness, loudness range.
     Music beats and BPM with `@audio/beat@3.1.0` (MIT); cuts within 120 ms of a beat mark the
     reference as beat-synced.
  3. **Gemini watches**: a 360p / 12 fps proxy (≤ 18 MB) with sound goes through the existing media
     path (`AiCoreService.generateJsonFromMedia`, op `video_studio_reference_watch`) and comes back
     as timed notes in a fixed schema (hook, beats, captions, transitions, scenes vs face,
     text cards, music, CTA, camera moves, grade).
  4. **Claude decides**: `AiCoreService.generateStructuredWithImages` (new; op
     `video_studio_reference_profile`, the marketing service route picks the model, Claude gets the
     ~8 key frames as images) writes the profile from the notes + numbers + frames.
  5. `buildStyleProfile(stats, gemini, claude)` merges them: ffmpeg numbers win, Claude's values over
     Gemini's, every time is snapped to a measured cut and times outside the video are dropped
     (with a warning on the card). No Gemini key: Claude works from frames only. Dry run: numbers
     only (`source: 'stats'`). Spend is checked before queueing (`assertStudioSpendAllowed`, ~$0.20).
- **Photo references** (PNG / JPG / WebP ≤ 15 MB): no numbers, nothing to watch; Claude reads the
  look (grade, palette, composition, text cards, caption feel) and the profile has no pacing rule.
- The profile shows as a card (pacing, structure, captions, look, sound, CTA).
- Planner rule: follow pacing, structure and look; **never copy the reference's content, logos,
  people, brand names or on-screen text** (this line is always in the guidance).
- Idea sources only (no code copied): `CarlAmine/AI_Editor` (MIT), `eluo28/reflect` (no license, so
  ideas only), `dvschultz/algorithmic-filmmaking` (MIT).

## 3. Brief inputs

The Script step's **Brief** card: skills, references, "Use my own script" (paste; the lines are
split into teleprompter lines without AI and get scene slots like an AI script), free-text
instructions, and extra assets (product photos or uploads, shown to the planner as the first
pictures to use). All of these go through `cleanSource` and the guidance, so they work with every
preset, Pure AI included.

## 4. Review loop

### Comments (`studio_comments`)

`{ startMs, endMs, x?, y? (0..1 point on the frame), track? (aroll / broll / captions / overlays /
voice / music), clipId?, body, parentId? (thread), status open / resolved, versionNumber }`.
Routes: `GET/POST /projects/:id/comments`, `PATCH /comments/:commentId` (body, resolve,
unresolve), `DELETE /comments/:commentId` (author or owner/admin).

### Apply comments

`POST /projects/:id/revisions/plan` (dry run, never spends) → the **revision planner** turns the
open top-level comments into explicit operations (`StudioRevisionOp`):

| Op | Effect |
| --- | --- |
| `trim_clip` | New in/out of an A-roll or B-roll clip |
| `remove_clip` | Removes a B-roll clip or an overlay |
| `regenerate_scene` | New prompt and / or tool for a B-roll scene (priced with the scene's tool) |
| `caption_text` | Replaces the caption words in a time range |
| `caption_style` | Caption style id / position |
| `move_overlay` / `remove_overlay` | Overlay time / position |
| `music` | Track and / or volume |
| `look` | Colour grade preset / intensity |
| `reorder_scene` | Swaps two B-roll scenes |
| `speed` | Not in Timeline v1: shown as a **note** for a manual fix |
| `note` | Anything the planner cannot do safely (shown, not applied) |

The AI planner (`video_studio_revision_plan`) returns ops in a strict schema; `validateRevisionOps`
drops any op that points at a clip that does not exist and clamps times. Dry run / AI off: a
keyword planner (`heuristicRevisionOps`) handles the common asks ("remove", "shorter", "music
louder / quieter", "warmer", "caption …", "regenerate / replace with …").

`POST /projects/:id/revisions/apply { ops, confirmCostUsd? }`:
1. Snapshot the current timeline as a version if there is none yet (v1).
2. Apply the timeline ops (`applyRevisionOps`, pure, spec'd) and save the timeline.
3. Each `regenerate_scene` goes through the existing "Generate with" path
   (`StudioBrollService.generateWith`): the cost is shown in the plan, and a paid tool needs
   `confirmCostUsd ≥ estimate` (the same refusal code as today). Flow stays 0 credits and waits for
   the person's own OK in Chrome. Only the changed scenes are regenerated.
4. A new version is created (`v2`, `v3`, …) with the ops and the comments it answered; those
   comments are resolved with `appliedInVersion`.
5. A 480p preview render is queued (the ffmpeg engine renders the cut in one pass; only scenes are
   re-made, not the whole video).

### Versions (`studio_versions`)

`{ number, timeline, timelineMeta, script, previewKey?, videoId?, ops, commentIds, note, status
draft / approved }`. `GET /projects/:id/versions`, `POST /projects/:id/versions` (snapshot now),
`POST /versions/:versionId/restore` (copies it back and records a new version "Restored from vN"),
`POST /versions/:versionId/approve` (marks it approved, writes the variety memory, sets
`timelineMeta.review.approvedVersion`). Preview renders attach their key to the latest version;
a preview file that a version still uses is not deleted. The web compares two versions side by
side (two players, or the change list when one has no preview yet).

### Feedback into skills

A comment can be saved as a rule of a picked skill (`POST /skills/:id/rules { text, commentId }`),
one click from the comment.

### Editor

The existing `StudioEditor` / `TimelineView` / `PreviewPlayer` stay; they gain:
- a **comments track** with time-range markers and the open count; click on the preview drops a
  frame pin; comment threads with resolve / unresolve in a side panel;
- a **voice waveform** from `wavesurfer.js@8.0.5` (BSD-3, pinned);
- scene thumbnails on the B-roll track, zoom and playhead (already there), split / trim / delete /
  reorder / caption text (already there) and "Swap tool" (the existing Generate-with dialog);
- a **Versions** panel (history, compare side by side, restore, approve) and an **Apply comments**
  dialog (planned changes, credit cost, confirm).
`@xzdarcy/react-timeline-editor` and `@hyperframes/player` were checked (MIT / Apache, React 18+);
the current timeline already covers their features without a second timeline model, so they are
not added now (see §7). Never used: AGPL/GPL editors (OpenChatCut, Palmier), Twick, designcombo.

## 5. Settings, credits, permissions

- `settings.videoStudio.library` (owner / admin, Studio → Settings → Library card):
  `maxSkills`, `maxSkillZipMb`, `maxReferences`, `maxReferenceMb`, `maxReferenceSeconds`. Each is
  capped by the org's plan (`studioLibraryLimits`): Starter 10 / 10 MB / 5 / 60 MB / 90 s,
  Growth (and trials) 30 / 25 MB / 20 / 140 MB / 180 s, Business and custom 100 / 25 MB / 60 /
  140 MB / 180 s. The card shows the plan's ceiling next to each control.
- New AI ops (all count toward the marketing budget, `MARKETING_OPS`): `video_studio_skill_draft`,
  `video_studio_reference_analysis`, `video_studio_revision_plan`, `video_studio_qa`. Reference
  analysis is a media call: `assertStudioSpendAllowed` first with its estimate. Paid clips from
  comments use the existing `estimateCredits` / `assertStudioSpendAllowed` path. Flow = 0 credits.
- Same guard as the rest of the studio (`MANAGE_MARKETING`, module `videoStudio`). Skills and
  references: anyone with the permission can add; edit / delete by the creator or owner / admin.
  Comments: anyone can add / resolve; edit / delete own (owner / admin any).

## 6. MCP tools (same permissions, hidden while the module is off)

33 new tools, all tiered (`tool-tiers.source.json` → `node scripts/check-employee-tiers.mjs --write`),
each with an MCP hint on the studio pages:

| Area | Tools (file) |
| --- | --- |
| Skills, references, brief (`mcp-video-studio-library.tools.ts`) | `studio_list_skills`, `studio_get_skill`, `studio_import_skill` (zip / md, parse only), `studio_draft_skill_ai`, `studio_save_skill` (confirm), `studio_copy_starter_skill`, `studio_add_skill_rule` (confirm), `studio_delete_skill` (confirm), `studio_list_references`, `studio_get_reference`, `studio_upload_reference` (video or photo, link or base64), `studio_analyze_reference` (confirm, spends), `studio_delete_reference` (confirm), `studio_set_project_brief`, `studio_make_voiceover` (Gemini voice) |
| Review loop (`mcp-video-studio-review.tools.ts`) | `studio_list_comments`, `studio_add_comment`, `studio_resolve_comment`, `studio_delete_comment` (confirm), `studio_apply_comments` (dry run by default; `ops` in a dry run prices QA fixes; apply needs confirm + confirmCostUsd), `studio_list_versions`, `studio_save_version`, `studio_compare_versions`, `studio_restore_version` (confirm), `studio_approve_version` (confirm), `studio_run_qa`, `studio_run_critic` |
| Edit my video + translate (`mcp-video-studio-translate.tools.ts`) | `studio_list_library_videos`, `studio_import_video`, `studio_translate_languages`, `studio_translate_quote`, `studio_translate_video` (confirm + confirmCostUsd when paid), `studio_get_translation` |

## 6a. Gemini voice (owner, 2026-11-12)

The cheaper voice: `tts/gemini-tts.provider.ts` (Gemini TTS, the org's own Gemini key, 30 prebuilt
voices, Hindi and English, about $0.025 per 1000 characters on Flash vs about $0.10 on
ElevenLabs). It is the new default voice provider (`faceless.ttsProvider = 'gemini'`); orgs that
saved ElevenLabs keep it, and when the picked provider has no key the narration falls back to the
Gemini voice. No cloning (ElevenLabs stays for members' own voices). Text → MP3 voice-over:
`POST /video-studio/voiceover` and MCP `studio_make_voiceover` (confirm, spend checked; the MP3 is
stored under `studio/<org>/voiceovers/` and returned as base64 when small).

## 6a2. Higgsfield and the provider fix (2026-11-12)

- **Higgsfield** is a B-roll video provider (`providers/higgsfield.provider.ts`): api.higgsfield.ai,
  `Authorization: Key <id>:<secret>` (saved as `ID:SECRET` in Settings → AI → video keys, tested
  on save), Seedance 2.0 text- and image-to-video, polled at `/requests/<id>/status`. Prices are
  estimates (about $0.15 / s); it is used only when picked, never as a silent fallback. More
  Higgsfield models are one price-table entry each (their route as `endpoints`).
- **Fix:** Veo, fal, Replicate and Runway were missing on prod ("\"veo\" is not an AI video
  provider"): the registry built its map in the constructor, where providers injected through
  forwardRef are not built yet. The map is now built on first use, and the boot smoke test checks
  every video and voice provider by id in the real module graph.

- **Higgsfield is platform-only** (owner, 2026-11-12): the key lives only in Super Admin → AI platform
  (`mediaKeys.higgsfield`, migration 0378 adds it to `ai_provider`), works for every org and is
  charged in credits at `higgsfield:*` $0.15/s (edit in System Console). Orgs cannot save their own
  Higgsfield key (providerKeys.higgsfield is refused) and there is no Connected Apps route.

## 6a3. Own pictures and clips in scenes (owner, 2026-11-12)

Before this, brief "extra assets" were saved but no step used them, and the app had no way to add
one. Now (`video-studio/assets/`):

- **Add**: Brief card → "Your pictures and clips" (upload, several at once, or a https link), or MCP
  `studio_add_project_asset` (fileUrl or base64). PNG / JPG / WebP up to 15 MB, MP4 / MOV / WebM up
  to 140 MB (the API body limit), at most 10 per video. Stored privately at
  `studio/<org>/assets/<project>/<uuid>.<ext>`; `source.extraAssetInfo[key]` keeps kind, note, size
  and length. Each file has a note ("what it shows") that the AI reads.
- **Place** (Claude decides): when the script is written (AI or own script), Claude sees every
  file (a clip as one frame, 1280 px) and returns, per line, the file, a focus box (the part to
  show large) and, for app screens, a click point (`STUDIO_OPS.assetPlace`, a few cents). Cleaned by
  `cleanPlacements` (real lines and files, one file per line, a file on at most 3 lines, click only
  inside the focus). Dry run / no Claude / error: files go over the body lines in order.
  `studio_place_project_assets` (or the Brief button) places them again without a new script.
- **Slots**: an own file becomes a `product_photo` / `product_video` slot with `assetKey`, `focus`,
  `pointer` (kept through script edits). The B-roll plan makes it ready at once (no AI, no cost).
- **Render** (`render/filter-graph.ts` `focusLayout`): the full frame blurred and darkened behind;
  the focus shown whole (never cut) at up to 92% x 74% of the frame, a little above the middle. A
  picture starts on the whole screen and zooms smoothly into the focus (smoothstep, frame-exact with
  zoompan); then a cursor glides in from the lower right and clicks (gold ring). Cursor and ring are
  small PNGs kept as base64 (`render/pointer-art.ts`). A clip is shown cropped to its focus.
- **Memory** (2026-11-12, after a 70 s reel render was killed for memory on prod): each focused
  file is made first by its own small ffmpeg (`focusClipArgs`, 2 threads, ~400 MB peak, cursor
  included) and then placed like a clip; B-roll clip inputs use one decoder thread and their
  timeline place as `-itsoffset`; the zoom source is at most 2600 px. Measured on an 18-scene,
  70 s 1080x1920 reel: 2.8 GB → 1.6 GB peak for the main command. With the A-roll built one clip
  at a time (9ef295bea) and ffmpeg's `oom_score_adj 1000`, a render can no longer take the API down.
- Removing a file (app or `studio_remove_project_asset`) takes it out of the brief and its scenes
  and deletes the stored copy.
- Specs: `assets/studio-assets.util.spec.ts`, `render/focus-render.smoke.spec.ts` (real ffmpeg),
  MCP cases in `mcp-video-studio-library.spec.ts`.

## 6a4. Reel test fixes (owner, 2026-11-12)

- **Caption timing (Gemini voice)**: Gemini sends no word times. The voice's real pauses
  (ffmpeg `silencedetect`) now place the phrase breaks (`tts/word-timing.util.ts`
  `pauseAlignedWordTimings`), then a short transcription of the narration (`STUDIO_OPS.transcribe`,
  about a cent) gives the real times and the script's own words take them (`alignToHeard`; kept
  as the estimate when under half the words match or the call fails).
- **Split lines**: a long line is split in two; an own focused file now runs on over the second part
  (no plain frame).
- **Music**: when music is on and the org has no track, the Studio adds the free CC0 starter tracks
  (Openverse, one per mood) once and picks from them.
- **Starter skill**: "App or software explainer" (`starter:app-explainer`): one step per line over
  its screenshot, zoomed, with the click; no AI-drawn screens.

## 6a5. Landscape screen explainers (owner, 2026-11-12)

The first reel (9:16, desktop screenshots, blurred copy behind, zoom out and in on every line) was
hard to follow. In a landscape frame (16:9, 1:1) a focused own picture is now filmed like a screen
recording (`cameraLayout` / `cameraClipArgs` in `render/filter-graph.ts`): the picture fills the
frame (a picture wider than the frame gets plain margins), the camera glides from the whole screen
to the focus (at most 2.2x in, so the viewer keeps their bearings), then the cursor clicks.
Consecutive scenes of the same picture continue from where the camera stopped, with no fade between
them. 9:16 keeps the fit-over-blur layout. "Scenes: upload" builds never get an AI picture or clip
(a stray one shows the nearest own file).

## 6b. Parallel build (2026-11-12)

The work was split over cloud sessions, merged on the lead branch:
`harshit/studio-review-backend` (review loop backend, §4), `harshit/studio-translate` (import my
video + translate with lip sync, `translate.md`), `harshit/studio-web-library` (one-box start,
storyboard, skills and references library, brief, @product chips), `harshit/studio-web-review`
(the review editor).

## 7. Not done / later

- **Mobile** (watch versions and comment in the Flutter studio screen): not in this change. The
  API and MCP tools are ready for it.
- `speed` comments become notes: Timeline v1 and the render engine have no playback rate.
- Re-render is a full 480p preview pass of the cut (one ffmpeg graph); only the changed scenes are
  made again. The preview starts by itself once they are ready.
- `@xzdarcy/react-timeline-editor` and `@hyperframes/player` were not added (one timeline model
  today, and no proof yet that the player matches the render). `wavesurfer.js@8.0.5` was added.
- Waveforms are decoded in the browser; long takes decode once per file. Server-side peaks would
  be cheaper later.
- Link download takes direct video / photo file links only (no YouTube / Instagram pages).
- Translation: HeyGen lip sync and ElevenLabs dubbing were never called for real (mock only);
  videos over 3 minutes need the take limit raised; local disk storage cannot give HeyGen a link.
- Pending skill images (parsed, never saved) stay under `skills/pending/`; a cleanup sweep is later.
- With no skill or reference picked, AI scene prompts keep the original stone showroom setting.
- Range comments are made on the web timeline only; the phone taps a point.
- The design skills (`frontend-design`, UI review) were not installed in the build sessions; every
  screen was reviewed by hand on Playwright screenshots at 390×844, 1024, 1280 and 1440 wide
  (`docs/video-studio/screens/`, mocked API).

## 8. Owner checks (need real AI, by hand)

1. Studio → References → upload a reel → Analyse: check the style profile (real Gemini call).
2. Studio → Skills → Import your VentaIQ Flow Reel zip → review → Save. Pick it in a new video's
   Brief, write the script, run the AI edit.
3. Edit step → add a comment on a scene ("make this a 3D cutaway of the dashboard") → Apply
   comments → check the plan and cost → confirm → allow the Flow batch in Chrome → v2 lands.
4. Compare v1 / v2, Approve, then Publish → QA card.
5. Edit a video I already have: upload a finished Hindi reel → it opens as one clip with captions →
   Translate → English with lip sync (needs HeyGen connected in Settings → Connected Apps) → check
   the new "(English)" video and its lip sync.
6. References → upload a photo (a post you like) → Analyse → check its look profile.
