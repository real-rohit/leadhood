# Direction C: "Night Shift" (product theatre)

> One night, one lead, one closed loop, told entirely through VentaIQ's real screens.
> The hero is a trailer, the scroll is the full show, the bento lets you work the controls,
> and the launch film is the encore.

---

## 1. Concept

**Night Shift** treats the homepage as a theatre with the real product as the lead actor. Every
moving part on the page is a slice of a real render: the chat bubbles that appear one by one, the AI
panel that turns from *Warm · 45* to *Hot · 72*, the toast confirming the follow-up, and Priyanka's
phone at 8:02 AM. Nothing is redrawn and no numbers are invented. A virtual camera pans and zooms
across those screens like a film editor. Stage lighting (spotlight on the active actor, everything
else dimmed) tells you where to look. The sky behind the page moves from midnight indigo to a gold
dawn as the story moves from the 10:14 PM enquiry to the morning handoff. The message underneath is
simple: **the product is already working while you sleep.** The look borrows from Huly (a horizon
beam behind a real screenshot, a star field, gradient hairlines) and from Linear and Raycast
(restraint, big type, precise motion). What is new here is the choreography.

### Signature moves

1. **The trailer stage (hero).** The hero plays the conversation from slices of
   `crop-handoff-chat.webp`, with a camera that cuts between the chat, the AI panel, the toasts and a
   phone. Five act chips (Enquiry → AI reply → AI summary → Follow-up → Handoff) work as a playhead
   you can click, pause and replay. A small "Real product screens · demo workspace" badge sits on
   the stage corner.
2. **The signal thread.** A thin gold thread, taken from the launch film (see the poster frame),
   draws from the customer's line *"Polished finish. Site is in Jaipur."* to the AI panel's
   *Known info*. It visualises cause and effect: the customer says something and the AI learns it. It
   comes back in the chapters and in the bento.
3. **Sky clock.** The story chapters have no clock UI, because status-style times may only appear
   inside screenshots. Instead the sky behind them shifts from night to dawn, and a moon-to-sun
   glyph travels a small arc on the chapter rail. When a real timestamp matters, the camera zooms into
   it inside the screenshot.
4. **Spotlight and loupe.** We never draw a dashboard. To make a detail readable we *magnify a
   real region* of a real image (the "loupe"), and we light it while the rest of the stage dims to
   about 55% brightness.
5. **A bento you can work.** "Watch the AI learn" is a before/after toggle with annotation rings, the
   real inbox scrolls itself, toasts drop onto the follow-up modal, and the phones fan out on hover.
   The page reacts to you, not just to scroll.
6. **House lights.** When the 18-second launch film plays, the page dims around the player like a
   cinema and the nav slides away. The film's own chapter lines ("Respond with context", "Automate
   the next move", …) are seek chips.
7. **Themes as times of day.** Four themes, *Midnight Gold* (default), *Ultraviolet*, *Aurora* and
   *Daybreak*, switch with a circular reveal (View Transitions API) that starts from the theme orb in
   the nav.

### Story spine (the page in one breath)

`Hero trailer (whole story in ~14 s)` → `Built-first-for strip` → `The problem (the night without
VentaIQ)` → `Night Shift chapters (the same night, slowed down, 5 chapters)` → `Bento (work the
controls)` → `The film (encore)` → `Why / control room` → `Pricing` → `FAQ` → `Demo` → `Daybreak
finale (sunrise)` → `Footer`.

---

## 2. Theme system

### 2.1 Mechanics

- Tokens are declared on `.mkt` and named exactly as below, written with the existing `--mkt-`
  prefix in code (for example `--mkt-bg`). The spec drops the prefix for readability. The dashboard
  (Mantine) is never touched.
- Theme ids: `midnight` (default), `ultraviolet`, `aurora`, `daybreak`. They are persisted in
  `localStorage['ventaiq.landing-theme']`.
- **No flash of the wrong theme:** `page.tsx` (a server component) renders a tiny inline
  `<script>` *before* `<MarketingPage/>`:
  `try{var t=localStorage.getItem('ventaiq.landing-theme');if(/^(ultraviolet|aurora|daybreak)$/.test(t))document.documentElement.dataset.mktTheme=t}catch(e){}`.
  Root `<html>` already has `suppressHydrationWarning`, so the attribute is safe. CSS selects
  `:root[data-mkt-theme='aurora'] .mkt { … }`. `MarketingPage` reads the attribute into state on
  mount and removes it on unmount, so `/login` and the dashboard stay clean.
- **Theme-invariant "stage" tokens.** Product screenshots always sit on a dark stage, *even in
  Daybreak* (a lit stage in a daylight room). `--stage-bg: #0a0d16`, `--stage-edge:
  rgba(255,255,255,.08)`, `--stage-text: #e6e9f2`, `--stage-muted: #9aa3b8`. Every screenshot frame
  uses these, which is how every theme keeps the screenshots looking right. Sampled screenshot
  backgrounds: chat `#11141c`, panes `#181a25`, mobile `#020617`. All of them sit seamlessly on
  `#0a0d16`.
- Extra per-theme tokens beyond the required list: `--btn-bg`, `--btn-fg`, `--btn-glow`,
  `--dawn` (the colour the sky clock fades to), `--star-opacity`.

### 2.2 Tokens (exact values)

**Midnight Gold** (default). *Mood: the brand at its best. Navy-black night, gold light on the
horizon, indigo haze behind the product. Expensive, calm and Indian-gold without kitsch.*

```css
--bg:#020617; --bg-elevated:#060b1f; --surface:#0b1224; --surface-2:#111a33;
--border:rgba(148,163,184,.14); --border-strong:rgba(240,215,140,.34);
--text:#f8fafc; --text-muted:#a3b0c6; --text-dim:#8593ab;
--accent:#e2bd57; --accent-2:#a78bfa;
--glow-1:rgba(79,70,229,.55); --glow-2:rgba(212,175,55,.38);
--gradient-hero: radial-gradient(60% 50% at 70% 8%, rgba(79,70,229,.30) 0%, transparent 70%),
                 radial-gradient(40% 35% at 18% 20%, rgba(212,175,55,.10) 0%, transparent 70%),
                 linear-gradient(180deg, #030822 0%, #020617 55%);
--gradient-text: linear-gradient(100deg, #fff 0%, #f8fafc 38%, #f0d78c 72%, #d4af37 100%);
--selection:rgba(226,189,87,.32); --focus:#f0d78c;
--btn-bg:linear-gradient(180deg,#f3dc95 0%,#e2bd57 55%,#c99a2e 100%); --btn-fg:#140f02;
--btn-glow:rgba(226,189,87,.45); --dawn:rgba(240,190,90,.30); --star-opacity:.9;
```

**Ultraviolet.** *Mood: the product's own violet, turned up. Electric, nocturnal, closest to the
in-app look, so the screenshots feel native.*

```css
--bg:#06040f; --bg-elevated:#0b0819; --surface:#120d25; --surface-2:#1a1332;
--border:rgba(167,139,250,.16); --border-strong:rgba(196,181,253,.42);
--text:#f5f3ff; --text-muted:#bdb4dc; --text-dim:#9a90bd;
--accent:#b9a3fb; --accent-2:#f0abfc;
--glow-1:rgba(124,58,237,.60); --glow-2:rgba(236,72,153,.30);
--gradient-hero: radial-gradient(65% 55% at 65% 0%, rgba(124,58,237,.38) 0%, transparent 70%),
                 radial-gradient(35% 30% at 90% 40%, rgba(236,72,153,.14) 0%, transparent 70%),
                 linear-gradient(180deg, #0c0620 0%, #06040f 60%);
--gradient-text: linear-gradient(100deg, #fff 0%, #ede9fe 35%, #c4b5fd 65%, #f0abfc 100%);
--selection:rgba(167,139,250,.38); --focus:#d8b4fe;
--btn-bg:linear-gradient(180deg,#7c3aed 0%,#6d28d9 100%); --btn-fg:#ffffff;
--btn-glow:rgba(124,58,237,.55); --dawn:rgba(244,114,182,.22); --star-opacity:.8;
```

**Aurora.** *Mood: northern lights over the sales floor. Teal-green and violet ribbons, crisp and
"tech". The teal is complementary to the violet chat bubbles, so they pop.*

```css
--bg:#020b0d; --bg-elevated:#051316; --surface:#0a1b1f; --surface-2:#10262b;
--border:rgba(94,234,212,.13); --border-strong:rgba(94,234,212,.36);
--text:#effdfa; --text-muted:#a3c7c1; --text-dim:#7fa8a1;
--accent:#5eead4; --accent-2:#c4b5fd;
--glow-1:rgba(45,212,191,.42); --glow-2:rgba(139,92,246,.42);
--gradient-hero: radial-gradient(70% 45% at 30% 0%, rgba(45,212,191,.22) 0%, transparent 70%),
                 radial-gradient(50% 45% at 80% 10%, rgba(139,92,246,.26) 0%, transparent 70%),
                 linear-gradient(180deg, #03141a 0%, #020b0d 60%);
--gradient-text: linear-gradient(100deg, #fff 0%, #ccfbf1 40%, #5eead4 70%, #c4b5fd 100%);
--selection:rgba(94,234,212,.30); --focus:#5eead4;
--btn-bg:linear-gradient(180deg,#5eead4 0%,#2dd4bf 100%); --btn-fg:#03201c;
--btn-glow:rgba(45,212,191,.45); --dawn:rgba(167,243,208,.18); --star-opacity:.75;
```

