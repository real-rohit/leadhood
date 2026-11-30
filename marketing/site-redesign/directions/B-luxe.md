# Direction B: "Gold Hour" (brand-luxe navy and gold)

> The page follows one night: a WhatsApp enquiry comes in after dark, the AI answers it, and the team closes the deal in the morning. The design treats that as a move from navy night to gold daylight.
> Built only from VentaIQ's own assets: the navy and gold mark, Sora display type, and the real Ramesh Granite screenshots. No invented numbers, logos or quotes.

---

## 1. Concept

**Gold Hour.** Most AI CRMs look like a blue gradient with a mock dashboard. VentaIQ already has a story none of them can copy. A stone trader in Jaipur asks for Black Galaxy slabs after hours. The AI answers him, a summary is waiting at dawn, and Priyanka closes the deal over breakfast. "Gold Hour" is the window between the night enquiry and the morning close, and the page is built around it. It opens on a near-black navy sky with a thin **gold horizon** on the hero screenshot's top edge. As you scroll, the chapters move from *after hours* to *by morning*, and the page ends with a full sunrise CTA. The rest is Linear/Stripe-level restraint: one accent metal (gold), one cool counter-light (navy/indigo), hairline borders that catch light, film grain, and generous editorial whitespace. The motion is slow and confident. It should feel like a category leader that an MSME owner trusts with his phone number and his buyers.

### Signature moves

1. **The Gold Horizon.** This is Huly's light beam, turned horizontal and gold so it reads as dawn. A 1px gold line with a soft bloom runs across the hero. The real `app-inbox.webp` rises from behind it, tilted back 20°, and flattens as you scroll. The same horizon comes back as a plinth under the phones and as the rising sun in the final CTA.
2. **Gilded hairlines.** Every card, frame and plan has a 1px gradient border. It sits near-invisible at rest. On hover a conic gold highlight turns to face the pointer, as if light is catching a metal edge (`@property --angle`).
3. **Real screens that change state.** Nothing in the product visuals is drawn. Motion comes from crossfading between real renders: `crop-ai-panel-before` (Warm · 45) becomes `crop-ai-panel` (Hot · 72), and `app-inbox` wipes into `app-handoff` through a draggable **Night ↔ Morning** comparison. The product feels alive without faking anything.
4. **Editorial chapters.** Roman-numeral chapters (I to V), Instrument Serif italic pull-quotes (the Hinglish line gets a full-width moment), ledger rows with hairline rules, and an asymmetric 12-column grid. It reads like a well-set magazine, not a template.
5. **Stone-named themes.** Four themes, three of them named after the stone that VentaIQ's first customers sell: **Sovereign** (default navy and gold), **Black Galaxy** (granite black with gold flecks), **Indigo Hour** (the product's own violet) and **Statuario** (marble daylight). It is a design feature and a nod to the customer at the same time.
6. **A screening-room film.** The 18-second launch film sits in a gold-framed 16:9 frame under a faint projector beam. It loads only when someone clicks play.

---

## 2. Theme system

Themes are set with `data-theme` on the `.mkt` root and mirrored as `data-mkt-theme` on `<html>`, so the inline pre-paint script can apply them. The storage key is `ventaiq.landing-theme`. The values are `sovereign | galaxy | indigo | statuario`, and the **default is `sovereign`**.

Every theme also defines a few tokens beyond the required list:

- `--accent-fill`: primary button background.
- `--accent-ink`: text on `--accent-fill`.
- `--gradient-gold`: brand "IQ" and numerals.
- `--stage`: the backplate behind product screenshots. It is always dark, so the dark product UI never looks like a hole in the page.
- `--flecks`: star or fleck colour.
- `--grain-opacity`.
- `color-scheme`.

Brand constants that are never themed: `--brand-gold: #D4AF37`, `--brand-gold-bright: #F0D78C`, `--brand-gold-deep: #A67C1A`, `--brand-navy: #0A2A6B`, `--wa: #25D366`, `--wa-ink: #04210F` (contrast 8.61:1).

### 2.1 Sovereign (default): navy lacquer and gold leaf

The mood is the house colours: calm, expensive and trustworthy, like a private-bank statement. The navy sky shares the product's dark slate, so screenshots sit naturally on it, and the gold horizon makes the violet AI bubbles stand out.

```css
.mkt, .mkt[data-theme="sovereign"] {
  color-scheme: dark;
  --bg: #050A18;            --bg-elevated: #0A1226;
  --surface: #0F1A33;       --surface-2: #16244A;
  --border: rgba(148,163,184,0.14);
  --border-strong: rgba(232,199,102,0.38);
  --text: #F6F2E7;          --text-muted: #AEB6CB;   --text-dim: #8E98B0;
  --accent: #E6C35C;        --accent-2: #8EA2FF;
  --accent-fill: linear-gradient(180deg,#F4DE9A 0%,#E6C35C 45%,#C99A2E 100%);
  --accent-ink: #1A1203;
  --glow-1: rgba(230,195,92,0.42);   /* gold bloom */
  --glow-2: rgba(59,91,219,0.35);    /* navy counter-light */
  --gradient-hero:
    radial-gradient(120% 80% at 50% -20%, #13285E 0%, rgba(10,18,38,.6) 45%, rgba(5,10,24,0) 70%),
    linear-gradient(180deg, #050A18 0%, #071029 60%, #050A18 100%);
  --gradient-text: linear-gradient(180deg,#FFFDF6 0%,#F6F2E7 45%,#E7D3A0 100%);
  --gradient-gold: linear-gradient(100deg,#FFF3C4 0%,#F0D78C 25%,#D4AF37 55%,#A67C1A 100%);
  --selection: rgba(230,195,92,0.35);
  --focus: #F0D78C;
  --stage: #0A1226;  --flecks: rgba(246,242,231,0.7);  --grain-opacity: .05;
}
```

### 2.2 Black Galaxy: polished granite, gold flecks

This is the darkest, most cinematic theme, made for OLED screens. The star field turns into gold granite flecks across the whole page at 25% density. The near-neutral black makes the product's violet the only colour on screen, which flatters the screenshots most of all.

```css
.mkt[data-theme="galaxy"] {
  color-scheme: dark;
  --bg: #030304;  --bg-elevated: #0A0A0C;  --surface: #111114;  --surface-2: #1A1A1F;
  --border: rgba(255,255,255,0.08);  --border-strong: rgba(240,215,140,0.30);
  --text: #F5F5F4;  --text-muted: #B3ADA8;  --text-dim: #918B86;
  --accent: #F0D78C;  --accent-2: #D6DAE3;  /* platinum */
  --accent-fill: linear-gradient(180deg,#FBEFC4 0%,#F0D78C 50%,#D4AF37 100%);
  --accent-ink: #141006;
  --glow-1: rgba(240,215,140,0.30);  --glow-2: rgba(214,218,227,0.12);
  --gradient-hero: radial-gradient(90% 60% at 50% 0%, #1A1712 0%, rgba(3,3,4,0) 65%), #030304;
  --gradient-text: linear-gradient(180deg,#FFFFFF 0%,#E7E5E4 50%,#BFB7A8 100%);
  --gradient-gold: linear-gradient(100deg,#FFF3C4 0%,#F0D78C 30%,#D4AF37 60%,#A67C1A 100%);
  --selection: rgba(240,215,140,0.30);  --focus: #F0D78C;
  --stage: #0B0B0E;  --flecks: rgba(240,215,140,0.85);  --grain-opacity: .06;
}
```

### 2.3 Indigo Hour: the product's own violet, after dark

This theme matches the app itself (Mantine violet `#8b5cf6`). The page and the product blend together, and gold becomes the secondary accent. The horizon line turns violet with a gold core. Brand "IQ" stays gold.

