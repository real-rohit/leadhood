# Direction A — "After Hours" (Huly-grade cosmic)

> Homepage design spec for `/`. It replaces `MarketingPage.tsx` and `marketing.css` and follows `BRIEF.md`:
> real screenshots only, no invented numbers, quotes or logos, no new npm deps, `t()` for every visible
> string, RTL kept, Next 16 rules (`preload`/`fetchPriority`, no `priority`, quality 75).

---

## 1. Concept

**After Hours: one night sky, from the late-night enquiry to the morning close.**

VentaIQ's real story is a single night. Ramesh Granite asks for Black Galaxy slabs after the
showroom closes, the AI assistant answers, buying signals climb, a follow-up gets scheduled, and in
the morning an internal note hands the deal to Priyanka. This direction turns the homepage into
that night. The page opens in deep space: a near-black sky with a few stars and one violet beam of
light falling onto the real VentaIQ inbox, which stands tilted on a glowing planet horizon. The
sky shifts as you scroll. The "Overnight" story section moves its light from violet night to gold
dawn. The page ends at sunrise, with a planet rim lit in the brand gold behind the closing CTA.
The spectacle comes from light, type and motion, and every UI pixel on the page is a real product
render. The gold in the sunrise is the gold of **IQ** in the wordmark.

### Signature moves
1. **The Beam and the tilted machine.** A thin vertical light pillar falls onto the top edge of
   the real `app-inbox.webp`. The screenshot is tilted back 14° in 3D and stands on a glowing
   planet horizon, with a bright impact flare where the beam lands. As you scroll, the screenshot
   flattens to 0° (scroll-driven animation, with a static fallback).
2. **A page that lasts one night.** The ambient light runs from violet and indigo (night) at the
   top to gold (dawn) at the bottom. The story chapters, the section glows and the closing horizon
   all follow this arc.
3. **Real screenshots that look live.** Mini UIs are cut from the real crops and given motion
   without drawing anything new: chat bubbles appear one by one through a clip-path mask, the AI
   panel refreshes from "before" to "after" behind a scan line, an unread badge pings, the inbox
   list drifts, and success toasts slide in over the follow-up modal.
4. **Hairlines that catch light.** Every card has a 1px gradient border. A highlight follows the
   pointer along the border, and a soft spotlight follows it across the surface. The featured
   pricing card has a slowly rotating conic border.
5. **Enormous, tight, gradient type.** The H1 is Sora 700 at up to 112px, tracking −0.055em,
   line-height 0.95, filled with a white-to-silver vertical gradient. Section titles reach 72px.
6. **Four skies, one orb.** A glowing theme orb sits in the nav. Switching themes plays a
   circular "eclipse wipe" from the orb (View Transitions API, with an instant swap as fallback).

---

## 2. Theme system ("four skies")

### 2.1 Mechanics
- Attribute: `<html data-mkt-theme="horizon|nebula|aurora|eclipse">`. CSS: `.mkt { /* horizon defaults */ }`
  and `:root[data-mkt-theme="nebula"] .mkt { … }`. All tokens stay scoped under `.mkt`, so the
  Mantine dashboard is unaffected.
- Persistence: `localStorage['ventaiq.landing-theme']`. Wrap every read and write in try/catch.
  Invalid or missing values fall back to `horizon`, the default brand theme.
- Avoiding a flash: `page.tsx` (server) renders an inline `<script>` before `<MarketingPage/>`.
  It reads the key and sets `document.documentElement.dataset.mktTheme`. `<html>` already has
  `suppressHydrationWarning`, and the root layout already uses the same pattern for Mantine's
  `ColorSchemeScript`. `MarketingPage` removes the attribute on unmount so `/login` starts clean.
- Smooth swap: register `--mkt-bg`, `--mkt-surface`, `--mkt-text`, `--mkt-accent` and
  `--mkt-accent-2` with `@property { syntax: '<color>'; inherits: true; }` and transition them
  over 600ms. Gradients swap instantly underneath the wipe.
- Eclipse wipe: on select, set `--vt-x` and `--vt-y` to the orb's centre, then call
  `document.startViewTransition?.(apply)`. In CSS, `::view-transition-new(root)` animates
  `clip-path: circle(0 at var(--vt-x) var(--vt-y)) → circle(150vmax at …)` over 700ms with
  `--ease-out`. If the API is missing or motion is reduced, apply the theme directly.

### 2.2 Tokens (exact values)

**Event Horizon** (`horizon`, **default and the brand theme**). Mood: midnight navy with an
indigo beam and a gold horizon, the palette of the launch-film poster. Gold sits next to the
violet product bubbles in the same complementary pairing the film uses.
```css
--mkt-bg:#03050D; --mkt-bg-elevated:#070B18; --mkt-surface:#0B1122; --mkt-surface-2:#121A31;
--mkt-border:rgba(148,163,214,.14); --mkt-border-strong:rgba(176,190,255,.30);
--mkt-text:#F5F7FF; --mkt-text-muted:#A9B3CC; --mkt-text-dim:#8A94B0;
--mkt-accent:#F2CC6B; --mkt-on-accent:#141004; --mkt-accent-2:#9D8CFF;
--mkt-glow-1:rgba(124,108,255,.55); --mkt-glow-2:rgba(242,196,92,.42);
--mkt-beam-core:#EDEBFF; --mkt-star:#DCE3FF;
--mkt-gradient-hero:radial-gradient(70% 55% at 50% 0%,rgba(124,108,255,.16),transparent 60%),
  radial-gradient(55% 45% at 50% 92%,rgba(124,108,255,.30),transparent 70%),
  radial-gradient(35% 25% at 50% 100%,rgba(242,196,92,.20),transparent 70%),#03050D;
--mkt-gradient-text:linear-gradient(180deg,#FFFFFF 0%,#F5F7FF 45%,#9AA3BA 100%);
--mkt-selection:rgba(242,204,107,.32); --mkt-focus:#F2CC6B;
```

**Nebula** (`nebula`). Mood: the most Huly-like option. A violet and magenta gas cloud that
matches the product's indigo AI bubbles almost exactly.
```css
--mkt-bg:#07030F; --mkt-bg-elevated:#0D0719; --mkt-surface:#150B26; --mkt-surface-2:#1D1233;
--mkt-border:rgba(196,160,255,.14); --mkt-border-strong:rgba(214,184,255,.32);
--mkt-text:#FBF7FF; --mkt-text-muted:#BCAED6; --mkt-text-dim:#9C8CBA;
--mkt-accent:#C4A5FF; --mkt-on-accent:#16072E; --mkt-accent-2:#FF8AD8;
--mkt-glow-1:rgba(139,92,246,.60); --mkt-glow-2:rgba(236,72,153,.42);
--mkt-beam-core:#F3EAFF; --mkt-star:#F0E6FF;
--mkt-gradient-hero:radial-gradient(70% 55% at 50% 0%,rgba(236,72,153,.12),transparent 60%),
  radial-gradient(55% 45% at 50% 92%,rgba(139,92,246,.38),transparent 70%),
  radial-gradient(35% 25% at 50% 100%,rgba(255,138,216,.22),transparent 70%),#07030F;
--mkt-gradient-text:linear-gradient(180deg,#FFFFFF 0%,#F3EBFF 45%,#A99BC4 100%);
--mkt-selection:rgba(196,165,255,.34); --mkt-focus:#C4A5FF;
```

