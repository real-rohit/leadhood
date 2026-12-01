# Faceless + voice + avatar-mode wave (plan §14): shared contract

Built on `harshit/ai-human-video-studio-01f838` after vs-render, vs-captions, vs-editor, the two
recorders and vs-avatar were merged. Backend and frontend are built in parallel against this file.

Rules: no real ElevenLabs (or any paid) call anywhere in code paths that tests or dry runs reach;
`VIDEO_STUDIO_AI_DRY_RUN=true` uses the mock provider for everything. English only in code strings;
Hinglish/Hindi only in `frontend/src/i18n/app/*.ts`. The `videoStudio` flag stays off for every org.

## Modes

`studio_projects.mode`: `on_camera` (records takes), `faceless` (AI narration + B-roll), `avatar`
(vs-avatar presenter clip as the A-roll). The mode is picked when the project is made and does not
change later.

Stepper per mode (web):

| Mode | Steps |
|---|---|
| on_camera | Script → Record → AI edit → Edit → Publish |
| faceless | Script → Voice → AI edit → Edit → Publish |
| avatar | Script → Avatar → AI edit → Edit → Publish |

## How a synthetic A-roll works (faceless + avatar)

Both become ONE `studio_takes` row, so pick / cut / B-roll / timeline / editor / render are unchanged:

