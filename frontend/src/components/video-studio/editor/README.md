# Video Studio timeline editor

Self-contained React editor for a **Timeline v1** video plan (AI + human Video Studio).
It has no API code: everything that needs the backend comes in through props.

```tsx
import { StudioEditor } from '@/components/video-studio/editor';

<StudioEditor
  timeline={timeline} // Timeline v1 (controlled)
  onChange={setTimeline} // next timeline after each edit (one call per finished drag)
  mediaResolver={resolve} // media key → URL
  actions={{ pickMedia, regenerateBroll, previewRender, finalRender }}
  musicOptions={[{ trackKey: 'music_upbeat', label: 'Upbeat' }]}
/>;
```

Demo on sample data: `/dashboard/video-studio/editor-demo` (`StudioEditorDemo.tsx`, `mockTimeline.ts`).

## Props (`editor.types.ts`)

| Prop             | Type                                                                                       | Notes                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `timeline`       | `Timeline`                                                                                 | Required. Checked with the zod schema; an invalid one shows an error box instead of the editor.                                                                                                                                                                                                                                                                                              |
| `onChange`       | `(next: Timeline) => void`                                                                 | Required. Called after every edit, undo and redo. During a drag the editor previews the change itself and calls `onChange` once on release.                                                                                                                                                                                                                                                  |
| `mediaResolver`  | `(ref: { kind: 'take' \| 'broll' \| 'music' \| 'overlay'; key }) => ResolvedMedia \| null` | Required. **Synchronous** and called often while playing, so pre-fetch signed URLs and look them up. `ResolvedMedia = { url, type: 'video' \| 'image' \| 'audio', thumbUrl?, durationMs?, label? }`. Return `null` while a key is unknown or still generating (a placeholder shows). For takes, `durationMs` limits how far a clip end can be trimmed; for music, `label` is the name shown. |
| `actions`        | `StudioEditorActions`                                                                      | Optional. Each button only shows when its action is given.                                                                                                                                                                                                                                                                                                                                   |
| `musicOptions`   | `{ trackKey, label }[]`                                                                    | Tracks offered in the Audio panel.                                                                                                                                                                                                                                                                                                                                                           |
| `lookPresets`    | `string[]`                                                                                 | Look ids to offer (default `LOOK_PRESETS`).                                                                                                                                                                                                                                                                                                                                                  |
| `captionStyles`  | `string[]`                                                                                 | Caption style ids to offer (default `CAPTION_STYLES`).                                                                                                                                                                                                                                                                                                                                       |
| `readOnly`       | `boolean`                                                                                  | Turns off editing (e.g. while a final render runs).                                                                                                                                                                                                                                                                                                                                          |
| `timelineHeight` | `number`                                                                                   | Minimum height of the timeline area in px.                                                                                                                                                                                                                                                                                                                                                   |
| `review`         | `EditorReviewProps`                                                                        | Turns on the review layer (see "Review layer" below).                                                                                                                                                                                                                                                                                                                                        |
| `handleRef`      | `Ref<StudioEditorHandle>`                                                                  | `{ seek(ms), pause(), playheadMs() }` for the parent (jump to a comment, time a new one).                                                                                                                                                                                                                                                                                                   |

### `actions`

| Action            | Signature                                                                                                      | When                                                                                                                                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pickMedia`       | `({ slot: BrollClip \| null, accept: ('image' \| 'video')[] }) => Promise<{ mediaKey, kind, durMs? } \| null>` | "Swap photo / video" on a B-roll slot (`slot` set), and "Add B-roll → From product photos / videos" (`slot: null`). Resolve `null` on cancel.                                                                                               |
| `regenerateBroll` | `(slot: BrollClip, prompt: string) => Promise<Partial<BrollClip> \| null \| void>`                             | "Regenerate with AI" (Gemini Veo / image). Resolve the fields to change (e.g. `{ mediaKey, kind: 'ai_video' }`), or nothing when the job finishes later and the parent updates the timeline itself. The prompt is always saved on the slot. |
| `pickMusic`       | `() => Promise<{ trackKey, label } \| null>`                                                                   | "Choose music" in the Audio panel.                                                                                                                                                                                                          |
| `pickLogo`        | `() => Promise<string \| null>`                                                                                | "Choose logo" on a logo overlay; resolve the media key (read back with `kind: 'overlay'`).                                                                                                                                                  |
| `previewRender`   | `(timeline) => Promise<unknown>`                                                                               | "Preview render" button. A rejected promise shows its `message`.                                                                                                                                                                            |
| `finalRender`     | `(timeline) => Promise<unknown>`                                                                               | "Final render" button. Disabled while any B-roll slot is still empty.                                                                                                                                                                       |

`actions.swapTool(slot)` adds "Swap tool" to a scene's panel; the parent opens its "Generate with" picker.

## Review layer (`review` prop)

The Studio wraps the editor in `components/social/studio/review/StudioReview.tsx` (comments, Apply
comments, versions, approve, rule); the editor only draws:

- **Comments row** under Music: a marker per comment (moment or range, red open / green done). Drag
  across the row to start a range comment (`onRangeComment`), click a marker to pick it (`onSelectComment`).
- **Pins on the preview**: clicking the frame pauses and calls `onPinFrame({ x, y, timeMs })` (x, y 0–1).
  Pins show while their comment is on screen or picked; the draft pin is dashed.
- **Safe zones** toggle under the preview: app top bar, the bottom 220 px of 1920 and the like / share
  column (`safeZones()` in `review.utils.ts`).
- **Side panel**: a first tab (`panelLabel`) with `panel`; it comes forward when `focusKey` or the active comment changes.
- **Primary button** (`primary`) at the end of the toolbar; on a phone it sits in a bottom bar.
- **Phone (≤ 48em)**: review only — big preview, play bar, a scrubber with comment markers, then the panel.
  Editing stays on a wide screen.
- **Voice / music waveforms**: wavesurfer.js 8.0.5 (BSD-3) decodes each URL once (`Waveform.tsx`); the
  voice row draws each clip's own stretch of its take. `ResolvedMedia.peaks` skips the decode.

Not used, on purpose: `@xzdarcy/react-timeline-editor` (it brings its own row/action model, a second
timeline model next to Timeline v1) and `@hyperframes/player` (no proof yet that it previews Timeline v1
the same as our render).

Screens: `docs/video-studio/screens/review-*.png` (demo page, 1440×900 and 390×844).

## Timeline v1 (`timeline.types.ts`)

Zod schema `TimelineSchema` + types (`Timeline`, `ArollClip`, `BrollClip`, `Overlay`, …), `parseTimeline()`,
`emptyTimeline()`, `timelineDurationMs()`. Pure TS, no `@/` imports, so the backend can copy or import it.

```
{ version:1, aspect:'9:16'|'1:1'|'16:9', fps:30, look:{preset, intensity:0-1},
  audio:{denoise, targetLufs, music?:{trackKey, volume:0-1, duck}},
  aroll:[{id, takeKey, srcInMs, srcOutMs, atMs, faceBox?:{x,y,w,h}}],
  broll:[{id, kind, mediaKey, atMs, durMs, layout:'full'|'pip', motion?, transition, prompt?}],
  captions?:{styleId, words:[{text, startMs, endMs}]},
  overlays:[{kind:'logo'|'lower_third'|'cta'|'text', atMs, durMs, props}] }