**Daybreak** (light). *Mood: 8 AM, when Priyanka opens her phone. Warm paper, ink type and a
sunrise glow. The product sits on dark "stage" islands like screens on a desk (Attio/Linear light
energy).*

```css
--bg:#f6f3ec; --bg-elevated:#fbf9f4; --surface:#ffffff; --surface-2:#ece6d8;
--border:rgba(15,23,42,.10); --border-strong:rgba(124,90,14,.40);
--text:#0b1020; --text-muted:#434c64; --text-dim:#596178;
--accent:#7c5a0e; --accent-2:#4338ca;
--glow-1:rgba(251,191,36,.42); --glow-2:rgba(99,102,241,.22);
--gradient-hero: radial-gradient(80% 55% at 50% 105%, rgba(251,191,36,.38) 0%, transparent 65%),
                 radial-gradient(50% 40% at 85% 0%, rgba(99,102,241,.14) 0%, transparent 70%),
                 linear-gradient(180deg, #e9edf8 0%, #f6f3ec 55%);
--gradient-text: linear-gradient(100deg, #0b1020 0%, #1e1b4b 45%, #3730a3 70%, #7c5a0e 100%);
--selection:rgba(212,175,55,.30); --focus:#4338ca;
--btn-bg:linear-gradient(180deg,#1a2040 0%,#0b1020 100%); --btn-fg:#ffffff;
--btn-glow:rgba(67,56,202,.30); --dawn:rgba(251,191,36,.30); --star-opacity:0;
```

Daybreak also sets `color-scheme: light` on `.mkt`, hides the StarField, replaces the horizon beam
with a sunrise ellipse, and gives the nav glass `rgba(251,249,244,.78)`. Screenshot frames get a
deeper shadow (`0 30px 80px -30px rgba(11,16,32,.45)`) so the dark islands sit on the paper.

### 2.3 Contrast (WCAG 2.x, computed against solid tokens)

| Theme | text on bg / surface-2 | muted on bg / surface-2 | dim on bg / surface-2 | accent on bg / surface-2 | button fg on btn-bg (worst stop) |
|---|---|---|---|---|---|
| Midnight Gold | 19.3 / 16.5 | 9.2 / 7.9 | 6.5 / 5.5 | 11.2 / 9.6 | 7.4 |
| Ultraviolet | 18.6 / 16.2 | 10.4 / 9.1 | 6.9 / 6.0 | 9.4 / 8.2 | 5.7 |
| Aurora | 19.0 / 15.1 | 10.9 / 8.6 | 7.6 / 6.0 | 13.4 / 10.6 | 9.2 |
| Daybreak | 17.1 / 15.2 | 7.7 / 6.9 | 5.6 / 5.0 | 5.7 / 5.1 | 18.9 |

Every gradient-text stop is ≥ 4.5:1 on its theme's `bg` (the weakest is Daybreak's `#7c5a0e` at
5.7). Muted text over the strongest hero glow (approximated as a lighter bg) stays ≥ 7.4. The
WhatsApp button uses **dark text `#04210f` on `#25d366` (8.6:1)**. Today's white-on-green is 1.98:1,
which fails. Stage text `#e6e9f2` / `#9aa3b8` on `#0a0d16` gives 16.0 / 7.7.

### 2.4 The switcher

- **Trigger:** a 34 px round "theme orb" in the nav, just before the language select. It is a
  `conic-gradient(from 210deg, var(--accent), var(--accent-2), var(--glow-1), var(--accent))` disc
  with a 1 px `--border-strong` ring and a soft `--btn-glow` halo on hover. `aria-label = t('themeLabel')`
  plus the current theme name.
- **Panel:** native HTML `popover` (top layer, light-dismiss and Esc for free), 300 px wide, 8 px
  under the orb, inline-end aligned, `--bg-elevated` glass with blur 16 px, radius 20, gradient
  hairline. Its content is `<fieldset>` + `<legend class="sr-only">{themeLabel}</legend>` + 4 native
  radios (arrow keys work natively). Each option row is 64 px tall:
  - a 56×40 preview tile (the theme's bg, a blurred glow blob in `glow-1`, a 14 px accent bar and a
    tiny white line standing in for a "headline"),
  - the name (Sora 600 15 px) and mood line (13 px, `--text-muted`),
  - a check icon on the selected option, with a 1.5 px `--accent` ring on the tile.
- **Below 640 px** the popover becomes a bottom sheet (fixed, full width, radius 24 24 0 0, safe-area
  padding) with a 2×2 grid of larger tiles.
- **Change animation:** `document.startViewTransition(() => flushSync(() => setTheme(id)))`, with
  `::view-transition-new(root)` animating
  `clip-path: circle(0 at var(--vt-x) var(--vt-y)) → circle(150vmax at …)` over 650 ms
  `--ease-cine`. `--vt-x/--vt-y` are the orb's centre. Fallback (Firefox, reduced motion): instant
  swap plus a 240 ms `background-color` transition on `.mkt`.
- **Footer echo:** four 14 px swatch dots in the footer act as the same radio group (a second entry
  point, and it tells visitors the themes exist).

---

## 3. Page plan (top to bottom)

**Global layout.** Container `--max: 1240px`, side padding 20 px (mobile), 32 px (≥ 768), 40 px
(≥ 1200). 12-column grid, 24 px gutter. Section rhythm: 144 px block padding desktop, 88 px mobile.
Every section has `aria-labelledby` pointing to its heading. The `.mkt` background is `--bg` with
`--gradient-hero` on the hero only, plus one fixed **StarField** layer (§4) behind the hero, the
chapters and the finale.

**Anchors kept:** `#problem`, `#how`, `#features`, `#pricing`, `#faq`, `#demo`. **New:** `#top`,
`#film`, `#why`, `#main`.

**Asset map** (all from `/marketing/`; the 2 app frames load only on desktop):

| Asset | Hero desktop | Hero mobile | Chapters | Bento | Elsewhere |
|---|---|---|---|---|---|
| crop-handoff-chat | chat bands | | | | Why (note loupe) |
| crop-chat | header "Ankit" band | | mobile ch2 | B1 bubble loupe, B4 "AI on" loupe | |
| crop-list | ghost list | | mobile ch1 | B2 | |
| crop-ai-panel-before / crop-ai-panel | panel crossfade | AI card (after) | mobile ch3 | B1, B5 | |
| crop-toasts | 2 toast loupes | toast 2 loupe | ch4 | B3 | |
| crop-followup | | | ch4 | B3 | |
| mobile-inbox | phone | | ch5 | B6 | |
| mobile-chat | | phone bands | mobile ch5 | B6 | Demo |
| app-inbox / app-handoff | | | desktop camera | | |
| app-panes | | | | B4 loupe | |
| film mp4 + poster | | | | | #film |
| ventaiq-mark | nav, finale | nav | | | footer |

---

### 3.0 Skip link

`<a href="#main" class="skip">` with the new key `skipToContent`: **"Skip to content"**. It is
visually hidden until focused, then appears as a pill at top-left (top-right in RTL).

### 3.1 Nav: floating capsule

- **Purpose:** wayfinding, theme, language, login and the main CTA, always within reach.
- **Desktop (≥ 1000 px):** a fixed capsule, `top: 12px`, `width: min(1180px, 100% - 32px)`, height
  56, radius 999, `--bg-elevated` at 72% opacity with `backdrop-filter: blur(16px) saturate(140%)`,
  gradient hairline. Layout: brand (inline-start) · links (centre) · actions (inline-end).
  - Brand: `ventaiq-mark.webp` at 28 px (transparent, so it works on all 4 themes, replacing the
    logo-on-black PNG) + "Venta" + gold-gradient "IQ" (Sora 700, 19 px, −0.03em).
  - Links (14 px, `--text-muted`, hover `--text`): `navProblem` "Problem", `navHow` "How it
    works", `navFeatures` "Features", `navPricing` "Pricing", `navFaq` "FAQ". A scroll-spy
    (IntersectionObserver on the sections) slides a 32 px pill (`--surface-2`, radius 999) behind the
    active link with a 300 ms `--ease-out` transform.
  - Actions: ThemeOrb · language select (globe icon + current code, e.g. "EN", over a transparent
    native `<select>` labelled by `language` "Language") · `login` "Login" (text button) ·
    `bookDemo` "Book a demo" (primary, small, 36 px).
- **Scroll state:** after 24 px the capsule tightens to height 52 and the border switches to
  `--border-strong`. While house lights are on (film) it slides up and away (`translateY(-120%)`).
- **Mobile (< 1000 px):** a full-width bar, 60 px, glass. Brand · ThemeOrb · menu button
  (`menuOpen` **"Menu"** / `menuClose` **"Close menu"**, 44×44). The menu is a top sheet with the
  links as 56 px rows, the language select, `login` and `bookDemo`.
- **Motion:** on load the capsule fades in and drops 8 px (400 ms, 100 ms delay). Reduced motion:
  appears instantly.

### 3.2 Hero: the trailer stage (`#top`)

**Purpose:** in about 14 seconds, show the whole promise working in the real product, above the fold.

#### Copy (left column, start-aligned on desktop, centred on mobile)

