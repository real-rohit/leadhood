# AI + Human Video Studio: plan

Owner goal: the owner, a manager or the social team spends about 30 minutes in the morning and gets
one finished, natural-looking social video from one take (three at most). The AI writes the script;
the person reads it on a teleprompter; the AI cuts, grades, adds B-roll, captions, music and an end
card; the person fixes anything in a timeline editor; then it renders and goes to posts, Status and
the Videos tab.

Exploration notes (file-level maps) live in the shared notes folder: `explore-videos.md`,
`explore-heygen-social.md`, `explore-ai-keys.md`, `explore-storage-upload.md`,
`explore-platform.md`, `explore-mobile.md`.

## 0. Revision 2 (owner decisions, 2026-11-11). This overrides the sections below.

- **Timeline v1 is the project's EDL.** It is shared with five cloud sessions, all of which build on
  their own branches from master:

  | Branch | Builds |
  |---|---|
  | vs-research | `docs/video-studio/libraries-research.md` |
  | vs-render | `backend/src/modules/video-studio/render/` |
  | vs-web-recorder | `frontend/src/components/video-studio/recorder/` |
  | vs-mobile-recorder | a Flutter recorder feature folder |
  | vs-editor | `frontend/src/components/video-studio/editor/` |

  The types live in `studio.types.ts` (`TimelineV1`): integer milliseconds, R2 media keys, a look
  `{preset, intensity}`, audio `{denoise, targetLufs, music?}`, `aroll[]`, `broll[]` with a
  transition, `captions{styleId, words}` and `overlays[]` (logo, lower_third, cta, text).
  `studio_projects.timeline` holds pure v1. `timeline_meta` maps each B-roll id to its asset and
  slot.
- **Render**: the vs-render engine (ffmpeg: LUT looks, loudnorm, ducking, Ken Burns, transitions,
  ASS word captions, overlays, 480p preview + 1080p final) replaces the ffmpeg + HyperFrames design
  in §2. This session keeps only `studio-render.service.ts`. That service resolves media keys,
  calls the engine, saves the material and video rows, and runs the hand-off. Until the branch is
  merged, it calls a small `StudioRenderEngine` port with a minimal fallback engine.
  HyperFrames stays only for product showcase clips.
- **Recorders and editor**: the web and phone recorders and the web editor come from the vs-*
  branches. This session wires them: Studio pages and screens, chunked uploader, mediaResolver and
  editor actions (save, swap or regenerate B-roll).
- **AI video providers**: B-roll generation goes through a provider interface
  (`video-studio/providers/`). Veo is one provider. The others are fal.ai (an aggregator: Kling,
  Luma, Seedance, MiniMax Hailuo, Wan), Replicate, Runway, and HeyGen through Connected Apps (OAuth
  MCP only). A `mock` provider covers dry runs.
  - Each model lists its price per second, minimum and maximum clip length, supported aspects,
    image-to-video, text-to-video and audio.
  - The cost is shown before generating, and the per-video cap stays (`maxAiVideoUsdPerVideo`).
  - Provider and model are chosen in the Studio settings.
  - Keys are read only through the AI key / settings service, because keys may move to Super Admin
    platform keys with optional bring-your-own-key.
- **Merging**: the owner is asked before any vs-* branch is merged into this branch. All tests run
  here, on one local server.

## 1. Feature flag (owner decision: Super Admin only)

- Org module key **`videoStudio`** in `backend/src/modules/admin/org-modules.registry.ts`, group
  `Modules`, `default: false`, env kill switch `VIDEO_STUDIO` (unset = allowed, `false` = off
  everywhere). **OFF for every org** until a Super Admin turns it on for that org.
- Only Super Admin can turn it on: the existing Super Admin modules screen (it renders from the
  registry, so the toggle appears automatically) and the existing super-admin-only MCP tools
  `get_org_modules` / `update_org_modules`. Org owners and admins cannot switch it on themselves.
  Its label and description get i18n entries next to the other module labels.
