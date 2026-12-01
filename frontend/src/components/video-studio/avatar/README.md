# Video Studio — Avatar mode (frontend)

Presenter videos without filming and without paid avatar APIs. A presenter speaks the script with lip
sync, blinks, head motion and simple gestures; the browser records it as an **A-roll clip** that drops
into the shared **Timeline v1**. B-roll, captions and music then work as in the other modes.

Research and the choice of libraries: [`docs/video-studio/avatar-research.md`](../../../../../docs/video-studio/avatar-research.md).

## Folders

| Path | What |
|---|---|
| `core/` | Pure TypeScript, no DOM: visemes from text (English, romanised Hinglish, Devanagari), viseme timing and blending, energy-envelope fallback, seeded blinks / head motion / gestures, layout per aspect, Timeline v1 helpers, `getSpeech` contract + mock. `frameAt(performance, t)` gives every frame. |
| `renderers/` | `stock.ts` (6 Canvas 2D presenters, no asset licences), `photo.ts` ("make my avatar": selfie as a 2.5D puppet; eyes/mouth from MediaPipe Face Landmarker loaded from jsDelivr, or 3 clicks), `vrm.ts` (any VRM model via `three` + `@pixiv/three-vrm`, loaded on demand), `background.ts` (studio, white/dark marble, warm, navy, green screen, own photo). |
| `export/stage.ts` | One canvas + background + renderer + take: idle loop, preview with sound, and `record()` → WebM/MP4 via `canvas.captureStream` + WebAudio + MediaRecorder (real time, audio clock drives the frames). |
| `AvatarStudio.tsx` | The mode's UI: picker, script, voice, background, aspect 9:16 / 1:1 / 16:9, HD / Full HD, preview, "Make the clip" → upload → Timeline v1. |
| `AvatarStudioDemo.tsx` | Demo with mocks (page `/dashboard/video-studio/avatar-demo`). |
| `server/entry.ts` | Headless entry bundled into the backend (`node scripts/build-avatar-render-bundle.mjs`); the server renders stock-avatar videos with this same code. Re-run the script after changing `core/`, `renderers/` or `export/`. |
| `api.ts` | Real providers: `ApiSpeechProvider` (POST `/video-studio/avatar/speech`; a paid ElevenLabs voice answers 400 `studio_cost_confirm_needed` first, and the optional `confirmCost` callback shows the cost and re-sends with `confirmCostUsd`), `apiUploadTake` (POST `/video-studio/avatar/takes`, raw bytes), `fetchAvatarOptions`, `createServerRender` / `getServerRender` (server renders). |
| `__tests__/core.test.ts` | Tests of the timing / lip-sync logic and Timeline v1. |

## Using it in the Studio shell

```tsx
import { AvatarStudio } from '@/components/video-studio/avatar/AvatarStudio';
import { ApiSpeechProvider, apiUploadTake, fetchAvatarOptions } from '@/components/video-studio/avatar/api';

const opts = await fetchAvatarOptions(); // { enabled, voices }
<AvatarStudio
  speech={new ApiSpeechProvider()}
  uploadTake={apiUploadTake}
  voices={opts.voices}
  onTimeline={(tl) => openEditor(tl)} // Timeline v1 with aroll[0].takeKey = the R2 key
/>;
```

`getSpeech(text, voiceId) → { audio, durationMs, words[{text,startMs,endMs}], visemes? }`. With
`words` the lips follow the visemes made from the text; with `visemes` (Azure-style) those are used
as-is; with neither, the mouth follows the audio loudness.

To add an engine (e.g. TalkingHead, Rive, or a paid GPU photo-real provider), implement
`AvatarRenderer` (`renderers/types.ts`): `load()`, `draw(ctx, frame, layout)`, `dispose()`.

## Timeline v1 output

```json
{ "version": 1, "aspect": "9:16", "fps": 30, "look": "default", "audio": {},
  "aroll": [{ "id": "avatar-1", "takeKey": "products/<org>/video-studio/avatar-takes/<file>.webm",
              "srcInMs": 0, "srcOutMs": 9033, "atMs": 0, "faceBox": { "x": 0.28, "y": 0.18, "w": 0.44, "h": 0.25 } }],
  "broll": [], "captions": { "styleId": "default", "words": [{ "text": "Hello", "startMs": 167, "endMs": 433 }] },
  "overlays": [] }
```

Times are snapped to the 30 fps grid. `appendAvatarTake` adds a second scene after the first.

## Tests and checks

```bash
cd frontend && npm run test:avatar   # also checks the server bundle is up to date
```

Also run `npx tsc --noEmit` and `npm run lint` in `frontend/`.

## Limits / next steps

- Recording in the browser is real time (a 30 s script takes ~30 s). The server render (stock avatars,
  also on MCP: `create_avatar_video`) is faster and needs no open tab. Phase 2: WebCodecs + mediabunny
  for faster browser export of selfie / VRM avatars.
- Puppet mode (webcam → avatar with MediaPipe blend shapes) is not built yet.
- VRM models: check each model's licence (stored in the file) before commercial use. No VRM is bundled.
- Behind two Super Admin modules, both off for every org by default: the Video Studio (`videoStudio`)
  and **Video Studio: avatar videos** (`videoStudioAvatar`).