**Aurora** (`aurora`). Mood: polar night with teal curtains. It nods to WhatsApp green without
using the WhatsApp colour itself, and its violet accent-2 ties back to the product UI.
```css
--mkt-bg:#020A0C; --mkt-bg-elevated:#061316; --mkt-surface:#0A1B1F; --mkt-surface-2:#10262B;
--mkt-border:rgba(140,220,210,.14); --mkt-border-strong:rgba(150,240,225,.30);
--mkt-text:#F0FFFB; --mkt-text-muted:#A3C4BE; --mkt-text-dim:#86A6A1;
--mkt-accent:#5EEAD4; --mkt-on-accent:#032019; --mkt-accent-2:#B39DFF;
--mkt-glow-1:rgba(45,212,191,.45); --mkt-glow-2:rgba(139,92,246,.42);
--mkt-beam-core:#E6FFFA; --mkt-star:#DDFBF5;
--mkt-gradient-hero:radial-gradient(80% 50% at 30% 0%,rgba(45,212,191,.14),transparent 60%),
  radial-gradient(60% 45% at 70% 10%,rgba(139,92,246,.12),transparent 60%),
  radial-gradient(55% 45% at 50% 92%,rgba(45,212,191,.26),transparent 70%),#020A0C;
--mkt-gradient-text:linear-gradient(180deg,#FFFFFF 0%,#E6FFF9 45%,#93B3AD 100%);
--mkt-selection:rgba(94,234,212,.30); --mkt-focus:#5EEAD4;
```

**Eclipse** (`eclipse`). Mood: Vercel-grade monochrome. Pure black, a white beam and silver
hairlines, so the violet screenshots are the only colour on the page.
```css
--mkt-bg:#000000; --mkt-bg-elevated:#0A0A0B; --mkt-surface:#111113; --mkt-surface-2:#19191C;
--mkt-border:rgba(255,255,255,.10); --mkt-border-strong:rgba(255,255,255,.24);
--mkt-text:#FAFAFA; --mkt-text-muted:#A8A8AE; --mkt-text-dim:#8E8E95;
--mkt-accent:#FFFFFF; --mkt-on-accent:#000000; --mkt-accent-2:#C9BDFF;
--mkt-glow-1:rgba(255,255,255,.22); --mkt-glow-2:rgba(139,92,246,.30);
--mkt-beam-core:#FFFFFF; --mkt-star:#FFFFFF;
--mkt-gradient-hero:radial-gradient(55% 45% at 50% 92%,rgba(255,255,255,.12),transparent 70%),
  radial-gradient(30% 20% at 50% 100%,rgba(139,92,246,.18),transparent 70%),#000000;
--mkt-gradient-text:linear-gradient(180deg,#FFFFFF 0%,#FAFAFA 45%,#9A9AA0 100%);
--mkt-selection:#E6E6E6 /* + ::selection{color:#000} */; --mkt-focus:#FFFFFF;
```

Every theme shares: `--mkt-wa:#25D366; --mkt-on-wa:#052E16` (7.52:1).

### 2.3 Contrast (WCAG, computed; worst case is text on `surface-2`)
| Theme | text | text-muted | text-dim | accent as text | on-accent/accent | gradient-text end |
|---|---|---|---|---|---|---|
| Event Horizon | 16.1 | 8.2 | 5.7 | 11.2 | 12.3 | 6.8 |
| Nebula | 16.7 | 8.6 | 5.8 | 8.6 | 9.2 | 6.9 |
| Aurora | 15.3 | 8.4 | 6.0 | 10.6 | 11.6 | 7.0 |
| Eclipse | 16.8 | 7.4 | 5.4 | 17.5 | 21.0 | 6.3 |

Every text token passes 4.5:1 on all four surfaces. Selection backgrounds come out at 8 to 17:1.
Rule: **no body text sits on a glow peak.** The beam is masked to transparent behind the
headline (see §3.2). Any text over an image or a glow gets a `--mkt-bg` scrim of at least 70%.

**Why the screenshots look right in every theme:** the screenshots' own panels are roughly
`#121521` to `#1B1D2A`. Every theme's `bg` is darker than that (#000 to #07030F), so each
screenshot reads as the brightest, most lit object on the page. Never place a screenshot on
`surface-2` or anything lighter.

### 2.4 Switcher
- **Nav orb**: a 36×36 circular `<button aria-haspopup="dialog" aria-expanded>`. The fill is
  `conic-gradient(from 210deg, var(--mkt-accent), var(--mkt-accent-2), var(--mkt-glow-1), var(--mkt-accent))`
  with a 1px `border-strong` ring, an inner 10px dark core so it looks like an eclipse, and an
  outer glow `0 0 18px -4px var(--mkt-glow-1)`. On hover the conic gradient rotates 90° in 600ms.
  Accessible name: `themeLabel`.
- **Popover** (≥768px): 296px wide, anchored to the orb's bottom-end with a 10px offset, radius 20,
  background `color-mix(in srgb, var(--mkt-bg-elevated) 82%, transparent)` plus `backdrop-filter: blur(18px)`,
  and the GlowCard hairline. Header: `themeLabel` (12px uppercase). Body: a `role="radiogroup"`
  laid out as a 2×2 grid. Each option is a `<button role="radio" aria-checked>` tile, 128×92,
  radius 14, drawn in **that theme's** tokens: its bg, a planet-rim arc in its glow, three
  1px stars, the name at 13px/600 and a check icon when active. Arrow keys move between tiles,
  Enter or Space selects, Esc and outside clicks close, and focus returns to the orb. Footer: a
  `motionToggle` switch ("Reduce motion"), stored at `ventaiq.landing-motion`. It adds
  `.mkt--still`, which applies the same rules as `prefers-reduced-motion`.
- **Mobile** (<768px): the orb stays in the bar and the popover opens as a bottom sheet
  (radius 24 24 0 0, tiles in a 2×2 grid at full width).
- The footer repeats a compact version: four 28px swatch dots in a radiogroup.

---

## 3. Page plan (top to bottom)

Reference viewports: 1440×900 desktop, 390×844 mobile. The container is `--max:1200px` and the
hero shot uses `--max-wide:1320px`. Gutters are 20px below 768, 32px from 768 to 1279, and 40px
at 1280 and up. Sections use `aria-labelledby` with their H2. Removed: the hand-made HTML chat
mock, **Social proof (placeholders; must not render)**, the standalone One-pager (merged into
Demo) and the Industries chip block (now the marquee).

### 3.0 Skip link and canvas
`<a href="#main" class="mkt-skip">` with copy `skipToContent` (new): "Skip to content". It is
visually hidden until focused. Grain: an SVG `feTurbulence` data-URI (<600 B) at 3.5% opacity,
absolutely positioned inside the hero and the closing section only, with no blend modes.

### 3.1 Nav (sticky floating capsule)
- **Purpose:** wayfinding plus the two conversions (Book a demo, Login) plus themes and language.
- **Desktop:** fixed, `top:16px`, centred, `width:min(1200px, 100% - 2*gutter)`, height 56,
  radius 999. At the top of the page it is transparent with no border. Once a 24px sentinel
  leaves view (IntersectionObserver) it becomes glass: bg 55% `bg-elevated`, `blur(16px) saturate(140%)`,
  a gradient hairline and the shadow `0 12px 40px -12px rgba(0,0,0,.6)`, transitioning over 240ms.
  Left: the mark `/marketing/ventaiq-mark.webp` at 30×24 plus the wordmark "Venta" + gold-gradient
  "IQ" (Sora 700 18px, −0.03em). Centre: links `navProblem` → #problem, `navHow` → #how,
  `navFeatures` → #features, `navPricing` → #pricing and `navFaq` → #faq, in Manrope 600 14px,
  `text-muted` changing to `text` on hover. A scroll-spy (IntersectionObserver) puts a 4px accent
  dot with glow under the active link. Right: theme orb, language pill (native `<select>` styled
  as a 36px pill with a globe icon, `aria-label={t('language')}`), `login` as a ghost sm button,
  and `bookDemo` as a primary sm button.
- **Mobile:** a full-width bar, 56px tall, glass from the start. Left: mark and wordmark. Right:
  theme orb plus a `navMenu` ("Menu") icon button. The menu opens a full-screen sheet (bg 96%,
  stars) with the five links at Sora 600 28px, staggered in by 40ms each, then a language row,
  then `login` and `bookDemo` as full-width buttons. Focus is trapped, Esc and the `navClose`
  ("Close menu") button close it, and body scroll is locked while it is open.
- **Motion:** the capsule's glass transition, link underline dots and scroll-spy. Under reduced
  motion: no transitions.