| Element | Key | English |
|---|---|---|
| Eyebrow pill (link → `#film`, starts the film) | `heroEyebrow` (new) + `heroEyebrowLink` (new) | **"Agentic CRM for WhatsApp"** · **"Watch the film"** (with an arrow) |
| H1 (`--gradient-text`, whole line) | `heroTitle` | "Never lose a WhatsApp lead again." |
| Sub | `heroSub` | "The AI sales brain for WhatsApp — built for Indian MSMEs that close deals on chat." |
| Primary CTA → `#demo` | `bookFreeDemo` | "Book a free demo" |
| Secondary CTA → `#how` | `seeHow` | "See how it works" |
| Micro line (13 px, dim) | `heroMicro` (new) | **"Works with your WhatsApp Business numbers · Web, Android and iOS"** |

#### Stage UI copy

| Element | Key | English |
|---|---|---|
| Act chips | `act1`–`act5` (new) | **"Enquiry"**, **"AI reply"**, **"AI summary"**, **"Follow-up"**, **"Handoff"** |
| Chip group labels (moon before 1–4, sun before 5) | `stageNight`, `stageMorning` (new) | **"Night"**, **"Morning"** |
| "Now playing" caption under the chips | `act1Line`–`act5Line` (new) | 1 **"A buyer messages your WhatsApp after hours."** 2 **"The AI replies right away and asks for size and city."** 3 **"It writes a summary, scores buying signals and lists what it still needs."** 4 **"A follow-up is scheduled — the AI can send it with your rate card."** 5 **"Morning: an internal note hands the lead to Priyanka, on her phone."** |
| Controls | `stagePause`, `stagePlay`, `stageReplay` (new) | **"Pause"**, **"Play"**, **"Replay"** |
| Badge on stage corner | `realScreens` (new) | **"Real product screens · demo workspace"** |
| Figure description (sr-only figcaption) | `stageDesc` (new) | **"Real VentaIQ screens: a customer asks for Black Galaxy granite late at night, the AI replies and summarises the lead, a follow-up is scheduled, and in the morning the chat is handed to Priyanka on the mobile app."** |

#### Desktop layout (≥ 1200 px)

- Section `min-height: min(100svh, 980px)`, padding-top 128 (clears the capsule). Background is
  `--gradient-hero` + StarField + Horizon (§4).
- Grid: copy in **columns 1–5**, vertically centred. The **stage starts at column 6 and bleeds off
  the inline-end edge**: `width: min(58vw, 880px)`, with `overflow-x: clip` on the section. At 1440
  the stage is about 835×534 px. Act rail sits 16 px under it.
- Copy rhythm: eyebrow (32) · 24 · H1 (3 lines at 76 px) · 24 · sub (20 px, max 30ch) · 32 · CTAs
  (52 px buttons, 12 gap) · 20 · micro line.
- **Tablet 768–1199:** stacked and centred (copy max 760), stage at full container width with the
  same aspect, act rail centred under it.

#### The stage: a canvas plus a camera

- `figure.th-stage` → `div.th-viewport`: aspect `1000 / 640`, radius 24, `background:
  var(--stage-bg)`, `overflow: hidden`, `dir="ltr"` (screenshots never mirror), gradient hairline,
  shadow `--shadow-stage`, `container-type: inline-size`.
- Inside, `div.th-canvas` is **laid out at the maximum zoom size** (`width: 180%; aspect-ratio:
  1000/640; transform-origin: 0 0`) and is only ever *scaled down*. That keeps UI text crisp (the
  browser rasterises downscaled bitmaps cleanly but blurs upscaled ones). Positions use canvas units
  (1000 × 640). In CSS: `left = x/10 %`, `top = y/6.4 %`, `width = w/10 %`.
- **Camera formula** for focus point (cx, cy) in units and zoom z ∈ [1, 1.8]:
  `s = z / 1.8`; `tx = 27.78 − s·cx/10` (%); `ty = 27.78 − s·cy/6.4` (%); clamp both to
  `[55.56 − 100·s, 0]`; then `transform: translate(tx%, ty%) scale(s)`. Transition: `transform
  1100ms var(--ease-cine)`.

**Actors** (all `position:absolute`, radius 14, 1 px `--stage-edge`, shadow
`0 24px 60px -20px rgba(0,0,0,.6)`):

| Actor | Source | x, y, w (units) | Notes |
|---|---|---|---|
| List (ghost) | crop-list 640×1560 | 0, 60, 180 (box clipped to 400 tall) | `mask-image: linear-gradient(#000 70%, transparent)`; always dim (brightness .5) |
| Chat | crop-handoff-chat 1272×1200 as **bands** on a `#11141c` base | 160, 24, 480 | see band table |
| AI panel | crop-ai-panel-before, then crop-ai-panel, stacked | 655, 70, 270 | crossfade 500 ms; 3 annotation rings |
| Toasts | crop-toasts as **two loupes** (rects 10,6 → 890,134 and 10,162 → 890,288 px) | 560, 20, 330 (gap 8) | slide in from +40 units x |
| Phone | PhoneFrame + mobile-inbox | 735, 150, 220 | enters from +90 units y |
| Thread | inline SVG, `viewBox 0 0 1000 640`, full canvas | path `M356 242 C470 250 560 300 669 293` | gold gradient stroke 2.2, glow copy blurred 6 |

**Chat bands.** Each band is the same `<img>` repeated with `clip-path: inset(top% 0 bottom% 0)`.
The duplicates use `alt=""` and `aria-hidden`.

| Band | Image | inset |
|---|---|---|
| Header (Ankit) | crop-chat (1060 tall) | `0 0 89.4% 0` |
| Header (Priyanka) | crop-handoff-chat | `0 0 90.7% 0` |
| "Yesterday" | handoff | `12.3% 0 83.5% 0` |
| b1 customer: "Bhai black galaxy slab rate?…" | handoff | `17.2% 0 73.2% 0` |
| b2 AI: "Ji! Black Galaxy polished slabs…" | handoff | `27.5% 0 57.3% 0` |
| b3 customer: "Polished finish. Site is in Jaipur." | handoff | `43.3% 0 47% 0` |
| b4 AI: "Noted — polished Black Galaxy…" | handoff | `53.5% 0 31.2% 0` |
| "Today" | handoff | `69.7% 0 26.5% 0` |
| Internal note (8:02 AM) | handoff | `75% 0 11.5% 0` |

Band entrance: `opacity 0 → 1`, `translateY(10px) scale(.98) → none`, 420 ms `--ease-pop`, with
transform-origin on the bubble's side (left for the customer, right for the AI). AI bands also get
an **AI spark**: a radial `--accent-2` glow behind the band that goes 0 → .55 → 0 over 900 ms.

**Annotation rings on the panel** (in % of the panel actor): summary `4.5/11.6/91/12.2`, Hot·72 chip
`5.2/38.8/14.8/3.3`, known info `4.5/54.7/92.4/12.2` (left/top/width/height). Each ring has a 1.5 px
`--accent` border, radius 8, and a pulse (scale 1 → 1.04, opacity 1 → 0, 1.2 s, twice).

#### Cue sheet (desktop, ~14 s, plays once)

| t (s) | Act | Cue | Camera | Lighting |
|---|---|---|---|---|
| 0.0 | — | Stage fades up (opacity 0 → 1, y +24 → 0, 700 ms). Showing: list, Ankit header, "Yesterday", panel *before* | C0 | all actors at .6 |
| 0.7 | 1 | camera move | C1 | spotlight on chat |
| 1.5 | 1 | b1 pops | C1 | |
| 2.7 | 2 | b2 pops + spark | C1 | |
| 3.9 | 2 | b3 pops | C1 | |
| 4.7 | 2 | b4 pops + spark | C1 | |
| 5.9 | 3 | camera move | C3 | chat .55, panel 1 |
| 6.5 | 3 | thread draws (stroke-dashoffset, 700 ms), then a glowing dot travels it (`offset-path`, 600 ms) | C3 | |
| 7.2 | 3 | panel before → after crossfade; rings pulse | C3 | |
| 8.8 | 4 | camera move; toast 1 at 9.3, toast 2 at 9.45 (420 ms each) | C4 | toasts 1, panel .6 |
| 10.8 | 5 | camera move; header crossfade Ankit → Priyanka (600 ms) | C5a | chat 1 |
| 11.2 | 5 | "Today" + note pop; the note gets a gold rim flash | C5a | |
| 12.2 | 5 | phone rises (800 ms `--ease-pop`); camera follows at 12.4 | C5b | phone 1, rest .55 |
| 14.0 | end | pull back (1400 ms); everything to brightness 1; thread stays; Replay appears | C0 | all 1 |
| 15.4+ | idle | canvas floats ±4 px over 8 s; pointer tilt ±3° (fine pointers only) | | |

| Camera | (cx, cy, z) | transform |
|---|---|---|
| C0 | 500, 320, 1.0 | `translate(0%,0%) scale(.5556)` |
| C1 | 400, 190, 1.8 | `translate(-12.22%,-1.91%) scale(1)` |
| C3 | 640, 245, 1.7 | `translate(-32.66%,-8.37%) scale(.9444)` |
| C4 | 700, 200, 1.7 | `translate(-38.33%,-1.73%) scale(.9444)` |
| C5a | 400, 260, 1.4 | `translate(-3.33%,-3.82%) scale(.7778)` |
| C5b | 845 (clamped), 330, 1.8 | `translate(-44.44%,-23.78%) scale(1)` |

At z 1.8 the chat text renders at about 14.5 px, and the panel at z 1.7 at about 12.5 px.