```

- All times are integer ms on the output timeline; `srcInMs` / `srcOutMs` are inside the take. `faceBox` is fractions 0–1 of the take frame.
- An empty `mediaKey` on a B-roll clip is an **empty slot** waiting for a pick or AI.
- Overlay `props` the editor reads / writes: logo `{ mediaKey, position: top_left|top_right|bottom_left|bottom_right }`,
  lower third `{ title, subtitle }`, cta `{ text, subtext }`, text `{ text, position: top|center|bottom }`. Other keys are kept.
- Built-in ids: looks `natural, warm, cool, vivid, cinematic, mono`; caption styles `bold_pop, clean, karaoke, boxed`.
  Other ids are kept and shown as their id (the preview draws them like the closest default).

## Editing rules (`timelineReducer.ts`)

- **A-roll is magnetic**: clips always play back to back from where the first one starts. Dragging a clip reorders it; trimming,
  splitting or deleting shifts the clips after it. B-roll, overlays and captions keep their own times.
- Trimming / splitting never makes a clip shorter than 200 ms (`MIN_CLIP_MS`). Splitting a B-roll gives the second half a `cut` transition.
- Captions are **not** re-timed when A-roll is trimmed (the backend re-transcribes / re-aligns). Overlays and caption words have no id, so
  they are addressed by index.
- Undo / redo keeps the last 100 edits (`recordHistory`, `undoHistory`, `redoHistory`). A drag is one step.
- Snapping (on by default, `N` toggles, hold `Alt` while dragging to skip) snaps to 0, the playhead and every clip edge.

## Keyboard

Space play / pause · S split at playhead (selected clip, else the A-roll under it) · Delete / Backspace delete selected ·
Ctrl/Cmd+Z undo · Ctrl/Cmd+Shift+Z or Ctrl+Y redo · ← / → one frame (Shift: 1 s) · Home to start · + / − zoom (also Ctrl+wheel) ·
N snap · Esc clear selection. Shortcuts are ignored while typing in a field.

## Preview

`PreviewPlayer` plays the timeline in the browser: the A-roll take under the playhead (cropped around `faceBox`), B-roll
layers (full or picture-in-picture) with Ken Burns / pan motion and fade / slide / zoom transitions, captions in the chosen
style with the spoken word highlighted, overlays, and music with ducking. Looks are a CSS filter close to the real grade.
Denoise and loudness only happen in the render. It is a close preview, not the final render.

## Files

| File                                | What                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| `StudioEditor.tsx`                  | The editor: toolbar, preview, side panels, timeline, history, clock, shortcuts. |
| `TimelineView.tsx`                  | Tracks, ruler, playhead, drag to move / trim.                                   |
| `PreviewPlayer.tsx`                 | Browser preview.                                                                |
| `panels/*`                          | Clip (A-roll), B-roll slot, Look, Audio, Captions, Shape, Overlays.             |
| `timeline.types.ts`                 | Timeline v1 zod schema + types.                                                 |
| `timelineReducer.ts`                | Pure edits + undo / redo.                                                       |
| `timeline.utils.ts`                 | Snapping, what is on screen at a time, caption lines, preview CSS.              |
| `labels.ts`                         | Id → i18n key maps. Text lives in `src/i18n/app/webVideoEditor.ts`.             |
| `review.utils.ts`                   | Waveform slices, comment marker lanes, safe zones, frame pins (pure).           |
| `Waveform.tsx`                      | wavesurfer.js peaks → SVG bars for a clip's stretch.                            |
| `ReviewScrubber.tsx`                | Phone review bar with comment markers.                                          |
| `__tests__/timelineReducer.test.ts` | Unit tests: `npm run test:video-editor` (node:test via tsx).                    |
| `__tests__/review.test.ts`          | Review layer + Studio review helpers + the demo's in-memory review API.         |