- `backend/src/modules/video-studio/video-studio-flags.ts`: `videoStudioEnabled(settings)`,
  `assertVideoStudioEnabled(settings)` (403 with the message *"The AI + Human Video Studio is not
  enabled for this organization. A VentaIQ Super Admin can turn it on."*).
- Gates:
  - **Backend**: every `video-studio` controller route calls `assertVideoStudioEnabled`. The only
    exception is `GET /video-studio/config`, which returns `{ enabled: false }`.
  - **Queue**: the processor skips jobs for orgs where the flag is off.
  - **MCP**: the studio tools are hidden in `McpExecutorService.hiddenTools()` when the flag is off.
    If called anyway, they return the same "not enabled for this organization" error.
  - **Web**: the Studio pages and the "Record yourself" card in the video chooser show only when
    `config.enabled`. Otherwise the page shows "not enabled, ask VentaIQ".
  - **Mobile**: the Studio entry is hidden unless `config.enabled`. The screens also handle a 403.

## 2. Flow and where each part runs

```
Script (AI, sync API) -> approve -> Record 1-3 takes (web webcam / phone camera, chunked upload)
  -> [queue video-studio: process]
     proxy -> transcribe (word timestamps) -> pick best take/segments per line -> auto-cut
     -> grade + audio analysis -> B-roll plan -> generate AI clips (Veo / Imagen / showcase, capped)
     -> build timeline  => status 'editing'
  -> Timeline editor (web) -> [queue video-studio: render] -> marketing_materials row + marketing_videos
     row (template 'studio') -> Videos tab, "Use in post", Status, optional auto social draft
```

- **Queue `video-studio`** (new, separate from `video-render`, so a long studio job never blocks
  product videos). It runs at concurrency 1 with a 20-minute lock and a stale sweep that only fails
  jobs older than 30 minutes. Jobs are `process`, `generate-asset`, `poll-asset`, `render` and
  `recover-stale`. The processor is registered only when `DISABLE_BACKGROUND_WORKERS !== 'true'`,
  the same pattern as `videos.module.ts`.
- **Render location**: inside the backend container, which already ships `ffmpeg`, Debian
  `chromium` and Noto fonts. This is the same place as the existing HyperFrames and caption renders.
  The pipeline is designed to keep memory low:
  1. **ffmpeg** trims and concatenates the A-roll, applies the grade (`eq`, `colorbalance`,
     `curves`, `vignette`), cleans the audio (`highpass`, `afftdn`, `loudnorm`), places the B-roll
     (images get Ken Burns with `zoompan`; clips go `full`, `pip` or `split`) and fits the aspect
     (`scale` + `crop`).
  2. **HyperFrames** renders one transparent WebM overlay with the captions, logo and CTA end card.
     This reuses `buildCaptionsComposition`, `VideosService.brand()` and the outro scene.
  3. **ffmpeg** composites the overlay, mixes the music with ducking (`sidechaincompress`) and
     writes H.264 + AAC with `-preset veryfast`.
  - Every step streams files on disk in a per-job temp dir (`VideoRendererService.workDir`). Nothing
    holds full videos in RAM.
  - Limits: 3 min of output, 10 min per ffmpeg step, 1 render at a time per box.
- **Prod risk**: the prod VPS has 8 GB and 2 CPUs (shared with Postgres). A 60 s 1080p render takes
  about 2-4 min. If load becomes a problem, the `video-studio` queue can later move to its own
  worker container with the same image and `STUDIO_WORKER_ONLY=true`. That is not in v1.

## 3. Reuse map

| Need | Reuse |
|---|---|
| Script writing | `SocialContentService.buildContext()` (brand voice, social AI profile), `MarketingOffersService.liveOffers()`, `SocialIdeasService`, `heygen-script.util.ts` prompt ideas, `AiCoreService.generateStructured` |
| Word timestamps | `AiCoreService.transcribeWordTimings` → new `transcribeWordTimingsLong` (chunks of ~60 s, offset-merged, op type parameter) |
| Captions | `captions-align.util.ts`, `captions-composition.util.ts`, caption settings (`get_video_caption_settings`) |
| Music | `VideoMusicService` library + `musicMixArgs` (studio adds ducking) |
| Brand / logo / end card | `VideosService.brand(orgId)`, `loadCompanyLogo()`, outro scene in `video-composition.util.ts` |
| Product B-roll | `MediaService.listProductMedia()`, `productMediaListToUrls()` |
| Renderers | `HyperframesRendererService.render(dir, out, onProgress, 'webm')`, `probeVideo`, `overlayCaptions` pattern |
| Saving the result | material insert pattern from `HeygenVideosService.pollOne` / `videos.service.ts`; key `products/{org}/marketing/...` |
| Posting | `SocialPostsService.create()`, `WhatsappStatusService.addPost()` / `mirrorToSocial()` |
| Budget | `assertSpendCapNotExceeded`, `logUsage(costOverrideUsd)`, `MARKETING_OPS`, `SERVICE_OPERATIONS` |
| Upload pattern | raw octet-stream route in `products/media.controller.ts`; web `uploadProductFiles()`; phone `ApiService.uploadProductMedia` |

## 4. Data (migration `0317_video_studio.sql`, additive, `IF NOT EXISTS`)

The tables are below. The drizzle definitions are in `schema/video_studio.ts` and the JSON shapes
in `modules/video-studio/studio.types.ts`.

- `studio_projects`: title, status, aspect, language, `source`, `script`, `settings` (project
  overrides), `timeline`, `best_take_plan`, step/progress/error, `cost_usd`, `video_id` →
  `marketing_videos`, `material_id` → `marketing_materials`, `social_post_id`, soft delete.
- `studio_takes`: one row per take (max 3 per project). Holds `storage_key` (raw), `proxy_key`
  (720p editor copy), probe info, recording `checks`, `transcript` (words with timestamps) and
  `score`.
- `studio_uploads`: chunked upload sessions (S3 multipart id, parts with etags, expiry).
- `studio_assets`: B-roll files per slot. Kinds are `product_photo`, `product_video`, `showcase`,
  `ai_image` and `ai_video`. Each row records the prompt, the Veo operation name, the estimated and
  real cost, and `dry_run`.
- Org defaults live in `organizations.settings.videoStudio` (`StudioOrgSettings`, defaults in
  `STUDIO_DEFAULT_SETTINGS`). Every key has a control on the Studio settings card.
- A finished video is a `marketing_videos` row with `template = 'studio'` and
  `options.studio = { projectId }`, plus the usual `marketing_materials` row. The Videos tab, "Use
  in post" and Status then work unchanged.
- Raw takes live under a new **private** prefix, `studio/{org}/{project}/...`, never `products/`,
  and never become marketing materials (AI and Status pick only from active materials). A daily
  cleanup cron deletes raw takes and generated temp files after `keepRawTakesDays` (default 30).
  The final render is kept.

## 5. Upload of takes (large files)

The current limit is a 140 MB Fastify body, and existing uploads are single-buffer. Takes can reach
400 MB, so uploads go in parts through the API:

1. `POST /video-studio/projects/:id/takes` creates the take row and starts an S3 multipart upload
   (new `StorageService.createMultipartUpload`). It returns `{ take, uploadId, partBytes: 8 MB }`.
2. `PUT /video-studio/uploads/:uploadId/parts/:n` takes raw `application/octet-stream` (8 MB). It is
   resumable: a re-sent part replaces the old one.
3. `POST /video-studio/uploads/:uploadId/complete` completes the multipart upload and marks the
   take `uploaded`.

This needs no R2 CORS change and works through the 600 s Traefik timeout. It also never buffers
more than one part in RAM. `inferMimeType` learns `webm` and `m4v`. The storage proxy allow-list
learns `studio/`. The editor plays the proxy through a signed GET link.

## 6. AI and spend (Gemini, org's own keys)

- All calls go through `AiCoreService`: they check the spend cap first and log usage with
  `costOverrideUsd`. New operation names (`STUDIO_OPS`) are registered in `SERVICE_OPERATIONS`
  (routing) and `MARKETING_OPS`, so they count toward the marketing monthly budget and per-service
  caps.
- New `AiCoreService` methods:
  - `transcribeWordTimingsLong`
  - `generateStudioImage`: Gemini image / Imagen, text-to-image plus optional product reference
    image.
  - `startVeoClip`: `models/{veo}:predictLongRunning`, which returns an operation name.
  - `pollVeoClip`: `GET operations/{name}`, then downloads the clip.
  - `estimateVeoCostUsd`
- New model settings `videoModel` (default `veo-3.1-fast-generate-preview`) and `studioImageModel`
  each get a box on the AI model settings page. Keys stay write-only.
- **Veo cost and limits.** These are estimates to verify on Google's current pricing page before the
  first real call. The price table is a constant in code.
  - Veo 3 Fast is about **$0.15 per second** (with audio higher); Veo 3 standard is about $0.40/s.
  - Clips are 4-8 s, so one 6 s fast clip is about **$0.90**.
  - Images (Gemini Flash Image / Imagen) are about $0.04 each.
  - Defaults: `aiVideo` **off**, `maxAiVideoClips` 2, `maxVeoUsdPerVideo` $1.50, so at most one or
    two fast clips per video.
  - Before generating, the service estimates the cost. It refuses if the estimate would cross the
    org day cap or the per-video cap, because the existing cap is checked only before a call and
    could overshoot. Tripping the org day cap would pause customer-reply AI. The estimate is shown
    in the UI and via MCP before the person confirms.
  - A Veo job takes about 1-3 min. It is polled by the `poll-asset` job every 15 s, for 10 min at
    most.
- **Dry run**: env `VIDEO_STUDIO_AI_DRY_RUN=true` (tests, local). No paid media call is made.
  - Script and take picking return deterministic fakes.
  - Transcription spreads the script words evenly across the take duration.
  - Veo and image steps make placeholder clips locally with ffmpeg (`color` + `drawtext`) and
    mark `dry_run = true`, `cost_usd = 0`.
  - **No real Veo call happens without the owner's OK and a stated cost.**

## 7. API (`/api/video-studio`, guards `JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard`, `MANAGE_MARKETING`; settings writes owner/admin)

| Method | Path | Does |
|---|---|---|
| GET | `/config` | `{ enabled, settings, canEditSettings, veoAvailable, dryRun }` |
| PUT | `/settings` | update org defaults (partial, merged with `definedOnly`) |
| GET | `/projects` | list (`?status=`) |
| POST | `/projects` | create `{ title?, aspect?, source }` |
| GET | `/projects/:id` | `{ project, takes, assets }` |
| PATCH | `/projects/:id` | `{ title?, aspect?, settings?, script? }` |
| DELETE | `/projects/:id` | soft delete |
| POST | `/projects/:id/script/generate` | AI script `{ source? }` |
| POST | `/projects/:id/script/rewrite-line` | `{ lineId, instruction }` |
| POST | `/projects/:id/script/approve` | status → `ready_to_record` |
| POST | `/projects/:id/takes` | start a take upload `{ mimeType, totalBytes, device, checks }` |
| PUT | `/uploads/:uploadId/parts/:n` | raw part |
| POST | `/uploads/:uploadId/complete` | finish the take |
| DELETE | `/takes/:takeId` | remove a take |
| GET | `/takes/:takeId/url` | signed play link (proxy if ready) |
| GET | `/projects/:id/estimate` | AI B-roll cost estimate |
| POST | `/projects/:id/process` | run the AI edit `{ fromStep?, confirmCostUsd? }` |
| PUT | `/projects/:id/timeline` | save editor changes |
| POST | `/projects/:id/broll/:slotId/swap` | `{ kind, productId?, assetId?, prompt? }` |
| POST | `/projects/:id/broll/:slotId/regenerate` | `{ prompt?, confirmCostUsd? }` |
| GET | `/assets/:assetId/url` | signed link |
| POST | `/projects/:id/render` | queue the final render |
| POST | `/projects/:id/handoff` | `{ channels, placement?, caption?, scheduleAt? }` → social post draft / Status post |

Socket event `studio:project:updated` `{ projectId, status, step, progress }` goes to the org room.

## 8. MCP tools (same permissions as the app, hidden while the flag is off)

| Tool | Does |
|---|---|
| `studio_get_config` | studio config |
| `studio_update_settings` | org defaults |
| `studio_list_projects` | list projects |
| `studio_create_project` | new project |
| `studio_get_project` | one project |
| `studio_write_script` | AI script |
| `studio_update_script` | edit the script |
| `studio_estimate_cost` | B-roll cost estimate |
| `studio_process_project` | AI edit (needs `confirmCostUsd` when AI clips cost money) |
| `studio_update_timeline` | save timeline changes |
| `studio_swap_broll` | swap a B-roll clip |
| `studio_regenerate_broll` | regenerate a B-roll clip |
| `studio_render_project` | render |
| `studio_handoff_project` | send to posts / Status |
| `studio_delete_project` | delete |

- Recording is device-only. There is no MCP tool for it; MCP can list takes.
- Tool tiers go in `tool-tiers.source.json`; Veo spend tools are marked as spend.
- The Super Admin toggle is the existing `update_org_modules`.
- MCP hints: new pages `/dashboard/social/studio` and `/dashboard/social/studio/[id]` get entries
  in `hints.ts` and titles in `webMcpHints.ts`.

## 9. Web (Next.js)

- `/dashboard/social/studio`: project list, "New video" (topic, products, offer, idea, length,
  aspect, tone) and the Studio settings card (all `StudioOrgSettings` keys, owner/admin).
- `/dashboard/social/studio/[id]`: stepper **Script → Record → AI edit → Edit → Publish**.
  - **Script**: the AI writes it; every line can be edited or rewritten with one click; B-roll slots
    can be edited.
  - **Record**:
    - Webcam with a framing guide (eye line, head box, distance check, light meter from canvas luma,
      noise meter from an `AnalyserNode`).
    - Teleprompter: speed, font size, mirror, countdown, and voice follow (Web Speech API when the
      browser has it, else timed auto-scroll).
    - Up to 3 takes with chunked upload and progress. "Upload a file instead" is the fallback, also
      used for tests.
  - **AI edit**: step progress, the cost estimate with a confirm, and take scores.
  - **Edit**: timeline with A-roll, B-roll, captions and music tracks.
    - Trim, reorder, swap or regenerate B-roll, change layout.
    - Look presets and sliders, aspect 9:16 / 1:1 / 16:9, caption style, music picker and volume,
      logo, end card.
    - Live preview (HTML video plus CSS overlays).
  - **Publish**: render progress, preview, "Post to Facebook / Instagram (Reel) / WhatsApp Status"
    as a draft, and a link to the Videos tab.
- The video chooser in the Videos tab gets a third card, "Record yourself (AI Studio)", shown only
  when enabled.
- i18n files: `webStudio.ts`, `webStudioRecorder.ts`, `webStudioEditor.ts`, `webStudioProcess.ts`,
  with English, Hinglish and Hindi for every key. Code strings are English only.

## 10. Mobile (Flutter)

- New packages `camera` and `wakelock_plus`. This needs a new APK/iOS build; a Shorebird patch is not
  enough. iOS camera/mic usage strings are reworded.
- `mobile/lib/features/social/studio/` screens:
  - project list
  - project screen: script view, takes, status, preview, send to post
  - recorder: front `CameraPreview`, teleprompter in the top third, framing guide, countdown, speed
    and font size, mirror, up to 3 takes, 720p
  - take review
  - streamed chunked upload (`File.openRead()` in 8 MB parts)
- The timeline editor stays on the web; the phone shows "Edit on web" and a simple
  "approve AI edit → render".
- The entry is a "Video Studio" button on the Social screen, shown when `config.enabled`.
- i18n: `frontend/src/i18n/app/mobileStudio.ts`, `mobileStudioRecorder.ts`, then
  `node scripts/export-te-messages.mjs`.

## 11. Workstreams (Revision 2: one agent each, separate files)

| # | Workstream | Owns (only these files) |
|---|---|---|
| B1 | Script AI | `video-studio/studio-script.service.ts`, `studio-script.util.ts` (+spec) |
| B2 | Upload + storage | `infrastructure/storage/*`, `video-studio/studio-upload.service.ts`, `studio-upload.controller.ts`, `studio-cleanup.service.ts` (+spec) |
| B3 | Transcribe + take picker | `video-studio/studio-transcribe.service.ts`, `studio-takes.util.ts` (+spec) |
| B4 | Auto-cut + Timeline v1 build | `video-studio/studio-cut.util.ts`, `studio-timeline.util.ts` (+specs) |
| B5 | AI core media + provider keys | `ai/services/ai-core.service.ts`, `ai/utils/ai-service-routing.util.ts`, `ai/utils/ai-model-settings.util.ts`, `social/content/social-spend.service.ts` (MARKETING_OPS), AI settings web page |
| B6 | B-roll planner + generation | `video-studio/studio-broll.service.ts`, `studio-broll-plan.util.ts` (+spec) |
| B7 | Product showcase clips | `video-studio/studio-showcase.service.ts`, `studio-showcase.util.ts` (+spec) |
| B8 | Render adapter | `video-studio/studio-render.service.ts`, `studio-render-engine.port.ts`, `studio-render-fallback.ts` (+spec) |
| B10 | Module, orchestration, controller, processor, settings | `video-studio/video-studio.module.ts`, `video-studio.service.ts`, `video-studio.controller.ts`, `video-studio.processor.ts`, `studio-settings.util.ts` (+spec), `app.module.ts` |
| B11 | Social hand-off + library | `studio-handoff.service.ts`, `social/` placement, `whatsapp-status`, `schema/marketing_videos.ts`, frontend `services/videos.service.ts`, `VideoLibrary.tsx`, `i18n/app/webStudioLibrary.ts` |
| B12 | MCP tools + gating + tiers | `mcp/mcp-video-studio.tools.ts`, `.executor.ts`, MCP wiring files, tool tiers |
| B13 | AI video providers | `video-studio/providers/**` (interface, registry, veo, fal, replicate, runway, heygen, mock, price table) (+specs) |
| F1 | Web pages, list, script editor, settings card | `app/dashboard/social/studio/**`, `components/social/studio/{StudioShell,StudioProjectList,NewProjectDialog,ScriptEditor,StudioSettingsCard,StudioStepper,StudioNotEnabled}.tsx`, `i18n/app/webStudio.ts` |
| F2 | Recorder + editor wiring | `components/social/studio/steps/{RecordStep,EditStep}.tsx`, `utils/studio-upload.ts`, `utils/studio-media-resolver.ts`, `i18n/app/webStudioSteps.ts` |
| F4 | AI-edit progress, cost confirm, render, publish | `components/social/studio/process/**`, `i18n/app/webStudioProcess.ts` |
| F5 | Web wiring: hints, i18n index, chooser card, module label | `mcp-hints/hints.ts`, `webMcpHints.ts`, `i18n/app/index.ts`, `VideoKindChooser.tsx`, `webVideo.ts` |
| M2 | Phone: projects, upload, status, post, recorder wiring | `mobile/lib/features/social/studio/**` (no recorder UI), Social entry button, `i18n/app/mobileStudio.ts` |
| W | Memory watcher (all sessions) | notes folder only |
| R | Reviewer (1) | read-only |
| T | Shared test server (later, separate run) | `dist-tmp`, one backend, one next dev |

Shared contracts were written first by the lead: `studio.types.ts`, `video-studio-flags.ts`, the
schema, the migration and the journal entry, plus `frontend/src/services/video-studio.service.ts`.

### Service contract between agents (backend)

- `StudioScriptService.writeScript(orgId, userId, source, { language, targetSeconds, aspect }): Promise<StudioScript>`;
  `rewriteLine(orgId, script, lineId, instruction): Promise<StudioScriptLine>`
- `StudioUploadService.startTake(orgId, userId, projectId, { mimeType, totalBytes, device, checks })`,
  `uploadPart(orgId, uploadId, partNumber, buf)`, `complete(orgId, uploadId)`, `abort(orgId, uploadId)`
- `StorageService.createMultipartUpload(key, mime)`, `uploadPart(key, uploadId, n, buf)`,
  `completeMultipartUpload(key, uploadId, parts)`, `abortMultipartUpload(key, uploadId)`,
  `downloadToFile(key, path)`
- `StudioTranscribeService.makeProxy(orgId, take): Promise<{ proxyKey, durationSec, width, height }>`;
  `transcribeTake(orgId, take, script): Promise<StudioTranscript>`
- `studio-takes.util.ts`: `scoreTake(transcript, script, durationSec)`, `planTakes(takes, script): StudioTakePlan`
- `studio-cut.util.ts`: `markFillers(words, language)`, `buildArollCuts(plan, wordsByTake, autoCut): StudioArollClip[]`, `remapWords(aroll, wordsByTake): StudioWord[]`
- `studio-timeline.util.ts`: `buildTimeline(input): StudioTimeline`, `validateTimeline(t): string[]`, `timelineDuration(t)`
- `AiCoreService.transcribeWordTimingsLong(orgId, audio: Buffer, mime, { hintText, operationType })`,
  `generateStudioImage(orgId, prompt, { aspect, referenceImage?, operationType })`,
  `startVeoClip(orgId, prompt, { aspect, seconds, referenceImage?, operationType })`,
  `pollVeoClip(orgId, operationName)`, `estimateVeoCostUsd(seconds, model?)`. In dry run they
  return `{ dryRun: true }` without a network call.
- `StudioBrollService.plan(orgId, projectId)`, `estimate(orgId, projectId)`, `generate(orgId, assetId)`,
  `poll(orgId, assetId)`, `swap(orgId, projectId, slotId, input)`, `regenerate(orgId, projectId, slotId, prompt?)`
- `StudioShowcaseService.render(orgId, assetId): Promise<{ storageKey, durationSec }>`
- `StudioRenderService.render(orgId, projectId, onProgress): Promise<{ videoId, materialId }>`
- `studio-overlay.util.ts`: `buildStudioOverlayComposition({ timeline, brand, width, height }): string`;
  `studio-music.util.ts`: `duckedMusicArgs(...)`
- `studio-grade.util.ts`: `videoGradeFilter(grade)`, `audioCleanFilter(audio)`, `autoGradeFromStats(stats)`
- `StudioHandoffService.handoff(orgId, userId, projectId, { channels, placement, caption, scheduleAt })`
- `VideoStudioService` (B10) wires them and owns project CRUD, status, socket events and queueing.

## 12. Testing (one shared server, memory-guarded)

- Agents only write code and run `tsc --noEmit` through the lead's lock script (one at a time; waits
  while `MEMORY_PAUSE` exists or free memory is under 25%).
