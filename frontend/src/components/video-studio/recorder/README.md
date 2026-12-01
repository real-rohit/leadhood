# Video Studio recorder

Browser recorder for the AI + Human Video Studio: camera and mic with live framing hints, a
teleprompter near the lens, up to three takes with review, and chunked, resumable uploads. It
holds no backend code: the host passes the upload function and gets the takes back.

```tsx
import { StudioRecorder } from '@/components/video-studio/recorder';

<StudioRecorder
  script={lines}                 // ScriptLine[] or string[]
  uploadTake={uploadChunk}       // (chunk: Blob, meta: UploadChunkMeta) => Promise<UploadChunkResult | void>
  onTakesReady={(takes) => …}    // ReadyTake[]: kept and fully uploaded
/>
```

Demo with a mock script and mock upload: `npx next dev --webpack`, then open
`http://localhost:3000/dev/video-recorder` (the page is a 404 in production builds unless
`NEXT_PUBLIC_VIDEO_RECORDER_DEMO=1` is set at build time).

## Props

| Prop | Type | Default | What it does |
| --- | --- | --- | --- |
| `script` | `(ScriptLine \| string)[]` | required | Teleprompter lines in order. `ScriptLine = { id?, text, cue? }`. `id` comes back in line marks (default `line-<n>`); `cue` is a small note above the line ("smile"). Empty lines are skipped. |
| `uploadTake` | `UploadTake` | required | Uploads **one chunk** of a kept take. See [Upload contract](#upload-contract). |
| `onTakesReady` | `(takes: ReadyTake[]) => void` | required | Called once when the user presses "Use these takes". Every take in the list is kept and fully uploaded. |
| `maxTakes` | `number` | `3` | Takes allowed (clamped to 1–3). Redo / remove frees a slot. |
| `chunkSizeBytes` | `number` | `5 MB` | Upload chunk size. |
| `speechLang` | `string` | `'en-IN'` | Web Speech API language for voice-follow (`'hi-IN'` for Hindi scripts). |
| `countdownSeconds` | `number` | `3` | Countdown before recording (the user can switch it off). |
| `maxTakeSeconds` | `number` | `600` | A take stops by itself after this. |
| `videoBitsPerSecond` | `number` | `5_000_000` | MediaRecorder video bitrate. |
| `faceDetection` | `{ wasmBaseUrl?, modelAssetPath? } \| false` | `{}` | MediaPipe face detector. Defaults load the wasm from jsDelivr (`@mediapipe/tasks-vision@1.1.1`) and Google's BlazeFace short-range model. Point them at our own storage if a CDN is blocked; `false` turns face hints off. Light and sound hints work either way. |
| `initialPrompter` | `Partial<PrompterSettings>` | see below | Starting teleprompter settings. |
| `onCancel` | `() => void` | none | Shows a "Close" button. |

`PrompterSettings` defaults: `{ wpm: 140, fontSize: 32 (at most 26 on phones), mirror: false, highlight: true, voiceFollow: true, placement: 'overlay', countdown: true, guide: true }`.
`placement` is `'overlay'` (text on the top part of the camera picture, nearest a laptop or phone
lens) or `'above'` (its own box above the picture).

## What comes back

```ts
interface ReadyTake {
  id: string;            // stable take id (also sent as meta.takeId on every chunk)
  number: number;        // 1-based, as the user saw it
  mimeType: string;      // 'video/mp4;codecs=avc1…' where the browser records mp4/h264, else 'video/webm;…'
  durationMs: number;
  sizeBytes: number;
  marks: LineMark[];     // line start times, for auto-cut
  uploadId: string | null;           // last uploadId your function returned
  result: UploadChunkResult | null;  // merged results of all chunks (e.g. assetId from the last chunk)
  blob: Blob;            // the local recording (still in memory)
}

interface LineMark {
  lineIndex: number;     // index into the non-empty script lines
  lineId: string;
  atMs: number;          // ms since the take started
  source: 'start' | 'voice' | 'scroll' | 'manual';
}
```

Marks are written when the teleprompter's position enters a new line: `voice` when speech
moved it (most exact), `scroll` from the fixed-speed scroll, `manual` from the clicker / arrow
keys or the Mark button (`M`), `start` for line 0 at 0 ms. The same marks are sent with every
upload chunk (`meta.marks`).

## Upload contract

```ts
type UploadTake = (chunk: Blob, meta: UploadChunkMeta) => Promise<UploadChunkResult | void>;

interface UploadChunkMeta {
  takeId: string; takeNumber: number;
  uploadId: string | null;   // null for the first chunk, then whatever you returned
  chunkIndex: number; chunkCount: number;
  offset: number; totalBytes: number; isLast: boolean;
  mimeType: string; fileName: string;   // fileName: take-<n>.mp4 / .webm
  durationMs: number; marks: LineMark[];
  signal: AbortSignal;       // aborted on pause / remove / unmount: pass it to fetch()
}
interface UploadChunkResult { uploadId?: string; assetId?: string; url?: string }
```

- Chunks go one at a time, in order. Return `{ uploadId }` from the first chunk (e.g. a
  multipart upload id); later chunks get it back in `meta.uploadId`.
- Throw to fail a chunk. It is retried 3 times (1 s, 2 s, 4 s backoff). After that the take shows
  "Upload stopped at N%" with **Resume**, which starts again at the first chunk you did not
  accept, with the same `uploadId`. So make the endpoint idempotent per `(uploadId, chunkIndex)`.
- Uploading starts when the user presses **Keep**, in the background, while they record the next
  take. Users can pause and resume an upload.
- `createMockUpload()` (in `mockUpload.ts`) is a stand-in with latency and optional failures.

## Recorder behaviour

- **Camera + mic**: pickers for every camera and microphone (labels after permission); the
  stream re-opens when one is changed. Front camera by default on phones. Clear messages for a
  blocked permission, no device, a camera used by another app, or a non-https page.
- **Framing guide**: head-and-shoulders outline, eye line on the top third, rule-of-thirds grid,
  drawn in the camera's own aspect ratio. The preview is mirrored; the recording is not.
- **Live hints** (bottom of the picture, two at a time): face not found, move left / right, come
  closer / move back, eyes below / above the line (MediaPipe face detector, about 5 checks a
  second); too dark / too bright (mean brightness of the frame); too noisy (background noise
  level between words) and no sound from the mic. Directions are from the speaker's side.
- **Teleprompter**: speed (words per minute), text size, mirror (for beam-splitter glass), line
  highlight, placement, 3-2-1 countdown, pause. With **Follow my voice** on and the Web Speech API
  available (Chrome, Edge, Safari), the text follows what the speaker says (fuzzy matching, never
  moves backward, a lone common word can't jump far); otherwise, or if speech stops working, it
  scrolls at the set speed. When the recognizer says it listens but no word is matched for
  `VOICE_QUIET_MS` (4 s: iPhone Safari, Android Chrome while the camera records), the text scrolls
  at the set speed too, and the speaker's words can pull it back to them when they are heard.
  On a phone the saved text size is capped at 26 px (`initialPrompterSettings`).
- **Keys and presentation clickers**:

  | Key | Idle | Countdown | Recording |
  | --- | --- | --- | --- |
  | Space | start a take | cancel | pause / resume the text |
  | F5 (clicker "start show") | start a take | | |
  | ↓ → PageDown | next line | next line | next line |
  | ↑ ← PageUp | previous line | previous line | previous line |
  | B or . (clicker "black screen") | | cancel | pause / resume the text |
  | Enter / Esc | | cancel | stop |
  | M | | | add a manual line mark |

  Keys are ignored while typing in a text field.
- **Takes**: MediaRecorder with `video/mp4` (h264/aac) where the browser supports it (Safari,
  new Chrome), else WebM (VP9/VP8 + Opus). After each take: play it back, then **Keep** (starts
  the upload) or **Redo** (drops it and records again right away). Up to `maxTakes`; a kept take
  can be removed to free a slot.

## Files

| File | |
| --- | --- |
| `StudioRecorder.tsx` | The component (renders after mount: camera APIs are browser-only). |
| `Teleprompter.tsx`, `usePrompter.ts` | Scrolling text and its position engine. |
| `FramingGuide.tsx` | SVG guide overlay. |
| `TakeCard.tsx` | One take: playback, keep / redo, upload progress. |
| `useMediaDevices.ts` | Camera + mic stream and device lists. |
| `useLiveHints.ts` | Face (MediaPipe), light and sound hints. |
| `useTakeRecorder.ts` | MediaRecorder wrapper. |
| `useVoiceFollow.ts` | Web Speech API voice-follow. |
| `useChunkedUpload.ts` | Per-take chunked, resumable upload state. |
| `logic.ts` | Pure helpers (script, voice matching, hints, mime type, takes, chunk upload loop). |
| `mockUpload.ts`, `RecorderDemo.tsx` | Mock upload and the demo page body. |
| `types.ts` | All public types. |

Text is in `src/i18n/app/webVideoRecorder.ts` (English, Hinglish, Hindi). Colors come from the
design tokens (`var(--color-*)`), motion from `var(--motion-*)`.

## Tests

- Logic: `npx playwright test tests/video-recorder.unit.spec.ts` (no browser, no server).
- Browser smoke test on laptop and phone sizes with Chromium's fake camera / mic: start
  `npx next dev --webpack`, then
  `E2E_WEB_URL=http://localhost:3000 npx playwright test tests/video-recorder.smoke.spec.ts --trace off`
  (use `localhost`, not `127.0.0.1`: Next dev blocks its dev scripts on other origins). Set
  `PW_CHROMIUM_PATH` to use a Chromium other than the one this Playwright version downloads.
