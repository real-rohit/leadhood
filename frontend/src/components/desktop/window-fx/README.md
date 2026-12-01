# window-fx: window and app transitions (Desktop mode beta)

macOS-grade window effects for the Desktop shell: **Genie** minimise / restore, **Scale**, the
**open-from-icon zoom**, the Dock **launch bounce**, the **poof** on remove and **Mission Control**.
Experimental (Desktop mode is not on the landing page). Branch `claude/desktop-os-fx`; the lead
session (`claude/desktop-os-polish`) wires it into the shell.

Media: `docs/desktop-os/media/fx/`, which holds `genie-frames.png` (frame by frame),
`genie-mission-control.mp4`, `mission-control.png`, `genie-2d-fallback.png`,
`genie-scrolled-p0.png` and `perf.json`.

## API

```ts
import { windowFx, MissionControl, useMissionControlShortcut, useWindowFxSetting, WindowFxSetting } from '@/components/desktop/window-fx';

await windowFx.open({ el, fromRect });     // zoom out of the clicked icon: spring {130, 19}, opacity 0→1 in the first 120 ms
await windowFx.close({ el, toRect });      // shrink into the icon, 250 ms
await windowFx.minimize({ el, toRect });   // Genie (or Scale) into the Dock icon. el is LEFT HIDDEN (visibility)
await windowFx.restore({ el, fromRect });  // reverse; el is shown on the last frame
const b = windowFx.bounce(iconEl, { until: appReady }); // hop 0 → −14 → 0 until ready; b.stop(), await b.done
await windowFx.poof(rect);                 // ~200 ms puff where a Dock icon was removed
windowFx.prepare(el);                      // warm the snapshot (hover on the yellow light / title bar)
windowFx.hide(el); windowFx.show(el);      // the same hiding the effects use (data-vq-fx-hidden)

const [effect, setEffect] = useWindowFxSetting(); // 'genie' | 'scale' (member's choice, Genie by default)
<WindowFxSetting />                               // ready-made "Minimise windows using" control for My Preferences

<MissionControl apps={[{ id, label, el, icon }]} onPick={(id) => …} onClose={() => …} />
useMissionControlShortcut(toggle);                // F3, Ctrl + ↑, three-finger swipe up (touch screens)
```

Every promise resolves to the effect that really ran: `'genie' | 'scale' | 'fade' | 'cancelled'`.
A new effect on the same element cancels the running one. `lastFxStats` holds the last run's
frame numbers.

### Wiring notes for the shell (lead)

- **Minimise needs the window to stay mounted.** Keep the `<section>` in the DOM while minimised.
  windowFx hides it with the `data-vq-fx-hidden` attribute, not `style.visibility`, so a React
  re-render can't show it under the ghost. Call `restore` with the Dock icon's rect, and mark the
  window open in state only **after** the promise resolves. `AppWindow`'s yellow light today
  returns to the desktop. Point it at `minimize`.
- `open` / `close` animate `x / y / scale / opacity` on the element with `motion`'s `animate()`.
  Use them instead of `AppWindow`'s variants (`initial={false}`, no exit variant) or keep the
  variants and use windowFx only for minimise / restore. Don't run both on the same element.
- Call `windowFx.prepare(el)` on `pointerenter` of the title bar or traffic lights. The minimise is
  then instant, because the snapshot is already there (cache ≤ 2 s old for a minimise; restore
  reuses the minimise picture).
- Dock: `bounce(iconEl, { until })` on launch, `poof(rect)` when an icon is dragged out. The Dock
  already has its own poof; switch to this one or keep it.
