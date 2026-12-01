# Video Studio — animated captions + motion polish

The main caption system for the AI + Human Video Studio: 10 Reels/Shorts presets, automatic
keyword emphasis, punch-in zooms, animated lower thirds, CTA end card + logo sting and CC0 sound
effects. **The same code** draws the editor preview (browser) and the final render (headless
HyperFrames/Chromium). Research and licences: `docs/video-studio/captions-research.md`.

```
frontend/src/components/video-studio/captions/
  core/               framework-free (no React, no DOM at import): bundled into the render page
    types.ts          Timeline v1 caption types + resolved spec
    presets.ts        the 10 presets (+ old id aliases)
    layout.ts         word clean-up, grouping, line breaking, safe area (pure)
    keywords.ts       keyword / price / number emphasis, emoji map (pure)
    spec.ts           resolveCaptionSpec(): timeline → pages, overlays, zoom + SFX cues (pure)
    runtime.ts        mountCaptions(): DOM + one paused GSAP timeline
    fonts.ts palette.ts   fonts (Fontsource, OFL) and colours (design tokens `semantic.video`)
    captions.test.ts  unit tests (npm run test:captions)
  CaptionPreview.tsx  React preview (scales the full-size frame, controls or controlled time)
  CaptionsDemo.tsx    demo page body (/dashboard/video-studio/captions-demo)
  demo-data.ts        mock Timeline v1 (marble Reel words, keywords, overlays)
backend/src/modules/video-studio/captions/
  captions-runtime.generated.ts   the core bundled (scripts/video-studio/build-captions-runtime.mjs)
  captions-core.ts                runs the bundle's pure part in a Node vm (same cues as the page)
  captions-overlay.composition.ts HyperFrames page (transparent) for the overlay
  captions-overlay.service.ts     renderOverlay() → WebM with alpha; composite() → MP4
  captions-ffmpeg.util.ts         ffmpeg args: zoom expression, overlay, SFX mix
  sfx/                            whoosh, swoosh_soft, pop, sting (CC0, made by scripts/video-studio/gen-sfx.mjs)
  video-studio-captions.module.ts Nest module exporting CaptionsOverlayService
```

## Input: Timeline v1 (backward compatible)

```ts
{
  version: 1, aspect: '9:16' | '1:1' | '16:9' | '4:5', fps: 30,
  captions?: {
    styleId: 'pop' | 'karaoke' | 'bounce' | 'typewriter' | 'slide_lines' | 'emoji_emphasis'
           | 'hormozi' | 'minimal' | 'neon_glow' | 'kinetic_slam',   // old 'bold_pop' → pop, 'clean_line' → minimal
    words: [{ text, startMs, endMs }],
    keywords?: string[],          // NEW, optional: words/phrases to light up (AI picks product names)
    options?: {                   // NEW, optional; every field optional
      font?: 'anton' | 'montserrat' | 'poppins' | 'oswald' | 'noto',
      size?: number,              // 0.6–1.6 × preset size
      position?: 'bottom' | 'middle' | 'top',   // always inside the IG/Reels/Shorts safe area
      speed?: number,             // 0.5–2 × animation speed
      stroke?: number,            // 0–2 × outline; shadow?: boolean; uppercase?: boolean
      maxWords?: number, maxLines?: number,
      colors?: { text, active, emphasis, stroke, box, primary, accent },   // hex; default = design tokens / brand
      autoEmphasis?: boolean,     // numbers + prices highlighted (default true)
      polish?: { punchIn?: boolean, lowerThirds?: boolean, ctaCard?: boolean, sfx?: boolean }  // sfx default off
    }
  },
  overlays: [
    { kind: 'lower_third', atMs, durMs, props: { title, subtitle? } },
    { kind: 'cta',         atMs, durMs, props: { title?, subtitle?, button?, footer? } },
    { kind: 'logo',        atMs, durMs, props: { src?, text?, mode?: 'sting' | 'corner', corner?: 'top_left' | 'top_right' } },
    { kind: 'text',        atMs, durMs, props: { text, position?: 'top' | 'middle' | 'bottom' } },
  ],
  brand?: { primary?, accent?, logoSrc?, name? },   // org video design settings
}
```

Words are cleaned first (sorted, overlaps removed, `"two words"` split by time). Unknown fields
are ignored, so the rest of Timeline v1 (`aroll`, `broll`, `audio`, `look`) passes through.

## From the editor (browser)

```tsx
import { CaptionPreview } from '@/components/video-studio/captions/CaptionPreview';

// Controlled by the editor's own video element: pass its currentTime.
<CaptionPreview timeline={timeline} currentTimeSec={videoTime}>
  <video src={arollUrl} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
</CaptionPreview>
```

- Children are the base video/poster; they get the punch-in zooms in the preview.
- Without `currentTimeSec` the preview plays and loops with its own play/scrub controls.
- Lower level: `resolveCaptionSpec(timeline)` + `mountCaptions(el, spec, { gsap, zoomTarget })`
  returns `{ timeline, durationSec, destroy }` (a paused GSAP timeline you can `seek`).
- Labels for presets / toggles: i18n keys `webVideoStudio.preset.<id>` and `webVideoStudio.polish.*`.

## From the render engine (backend)

```ts
import { VideoStudioCaptionsModule } from '../video-studio/captions/video-studio-captions.module.js';
// inject CaptionsOverlayService

const overlay = await captions.renderOverlay(timeline, { workDir, width: 1080, height: 1920, onProgress });
// overlay.overlayFile: transparent VP9 WebM, same size + length; overlay.spec has zoomCues / sfxCues

// Either let it composite (A-roll fit to the frame + zooms + overlay + SFX → H.264/AAC MP4):
await captions.composite(arollMp4, overlay, outMp4, { baseHasAudio: true });

// …or merge into your own ffmpeg graph:
import { buildCompositeArgs, zoomExpression, sfxDir, SFX_FILES } from '../video-studio/captions/captions-ffmpeg.util.js';
```

- Render one overlay per video after B-roll/A-roll are cut (captions sit on top of everything).
- The page loads only local files (gsap.min.js, fonts/*.woff2); remote logo URLs are dropped,
  so pass the logo as a `data:` URL or copy it into the project folder.
- Opt-in real render test: `VIDEO_RENDER_TEST=1 NODE_OPTIONS=--experimental-vm-modules npx jest captions-overlay.render`
  (a 4 s 1080×1920 overlay took ~17 s on a cloud container with 1 worker).

## Changing the core

1. Edit `core/*` (no colour literals: add colours to `design/tokens.json` → `semantic.video`, then
   `npm run tokens:gen` from `frontend`). Keep regexes ASCII (`\u` escapes) — the bundle is ASCII.
2. `npm run test:captions` (frontend).
3. `npm run captions:runtime` (backend) to rebuild the bundle; the backend spec fails while it is stale
   (`npm run captions:runtime:check`).
4. Sounds: edit `scripts/video-studio/gen-sfx.mjs`, run `npm run captions:sfx` (backend). CC0 only.

GSAP licence note: fixed presets only. Do not add a feature that lets users design their own
animations without reading https://gsap.com/standard-license (no-code animation builders that
compete with Webflow need permission).
