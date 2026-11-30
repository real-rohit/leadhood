# Desktop mode polish: research and decisions

Branch `claude/design-polish`, 2026-11-17. Goal from the owner: Desktop mode must look premium,
quiet and polished, "nothing alien or flashy"; the old icons "look like an interface from 10 years
ago". This note records what the best current systems do, what we took from each, and the rules
the Desktop now follows. Screens: `docs/design/screens/{before,after}/`.

## 1. What the reference systems do

| System | What makes it feel current | What we take |
| --- | --- | --- |
| **Apple HIG, macOS Tahoe (Liquid Glass)** | Icons are built from flat layers (background + 1–3 foreground layers); the system adds light, depth and the specular edge. Three appearances: default, **dark** (dark tile, tinted glyph) and clear/tinted. Glass is reserved for the navigation layer (menu bar, dock, sidebars), content stays solid. Concentric radii: a control's radius = its container's radius − padding. | Icons drawn flat, light applied once by the tile. A real dark appearance: graphite tile + tinted glyph. Glass only on chrome (menu bar, dock, popovers), solid surfaces for windows' content. Concentric radii. |
| **macOS Big Sur → Sequoia app icons** | One squircle (superellipse, n≈5) for every app, a consistent glyph optical size (~55% of the tile), one light source from the top, a short soft contact shadow under the tile, no texture. | Kept our n = 5 squircle; glyph box 52% of the tile; one shadow (tight, low opacity); no noise/grain. |
| **SF Symbols** | One stroke weight per size, round caps and joins, optical sizes (heavier strokes at small sizes), hierarchical rendering (secondary parts at lower opacity). | Line glyphs with round caps/joins; stroke steps up from 1.6 → 1.8 → 2.0 (24 px grid) as the tile gets smaller. |
| **Vercel Geist** | Neutral greys with a 10-step scale, high-contrast text, 1px hairlines in place of shadows, radii 6/8/12, tabular numerals in data. | Hairlines before shadows; tabular numerals in the clock, counters and the calendar date. |
| **Linear** | Dense but calm: one accent, LCH-derived greys, subtle inner borders on raised surfaces (top edge lighter), fast (~150 ms) ease-out on hover, spring only on spatial moves. | Inner top highlight on raised glass, short ease-out for hover/press, springs only for movement (tokens `desktopMotion.spring.*`). |
| **Raycast** | Command palette and extension icons: gradient squircle + white line glyph; keyboard first; crisp 1px separators in dark mode. | The tile + porcelain line glyph language; visible focus rings everywhere. |
| **shadcn/ui, Radix Themes** | Tokens as CSS variables, focus ring = 2px ring in the accent with an offset, `data-state` driven styling, skeletons instead of spinners. | `:focus-visible` ring from `--color-action-focus-ring`; skeletons for loading widgets and windows (already present: `widget-skeleton`, `window-skeleton`). |
| **Arc** | Soft, warm surfaces; motion that explains where something went; personality in one place only. | Personality stays in the wallpaper and the Agent orb; the chrome is quiet. |
| **Things 3** | Generous whitespace, one serif-free type family, almost no borders, gentle shadows, delight in tiny details (checkbox animation). | Spacing and type scale discipline (section 3). |
| **Stripe** | Restrained palette with one strong brand hue, precise alignment, data in tabular figures, long soft shadows with low opacity. | Long, low-opacity elevation shadows on windows; tabular figures. |

## 2. Icon sets compared

| Set | Style | Fit for VentaIQ |
| --- | --- | --- |
| SF Symbols | Apple only, licence forbids use on other platforms. | Reference only. |
| **Tabler** (already a dependency, `@tabler/icons-react` 3.44) | 5,900+ line icons, 24 px grid, 2 px stroke, round caps/joins; stroke width adjustable per use. | **Chosen** for glyphs: no new dependency, every app has a fitting symbol, matches the icons used inside the app pages, so the Desktop and the pages speak one language. |
| Phosphor | 6 weights incl. duotone; very consistent. | Good, but a new dependency (shared `node_modules` across sessions); duotone would fight the tile's own light. |
| Lucide | Fork of Feather, 24 px, 2 px stroke, very clean. | Almost identical look to Tabler; no reason to add it. |
| Hugeicons | Large set, several styles (stroke rounded, bulk, duotone). | Pro styles are paid; free set similar to Tabler. |

## 3. Rules the Desktop follows now

**Icons** (`desktop/icons/AppArt.tsx`, `glyphs.tsx`, `specs.ts`)
- Owner's pick (2026-11-17) from four tile looks (`screens/after/icon-looks.png`: Tinted, Jewel,
  Porcelain, Glass): **Porcelain**. Light: a white porcelain tile (`stone-0 → stone-2`), a fine
  bezel line just inside the edge, the glyph in the app's hue (`ramp-6`; neutral apps in deep ink).
  Dark: graphite tile with the glyph in the hue's light step. The other looks stay available
  through `<AppArt look=…>` (a possible member preference).
- The rules below describe the Tinted look the set started from; tile, light, rim and shadow rules
  are shared by every look.
- One squircle (n = 5) on a 100-unit box; glyph box 24 → 76 (52%); stroke 1.6 / 1.8 / 2.0 by tile size.
- Light appearance: tile = hue ramp step 5 → 7 (6 → 8 for the lighter gold, ochre, olive, brass), porcelain glyph
  (`stone-0`). Neutral tiles: porcelain tile with a navy glyph, or slate with porcelain.
- Dark appearance: warm graphite tile (`ink-7 → ink-9`) with the hue pooled faintly at the top and the
  glyph in the hue's light step (`r-2`), the way Tahoe's dark icons look. The Agent keeps a gold sparkle.
