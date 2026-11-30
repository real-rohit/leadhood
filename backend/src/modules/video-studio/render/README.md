# Video Studio — render engine

Turns a **Timeline v1** JSON (`timeline.types.ts`, with a zod schema) into a final MP4 with one
ffmpeg run. Self-contained: no DB tables, no HTTP routes, no AI calls. The core Video Studio
module owns projects, permissions and the feature flag, and calls this.

## Use it

Import the module (StorageModule is global, BullMQ root comes from `QueueModule`):

```ts
import { VideoStudioRenderModule } from './render/index.js';

@Module({ imports: [VideoStudioRenderModule] })
export class VideoStudioModule {}
```

Queue a render (runs on the `video-studio-render` queue, **one at a time**):

```ts
constructor(private readonly renders: VideoStudioRenderQueue) {}

const { jobId } = await this.renders.enqueue({
  renderId: project.id,            // your id; used in the output key and events
  organizationId: orgId,
  quality: 'preview',              // 'preview' = 480p fast, 'final' = 1080p
  timeline,                        // Timeline v1 (validated again here)
  keyPrefixes: [`products/${orgId}/`], // optional: refuse media outside the org
  // outputKey: 'products/<org>/video-studio/custom.mp4', // optional
});

await this.renders.status(jobId);    // { state, progress: { phase, percent }, result, error }
await this.renders.cancelQueued(jobId); // only before it starts
```

Previews get a higher queue priority than finals. Failed renders are not retried
(`attempts: 1`).

Listen for events (EventEmitter2) to update your DB / push to the browser:

| Event | Payload |
| --- | --- |
| `video-studio.render.progress` | `{ jobId, renderId, organizationId, quality, phase, percent }` — phases `preparing → downloading (0–10) → rendering (10–90) → uploading (90–100) → done` |
| `video-studio.render.completed` | `{ jobId, organizationId, result }` |
| `video-studio.render.failed` | `{ jobId, renderId, organizationId, quality, error }` |

`result` = `{ renderId, quality, key, url, bytes, durationMs, width, height, warnings, elapsedMs }`.
The MP4 is uploaded through `StorageService` to
`products/<org>/video-studio/<renderId>-<quality>-<ts>.mp4` unless `outputKey` is given.

For a script or a test, call `VideoStudioRenderService.render(data, onProgress?, signal?)` directly.
`buildRenderPlan()` (in `filter-graph.ts`) is pure: it returns the ffmpeg args, the filter graph and
the files to write (`look.cube`, `captions.ass`) without touching disk.

The processor is only registered when `DISABLE_BACKGROUND_WORKERS !== 'true'` (same as the other
workers), so a local test server does not pick up renders unless you want it to.

## What the timeline does

- **A-roll**: each clip is input-seeked from its take (`srcInMs`–`srcOutMs`) and placed at
  `atMs`. Clips are sorted; gaps and the tail get black + silence; an overlapping clip is
  trimmed (with a warning). Cuts get a 15 ms audio fade so they don't click.
- **Aspect + smart crop**: 9:16 / 1:1 / 16:9. The biggest crop of the take with the target
  aspect, centred on `faceBox` (normalized 0–1, or pixels if any value > 1), face 40% down
  the frame for headroom. Phone rotation is handled (ffprobe rotation).
- **B-roll**: `layout: 'full'` covers the frame, `'pip'` is a white-framed box top-right.
  Stills go through `zoompan` (product photos default to `kenburns_in`; `kenburns_out`,
  `pan_left`, `pan_right`, `none`). Videos loop if short and are muted. Transitions
  `cut | fade | slide | zoom` (400 ms, at most a third of the item).
- **Look**: `look.preset` = `natural | warm | clean_bright | cinematic | showroom`
  (`"Clean Bright"` etc. also work; `none` / unknown = no grade). LUT via `lut3d` + `eq` +
  `colorbalance`; `intensity` blends graded and original. The 17³ LUTs are generated in
  `looks.ts` and also shipped in `luts/*.cube` (our own maths, free to use; a test keeps them
  in sync).
- **Audio**: `denoise` → high-pass + `afftdn` (or `arnndn` if `VIDEO_STUDIO_RNNN_MODEL` points to
  an `.rnnn` model). Music loops to length, fades in/out, is ducked under the voice with
  `sidechaincompress` when `duck` is on, then everything is `loudnorm`ed to `targetLufs`
  (single pass, true peak −1.5 dB).
- **Captions**: ASS script, word by word, the spoken word highlighted. Styles `bold_pop`
  (default), `clean_box`, `minimal`, `neon`. Lines break on 3–6 words, long pauses and
  sentence ends.
- **Overlays** (`props`):
  - `logo`: `{ mediaKey, position?: top_left|top_right|bottom_left|bottom_right, widthPct?: 0–1, opacity?: 0–1 }`
  - `lower_third`: `{ title, subtitle?, accentColor?: '#RRGGBB', y?: 0–1 }`
  - `text`: `{ text, position?: top|center|bottom, size?: s|m|l, color?, y? }`
  - `cta`: `{ title, subtitle?, button?, accentColor?, background?: '#RRGGBB', dim?: 0–1 }` — dims
    the frame and shows the end card. A CTA after the last clip extends the video.
- **Duration** = end of the last A-roll clip, B-roll item or overlay (max 10 minutes).
- Missing / unreadable B-roll, logo or music is skipped with a warning; a missing take fails.

## Settings (env, all optional)

| Env | Default |
| --- | --- |
| `FFMPEG_PATH` / `FFPROBE_PATH` | `ffmpeg` / `ffprobe` |
| `VIDEO_STUDIO_X264_PRESET` | `medium` (final); previews always `veryfast` |
| `VIDEO_STUDIO_FFMPEG_THREADS` | ffmpeg default |
| `VIDEO_STUDIO_RENDER_TIMEOUT_MS` | 45 min final, 15 min preview |
| `VIDEO_STUDIO_FONT` / `VIDEO_STUDIO_FONTS_DIR` | `Noto Sans` (fontconfig falls back for Hindi) |
| `VIDEO_STUDIO_RNNN_MODEL` | none → `afftdn` |

## Tests

```bash
npx jest src/modules/video-studio/render
```

`filter-graph.spec.ts` and `ass-subtitles.spec.ts` need no ffmpeg. `render.smoke.spec.ts` does one
small real render through the service and is skipped when ffmpeg/ffprobe are missing.

## Notes

- This queue and the template-video `video-render` queue each run one job at a time, so at most
  one studio render and one template render can overlap.
- A 6 s 1080p final took ~17 s on a 4-core box (preset `medium`); previews are ~4× faster.