- Mission Control: render it in the **same container as the windows** (it sits on z-index 35 and
  lifts the windows to 36 while open). It moves the real windows, so the thumbnails are live, and
  makes them `inert`. Mount = open; it plays its own exit and then calls `onPick` / `onClose`.
  The selection ring and the shadow are drawn on the window itself (`data-vq-fx-mc-active`,
  sized by `--vq-fx-mc-scale`), so they travel with it. Labels fade in 120 ms the moment exit
  starts. Give desktop overlays that are not windows (widgets, cards) the class
  `vq-fx-hide-in-mc`: they fade out while `<html data-vq-mission-control>` is set.
- Layout: one shared scale for all windows, rows packed with equal 48 px gaps, each row centred,
  between the menu bar + 40 and the Dock − 40 (bisection on the scale, `missionLayout.ts`).
  Add a Dock button with the label `t('webDesktopFx.mc.open')`.

## How the genie works

`genieMath.ts` is pure math over a rectangle grid, in a frame where the flow runs "down". A Dock
on the left, right or top is handled by rotating into that frame and back.

1. **Stretch** (0 → 45 %): the edge facing the Dock is pulled to the icon and narrows to the
   icon's width. The sides bend into an S-curve: a smoothstep funnel per vertex row between the
   window top and the icon top. The far edge stays put.
2. **Slide** (30 → 85 %, overlapping): the far edge slides down the funnel, so every row is
   squeezed through the neck into the icon. Easing is easeInOutCubic.
3. **Squeeze** (85 → 100 %): the last strip shrinks into the icon's centre and fades, so the icon
   is clean and at full opacity on the last frame (tested by a pixel diff).

`genieRenderer.ts` draws it with **WebGL** (WebGL2 when available):
- One textured mesh with about one row per 6 px of window height (60–128 rows, so each side is
  one smooth curve), updated on the CPU per frame.
- Linear filtering plus **mipmaps** (WebGL2 handles the non-power-of-two snapshot), so squeezed
  rows don't shimmer.
- A **shadow pass** under the ghost, ≈ `0 20px 40px` at 35 % in the theme's darkest ink, fading
  as the window pours in.
- The canvas covers only window ∪ icon plus room for the shadow (in device pixels), with no MSAA,
  no depth and no stencil.
- No allocation inside the animation loop.

Without WebGL it falls back to a **2D canvas**: it clips to the anti-aliased outline of the
curve, draws the snapshot in ~2 px slices with smoothing and a 1 px overlap (no seams), and
draws the same shadow. At rest it matches WebGL within 0.93 / 255.

`snapshot.ts` (modern-screenshot) takes the picture:

- **Hidden windows**: a minimised (hidden) window is captured made visible at opacity 0 for the
  few ms of the capture, so the picture is never an empty box.
- **Exact view**: scrolled containers are shifted by their scroll offset in the clone.
  Off-screen nodes are dropped, and their oversized ancestors are re-sized to what is left.
  Scrollbars are hidden (macOS overlay look). The pixel-diff test compares the snapshot with the
  real window: mean channel difference **0.47 / 255**.
- **Fast**: only the visible part of the window is cloned, with a visual CSS subset
  (`styleProps.ts`) instead of ~400 properties per node. That is **~35 ms** warm, against ~900 ms
  without it, on the 4-core cloud box.
- **Safe**: there is a 280 ms budget (`desktopMotion.duration.snapshotBudget`). On a timeout or
  error the minimise falls back to **Scale**, and a late picture still fills the cache.
- **No flicker**: the first canvas frame equals the window (p = 0). One frame is spent there for
  the texture upload and the snapshot clean-up, and only then is the real element hidden and the
  500 ms clock started. A restore shows the element and removes the canvas in the same frame.

## Reduced motion and slower devices (`profile.ts`)

| Condition | Effect |
| --- | --- |
| OS "reduce motion" or Animations = Off | 150 ms fade (`reducedFade`); no bounce, no poof, Mission Control jumps |
| Animations = Less, or fewer than 4 CPU cores (`desktopMotion.genie.lowEndCores`) | Scale |
| Otherwise | Member's choice (Genie default) |

## Tokens (`design/tokens.json → motion.desktop`)

