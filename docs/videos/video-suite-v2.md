# Video suite v2 — HyperFrames product videos, Videos tab redesign, HeyGen auto plan

Owner decisions (2026-11-03): use HeyGen **HyperFrames** (Apache-2.0, self-hosted, no fee) for
product (template) videos; redesign the Videos tab so the free product video and the HeyGen
avatar video are clearly different; add an automatic HeyGen video plan with owner instructions
and approval. Prod is a 2-CPU VPS: one render at a time, 1 HyperFrames worker.

Spike (scratchpad, macOS): a 15 s 1080x1920 composition (3 photo scenes with Ken Burns, wipe
transitions, slide-up text, price pill pop, circle-reveal end card) rendered in ~30 s with
`createRenderJob({ fps: 30, quality: 'standard', workers: 1 })` +
`executeRenderJob(job, projectDir, outFile)` from `@hyperframes/producer@0.9.8`, ~530 MB RSS.
Composition format: `#root[data-composition-id=main][data-start][data-duration][data-width][data-height]`,
child `.clip` elements with `data-start`, `data-duration`, `data-track-index`; a paused GSAP
timeline registered as `window.__timelines["main"]`.

## A. HyperFrames renderer + templates (backend, owner: renderer agent)

Files: `backend/src/modules/videos/**`, `backend/package.json` (+ lock), `backend/Dockerfile`
only if needed.

- Pin exact versions: `@hyperframes/producer@0.9.8`, `gsap` (exact). GSAP is bundled into each
  render project folder as a local file (never a CDN at render time). Fixed templates only — no
  user-facing animation editor (GSAP licence).
- Chrome: `chromePath = process.env.PUPPETEER_EXECUTABLE_PATH` (Docker: /usr/bin/chromium);
  never download a browser in Docker. Telemetry off if the package has a switch.
- `video-composition.util.ts` (pure): `buildComposition({ template, aspect, scenes, brand,
  style, transition, showPrice, showLogo, ctaText, headline, text }) → { html, assets[] }`.
  All user text HTML-escaped. Devanagari must render (Noto fonts are installed in Docker).
- Templates (same ids as today + new): product_spotlight, new_arrivals, testimonial, offer,
  showcase, plus **catalogue** (grid → zoom into each product) and **before_after**
  (two photos with a slider wipe). Each scene: Ken Burns variant (push-in / pull-out / pan
  left / pan right, chosen per scene), entrance animation for title / sub / price / CTA.
- Options (stored in marketing_videos.options, all optional, validated):
  `style: 'bold' | 'elegant' | 'minimal'` (fonts, sizes, scrim, pill shapes),
  `transition: 'wipe' | 'slide' | 'zoom' | 'fade' | 'mix'`, `showPrice` (default true when the
  product has a price), `showLogo` (org logo watermark from the brand, default true),
  `outro` (end card with business name + CTA, default true). Aspects: 9:16, 1:1, **4:5, 16:9**.
- Renderer: `HyperframesRendererService.render(projectDir, outFile, onProgress)`; the existing
  queue/processor and `VideosService.process` keep their flow (claim queued → rendering →
  done/failed, MP4 into Marketing Materials). Env `VIDEO_ENGINE=hyperframes|ffmpeg`
  (default hyperframes) keeps the current ffmpeg path as a fallback; a HyperFrames failure on
  one video does not switch engines silently — it fails that video with the message.
- **Preview**: `POST /videos/preview` (same DTO as create) → `{ html, durationSeconds }` built by
  the same builder with asset URLs that the browser can load (public/signed URLs) and a small
  script that plays the GSAP timeline in a loop. No render, no cost. MCP: template_video_create
  stays; add `template_video_preview` only if cheap (returns duration + scene list, not HTML).
- Template metadata endpoint `GET /videos/templates` → ids, which inputs each uses, allowed
  aspects/styles/transitions, max scenes — the frontend builds the wizard from it (labels come
  from i18n by id).
- Tests: pure builder spec (escaping, timings, scene count limits, aspect sizes); renderer
  behind a flag-gated spec (like video-renderer.render.spec).
- Before wiring: run one render inside a Linux container (`node:22-bookworm-slim` + chromium +
  ffmpeg + fonts-noto) to confirm Chromium on Linux works (BeginFrame or screenshot fallback)
  and note the time. One container, stop it after.

## B. Videos tab redesign (frontend, owner: frontend agent)