**Spotlight** is implemented as `filter: brightness(var(--lit)) saturate(var(--sat))` per actor
(transition 500 ms), plus a radial `--glow-1` pool behind the lit actor.

**Engine:** a pure function `stageAt(t) → { camera, visibleBands, panelState, toasts, phone, lit }`
over a typed `cues.ts`. One rAF clock advances `t`. Pausing stops the clock, and clicking act *n*
sets `t` to that act's start with every earlier cue applied. Autoplay starts when the stage is ≥ 40%
visible *and* `chatImg.decode()` has resolved. It pauses when hidden (`visibilitychange`), when the
stage is < 20% visible, or when focus moves into the stage. It does not loop.

**Act rail** (under the stage). A moon icon, chips 1–4, a sun icon, chip 5, then a Pause/Play icon
button and (after the end) a Replay pill. Each chip is 32 px tall, radius 999, `--surface` fill,
label 13 px. The active chip has `--text`, an `--accent` hairline, and a 2 px bottom progress bar
that fills for that act's duration. Done chips show a check. Under the rail the current `actNLine`
cross-fades (200 ms) in 15 px `--text-muted`.

#### Mobile hero (< 768 px)

- Copy is centred: eyebrow · H1 (44 px, 3 to 4 lines) · sub (17 px) · CTAs stacked full-width
  (52 px) · micro line.
- Stage: **PhoneFrame** `width: min(76vw, 300px)` centred, showing `mobile-chat.webp` as **bands**
  on a `#020617` base. Bands use a feathered `mask-image` (6 px vertical fade) instead of a hard
  clip, because this screen has a faint doodle pattern. Insets: header `0 0 90% 0`, Yesterday
  `18.6% 0 78.2% 0`, b1 `22.8% 0 66.6% 0`, b2 `34.3% 0 50.6% 0`, b3 `49.7% 0 42.1% 0`, b4
  `59% 0 26.1% 0`, Today `75% 0 21.9% 0`, note `79.8% 0 9.4% 0`, composer `91.6% 0 0 0`.
- Cues: b1 at 0.6 · b2 at 1.8 · b3 at 3.0 · b4 at 3.8 · **3:** AI card (loupe of crop-ai-panel,
  rect 20,95 → 640,410: summary, chips and buying signals) slides up over the phone's lower third
  at 4.8 (`width: min(88vw, 340px)`, gold hairline flash) · **4:** the card exits and toast 2's loupe
  drops onto the top of the phone at 7.0 · **5:** the toast exits, then "Today" and the note pop at
  8.8 · done at 10.
- The act chips sit in a horizontally scrollable row (scroll-snap). Pause/Replay sit at its end.

#### Reduced motion and no-JS

- **Reduced motion:** no camera tweens and no autoplay. The act rail becomes a `tablist`; selecting an
  act applies its end state instantly. The default is **Act 3** (all bubbles, panel *after*, thread
  visible) at C3, the most informative single frame. Ambient float and tilt are off.
- **SSR and no-JS:** the server renders the C1 frame with header and b1 visible, so the first paint
  already shows a readable real message. `<noscript><style>` shows all bands and hides the controls.

#### Images

The chat image gets `fetchPriority="high"` on desktop. The mobile-chat image gets
`fetchPriority="high"` inside the mobile stage. All other hero images use `loading="lazy"`, which
keeps images in a `display:none` stage from loading. Use **`fetchPriority`, not `preload`**: per
the Next 16 `Image` docs, `preload` is wrong when the LCP candidate differs by viewport. The H1 text
is the expected LCP anyway.

---

### 3.3 "Built first for" strip

- **Purpose:** quiet relevance, with no fake logos.
- **Layout:** full-bleed band 72 px tall, top and bottom hairlines. The label `builtFirstFor`
  (new) **"Built first for"** (12 px kicker, inline-start, pinned) is followed by a **Marquee** of
  `ind1`–`ind6`: "Stone & granite", "Tiles & marble", "Building materials", "Wholesale / dukaan",
  "Manufacturing", "Local services". They are separated by a 6 px `--accent` diamond and set in Sora
  500 18 px `--text-muted`.
- **Motion:** 40 s linear loop, edges faded with a mask, pauses on hover or focus, reversed in RTL.
  Reduced motion: a static wrapped row.

### 3.4 Problem (`#problem`): the night without VentaIQ

- **Desktop:** columns 1–5 hold the kicker `problemKicker` "The MSME reality", H2 `problemTitle`
  "WhatsApp chaos is costing you buyers", lead `problemLead`, and then the Hinglish line
  `problemHinglish` "Raat ko enquiry aayi… subah tak competitor ne deal le li" set as a display
  quote (Sora 600, 34 px, `--gradient-text`, a crescent-moon icon before it). This column is sticky
  at top 120. Columns 7–12 hold a **2×2 grid of GlowCards** (min-height 220):
  - `problem1Title` (new) **"Night leads go cold"** + `problem1`
  - `problem2Title` (new) **"Too many numbers"** + `problem2`
  - `problem3Title` (new) **"Spreadsheets give up"** + `problem3`
  - `problem4Title` (new) **"Hiring does not scale"** + `problem4`
  - Each card has an index ("01"–"04", Sora 600 13 px `--text-dim`), a 20 px tabler icon (moon,
    phone-calls, table-off, users) in `--accent`, the title at 20 px and the body at 15 px muted.
- **Turn line** (centred under the grid, links to `#how`): `problemTurn` (new) **"Now watch the same
  night with VentaIQ."** with a down-arrow button.
- **Mobile:** stacked; the quote is no longer sticky; cards form one column.
- **Motion:** cards rise 16 px and fade in, staggered 80 ms. GlowCard border light follows the
  pointer. Reduced motion: no rise.

### 3.5 Night Shift chapters (`#how`): the same night, slowed down

**Header** (centred, max 760): kicker `howKicker` "How it works", H2 `howTitle` "Connect. Nurture.
Close.", lead `howLead`.

**Desktop (≥ 1100 px).** Columns 1–5 are a scrolling text column with 5 chapter blocks, each
`min-height: 78vh`, centred vertically. Columns 6–12 are a **sticky stage** (`top: 96px; height:
min(720px, calc(100svh - 128px))`) holding a **BrowserFrame** (URL pill **ventaiq.si**, the
domain shown at the end of the launch film) with **app-inbox.webp** inside a camera canvas. The
canvas is laid out at 2.2× the frame width. The formula is the hero's with 2.2:
`s∈[1,2.2]`, `tx = 22.73 − (s/2.2)·cx`, clamp `[45.45·(1−s), 0]`, with cx and cy in % of the image.
The active chapter is set by an IntersectionObserver on the text blocks (`rootMargin: -45% 0 -45%
0`). There is no scroll-scrubbing.

**Chapter rail (sky clock).** A 2 px vertical line at the inline-start edge of the text column has 5
nodes. A 20 px glyph rides it, morphing from moon to sun (two icons crossfading) as chapters
advance. The section background has two stacked gradient layers. The night layer is a `glow-1` pool
at the top. The dawn layer is a radial `--dawn` pool rising from the bottom, with opacity
0 → .15 → .35 → .6 → 1 across chapters (800 ms transitions).

| # | Rail label (new key) | Group label | Title (new key) | Body | Camera (cx, cy, s) and spotlight | Mobile figure |
|---|---|---|---|---|---|---|
| 1 | `ch1Time` **"After hours"** | `how1Title` "Connect WhatsApp" | `ch1Title` **"Every number. One inbox."** | `how1Body` + bullets `featInbox2`, `featInbox4` | 30, 42, 2.0 → `translate(-4.55%,-15.45%) scale(.909)`; spotlight on the list pane (x 23.5–40.2%, y 9.3–80.4%) | crop-list, box aspect 640/940, top-aligned |
| 2 | `ch2Time` **"Moments later"** | `how2Title` "AI nurtures & qualifies" | `ch2Title` **"The AI replies while the shop is closed."** | `featAiLead` + `ch2Body` **"It answers the enquiry, asks for what is missing, and uses every new detail in the next reply."** | 57, 36, 2.0 → `translate(-29.09%,-10%) scale(.909)`; spotlight on the chat bubbles (x 40.3–73.3%, y 9.3–48%) | crop-chat |
| 3 | `ch3Time` **"While you sleep"** | `how2Title` | `ch3Title` **"Every chat gets a brain."** | `ch3Body` **"A plain-language summary, a buying-signals score, the facts it has collected and the next stage — right beside the chat."** + bullet `featAi3` | 80, 66, 2.2 → `translate(-54.55%,-43.27%) scale(1)`; spotlight on the AI section (x 73.4–90.5%, y 48.4–85.3%); thread from bubble 3 to known info | crop-ai-panel |
| 4 | `ch4Time` **"Planned for tomorrow"** | `how2Title` | `ch4Title` **"Follow-ups that send themselves."** | `ch4Body` **"Pick a time and attach your rate card. At that time, the AI sends the planned message to the customer."** + bullets `featFollow1`, `featFollow2` | 50, 50, 1.15 → `translate(-3.41%,-3.41%) scale(.523)`; app dims to brightness .4 + blur 2 px; **crop-followup** modal rises centred (height 82% of frame, `--ease-pop`), then two toast loupes slide in top-right after 600 ms | crop-followup with the toast-2 loupe overlapping its bottom |
| 5 | `ch5Time` **"Next morning"** | `how3Title` "Your team closes" | `ch5Title` **"Morning: the deal is ready to close."** | `ch5Body` **"An internal note hands the chat to Priyanka. She picks it up on the mobile app with the full history."** + `how3Body` | crossfade to **app-handoff.webp** (identical geometry, so only the changes appear); 57, 46, 1.8 → `translate(-23.91%,-14.91%) scale(.818)`; spotlights on the internal note (x 42–71.4%, y 51.4–58%) and the Assigned field (x 74–82%, y 25.5–29%); PhoneFrame with **mobile-inbox** rises from bottom-right, outside the camera (right −4%, bottom −8%, width 24% of frame, rotate −4°) | PhoneFrame with mobile-inbox |