### 3.2 Hero (`#top`)
- **Purpose:** in five seconds, show the promise, the real product and both CTAs.
- **Copy (top to bottom):**
  - Announcement pill: `heroPillTag` (new) "New" · `heroPillText` (new) "Meet your Agentic CRM" ·
    `heroPillCta` (new) "Watch the film →". Clicking scrolls to `#film` and calls `video.play()`
    inside the same click handler, so user activation allows sound. Below 480px,
    `heroPillText` is hidden.
  - H1 `heroTitle`: "Never lose a WhatsApp lead again."
  - Sub `heroSub`: "The AI sales brain for WhatsApp — built for Indian MSMEs that close deals on chat."
  - CTAs: primary lg `bookFreeDemo` "Book a free demo" (→ #demo, with an arrow) and secondary lg
    `seeHow` "See how it works" (→ #how).
  - Micro line `heroMicro` (new), 13px `text-dim`: "Works on your WhatsApp numbers · Web, Android & iOS · Humans stay in control".
  - Callouts (desktop ≥1100px only): `heroCallout1` (new) "AI replies after hours",
    `heroCallout2` (new) "AI summary & buying signals" and `heroCallout3` (new) "Lead details, collected by AI".
- **Desktop layout:** a centred column. `padding-top:152px`. Pill (32px tall), 24px gap. H1
  centred with `max-inline-size:15ch` and `text-wrap:balance`, giving two lines, then 24px. Sub
  `max-inline-size:46ch`, 20/32, `text-muted`, then 32px. CTA row (gap 12), then 16px, then the
  micro line, then 64px. Then the **stage**: `width:min(1200px,100%)` and `aspect-ratio:16/9`. At
  1440×900 the shot's top edge sits at about 680px, so the beam's impact flare is **above the fold**.
  This must also hold at 1280×720, which is why the H1 is clamped by `svh` (§5).
- **Stage layers (back to front):**
  1. `--mkt-gradient-hero` across the whole hero.
  2. **StarField**, three layers (§4), masked by `radial-gradient(ellipse 80% 70% at 50% 30%, #000 40%, transparent 100%)`.
  3. **Beam**: centred, from `top:0` down to the shot's top edge. The core is 2px wide with
     `linear-gradient(180deg, transparent, var(--mkt-beam-core) 75%)`. The halo is 360px wide,
     `radial-gradient(closest-side, var(--mkt-glow-1), transparent)`, at 0.55 opacity. Both use
     `mask-image: linear-gradient(to bottom, transparent 0%, transparent 30%, #000 70%)`, so nothing
     glows behind the H1 or the sub. Two "god-ray" wedges (`conic-gradient`, ±14° from the impact
     point at 0.10 opacity) fan upward.
  4. **Impact flare**: an ellipse 720×80 at the shot's top centre,
     `radial-gradient(closest-side, var(--mkt-beam-core), var(--mkt-glow-1) 35%, transparent 70%)`, at 0.9 opacity.
  5. **Planet horizon**: a circle `width:2600px`, centred, whose top sits 58% down the shot. The
     body is `var(--mkt-bg)`. The rim is `box-shadow: 0 -1px 0 0 color-mix(in srgb, var(--mkt-accent-2) 70%, white), 0 -28px 90px -10px var(--mkt-glow-1), 0 -140px 260px -60px var(--mkt-glow-2)`.
     The shot stands in front of it.
  6. **The shot**: `app-inbox.webp` (2400×1350) in **ShotFrame**. Three nested wrappers, so the
     transforms never fight: `.entrance`, then `.scroll`, then `.pointer`. The parent has
     `perspective:1800px; perspective-origin:50% 0`. Resting transform:
     `rotateX(14deg) scale(.96)` with `transform-origin:50% 0`. A bottom fade
     `mask-image: linear-gradient(to bottom, #000 62%, transparent 100%)` lets it sink into the planet.
  7. **Callouts**: glass pills (32px tall, 13px/600 text, an accent dot) joined to a hotspot by a
     1px line (`border-strong`) ending in a 6px pulsing dot. They live inside the `.pointer` plane
     with `translateZ(60px)`, so they float above the shot under parallax. Hotspots, in % of the
     image: reply bubble (61%, 29%) with the label to the left; AI summary (82%, 54%) with the
     label to the right; Known info (79.6%, 70.5%) with the label to the right. **The "Hot · 72"
     badge is never labelled with its number.**
- **Image:** use Next `getImageProps` art direction in one `<picture>`. Below 768px the source is
  `mobile-chat.webp` (900×1949); from 768px up it is `app-inbox.webp` with
  `sizes="(min-width:1280px) 1200px, 92vw"`. Use `fetchPriority="high"`; do not also set
  `preload` or `loading`. Quality: default. `alt={t('altHeroShot')}` (new): "VentaIQ web app
  showing the WhatsApp inbox, a granite enquiry answered by the AI assistant, and the AI panel
  with summary, buying signals and lead details". Mobile alt: `altHeroPhone` (new) "VentaIQ
  mobile app showing a WhatsApp chat with AI replies and a team-only internal note".
- **Mobile layout:** `padding-top:112px`. Pill. The H1 is 44px/0.98 over three lines, centred.
  The sub is 17/27. The CTAs stack full width (52px, 12px gap). Then the micro line, then 48px.
  The stage becomes a **PhoneFrame** (width 248px, centred, no tilt) standing on a 1200px planet,
  with the beam behind it. A floating crop card of `crop-ai-panel.webp`
  (crop rect x3% y33% w94% h15%, the buying-signals row) is 196px wide, rotated 4° and overlaps
  the phone's lower end edge. The hero uses `overflow:clip`, so the page never scrolls sideways.
  No callouts on mobile.
- **Motion. On load** (all `--ease-out`):
  - Stars fade in, 0 to 900ms.
  - The pill rises 12px and fades in at 80ms.
  - The H1 **starts at opacity 1**, so it can be the LCP element, and animates from
    `translateY(16px) blur(10px)` to crisp over 700ms at 120ms.
  - The sub and CTAs follow at 260 and 340ms.
  - The beam ignites at 450ms: `scaleY(0→1)` from the top over 1100ms.
  - The impact flare pops at 1350ms: `scale(.4→1)` and opacity, 500ms.
  - The shot rises at 600ms: `.entrance` animates `translateY(80px) rotateX(32deg)` to rest over 1400ms.
  - Callouts pop at 1600, 1700 and 1800ms, with `--ease-spring`.
- **In view:** the beam halo breathes (opacity .45↔.6, 6s), and a shooting star crosses the top
  third every 9s (desktop only, and only while the hero intersects).
- **Scroll:** inside `@supports (animation-timeline: scroll())`, `.scroll` animates
  `rotateX(14deg) scale(.96)` to `rotateX(0) scale(1)` with `animation-timeline: scroll(root)`
  and `animation-range: 0 600px`. The impact flare fades as the shot flattens. Without support,
  the shot stays at 14°.
- **Pointer** (`(hover:hover)` only): `pointermove` on the hero, throttled with rAF and lerped
  at 0.08, sets `--px` and `--py` in [−1, 1]. `.pointer` uses `rotateY(calc(var(--px)*2.5deg)) rotateX(calc(var(--py)*-1.5deg))`.
  The star layers shift 4, 8 and 14px.
- **Reduced motion:** everything renders in its final state. No beam ignite, twinkle, shooting
  star, parallax or scroll flattening (the shot rests at 8°).

### 3.3 Industries marquee
- **Purpose:** an honest stand-in for a logo strip, saying who the product is for.
- **Copy:** caption `industriesTitle` "Built for WhatsApp-led sales teams" (12px uppercase,
  `text-dim`, centred). Items `ind1` to `ind6`: "Stone & granite · Tiles & marble · Building
  materials · Wholesale / dukaan · Manufacturing · Local services", separated by a 6px four-point
  star glyph in `accent-2`.
- **Layout:** a 72px band with hairlines top and bottom (`linear-gradient(90deg,transparent,var(--mkt-border-strong),transparent)`).
  Items are Sora 600 20px (16px on mobile) in `text-muted`. The edges are masked to 12%.
- **Motion:** the track (the list rendered twice; the second copy is `aria-hidden`) translates by
  −50% over 40s linear, infinitely. It pauses on hover and on focus-within. RTL reverses the
  direction. Reduced motion or `.mkt--still`: one centred, wrapping row.

### 3.4 Problem (`#problem`)
- **Purpose:** name the night-time chaos. This is the "cold" section: no product colour, only
  blue-grey light.
- **Copy:**
  - `problemKicker` "The MSME reality".
  - `problemHinglish` "Raat ko enquiry aayi… subah tak competitor ne deal le li", set as a
    pull-quote in Manrope 600 22px, `accent`, with “ ” marks.
  - H2 `problemTitle` "WhatsApp chaos is costing you buyers".
  - Lead `problemLead`.
  - Four cards, each a new title plus an existing body: `problem1Title` "Night enquiries go cold" +
    `problem1`; `problem2Title` "Too many numbers, no single view" + `problem2`;
    `problem3Title` "Spreadsheets give up" + `problem3`; `problem4Title` "Hiring doesn't scale" + `problem4`.
- **Desktop:** 12 columns. The header block takes columns 1 to 5 and is `position:sticky; top:120px`.
  The cards take columns 7 to 12 in a 2×2 grid (gap 16, min-height 220, padding 28). Each card
  has a 40×40 icon tile (radius 12, `surface-2`, Tabler icons `IconMoon`, `IconArrowsSplit`,
  `IconTableOff` and `IconUsersPlus` at 1.5 stroke, coloured `text-muted`). The title is 20px
  Sora 600; the body is 16/26 `text-muted`. Section padding is 160px top and bottom.
- **Mobile:** stacked, cards in one column, padding 96px.
- **Motion:** cards rise 24px and fade in with a 60ms stagger when they enter view. On hover the
  icon tile picks up an `accent-2` inner glow and the GlowCard border highlight. Reduced motion: static.

### 3.5 How it works (`#how`): orbit track
- **Copy:** `howKicker`, H2 `howTitle` "Connect. Nurture. Close.", lead `howLead`. Steps: `how1Title`
  / `how1Body`, `how2Title` / **`how2BodyV2`** (new; this replaces `how2Body` to keep clock times
  out of page copy): "A customer asks for a granite price late at night → AI replies → the morning
  agent reads the AI summary and closes.", and `how3Title` / `how3Body`.
- **Desktop:** a centred SectionHeader. Below it, a 1200px track: a 2px line at `y=28px` from the
  first node to the last, with three nodes at 1/6, 3/6 and 5/6. Each node is a 56px circle
  (`surface`, hairline) holding "01", "02" or "03" in Sora 600 16px. Three columns of text sit
  under the nodes, centred: title 24px, body 16/26 `text-muted`, `max-inline-size:30ch`. No images
  here on purpose; the screenshots are saved for the story.
- **Mobile:** a vertical track on the inline-start edge (x=28). Nodes sit beside their text blocks,
  with 40px between steps.
- **Motion:** the line has a `--fill` overlay (gradient `accent-2` to `accent`). Inside
  `@supports (animation-timeline: view())`, `scaleX` goes 0 to 1 over
  `animation-range: entry 20% cover 55%` (`scaleY` on mobile). Each node lights up (accent border
  plus `0 0 24px var(--mkt-glow-1)`) through a matching view-timeline keyframe offset. Fallback:
  IntersectionObserver adds `.is-in` and the fill runs over 1200ms with a 300ms node stagger.
  Reduced motion: shown filled.

### 3.6 The Overnight story (`#story`, new): sticky scrollytelling
- **Purpose:** the heart of the page. One real conversation from the demo workspace, from enquiry
  to handoff. **No clock times appear in the copy; the times live only inside the screenshots.**
- **Copy:**
  - Header: `storyKicker` "One lead, overnight"; H2 `storyTitle` "The night shift your sales floor never had";
    lead `storyLead` "A real conversation from the VentaIQ demo workspace — from a late-night enquiry to a morning handoff."
  - Chapters (label pill / title / body):
    1. `story1Label` "After hours" / `story1Title` "A buyer asks for a rate" / `story1Body` "Ramesh Granite messages about Black Galaxy slabs long after the showroom has closed."
    2. `story2Label` "Overnight" / `story2Title` "The AI assistant replies" / `story2Body` "It answers, asks for the missing size and city, and keeps the conversation moving — on your WhatsApp number."
    3. `story3Label` "While it chats" / `story3Title` "Intent becomes a lead" / `story3Body` "Buying signals, known info and the next stage update as the customer shares material, finish and city."
    4. `story4Label` "Before morning" / `story4Title` "A follow-up is planned" / `story4Body` "Schedule a follow-up and, at that time, the AI sends your planned message with the rate card and slab photos."
    5. `story5Label` "Morning" / `story5Title` "Your team takes over" / `story5Body` "A team-only internal note hands the chat to Priyanka with the full context."
- **Desktop:** a 12-column grid. Chapters take columns 1 to 5; each is `min-height:75svh` with
  its content centred vertically (label pill, title Sora 600 36/40, body 18/30 `text-muted`,
  `max-inline-size:34ch`). Inactive chapters sit at 0.35 opacity. The media stage takes columns
  6 to 12 and is `position:sticky; top:96px; height:min(760px, 100svh - 128px)`. It is a GlowCard
  (radius 28) containing stacked absolute images (`object-fit:contain`, 32px inset), a five-dot
  vertical progress rail on its inline-end edge, and a **sky glow** behind it. The sky glow is a
  radial gradient whose colour interpolates from `--mkt-glow-1` (night, chapters 1 to 3) to
  `--mkt-glow-2` (dawn, chapters 4 and 5), using `@property --sky` with an 800ms transition.
- **Images per chapter:**
  1. `crop-chat.webp` (1272×1060). A reveal mask
     `clip-path: inset(0 0 calc(100% - var(--reveal)) 0)` with `--reveal:31%`, so the header and
     the first customer bubble show.
  2. The same image. `--reveal` steps to 49% (the first AI reply), then to 61%, then to 79% (the
     second AI reply), 450ms apart, with `transition: --reveal 500ms var(--ease-out)`
     (`--reveal` is registered as a `<percentage>`).
  3. `crop-ai-panel-before.webp` crossfades into `crop-ai-panel.webp` (660×860 each). A 2px
     `accent-2` scan line with a glow sweeps from top to bottom over 900ms, and the "after" image
     is revealed with `clip-path: inset(0 0 calc(100% - var(--scan)) 0)`. The layouts do not
     line up exactly (the summary paragraph appears in "after"), and that is intended: it reads as
     a refresh.
  4. `crop-followup.webp` (880×1260). After 600ms, `crop-toasts.webp` (896×298) slides in from
     the top-end corner at 72% width with a −16px overlap and shadow `0 24px 60px -12px #000`.
  5. `crop-handoff-chat.webp` (1272×1200) with a spotlight. An overlay with
     `box-shadow: 0 0 0 9999px color-mix(in srgb, var(--mkt-bg) 55%, transparent)` and radius 14
     sits over the internal-note rect (x6% y75.5% w88.5% h12.3%) and gets a 1px `--mkt-accent`
     outline glow.
  - Alt keys (new): `altStoryChat`, `altStoryPanel`, `altStoryFollowup`, `altStoryHandoff`, each
    describing what is visible in one sentence. Only the active image is exposed to assistive
    tech; the others are `aria-hidden`.
- **Active chapter:** one IntersectionObserver with `rootMargin:'-45% 0px -45% 0px'` sets `active`.
  Images use `loading="lazy"` with explicit width and height.
- **Mobile:** no sticky behaviour. Each chapter stacks label, title and body, then its image in a
  framed card (radius 20, `max-height:440px`). Chapters 1 and 2 merge into one card with
  `crop-chat` at full reveal. Chapter 3 shows only the "after" panel, with the scan line running
  once on enter.
- **Reduced motion:** images swap instantly, the reveal shows in full, no scan line or toast
  slide, and the sky colour changes without a transition.

### 3.7 Features bento (`#features`)
- **Copy:** `productKicker` "Product"; H2 `featuresTitle` "Built for how MSME sales actually work"; lead
  `featuresLeadV2` (new; it replaces the Salesforce comparison): "Everything a WhatsApp sales floor needs — one inbox, with AI doing the busywork and your team in charge."
- **Desktop grid:** `grid-template-columns:repeat(12,1fr); grid-auto-rows:296px; gap:16px`.
  Every card is a GlowCard (radius 24, padding 28) with a pointer spotlight. Titles are Sora 600
  22/28 and body text is 15/24 `text-muted`. Images sit in an inner "screen" (radius 14, 1px
  hairline, `bg` backdrop) and use the **Crop** primitive.

| # | Card | Grid | Copy keys | Real image & treatment |
|---|---|---|---|---|
| A | Inbox | col 1/span 5, row 1/span 2 | `featInboxTitle`, `featInboxLead`, footnote `featInbox4` "Ready for Instagram & Messenger too" | `crop-list.webp` at about 300px wide. Slow vertical drift `translateY(0 → -24%)` over 22s ease-in-out alternate, masked to 10% top and bottom; pauses on hover. A **ping ring** (accent, 2 rings at 1.6s) sits on Sharma Tiles' unread badge at (93%, 31.9%) of the image. |
| B | AI Sales Agent | col 6/span 7, row 1 | `featAiTitle`, `featAiLead`, bullets `featAi1`, `featAi3` | Text on the start 45%. At the end: `crop-ai-panel-before.webp` then `crop-ai-panel.webp`, cropped y0 to 48% (summary and buying signals). A scan-line refresh runs 1.2s after entering view, then loops every 7s while visible (an IntersectionObserver pauses it off-screen). |
| C | Human control | col 6/span 3, row 2 | `bentoControlTitle` (new) "Humans stay in control", `featAi2`, `featInbox3` | `crop-handoff-chat.webp` cropped to the internal note (x6 y75.5 w88.5 h12.3). Overlaid at the top-end: the "AI on" pill cropped from `crop-chat.webp` (x72 y2 w13.5 h7), with a soft green breathing glow. |
| D | Follow-ups | col 9/span 4, row 2 | `featFollowTitle`, `bentoFollowBody` (new) "Schedule a follow-up and the AI sends your planned message — with a photo or video — at that time." | `crop-followup.webp` cropped y53 to 100%. `crop-toasts.webp` slides in from the top at 1.4s and again every 8s. |
| E | Leads & Pipeline | col 1/span 7, row 3 | `featLeadsTitle`, `bentoLeadsBody` (new) "Leads and stages live next to the chat — and move to the next stage automatically once the AI has collected what it needs." | `crop-ai-panel.webp` cropped to NEXT STAGE (x3 y69 w94 h14), shown about 1.4× larger. Below it is a **diagram** (not a UI): three hairline pills `chipNew`, `chipQualified` and `chipWon` joined by a 1px track, with a light dot that travels from New to Qualified every 5s. |
| F | Web + Mobile | col 8/span 5, row 3/span 2 | `featWebTitle`, `featWebLead`, optional link `bentoMobileLink` (new) "Get the Android app" → Play Store `com.aicrm.aicrm_mobile` (behind a constant; ship only if the listing is public) | Two PhoneFrames rising from the card's bottom edge: `mobile-inbox.webp` in front (240px wide) and `mobile-chat.webp` behind (216px, rotated 6°, offset toward the end). On hover the front phone lifts 8px and the back phone rotates to 9°. |
| G | Catalog, gallery, calls & broadcasts | col 1/span 4, row 4 | `bentoToolsTitle` (new) "Catalog, gallery, calls & broadcasts", `bentoToolsBody` (new) "Share catalog photos in chat, browse every customer image, keep call recordings with the conversation, and send broadcasts." | `app-inbox.webp` sidebar crop (x0 y60.5 w14 h39). A highlight bar (accent-2 at 14%, radius 8, 11% tall) steps through the rows for Broadcasts (4%), Photo Gallery (15%), Calls (48%) and Catalogues (92%), resting 1.4s on each. |
| H | Languages | col 5/span 3, row 4 | `bentoLangTitle` (new) "Works in your language", `bentoLangBody` (new) "Use VentaIQ in your team's language. AI replies follow how you configure them." | Type only, no UI: an orbit of glyphs "A · अ · ع · 中 · Ж" (system fonts, 40px, `text-dim`) rotating slowly (60s), with the active glyph in `accent`. |
| I | Demo nudge | col 1/span 12, row 5 (160px strip) | `demoTitle` + primary `bookFreeDemo` | No image. Type and the mini-beam only. |

  Grid map (`grid-template-rows: repeat(4, 296px) 160px`): row 1 is A (cols 1–5) and B (6–12);
  row 2 is A (cont.), C (6–8) and D (9–12); row 3 is E (1–7) and F (8–12); row 4 is G (1–4), H (5–7)
  and F (cont.); row 5 is I (1–12). Card I is a 160px strip: `demoTitle` on the start side and the
  primary button on the end side, with a horizontal mini-beam running into the button.
- **Tablet (768 to 1023):** six columns. A spans 6; B spans 6; C and D take 3 each; E spans 6;
  F spans 6 (one row, phones side by side); G and H take 3 each; I spans 6.
- **Mobile:** one column. Cards size to their content (`min-height:340px`, image region
  220 to 300px). Card A's drift becomes static, showing the top 60%. Card B shows only "after".
- **Motion:** in view, cards rise with a 50ms stagger. The pointer spotlight and border
  highlight follow the pointer on hover (§4). Every loop pauses off-screen and under reduced motion.

### 3.8 Film (`#film`)
- **Copy:** `filmKicker` (new) "The film"; H2 `filmTitle` (new) "See VentaIQ in motion"; play button
  `filmPlay` (new) "Play the film"; caption `filmCaption` (new) "Sound on · 18 seconds"; hidden text
  `filmDescription` (new) "A short film showing a WhatsApp enquiry answered by VentaIQ's AI and handed to a sales agent."
  (used by `aria-describedby`).
- **Layout:** a centred SectionHeader, then a 16:9 frame (`max-width:1040px`, radius 24, GlowCard
  hairline) with an under-glow (a 900×200 ellipse of `glow-1` below the frame) and a short beam
  falling onto the frame's top edge, echoing the hero. Mobile: full width minus gutters, radius 16.
- **Media:** `<video preload="none" playsInline poster="/marketing/ventaiq-film-poster.jpg"
  src="/marketing/ventaiq-film-720p.mp4" width=1280 height=720>`. Until it plays, an overlay
  shows an 88px glass play orb with a conic shimmer ring rotating over 4s, plus the caption
  pill. Clicking hides the overlay, sets `controls` and calls `play()`.
- **Motion:** on hover the orb scales 1.06 and the ring speeds up. Reduced motion: no shimmer.

### 3.9 Why MSMEs: principles band
- **Copy:** `whyKicker`, H2 `whyTitle` "Why MSMEs need this — not another spreadsheet". There are three
  principles, each a new title with a body:
  - `why1Title` "Built for MSMEs first" + `whyLead2`.
  - `why2Title` "Humans in the loop" + `whyControl` (new): "Pause AI, assign agents and leave internal notes — your team decides."
  - `why3Title` "Stays on WhatsApp" + `howLead`.
  **`whyLead1` is not rendered**, because it contains an ROI claim ("5–10 missed leads… pays for itself").
- **Layout:** a `bg-elevated` band with gradient hairlines top and bottom. Three columns (gap 48)
  on desktop, stacked on mobile. Each column has a 56px icon orb (Tabler `IconBuildingStore`,
  `IconHandStop` and `IconBrandWhatsapp`), a title in Sora 600 24px and a 16/26 body.
- **Motion:** the orbs fade in one at a time.

### 3.10 Pricing (`#pricing`)
- **Copy:** `pricingKicker`, H2 `pricingTitle`, lead `pricingLeadV2` (new) "Every team sells differently. Tell us how you work and we'll quote a plan that fits."
  Plans use existing keys: `planStarter`/`planStarterTag`/`planStarter1-3`,
  `planGrowth`/`planGrowthTag`/`planGrowth1-4` and `planTeam`/`planTeamTag`/`planTeam1-3`.
  Every CTA is `talkToUs` (→ #demo). **No prices and no "most popular" badge.**
- **Desktop:** three equal columns (gap 20), cards at least 440 tall, padding 32. Each card shows
  the plan name (Sora 600 26px), its tag in `text-muted`, a hairline divider, a list with
  `IconCheck` in `accent`, and a full-width CTA pinned to the bottom. Growth is the **featured**
  card: a primary CTA, a rotating conic border
  (`conic-gradient(from var(--angle), transparent 0 70%, var(--mkt-accent) 80%, var(--mkt-accent-2) 88%, transparent 95%)`,
  with `--angle` registered and animated 0 to 360deg over 6s linear), plus a 1px mini-beam
  falling 120px onto its top edge. The other two use secondary CTAs.
- **Mobile:** stacked in source order, featured card included.
- **Reduced motion:** the conic border is static at 210deg.

### 3.11 FAQ (`#faq`)
- **Copy:** `faqKicker`, H2 `faqTitle`, the questions and answers `faq1Q` through `faq5A`, plus
  `faqMore` (new) "Still have a question?" with a WhatsApp button `whatsappUs`.
- **Desktop:** a 12-column grid. Columns 1 to 5: the header plus a small GlowCard holding `faqMore`
  and the WhatsApp button. Columns 7 to 12: native `<details>`, the first one open. Each summary
  is Sora 600 19px with 22px block padding, a hairline bottom border and a plus icon that rotates
  45° when open. Answers are 16/26 `text-muted`.
- **Motion:** `interpolate-size:allow-keywords` plus a `::details-content` block-size transition
  over 320ms where supported. Elsewhere it opens instantly.

### 3.12 Demo (`#demo`)
- **Copy:** `demoKicker`, `demoHinglish` (accent pull-quote), H2 `demoTitle`, `demoLead`, list title
  `demoSeeTitle` (new) "In your walkthrough", items `one1` to `one6` (**`one7` dropped: it is an
  ROI claim**). Form fields use `phName`, `phBusiness`, `phWhatsapp` and `phCity` as **visible
  `<label>`s**, with `phNote` for the textarea. Submit is `bookFreeDemo`, with `demoNote`
  underneath. Thank-you state: `demoThanksV2` (new) "Thanks! To lock a time fastest, message us on WhatsApp too."
  plus a `whatsappUs` button. The old `demoThanks` has developer text and must not render.
- **Layout:** one large GlowCard (radius 32, padding 56 on desktop and 24 on mobile) with a
  `gradient-hero` wash. Two columns (1fr 1fr, gap 56): copy and list on the start side, the form
  card (`surface-2`, radius 20, padding 28) on the end side. Inputs are 48px tall, radius 12, bg
  `--mkt-bg`, with a hairline that turns into a 2px focus ring in `--mkt-focus` on focus. Submit
  is primary lg at full width. Mobile: stacked.
- **Motion:** on submit, the form crossfades to a success state with a 64px check orb and an
  `accent` glow pulse. Reduced motion: instant.

### 3.13 Daybreak: closing CTA
- **Purpose:** the cinematic finale. The sun rises over the planet, which is the morning close.
- **Copy:** `finalHinglish` (accent pull-quote) "Abhi start karo — leads wait nahi karti"; H2 `finalTitle` "From
  first WhatsApp message to closed deal" (display scale, gradient text); `finalSub` "Your AI sales team, living inside
  WhatsApp."; CTAs `bookFreeDemo` (primary lg), `whatsappUs` (WhatsApp lg) and `loginApp` (secondary lg → /login).
- **Layout:** `min-height:820px` on desktop and 640px on mobile, with content centred and 160px
  top padding. A sparse StarField (the small layer only). The planet is a circle `2400px`
  (1200px on mobile), centred, with its top at 64% of the section. Its body is
  `radial-gradient(circle at 50% 0%, color-mix(in srgb, var(--mkt-bg-elevated) 90%, var(--mkt-accent) 10%), var(--mkt-bg) 55%)`.
  The rim is `box-shadow: 0 -1px 0 0 color-mix(in srgb, var(--mkt-accent) 85%, white), 0 -30px 90px -10px var(--mkt-glow-2), 0 -160px 300px -60px var(--mkt-glow-1)`.
  The sun is an 8px white point on the rim's centre with a horizontal lens streak
  (`linear-gradient(90deg, transparent, var(--mkt-beam-core), transparent)`, 1px × 60% width).
  Atmosphere: a 1600×400 ellipse of `glow-2` above the rim at 0.35 opacity. In Event Horizon this
  is the gold sunrise; Nebula gives a magenta dawn, Aurora a teal dawn and Eclipse a white corona.
- **Motion:** in view, the planet rises from 60px down to rest and the rim brightens
  (`filter:brightness(.6→1)` on the rim layer only) over 1600ms with `--ease-out`. The sun streak
  extends from scaleX 0 to 1 at 900ms. Reduced motion: static at rest.

### 3.14 Footer (on the planet surface)
- **Copy:** brand block with the mark and wordmark plus `footerTag` and "© {year} VentaIQ". Column
  `footerProduct`: `navFeatures`, `navPricing`, `login`. Column `footerCompany`: `footerContact`
  (→ #demo), "WhatsApp" (link), `footerPrivacy` (→ /privacy). Column `themeLabel` + `language`:
  compact theme swatches and the language select.
- **Layout:** grid `2fr 1fr 1fr 1.2fr` (gap 40), padding 64px top and 40px bottom, continuing
  the planet body background. Under it, an `aria-hidden` **watermark wordmark** "VentaIQ" in Sora
  800 at `clamp(96px, 22vw, 320px)`, −0.06em, filled with
  `linear-gradient(180deg, color-mix(in srgb, var(--mkt-text) 9%, transparent), transparent 80%)`,
  clipped at 62% of its height by `overflow:hidden`. Mobile: two columns, with the brand block
  spanning both, and `padding-bottom:104px` so the sticky bar never covers links.

### 3.15 Mobile sticky bar (<768px)
- **Copy:** `stickyDemo` "Book demo" (primary) and "WhatsApp" (WA button). `aria-label` is
  `quickActions` (new) "Quick actions".
- **Layout:** fixed, `inset-inline:12px; bottom:calc(12px + env(safe-area-inset-bottom))`,
  height 60, radius 999, glass (bg 72% + blur 16 + hairline), with two equal buttons (48px, gap 8,
  padding 6).
- **Behaviour:** hidden (`translateY(140%)`) until the hero CTA row leaves view. It hides again
  while `#demo` or the Daybreak section is at least 25% visible, and while any input is focused
  (the keyboard is open). Transition 320ms `--ease-out`; instant under reduced motion.

---

## 4. Visual primitives

| Primitive | Spec |
|---|---|
| **GlowCard** | `position:relative; border-radius:var(--r-card,24px); background:linear-gradient(180deg, color-mix(in srgb,var(--mkt-surface) 96%,white 4%), var(--mkt-bg-elevated)); box-shadow: inset 0 1px 0 rgba(255,255,255,.05), 0 30px 60px -30px rgba(0,0,0,.7); isolation:isolate`. **Border** `::before`: `inset:0; padding:1px; border-radius:inherit; background: radial-gradient(260px circle at var(--mx,50%) var(--my,-20%), var(--mkt-border-strong), transparent 70%), linear-gradient(180deg, var(--mkt-border-strong), var(--mkt-border) 35%, color-mix(in srgb,var(--mkt-border) 40%,transparent))`, with `mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0)` (plus the `-webkit-mask-composite:xor` fallback). **Spotlight** `::after`: `radial-gradient(420px circle at var(--mx) var(--my), color-mix(in srgb,var(--mkt-glow-1) 22%,transparent), transparent 60%)`, opacity going 0 to 1 over 240ms on hover. `--mx` and `--my` are set by one delegated `pointermove` listener per section (rAF, only on `(hover:hover)`). `variant="featured"` swaps the border for the rotating conic gradient. |
| **SectionHeader** | Props: `kicker`, `title`, `lead`, `align` (center or start), `hinglish?`. Kicker pill: height 28, padding-inline 12, radius 999, bg `surface` at 60%, hairline, a 6px accent dot with `0 0 10px var(--mkt-accent)`, Manrope 700 12px uppercase at 0.14em in `text-muted`. Then 20px, then the H2 (display-2, gradient text), then 20px, then the lead (body-l, `text-muted`, max 56ch). Header-to-content gap is 64px (48 on mobile). |
| **Pill / Chip** | 28px tall, padding 0 12px, radius 999, 13px/600, hairline. Variants: `glass`, `accent` (`accent` at 14% bg with accent text) and `stage` (diagram chips). |
| **Button** | Sizes sm 36, md 44, lg 52 (padding-inline 14, 18, 22; Manrope 700 14, 15, 16; radius 999; gap 8 to the icon). **primary**: bg `accent`, text `on-accent`, `box-shadow: inset 0 1px 0 rgba(255,255,255,.45), inset 0 -1px 0 rgba(0,0,0,.18), 0 0 0 1px color-mix(in srgb,var(--mkt-accent) 60%,black), 0 10px 30px -10px var(--mkt-glow-2)`. On hover: `translateY(-1px)`, a stronger glow, and a single shine sweep (a `::after` 30% white skewed gradient moving across over 700ms). On active: `scale(.98)`. **secondary**: bg `rgba(255,255,255,.04)`, 1px `border-strong`, `text`; hover bg .08. **wa**: bg `--mkt-wa`, text `--mkt-on-wa`, `IconBrandWhatsapp`. **link**: `text` with an arrow that moves 3px on hover. Arrows flip under RTL (`scaleX(-1)`). Focus: `outline:2px solid var(--mkt-focus); outline-offset:3px`. |
| **Marquee** | A `.track` holding the list twice (second copy `aria-hidden`), `animation: mkt-marquee var(--dur, 40s) linear infinite`, `mask-image: linear-gradient(90deg, transparent, #000 12%, #000 88%, transparent)`, paused on `:hover` and `:focus-within`. |
| **Beam** | Props: `height`, `width` (core 2px), `halo` (360px). The core and halo are as described in §3.2, the mask fades the top 30%, and the ignite animation is `scaleY` from `transform-origin:top`. A `mini` variant (120px, halo 140px) is used on Film and Pricing. |
| **Horizon / Planet** | Props: `size`, `rimColor`, `top`. A circle with `border-radius:50%`, the body gradient, the rim box-shadow stack and an optional sun streak. `contain:paint`. No `filter: blur()` anywhere; all softness comes from gradients and box-shadow spread. |
| **StarField** | Three absolutely positioned 1px elements whose stars are **box-shadows**, generated at module load with a seeded `mulberry32(7)`: small (70 stars, 1px, 0.55 opacity), medium (30, 1.5px, 0.75) and large (10, 2px plus a 4px `--mkt-star` glow, 0.9). Coordinates are `x vw` and `y px` across the section height. Twinkle animates **layer opacity** only (medium at 4s, large at 7s, alternate), with `will-change:opacity` only while the section is in view. The shooting star is a 120×1px gradient line that translates diagonally. |
| **ShotFrame** | Radius 18. A 6px bezel (`color-mix(in srgb,var(--mkt-surface) 70%,transparent)`), a 1px gradient hairline (brighter along the top edge where the beam lands: `linear-gradient(180deg, var(--mkt-beam-core) 0%, var(--mkt-border-strong) 8%, var(--mkt-border) 40%)`) and the shadow `0 50px 120px -30px rgba(0,0,0,.85), 0 0 0 1px rgba(0,0,0,.6)`. **No fake browser chrome or URL bar**, because the screenshot already contains the real app header. |
| **PhoneFrame** | Aspect 900/1949 (+ bezel). Outer radius 44, a 7px bezel `#0B0B10` with a 1px `border-strong` outer ring and a 1px `rgba(255,255,255,.08)` inner highlight, the screen at radius 37, and an 84×22 dynamic-island pill. Shadow: `0 40px 80px -20px rgba(0,0,0,.8), 0 0 60px -20px var(--mkt-glow-1)`. |
| **Crop** | Props: `src`, `w`, `h` (natural), `rect={x,y,w,h}` in %. The wrapper has `position:relative; overflow:hidden; aspect-ratio: (h·rect.h)/(w·rect.w)`. The `<img>` is `position:absolute; width: (100/rect.w)*100%; left: -(rect.x/rect.w)*100%; top: -(rect.y/rect.h)*100%`. Use this rather than `object-view-box`, which only works in Chrome. |
| **BentoGrid** | The grid from §3.7. Cards are `<article aria-labelledby>`. Images inside cards are `aria-hidden` unless they carry information not stated in the copy, in which case they get an alt key. |
| **ThemeOrb + ThemePopover** | See §2.4. |
| **Reveal** | A shared IntersectionObserver hook (`threshold:.15; rootMargin:'0px 0px -10% 0px'`) that adds `.is-in` once. CSS handles the animation (`translateY(24px)` and opacity, `--dur-3`, `--ease-out`, stagger by `--i * 60ms`). Unlike today's `.mkt-reveal`, content is visible without JS: hidden states apply only under `.mkt--js`. |

---

## 5. Tokens

### Typography (Sora display; Manrope body; load both with `next/font/google` and expose them through CSS variables on `.mkt`, replacing the render-blocking `@import`)
| Token | Desktop (1440) | Mobile (390) | Spec |
|---|---|---|---|
| display-1 (H1) | 104–112px / 0.95 | 44px / 0.98 | `font-size:min(clamp(2.75rem, 1.2rem + 6.4vw, 7rem), 11.5svh + 1rem)`; Sora 700; −0.055em; gradient text |
| display-2 (H2) | 72px / 1.0 | 36px / 1.05 | `clamp(2.25rem, 1.4rem + 3.4vw, 4.5rem)`; Sora 700; −0.045em |
| display-3 (Daybreak H2) | 88px / 0.98 | 40px / 1.02 | `clamp(2.5rem, 1.3rem + 5vw, 5.5rem)` |
| h3 | 24–36px / 1.15 | 20–28px | Sora 600; −0.02em (story titles 36, cards 22) |
| body-l | 20 / 32 | 17 / 27 | Manrope 500 |
| body | 16 / 26 | 16 / 26 | Manrope 400/500 |
| small | 14 / 22 | 14 / 22 | Manrope 500 |
| micro / kicker | 12 / 16 | 12 / 16 | Manrope 700, uppercase, +0.14em |
| pull-quote (Hinglish) | 22 / 32 | 18 / 28 | Manrope 600, `accent` |

Locale overrides: `:lang(hi)` and `:lang(ar)` headings use `letter-spacing:0` and `line-height:1.2`.
`:lang(zh)` uses `letter-spacing:0`. `:lang(ru)`, `:lang(pl)`, `:lang(az)` and `:lang(it)` cap
display-1 at `6rem`. All headings use `text-wrap:balance` and `hyphens:auto`.

### Spacing (4px base)
`--s-1:4 --s-2:8 --s-3:12 --s-4:16 --s-5:24 --s-6:32 --s-7:48 --s-8:64 --s-9:96 --s-10:128 --s-11:160`.
Section padding-block is 160 on desktop, 120 on tablet and 96 on mobile. Card padding is 28 (24 on mobile).

### Radii
`--r-xs:6 --r-sm:10 --r-md:14 --r-lg:20 --r-card:24 --r-xl:28 --r-2xl:32 --r-phone:44 --r-pill:999`.

### Shadows
- `--sh-card: inset 0 1px 0 rgba(255,255,255,.05), 0 30px 60px -30px rgba(0,0,0,.7)`
- `--sh-shot: 0 50px 120px -30px rgba(0,0,0,.85), 0 0 0 1px rgba(0,0,0,.6)`
- `--sh-glow: 0 0 80px -10px var(--mkt-glow-1)`
- `--sh-pop: 0 24px 60px -12px rgba(0,0,0,.75)` (popovers and toasts)

### Motion
`--dur-1:120ms` (colour) · `--dur-2:240ms` (hover, borders) · `--dur-3:480ms` (reveals) ·
`--dur-4:900ms` (scan, wipe) · `--dur-5:1400ms` (hero shot, planet) · `--dur-loop-slow:22s/40s/60s`.
`--ease-out:cubic-bezier(.16,1,.3,1)` · `--ease-in-out:cubic-bezier(.65,0,.35,1)` ·
`--ease-spring:cubic-bezier(.34,1.56,.64,1)` (pills and callouts only) · `linear` (marquee and conic). Stagger is 50 to 60ms.
Kill switch: `@media (prefers-reduced-motion: reduce)` and `.mkt--still` both set
`animation:none!important; transition-duration:0s!important` on decorative layers, and every JS
loop checks `matchMedia` and the still flag before starting.

---

## 6. Performance, accessibility, RTL and risks

### Performance
- **Hero budget:** under 250 KB of images (`app-inbox` through the Next optimizer at about 1200w,
  quality 75), zero video and zero canvas. Fonts go through `next/font` (self-hosted, `swap`,
  latin subset; Devanagari and Arabic fall back to the system).
- **LCP:** the H1 (opacity 1 from the first frame) or the hero image (`fetchPriority="high"`).
  Never start an LCP candidate at `opacity:0`.
- **CLS:** every `<img>` and `<video>` has width and height; frames use `aspect-ratio`.
- **Effects:** no `filter:blur()` on large layers. `backdrop-filter` only on the nav, theme
  popover, mobile sheet and sticky bar. Glow layers use `contain:paint`. Pointer handlers are
  passive and rAF-throttled. All loops (twinkle, marquee, drift, scan, toasts) run only while
  their section intersects; an IntersectionObserver toggles `.is-live`.
- **Lazy loading:** below-the-fold images use `loading="lazy"`. The film uses `preload="none"`.
  Story and bento images are cut from the same few files (crop-chat, crop-ai-panel), so the
  browser cache does the rest.
- Test on a low-end Android device such as a Moto G (this is the MSME audience) with a 4× CPU
  throttle. Target 55fps or better while scrolling and INP under 200ms.

### Accessibility
- Landmarks: `header` > `nav[aria-label="Primary"]`, `main#main`, one section per H2
  (`aria-labelledby`), `footer`. There is exactly one H1.
- Decorative layers (stars, beam, planet, grain, watermark, callout lines) are `aria-hidden`.
  Callout text is duplicated in the alt text, so the pills themselves are `aria-hidden`.
- Every product image has an alt key in `landing.ts`, so alt text is translated.
- Moving content longer than 5s has a pause: hover and focus pause it, and the global "Reduce
  motion" switch stops it all (WCAG 2.2.2).
- Focus is always visible (`--mkt-focus`, at least 9:1 against bg). The theme radiogroup and the
  mobile sheet have full keyboard support. Form fields have real `<label>`s.
- The video is never autoplayed. A text description is attached through `aria-describedby`. There
  is no captions track yet: flag this to the team.

### RTL (`ar`)
- Use logical properties throughout (`margin-inline`, `inset-inline-start`, `text-align:start`).
  Grids mirror naturally, so the story media sits on the left and the problem cards on the left.
- **Screenshots are never mirrored**: they show a real LTR UI. Hero callout anchors keep their
  physical % positions, but their label boxes flip to the opposite side of the line.
- Mirror arrows, marquee direction, pointer-parallax sign (`--px *= -1`) and the bento drift
  direction. The conic and beam effects are symmetric.
- Arabic headings: `letter-spacing:0` (negative tracking breaks cursive joining), and the system
  Arabic font stack (Sora and Manrope have no Arabic glyphs). Gradient text stays.
- `.mkt--rtl` stays alongside `dir="rtl"` on `<html>` (already handled by `useLandingI18n`).

### Copy-key housekeeping
- **Add** to `en` and `hi`: all keys marked (new) above, plus `themeLabel` "Theme",
  `themeHorizon` "Event Horizon", `themeNebula` "Nebula", `themeAurora` "Aurora",
  `themeEclipse` "Eclipse", `motionToggle` "Reduce motion", `navMenu` "Menu", `navClose` "Close menu",
  `skipToContent`, `quickActions` and the `alt*` keys.
- **Stop rendering**: `proof*`, `quote1-3`, `cite1-3`, `onepagerTitle`, `onepagerLead`, `one7`,
  `whyLead1`, `pricingLead`, `demoThanks`, `how2Body`, `featuresLead`, `featInbox1` (names an
  unofficial API vendor), `featLeads3`, `featLeads4` and `featFollow4` (unverified features),
  `chipOverdue`, `chipDue` and `chipWa` (invented numbers or names outside screenshots), the
  `mock*` keys, `featAiQuote` and the `*Panel` keys. Keep them in the dictionary for now; other
  locales reference them.

### The 5 biggest implementation risks (CSS + React only)
1. **Glow-heavy paint on low-end Android.** Large radial gradients, layered box-shadows and
   `backdrop-filter` can drop frames on exactly the phones MSME owners use. *Mitigation:* no blur
   filters; `contain:paint`; a mobile beam halo at half size; StarField limited to 40 stars below
   768px; loops gated by intersection; profile with a 4× CPU throttle before polish.
2. **Theme flash and state sync.** The theme lives in `localStorage` on a client page. Without the
   pre-paint inline script, users see Event Horizon for one frame and then a jump. The script
   adds an attribute on `<html>` outside React, alongside Mantine's
   `data-mantine-color-scheme`. *Mitigation:* the inline script in `page.tsx`, a theme name
   whitelist, cleanup on unmount, and no theme-dependent markup (only CSS), so hydration never
   differs.
3. **Screenshot legibility and the honesty boundary.** A 2400px shot shown at about 1200px and
   tilted 14° turns small UI text into a texture. Percentage-based Crops can drift by a few pixels
   between breakpoints. Callouts and any copy must never restate in-image numbers or times.
   *Mitigation:* flatten on scroll; keep each crop at 1.0× to 1.5× scale or smaller; take crop
   rects from §3 and unit-check them visually at 390, 768, 1280 and 1440; review copy against the
   BRIEF's "do not invent" list. The screenshots stay English in every locale; that is
   acceptable, and translated alt text covers assistive tech.
4. **Scroll-driven and sticky choreography across browsers.** `animation-timeline` is missing in
   some browsers (Firefox without a flag). Sticky scrollytelling breaks with iOS `100vh` and the
   dynamic toolbar. IntersectionObserver thresholds can flicker between chapters. *Mitigation:*
   every scroll effect sits inside `@supports` with a designed static fallback; use `svh` units;
   use a single observer with a centre band (`-45%` root margin) and hysteresis; on mobile the
   story is not sticky at all.
5. **i18n at display scale.** A 112px, −0.055em, gradient-clipped H1 breaks in other scripts.
   Devanagari matras clip at line-height 0.95, Arabic joining breaks under negative tracking,
   Chinese has no spaces for `text-wrap:balance`, and Russian or Polish strings run 30 to 40%
   longer and overflow. *Mitigation:* the `:lang()` overrides in §5; screenshot QA in all 10
   locales, with `hi`, `ar` and `ru` as mandatory gates; and no word-splitting animation (the H1
   animates as one block).

*Also flag to the team:* the demo form only shows a client-side thank-you and sends nothing. The
new thank-you copy (`demoThanksV2`) avoids claiming that the details were received, and points to
WhatsApp until the form is wired up.