Files: `frontend/src/components/social/video/**` (new), `frontend/src/app/dashboard/social/page.tsx`
(Videos panel only), `frontend/src/components/social/SocialVideoMaker.tsx`,
`HeyGenVideoMaker.tsx`, `PostToStatusMenu.tsx`, `frontend/src/services/videos.service.ts`,
new i18n file `frontend/src/i18n/app/webVideo.ts` (keys `webVideo.*`) registered in
`frontend/src/i18n/app/index.ts` (also register `webVideoPlan` from C).

- Top: `VideoKindChooser` — two equal cards. "Product video" (Badge Free, ~1–2 min, from your
  photos) and "Avatar video" (Badge "Uses HeyGen credits", live credits + minutes; if HeyGen
  isn't connected the card says so and links to Connected Apps).
- Each opens in a Drawer (right, size xl; fullScreen on phones). Deep link
  `?tab=videos&make=product|avatar`.
- `ProductVideoWizard` (Stepper): 1 Style & shape (template cards from GET /videos/templates,
  aspect, style, transition) → 2 Content (products / photos per template rules, with counts) →
  3 Text (headline, line, CTA, show price / logo / end card) → 4 Preview (iframe `srcDoc` from
  POST /videos/preview, plays in a loop) → Make video.
- `AvatarVideoDrawer`: tabs "Make one" (existing HeyGenVideoMaker body) and "Auto plan"
  (mounts `HeyGenAutoPlan` from C, placeholder if not built yet).
- `VideoLibrary` (shared, below the chooser): filters (All / Product / Avatar, status), kind
  badge, status, duration, labelled buttons (Use in post, WhatsApp Status, Download, Delete —
  delete hidden for HeyGen rows with a one-line reason), failed rows show the error and a next
  step (Retry for product videos, "Make again" prefilled for avatar videos).
- Template names/descriptions move from hard-coded English in videos.service.ts to i18n.
  Colours: design-token names only (success, danger, warning, info, neutral, primary).
- Mobile: no side-by-side selects under 480 px; labelled buttons, not icon-only.

## C. HeyGen auto video plan (backend + one component, owner: heygen agent)

Files: `backend/src/modules/heygen-videos/**`, migration `0273_heygen_video_plan.sql` + journal +
schema file `backend/src/core/database/schema/heygen_plans.ts` (+ export in schema/index.ts),
new MCP files `backend/src/modules/mcp/mcp-heygen-plan.{tools,executor}.ts` (lead wires them),
`frontend/src/components/social/video/HeyGenAutoPlan.tsx`, i18n `frontend/src/i18n/app/webVideoPlan.ts`
(keys `webVideoPlan.*`).

- Table `heygen_video_plans` (one per org): enabled, days (0–6), time 'HH:mm', timezone (null =
  org), videosPerRun (1–3), topicSource ('new_products' | 'tag' | 'topics' | 'offers'), tag,
  topics (string[]), defaults: lookId, voiceId, language, seconds, aspect, title prefix,
  **instructions** (owner's own words, max 2000 chars), approvalMode ('approve' | 'auto'),
  monthlyMaxVideos, lastRunAt.
- Table `heygen_video_drafts`: plan id, org, topic (product id / topic text), title, script,
  status ('pending' | 'approved' | 'rejected' | 'made' | 'failed'), marketingVideoId, error,
  created/decided by/at.
- Worker (BullMQ repeat every 15 min, gated by DISABLE_BACKGROUND_WORKERS): when a plan's slot
  is due, pick topics (new products not used before, tag products, next topics, live offers),
  write scripts with `writeScript` (pass `instructions`), save drafts; approvalMode 'approve' →
  notify owners/admins; 'auto' → make the video right away through `HeygenVideosService.create`
  (respects whoCanUse via the plan creator's role, monthly minute cap, lock). Never more than
  monthlyMaxVideos per month.
- `writeScript` gets an optional `instructions` field (owner style rules, placed in the system
  prompt as "Owner's instructions — follow unless they ask to invent facts").
- Endpoints: GET/PUT plan, GET drafts, POST drafts/:id/approve (optional edited script/title),
  POST drafts/:id/reject, POST plan/run-now (writes drafts now). MCP tools for each (same
  permissions: MANAGE_MARKETING; approve needs whoCanUse).
- `HeyGenAutoPlan.tsx`: plan form (all fields), "Drafts to approve" list with edit-in-place,
  Approve (shows estimated minutes) / Reject, "Write drafts now".
- Approved/auto videos flow into the library and, through the Status plan's "HeyGen videos
  first", onto WhatsApp Status.

## Rules for all agents
- English UI/backend text; Hinglish/Hindi only in the i18n files (all three columns filled).
- Only your own files; if you need a shared file not listed, say so in your result instead.
- Do NOT run tsc/jest/npm installs/servers except the renderer agent's listed installs and the
  one Linux container render. The lead compiles and tests once.