```css
.mkt[data-theme="indigo"] {
  color-scheme: dark;
  --bg: #07061A;  --bg-elevated: #0D0B26;  --surface: #131035;  --surface-2: #1C1747;
  --border: rgba(167,139,250,0.16);  --border-strong: rgba(180,156,255,0.45);
  --text: #F3F0FF;  --text-muted: #B9B3E0;  --text-dim: #9A93C8;
  --accent: #B49CFF;  --accent-2: #E6C35C;
  --accent-fill: linear-gradient(180deg,#C9B8FF 0%,#B49CFF 50%,#8B5CF6 100%);
  --accent-ink: #0D0B26;
  --glow-1: rgba(139,92,246,0.50);  --glow-2: rgba(230,195,92,0.22);
  --gradient-hero: radial-gradient(110% 70% at 50% -10%, #2A1F6E 0%, rgba(19,16,53,.5) 45%, rgba(7,6,26,0) 72%), #07061A;
  --gradient-text: linear-gradient(180deg,#FFFFFF 0%,#E9E2FF 50%,#C4B5FD 100%);
  --gradient-gold: linear-gradient(100deg,#FFF3C4 0%,#F0D78C 30%,#D4AF37 60%,#A67C1A 100%);
  --selection: rgba(139,92,246,0.40);  --focus: #C4B5FD;
  --stage: #0D0B26;  --flecks: rgba(196,181,253,0.7);  --grain-opacity: .05;
}
```

### 2.4 Statuario: warm marble daylight

This is the light theme, for bright showrooms, projectors and daytime reading. Screenshots sit on **dark navy vitrines** (`--stage`) with a 12px bezel, so they look like framed objects on marble rather than black holes. The star field is off. The horizon becomes a soft gold sunrise line, and the primary button is navy with a gold inner hairline.

```css
.mkt[data-theme="statuario"] {
  color-scheme: light;
  --bg: #F6F3EC;  --bg-elevated: #FBF9F4;  --surface: #FFFFFF;  --surface-2: #EDE8DC;
  --border: rgba(10,20,48,0.10);  --border-strong: rgba(126,91,16,0.40);
  --text: #0A1430;  --text-muted: #424C66;  --text-dim: #575F78;
  --accent: #7E5B10;  /* deep gold, text-safe */   --accent-2: #1E3A8A;
  --accent-fill: linear-gradient(180deg,#14357F 0%,#0A2A6B 100%);
  --accent-ink: #FBF9F4;
  --glow-1: rgba(212,175,55,0.30);  --glow-2: rgba(30,58,138,0.14);
  --gradient-hero: radial-gradient(100% 70% at 50% -10%, #FFFFFF 0%, rgba(246,243,236,0) 60%), linear-gradient(180deg,#F6F3EC,#EFE9DC);
  --gradient-text: linear-gradient(180deg,#0A1430 0%,#1B2A55 100%);
  --gradient-gold: linear-gradient(100deg,#6B4A08 0%,#8A6A1C 50%,#5A3E06 100%);
  --selection: rgba(212,175,55,0.30);  --focus: #1E3A8A;
  --stage: #0A1226;  --flecks: transparent;  --grain-opacity: .035;
}
```

### 2.5 Contrast (WCAG ratio, computed)

| Theme | text on bg / surface-2 | muted on bg / surface-2 | dim on bg / surface-2 | accent on bg / surface-2 | accent-ink on fill |
|---|---|---|---|---|---|
| Sovereign | 17.66 / 13.55 | 9.74 / 7.47 | 6.84 / 5.25 | 11.59 / 8.90 | 7.20 (darkest stop) |
| Black Galaxy | 18.90 / 15.89 | 9.29 / 7.81 | 6.13 / 5.15 | 14.53 / 12.22 | 13.38 |
| Indigo Hour | 17.83 / 14.82 | 10.08 / 8.38 | 7.03 / 5.84 | 8.70 / 7.24 | 8.36 |
| Statuario | 16.40 / 14.86 | 7.71 / 6.99 | 5.72 / 5.18 | 5.59 / 5.07 | 12.82 |

`--text-dim` passes 4.5:1 on every surface in every theme, so it can be used for real text and not only for decoration. Every gradient-text stop is at least 4.5:1, including Statuario's gold (`#8A6A1C` is 4.56). WhatsApp green with `--wa-ink` is 8.61. Light text on `--stage` in Statuario is 16.65.

### 2.6 Theme switcher

**Desktop** (nav, between the links and the language select):

- The trigger is a 36px round button. Its face is a split swatch: a `conic-gradient` of the current theme's `--bg` (left half) and `--accent` (right half), with a 1px `--border-strong` ring.
- `aria-label`: "Change theme" (`themeChange`), followed by the current theme name.
- Clicking opens a 296px glass popover, anchored to the inline-end edge, 8px below the nav:
  - Background `color-mix(in oklab, var(--bg-elevated) 82%, transparent)`, `backdrop-filter: blur(18px) saturate(140%)`, radius 16, gilded hairline, shadow `--shadow-3`.
  - Header: "Theme" (`themeLabel`) in kicker style.
  - Four 60px option rows, `role="radiogroup"` with each row `role="radio"`.
- Each row has:
  - A 44×30 mini preview: a rounded rectangle filled with the theme's `--gradient-hero`, a 1px horizon line in its accent at 60% height, and three 2px fleck dots.
  - The theme name (Sora 600, 15px).
  - A one-line mood (13px, `--text-muted`).
  - A gold check on the selected row, plus `--border-strong` and a `--surface` fill.
- **Keyboard:** Up and Down move focus, Enter or Space selects, Escape closes and returns focus to the trigger. Clicking outside closes. The popover stays open after a choice so people can compare themes.

**Applying a theme:**

- If `document.startViewTransition` exists and the user has not asked for reduced motion: call `startViewTransition(() => flushSync(() => setTheme(next)))`, then animate `::view-transition-new(root)` with `clip-path: circle(0 at Xpx Ypx)` growing to `circle(150vmax at …)`, where X and Y are the trigger's centre. Use 700ms `--ease-in-out`. The new theme spreads out from the button like light.
- Otherwise, add `.mkt--theming` for 400ms, which enables `transition: background-color, color, border-color 400ms`.
- Also update `<meta name="theme-color">` to the new `--bg`.

**Mobile** (inside the menu sheet): a "Theme" row with four 44px swatch circles, each labelled with its name underneath (12px), using the same radiogroup semantics.

**Copy:**

| Key | Text |
|---|---|
| `themeLabel` | "Theme" |
| `themeChange` | "Change theme" |
| `themeSovereign` | "Sovereign" |
| `themeSovereignDesc` | "Navy and gold, the house colours" |
| `themeGalaxy` | "Black Galaxy" |
| `themeGalaxyDesc` | "Granite black with gold flecks" |
| `themeIndigo` | "Indigo Hour" |
| `themeIndigoDesc` | "The product's own violet, after dark" |
| `themeStatuario` | "Statuario" |
| `themeStatuarioDesc` | "Warm marble daylight" |

---

## 3. Page plan (top to bottom)

**Layout constants:**

- Container 1200px; wide container 1360px.
- Gutter `clamp(16px, 4vw, 32px)`. Mobile gutters are exactly 16px.
- 12-column grid with a 24px gap (16px under 768px).
- Section rhythm `--section-y: clamp(96px, 10vw, 168px)`.
- Breakpoints: 480 / 768 / 1024 / 1280.

**Always-on layers:**

- A fixed grain overlay (`.mkt::before`) covers the page.
- The skip link "Skip to content" (`skipToContent`) is the first focusable element and jumps to `<main id="main">`.

**Shared conventions:**

- Unless a section says otherwise, reveals use `Reveal`: opacity 0 → 1 and translateY(16px) → 0 over 700ms `--ease-out`, staggered 70ms, triggered once by IntersectionObserver (threshold 0.15, rootMargin `0px 0px -10% 0px`).
- **Reduced motion everywhere:** all content renders in its final state. No tilt, parallax, marquee scroll, twinkle, wipe intro or sheen.

### 3.0 Nav (sticky, `<header>`)

