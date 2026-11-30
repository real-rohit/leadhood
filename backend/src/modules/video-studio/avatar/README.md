# Video Studio — Avatar mode (backend)

The avatar is drawn in the browser (`frontend/src/components/video-studio/avatar`), or on the server
with the very same renderer in headless Chromium. The server makes the voice (`getSpeech`), stores a
clip recorded in the browser, and renders stock-avatar videos itself (for MCP and API callers), each as
an R2 take with a Timeline v1. Prod has no GPU and nothing here needs one.

Behind the Super Admin module **Video Studio: avatar videos** (`videoStudioAvatar` in
`admin/org-modules.registry.ts`): on by default (a Super Admin can turn it off per org); env kill switch `VIDEO_STUDIO_AVATAR=false`.

## Endpoints (`/api/video-studio/avatar`, permission `MANAGE_MARKETING`)

| Method | Path | What |
|---|---|---|
| GET | `/options` | `{ enabled, provider, voices, aspects }`. Answers even when the module is off, so the UI can say so. |
| POST | `/speech` | Body `{ text, voiceId }` → `{ provider, durationMs, words[{text,startMs,endMs}], visemes?, audioBase64, mimeType }`. 403 when off. Script ≤ 3000 characters. |
| POST | `/renders` | Body `{ script, avatarId?, backgroundId?, aspect?, quality?, voiceId? }` → `{ id, status: 'queued' }`. Renders on the server (stock presenters only), max 30 a day per org. 403 when off. |
| GET | `/renders` | The latest 30 server renders. |
| GET | `/renders/:id` | `{ status: queued \| rendering \| done \| failed, url, takeKey, durationMs, timeline, error }`. Jobs live in Redis for 14 days. |
| POST | `/takes` | Raw clip bytes (`Content-Type: application/octet-stream`), query `aspect` (9:16 / 1:1 / 16:9), `durationMs` (≤ 3 min), `mimeType` (video/webm or video/mp4), `avatar`. Checks the file signature, stores it at `products/<org>/video-studio/avatar-takes/<file>` and returns `{ takeKey, url, aroll }` (a Timeline v1 A-roll entry). 403 when off. |

## Saved avatars (`studio_avatars`, migration 0379)

A member keeps several saved avatars (up to 20): a named stock presenter (`kind: stock`, `stockId`), a
selfie (`kind: photo`, with the eye / mouth points the browser found) or a VRM model (`kind: vrm`).
One is the member's default; any member may pick any ready avatar for a video. Files sit under the
private `studio/{org}/avatars/` prefix. Service: `../studio-avatars.service.ts`, rules:
`../studio-avatar.util.ts`. Routes on `/api/video-studio` (same guards, both module switches):

| Method | Path | What |
|---|---|---|
| GET | `/avatars` | Every member's ready avatars and the caller's own unfinished ones (`canManage`, `isDefault`). |
| POST | `/avatars` | `{ name, kind, stockId?, landmarks?, consent? }`; photo / VRM need `consent: true` and then a file. |
| PUT | `/avatars/:id/file` | Raw bytes, `?mimeType=` (png / jpeg / webp ≤ 10 MB, VRM ≤ 40 MB); signature checked. |
| GET | `/avatars/:id/file` | The file, for any member of the org. |
| PATCH | `/avatars/:id` | `{ name?, isDefault?: true }` (own avatar; owner / admin any). |
| DELETE | `/avatars/:id` | Soft delete + file removed; the newest other avatar becomes the default. |
| PUT | `/projects/:id/avatar` | `{ stockId }` or `{ avatarId }` (both null clears): the avatar the Avatar step opens with. |

MCP: `studio_list_avatars`, `studio_add_avatar` (stock only), `studio_update_avatar`,
`studio_delete_avatar` (confirm), `studio_set_project_avatar`. The server render (`create_avatar_video`)
still draws stock presenters only.

## Server render

`render/avatar-render.service.ts` loads `render/avatar-render.bundle.ts` (the frontend core + Canvas 2D
renderers, bundled by `node scripts/build-avatar-render-bundle.mjs`; `npm run test:avatar` in frontend
fails when it is stale) into headless Chromium (the Debian `chromium` already in the Docker image),
pulls JPEG frames 15 at a time and pipes them into ffmpeg with the voice WAV → H.264/AAC MP4, 30 fps.
On a cloud CPU a 7.5 s 720p clip took ~5 s. One render runs at a time per process
(`avatar-renders.service.ts`); a job cut off by a restart shows as failed after 20 minutes.

## Files

- `avatar-speech.util.ts` — the `AvatarSpeechProvider` contract and `AVATAR_SPEECH_PROVIDER` token, the
  free mock (timings from the text + a hummed WAV, no network), `alignmentToWords` (ElevenLabs
  `with-timestamps` character alignment → word timings) and `cleanWordTimings`.
- `avatar-take.util.ts` — query checks, WebM/MP4 signature check, Timeline v1 A-roll entry (30 fps grid).
- `avatar-renders.service.ts` — server render jobs (Redis), daily limit, timeline for each take.
- `render/` — headless renderer and its generated bundle.
- `avatar.service.ts`, `avatar.controller.ts`, `avatar.module.ts`.

## Speech provider

`AVATAR_SPEECH_PROVIDER` is bound to `StudioTtsAvatarSpeechProvider` (`../tts/avatar-speech.adapter.ts`),
an adapter over the Studio TTS registry: ElevenLabs (`/v1/text-to-speech/{voice}/with-timestamps`,
words from `alignmentToWords`, the org's faceless TTS model) when the org saved an ElevenLabs key in
Settings → AI, the free mock otherwise and always in a dry run (`VIDEO_STUDIO_AI_DRY_RUN=true`).
`/options` names the provider in use and its voices; a mock voice id (`mock-a`) is mapped to the org's
stock voice when ElevenLabs speaks. Paid speech goes through the spend-cap check and is logged as
`video_studio_tts`.

## Tests

```bash
cd backend && npx jest src/modules/video-studio
```

## MCP

`get_avatar_video_options`, `create_avatar_video`, `get_avatar_video`, `list_avatar_videos`
(`modules/mcp/mcp-avatar-video.*`, permission manage_marketing, module switch enforced by the service).
The demo page's MCP hints use them.

## Turned on for

On for every org by default; a Super Admin can turn it off per org. Avatar mode needs two Super Admin switches: the Video Studio (`videoStudio`) and
its avatar mode (`videoStudioAvatar`). Both are off for every org until a Super Admin turns them on;
no migration turns them on.