- After the build, one test agent:
  1. checks memory;
  2. runs one compile `tsc -p tsconfig.json --outDir ./dist-tmp`;
  3. runs the studio jest specs, backend lint for the touched files, frontend `tsc` + lint
     (includes `check-mcp-hints`), the tier check and `export-te-messages`;
  4. applies migration 0317 by hand on the local DB;
  5. starts one backend (`DISABLE_BACKGROUND_WORKERS=true`, `VIDEO_STUDIO_AI_DRY_RUN=true`, main
     `backend/.env`) and one `next dev --webpack`;
  6. runs the queued API checks and the e2e (turn the flag on for the local test org → script →
     upload a generated test take → process with mocked AI → render → social draft), with
     screenshots;
  7. stops everything and deletes `dist-tmp`.
- Background workers stay off, so the test agent runs the studio queue steps for the test project
  through a small local script that calls the processor directly. No real AI spend.

## 13. Rollout

- Merge straight to master after tests pass (owner rule), from a fresh `origin/master` worktree.
  Confirm with the owner right before pushing, because a push auto-deploys prod.
- Migration 0317 auto-runs on backend boot; check the Coolify deploy log after.
- The flag stays OFF everywhere. The owner turns it on for Stone eXpert when ready.
- Mobile needs a new APK (new native plugins): ask the owner; `[skip apk]` if not now.
- Still needs real checks: a real webcam in Chrome/Safari, a real phone camera, one real Veo clip
  (with the owner's OK and cost), the real Gemini transcription on a 2-3 min take, prod render time
  and memory, and a real FB/IG/Status post.

## 14. Revision 3 (owner, 2026-11-11): Faceless mode, voice cloning, Avatar mode

- **Project mode** (`studio_projects.mode`) is picked first when a project is made: **On camera /
  Faceless / Avatar**.
  - **On camera**: the flow above.
  - **Faceless**: the same AI script, no camera.
  - **Avatar**: the A-roll comes from the vs-avatar cloud branch (`frontend/src/components/video-studio/avatar/`
    and `backend/src/modules/video-studio/avatar/`). This session only wires it when the branch
    lands, after asking the owner.
- **Voice sampling** (table `studio_voices`, one per member):
  - The member makes a guided 1-2 min read of a sample text, with mic and noise checks and a
    required consent checkbox (the consent text is stored).
  - The sample is uploaded to a private `studio/` key, then ElevenLabs Instant Voice Clone creates
    the voice and the `provider_voice_id` is stored.
  - Re-record replaces the voice; delete removes it at ElevenLabs and soft-deletes the row.
- **Faceless pipeline**:
  1. A `narrate` step runs before `broll`. ElevenLabs text-to-speech, with timestamps, uses the
     member's clone or a stock voice and stores the narration key and word timings in
     `studio_projects.voice`.
  2. The rest is Timeline v1 with no `aroll`: the narration is the audio bed, with B-roll covering
     the full length, captions from the TTS word timings, music and an end card.
  3. The same editor and the same render are used.
- **Cheaper**: faceless B-roll defaults to the org's own product media with Ken Burns (`faceless.aiVideo`
  is false by default). The cost estimate shows the TTS cost (about $0.10-0.30 per 1k characters,
  an estimate to verify), so it is visibly cheaper than cuts heavy on AI video.