- **Purpose:** wayfinding, and a CTA that is always reachable.
- **Desktop:**
  - Height 64, wide container.
  - Left: the mark `/marketing/ventaiq-mark.webp` at 30×24 (keeps its 456:362 ratio), then the wordmark "Venta" + **IQ** in `--gradient-gold` (Sora 700, 19px, -0.03em).
  - Centre: the links `navProblem` "Problem", `navHow` "How it works", `navFeatures` "Features", `navPricing` "Pricing", `navFaq` "FAQ" (14px Manrope 500, `--text-muted`, 28px apart). Anchors stay `#problem #how #features #pricing #faq`. The section in view gets `aria-current="true"` and a 4px gold dot 6px under the label.
  - Right: ThemeSwitcher, language `<select>` (`language`, styled as a 36px pill with a "文A" glyph), Login (`login`, ghost sm), Book a demo (`bookDemo`, primary sm, scrolls to `#demo`).
  - 1024–1199px: hide `navProblem`.
  - Under 1024px: the links collapse into the menu.
- **States:** at scrollY 0 the nav is transparent with no border. After 24px it becomes glass: `color-mix(in oklab, var(--bg) 72%, transparent)`, `blur(16px) saturate(140%)`, bottom border `--border`, plus a 1px gold hairline gradient (transparent → `--accent` 40% → transparent) that fades in over 400ms.
- **Mobile:**
  - Height 56. Mark and wordmark, theme trigger (36), and a menu button (`menuOpen` "Open menu", 40px, two 1.5px bars that morph into an X).
  - The menu sheet slides down full-screen (`--bg` at 96% with blur):
    - Links at Sora 600 28px, stacked, with hairlines and 56px rows.
    - Then the theme swatches, the language select (full width, 48px), Login (secondary, 52px) and Book a demo (primary, 52px).
  - The sheet traps focus, locks body scroll, closes on Escape and on any link click, and the close button is labelled `menuClose` "Close menu".
  - This fixes the baseline overflow, where "Book a demo" was cut off at 390px.
- **Motion:** link hover brightens to `--text` in 120ms. The menu sheet animates `clip-path: inset(0 0 100% 0)` → `inset(0)` over 420ms `--ease-out`.

### 3.1 Hero (`aria-labelledby="hero-title"`)

- **Purpose:** in five seconds, state the promise, show the real product, and look like a category leader.
- **Desktop:**
  - Single centred column, padding-top 168px. Background `--gradient-hero`, with the StarField above the horizon.
  - Stack, top to bottom:
    1. **Pill**, 32px tall: a gold "Film" tag chip, "Meet VentaIQ, your Agentic CRM" (`heroPill`), a divider, then "Watch the film →" (`heroPillCta`), which scrolls to `#film`.
    2. 28px gap.
    3. **H1** `heroTitle` "Never lose a WhatsApp lead again." in display-1 with `--gradient-text`, `text-wrap: balance`, max-width 12.5em.
    4. 24px gap.
    5. **Sub** `heroSub` "The AI sales brain for WhatsApp — built for Indian MSMEs that close deals on chat." in lead size, `--text-muted`, max 46ch.
    6. 40px gap.
    7. **CTAs:** `bookFreeDemo` "Book a free demo" (primary lg, with →) and `seeHow` "See how it works" (secondary lg). They scroll to `#demo` and `#how`.
    8. 28px gap.
    9. **Fact row:** 14px `--text-dim`, items separated by 6px gold diamonds:
       - `heroFact1` "WhatsApp, Instagram & Messenger in one inbox"
       - `heroFact2` "Web dashboard + Android & iOS app"
       - `heroFact3` "AI replies, your team stays in control"
    10. 80px gap.
    11. **Product stage.**
- **Product stage:**
  - A BrowserFrame (dots only, no URL) at `min(1200px, 100% - 2*gutter)`, 16:9, wrapping `app-inbox.webp` through `next/image` (`preload`, `sizes="(min-width:1280px) 1200px, 92vw"`, no `quality` prop). Alt text is `altHeroApp`: "The VentaIQ web app: a shared WhatsApp inbox, Ramesh Granite's chat with AI auto-replies, and the AI panel with summary and buying signals".
  - The **Horizon** sits behind the frame, with its line at the frame's top edge plus 8%: a full-bleed 1px line, a 1400×520 bloom above it and a 30% under-glow below it.
  - The frame's bottom 22% fades into the page with `mask-image: linear-gradient(#000 78%, transparent)`.
  - The frame uses `perspective: 2000px`, `transform-origin: 50% 0`.
- **Mobile:**
  - Padding-top 112.
  - The pill wraps, with the tag chip on its own line if needed.
  - H1 at 44px. CTAs stacked full width at 52px.
  - Show only `heroFact1` and `heroFact2`, each on its own line.
  - Stage: **PhoneFrame** (240px wide) with `mobile-chat.webp` (alt `altHeroPhone`: "The VentaIQ mobile app showing the same chat with AI Assistant replies and an internal note"), rising out of the horizon.
  - Behind it, offset 56px toward the inline-end and rotated 4°, a GlowCard of `crop-ai-panel.webp` cropped to its top 520px at 180px wide. It is decorative (alt "") because the phone carries the meaning.
  - The full app image is not shipped to mobile: use `<picture>`/`sizes` so phones never download the 2400px file.
- **Motion:**
  - **On load:**

    | Time | Element | Animation |
    |---|---|---|
    | 0ms | Sky | Fades in over 600ms |
    | 150ms | Horizon line | Draws from the centre, `scaleX` 0 → 1, 1100ms `--ease-out` |
    | 150ms | Bloom | Opacity 0 → 1, `scaleY` .6 → 1, 1400ms |
    | 300ms | Pill | Reveal |
    | 380ms | H1 | `clip-path: inset(0 0 100% 0)` → `inset(0)` with translateY 24 → 0, 900ms |
    | 520ms | Sub | Reveal |
    | 600ms | CTAs | Reveal |
    | 700ms | Frame | Rises from translateY(80px) opacity 0 at `rotateX(20deg) scale(.94)`, 1200ms |
    | 1500ms | Frame | One specular **sheen** crosses it: a 100° white gradient band at 14% opacity sweeping from -120% to 120% over 1600ms |

  - **On scroll** (`@supports (animation-timeline: view())`): the frame goes from `rotateX(20deg) scale(.94)` to `rotateX(0) scale(1)` over `animation-range: entry 0% cover 45%`. Without support, the frame settles at `rotateX(6deg)` and stays static.
  - **Pointer** (fine pointers only): the frame adds `rotateY` of ±3° and `rotateX` of ±2° from the pointer, eased with a rAF lerp of 0.08. The bloom shifts ±60px on x via `--mx`.
  - **Reduced motion:** final state, flat frame, no stars twinkling.

### 3.2 Capability marquee (between the hero and Chapter I)

- **Purpose:** honest density where a logo wall would go (we have no customer logos to show).
- **Layout:** full-bleed band, 72px tall (56 on mobile), with top and bottom hairlines in `--border`.
  - At the inline-start, a fixed label `capLabel` "Inside VentaIQ" in kicker style, with a gold rule (hidden on mobile).
  - Then the scrolling track: small caps, Manrope 600, 13px, 0.16em tracking, `--text-dim`, 40px gaps, 8px gold ◆ separators.
- **Items:** `cap1` "Unified WhatsApp inbox", `cap2` "AI auto-replies", `cap3` "AI summary per chat", `cap4` "Buying signals", `cap5` "Lead fields the AI collects", `cap6` "Automatic stage moves", `cap7` "Scheduled follow-ups", `cap8` "Tasks & escalations", `cap9` "Catalog in chat", `cap10` "Call recordings", `cap11` "Broadcasts", `cap12` "Agent reports".
- **Motion:** 48s linear loop over a duplicated track (the second copy is `aria-hidden`). Pauses on hover and when anything inside has focus. Edge fade mask is 10%. In RTL the direction is reversed.
- **Reduced motion:** a static, centred, wrapping list.

### 3.3 Chapter I: Problem (`#problem`)