These were added: `duration.genie` 500, `duration.scaleClose` 250, `duration.missionControl` 320,
`duration.snapshotBudget` 280, `spring.missionControl` {260, 30} and `dock.bounceHeight` 14. CSS
uses `--motion-desktop-*` only (the motion lint passes) and colours come from tokens.

## Text

`webDesktopFx.*` (`frontend/src/i18n/app/webDesktopFx.ts`) has English, Hinglish and Hindi, and the
other 9 languages are in `public/i18n/*.json`. The export reports 0 missing.

## Tests and performance

`frontend/tests/desktop-os/window-fx.spec.ts` bundles `demo/` (a mock desktop) with esbuild and
needs no `next dev` or backend:

```
cd frontend && npx playwright test tests/desktop-os/window-fx.spec.ts --trace off
```

It runs 10 tests covering Genie minimise and restore (no blank frame), frame strip and 2D
fallback, the snapshot pixel diff, Scale / zoom / close, the launch bounce, the poof, Mission
Control (F3, Ctrl + ↑, grid without overlaps, pick, Esc), reduced motion / low-end / snapshot
failure fallbacks, the perf trace and the MP4.

**Perf** (2026-11-13, cloud box: 4 cores, headless Chromium, **software** GL / SwiftShader,
1440×900). There were 10 genie runs, 5 minimise and 5 restore:

| Metric | Value |
| --- | --- |
| rAF frame rate | **60 fps** average and minimum |
| Worst frame gap | **16.8 ms** |
| Chrome trace (PipelineReporter, inside the `vq-fx:genie` user-timing marks) | **≈300 frames presented, 0 dropped** (counted per frame sequence) |
| Snapshot before a minimise | 30–68 ms |

Before tuning, the same run measured 39.7 fps: a full-viewport canvas, MSAA, and the snapshot
inside the timed window. A real GPU has far more headroom than this software renderer.

## Design review log

**Round 1** (parent critique, 9 items; all fixed in `d0d5e7f6` and `08cf2600`, media re-shot):

1. **2D fallback was empty.** The snapshot was taken while the window was already hidden, so it
   came out blank. A hidden window is now captured visible at opacity 0. The 2D path now has an
   anti-aliased clip, ~2 px smoothed slices with a 1 px overlap, and a shadow. It matches WebGL
   within 0.93/255 at rest.
2. **Faceted mesh.** Now 60–128 rows (~6 px each), WebGL2 mipmaps and linear filtering, a shadow
   pass, and no allocation per frame.
3. **Restore showed the real window and the ghost together.** The window is now hidden with the
   `data-vq-fx-hidden` attribute (React can't undo it), and the app marks it open only after
   `restore` resolves. A per-frame test checks "never both, never blank".
4. **Tail ran past the icon.** A squeeze phase (85–100 %) now shrinks the last strip into the
   icon and fades it. A pixel test checks that the icon is clean at p = 1.
5. **Mission Control exit left the ring and label behind.** The ring now lives on the window
   (scale-corrected) and is removed when exit starts. Labels fade in 120 ms.
6. **Blurred card in Mission Control.** Non-window overlays with `vq-fx-hide-in-mc` now fade out
   while Mission Control is open.
7. **Setting text contrast.** The card is now glass (white 86 %, blur 30, radius 12, padding 16).
   Label is 12.0:1 and helper 9.9:1. The demo root was missing `.vq-desk`.
8. **Mission Control layout.** One shared scale, rows packed with equal 48 px gaps and centred,
   between the menu bar + 40 and the Dock − 40. The thumbnails got a deep shadow and a hairline.
9. **White first paint.** The bench html/body are painted in the wallpaper base token, and the
   MP4 skips its first 0.4 s.

Perf after round 1: 60 fps (worst frame 16.8 ms), 299 frames presented and 0 dropped in the
trace, snapshot 31–50 ms. Playwright: 10/10.