- **TTS provider interface**: `video-studio/tts/` holds the interface, an `elevenlabs` provider and
  a `mock` provider. The ElevenLabs key comes only through `AiCoreService.getVideoProviderKey`
  (extended to `'elevenlabs'`), the seam for Super Admin platform keys. Every test uses the
  dry-run mock. No real ElevenLabs call happens without the owner's OK.
- **MCP**: new tools `studio_list_voices`, `studio_delete_voice`, `studio_list_tts_voices` and
  `studio_set_project_voice`. `studio_create_project` gains `mode`. Voice cloning itself needs the
  device (recording + consent), so there is no MCP tool for it.
- These pieces are built as a second workflow after build v2 finishes, so no files collide.

## 15. Revision 4 (owner, 2026-11-11): top-notch animated captions and polish

- **One caption engine for preview and render.** `frontend/src/lib/studio-captions/` is a
  framework-free TypeScript module built on GSAP (SplitText, now free) and plain DOM.
  - It exports `mountCaptions(el, {words, emphasis, emoji, options, width, height}) → {seek(ms), play(), destroy()}`.
  - The web editor preview mounts it over the video.
  - The final render bundles the same file into the HyperFrames caption overlay composition, which
    renders a transparent WebM that is then composited.
  - ASS captions from vs-render stay only as a fallback.
  - Before adopting any library, check its licence. GSAP is now free, including SplitText. Use no
    Remotion code unless its licence allows it; reimplement the TikTok caption patterns instead.
  - The `hyperframes-registry` caption and kinetic-type blocks are a source to adapt.