- **Purpose:** name the pain in the customer's own words.
- **Desktop:**
  - 12 columns. Columns 1–5 are sticky (top 120px): SectionHeader with numeral "I", `problemKicker` "The MSME reality".
  - Below it, the **pull-quote** `problemHinglish` "Raat ko enquiry aayi… subah tak competitor ne deal le li" in Instrument Serif italic, 52px, `--text`, with 96px opening quotation marks in `--gradient-gold` hanging into the margin.
  - Under the quote, a gloss for non-Hindi readers: `problemGloss` "An enquiry came in at night… by morning, a competitor had the deal." (15px, `--text-dim`).
  - Then H2 `problemTitle` "WhatsApp chaos is costing you buyers" and the lead `problemLead`.
  - Columns 7–12 hold a **ledger** of four rows (`problem1`–`problem4`). Each row has:
    - a 32px-padded block;
    - a numeral "01"–"04" in Instrument Serif italic 28px `--accent`;
    - text in body-L `--text`;
    - a 1px `--border` rule underneath.
- **Mobile:** stacked, nothing sticky. The quote is 30px with 56px quotation marks.
- **Imagery:** none on purpose. This is the typographic breath before the product.
- **Background:** faint editorial meridians, 1px vertical lines every 120px at 3% `--text`, masked to fade at the top and bottom.
- **Motion:**
  - The rows reveal in a stagger. When a row enters, its rule fills gold from the inline-start (`scaleX` 0 → 1, 900ms) and then settles to `--border`.
  - The quote reveals line by line using the same clip-path as the H1.
  - **Reduced motion:** static.

### 3.4 Chapter II: How it works (`#how`, sticky story)

- **Purpose:** walk through the Ramesh Granite night using real screens.
- **Header (centred):** numeral "II", `howKicker` "How it works", H2 `howTitle` "Connect. Nurture. Close.", lead `howLead`.
- **Desktop:**
  - Columns 1–5 are the **steps**, each a block with min-height 72vh:
    - a numeral "01"/"02"/"03" in serif italic;
    - H3 `how1Title` "Connect WhatsApp" and body `how1Body`;
    - H3 `how2Title` "AI nurtures & qualifies" and body `how2Body`;
    - H3 `how3Title` "Your team closes" and body `how3Body`.
  - A 1px vertical progress line on the inline-start fills gold as you scroll (scroll-driven; without support it jumps per active step).
  - Columns 6–12 are the **StoryStage**: `position: sticky; top: 112px; height: calc(100vh - 160px)`, radius 32, background `--stage` with a top gold light (`radial-gradient(60% 40% at 50% 0, var(--glow-1), transparent)`) and a gilded hairline. Images float inside it as GlowCards with `--shadow-frame`.
- **Stage states:**

  | Step | Image | Width | Alt key | Treatment |
  |---|---|---|---|---|
  | 1 | `crop-list.webp` | 340px | `altStepInbox` | Show the top 62% via `aspect-ratio: 640/968` and `object-position: top`, with a mask fade at the bottom |
  | 2 | `crop-chat.webp` | 520px | `altStepChat` | Lower-left |
  | 2 | `crop-ai-panel-before.webp` → `crop-ai-panel.webp` | 280px | `altStepAi` | Overlaps the upper-right. Crossfades to the "after" image at the step's 55% scroll point (or 1.4s after the step activates). A Pill above it reads `stateEarlier` "Earlier" → `stateNow` "Now" |
  | 3 | `crop-handoff-chat.webp` | 520px | `altStepHandoff` | Main image |
  | 3 | `crop-followup.webp` | 260px | `altStepFollowup` | Overlaps the lower-right |
  | 3 | `crop-toasts.webp` | 320px | n/a | Slides in from the top-end, delay 500ms |

  The alt texts are:
  - `altStepInbox`: "Conversation list with hot and warm leads, city tags and a human-requested chat"
  - `altStepChat`: "Chat where the AI answers a night enquiry for Black Galaxy slabs"
  - `altStepAi`: "AI panel for the same lead: summary, buying signals, known info and next stage"
  - `altStepHandoff`: "Next morning: an internal note assigning the lead to Priyanka"
  - `altStepFollowup`: "Next follow-up form with a planned message and a marketing material"
  - The toasts image gets alt "Follow-up scheduled successfully".
- **Activation:** an IntersectionObserver on each step with rootMargin `-45% 0px -45% 0px` sets `data-step` on the stage. Cards transition opacity, translateY(24px) and scale(.98) over 600ms `--ease-out`. The active step's H3 turns `--text` (inactive steps are `--text-dim`), and the matching word in the H2 gets a gold underline.
- **Mobile:** nothing sticky. After each step's text, its key image appears inline at full width in a GlowCard:
  - step 1: `crop-list` cropped to 560px tall;
  - step 2: `crop-ai-panel` with the before/after Pills, tap to toggle;
  - step 3: `crop-handoff-chat`.
- **Reduced motion:** no crossfade. Step 2 shows the before and after panels side by side, labelled "Earlier" and "Now".

### 3.5 Screening room (`#film`)

- **Header (centred):** `filmKicker` "The film", H2 `filmTitle` "Meet VentaIQ. Your Agentic CRM.", lead `filmLead` "One night-time WhatsApp enquiry: answered by AI, handed to the team, closed in the morning."
- **Desktop:**
  - The player is 1040px wide, 16:9, radius 24, with a gilded hairline and `--shadow-frame`.
  - Above it, a projector beam: `conic-gradient(from 180deg at 50% -10%, transparent 160deg, var(--glow-1) 180deg, transparent 200deg)` at 18% opacity.
  - The poster `ventaiq-film-poster.jpg` is a CSS background, so it is not part of the LCP.
  - The play button is 88px round glass with a 1.5px gold ring and a gold ▶ glyph. `aria-label` is `filmPlay` "Play the film (with sound)", and a visible label `filmPlayShort` "Play film" sits under it on hover or focus.
  - Clicking swaps in `<video src="/marketing/ventaiq-film-720p.mp4" poster controls autoPlay playsInline preload="none">` and moves focus to it.
- **Mobile:** full width minus 16px gutters, radius 16, 72px button.
- **Motion:** hover expands the ring to 1.15× while it fades (a 900ms pulse that repeats while hovered) and scales the poster to 1.02 over 700ms. The frame reveals with a slight scale of .97 → 1.
- **Reduced motion:** no pulse or scale.

### 3.6 Chapter III: Features bento (`#features`)

- **Header (start-aligned, columns 1–8):** numeral "III", `productKicker` "Product", H2 `featuresTitle` "Built for how MSME sales actually work", lead `featuresLead`.
- **Grid:** 12 columns, 16px gap. Every tile is a GlowCard: radius 24, padding 32 (24 on mobile), H3 plus a short lead at the top, and the visual anchored to the bottom or inline-end, bleeding off the tile edge (`overflow: hidden`).

| Tile | Desktop span | Copy | Real visual (framing) |
|---|---|---|---|
| A. AI Sales Agent | col 1–7, 2 rows (~640px) | `featAiTitle`, `featAiLead`; `featAi1`–`featAi4` as a 2×2 check list (13px) | `crop-ai-panel-before` → `crop-ai-panel` at 330px wide (half native, so sharp at 2×), on a `--stage` plate at bottom-end. Caption Pill `featAiState` "Same lead, as the AI learns more". Crossfades 1.2s after entering view and replays on hover. |
| B. Operational Inbox | col 8–12, 2 rows | `featInboxTitle`, `featInboxLead`; bullets `featInboxMulti` "Several WhatsApp numbers, one shared inbox", `featInbox2`, `featInbox3`, `featInbox4` | `crop-list.webp` at 320px wide in a 420px window with a bottom mask. On hover it pans slowly (`translateY(0 → -38%)`, 6s ease-in-out) to reveal the "Human requested" and Warm rows. |
| C. Follow-ups & Accountability | col 1–5 | `featFollowTitle`, `featFollowLead`; note `featFollowNote` "At the time you set, the AI can send the planned message with your photo or video." | `crop-followup.webp` at 400px wide, top 380px visible. `crop-toasts.webp` at 340px floats over the bottom-end corner and slides in from the inline-end on view (600ms, delay 300). |
| D. Leads & Pipeline | col 6–12 | `featLeadsTitle`, `featLeadsLead`; `featLeads1`, `featLeads2` | `crop-ai-panel.webp` cropped to "Known info → Next stage → Still to collect": a 660:390 box with the image at 100% width and `margin-top:-64.4%` (y 425–815). Above it, three stage Pills `chipNew` → `chipQualified` → `chipWon` joined by a hairline, with a 6px gold dot travelling New → Qualified (3s loop, 1s rest). This is a labelled stage diagram, not fake UI. |
| E. Catalog, Gallery & Call recordings | col 1–4 | `featCatalogTitle`, `featCatalogLead` | Sidebar crop of the **already-cached** `app-inbox.webp`, showing Broadcasts → Catalogues: a box at aspect 340/530 with the img at `width:705.9%; max-width:none; margin-top:-241.2%` (source x 0–340, y 820–1350). A 64px gold spotlight band follows the pointer's y (default: the "Photo Gallery" row). |
| F. Web + Mobile | col 5–8 | `featWebTitle`, `featWebLead` | PhoneFrame 220px with `mobile-chat.webp`, the bottom 35% clipped by the tile. On hover it lifts by translateY(-24px). |
| G. Humans stay in control | col 9–12 | `featControlTitle` "Humans stay in control", `featControlLead` "Pause the AI on any chat, hand off to a teammate, and keep internal notes private to your team." | Two stacked slivers: the "Imran Qureshi · Human requested" row of `crop-list` (aspect 640/120, `margin-top:-134.4%`) and the internal-note band of `crop-handoff-chat` (aspect 1272/150, `margin-top:-71.1%`). |