- **Chapter text styling:** rail label 12 px `--accent` kicker · group label 13 px `--text-dim` ·
  title display-m · body 17 px muted · bullets with 16 px check icons. The active chapter is at
  opacity 1 and the others at .35 (300 ms).
- **Spotlight implementation:** a div positioned in image % *inside* the camera canvas (so it
  moves with the camera), radius 14, `box-shadow: 0 0 0 200vmax rgba(5,8,18,.55), 0 0 0 1.5px
  var(--accent)`, transitions on inset values (600 ms `--ease-cine`).
- **Mobile and tablet (< 1100):** no sticky stage. Each chapter is a card: rail label · title · body
  · its figure (a framed crop with a gradient hairline). Figures rise in on view. The rail shrinks to
  a horizontal 5-dot progress bar pinned under the nav while the section is on screen.
- **Reduced motion:** camera jumps without tweening, the modal appears without its rise, and the
  sky layers swap without fading.

### 3.6 Features bento (`#features`): work the controls

**Header:** `productKicker` "Product", H2 `featuresTitle` "Built for how MSME sales actually work",
lead `featuresLead`.

**Grid (desktop):** 12 columns, row height 300, gap 16. Every cell is a GlowCard (radius 28, padding
28, media bleeding to the inner edges). A single pointer listener on the grid sets `--mx/--my` per
cell, so the hairline lights up near the cursor.

| Cell | Span | Title / body | Media and interaction |
|---|---|---|---|
| **B1 Watch the AI learn** | cols 1–7, rows 1–2 | `bentoLearnTitle` **"Watch the AI learn"** / `bentoLearnBody` **"The same lead, before and after the customer shared finish and city."** | Left: loupe of crop-chat bubble 3 (rect 40,528 → 522,628). Right: panel at 360 px wide, before/after stacked. Thread from the bubble to known info. A segmented toggle (2 radios) `bentoBefore` **"First message"** / `bentoAfter` **"After finish & city"**. On *After*: crossfade, then 3 rings with labels `noteSummary` **"AI summary written"**, `noteScore` **"Buying signals updated"**, `noteLearned` **"Finish and city learned"**. Auto-toggles every 4 s while in view until the user interacts. |
| **B2 Operational Inbox** | cols 8–12, rows 1–2 | `featInboxTitle` "Operational Inbox" / `featInboxLead` | crop-list at full cell width, scrolling slowly (translateY alternate, 18 s, ease-in-out), pausing on hover or focus. A ring rides with the image on the Imran Qureshi row (top 55.1%, height 7.7%) with the label `noteHuman` **"Escalated: customer asked for a human"**. Footer pill: `featInbox3`. |
| **B3 Follow-ups & Accountability** | cols 1–5, rows 3–4 | `featFollowTitle` / `bentoFollowBody` **"Schedule it once. VentaIQ adds a task, and the AI can send the message with a photo or video."** | crop-followup at 82% width, top-aligned. On first view and on hover, the two toast loupes slide up from the bottom edge over the modal footer (stagger 150 ms). |
| **B4 Pause AI anytime** | cols 6–8, row 3 | `bentoPauseTitle` **"Pause AI anytime"** / `faq2A` | Loupe 1: crop-chat "AI on" pill (rect 920,22 → 1090,90). Loupe 2: app-panes "Assigned · AI Replying · Pause" (rect 1661,275 → 2118,352). The Pause chip pulses once per view. |
| **B5 Stages that move themselves** | cols 9–12, row 3 | `bentoStageTitle` **"Stages that move themselves"** / `bentoStageBody` **"When the AI has what it needs, the lead moves to the next stage."** | Loupe of crop-ai-panel (rect 20,600 → 640,815: "Next stage… Moves to Qualified automatically", "Still to collect"). Under it, stage pills `chipNew` → `chipQualified` → `chipWon` with a 6 px light dot travelling the connector (3 s loop). |
| **B6 Web + Mobile** | cols 6–12, row 4 | `featWebTitle` / `featWebLead` + link `getAndroidApp` **"Get the Android app"** (Play Store id `com.aicrm.aicrm_mobile`) | Two PhoneFrames (mobile-inbox, mobile-chat) rising from the bottom edge and cropped by the cell. On hover they fan out (±6°, ±24 px) and lift 12 px. |
| **B7 And the rest of the floor** | cols 1–12, row 5 (120 px) | `bentoMoreTitle` **"And the rest of the floor"** | Two Marquee rows (opposite directions) of capability pills: `capPipeline` **"Leads & pipeline"**, `capTasks` **"Tasks"**, `capEscalations` **"Escalations"**, `capBroadcasts` **"Broadcasts"**, `capGallery` **"Photo gallery"**, `capCatalog` **"Catalog in chat"**, `capCalls` **"Call recordings in chat"**, `capReports` **"Agent reports"**, `capChannels` **"Instagram & Messenger"**, `capLanguages` **"Multiple languages"** |

- **Mobile:** one column in the order B1, B2 (fixed height 420), B3, B4, B5, B6, B7. The B1 toggle
  stays and the auto-toggle is off on touch.
- **Reduced motion:** no auto-scroll, auto-toggle, fan or dot. Rings appear without pulsing.

### 3.7 The film (`#film`): house lights

- **Copy:** kicker `filmKicker` **"The film"**, H2 `filmTitle` **"Meet VentaIQ. Your Agentic CRM."**
  (gradient text), lead `filmLead` **"Eighteen seconds, cut from the real product. Sound on."**
- **Layout:** centred, player `width: min(1040px, 100%)`, 16:9, radius 24, gradient hairline. Above
  it, a **projector cone**: a trapezoid `clip-path` gradient from a point 220 px above to the
  player's width, `glow-1` at 10% opacity, with sparse dust particles (a StarField variant).
- **Player:** a lazy `<img>` overlay of the poster (`ventaiq-film-poster.jpg`, not the `poster`
  attribute, which downloads eagerly), plus an 88 px glass play button with a ring pulse and the
  label `filmPlay` **"Play the film"** · `filmDuration` **"0:18"**. On click: set `src`,
  `video.play()` (sound on; it is a user gesture), and show native `controls`. The `<video
  preload="none" playsinline>` has `aria-describedby` → `filmDesc` **"An 18-second launch film:
  scattered WhatsApp chats come together in the VentaIQ inbox, the AI replies with context, plans
  the next follow-up and turns conversations into summaries and buying signals, shown on web and
  mobile. It ends with "Sell smarter with VentaIQ.""**
- **Chapter chips (seek):** `filmChMeet` **"Meet VentaIQ"** (3.0 s), `filmChRespond` **"Respond with
  context"** (5.0 s), `filmChAutomate` **"Automate the next move"** (7.0 s), `filmChAction` **"Turn
  conversations into action"** (8.0 s), `filmChSync` **"Web. Mobile. Always in sync."** (10.0 s).
  These are the film's own on-screen lines. The active chip follows `timeupdate`.
- **House lights:** while playing, a fixed overlay `rgba(0,0,0,.72)` fades in (500 ms) under the
  player (player `z-index` above it), the nav hides, and the sticky bar hides. Esc, pause, ended, or
  scrolling the player below 50% visible brings the lights back up (600 ms).
- **Mobile:** full-bleed 16:9 player (no radius under 480 px), chips in a scroll row.

### 3.8 Why MSMEs (`#why`): the control room

- **Copy:** kicker `whyKicker` "Why MSMEs", H2 `whyTitle` "Why MSMEs need this — not another
  spreadsheet", lead `whyLead2`. `whyLead1` is **not rendered**: its "5–10 missed leads… pays for
  itself" is an ROI claim.
- **Three GlowCards** (columns 4/4/4; stacked on mobile), each with a real-UI loupe:
  1. `why1Title` **"Humans stay in control"** / `why1Body` **"Pause AI, assign agents and leave
     internal notes your customers never see."** Loupe: crop-handoff-chat internal note (rect
     76,905 → 1196,1056).
  2. `why2Title` **"Lives where you already sell"** / `why2Body` **"VentaIQ sits on top of WhatsApp.
     Your team keeps chatting normally."** Loupe: mobile-inbox chips "Sales floor · WhatsApp ·
     Project buyer" (rect 165,415 → 650,470).
  3. `why3Title` **"Speaks your language"** / `why3Body` **"This website and the product run in
     multiple languages."** Visual: a vertical ticker of `LANDING_LOCALE_LABELS` (English, हिन्दी,
     Español, العربية, …), each with `lang` set. These are real UI strings.
- **Motion:** loupes zoom in from 1.06 → 1 on view (600 ms). Reduced motion: static.

### 3.9 Pricing (`#pricing`)