- **10 presets**: `word_pop`, `karaoke`, `bounce`, `typewriter`, `keyword_emphasis` (auto-coloured
  product names, prices and numbers), `emoji_emphasis`, `slide_lines`, `glow_neon`,
  `boxed_highlight`, `clean_minimal`. Each has editable font, size, position, an IG/Reels safe area,
  brand colours, stroke and shadow, uppercase, words per line and speed (`StudioCaptionOptions`).
- **AI emphasis**: the script/timeline step chooses which words to emphasise (product names,
  prices, numbers, a CTA) and optional emoji. These are stored in `captions.emphasis` and
  `captions.emoji`, optional Timeline v1 extensions that renderers which don't know them ignore.
- **Polish toggles** (`StudioPolishSettings`, each with a UI control):
  - B-roll transitions
  - punch-ins on the A-roll at emphasis words (`TimelinePolishExt.punchIns`)
  - animated lower thirds
  - end card
  - whoosh/pop SFX on transitions, from a bundled CC0 SFX set stored under `studio/sfx/` (or the
    existing CC0 music library approach), with a volume control
- These are built in the second workflow, with a dedicated captions + polish workstream that does
  its own web research.

**Rev 4 update:** captions and motion polish are now built by the **vs-captions** cloud session:
- `frontend/src/components/video-studio/captions/`: one engine for both the preview and the
  headless render