- **Image alt keys:**
  - `altFeatAi` "AI panel before and after: buying signals rise from Warm to Hot as the AI collects details"
  - `altFeatInbox` "Inbox list with hot and warm leads and a human-requested chat"
  - `altFeatFollow` "Follow-up form with a planned message, date and marketing material"
  - `altFeatToasts` "Follow-up scheduled confirmations"
  - `altFeatLeads` "Known info, next stage and details still to collect"
  - `altFeatModules` "VentaIQ menu: Broadcasts, Photo Gallery, Agent Reports, Calls, Call Report, Products & Services, Catalogues"
  - `altFeatMobile` "Mobile app chat"
  - `altFeatControl` "A human-requested chat and a private internal note"
- **Mobile:** a single column in the order A, B, D, C, G, F, E. Visuals max out at 320px tall, and pans and spotlights are disabled.
- **Motion:** tiles reveal in a stagger (70ms). On hover:
  - the gilded border rotates to face the pointer (`--angle` from `atan2`);
  - a 280px spotlight follows the pointer (`--mx`/`--my`);
  - the visual lifts by translateY(-4px) over 400ms.
- **Reduced motion:** static "after" states, no pan or spotlight.

### 3.7 Chapter IV: Night ↔ Morning (`#handoff`)

- **Header (centred):** numeral "IV", `handoffKicker` "After hours → By morning", H2 `handoffTitle` "The AI takes the night shift. Your team takes the close.", lead `handoffLead` "Drag across the same inbox: the enquiry the AI answered after hours, and the internal note that hands it to Priyanka for the morning close."
- **Desktop:**
  - A **CompareWipe** in a 1200px BrowserFrame (16:9).
  - Base layer: `app-handoff.webp` (alt `altHandoffMorning`). Top layer: `app-inbox.webp` (alt `altHandoffNight`), clipped with `clip-path: inset(0 calc(100% - var(--split)) 0 0)`.
  - The two files are pixel-aligned. The only differences are in source x 640–1877 and y 167–767: the list row, the chat's internal note and the "Assigned" field.
  - Handle: a 2px gold vertical line with a glow, and a 44px glass knob carrying ◀ ▶ glyphs.
  - Corner Pills: `handoffNight` "After hours" on the start side and `handoffMorning` "By morning" on the end side.
  - A transparent `<input type="range" min=0 max=100>` covers the frame for keyboard and touch (`aria-label` `handoffSlider` "Compare the inbox after hours and by morning"; arrow keys step 5) with `touch-action: pan-y`.
- **Motion:**
  - On first view, `--split` sweeps 50 → 22 → 78 → 50 over 2.4s `--ease-in-out`, once.
  - Behind the frame, the page horizon warms: `--glow-1` opacity follows `--split`.
  - **Reduced motion:** static at 50.
- **Mobile:** the full screenshot is unreadable at 358px. Use a two-tab segmented control instead ("After hours" | "By morning", `role="tablist"`) that crossfades `crop-chat.webp` and `crop-handoff-chat.webp` in a GlowCard.

### 3.8 Chapter V: On the floor (`#mobile`)

- **Copy:**
  - numeral "V", `mobileKicker` "On the floor";
  - H2 `mobileTitle` "Managers on the web. Agents on their phones.";
  - lead `mobileLead` "The same inbox, AI summary and internal notes in the Android and iOS app, so the morning close can happen from the showroom, the yard or the site.";
  - button `mobileAndroid` "Get it for Android" (secondary, links to `https://play.google.com/store/apps/details?id=com.aicrm.aicrm_mobile`, new tab);
  - `featWeb3` "Works where MSME teams already live — on phones" as a small note.
- **Desktop:** text in columns 1–5, vertically centred. Columns 7–12 hold two PhoneFrames at 300px: `mobile-inbox.webp` (alt `altMobileInbox` "Mobile inbox: Priyanka's open chats") and `mobile-chat.webp` (alt `altMobileChat` "Mobile chat with AI Assistant replies and an internal note"). They overlap by 64px and are fanned at -6° and +6°, standing on a **horizon plinth** (gold line with an elliptical under-glow).
- **Mobile:** text first, then the phones side by side at 46% width each with a 12px overlap, fanned ±4°.
- **Motion:** in view, the phones rise 40px and fan from 0° to ±6° over 1000ms `--ease-out`, with the second phone delayed 120ms. Pointer parallax is ±8px. **Reduced motion:** static and fanned.

### 3.9 Why MSMEs and Industries (`#why`)

- **Desktop:**
  - Columns 1–6: kicker `whyKicker` "Why MSMEs", H2 `whyTitle`, then `whyLeadControl` "Humans stay in control: pause AI, assign agents, leave internal notes. VentaIQ takes the first reply and the follow-ups, so your people spend their day closing." and `whyLead2`.
  - Columns 8–12: a GlowCard titled "At a glance" (`glanceTitle`) listing `one1`–`one6` with 16px gold check glyphs and hairline separators.
  - **Do not render** `whyLead1` or `one7`. Both contain ROI-style claims.
- **Industries** (full width below, 96px gap):
  - Small centred kicker `industriesKicker` and H3-sized `industriesTitle`.
  - Then `ind1`–`ind6` as one centred typographic line that wraps: Sora 600, 40px (24px on mobile), `--text-muted`, separated by gold ◆.
  - In Black Galaxy, a dense patch of gold flecks sits behind this band.
- **Motion:** on hover, an industry word switches to `--gradient-gold` (200ms). Words reveal in a 50ms stagger.

### 3.10 Pricing (`#pricing`)

- **Header (centred):** `pricingKicker`, H2 `pricingTitle` "Simple plans for growing teams", lead `pricingLeadQuote` "No price list here: every plan is quoted for your team's size and setup." The old `pricingLead` is retired.
- **Desktop:** three equal cards with a 24px gap. Each card has:
  - the name (`planStarter`/`planGrowth`/`planTeam`, Sora 600 26px);
  - the tag (`…Tag`, `--text-muted`);
  - a hairline;
  - bullets with gold checks (`planStarter1`–`3`, `planGrowth1`–`4`, `planTeam1`–`3`);
  - a CTA `talkToUs` "Talk to us", pinned to the bottom of the card.
- **Growth card:** a 1px **animated** gilded border (the conic `--angle` rotates continuously over 8s), a top gold glow, and the primary CTA. The other two use the secondary CTA. There is no "most popular" badge, because we have no data to support it.
- **Mobile:** stacked, with Growth in the middle.
- **Reduced motion:** the Growth border is a static gold gradient.

### 3.11 FAQ (`#faq`)

