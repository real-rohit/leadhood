# Wallpaper theme

Every desk surface takes its colours from the wallpaper and stays readable (owner 2026-11-13).

- `sample.ts`: a 16×10 colour grid of the wallpaper. Fluid: its palette tokens (`fluidMeshGrid`;
  the drifting colour fields never leave that palette, so it is not re-sampled while it moves —
  per-frame sampling and easing repainted every glass surface and cost the dock frames). Stone
  wallpapers: the grid is computed once from the same token colours and gradient geometry as their SVG
  (veins / flecks kept as "fine" extremes for bare text and the unblurred widget glass). Then the
  colours behind each region: dock (+ its tooltips), tray, AI-employee strip, widgets, agent centre.
- `derive.ts` (pure): dominant hue → the nearest brand ramp (navy, gold, jade, sea, rose,
  terracotta; grey wallpapers keep the appearance's own accent). Each region's glass opacity is the
  lowest that keeps its inks ≥ 4.5:1 (with a margin) over the darkest and lightest cell behind it;
  if even the most opaque glass is not enough, that region's text tone flips. Hysteresis on the
  ramp (clearly nearer, twice in a row), on opacity (stronger at once, lighter after a clear drop)
  and on tone. App windows get the Mantine primary from the same ramp, at the first step that keeps
  white-on-primary and primary-on-page ≥ 4.5:1.
- `useWallpaperTheme.ts`: samples every 2.5 s on live Fluid (30 s when still or on a stone
  wallpaper, plus resize / Spaces events), writes `--vqt-*` on `.vq-desk` and sets `data-wtheme`.
  The variables are registered `<color>` properties (initial values from the tokens at runtime).
- `theme.css`: maps `--vqt-*` onto the desk variables, the tray, menus, widgets, agent (a scrim
  behind the greeting only when needed), employee desktops, Launchpad, Mission Control and the
  Mantine primary inside `.vq-window`. Colours ease over `--motion-desktop-theme` (0 ms under
  reduced motion).

`window.__vqTheme` holds the last result (ramp, tones, opacities, contrast report) for tests.
Spec: `tests/desktop-os/theme.spec.ts`. Media: `node tests/desktop-os/record-theme.mjs sheet|clip`
→ `docs/desktop-os/media/theme/`.
