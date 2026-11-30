# Edit my video + Translate (with lip sync)

Owner ask (2026-11-12): upload a video you already made (or pick one from the library) and ask for
changes; translate a video (Hindi → English and back) with the lip sync matching the new words.

Code: `backend/src/modules/video-studio/translate/`, web `frontend/src/components/social/studio/translate/`,
`frontend/src/services/video-studio-translate.service.ts`, text `frontend/src/i18n/app/webStudioTranslate.ts`.

## Edit my video (keep edit)

- A finished video becomes a **keep-edit project**: `mode = 'custom'`,
  `settings.build = { presenter: 'camera', voice: 'take', scenes: 'none', sceneTool: 'auto', keepEdit: true }`.
- The normal AI edit runs with `keepEdit` (`video-studio.processor.ts`, guarded by `isKeepEdit`):
  proxy → transcribe → the script lines are made from the transcript → **one A-roll clip, start to end**.
  No take picking, no filler or silence cuts, no B-roll plan or AI clips, no music, no end card.
  Captions come from the transcript, so the review / comment loop (`studio_versions`,
  `studio_comments`) works on it like on any video. The estimate is $0 (only the transcript call).
- Sources: an upload (the normal take upload in parts, `POST projects/:id/takes`), or a library video
  (`marketing_videos` done + its `marketing_materials` file, same org). The library file is copied,
  never moved. Limit: one take, so **3 minutes and 400 MB**.
- Every other preset is unchanged (`keepEdit` is only read on custom projects that carry it).

## Translate

- One `studio_translations` row per language (migration 0377). Providers (`translation-provider.port.ts`):
  - `heygen`: HeyGen video translation through **Settings → Connected Apps (OAuth MCP), never an API
    key**. Lip sync on = `mode: precision` (the mouth is redrawn). Lip sync off = `translateAudioOnly`.
    Paid from the HeyGen plan: **0 VentaIQ credits**. The connection's monthly minute limit is checked
    (translation minutes of the month; HeyGen avatar videos count in their own module).
  - `elevenlabs`: ElevenLabs Dubbing, voice only (no lip sync), with the org / platform ElevenLabs
    key (Settings → AI). Paid: $2.20 / minute / language (`ELEVENLABS_DUB_USD_PER_MIN`: the API makes
    new dubs with Dubbing v2 by default; v1 was $0.50), or a System Console `elevenlabs:dubbing` row
    (usdPerSecond), read by the quote and the charge alike. Checked with
    `assertStudioSpendAllowed(op video_studio_translate)` and logged with `logMediaUsage`. With a key
    the org saved itself the quote says 0 credits and the row is billed `byok`.
  - `mock`: tests and `VIDEO_STUDIO_AI_DRY_RUN=true` (every provider runs as the mock; the
    "translation" is the source video).
- Lip sync needs HeyGen; voice only uses HeyGen when connected, else ElevenLabs.
- Source: the final render (`project.videoId`) or the uploaded / recorded take (newest).
- **Cost first**: `quote` names provider, minutes, VentaIQ USD + credits or HeyGen plan minutes.
  `start` needs `confirm: true`, and `confirmCostUsd ≥ total` on the paid path.
- Job `translate` on the `video-studio` queue (concurrency 1). States
  `queued → submitting → translating → importing → done | failed`. Polls every 30 s doubling to
  2 min, gives up after 4 h. A row found in `submitting` without a job id fails ("check your account")
  instead of sending again, so nothing is billed twice.
- Result: a **new keep-edit project** "<title> (English)", language = target code,
  `settings.translation = { translationId, fromProjectId, language, provider, lipSync }`, the translated
  file as its take; its AI edit starts at once, so its captions are transcribed in the new language
  (`keepCaptions: false` → project `settings.captions = false`).
- The SOURCE project also gets a version (`StudioReviewService.createVersion`) with the note
  "Translated to English → <new title>", so its versions panel shows where the translation went
  (`meta.sourceVersionNumber` on the translation row). A source without a timeline only logs.
- Socket event `studio:translation:updated` (the view below); the panel also polls.

## Routes (`StudioTranslateController`, same guards as the studio: JWT, org role, MANAGE_MARKETING, module flag)

| Route | Service method |
| --- | --- |
| `GET video-studio/import/library` | `library(orgId)` |
| `POST video-studio/projects/import` `{ libraryVideoId? \| projectId?, title?, language?, aspect? }` | `importVideo(orgId, actor, input)` |
| `GET video-studio/translate/languages` | `languages(orgId)` |
| `POST video-studio/projects/:id/translate/quote` `{ targets[], lipSync?, keepCaptions?, source?, provider? }` | `quote(orgId, projectId, input)` |
| `POST video-studio/projects/:id/translate` `{ …, confirm: true, confirmCostUsd? }` | `start(orgId, actor, projectId, input)` |
| `GET video-studio/projects/:id/translations` | `listForProject(orgId, projectId)` |
| `GET video-studio/translations/:jobId` | `get(orgId, id)` |

HeyGen tools allowed in Connected Apps: `list_video_translation_languages`, `create_video_translation`,
`get_video_translation`.

## Web

- Studio home → Videos: "Edit a video I already have" (Upload a video / Pick from library).
- Project: a "Your own edit" card (upload until the video is in); on the Edit and Publish steps a
  "Translate" card: languages, lip sync, captions, the cost on the button, a confirm, live progress,
  "Open" for each new video.

## Not done yet

- MCP tools + hints (`studio_import_video`, `studio_translate_quote`, `studio_translate_video`,
  `studio_get_translation`): the lead adds them.
- HeyGen `create_lipsync` (re-sync an existing voice track to the face) is not used: translation with
  lip sync covers the ask. Videos longer than 3 minutes need the take limit raised first.
- The mobile app has no screen for this yet.