- **Faceless**: the `narrate` step (first step, before `proxy`) calls TTS on the script lines, then
  ffmpeg makes `studio/{org}/{project}/narration-{ts}.mp4`: a solid dark frame (720p in the
  project's aspect, 30 fps) + the narration audio. That file is the take
  (`device = 'tts'`, `status = 'ready'`, `storageKey = proxyKey = key`, `durationSec`,
  `transcript` = TTS word timings in seconds, `score` = full marks). `studio_projects.voice` gets
  `narrationKey`, `narrationMs`, `words` (ms), `costUsd`, `dryRun`. A re-run replaces the take.
  B-roll covers the whole length (see below), so the dark frame only shows if a slot has no media.
- **Avatar**: the web `AvatarStudio` records the presenter clip and uploads it with the existing
  avatar endpoint (`POST /video-studio/avatar/takes`), then calls
  `POST /video-studio/projects/:id/takes/avatar { takeKey, durationMs, words }`. That registers the
  clip as the take (`device = 'avatar'`, `status = 'ready'`, transcript from `words`).
- For `device in ('tts','avatar')` the pipeline skips `proxy` and `transcribe`, and auto-cut runs
  with fillers and silences off (the timing is already clean).

B-roll for faceless (cheaper by default): every script line gets a slot. Lines without one get a
`product_photo` slot (the script's products in turn, Ken Burns), else `ai_image` when AI pictures are
on, else none. AI clips only when `faceless.aiVideo` (or the project) turns them on. The timeline
builder for faceless: coverage up to 100 %, no hook guard, layout always `full`, B-roll may sit over
the CTA line; the end card still follows the talking.

## TTS providers (`backend/src/modules/video-studio/tts/`)

```ts
interface StudioTtsProvider {
  readonly id: StudioTtsProviderId;            // 'elevenlabs' | 'mock'
  readonly label: string;
  readonly canClone: boolean;
  models(): StudioTtsModel[];                  // price per 1k chars (estimate) + languages
  isAvailable(orgId: string): Promise<boolean>;
  listVoices(orgId: string): Promise<StudioTtsVoice[]>;      // stock voices
  synthesize(orgId: string, req: {
    text: string; voiceId: string; model: string;
    stability?: number; similarity?: number; speed?: number; language?: string;
  }): Promise<{ audioPath: string; mime: string; durationMs: number; chars: number;
               words: { text: string; startMs: number; endMs: number }[]; costUsd: number; dryRun: boolean }>;
  cloneVoice(orgId: string, req: { name: string; samplePath: string; mime: string }):
    Promise<{ providerVoiceId: string; dryRun: boolean }>;
  deleteVoice(orgId: string, providerVoiceId: string): Promise<void>;
}
```

- `StudioTtsRegistry` wraps every provider like the video registry: in a dry run every call goes
  to the mock (deterministic audio made locally with ffmpeg, word timings spread over it, cost 0,
  clone id `dry-run-voice-<id>`).
- ElevenLabs: `POST /v1/text-to-speech/{voice_id}/with-timestamps` (character alignment →
  words with `alignmentToWords` from `avatar/avatar-speech.util.ts`), `POST /v1/voices/add`
  (Instant Voice Clone, multipart sample), `DELETE /v1/voices/{id}`, `GET /v1/voices` (stock).
  The key comes ONLY from `AiCoreService.getVideoProviderKey(orgId, 'elevenlabs')`
  (`VIDEO_KEY_PROVIDERS` gains `elevenlabs`; saved in Settings → AI like fal / replicate / runway,
  tested with `GET /v1/user` only when a person saves it).
- Usage: `STUDIO_OPS.tts = 'video_studio_tts'`, `STUDIO_OPS.voiceClone = 'video_studio_voice_clone'`
  (in `SERVICE_OPERATIONS.video_scripts` and `MARKETING_OPS`), logged with
  `logExternalMediaUsage`; `assertStudioSpendAllowed` runs before a paid call.
- The avatar speech provider (`AVATAR_SPEECH_PROVIDER`) is bound to an adapter over this registry,
  so avatar voices also use ElevenLabs when a key is saved (mock otherwise / in a dry run).

## Voices (table `studio_voices`, several per member, one default)

A member reads a sample text for 60–120 s (`faceless.voiceSampleMinSeconds/MaxSeconds`), with a mic
level and background-noise check, and must tick the consent box. The consent text shown is stored.
A member keeps several voices (up to 10 ready or cloning, `MAX_VOICES_PER_MEMBER`), each with its own
name. One is the member's default (`is_default`, migration 0379): the first ready voice becomes it, a
member or an owner / admin moves it with `PATCH /voices/:id { isDefault: true }`, and deleting the
default makes the newest other ready voice the default. Until 0379 a new voice replaced the old one;
the migration marks each member's newest ready voice as their default.

## REST additions (`/api/video-studio`, same guards, flag asserted, MANAGE_MARKETING)

| Method | Path | Body / query | Answer |
|---|---|---|---|
| GET | `/tts-providers` | | `StudioTtsProviderInfo[]` |
| GET | `/tts-voices` | `?provider=` | `StudioTtsVoice[]`: the provider's stock voices + the org members' ready clones (`kind: 'cloned'`, `studioVoiceId`) |
| GET | `/voices` | | `StudioMemberVoice[]`: the caller's own; owner/admin get every member's (with `userName`) |
| POST | `/voices` | `{ name, consent: true, consentText, durationSec, checks? }` | `StudioMemberVoice` (status `sample_uploaded`, no file yet) |
| PUT | `/voices/:id/sample` | raw bytes, `Content-Type: application/octet-stream`, `?mimeType=audio/webm` (webm, ogg, mp4/m4a, mpeg, wav), ≤ 25 MB | `StudioMemberVoice` after cloning (`ready` or `failed` with `error`) |
| PATCH | `/voices/:id` | `{ name?, isDefault?: true }` | `StudioMemberVoice` (own voice; owner/admin any; only a ready voice can be the default) |
| DELETE | `/voices/:id` | | `{ deleted: true }` (own voice; owner/admin any; the next newest ready voice becomes the default) |
| PUT | `/projects/:id/voice` | `{ voiceId, provider?, model?, studioVoiceId?, stability?, similarity?, speed? }` | `StudioProject` (faceless / avatar only) |
| POST | `/projects/:id/takes/avatar` | `{ takeKey, durationMs, words: [{text,startMs,endMs}] }` | `StudioTake` (avatar only; `takeKey` must be `products/{org}/video-studio/avatar-takes/...`) |

Changed:
- `POST /projects` takes `mode` (already) and, for faceless, `voice?` (same shape as PUT voice).
- `POST /projects/:id/process` works for all modes. Faceless without `project.voice` uses the
  member's ready clone when `preferClonedVoice`, else `faceless.stockVoiceId`, else the provider's
  first stock voice; avatar without an avatar take is a 400 "Make the avatar clip first."
- `GET /projects/:id/estimate`: `StudioCostEstimate` gains `ttsUsd`, `ttsChars` (0 for on_camera)
  and `totalUsd` includes `ttsUsd`. Cost confirm (`confirmCostUsd`) covers the TTS cost too.
- `GET /config` gains `ttsProviders: StudioTtsProviderInfo[]`.
- `StudioStep` gains `'narrate'` (first, faceless only).
- `StudioMemberVoice` (frontend type exists) gains `userId`, `userName?`, `consentAt`.

## MCP (`mcp-video-studio.tools.ts` / `.executor.ts`, tiers, hints)

- `studio_list_voices` (read), `studio_delete_voice` (T6, asks), `studio_list_tts_voices` (read),
  `studio_set_project_voice` (T2). No MCP tool records or clones a voice (device + consent only).
- `studio_create_project` already takes `mode`; describe faceless / avatar in its description.
- Hints: `/dashboard/social/studio` and `/dashboard/social/studio/[id]` name the new tools.

## Web (built against this contract)

- New video dialog: mode picker On camera / Faceless / Avatar (Avatar only when the
  `videoStudioAvatar` module is on: `GET /video-studio/avatar/options` → `enabled`).
- Studio list page: a "My voice" tab with the voice sampler (sample text, mic level, noise check,
  consent box, 60–120 s, upload, status, re-record, delete).
- Project page: Voice step (faceless: voice list from `/tts-voices`, my clone first, speed /
  stability / similarity, preview text length and TTS cost) and Avatar step (`AvatarStudio` with
  `ApiSpeechProvider` + `apiUploadTake`, then `POST takes/avatar`).
- AI edit panel: `narrate` step label + help; the cost confirm shows the TTS cost line.
- Settings card: a Faceless section (every `StudioFacelessSettings` key) and a Captions & polish
  section (every `StudioPolishSettings` key). Settings → AI: an ElevenLabs key box in the Video
  Studio keys card.
- Mode badge in the project list.

## Backend notes (as built)

- `StudioProjectVoice` also carries `narrationHash` and `narratedAt` (server-written). `POST process`
  without `fromStep` re-uses the saved narration when the script text, voice and aspect did not
  change (then `ttsUsd = ttsChars = 0` in the estimate, with a note); `fromStep: 'narrate'` always
  makes it again. For faceless / avatar a `fromStep` before `pick` starts at `pick`.
- `PUT /voices/:id/sample` is for the member's own voice only; the clone runs with
  `faceless.ttsProvider`. The member's other voices stay.
  `GET /tts-voices` lists clones first, the caller's default on top (`name` = "voice name (member
  name)", `isDefault`, `userId`). A video with no voice picked narrates with the creator's default
  clone when `faceless.preferClonedVoice` is on.
- `POST /projects` and `PUT /projects/:id/voice` accept the voice for faceless and avatar projects.
- The daily clean-up never touches live voice samples; it only retries samples of deleted voices.
- TTS prices (estimates, `tts/tts-price-table.ts`): Multilingual v2 / v3 $0.10, Flash / Turbo v2.5
  $0.05 per 1k characters. Instant Voice Clone is logged with cost 0 (part of the plan).