- **Copy:** `pricingKicker` "Pricing", H2 `pricingTitle` "Simple plans for growing teams", lead
  `pricingLead2` (new) **"Every plan is quoted for your team, numbers and branches. Talk to us for a
  quote."** This replaces `pricingLead`, which reads like an internal note.
- **Three GlowCards** (min-height 420): plan name (Sora 600 24), tag (muted), a 1 px divider, bullets
  with checks, and a `talkToUs` "Talk to us" button at the bottom. *Starter* (`planStarter`,
  `planStarterTag`, `planStarter1–3`), *Growth* (`planGrowth…1–4`), *Team* (`planTeam…1–3`).
- **Growth is featured:** an animated conic border (`@property --angle`, 8 s rotation, `--accent` →
  `--accent-2` → transparent), raised 12 px, a primary button, and the pill `planRecommended` (new)
  **"Recommended"**. The other cards use ghost buttons. No prices anywhere.
- **Mobile:** stacked with Growth first. Reduced motion: static border gradient.

### 3.10 FAQ (`#faq`)

- **Desktop:** columns 1–4 are sticky: kicker `faqKicker`, H2 `faqTitle` "Questions MSME owners
  ask", and the button `whatsappUs` "WhatsApp us" (WA style). Columns 6–12 hold 5 `<details>`
  (`faq1Q/A`–`faq5Q/A`). Each row is 72 px minimum, with hairlines between rows, summary in Sora 500
  18, and a plus icon that rotates 45° when open. Height animates via `interpolate-size:
  allow-keywords` + `::details-content` transitions (fallback instant). The first item is open.
- **Mobile:** stacked.

### 3.11 Demo (`#demo`)

- **Desktop:** columns 1–6 hold kicker `demoKicker` "Book a demo", `demoHinglish` (accent, 15 px),
  H2 `demoTitle` "See VentaIQ on your WhatsApp flow", lead `demoLead`, then `demoSeeTitle` (new)
  **"In your demo"** with a checklist of `one1`–`one6`. `one7` (an ROI line) is not rendered, and
  the old one-pager section is removed. A PhoneFrame with mobile-chat peeks from the column's
  bottom edge, cropped (desktop only).
- **Columns 7–12:** the form in a GlowCard (padding 32). Inputs get **visible labels** using the
  existing strings as labels: `phName` "Your name", `phBusiness` "Business name", `phWhatsapp`
  "WhatsApp number", `phCity` "City", `phNote` "Optional: how many WhatsApp enquiries / day?". Inputs
  are 48 px, radius 12, on `--surface-2`, with a 1 px border and a focus ring. Submit is
  `bookFreeDemo`, primary, full width. The note is `demoNote`.
- **Thanks state** (client-only, as today). The card crossfades to a check animation, `demoThanksTitle`
  (new) **"Almost done"**, `demoThanksBody` (new) **"Send these details to us on WhatsApp to confirm
  your demo slot."** and the button `demoSendWa` (new) **"Send on WhatsApp"**. That button opens
  `NEXT_PUBLIC_DEMO_WHATSAPP` with its `text` parameter replaced by `demoWaTemplate` (new) **"Hi
  VentaIQ, I would like a demo. Name: {name} · Business: {business} · City: {city} · WhatsApp:
  {whatsapp} · Enquiries/day: {note}"**. Today's `demoThanks` contains a developer note and is
  retired. Because the form is not wired to a backend, this keeps the flow honest *and* useful.
- **Mobile:** copy, then the form, then the checklist.

### 3.12 Finale: Daybreak (sunrise CTA)

- **Purpose:** close the night-to-morning story on a sunrise.
- **Layout:** `min-height: 88svh`, centred. From the bottom rises a **sunrise horizon**: an ellipse
  `220vw × 120vw` whose top rim glows (`--glow-2` blur 60 px plus a 1 px bright rim). The
  `ventaiq-mark.webp` (112 px) sits on the horizon with a gold `drop-shadow`. Above it: `finalHinglish`
  "Abhi start karo — leads wait nahi karti" (accent, 15 px), H2 `finalTitle` "From first WhatsApp
  message to closed deal" (display-xl, gradient text, max 14ch), `finalSub` "Your AI sales team,
  living inside WhatsApp.", then CTAs: `bookFreeDemo` (primary lg) · `whatsappUs` (WA lg) ·
  `loginApp` "Login to app" (ghost).
- **Motion:** in view, the horizon rises 80 px, the glow goes from .4 to 1 and the stars fade out
  (dawn), over 1200 ms `--ease-out`. Reduced motion: final state.
- **Mobile:** stacked CTAs, ellipse `300vw` wide.

### 3.13 Footer

- **Four columns** (2×2 on mobile):
  1. Brand (mark + wordmark), `footerTag`, the theme swatch row (`themeLabel`), "© {year} VentaIQ".
  2. `footerProduct` → `navFeatures`, `footerFilm` (new) **"Film"**, `navPricing`, `login`.
  3. `footerCompany` → `footerContact`, "WhatsApp", `footerPrivacy`.
  4. `footerApps` (new) **"Apps"** → `footerWebApp` (new) **"Web app"** (`/login`),
     `getAndroidApp` (Play Store). No iOS link until a URL exists.
- **Signature:** a giant "VentaIQ" wordmark at the very bottom (Sora 800, `20vw`, transparent fill,
  1 px `--border-strong` text-stroke, masked to fade upward, cut by the page edge). `aria-hidden`.

### 3.14 Mobile sticky bar (< 768 px)

A glass bar at the bottom (`--bg-elevated` at 80% + blur 14), padding `12px 16px
calc(12px + env(safe-area-inset-bottom))`, with two 48 px buttons: `stickyDemo` "Book demo"
(primary) and "WhatsApp" (WA style with icon). It **shows** once the hero CTAs leave the viewport and
**hides** while `#demo`, the finale CTAs or house lights are visible (translateY 120%, 250 ms). The
page adds `padding-bottom: 88px` on mobile.

### 3.15 Copy housekeeping

- **Retired (not rendered; keep the keys until all locales are cleaned up together, because removing
  `en` keys breaks `Partial<Dict>` literals):** `proof*`, `quote1–3`, `cite1–3` (placeholder
  testimonials), `whyLead1`, `one7`, `onepagerTitle`, `onepagerLead`, `pricingLead`, `demoThanks`,
  `mock*`, `featAiQuote`, `featInbox1`, `chipOpen`, `chipWa`, `chipHuman`, `chipOverdue`,
  `chipDue`, `featInboxPanel`, `featAiPanel`, `featLeadsPanel`, `featFollowPanel`,
  `featCatalogPanel`, `featWebPanel`, plus the feature copy that the bento replaces (`featAiTitle`,
  `featAi1/2/4`, `featLeadsTitle`, `featLeadsLead`, `featLeads1/3/4`, `featFollowLead`,
  `featFollow3/4`, `featCatalog*`, `featWeb1–3`, `industriesKicker`, `industriesTitle`). The catalog,
  gallery and call-recording capabilities stay on the page as B7 pills.
- **New keys** (add to `en` and `hi`; other locales fall back): `skipToContent, menuOpen, menuClose,
  themeLabel, themeMidnight, themeMidnightMood, themeUltraviolet, themeUltravioletMood, themeAurora,
  themeAuroraMood, themeDaybreak, themeDaybreakMood, heroEyebrow, heroEyebrowLink, heroMicro,
  act1–act5, act1Line–act5Line, stageNight, stageMorning, stagePause, stagePlay, stageReplay,
  realScreens, stageDesc, builtFirstFor, problem1Title–problem4Title, problemTurn, ch1Time–ch5Time,
  ch1Title–ch5Title, ch2Body–ch5Body, bentoLearnTitle, bentoLearnBody, bentoBefore, bentoAfter,
  noteSummary, noteScore, noteLearned, noteHuman, bentoFollowBody, bentoPauseTitle, bentoStageTitle,
  bentoStageBody, getAndroidApp, bentoMoreTitle, capPipeline, capTasks, capEscalations,
  capBroadcasts, capGallery, capCatalog, capCalls, capReports, capChannels, capLanguages,
  filmKicker, filmTitle, filmLead, filmPlay, filmDuration, filmDesc, filmChMeet, filmChRespond,
  filmChAutomate, filmChAction, filmChSync, why1Title–why3Title, why1Body–why3Body, pricingLead2,
  planRecommended, demoSeeTitle, demoThanksTitle, demoThanksBody, demoSendWa, demoWaTemplate,
  footerFilm, footerApps, footerWebApp`, plus image alts (below).
- **Theme names and moods:** `themeMidnight` **"Midnight Gold"** / **"Navy night, gold light — the
  house style"**; `themeUltraviolet` **"Ultraviolet"** / **"The product's own violet, turned
  up"**; `themeAurora` **"Aurora"** / **"Teal and violet northern lights"**; `themeDaybreak`
  **"Daybreak"** / **"Warm paper for the morning shift"**. `themeLabel` **"Theme"**.
