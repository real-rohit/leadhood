# Desktop mode — design polish plan ("Kishangarh Dusk")

Branch `claude/desktop-os-polish` → merged into `claude/desktop-os`. Experimental: not on master, not on the
landing page.

## 1. Identity: one bold idea, the rest disciplined

VentaIQ is the operating system of an Indian stone, marble and manufacturing business. The desktop should
feel like it was cut from the material those owners sell every day: polished stone under evening light.

**The one bold thing is the wallpaper.** The default, *Kishangarh Dusk*, is a deep navy slab with gold
veins running through it (generated in code: SVG fractal noise → banded alpha → gold flood, colours from
tokens, rasterised once as a data URI). Everything else stays quiet so the stone can speak: smoked glass,
ivory text, one accent that follows the wallpaper.

Wallpapers (My Preferences → Desktop, also in Control Center):

| Id | Name | Look | Appearance | Accent |
| --- | --- | --- | --- | --- |
| `dusk` (default) | Dusk | navy marble, gold veins, a warm glow low left | dark | gold |
| `makrana` | Makrana | white Makrana marble, grey-navy veins, faint gold | light | navy |
| `jade` | Jade | green Udaipur marble, ivory veins | dark | jade |
| `sandstone` | Sandstone | Jodhpur red sandstone, ochre strata | dark | terracotta |
| `galaxy` | Galaxy | Black Galaxy granite: ink black with gold flecks | dark | gold |

Appearance: **Auto** (follows the wallpaper), Light or Dark. The accent (focus glow, selected tab, agent
orb rim, the active Spaces dot) follows the wallpaper.

## 2. Palette (mapped onto Ivory Crest tokens)

| Name | Hex | Token | Use |
| --- | --- | --- | --- |
| Dusk | `#060C24` | `deskDusk` (new single) | wallpaper base, deepest shadow |
| Crest navy | `#16296B` | `navy.6` | light-mode ink, primary buttons |
| Kishangarh gold | `#C99536` | `gold.5` | veins, accent, agent rim |
| Vein light | `#E2BF72` | `gold.3` | highlights in veins, focus glow on dark |
| Makrana ivory | `#F7F4EC` | `ivory` | text on dark glass, light glass base |
| Jade | `#1D5747` | `jade.6` | "working / done" status |

All new colours live in `design/tokens.json → semantic.desk` (`--color-desk-*`); the stylesheets hold no
literal colours.

## 3. Type (Inter Variable, SF-Pro-like optical sizing)