- Light comes from one place: a soft top light (22% → 0 over the top half) and a 1px inner rim (lit
  top, shaded bottom). No specular hotspot, no bevel, no grain, no drop shadows inside the tile.
- One contact shadow under the tile (blur 4px, 42% dark / 20% light).
- All colours from the token palette; the appearance switch is CSS (`--art-*-l` / `--art-*-d`).

**App window** (owner: "the whole app box looks cheap"): radius 20; a hairline edge, a lit inner rim
and three soft shadow layers (contact, near, far) instead of one heavy blur; a 48 px porcelain title
bar lit at the top with one hairline under it; window controls without a grey tray (round hover
wells, a hairline before Close, 15 px glyphs). Inside a window: bordered cards get a hairline and a
faint contact shadow, fields and buttons a 10 px radius, secondary buttons are porcelain with a
hairline (not a grey-blue fill), primary buttons get a lit top edge. Classic pages are untouched.

**Words are never cut** (owner, 2026-11-17): widget lists wrap their rows and show only the rows
that fit whole, the rest become "+N more" (`widgets/FitList.tsx`, `useFitRows`); titles, tile labels,
funnel names and note hints wrap instead of "…". `tests/desktop-os/text-fit.spec.ts` walks
1920×1080, 1440×900, 1280×720, 1024×768, 768×1024, 390×844 and 360×740 (desktop, Launchpad, Quick
settings, Notification Center, desk drawer, every widget kind at every size) and fails on any
ellipsis, clipped line or text outside its card. Screens: `screens/text-fit/{before,after}/`.
Before this change the same walk found 134 cut texts (1 at 1920, 8 at 1440, 25 at 1280, 8 at 1024,
17 on the tablet, 25 at 390, 50 at 360); after: 0. 2560×1440 and 3840×2160 are in the walk too.

**Big desktops** (widget-studio raises the grid unit to 168 px on 2560 / 4K): widgets are drawn for a
104 px unit, so a bigger unit sets `--widgets-scale` (unit ÷ 104, never below 1) and every card
zooms its contents with it: type, rows, rings, padding and corner grow together, and FitList
measures in visual px so the extra height becomes extra rows. Hero numerals and rings also follow
their card through container units. Checked with the 168 px unit at 2560×1440 and 3840×2160
(`screens/text-fit/bigscreen/`). Open: at a true 3840 CSS-px viewport (a 4K screen at 100 %
scaling) the dock, menu bar and side dock stay at their normal size; most 4K screens run at 200 %,
where the viewport is 1920 px and everything already fits.

**Chrome**: glass only on the navigation layer (menu bar, dock, popovers, Launchpad veil); window
content solid. Hairlines (`--desk-hairline`) before shadows. Concentric radii. Focus ring visible
on every control. Motion: hover/press short and ease-out, spatial moves on token springs, everything
off under `prefers-reduced-motion`.

## 4. Skills and plugins used

- `frontend-design` (loaded): plan-then-build discipline, restraint, "spend boldness in one place".
- `ui-design-review` (review/polish skills): run on the after-screens; findings in section 5.
- Searched the plugin catalog for icon/design-system tools: nothing beyond the design plugins
  already installed.

## 5. Review findings (ui-review on the rendered screens)

Purpose of the Desktop: an owner or agent opens their work apps, sees the day at a glance and asks
the AI agent. The one thing: reach an app or the agent in one move.

Rendered with `tests/desktop-os/design-shots.mjs` on the Playwright mocks, 1440×900 and 390×844,
light (Fluid) and dark (Dusk). Before: `screens/before/`, after: `screens/after/`.

**Must fix (all fixed in this branch)**
1. Notification Center and the menus were cut by the AI-employee side dock (the menu bar's stacking
   context sat at z 40, the side dock at 55). Fix: an open panel lifts the menu bar slot to 56.
2. Dark desk: the desk knob and the drawer's desk pills were light pills under light text (washed
   out, contrast well under 4.5:1). Fix: the desk's own strong glass and ink; the open desk is an
   ink-tinted raised segment instead of a light accent fill.
3. Dark desk drawer: its widgets kept the light material and light inner tiles under light text.
   Fix: the drawer and desk pages wear the same widget material and dark text tokens as the home desk.

**Should fix**
4. Icons (the owner's main complaint): bevels, specular hotspots, grain and multi-colour 3D
   symbols read as 2012 skeuomorphism. Fixed: the new set (section 3).
5. Two neighbours in the dock had near-identical grid glyphs (Dashboards / Apps). Fixed: Apps uses a
   9-dot grid.
6. Dark widgets: navy title chips and the navy sparkline vanished on the navy wallpaper. Fixed:
   chips gain light and a hairline, the first series moves to a lighter step in dark.
7. Launchpad search opened with a heavy double ring. Fixed: a quiet accent hairline and soft halo.
8. Loading skeleton kept shimmering under reduced motion (its loop token is not zeroed). Fixed:
   the sweep is built on `--motion-standard-slow`, which drops to 0.
9. Open (not fixed here, owned by other sessions): the Unread chats widget uses hollow circles that
   read as radio buttons; the custom-dashboard embed in a desk shows a browser-default serif heading
   (live-dashboards owns the embed). Control Center's active tile in dark is a light periwinkle;
   readable (navy text) but lighter than the rest of the dark chrome.

**Nice to have**
10. Light tiles: gold, ochre, olive and brass sat brighter than navy and denim. Fixed: those ramps
    use one step deeper.
11. The calendar's date is small at the 32 px phone tab size.

What already worked: the dock and Launchpad layout, the glass hierarchy (chrome glass, solid window
content), the type scale of widgets (one big numeral, one quiet label) and the window controls.