- **Alt text** (new keys, used once per image; band duplicates get `alt=""`):
  - `altList` **"VentaIQ inbox list with nine WhatsApp chats, buying-signal badges and a 'Human
    requested' flag"**
  - `altAiPanel` **"AI side panel: summary, Hot buying signals, known info (material, finish, city)
    and the next stage"**
  - `altAiPanelBefore` **"The same AI panel earlier, with fewer known details"**
  - `altFollowup` **"Next follow-up form with a planned message and a rate card attached for the AI
    to send"**
  - `altToasts` **"Confirmation toasts: follow-up scheduled and a task added"**
  - `altMobileInbox` **"VentaIQ mobile inbox for Priyanka with Ramesh Granite at the top"**
  - `altMobileChat` **"The same conversation in the mobile app, ending with a team-only internal
    note"**
  - `altApp` **"VentaIQ web app: inbox, chat with AI replies, and the AI side panel"**
  - `altAppHandoff` **"The same chat the next morning, assigned to Priyanka with an internal note"**
  - `altChat` **"WhatsApp chat in VentaIQ: customer enquiry and AI auto-replies"**
  - `altPanes` **"VentaIQ inbox panes with AI reply controls"**

---

## 4. Visual primitives

| Primitive | Visual spec |
|---|---|
| **GlowCard** | `background: linear-gradient(var(--surface),var(--surface)) padding-box, var(--hairline) border-box; border: 1px solid transparent; border-radius: 20 (bento 28)`. `--hairline: linear-gradient(180deg, color-mix(in oklab, var(--text) 22%, transparent), var(--border) 40%, var(--border))`. A `::before` edge light: `radial-gradient(260px circle at var(--mx) var(--my), var(--accent), transparent 60%)`, masked to the 1 px border (`mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0)`), opacity 0 → .9 on hover. An `::after` inner wash with the same gradient at 7% opacity. Hover lifts 2 px with `--shadow-2`. Touch: no pointer light, static top hairline. |
| **SectionHeader** | kicker Pill · H2 (display-l, `text-wrap: balance`) · lead (max 60ch, `--text-muted`). Start or centre aligned. 16 px between kicker and H2, 20 px between H2 and lead, 56 px to content. |
| **Pill / Kicker** | 28 px tall, padding 0 12, radius 999, 12 px Manrope 700 at +.12em (Latin only), `--surface` at 70% fill, 1 px `--border`. An optional 6 px dot in `--accent` with a soft pulse. |
| **Button** | Heights md 44 / lg 52 / sm 36, radius 999, padding-inline 20/24/14, Manrope 700 15/16/14. **primary:** `--btn-bg`, `--btn-fg`, `0 8px 30px -8px var(--btn-glow)`, inset top highlight `rgba(255,255,255,.35)`; hover lifts 1 px and a sheen (a 120° white-12% band) sweeps across in 700 ms. **secondary:** glass `--surface` at 60% + blur 8 + gradient hairline. **ghost:** transparent, `--text`, hover `--surface`. **wa:** `#25d366` bg, `#04210f` text, WhatsApp icon. **icon:** 40 px circle. Focus: §6. |
| **Marquee** | Duplicated track, `animation: marquee var(--dur) linear infinite` (`translateX(-50%)`); `mask-image: linear-gradient(90deg, transparent, #000 10%, #000 90%, transparent)`. Pauses on `:hover`/`:focus-within` and offscreen (`data-inview`). RTL: `animation-direction: reverse`. |
| **Horizon / Beam** | Beam: a 2 px × 60% stage-height line, `linear-gradient(to bottom, transparent, var(--glow-1), transparent)` with an 80 px blurred twin, centred behind the stage. Horizon: an ellipse `160% × 50%` below the stage with `border-top: 1px solid color-mix(in oklab, var(--accent) 60%, white)`, `box-shadow: 0 -20px 80px -10px var(--glow-2)`, and inside `radial-gradient(50% 60% at 50% 0%, var(--glow-1), transparent)`. Daybreak: a sunrise variant (`--glow-1` warm, no rim line). |
| **StarField** | CSS only: 3 layers of `radial-gradient(1px 1px at …)` dot tiles (180, 260 and 420 px tiles at 1, 1.2 and 1.6 px), opacity `--star-opacity`. Layer 2 twinkles (opacity .4 ↔ 1, 6 s), layer 3 drifts (translateY −40 px over 90 s). Masked to fade at section edges. Paused offscreen. Hidden when `--star-opacity: 0`. |
| **Stage / Canvas / Actor / Band** | §3.2. An Actor wraps an image with radius 14, the stage-edge hairline and a shadow. Band = `<img>` + `clip-path` (desktop) or a feathered `mask-image` (mobile). |
| **Loupe** | Shows sub-rect (x, y, w, h) of an image of natural size (W, H): a container with `aspect-ratio: w/h; overflow:hidden; border-radius: 12px`, and the img `position:absolute; width: W/w·100%; left: −x/w·100%; top: −y/h·100%`. The frame is the stage-edge hairline + `--shadow-1`. An optional ring overlay. |
| **SignalThread** | An SVG path, stroke `url(#gold)` (`#f0d78c → #d4af37`; in Aurora and Ultraviolet `--accent → --accent-2`), width 2.2, round caps, plus a blurred 6 px twin at 50% opacity. Draw with `stroke-dasharray: L; stroke-dashoffset: L → 0`. A dot (6 px, white core, accent halo) travels it with `offset-path: path(...)`. |
| **BrowserFrame** | Top bar 40 px on `--stage-bg` with three 9 px dots (`#3b4256`, not macOS colours), a URL pill "ventaiq.si" (12 px, `--stage-muted`, lock icon), and the RealBadge at inline-end. Radius 18, stage-edge hairline, `--shadow-stage`. |
| **PhoneFrame** | Screen aspect 900/1949, bezel 9 px `#05070d` with a 1 px `rgba(255,255,255,.12)` outer rim and an inner `rgba(255,255,255,.05)` ring, outer radius 46 / screen radius 38, a dynamic-island pill (28% width, 3.2% height, top 1.6%), 2 side-button nubs. Shadow `0 40px 80px -30px rgba(0,0,0,.7), 0 0 60px -20px var(--glow-1)`. |
| **BentoGrid** | `display:grid; grid-template-columns: repeat(12,1fr); grid-auto-rows: 300px; gap: 16px`. One shared pointer listener (rAF-throttled) writes `--mx/--my` on the hovered cell. |
| **ActRail / ChapterRail** | §3.2 / §3.5. Both are buttons with `aria-current="step"` on the active item. |
| **ThemeOrb + ThemePopover** | §2.4. |
| **RealBadge** | Pill 24 px, `rgba(10,13,22,.72)` + blur 8, 11 px `--stage-text`, with a 6 px green `#25d366` dot. Placed at stage top-right with a 12 px inset. It is honest labelling, not decoration. |
| **AnnotationRing** | 1.5 px `--accent` border, radius 8, a label chip (11 px, `--stage-bg`, accent text) offset outside the ring, connected by a 12 px leader line. |

---

## 5. Tokens: type, space, radii, shadows, motion

### Typography

Sora (display) and Manrope (body), loaded with **`next/font/google`** (built in, so not a new
dependency) and exposed as CSS variables on `.mkt`. This replaces the render-blocking `@import`.
Fallback stacks per script: `:lang(hi)` adds "Noto Sans Devanagari", `system-ui`; `:lang(ar)` adds
"Noto Sans Arabic", "Segoe UI", `system-ui`; `:lang(zh)` adds "PingFang SC", "Noto Sans SC".

| Token | Desktop | Mobile | Line-height | Tracking | Font / weight |
|---|---|---|---|---|---|
| display-xl (hero H1, finale) | 76 px (`clamp(2.75rem, 1.2rem + 3.9vw, 4.75rem)`) | 44 px | 1.0 (mobile 1.04) | −0.045em | Sora 700 |
| display-l (H2) | 56 px | 34 px | 1.05 | −0.04em | Sora 700 |
| display-m (chapter titles, quote) | 40 px | 28 px | 1.1 | −0.03em | Sora 600 |
| title (H3, cards) | 22 px | 19 px | 1.25 | −0.015em | Sora 600 |
| lead | 20 px | 17 px | 1.55 | 0 | Manrope 500 |
| body | 16 px | 16 px | 1.6 | 0 | Manrope 400 |
| small | 14 px | 14 px | 1.5 | 0 | Manrope 500 |
| micro / kicker | 12.5 px | 12 px | 1.2 | +0.12em, uppercase (Latin) | Manrope 700 |

For Devanagari and Arabic, set letter-spacing to 0 on everything and line-height to at least 1.25 on
display sizes (descenders and matras clip at 1.0). Use `text-wrap: balance` on headings and
`text-wrap: pretty` on leads.

### Spacing (4 px base)

`4, 8, 12, 16, 20, 24, 32, 40, 48, 56, 64, 80, 96, 128, 144, 160`. Section padding 144 / 88 px.
Card padding 28 (bento), 24 (cards), 20 (mobile). Grid gutter 24, bento gap 16.

### Radii

`--r-xs 6` (chips, rings) · `--r-sm 10` (loupes, inputs 12) · `--r-md 14` (actors) · `--r-lg 20`
(cards) · `--r-xl 28` (bento, film, stage 24) · `--r-phone 46/38` · `--r-pill 999`.

### Shadows

- `--shadow-1: 0 1px 0 rgba(255,255,255,.04) inset, 0 8px 24px -12px rgba(0,0,0,.5)`
- `--shadow-2: 0 1px 0 rgba(255,255,255,.06) inset, 0 24px 60px -24px rgba(0,0,0,.65)`
- `--shadow-stage: 0 0 0 1px var(--stage-edge), 0 50px 120px -40px var(--glow-1), 0 30px 60px -30px rgba(0,0,0,.8)`
- `--shadow-glow: 0 0 0 1px color-mix(in oklab, var(--accent) 40%, transparent), 0 0 40px -8px var(--btn-glow)`
- In Daybreak the black components become `rgba(11,16,32,.18–.45)`.