- `backend/src/modules/video-studio/captions/`: transparent overlay for ffmpeg
- `docs/video-studio/captions-research.md`

It adds `captions.keywords?` and `captions.options?` to Timeline v1. This session does not build
the caption engine or the presets. It only keeps the settings toggles and UI (`StudioPolishSettings`)
and wires the branch in when it lands, after asking the owner. At merge time, the provisional
`TimelineCaptionsExt` (`emphasis`/`emoji`/`options`) in `studio.types.ts` will be aligned to
vs-captions' `keywords`/`options` shape.

## 16. AI credits seam (feat/ai-credits branch, commit 80f94b4c9, not merged)

When that branch lands, the studio's provisional `AiCoreService` seams map onto its public methods:

| Studio seam (provisional) | feat/ai-credits method |
|---|---|
| `getVideoProviderKey(orgId, vendor)` | `resolveMediaKey(orgId, vendor)` |
| `assertStudioSpendAllowed(orgId, usd, op)` | `assertCreditsFor(orgId, usd, op)`, plus `assertMediaSpend(orgId, op, usd)` right before each paid vendor request |
| `logExternalMediaUsage(orgId, {...})` | `logMediaUsage(orgId, { operationType, vendor, model, seconds/characters, costUsd })` |
| Price table in `providers/price-table.ts` | `mediaCostUsd(vendor, model, {...})`, with `estimateCredits(usd)` for "about N credits" in the UI |

- Veo is logged as vendor `gemini`, model `veo-…`.
- Both branches use migration number 0316. Whichever merges second renumbers; the studio becomes
  0317 if feat/ai-credits lands first.
- `ai_provider` enum values are added with `ADD VALUE IF NOT EXISTS` (safe to repeat).