`font-optical-sizing: auto` plus size-dependent tracking (Apple's SF tracking table, rounded):

| Role | Size / line | Weight | Tracking |
| --- | --- | --- | --- |
| Display (greeting) | 40 / 44 | 680 | -0.024em |
| Title (widget hero number) | 44 / 44 | 650, tabular | -0.03em |
| Headline (window title, menu bar app) | 13 / 16 | 650 | -0.003em |
| Body | 15 / 20 | 450 | -0.009em |
| Label (widget title, dock tooltip) | 13 / 16 | 600 | -0.003em |
| Caption (Launchpad label) | 12 / 16 | 500 | 0 |

One-word labels, no all-caps eyebrows (the old "APPS" heading is gone; sections use Title case).

## 4. Space and grid

- **4/8 grid**: every size, padding and gap is a multiple of 4 (mostly 8).
- **One gutter: 16 px. One outer margin: 24 px.** The employee strip owns a 80 px rail on the left; the
  desktop mirrors it on the right (`--desk-rail: 80px`) so the agent column is centred on the screen.
- **Widget grid** (`widgets/grid.ts`, the widgets branch): one square unit, one 16 px gutter, footprints
  S 2×2, M 4×2, L 4×4, XL 8×4; the centre columns are the agent's; both sides are filled to the same
  height and the grid is centred vertically inside the safe area.
- **Optical centre**: the agent block sits 4 % above the mathematical centre of its column (the orb's
  visual weight pulls it down otherwise).

## 4b. Safe areas (owner rule, 2026-11-13)

Every surface sits inside the same safe area and never uses margins of its own: desktop widgets,
AI-employee desktops, Launchpad, app windows, Mission Control. Tokens on `.vq-desk` (desktop.css):

| Token | Value at 1440 × 900 | Meaning |
| --- | --- | --- |
| `--desk-safe-top` | menu bar 28 + **32** = 60 | first content under the menu bar |
| `--desk-safe-left` | strip right 80 + **16** = 96 | first content beside the AI-employee strip |
| `--desk-safe-right` | **24** | right edge |
| `--desk-safe-bottom` | dock zone 88 + 8 = 96 (≥ 24 above the dock) | last content above the dock |
| windows | 16 under the bar, 96 / 24 at the sides, 16 above the dock | app windows |

The widgets take them through `--widgets-safe-*`; the employee desktop through `.vq-de-desk__inner`; the
Launchpad through its padding. Checked by `tests/desktop-os/desktop-polish.spec.ts` ("spacing"),
`widgets.shell.spec.ts` (every side, 1440 × 900 and 1280 × 720, edit mode too) and before every media run
by `record-demo.mjs` (`assertGaps`). Inside cards: 16 padding, 8 between rows, 4 between a label and its
value, 12 between a heading and its body.

## 5. Radius scale (concentric: inner = outer − padding)

| Level | Radius | Where |
| --- | --- | --- |
| Dock | 24 | dock shelf and the Spaces segment at its right end |
| Widget | 22 | widget cards: 22 continuous corner, 16 padding, inner tiles 12, a 0.5 px hairline rim (agreed with the widgets branch) |
| Window | 16 | app windows, Launchpad search field 12 |
| Popover / menu | 12 | menus, Control Center, dock chat (items 6) |
| Tile | superellipse | app icons: SVG mask, n ≈ 5 (Apple's squircle), not border-radius |
| Chip | capsule | chips, pills, tooltips 8 |

## 6. Elevation

| Level | Shadow | Where |
| --- | --- | --- |
| e1 | 0 1 2 / 0.12 + 0 8 24 / 0.18 | widgets |
| e2 | 0 2 6 / 0.16 + 0 16 40 / 0.32 | dock, strip, popovers, menus |
| e3 | 0 4 12 / 0.18 + 0 32 80 / 0.45 + 0.5 px hairline | app window |

Shadows use the `deskShadow` token (navy-black), never pure black.

## 7. Glass recipe (superseded on the desk by §7b Liquid Glass)

`background: tint (dark: dusk 52 %, light: ivory 62 %)` + `backdrop-filter: blur(28px) saturate(170%)` +
`inset 0 1px 0 highlight (white 22 % dark / 70 % light)` + `inset 0 0 0 0.5px hairline`. At most three
blurred layers stack at any point (menu bar / dock / one popover). Widgets are glass but never overlap.
Text on glass is ivory 96 % (dark) or navy-9 (light): both measured ≥ 4.5 : 1 on the worst wallpaper area.

## 7b. Liquid Glass (2026-11-13)

Our own take on Apple's Liquid Glass, not generic glassmorphism: a thin lens of stone-clear glass lit
from the **top-left**, with a warm gold glint on the rim (Ivory Crest), navy ink in the light default
and ivory ink in the dark look. §7 above is the previous recipe; this replaces it on the desk.

**Tokens.** Colours: `design/tokens.json → semantic.desk.lg*` (CSS `--color-desk-lg-*`). Sizes:
`motion.desktop.glass` (CSS `--desk-glass-*`, TS `desktopMotion.glass`). Recipe variables on `.vq-desk`
(`desktop.css`): `--lg-rim --lg-warm --lg-edge --lg-sheen --lg-floor --lg-lens --lg-panel --lg-depth
--lg-contact`, combined into `--lg-stack` (box-shadow), `--lg-stroke` (edge light) and `--lg-vibrancy`.

| Layer | Token(s) | Light (default) | Dark |
| --- | --- | --- | --- |
| 1. Backdrop: lens | `url(#vq-lens-<id>)` + `blur(--desk-glass-blur-lens)` + `saturate(--desk-glass-saturate)` | 2 px, 180 % | same |
| 1. Backdrop: vibrancy (everything else, Safari / Firefox) | `blur(--desk-glass-blur-panel / -menu / -tip)` + `saturate(180%)` | 22 / 30 / 18 px | same |
| 2. Tint: lens surfaces | `lgLens*` | ivory 34 % | dusk 40 % |
| 2. Tint: where text sits (Quick settings, Notification Center, tray, menus, popovers) | `lgPanel*` | ivory 84 % | dusk 82 % |
| 2. Tint: composer (always light, navy text) | `lgComposer`, `lgComposerFocus` | white 86 % / 94 % | same |
| 3. Specular rim (top-left light) | `inset 2px 2px 3px -2px lgRim*` | white 95 % | white 50 % |
| 4. Inner top highlight + floor shade | `inset 0 14px 22px -16px lgSheen*`, `inset 0 -12px 20px -16px lgFloor*` | white 55 % / navy 6 % | white 12 % / dusk 30 % |
| 5. Edge light, 1 px (`::before`, masked to a ring) | `linear-gradient(135deg, lgRim 0, lgWarm 16 %, clear 40–64 %, lgEdge 100 %)` | gold-3 40 % glint, navy 14 % foot | gold-3 30 %, white 10 % |
| Depth | `0 1px 2px lgContact*`, `0 10px 28px -8px lgDepth*`, `0 28px 64px -20px lgDepth*` | navy 12 % / 16 % | dusk 40 % / 50 % |
| Widgets (cheap material) | `lgWidget*` fill, rim + hairline + depth, **no live blur** | ivory 80 % | dusk 66 % |

**Refraction (the lens).** Only on three small surfaces: the dock, Quick settings and the agent
composer (`components/desktop/glass/liquidLens.ts`). Each gets an SVG filter: `feImage` (a displacement
map) → `feDisplacementMap` (scale `scaleDock 40`, `scaleCc 28`, `scaleComposer 32`). The map is a rounded
rectangle drawn once per size on a canvas and cached: flat (128,128) in the middle; inside the bezel
(`bezelDock 16`, `bezelCc 22`, `bezelComposer 18` px) each pixel points back toward the centre along the
edge normal with a smoothstep profile, strongest at the rim, so the wallpaper bends inward at the edge
like a convex glass lip. While the dock magnifies the old map stretches; the exact one is drawn when the
size settles (idle callback), never per frame.

**Where it runs.** Chromium only (`userAgentData` brand + `CSS.supports('backdrop-filter','url(#…)')`),
not on low-end machines (< `genie.lowEndCores` cores), and off with `localStorage['vq.glass.lens']='off'`.
It sets `<html data-vq-lens>`; a surface switches to the lens only once its map is ready
(`data-lens="on"`). Safari and Firefox keep the vibrancy recipe (blur + saturate) with the same rim,
highlight, edge light and shadows.

**Frame budget over the live Fluid waves** (`html[data-vq-fluid-live]` keeps every other desk blur off):

- Dock + composer keep the lens: one displacement pass over a thin strip with a 2 px blur.
  `tests/desktop-os/glass.spec.ts` "perf: lens A/B" (rAF + Chrome trace, lens toggled on/off 3× in one
  page, 4 s each): **57.8 fps with the lens vs 58.9 fps without** (headless Chromium, SwiftShader
  software GL on the cloud runner, so the absolute numbers are CPU-bound; the delta is the cost).
- Quick settings is larger and needs a 22 px blur under the lens: with the waves moving it measured
  ~7 fps lower, so over the live waves it keeps the frosted blur and refracts only on a still wallpaper
  (other wallpapers, waves paused under a window, reduced motion).
- With a panel or menu open, the dock and composer also drop their lens over the live waves (blur and lens
  layers together measured ~15 fps lower). With that rule: 55.3 fps lens-on vs 51.4 fps lens-off
  (within noise).

**Contrast.** Text sits only on the `lgPanel` / `lgComposer` tints (≥ 82 %) or on opaque icons, so it holds
≥ 4.5 : 1 on the worst wallpaper area: `fluid.spec.ts` contrast tests (light + dark, 3 moments) and
`glass.spec.ts` (composer placeholder on its pill).

**Media** (`docs/desktop-os/media/glass/`, 1440×900 @2x over the live Fluid wallpaper, made with
`node tests/desktop-os/glass-shots.mjs`): `light-*` (default) and `dark-*`: `desk`, `dock`, `composer`,
`quick-settings`, `menu`.

## 8. Motion spec (all in `design/tokens.json → motion.desktop`)

| Moment | Motion |
| --- | --- |
| Dock magnification | icons grow upward from a fixed baseline, neighbours pushed sideways; cosine falloff, 48 → 80 px, reach 160 px; spring `magnify` (mass 0.1, stiffness 170, damping 14) |
| App open | zoom from the clicked icon: spring `windowOpen` (bounce 0.12, visual 0.42 s) |
| Launch bounce | dock icon jumps 2 × (−18 px, −8 px) while the app loads |
| Minimise — Genie | window snapshot (`html-to-image`) drawn on a canvas in 64 horizontal slices; each slice narrows towards the dock icon along a cubic "funnel" curve, then the whole sheet slides into the icon. 560 ms out, 480 ms back |
| Minimise — Scale | the window scales into its dock icon (macOS "Scale effect"). Used on low-end devices (≤ 4 cores or `saveData`), when the snapshot fails and with reduced motion (as a 150 ms fade) |
| Close / remove | poof: 5-frame puff, 200 ms |
| Launchpad | backdrop blur + fade 300 ms, grid scales 1.08 → 1, icons stagger 12 ms (cap 150 ms) |
| Spaces | spring `spaces` (stiffness 260, damping 32); rubber-band at the ends (30 % of the overscroll, springs back) |
| Agent orb | idle: breathing scale 1 ↔ 1.03 (4.8 s); listening (composer focused): rim glows in the accent; thinking: the gold vein ring spins |

Reduced motion (OS setting or the member's Animations switch): every CSS duration is 0, springs become
fades, the genie becomes a fade.

## 8b. Integration (helpers' branches)

- `window-fx/` (genie on WebGL2 with a 2D fallback, Scale, zoom, bounce, poof, Mission Control): the
  app window's yellow light calls `windowFx.minimize`, the dock icon `windowFx.restore`; Shift + click =
  slow motion; F3 / Ctrl + ↑ = Mission Control. Its "Minimise windows using" setting is in My Preferences.
- `agent/` (WebGL orb, composer, chips, dock popover with an arrow) replaces the CSS stone orb.
- `menubar/`, `employees/` (chrome) and `widgets/` keep their own styles and read the shell tokens above.

## 9. Review against the brief — what changed so it does not look templated

- First draft was "macOS on navy": lavender glass widgets, rainbow orb, generic mesh gradient. That reads
  as a template. Changed to **stone**: a marble wallpaper made in code, smoked glass, gold used only for
  veins, accent and the agent's rim.
- Dropped the rainbow conic agent icon/orb for a **polished-stone orb**: navy sphere, gold vein ring, ivory
  specular — the same material as the wallpaper, so the agent belongs to the desktop.
- Removed decorative extras that added noise (pin dots on Launchpad icons, all-caps eyebrows, coloured
  pastel tiles on dark glass).
- Kept boldness in one place (the wallpaper); the dock, windows, menus and widgets follow one radius,
  shadow and glass scale.
- Readability first for owners who read little: big icons (72 px in Launchpad), one-line labels, numbers
  44 px, no jargon.

## 9. No top bar, new window controls (owner, 2026-11-13)

- **No top bar on the desktop.** Its status items live in the **tray**, bottom-left, centred on the
  dock's line (48 px, radius 16): VentaIQ menu (About, My preferences, Switch business, Language ▸,
  Do this with your AI ▸, Lock, Log out), bell, WhatsApp numbers, Quick settings, clock (opens the
  Notification Center). Quick settings and the Notification Center rise from the tray. Search is
  Launchpad; the agent is the dock's first icon. Phones keep their 28 px status bar.
  `--desk-menubar` is `0px` on the desktop, so every safe area starts at the screen top (+32).
- **Window controls**: the app icon and name on the left; one control group on the right with real
  32 px targets and clear glyphs (Minimise to the dock, Full size / Exit full size, Close), tooltips,
  a red tint only on Close hover, double-click the bar for full size. No coloured dots.
- **Default look**: light Fluid on the stone base (navy ink, gold accents); dark is an option.