### Motion

| Token | Value | Use |
|---|---|---|
| `--dur-1` | 120 ms | colour and hover |
| `--dur-2` | 240 ms | chip, nav, toggles |
| `--dur-3` | 420 ms | band pop, toasts, reveals |
| `--dur-4` | 700 ms | thread draw, stage enter, theme reveal (650) |
| `--dur-camera` | 1100 ms (pull-back 1400) | camera moves |
| `--dur-ambient` | 8 s float, 18 s list scroll, 40 s marquee, 90 s stars | ambient |
| `--ease-out` | `cubic-bezier(.22,1,.36,1)` | reveals |
| `--ease-cine` | `cubic-bezier(.65,0,.35,1)` | camera, spotlight, theme |
| `--ease-pop` | `linear(0, .32 12%, .83 30%, 1.04 45%, 1.01 60%, 1)` with fallback `cubic-bezier(.2,.9,.25,1.2)` | bubbles, phone, modal |
| `--ease-std` | `cubic-bezier(.2,0,0,1)` | UI state |
| Reveal default | opacity 0 → 1, translateY 16 → 0, `--dur-3 --ease-out`, stagger 80 ms, once per element (IntersectionObserver, threshold .2) | |

Use `@property` registrations for `--angle` (pricing border), `--lit`, and the `--sky` numbers.
Animate only transform, opacity, filter and clip-path.

---

## 6. Performance, accessibility, RTL and risks

### Performance

- **Weight budget:** hero desktop ≈ 360 KB of images (handoff-chat 60, chat 49, list 67, panel
  before 30 + after 38, toasts 11, mobile-inbox 99). Hero mobile ≈ 140 KB (mobile-chat 87, panel 38,
  toasts 11). Each stage's images use `loading="lazy"` so the hidden stage never fetches. The film
  (2.2 MB) loads only on click, and so does its poster image (lazy overlay, not the `poster`
  attribute). `app-inbox` and `app-handoff` load only on desktop chapters (in a lazy stage that is
  `display:none` under 1100 px).
- **Images:** product screenshots use `next/image` with explicit `width`/`height` and
  `unoptimized`. They are already tuned WebP, and re-encoding at q75 smears 10–12 px UI text. Never
  use `priority` (deprecated in 16) and never pass a `quality` other than 75. Use plain `<img>` (with
  the eslint-disable comment) inside Band and Loupe where duplicate `<img>` elements share one URL.
- **Compositing:** add `will-change: transform` on the canvas only *during* camera moves (set on
  `transitionstart`, cleared on `transitionend`), so Chrome re-rasterises crisply at rest. Bands
  animate opacity and transform only. Avoid `backdrop-filter` anywhere except the nav, the popover
  and the sticky bar.
- **Offscreen work stops:** an IntersectionObserver toggles `data-inview` per section, which sets
  `animation-play-state: paused` for marquees, stars, the B2 scroll and the B5 dot. The stage clock
  stops when hidden. Use `content-visibility: auto` with `contain-intrinsic-size` on Pricing, FAQ,
  Demo and the footer, but **never** on sections that contain sticky elements (chapters, problem).
- **JS:** stage engine + cue table ≈ 4 KB, chapter observer ≈ 1 KB, theme ≈ 1 KB, film ≈ 1 KB. No
  libraries. Icons come from the existing `@tabler/icons-react` (named imports only).
- **Fonts:** self-hosted through next/font, `display: swap`, latin subset, with only Sora 700
  preloaded.

### Accessibility

- Landmarks: skip link → `<header>` (nav `aria-label="Primary"`) → `<main id="main">` → sections
  with `aria-labelledby` → `<footer>`. Exactly one `h1`.
- **Stage:** `<figure role="group" aria-roledescription="product demo">` with an sr-only
  figcaption (`stageDesc`). Band duplicates are `alt=""` and `aria-hidden`. Controls are real
  `<button>`s: Pause/Play (`aria-pressed`), act chips (`aria-current="step"`). The live region is off
  (it would be too chatty). Autoplay lasts under 15 s, never loops, and can be paused (WCAG 2.2.2).
  Focus entering the stage pauses it.
- **Focus:** `outline: 2px solid var(--focus); outline-offset: 3px; box-shadow: 0 0 0 6px
  color-mix(in oklab, var(--focus) 25%, transparent)` on every interactive element, including
  `summary`, radios inside custom tiles (`:focus-visible` on the label via `:has()`), and video chips.
- **Contrast:** see §2.3. Muted and dim text is never placed over a screenshot. Captions sit on
  `--stage-bg` with stage tokens.
- **Forms:** visible labels, `autocomplete` (name, organization, tel, address-level2),
  `inputmode="tel"`, errors announced via `aria-describedby`, and the thanks card focused on reveal
  (`tabIndex=-1`).
- **Motion:** a global `prefers-reduced-motion: reduce` block implements every fallback listed per
  section, plus `scroll-behavior: auto` and no View Transitions. `prefers-reduced-transparency`
  makes the glass solid `--bg-elevated`.
- **Video:** native controls, keyboard operable, and `filmDesc` as the description. The film has
  music and on-screen text but no speech, so no captions track is needed; the text lines are listed
  as seek chips. House lights never trap focus, and Esc restores them.
- **Language:** `lang`/`dir` are already set by `useLandingI18n`. The theme and act names are i18n
  keys too.

### RTL (`ar`: `.mkt--rtl` + `dir="rtl"`)

- Use logical properties everywhere (`margin-inline`, `inset-inline-start`, `padding-inline`,
  `text-align: start`). The hero stage bleeds off the **left** edge in RTL.
- The stage viewport, chapter BrowserFrame, loupes and phones are forced to `dir="ltr"`. The
  screenshots are LTR UI and must never mirror, and the camera math assumes LTR coordinates. The act
  rail, captions and chapter text follow the page direction, so chips read right-to-left.
- Marquees reverse. Arrow, chevron and "play-forward" icons flip with `scaleX(-1)`. Gradient-text
  angles flip (100deg → 260deg) so the gold lands at the end of the line. The chapter rail moves to
  the right edge. The theme popover aligns to inline-end. The sticky bar's button order follows DOM
  order (primary first).
- Arabic display text: `letter-spacing: 0`, line-height ≥ 1.25, and no uppercase kickers.

### The 5 biggest risks (CSS + React only)

1. **Timeline engine correctness.** Autoplay, jump-to-act, pause on visibility/IO/focus, React 19
   StrictMode double effects and replay can easily leak timers or desync CSS. *Mitigation:* one rAF
   clock plus a pure `stageAt(t)` derived from a typed cue table (no chained `setTimeout`s), unit
   tests for `stageAt`, and a `?stage=debug` overlay that outlines actors, bands and camera rects.
2. **Crispness and alignment of sliced screenshots.** Band insets and loupe rects are tied to
   today's exact pixels. A re-export of any crop silently misaligns them, and zoomed bitmaps blur if
   laid out small and scaled up. *Mitigation:* store rects in source pixels with the natural sizes in
   `cues.ts` (computed %), lay canvases out at maximum zoom and only scale down, toggle
   `will-change` only during moves, and add visual regression through
   `marketing/site-redesign/tools/shoot-section.mjs` at DPR 1, 2 and 3 in Chrome and Safari.
3. **Theme × screenshot × contrast × flash.** Four themes, two breakpoints, RTL and 13 sections make
   the QA matrix large. Daybreak needs dark stage islands and different shadows, glows can drift onto
   muted text, and a wrong pre-paint script causes a theme flash or hydration noise. View Transitions
   are missing in Firefox. *Mitigation:* stage tokens invariant across themes, the contrast table
   enforced by a token test, the inline pre-paint script plus the existing `suppressHydrationWarning`,
   an instant fallback, and a screenshot matrix in the QA workflow.
4. **Sticky scrollytelling on real devices.** iOS Safari's address bar changes `vh` and jitters sticky
   stages. IntersectionObserver thresholds misfire on short viewports such as 1280×720 laptops, and
   `content-visibility` and `overflow` ancestors silently break `position: sticky`. *Mitigation:*
   `svh` units, a sticky stage only ≥ 1100 px wide *and* ≥ 700 px tall (otherwise the mobile card
   layout), no `overflow:hidden` ancestors (use `overflow: clip` on the hero only), and discrete
   chapter states instead of scroll-scrubbing.
5. **Localisation pressure on the choreography.** Longer strings in ru, pl, az, hi and ar overflow
   act chips, chapter titles, bento titles and the 3-line hero H1 that the stage height was budgeted
   around. Missing `hi` keys break type-checking. *Mitigation:* chips that wrap or scroll, `clamp()`
   type with `text-wrap: balance`, a hero copy column that can grow while the stage stays aspect-locked
   and vertically centred, every new key added to `en` and `hi` in the same PR, and a pseudo-locale
   (+40% length) pass in QA.

*Also watch:* the 2.2 MB film on mobile data (click-to-load only, never autoplay); the demo form
promising contact while it is unwired (hence the WhatsApp hand-off); and keeping every number
("Hot · 72", "10:14 PM", "8:02 AM") strictly inside screenshots. Copy uses words like "after hours"
and "next morning".