- **Desktop:**
  - Columns 1–4 are sticky: `faqKicker`, H2 `faqTitle` "Questions MSME owners ask", then a small GlowCard with `faqMoreTitle` "Still deciding?", `faqMoreBody` "Ask us anything on WhatsApp." and a WhatsApp button `whatsappUs`.
  - Columns 6–12 hold five `<details>`, `faq1Q`/`faq1A` through `faq5Q`/`faq5A`, with the first open.
- **Details styling:** summary in Sora 500 20px with 24px block padding and a hairline. The icon is two 1.5px gold bars, and the vertical bar rotates 90° on open (300ms). The answer is `--text-muted`, max 62ch.
- **Motion:** where `::details-content` with `interpolate-size: allow-keywords` is supported, the height transitions over 350ms. Otherwise it opens instantly.
- **Mobile:** stacked, with the "Still deciding?" card after the list.

### 3.12 Demo (`#demo`)

- **Desktop:** a full-width glass panel inside the container: radius 32, gilded hairline, `--surface` at 70%, with a gold light from the top-start corner.
  - Columns 1–5:
    - `demoKicker` "Book a demo";
    - `demoHinglish` "Free demo · apni WhatsApp sales dikhao" in Instrument Serif italic 24px `--accent`;
    - H2 `demoTitle` "See VentaIQ on your WhatsApp flow";
    - `demoLead`;
    - "In your walkthrough" (`demoSeeTitle`) with `demoSee1` "Your WhatsApp enquiries in one inbox", `demoSee2` "AI replies and the AI summary on a real chat", `demoSee3` "Leads, stages and follow-ups for your team".
  - Columns 7–12: the form.
- **Form:**
  - **Visible labels**, reusing `phName`, `phBusiness`, `phWhatsapp`, `phCity`, `phNote` as `<label>` text. Placeholders are removed.
  - `autocomplete`: name / organization / tel / address-level2.
  - Inputs are 52px tall, radius 12, `--surface-2`, 1px `--border`. Focus: `--focus` 2px ring plus a 6px `--glow-1` halo.
  - Submit: `bookFreeDemo` (primary lg, full width). Note: `demoNote`.
- **Thanks state:** replaces the form with a gold check and `demoThanksWa` "Thank you! For the quickest reply, message us on WhatsApp now.", plus a WhatsApp button `whatsappUs`. Focus moves to the heading. The old `demoThanks` contains a developer note and is retired.
- **Mobile:** stacked; the panel radius drops to 24.

### 3.13 Final CTA: Sunrise

- **Layout:** full-bleed, min-height 88vh, content centred.
- **Background:**
  - The sky goes from `--bg` to `--bg-elevated`.
  - At the bottom, a **rising sun**: `radial-gradient(60% 55% at 50% 100%, var(--glow-1), color-mix(in oklab, var(--accent) 18%, transparent) 40%, transparent 70%)`.
  - The horizon line sits at 82% of the section height.
- **Copy and elements:**
  - The mark (96px) with a 40px gold bloom;
  - `finalHinglish` "Abhi start karo — leads wait nahi karti" (serif italic 26px `--accent`);
  - H2 `finalTitle` "From first WhatsApp message to closed deal" (display-2, `--gradient-text`);
  - `finalSub`;
  - CTAs: `bookFreeDemo` (primary lg), `whatsappUs` (WhatsApp button), `loginApp` (ghost → `/login`).
- **Motion:**
  - Scroll-driven (`view()`, entry 0% → cover 60%): the horizon rises from 100% to 82%, the sun scales from .8 to 1 and its opacity goes from .4 to 1.
  - Fallback: the IntersectionObserver adds `.is-in`, which plays a 1600ms transition.
  - **Reduced motion:** final state.

### 3.14 Footer

- **Layout:** four columns in a grid of 2fr / 1fr / 1fr / 1fr (two columns on mobile).
  - **Brand:** mark plus wordmark, `footerTag`, "© {year} VentaIQ".
  - **Product** (`footerProduct`): `navFeatures`, `navHow`, `navPricing`, `login`.
  - **Company** (`footerCompany`): `footerContact`, `whatsappShort` "WhatsApp", `footerPrivacy` → `/privacy`.
  - **App** (`footerApp` "Mobile app"): `footerAndroid` "Android app" → Play Store.
- **Watermark:** a giant "VentaIQ" (Sora 700, `font-size: 21vw`, -0.05em) along the bottom, filled with `linear-gradient(180deg, color-mix(in oklab, var(--text) 9%, transparent), transparent 80%)`, `aria-hidden`, half clipped by the bottom edge. The "IQ" is gold at 14%.
- **Mobile:** add 96px bottom padding so the sticky bar never covers the links.

### 3.15 Mobile sticky bar (under 768px)

- **Layout:** fixed to the bottom, padding `12px 16px calc(12px + env(safe-area-inset-bottom))`, glass (`--bg-elevated` at 78% with `blur(16px)`), top hairline in `--border-strong` at 50%.
- **Buttons:** `stickyDemo` "Book demo" (primary, 48px, flex 1.4) and `whatsappShort` "WhatsApp" (WhatsApp button, 48px, flex 1). `aria-label` is `stickyLabel` "Quick actions".
- **Behaviour:** hidden (`translateY(110%)`) while the hero CTAs are visible. It slides in (320ms `--ease-out`) once they leave the viewport and hides again while `#demo` or the Sunrise section is in view. **Reduced motion:** it appears and disappears without sliding.

### 3.16 Copy keys: summary

- **Reused:** every key cited above.
- **New** (add to `en` and `hi`): `skipToContent`, `menuOpen`, `menuClose`, `themeLabel`, `themeChange`, `themeSovereign`, `themeSovereignDesc`, `themeGalaxy`, `themeGalaxyDesc`, `themeIndigo`, `themeIndigoDesc`, `themeStatuario`, `themeStatuarioDesc`, `heroPill`, `heroPillCta`, `heroFact1`–`3`, `capLabel`, `cap1`–`cap12`, `problemGloss`, `stateEarlier`, `stateNow`, `filmKicker`, `filmTitle`, `filmLead`, `filmPlay`, `filmPlayShort`, `featAiState`, `featInboxMulti`, `featFollowNote`, `featControlTitle`, `featControlLead`, `handoffKicker`, `handoffTitle`, `handoffLead`, `handoffNight`, `handoffMorning`, `handoffSlider`, `mobileKicker`, `mobileTitle`, `mobileLead`, `mobileAndroid`, `whyLeadControl`, `glanceTitle`, `pricingLeadQuote`, `faqMoreTitle`, `faqMoreBody`, `demoSeeTitle`, `demoSee1`–`3`, `demoThanksWa`, `footerApp`, `footerAndroid`, `whatsappShort`, `stickyLabel`, and all `alt*` keys.
- **Retired from render:** `proof*`, `quote1`–`3`, `cite1`–`3`, `onepagerTitle`, `onepagerLead`, `one7`, `whyLead1`, `pricingLead`, `demoThanks`, `featInbox1`, and `mock*`.

---

## 4. Visual primitives

| Primitive | Spec |
|---|---|
| **GlowCard** | Background `color-mix(in oklab, var(--surface) 72%, transparent)`, radius 24, `--shadow-2`. A `::before` 1px border uses `padding:1px; mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); mask-composite: exclude` and two backgrounds: base `linear-gradient(180deg, var(--border-strong) 0%, var(--border) 30%, var(--border) 100%)` (lit top edge), plus `conic-gradient(from var(--angle), transparent 0 300deg, var(--accent) 330deg, transparent 360deg)` at opacity 0, which goes to 1 on hover (300ms). `@property --angle {syntax:'<angle>'; inherits:false; initial-value:0deg}`. `::after` spotlight: `radial-gradient(280px circle at var(--mx) var(--my), color-mix(in oklab, var(--accent) 10%, transparent), transparent 70%)`, fine pointers only. |
| **SectionHeader** | Row: chapter numeral (Instrument Serif italic 20px `--accent`), 32px × 1px gold rule, kicker (12px, 600, uppercase, 0.18em, `--text-muted`). Then 20px gap, h2, 20px gap, lead (max 60ch). Variants: `align="start" \| "center"`, `numeral?`. |
| **Pill** | 32px tall, padding-inline 12px, radius 999, `--surface` at 60%, gilded hairline, 13px `--text`. Optional leading tag chip (20px tall, `--accent-fill`, `--accent-ink`, 11px 700 uppercase). |
| **Button** | Radius 999, Manrope 600, sizes sm 36px / 14px, md 44px / 15px, lg 52px / 16px, padding-inline 18/20/24. **Primary:** `--accent-fill`, `--accent-ink`, `inset 0 1px 0 rgba(255,255,255,.5), inset 0 -1px 0 rgba(0,0,0,.18)`, `--shadow-gold`; hover translateY(-1px) plus a sheen `::after` sweep (700ms) and the → glyph moving 3px toward the inline-end; active scale(.98). **Secondary:** background `rgba(255,255,255,.04)` (Statuario: `rgba(10,20,48,.04)`), 1px `--border`, `--text`; hover border `--border-strong`. **Ghost:** `--text-muted` → `--text`, with a 1px gold underline growing from the inline-start. **WhatsApp:** `--wa` with `--wa-ink`. Minimum hit area 44×44. |
| **Horizon** | Absolutely positioned and `aria-hidden`. Four layers: sky (`--gradient-hero`); bloom (ellipse 140% × 520px, `radial-gradient(closest-side, var(--glow-1), transparent)`, no `filter`); line (1px, full-bleed, `linear-gradient(90deg, transparent, var(--accent) 30%, #FFF6D6 50%, var(--accent) 70%, transparent)` plus `box-shadow: 0 0 24px 2px var(--glow-1)`); under-glow at 30%. Props: `top`, `intensity`. In Indigo, the line uses `--accent` with a `--accent-2` core. |
| **StarField** | Three CSS layers of tiled `radial-gradient(1px 1px at x y, var(--flecks), transparent)` dots (tiles of 240, 360 and 520px; 12, 8 and 5 dots per tile; opacity .5, .35, .25). Layers 2 and 3 twinkle (opacity keyframes, 7s and 9s, offset). Masked to the area above the horizon. Off in Statuario. In Black Galaxy it extends page-wide at 25%. Twinkle pauses via `animation-play-state` when off-screen. |
| **Grain** | Fixed `.mkt::before` with an inline SVG `feTurbulence` (baseFrequency .85, 2 octaves, 160×160 tile, under 1KB data URI), `opacity: var(--grain-opacity)`, **no** blend mode, `pointer-events:none`, z 1. Disabled under `(pointer: coarse)`. |
| **Marquee** | A flex track duplicated once (the copy is `aria-hidden`), animated with `translateX(-50%)`, 48s linear infinite; mask fades at the edges; pauses on `:hover` and `:focus-within`; reversed in RTL. |
| **BrowserFrame** | Radius 20 (14 on mobile), `--stage` background, a 36px top bar with three 10px dots (`--text-dim` at 35%), the image below it. Gold top-edge hairline: `linear-gradient(90deg, transparent, var(--accent) 50%, transparent)` at 60%. `--shadow-frame`. In Statuario it adds a 12px `--stage` bezel. |
| **PhoneFrame** | Aspect 900:1949. 10px bezel `#0B0D14`, outer radius 44 / inner 34, outer ring `rgba(255,255,255,.12)`, 2px side-button nubs (pseudo-elements), elliptical contact shadow below (`radial-gradient` at 40%). No drawn notch, because the screenshots already include their header. |
| **BentoGrid / BentoTile** | 12-column grid with a 16px gap. A tile is a GlowCard with `display:grid; grid-template-rows:auto 1fr` and a visual slot (`align-self:end`) that may use negative margins to bleed past the padding. Each tile needs `min-width:0`. |
| **StoryStage** | A sticky `--stage` panel, radius 32, with a top gold light. Children are absolutely positioned GlowCards keyed by `data-step`. |
| **CompareWipe** | Two stacked `next/image` fills, a clip-path driven by `--split`, a gold handle, and a range input overlay. Arrow keys step 5; Home and End jump to 0 and 100. |
| **CropImg** | `<div style="aspect-ratio:W/H; overflow:hidden">` containing an img with `width:X%; max-width:none; margin-top:-Y%`. **All crop constants live in one file** (`marketing/crops.ts`). |
| **ThemeSwitcher, Reveal** | See §2.6. Reveal is a wrapper that adds `.is-in` from an IntersectionObserver (once) and sets `--i` for the stagger. |
| **Hooks** | `useInView(ref, opts)`; `usePointerVars(ref)` (writes `--mx`, `--my` and `--angle` through one rAF, only on `(hover:hover) and (pointer:fine)`); `usePrefersReducedMotion()`; `useLandingTheme()` (same API shape as `useLandingI18n`); `useActiveSection(ids)`. |

---

## 5. Tokens

### 5.1 Typography

Fonts:

- Display: **Sora** 500/600/700. Drop 800.
- Body: **Manrope** 400/500/600.
- Editorial: **Instrument Serif** italic 400. This is the one font addition. It is a Google Font, not an npm dependency.

Prefer `next/font/google` (built into Next, self-hosts, no layout shift), applied as CSS variables on `.mkt` only. Otherwise, keep the CSS `@import` but add `Instrument+Serif:ital@1`.

| Token | Desktop (≥1280) | Mobile (390) | Clamp | Line height / tracking / weight |
|---|---|---|---|---|
| display-1 (H1) | 96px | 44px | `clamp(2.75rem, 1.1rem + 5.6vw, 6rem)` | 0.98 / -0.045em / 600 (mobile 1.04, -0.035em) |
| display-2 (final) | 80px | 40px | `clamp(2.5rem, 1.2rem + 4.4vw, 5rem)` | 1.0 / -0.04em / 600 |
| h2 | 60px | 34px | `clamp(2.125rem, 1.2rem + 3vw, 3.75rem)` | 1.04 / -0.035em / 600 |
| h3 (tiles, steps) | 26px | 21px | `clamp(1.3125rem, 1.1rem + .6vw, 1.625rem)` | 1.2 / -0.02em / 600 |
| quote (serif italic) | 52px | 30px | `clamp(1.875rem, 1rem + 2.8vw, 3.25rem)` | 1.1 / -0.01em / 400 |
| lead | 20px | 17px | `clamp(1.0625rem, 1rem + .3vw, 1.25rem)` | 1.55 / 0 / 400, `--text-muted` |
| body | 16px | 16px | n/a | 1.65 / 0 / 400 |
| small | 14px | 14px | n/a | 1.5 / 0 / 500 |
| kicker | 12px | 12px | n/a | 1.2 / 0.18em uppercase / 600 |
| numeral | 28px | 22px | n/a | serif italic, `--accent` |

Add `font-feature-settings: "ss01","cv11"` on Sora for the cleaner "a" if available, `text-wrap: balance` on h1, h2 and h3, and `text-wrap: pretty` on leads.

### 5.2 Spacing, radii, shadows, z-index

- **Spacing** (4px base): `--s-1:4 --s-2:8 --s-3:12 --s-4:16 --s-5:24 --s-6:32 --s-7:48 --s-8:64 --s-9:96 --s-10:128 --s-11:168`. Header-to-content gap is 64px desktop and 40px mobile.
- **Radii:** chips 6, inputs 12, small cards 16, frames 20, cards and bento 24, stage and panels 32, pills and buttons 999.
- **Shadows (dark themes):**
  - `--shadow-1: inset 0 1px 0 rgba(255,255,255,.04), 0 1px 2px rgba(0,0,0,.4)`
  - `--shadow-2: 0 12px 32px -12px rgba(0,0,0,.6), 0 2px 6px rgba(0,0,0,.3)`
  - `--shadow-3: 0 24px 64px -16px rgba(0,0,0,.7)`
  - `--shadow-frame: 0 40px 120px -30px rgba(0,0,0,.85), 0 0 0 1px rgba(255,255,255,.06), 0 -24px 80px -40px var(--glow-1)`
  - `--shadow-gold: 0 0 0 1px rgba(240,215,140,.35), 0 8px 32px -8px rgba(212,175,55,.45)`
- **Shadows (Statuario):** same geometry using `rgba(10,20,48,.08–.18)`. The frame shadow is `0 40px 100px -30px rgba(10,20,48,.35)`.
- **z-index:** backgrounds 0, grain 1, content 2, sticky stage 5, nav 40, sticky bar 45, menu 60, popover 70, skip link 100.

### 5.3 Motion

- **Easings:**
  - `--ease-out: cubic-bezier(.16,1,.3,1)`: the luxe settle, used for nearly everything.
  - `--ease-in-out: cubic-bezier(.65,0,.35,1)`: for the wipe and theme reveal.
  - `--ease-standard: cubic-bezier(.2,0,0,1)`: for hover and colour changes.
- **Durations:**

  | Token | Value | Used for |
  |---|---|---|
  | `--dur-xs` | 120ms | Colour |
  | `--dur-s` | 200ms | Buttons |
  | `--dur-m` | 400ms | Cards, theme fade |
  | `--dur-l` | 700ms | Reveals, sheen |
  | `--dur-xl` | 1200ms | Hero frame |
  | `--dur-xxl` | 1800ms | Horizon, sunrise |
  | `--stagger` | 70ms | Reveal stagger |

  Loops: marquee 48s, twinkle 7s and 9s, Growth border 8s, stage-dot 4s.
- **Rules:**
  - Animate only `transform`, `opacity`, `clip-path` and custom properties. Never `box-shadow`, `filter` or layout properties.
  - Nothing bounces.
  - At most one ambient loop is visible per viewport.

---

## 6. Performance, accessibility, RTL and risks

### Performance

- **Above the fold:**
  - The LCP is the H1 text or `app-inbox.webp`.
  - Preload only the hero image, via `next/image` with `preload`, explicit `sizes`, and no `quality` prop (the Next 16 allowlist is `[75]`).
  - Budget: 300KB of images above the fold on desktop and 150KB on mobile, where the mobile hero ships `mobile-chat` and the AI panel instead of the 2400px app image.
- **Everything else:**
  - Everything else uses `loading="lazy" decoding="async"`.
  - The film is `preload="none"` and mounts only on click, with the poster as a CSS background.
  - The E-tile sidebar crop reuses the cached hero file on desktop. On mobile, let it lazy-load or swap in a smaller pre-made crop.
- **Paint cost:**
  - No `filter: blur()` on large layers; glows are gradients.
  - At most three `backdrop-filter` surfaces exist at once (nav, popover or menu, sticky bar).
  - Grain has no blend mode and is off on coarse pointers.
  - Off-screen loops are paused with IntersectionObserver.
  - Use `content-visibility:auto; contain-intrinsic-size:auto 1200px` on sections after Chapter II. Never use it on ancestors of sticky elements or anchor targets above the fold.
- **Scripts and fonts:**
  - One shared rAF scheduler for pointer effects, idle when no pointer is over a target.
  - Fonts: 7 files maximum. `display: swap` or `next/font` with size-adjusted fallbacks.

### Accessibility

- **Structure:**
  - Landmarks: header, nav (`aria-label="Primary"`), main, footer.
  - One h1, then an h2 per section and h3 per tile or step.
  - Each section uses `aria-labelledby`. Decorative layers are `aria-hidden`.
- **Focus:** `outline: 2px solid var(--focus); outline-offset: 3px; box-shadow: 0 0 0 6px color-mix(in oklab, var(--focus) 25%, transparent)` on every interactive element in every theme.
- **Contrast:** at least 4.5:1 for all text tokens (see §2.5).
- **Interactive components:**
  - Theme radiogroup, menu dialog (focus trap, Escape) and segmented tablist all have full keyboard support.
  - The CompareWipe is a native range input.
  - The video has native controls, and the play button labels sound up front. Add a captions track or a one-line transcript before launch, because the film has audio.
  - The marquee pauses on focus.
- **Form:** visible labels, `aria-live="polite"` on the thanks message, and `inputMode="tel"` kept.
- **Motion and forced colours:**
  - `prefers-reduced-motion`: final states throughout (see each section).
  - `@media (forced-colors: active)`: gradient text falls back to `color: CanvasText` with `background: none`, gilded borders fall back to `1px solid CanvasText`, and glows are hidden.

### RTL (`ar`, `.mkt--rtl` with `dir="rtl"`)

- **Layout:**
  - Use logical properties only (`margin-inline`, `inset-inline-start`, `padding-inline`, `border-inline-start`).
  - Mirror grid placements with `grid-column` spans; no physical offsets.
- **Mirror:**
  - → glyphs (`scaleX(-1)`).
  - Marquee direction.
  - The StoryStage progress line and the ledger rule fill origin (now right).
  - Fan angles.
  - Hero pointer-tilt sign.
  - The CompareWipe: "After hours" sits on the start (right) side, so clip from the inline-start.
- **Do not mirror:** the screenshots or the film. They are LTR product UIs and the real artefacts.
- **Typography:**
  - Set `letter-spacing: 0` for all `.mkt--rtl` headings and kickers. Negative or positive tracking breaks Arabic letter joining.
  - Drop `text-transform: uppercase`.
  - Sora, Manrope and Instrument Serif have no Arabic, so define `--font-display-ar: "Noto Kufi Arabic", "Geeza Pro", "Segoe UI", system-ui` (system or optional Google font) and raise heading line-height to 1.25.
- **Same treatment for other scripts:** apply the same reset under `:lang(hi)` (Devanagari matras clip at a 0.98 line height) and `:lang(zh)`.

### The 5 biggest risks with CSS + React only

1. **Sticky breaks under `.mkt { overflow-x: hidden }`.** The current root style makes `.mkt` a scroll container, so `position: sticky` on the nav, StoryStage, Problem column and FAQ column stops working. Fix: switch to `overflow-x: clip` (Safari 16+), and audit every ancestor of a sticky element for `overflow`, `contain` or `content-visibility`.
2. **Theme flash and hydration.** The page is a `'use client'` component that reads localStorage after mount, so non-default themes flash Sovereign first. Fix: render a tiny inline pre-paint `<script>` in `page.tsx` that sets `html[data-mkt-theme]` from `ventaiq.landing-theme` (inside try/catch), and key the CSS on that attribute. Check `node_modules/next/dist/docs/` for the current inline-script guidance. Guard `startViewTransition`, and remove the attribute on unmount so the Mantine dashboard is untouched.
3. **GPU and paint budget on low-end Android, the actual audience.** Stacked gradients, backdrop blur, grain, sticky plus scroll-driven transforms and 2400px decodes can drop frames on ₹10k phones. Mitigation: the coarse-pointer budget above (no grain, no pointer effects, no pans, no twinkle), mobile-specific hero assets, and testing at 4× CPU throttle on a mid-range device. Ship scroll-driven animation only inside `@supports`; Firefox and older Safari get the IntersectionObserver fallbacks.
4. **i18n typography in a luxe layout.** Tight tracking, gradient-clipped text (which clips ascenders and matras; add `padding-block: .08em`) and fixed bento heights all assume short English. Russian, Polish, Italian and French strings run 30–40% longer, Hindi needs taller line boxes, and Arabic needs no tracking. Mitigation: no fixed text heights, `min-width:0` and `hyphens:auto` in tiles, buttons that wrap rather than overflow, the `:lang()` overrides, and a QA pass in `ru`, `hi` and `ar` at 390px. Also, `marketing.css` is shared with the legal pages (`.mkt-legal-*`), so keep those selectors working.
5. **Fragile screenshot framing.** Percentage crops (sidebar, list row, AI-panel region, internal note) and the pixel-aligned CompareWipe silently break if the assets are re-rendered, and dark screenshots on Statuario look wrong without the stage bezel. Mitigation: keep the crop constants in one file and document their source coordinates. Better still, generate dedicated crops with the existing `marketing/site-redesign/tools/make_assets.py` (no new dependencies). Add a visual QA check that `app-inbox` and `app-handoff` still differ only in x 640–1877 and y 167–767, and always place screenshots on `--stage`.
