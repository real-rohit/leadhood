# VentaIQ homepage: final build spec ("Gold Hour")

> **Status: FINAL. This file is the single source of truth for the build.** If it conflicts with
> `directions/*.md`, this file wins. If it conflicts with `BRIEF.md` (honest claims, real screenshots
> only, no new npm deps, i18n/RTL, Next 16 rules), the BRIEF wins; tell the design lead.
>
> **Build order:** U0 Foundation (one owner) lands first, with stub sections, and must compile.
> Then units U1–U6 work in parallel. Each touches **only its own files** (§4). Changes to shared
> files go through the U0 owner.

---

## 0. Hard rules (read before anything else)

1. **Honest claims only.**
   - No customer counts, ROI, ratings, logos, testimonials, awards, prices, or "Recommended" / "Most popular" badges.
   - No clock times or status numbers in page copy. "10:14 PM", "8:02 AM", "Hot · 72" and "Warm · 45" appear *only inside screenshots*. Copy says "after hours", "by morning".
   - Do not say the deal was *closed*. Say the chat was *handed to Priyanka for the morning close*.
   - Instagram/Messenger is always the hedged wording "Ready for Instagram & Messenger too".
2. **Real product pixels only.** Every UI pixel comes from `frontend/public/marketing/*.webp`.
   - No drawn dashboards, no fake browser chrome or URL bars, no traffic-light dots.
   - Diagrams, such as the stage pills in §4.4 tile D, must look like diagrams, not UI.
   - The composer's vendor label in the full-app screenshots must never be visible. It reads "DoubleTick · Sales floor (connected)" and sits about 90% down the image. Use masks or crops (§3.5).
3. **No new npm dependencies.** Allowed: React 19, Next 16 built-ins (`next/image`, `next/font/google`, `next/link`), `@tabler/icons-react` (named imports), CSS.
4. **Every visible string goes through `t()`**, including aria-labels and alt text. The only exceptions:
   - the brand word "VentaIQ" and the wordmark;
   - "©" and the year;
   - decorative ordinals ("01"…"04");
   - separators such as "·", "◆" and arrows.
5. **Next 16 image rules.**
   - Never use `priority` (deprecated). Never use `preload` on the hero, because the LCP image differs by viewport (`node_modules/next/dist/docs/01-app/03-api-reference/02-components/image.md` §preload).
   - The hero uses `getImageProps` art direction in one `<picture>`, with `loading="eager"` and `fetchPriority="high"` on its single `<img>`.
   - Never pass `quality` (the allowlist is `[75]`; omit it).
   - Plain `<img>` needs `// eslint-disable-next-line @next/next/no-img-element`.
6. **Scope.**
   - All CSS lives under `.mkt`. The only exceptions are the view-transition rule keyed on `:root[data-mkt-vt]` and the legacy privacy selectors (§3.3.12).
   - Every section uses its own class prefix (§4) and its own `@keyframes`/`@property` prefix.
   - Section CSS **never** contains `[data-theme=…]` selectors. Themes act through tokens only.
7. **Content works without JS.** Hidden reveal states apply only under `.mkt[data-js]`. The H1 is fully visible at first paint, because it is the LCP element.
8. **Motion budget.**
   - Animate `transform`, `opacity` and `clip-path` only, plus registered custom properties that drive those.
   - Never animate `filter`, `box-shadow`, `inset` or layout properties.
   - No `filter: blur()` anywhere.
   - At most **one ambient loop per viewport** (map in Appendix A). Every loop pauses off-screen.
   - Everything honours `.mkt[data-motion="reduce"]`. That attribute is set from `prefers-reduced-motion` or from the user's manual "Reduce motion" switch.
9. **Never mirror product imagery or the film in RTL.** Every screenshot container gets `dir="ltr"`.

---

## 1. Decision

### 1.1 Winner

**B "Gold Hour" (brand-luxe navy and gold) is the base.** It had the highest combined score across both
judges (B 114.5, A 112.5, C 108), and it is the only direction that looks *owned* by VentaIQ: the navy and
gold of the mark, the launch film and the poster.

B's weakest point was "least Huly". To fix that, we graft **A's hero money shot** onto it:
1. A vertical indigo **night beam** falls onto the real, tilted `app-inbox`.
2. Where it lands, it meets B's **gold dawn horizon**, and an impact flare forms.

Night beam plus dawn horizon becomes one image, and it is the whole story of the page.

**Concept, one line:** *One night, one lead: from the after-hours enquiry to the morning hand-off,
told only with real VentaIQ screens, on a navy sky that warms to gold.*

### 1.2 Signature moves

1. **Beam meets Horizon (hero).**
   - A 2px indigo beam with a soft halo falls onto the top edge of the real `app-inbox.webp`. The screenshot is tilted back 14° and flattens as you scroll.
   - A full-bleed 1px gold horizon line runs behind the shot's top edge. Where beam and horizon meet, an impact flare blooms.
   - The horizon returns as the phone plinth (On the floor) and as the rising sun (Finale).
2. **The Night Shift (sticky story).** One real conversation in four chapters, with real pixels revealed in order:
   - the chat bubbles appear one at a time through a `clip-path` mask over a single image;
   - a gold **signal thread** runs from "Polished finish. Site is in Jaipur." to *Known info*;
   - the follow-up is planned, with toasts.
   - It ends in a full-width **Night ↔ Morning compare wipe** over the pixel-aligned `app-inbox` / `app-handoff`.
3. **Hairlines that catch light.**
   - Card borders are neutral 1px gradients at rest.
   - On hover, a gold edge highlight and a soft spotlight follow the pointer.
   - Only the featured plan has a rotating conic border.
4. **A bento you can work.** "Watch the AI learn" is a user-controlled toggle between two real panel captures, with annotation rings. Inbox pans on hover, toasts drop in, and the stage dot moves New → Qualified.
5. **Stone-named themes.** Sovereign (default), Black Galaxy, Indigo Hour and Statuario. Black Galaxy and Statuario are the stones in the demo screenshots. Switching themes plays a circular reveal from the theme orb.
6. **Screening room with house lights.** The 18-second film is click-to-load. It has seek chips using the film's own on-screen lines, and the page dims while it plays.

### 1.3 Grafts (from where → where)

| Graft | From | Lands in |
|---|---|---|
| Vertical beam + impact flare onto the tilted real shot; scroll-flatten inside `@supports`; H1 visible at frame 0 | A §3.2 | Hero (§4.2) |
| Hero callouts at measured hotspots (61,28.4 / 82,53.8 / 79.6,70.5); never label the number | A §3.2 | Hero |
| `--reveal` clip-path steps over `crop-chat` (31→49→61→79%) | A §3.6 | Story ch1–2 |
| Internal-note spotlight rect (x6 y75.5 w88.5 h12.3) | A §3.6 | Story mobile "By morning", bento F |
| Ping on Sharma Tiles' real unread badge (93%, 31.9%) | A §3.7 | Bento B |
| Reduce-motion switch in the theme panel; theme tiles drawn in each theme's own tokens | A §2.4 | Theme switcher |
| Crop primitive (absolute img, no `object-view-box`), seeded box-shadow StarField, `.mkt[data-js]` reveal gating | A §4 | Foundation |
| Copy housekeeping (retire ROI, vendor, unverified, developer-note keys) | A §6 | §3.10 |
| Gold signal thread (from the film poster) | C §1 | Story ch3 (used once) |
| RealBadge "Real product screens · demo workspace" | C §4 | Hero frame, compare wipe |
| Native `popover` + fieldset of native radios for the theme panel | C §2.4 | Theme switcher |
| Theme-invariant `--mkt-stage*` tokens for every screenshot plate | C §2.1 | Foundation |
| Thanks state → "Send on WhatsApp" with a prefilled template | C §3.11 | Demo |
| User-controlled before/after toggle with annotation rings | C §3.6 B1 | Bento A |
| Film seek chips (README timings) + house lights | C §3.7 | Film |
| Sticky story only at ≥1100px wide **and** ≥700px tall; discrete chapter states; `svh` | C §6 | Story |
| `overflow-x: clip` root; forced-colors; `padding-block` on gradient text; one ambient loop per viewport | B §6 / §5.3 | Foundation |
| Night ↔ Morning compare wipe (native range input; mobile tablist fallback) | B §3.7 | Story finale |
| Capability marquee as the honest logo-wall stand-in | B §3.2 | Under the hero |
| Hinglish line as an editorial moment + English gloss | B §3.3 | Problem |
| All crop constants in one file; dedicated crops from `make_assets.py` | B §4 / judge 2 | `crops.ts`, §3.11 |

### 1.4 Rejected on purpose

- The literal Huly planet with a starfield and shooting star (A). We keep one curved planet rim only in the Finale.
- Roman-numeral chapters and gold on every edge (B). Gold is reserved for the primary CTA, "IQ", the horizon, and hover or active states.
- The 14-second hero cue-sheet engine and camera rigs (C): too fragile.
- Fake browser dots (B).
- C's "Recommended" badge.
- Telling the night story more than once in depth. It lives in the Story, and the film is the encore.

---

## 2. Theme system

### 2.1 Mechanics (single source of truth: `data-theme` on the `.mkt` root)

**Attribute.**
- `<div class="mkt" data-theme="sovereign|galaxy|indigo|statuario">`.
- CSS keys tokens on `.mkt[data-theme="…"]`. The bare `.mkt` selector carries the Sovereign defaults, so the page is correct with no attribute and no JS.
- **React never renders `data-theme`, `data-motion` or `data-js` as props.** They are written imperatively, so React never overwrites them. The `.mkt` root has `suppressHydrationWarning`.

**Pre-paint boot (no flash, no React warnings).**
- The first child of `.mkt` is `<div hidden dangerouslySetInnerHTML={{ __html: MKT_BOOT_SCRIPT }} />`.
- In SSR HTML, that inline `<script>` runs while the document is still parsing, before the hero paints. It reads storage and sets `data-theme` and `data-motion` on its grandparent, the `.mkt` root.
- On client-side navigation the script is inserted via `innerHTML` and is therefore inert. React also does not warn, unlike a JSX `<script>`. In that case `useLandingTheme` re-applies storage in `useLayoutEffect`, which runs before paint.
- Exact script: `config.ts`, §3.4.

**Storage.**
- `localStorage['ventaiq.landing-theme']`: one of the four ids; anything else is ignored.
- `localStorage['ventaiq.landing-motion']`: `'reduce'` or absent.
- Every read and write is wrapped in try/catch.

**No leaks.** Nothing is written to `<html>` except the temporary `data-mkt-vt` during a view transition. `/login`, `/privacy` and the dashboard never see theme state.

**Switching** (`useLandingTheme().setTheme(next, originEl)`):
1. Write storage.
2. If `document.startViewTransition` exists **and** motion is not reduced:
   - set `document.documentElement.dataset.mktVt = ''`;
   - `const vt = document.startViewTransition(() => { root.dataset.theme = next; })`. This is a synchronous DOM write with no React render inside.
   - `vt.ready.then(() => document.documentElement.animate({ clipPath: ['circle(0px at Xpx Ypx)', 'circle(Rpx at Xpx Ypx)'] }, { duration: 700, easing: 'cubic-bezier(.65,0,.35,1)', pseudoElement: '::view-transition-new(root)' }))`. Here X and Y are the orb's centre, and R is `Math.hypot(max(X, innerWidth-X), max(Y, innerHeight-Y))`.
   - `vt.finished.finally(() => delete document.documentElement.dataset.mktVt)`.
3. Otherwise (no API, Firefox, or reduced motion): `root.dataset.theme = next`, an instant swap. **No** colour transitions are run under or instead of the wipe.
4. `setThemeState(next)`. This updates the UI only (radio `checked`).

The CSS that disables the default cross-fade lives in the foundation:
```css
:root[data-mkt-vt]::view-transition-old(root),
:root[data-mkt-vt]::view-transition-new(root) { animation: none; mix-blend-mode: normal; }
```

**Theme previews.** Each theme's token block also matches `.mkt [data-theme-preview="<id>"]`. A swatch element therefore renders in *that* theme's colours, whatever the page theme is.

### 2.2 Tokens

#### 2.2.1 Theme-invariant tokens (on `.mkt`)

```css
--mkt-wa:#25D366; --mkt-wa-ink:#04210F;                       /* 8.61:1 — never white text on green (1.98:1) */
--mkt-stage:#0A0D16; --mkt-stage-edge:rgba(255,255,255,.08);   /* every screenshot plate, in every theme */
--mkt-stage-text:#E6E9F2; --mkt-stage-muted:#9AA3B8;           /* 15.99 / 7.68 on stage */
--mkt-brand-gold:#D4AF37; --mkt-brand-gold-bright:#F0D78C; --mkt-brand-gold-deep:#A67C1A; --mkt-brand-navy:#0A2A6B;
```

#### 2.2.2 Sovereign (`sovereign`): default, the brand theme

Mood: navy lacquer and gold leaf, the house colours of the mark, the film and the poster. The night
sky is navy with an indigo beam, and the dawn horizon is gold.

```css
.mkt, .mkt[data-theme="sovereign"], .mkt [data-theme-preview="sovereign"] {
  color-scheme: dark;
  --mkt-bg:#050A18; --mkt-bg-elevated:#0A1226; --mkt-surface:#0F1A33; --mkt-surface-2:#16244A;
  --mkt-border:rgba(148,163,184,.14); --mkt-border-strong:rgba(176,190,230,.28); --mkt-border-accent:rgba(232,199,102,.45);
  --mkt-text:#F6F2E7; --mkt-text-muted:#AEB6CB; --mkt-text-dim:#8E98B0;
  --mkt-accent:#E6C35C; --mkt-accent-2:#8EA2FF;
  --mkt-accent-fill:linear-gradient(180deg,#F4DE9A 0%,#E6C35C 45%,#C99A2E 100%); --mkt-accent-ink:#1A1203;
  --mkt-accent-glow:rgba(212,175,55,.45);
  --mkt-glow-1:rgba(99,102,241,.50);   /* night (cool): beam halo, spotlights */
  --mkt-glow-2:rgba(230,195,92,.40);   /* dawn (warm): horizon bloom, sunrise */
  --mkt-beam-core:#E9E7FF; --mkt-beam-opacity:1;
  --mkt-horizon:#E6C35C; --mkt-horizon-core:#FFF6D6;
  --mkt-flecks:rgba(220,227,255,.85); --mkt-star-opacity:.9; --mkt-grain-opacity:.05;
  --mkt-gradient-hero:radial-gradient(70% 55% at 50% 0%,rgba(99,102,241,.18),transparent 62%),
    radial-gradient(120% 80% at 50% -20%,#13285E 0%,rgba(10,18,38,.55) 45%,transparent 70%),
    linear-gradient(180deg,#050A18 0%,#071029 60%,#050A18 100%);
  --mkt-gradient-text:linear-gradient(180deg,#FFFDF6 0%,#F6F2E7 45%,#E7D3A0 100%);
  --mkt-gradient-gold:linear-gradient(100deg,#FFF3C4 0%,#F0D78C 25%,#D4AF37 55%,#A67C1A 100%);
  --mkt-selection:rgba(230,195,92,.35); --mkt-focus:#F0D78C;
  --mkt-glass:rgba(10,18,38,.62); --mkt-shadow:rgba(0,0,0,.72); --mkt-lights:rgba(2,4,12,.74);
  --mkt-secondary-bg:rgba(255,255,255,.04); --mkt-secondary-bg-hover:rgba(255,255,255,.08);
  --mkt-input-bg:#050A18; --mkt-frame-bezel:6px;
}
```

#### 2.2.3 Black Galaxy (`galaxy`)

Mood: polished granite, made for OLED. Near-neutral black, so the product's violet is the only colour on
screen. The stars become gold granite flecks.

```css
.mkt[data-theme="galaxy"], .mkt [data-theme-preview="galaxy"] {
  color-scheme: dark;
  --mkt-bg:#030304; --mkt-bg-elevated:#0A0A0C; --mkt-surface:#111114; --mkt-surface-2:#1A1A1F;
  --mkt-border:rgba(255,255,255,.08); --mkt-border-strong:rgba(255,255,255,.18); --mkt-border-accent:rgba(240,215,140,.40);
  --mkt-text:#F5F5F4; --mkt-text-muted:#B3ADA8; --mkt-text-dim:#918B86;
  --mkt-accent:#F0D78C; --mkt-accent-2:#D6DAE3;
  --mkt-accent-fill:linear-gradient(180deg,#FBEFC4 0%,#F0D78C 50%,#D4AF37 100%); --mkt-accent-ink:#141006;
  --mkt-accent-glow:rgba(240,215,140,.35);
  --mkt-glow-1:rgba(214,218,227,.16); --mkt-glow-2:rgba(240,215,140,.32);
  --mkt-beam-core:#FFFFFF; --mkt-beam-opacity:.8;
  --mkt-horizon:#F0D78C; --mkt-horizon-core:#FFFBEA;
  --mkt-flecks:rgba(240,215,140,.85); --mkt-star-opacity:.85; --mkt-grain-opacity:.06;
  --mkt-gradient-hero:radial-gradient(90% 60% at 50% 0%,#1A1712 0%,rgba(3,3,4,0) 65%),#030304;
  --mkt-gradient-text:linear-gradient(180deg,#FFFFFF 0%,#E7E5E4 50%,#BFB7A8 100%);
  --mkt-gradient-gold:linear-gradient(100deg,#FFF3C4 0%,#F0D78C 25%,#D4AF37 55%,#A67C1A 100%);
  --mkt-selection:rgba(240,215,140,.30); --mkt-focus:#F0D78C;
  --mkt-glass:rgba(10,10,12,.66); --mkt-shadow:rgba(0,0,0,.80); --mkt-lights:rgba(0,0,0,.78);
  --mkt-secondary-bg:rgba(255,255,255,.04); --mkt-secondary-bg-hover:rgba(255,255,255,.08);
  --mkt-input-bg:#030304; --mkt-frame-bezel:6px;
}
```

#### 2.2.4 Indigo Hour (`indigo`)

Mood: the product's own violet after dark. It is the most Huly-like option, and the page and the
product blend. Gold becomes the secondary accent, and "IQ" stays gold.

```css
.mkt[data-theme="indigo"], .mkt [data-theme-preview="indigo"] {
  color-scheme: dark;
  --mkt-bg:#07061A; --mkt-bg-elevated:#0D0B26; --mkt-surface:#131035; --mkt-surface-2:#1C1747;
  --mkt-border:rgba(167,139,250,.16); --mkt-border-strong:rgba(180,156,255,.34); --mkt-border-accent:rgba(196,181,253,.55);
  --mkt-text:#F3F0FF; --mkt-text-muted:#B9B3E0; --mkt-text-dim:#9A93C8;
  --mkt-accent:#B49CFF; --mkt-accent-2:#E6C35C;
  --mkt-accent-fill:linear-gradient(180deg,#CDBDFF 0%,#B49CFF 50%,#9B7BFA 100%); --mkt-accent-ink:#0D0B26;
  --mkt-accent-glow:rgba(139,92,246,.50);
  --mkt-glow-1:rgba(139,92,246,.55); --mkt-glow-2:rgba(230,195,92,.26);
  --mkt-beam-core:#F1EBFF; --mkt-beam-opacity:1;
  --mkt-horizon:#B49CFF; --mkt-horizon-core:#F0D78C;
  --mkt-flecks:rgba(214,200,255,.80); --mkt-star-opacity:.8; --mkt-grain-opacity:.05;
  --mkt-gradient-hero:radial-gradient(70% 55% at 50% 0%,rgba(236,72,153,.10),transparent 60%),
    radial-gradient(110% 70% at 50% -10%,#2A1F6E 0%,rgba(19,16,53,.5) 45%,rgba(7,6,26,0) 72%),#07061A;
  --mkt-gradient-text:linear-gradient(180deg,#FFFFFF 0%,#E9E2FF 50%,#C4B5FD 100%);
  --mkt-gradient-gold:linear-gradient(100deg,#FFF3C4 0%,#F0D78C 25%,#D4AF37 55%,#A67C1A 100%);
  --mkt-selection:rgba(139,92,246,.40); --mkt-focus:#C4B5FD;
  --mkt-glass:rgba(13,11,38,.64); --mkt-shadow:rgba(0,0,0,.72); --mkt-lights:rgba(4,3,14,.74);
  --mkt-secondary-bg:rgba(255,255,255,.04); --mkt-secondary-bg-hover:rgba(255,255,255,.08);
  --mkt-input-bg:#07061A; --mkt-frame-bezel:6px;
}
```

The fill's bottom stop is brightened from B's `#8B5CF6` (ink contrast 4.54) to `#9B7BFA` (6.05).

#### 2.2.5 Statuario (`statuario`): light

Mood: warm marble daylight for showrooms, projectors and daytime reading. Screenshots sit on **dark stage
"vitrines"** with a 10px bezel, so they read as framed objects, never as holes. No beam and no stars. The
horizon is a soft gold sunrise line. The primary button is navy.

```css
.mkt[data-theme="statuario"], .mkt [data-theme-preview="statuario"] {
  color-scheme: light;
  --mkt-bg:#F6F3EC; --mkt-bg-elevated:#FBF9F4; --mkt-surface:#FFFFFF; --mkt-surface-2:#EDE8DC;
  --mkt-border:rgba(10,20,48,.10); --mkt-border-strong:rgba(10,20,48,.20); --mkt-border-accent:rgba(126,91,16,.45);
  --mkt-text:#0A1430; --mkt-text-muted:#424C66; --mkt-text-dim:#575F78;
  --mkt-accent:#7E5B10; --mkt-accent-2:#1E3A8A;
  --mkt-accent-fill:linear-gradient(180deg,#14357F 0%,#0A2A6B 100%); --mkt-accent-ink:#FBF9F4;
  --mkt-accent-glow:rgba(10,42,107,.30);
  --mkt-glow-1:rgba(30,58,138,.14); --mkt-glow-2:rgba(212,175,55,.30);
  --mkt-beam-core:#1E3A8A; --mkt-beam-opacity:0;
  --mkt-horizon:#B8913A; --mkt-horizon-core:#E6C35C;
  --mkt-flecks:transparent; --mkt-star-opacity:0; --mkt-grain-opacity:.035;
  --mkt-gradient-hero:radial-gradient(100% 70% at 50% -10%,#FFFFFF 0%,rgba(246,243,236,0) 60%),
    radial-gradient(80% 50% at 50% 100%,rgba(212,175,55,.16),transparent 70%),
    linear-gradient(180deg,#F6F3EC,#EFE9DC);
  --mkt-gradient-text:linear-gradient(180deg,#0A1430 0%,#1B2A55 100%);
  --mkt-gradient-gold:linear-gradient(100deg,#6B4A08 0%,#8A6A1C 50%,#5A3E06 100%);
  --mkt-selection:rgba(212,175,55,.30); --mkt-focus:#1E3A8A;
  --mkt-glass:rgba(251,249,244,.78); --mkt-shadow:rgba(10,20,48,.22); --mkt-lights:rgba(10,20,48,.60);
  --mkt-secondary-bg:rgba(10,20,48,.04); --mkt-secondary-bg-hover:rgba(10,20,48,.08);
  --mkt-input-bg:#FFFFFF; --mkt-frame-bezel:10px;
}
```

### 2.3 Contrast (WCAG 2.x)

Computed with the WCAG relative-luminance formula against solid tokens. The ratios are given for
`bg`, `bg-elevated`, `surface` and `surface-2`, in that order.

| Theme | text | text-muted | text-dim | accent (as text) | accent-ink on fill (each stop) | gradient-text stops on bg (worst on surface-2) |
|---|---|---|---|---|---|---|
| Sovereign | 17.66 / 16.65 / 15.44 / 13.55 | 9.74 / 9.18 / 8.52 / 7.47 | 6.84 / 6.45 / 5.98 / 5.25 | 11.59 / 10.93 / 10.14 / 8.90 | 13.93 · 10.89 · **7.20** | 19.41 · 17.66 · 13.38 (10.27) |
| Black Galaxy | 18.90 / 18.13 / 17.28 / 15.89 | 9.29 / 8.91 / 8.49 / 7.81 | 6.13 / 5.88 / 5.60 / 5.15 | 14.53 / 13.94 / 13.29 / 12.22 | 16.49 · 13.38 · **9.03** | 20.62 · 16.42 · 10.36 (8.71) |
| Indigo Hour | 17.83 / 17.13 / 16.23 / 14.82 | 10.08 / 9.69 / 9.18 / 8.38 | 7.03 / 6.75 / 6.40 / 5.84 | 8.70 / 8.36 / 7.93 / 7.24 | 11.27 · 8.36 · **6.05** | 20.00 · 15.99 · 10.83 (9.01) |
| Statuario | 16.40 / 17.27 / 18.17 / 14.86 | 7.71 / 8.12 / 8.55 / 6.99 | 5.72 / 6.02 / 6.34 / 5.18 | 5.59 / 5.89 / 6.19 / 5.07 | 10.81 · **12.82** | 16.40 · 12.56 (11.38) |

The remaining pairs, also in the order `bg / bg-elevated / surface / surface-2`:

- **Focus ring:**
  - Sovereign: 13.93 / 13.13 / 12.18 / 10.69.
  - Galaxy: 14.53 / 13.94 / 13.29 / 12.22.
  - Indigo: 10.83 / 10.41 / 9.86 / 9.01.
  - Statuario: 9.35 / 9.84 / 10.36 / 8.47.
- **WhatsApp button:** ink on green is 8.61.
- **Stage plates:** stage-text 15.99, stage-muted 7.68.

Rules that keep these numbers true on the real page:

- **No text sits on a glow peak.**
  - The beam is masked out above the micro line (§4.2).
  - The horizon bloom never reaches above the CTA row.
  - Any text over an image or glow gets a `--mkt-bg` scrim of at least 70%.
- **Screenshots go only on `--mkt-stage` or on the page `bg` of a dark theme.** Never on `surface-2` or lighter.
- **QA measures real pixels.** It samples rendered text against what is actually behind it (hero sub, micro line, story chapters, finale) in every theme and must get at least 4.5:1.

### 2.4 Switcher UX (built by U1)

**Trigger: the theme orb.**
- A 36×36 round `<button popovertarget="mkt-theme-panel">`.
- Fill: `conic-gradient(from 210deg, var(--mkt-accent), var(--mkt-accent-2), var(--mkt-glow-1), var(--mkt-accent))`.
- A 1px `--mkt-border-strong` ring and an inner 10px `--mkt-bg` core, so it reads as an eclipse.
- Hover: the gradient rotates 90° over 600ms, by animating a registered `--mkt-angle`.
- `aria-label = \`${t('themeChange')}: ${t(currentThemeNameKey)}\``.

**Panel.** `<div id="mkt-theme-panel" popover="auto" role="dialog" aria-label={t('themeLabel')} class="mkt-theme-panel">`.
- Native light-dismiss and Esc. No anchor positioning.
- Placement: `position: fixed; top: 84px; inset-inline-end: max(16px, calc((100vw - 1200px) / 2)); width: 320px`.
- Look: radius 20, padding 16, `background: var(--mkt-glass); backdrop-filter: blur(18px) saturate(140%)`, GlowCard hairline, `--mkt-shadow-pop`. Reset the popover UA styles (`margin:0; inset:auto; border:0; color:inherit`).
- Open animation: `@starting-style` opacity 0 and translateY(-6px) → 0 over 160ms; none under reduced motion.
- **Header:** `themeLabel` in kicker style.
- **Body:** `<fieldset>` with `<legend class="mkt-sr-only">{themeLabel}</legend>` and a 2×2 grid of four `<label class="mkt-theme-option">`. Each label contains:
  - `<input type="radio" name="mkt-theme" value={id}>`, visually hidden but focusable. Arrow keys work natively.
  - A 136×72 **preview** `<span class="mkt-theme-preview" data-theme-preview={id} aria-hidden>`, drawn in that theme's tokens: `--mkt-gradient-hero` sky, a 1px `--mkt-horizon` arc at 70%, three 2px `--mkt-flecks` dots, a 22px "Aa" in `--mkt-gradient-text`, and a 28×10 pill in `--mkt-accent-fill`.
  - The name (Sora 600 14px, `--mkt-text`) and the mood line (12px `--mkt-text-muted`).
  - Selected state: a 1.5px `--mkt-accent` ring on the preview and an `IconCheck` 14px. Focus ring via `.mkt-theme-option:has(input:focus-visible)`.
- **Footer row:** a `<button role="switch" aria-checked={reducedMotion}>` labelled `motionToggle`.
  - When the OS already requests reduced motion, the switch is checked, `aria-disabled="true"`, and shows the hint `motionSystem` (12px dim).
  - Toggling writes `ventaiq.landing-motion` and `data-motion` (via context).
- **Behaviour:** the panel stays open after a choice, so people can compare.
- **Below 640px** the same popover becomes a bottom sheet: `inset: auto 0 0 0; width: 100%; top: auto`, radius 24 24 0 0, `padding-bottom: calc(16px + env(safe-area-inset-bottom))`, tiles in a 2×2 grid at full width.

**Footer echo.** `<ThemeSwitcher variant="swatches" />` renders a second radiogroup:
- `name="mkt-theme-footer"`, with `legend` = `themeLabel` (visible, kicker style);
- four 28px round previews using `data-theme-preview`;
- each input has `aria-label` set to the theme name.

---

## 3. Foundation: U0 (one owner, lands first)

### 3.1 File list

| File | Action |
|---|---|
| `frontend/src/app/marketing.css` | **Rewrite** as the foundation (§3.3). Keep the privacy selectors working (§3.3.12). |
| `frontend/src/app/marketing-fonts.ts` | **New**: `next/font/google` definitions (§3.2). |
| `frontend/src/app/page.tsx` | Pass `fontVars`; add an OG image (§3.2). |
| `frontend/src/app/privacy/page.tsx` | **One change only:** root `className={\`mkt mkt-legal ${mktFontVars}\`}`. |
| `frontend/src/components/marketing/config.ts` | **New**: theme ids, storage keys, boot script, links, flags, film chapters, helpers (§3.4). |
| `frontend/src/components/marketing/crops.ts` | **New**: image registry, crop rects, rings, hotspots (§3.5). |
| `frontend/src/components/marketing/context.tsx` | **New**: `MarketingProvider` and `useMkt()` (§3.6). |
| `frontend/src/components/marketing/hooks.ts` | **New** (§3.7). |
| `frontend/src/components/marketing/primitives.tsx` | **New** (§3.8). |
| `frontend/src/components/marketing/MarketingPage.tsx` | **Rewrite** as a thin composition (§3.9). |
| `frontend/src/i18n/landing.ts` | Add **all** new keys to `en` and `hi` (§3.10). Do not delete any key. |
| `marketing/site-redesign/tools/make_assets.py` | Add two crops and a name filter (§3.11). Commit the two new `.webp` files. |
| `frontend/src/components/marketing/sections/*.tsx` + `frontend/src/app/marketing-sections/*.css` | **Stubs** for all 16 sections (§3.12), so the page compiles before the units start. |

### 3.2 Fonts, `page.tsx`, privacy

`marketing-fonts.ts` replaces the render-blocking `@import`, which is deleted from `marketing.css`:

```ts
import { Sora, Manrope, Instrument_Serif, Noto_Sans_Devanagari } from 'next/font/google';
export const mktDisplay = Sora({ subsets: ['latin'], variable: '--font-mkt-display', display: 'swap' });
export const mktBody = Manrope({ subsets: ['latin'], variable: '--font-mkt-body', display: 'swap' });
export const mktSerif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: 'italic',
  variable: '--font-mkt-serif', display: 'swap', preload: false });
export const mktDeva = Noto_Sans_Devanagari({ subsets: ['devanagari'], variable: '--font-mkt-deva',
  display: 'swap', preload: false });
export const mktFontVars = [mktDisplay, mktBody, mktSerif, mktDeva].map((f) => f.variable).join(' ');
```

- Sora and Manrope are variable fonts (one file each). Instrument Serif is used **only** for Latin pull-quotes (§3.3.4).
- **QA check:** pl/az diacritics and ru Cyrillic render in the intended families. Under `:lang(ru)` the display font falls back to Manrope (§3.3.13).

`page.tsx` stays a server component. It keeps the existing `metadata` and adds
`openGraph.images: [{ url: '/marketing/ventaiq-film-poster.jpg', width: 1280, height: 720 }]`. It renders
`<MarketingPage fontVars={mktFontVars} />`.

### 3.3 `marketing.css`: contents, in this order

#### 3.3.1 Registered properties

```css
@property --mkt-angle { syntax: '<angle>'; inherits: false; initial-value: 0deg; }
```

Section-specific `@property` rules live in section CSS with the section prefix.

#### 3.3.2 Theme tokens

The four blocks in §2.2, plus the invariant tokens. Add legacy aliases on `.mkt` for privacy and old code:

```css
--mkt-muted: var(--mkt-text-muted); --mkt-card: var(--mkt-surface); --mkt-sub: var(--mkt-surface-2);
--mkt-gold: #D4AF37; --mkt-gold-bright: #F0D78C; --mkt-gold-deep: #A67C1A;
--mkt-navy: #0A2A6B; --mkt-navy-mid: #1E3A8A;
```

#### 3.3.3 Scales (on `.mkt`)

- **Fonts:**
  - `--mkt-font-display: var(--font-mkt-display), var(--font-mkt-deva), 'Noto Sans Devanagari', 'Nirmala UI', 'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', system-ui, sans-serif`
  - `--mkt-font-body`: the same stack, starting with `var(--font-mkt-body)`.
  - `--mkt-font-serif: var(--font-mkt-serif), Georgia, serif`
- **Layout:**
  - `--mkt-max: 1200px; --mkt-max-wide: 1320px`.
  - `--mkt-gutter`: 16px; 32px at ≥768; 40px at ≥1280.
  - `--mkt-section-y: clamp(96px, 10vw, 160px)`. The header-to-content gap is 64px (48 on mobile).
- **Spacing:** `--mkt-s-1:4px --mkt-s-2:8px --mkt-s-3:12px --mkt-s-4:16px --mkt-s-5:24px --mkt-s-6:32px --mkt-s-7:48px --mkt-s-8:64px --mkt-s-9:96px --mkt-s-10:128px --mkt-s-11:160px`.
- **Radii:** `--mkt-r-xs:6px --mkt-r-sm:10px --mkt-r-md:14px --mkt-r-lg:20px --mkt-r-card:24px --mkt-r-xl:28px --mkt-r-2xl:32px --mkt-r-phone:44px --mkt-r-pill:999px`. Inputs use 12px.
- **Shadows:**
  - `--mkt-shadow-card: inset 0 1px 0 rgba(255,255,255,.05), 0 30px 60px -30px var(--mkt-shadow)`
  - `--mkt-shadow-shot: 0 50px 120px -30px var(--mkt-shadow), 0 0 0 1px rgba(0,0,0,.45)`
  - `--mkt-shadow-pop: 0 24px 64px -16px var(--mkt-shadow)`
  - `--mkt-shadow-btn: inset 0 1px 0 rgba(255,255,255,.45), inset 0 -1px 0 rgba(0,0,0,.18), 0 10px 30px -10px var(--mkt-accent-glow)`
- **Motion:**
  - Easing: `--mkt-ease-out: cubic-bezier(.16,1,.3,1); --mkt-ease-in-out: cubic-bezier(.65,0,.35,1); --mkt-ease-std: cubic-bezier(.2,0,0,1)`.
  - Duration: `--mkt-dur-1:120ms --mkt-dur-2:240ms --mkt-dur-3:480ms --mkt-dur-4:700ms --mkt-dur-5:1200ms --mkt-dur-6:1800ms`; stagger 60ms.
  - **Nothing bounces.**
- **Z-index:** backgrounds 0, decor 1, content 2, sticky stage 5, callouts 6, topbar 40, dock 45, house-lights overlay 60, film player 61, skip link 100. Popover and dialog use the top layer.
- **Breakpoints** (literal in media queries): 480 / 640 / 768 / 1024 / 1100 / 1280.

#### 3.3.4 Root, reset, typography

**Root:**
```css
.mkt { background: var(--mkt-bg); color: var(--mkt-text); font-family: var(--mkt-font-body); font-size: 16px; line-height: 1.65; min-height: 100vh; overflow-x: clip; -webkit-font-smoothing: antialiased; }
```
`overflow-x: clip` replaces `hidden`, which made `.mkt` a scroll container and broke sticky positioning.

**Reset (scoped to `.mkt`):**
- `.mkt *, .mkt *::before, .mkt *::after { box-sizing: border-box }`
- `.mkt :where(h1,h2,h3,h4,p,figure,blockquote,dl,dd) { margin: 0 }`
- `.mkt :where(ul,ol).mkt-list { list-style: none; margin: 0; padding: 0 }`
- `.mkt a { color: inherit; text-decoration: none }`
- `.mkt :where(button,input,select,textarea) { font: inherit; color: inherit }`
- `.mkt :where(img,video,picture,svg) { display: block; max-width: 100% }`
- `.mkt ::selection { background: var(--mkt-selection); color: var(--mkt-text) }`

**Typography classes:**

| Class | Spec |
|---|---|
| `.mkt-display-1` (hero H1) | `font: 700 min(clamp(2.75rem, 1.15rem + 5.4vw, 6.5rem), calc(9svh + 1.25rem))/0.98 var(--mkt-font-display); letter-spacing: -0.045em`. Below 768px: line-height 1.04, -0.035em. This gives about 96px at 1440×900, about 85px at 1280×720 and 44px at 390. |
| `.mkt-display-2` (finale H2) | `clamp(2.5rem, 1.2rem + 4.4vw, 5rem)/1.0`, Sora 700, -0.04em |
| `.mkt-h2` | `clamp(2.125rem, 1.2rem + 3vw, 3.75rem)/1.04`, Sora 650, -0.035em |
| `.mkt-h3` | `clamp(1.3125rem, 1.1rem + .6vw, 1.625rem)/1.2`, Sora 600, -0.02em |
| `.mkt-lead` | `clamp(1.0625rem, 1rem + .3vw, 1.25rem)/1.55`, Manrope 500, `--mkt-text-muted`, `text-wrap: pretty` |
| `.mkt-small` | 14px/1.5, 500 |
| `.mkt-kicker` | 12px/1.2, Manrope 700, uppercase, +0.16em, `--mkt-text-muted`. Kept as a legacy class name because privacy uses it. |
| `.mkt-quote` (Hinglish pull-quotes) | `--mkt-font-serif` italic 400, `clamp(1.875rem, 1rem + 2.8vw, 3.25rem)/1.1`. The serif applies **only** under `:lang(en), :lang(es), :lang(fr), :lang(it), :lang(pl)`. Every other language gets `font-family: var(--mkt-font-display); font-style: normal; font-weight: 600` at 0.8× size. |
| `.mkt-gradient-text` | `background: var(--mkt-gradient-text); -webkit-background-clip: text; background-clip: text; color: transparent; padding-block: .08em; -webkit-box-decoration-break: clone; box-decoration-break: clone` |
| `.mkt-iq` | The "IQ" span: `background: var(--mkt-gradient-gold)` with the same text-clip as `.mkt-gradient-text` |

All headings use `text-wrap: balance`.

#### 3.3.5 Layout

- `.mkt-container { width: min(100% - 2 * var(--mkt-gutter), var(--mkt-max)); margin-inline: auto }`.
- `.mkt-container--wide` uses `--mkt-max-wide`. Legacy `.mkt-shell` is an alias of `.mkt-container` for privacy.
- `.mkt-section { position: relative; padding-block: var(--mkt-section-y); scroll-margin-top: 88px }`.
- `.mkt-section--elevated { background: var(--mkt-bg-elevated) }`, with 1px gradient hairlines top and bottom: `linear-gradient(90deg, transparent, var(--mkt-border-strong), transparent)`.
- `.mkt-grid-12 { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); column-gap: 24px }` (16px below 768px).
- `main#main { display: block }` with `tabIndex={-1}` set in JSX, so the skip link can focus it.

#### 3.3.6 Buttons

Class names are canonical because privacy uses them: `.mkt-btn` plus a variant class plus a size class.

**Base:**
- `display: inline-flex; align-items: center; justify-content: center; gap: 8px; border-radius: 999px; font: 700 15px/1 var(--mkt-font-body); white-space: nowrap; border: 1px solid transparent; position: relative; overflow: hidden; transition: transform var(--mkt-dur-2) var(--mkt-ease-std), background-color var(--mkt-dur-2), border-color var(--mkt-dur-2)`.
- Minimum hit area 44×44.
- Buttons may wrap (`white-space: normal`) when a block button is narrower than its text.

**Sizes:**
- `.mkt-btn-sm`: height 36, padding-inline 14, 14px.
- `.mkt-btn-md`: 44, 18, 15px (default).
- `.mkt-btn-lg`: 52, 24, 16px.
- `.mkt-btn-block`: `width: 100%`.

**Variants:**
- `.mkt-btn-primary`: `background: var(--mkt-accent-fill); color: var(--mkt-accent-ink); box-shadow: var(--mkt-shadow-btn)`.
  - Hover: `translateY(-1px)` plus one sheen sweep. The sheen is an `::after` 100° band of white at 22%, moving `translateX(-120% → 120%)` over 700ms, and runs once per hover.
  - Active: `scale(.98)`.
- `.mkt-btn-secondary`: `background: var(--mkt-secondary-bg); border-color: var(--mkt-border-strong); color: var(--mkt-text)`. Hover: `--mkt-secondary-bg-hover`.
- `.mkt-btn-ghost`: transparent, `--mkt-text-muted`. Hover: `--mkt-text` and `--mkt-secondary-bg`. This is the legacy name.
- `.mkt-btn-wa`: `background: var(--mkt-wa); color: var(--mkt-wa-ink)`, leading `IconBrandWhatsapp` 18px.
- `.mkt-btn-link`: no background, `--mkt-text`, underline offset 4px on hover; the arrow moves 3px toward inline-end.
- `.mkt-btn-arrow`: a trailing `IconArrowRight` 16px with class `mkt-flip-rtl`.

#### 3.3.7 Pills and the real-screens badge

**`.mkt-pill`:**
- Height 32, padding-inline 6 14 (start 6 when it has a tag), radius 999.
- `background: color-mix(in oklab, var(--mkt-surface) 60%, transparent)`, 1px `--mkt-border`.
- 13px/600 `--mkt-text`. Optional `.mkt-pill-tag`: a 20px-high chip with `--mkt-accent-fill` and `--mkt-accent-ink`, 11px/700 uppercase (non-uppercase under `:lang(hi|ar|zh)`).
- When it is a button: hover border `--mkt-border-strong`.

**`.mkt-badge-real`:**
- Height 24, padding-inline 10, radius 999, `background: rgba(10,13,22,.78)`, 1px `--mkt-stage-edge`.
- 11px/600 `--mkt-stage-text`, with a 6px `#25D366` dot. Text: `realScreens`.
- Same in every theme, because it always sits on or next to a stage.

#### 3.3.8 GlowCard (`.mkt-glow`)

**Base:**
```css
.mkt-glow { position: relative; isolation: isolate; border-radius: var(--mkt-r-card);
  background: linear-gradient(180deg, color-mix(in oklab, var(--mkt-surface) 94%, white 2%), var(--mkt-bg-elevated));
  box-shadow: var(--mkt-shadow-card); }
```

**Border (`::before`):**
- `inset: 0; padding: 1px; border-radius: inherit; pointer-events: none`.
- Background, two layers:
  - `radial-gradient(240px circle at var(--mx, 50%) var(--my, -40%), var(--mkt-border-accent), transparent 70%)`
  - `linear-gradient(180deg, var(--mkt-border-strong), var(--mkt-border) 35%, var(--mkt-border))`
- Mask: `-webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude`.
- At rest the gold highlight sits off-card (`--my: -40%`), so it is neutral at rest and gold only near the pointer.

**Spotlight (`::after`):** `radial-gradient(420px circle at var(--mx) var(--my), color-mix(in oklab, var(--mkt-glow-1) 20%, transparent), transparent 60%)`. Opacity goes from 0 to 1 on `:hover` over 240ms. The rule is gated by `@media (hover: hover) and (pointer: fine)`.

**Variants:**
- `.mkt-glow--featured`: the `::before` gets an extra top layer `conic-gradient(from var(--mkt-angle), transparent 0 70%, var(--mkt-accent) 80%, var(--mkt-accent-2) 88%, transparent 95%)`, animated as `mkt-angle-spin 8s linear infinite` (class `mkt-loop`). Under reduced motion it is static at 210deg.
- `.mkt-glow--plain`: no spotlight.

**Plate (`.mkt-plate`):**
- `background: var(--mkt-stage); border: 1px solid var(--mkt-stage-edge); border-radius: 16px; overflow: hidden`.
- A top light: `background-image: radial-gradient(60% 40% at 50% 0, color-mix(in oklab, var(--mkt-glow-1) 40%, transparent), transparent)`.
- **Every screenshot inside a card sits on a plate.**

#### 3.3.9 SectionHeader (`.mkt-sh`)

- Stack: `.mkt-sh-kicker` (a pill with a 6px `--mkt-accent` dot and `box-shadow: 0 0 10px var(--mkt-accent)`, kicker text).
- 20px gap, then `.mkt-sh-title` (`.mkt-h2`, gradient text).
- 20px gap, then `.mkt-sh-lead` (`.mkt-lead`, max 58ch).
- `--align: start | center` via modifier class `.mkt-sh--center`.

#### 3.3.10 Media frames

**`.mkt-shot`** (large app screenshot frame):
- `border-radius: 18px; padding: var(--mkt-frame-bezel); background: color-mix(in oklab, var(--mkt-surface) 70%, transparent); box-shadow: var(--mkt-shadow-shot)`.
- A 1px hairline `::before` (masked as in GlowCard) with `linear-gradient(180deg, var(--mkt-beam-core) 0%, var(--mkt-border-strong) 8%, var(--mkt-border) 40%)`, so the top edge is lit where the beam lands.
- The inner image radius is 12px. Under Statuario the bezel is `--mkt-stage`: `.mkt-shot { background: … }` uses `color-mix(in oklab, var(--mkt-stage) 100%, transparent)` whenever `--mkt-frame-bezel` is 10px. Implement it as a token: `--mkt-shot-bezel-bg` (dark themes `color-mix(in oklab, var(--mkt-surface) 70%, transparent)`, Statuario `var(--mkt-stage)`). Add this token to the theme blocks.
- **No browser chrome.**

**`.mkt-phone`** (PhoneFrame):
- Screen aspect 900/1949. 8px bezel `#0B0D14`, outer radius 44, screen radius 36.
- Outer ring `0 0 0 1px rgba(255,255,255,.12)`, inner highlight `inset 0 0 0 1px rgba(255,255,255,.06)`.
- Shadow `0 40px 80px -20px var(--mkt-shadow), 0 0 60px -24px var(--mkt-glow-1)`.
- No drawn notch, because the screenshots include the status area.

**`.mkt-crop`** (Crop primitive):
- `position: relative; overflow: hidden; aspect-ratio: var(--crop-ar)`, where `--crop-ar = (W·rect.w)/(H·rect.h)`. **Width over height.**
- The child `img`: `position: absolute; max-width: none; width: calc(100% * 100 / rect.w); height: auto; left: calc(-100% * rect.x / rect.w); top: calc(-100% * rect.y / rect.h)`.
- Inline style variables are computed in `Crop`.

**`.mkt-ring`** (annotation ring):
- `position: absolute`, positioned by % from `crops.ts`.
- 1.5px solid `--mkt-accent` border, radius 8, `box-shadow: 0 0 0 4px color-mix(in oklab, var(--mkt-accent) 18%, transparent)`.
- Optional `.mkt-ring-label`: 11px/700 chip on `--mkt-stage`, `--mkt-stage-text`, 1px accent border, offset 8px outside the ring.
- Pulse (once): `scale(1 → 1.04)` and opacity 1 → .6 → 1 over 1200ms, two iterations.

#### 3.3.11 Decor primitives (all `aria-hidden`, all `pointer-events: none`)

**`.mkt-beam` (Beam):**
- **Core:** 2px wide, `linear-gradient(180deg, transparent, var(--mkt-beam-core) 80%)`.
- **Halo:** `width: 360px` (180 below 768px), `radial-gradient(closest-side, var(--mkt-glow-1), transparent)`, opacity .55.
- **God-rays:** two `conic-gradient` wedges at ±14° from the bottom point, opacity .08.
- **Mask:** `mask-image: linear-gradient(to bottom, transparent 0%, #000 55%)`.
- **Visibility:** `opacity: var(--mkt-beam-opacity)`.
- **Animations:**
  - Ignite: `scaleY(0 → 1)` from `transform-origin: top`.
  - Breathe: halo opacity .45 ↔ .6, 7s alternate (`.mkt-loop`).
- **`--mini` variant:** 120px tall, halo 140px.

**`.mkt-horizon` (Horizon), variants `hero | plinth | sunrise`:**
- `hero`:
  - The line is 1px, full-bleed, `linear-gradient(90deg, transparent, var(--mkt-horizon) 22%, var(--mkt-horizon-core) 50%, var(--mkt-horizon) 78%, transparent)` with `box-shadow: 0 0 24px 2px var(--mkt-glow-2)`.
  - The bloom is an ellipse 1400×220 **above** the line, `radial-gradient(closest-side, var(--mkt-glow-2), transparent)` at .55. It never extends above the CTA row.
  - The under-glow is an ellipse 1600×260 below the line at .30.
- `plinth`: a 70%-wide line plus an elliptical under-glow 520×80.
- `sunrise`:
  - A circle `width: 2400px` (1200 below 768px) with `border-radius: 50%`. Body: `radial-gradient(circle at 50% 0%, color-mix(in oklab, var(--mkt-bg-elevated) 90%, var(--mkt-accent) 10%), var(--mkt-bg) 55%)`.
  - Rim: `box-shadow: 0 -1px 0 0 color-mix(in oklab, var(--mkt-horizon) 85%, white), 0 -30px 90px -10px var(--mkt-glow-2), 0 -160px 300px -60px var(--mkt-glow-1)`.
  - An 8px white "sun" point plus a 1px × 60% lens streak in `--mkt-horizon-core`.
  - Atmosphere: a 1600×400 ellipse of `--mkt-glow-2` at .35.
- All variants use `contain: paint`. Box-shadow spread is static and never animated.

**`.mkt-stars` (StarField):**
- Three 1px elements whose stars are `box-shadow` lists generated at module load with seeded `mulberry32(7)`, so SSR and client produce the same string:
  - small: 40 stars, 1px, opacity .55;
  - medium: 30 stars, 1.5px, .75, shown only at ≥768px;
  - large: 10 stars, 2px plus a 4px `--mkt-flecks` glow, .9, shown only at ≥768px.
- Coordinates are `x vw` and `y px` within the section's height prop.
- The colour is `--mkt-flecks`; the container opacity is `--mkt-star-opacity`.
- **No twinkle loop.** The budget goes to the beam breathe.
- Mobile total is 40 stars.

**`.mkt-grain`:**
- An inline SVG `feTurbulence` data URI (baseFrequency .85, 2 octaves, 160px tile, under 1KB), `opacity: var(--mkt-grain-opacity)`, no blend mode.
- Hero and Finale only. Hidden under `(pointer: coarse)`.

**`.mkt-marquee` (Marquee):**
- `.mkt-marquee-track` holds the list twice (the second copy has `aria-hidden`).
- `animation: mkt-marquee var(--mkt-marquee-dur, 48s) linear infinite`, translating X by −50%.
- `mask-image: linear-gradient(90deg, transparent, #000 10%, #000 90%, transparent)`. Paused on `:hover` and `:focus-within`.
- `.mkt--rtl` sets `animation-direction: reverse`.
- Reduced motion: no animation, and the second copy is `display: none`. The track wraps and centres.

#### 3.3.12 Utilities, reveal, focus, motion, a11y media, legacy

**Utilities:**
- `.mkt-sr-only`: the standard visually-hidden pattern.
- `.mkt-skip`: hidden until `:focus`, then a pill at top-start, z 100.
- `.mkt-flip-rtl` → `.mkt--rtl .mkt-flip-rtl, [dir="rtl"] .mkt .mkt-flip-rtl { transform: scaleX(-1) }`.
- `.mkt-checklist`: a list of rows with a leading `IconCheck` 16px in `--mkt-accent-2`, 15px/1.5, gap 10.

**Reveal:**
- Base: `.mkt [data-reveal] { transition: opacity var(--mkt-dur-4) var(--mkt-ease-out), transform var(--mkt-dur-4) var(--mkt-ease-out); transition-delay: calc(var(--i, 0) * 60ms) }`.
- Hidden: `.mkt[data-js] [data-reveal]:not(.is-in) { opacity: 0; transform: translateY(16px) }`.
- Never put `data-reveal` on the H1 or on anything above the fold in the hero.

**Loops:**
- `.mkt .mkt-loop { animation-play-state: paused }`
- `.mkt [data-live] .mkt-loop { animation-play-state: running }`

**Focus:** `.mkt :focus-visible { outline: 2px solid var(--mkt-focus); outline-offset: 3px }`. This also applies inside the popover and dialog.

**Reduced motion (single source):**
- The attribute rule:
  ```css
  .mkt[data-motion="reduce"] *, .mkt[data-motion="reduce"] *::before, .mkt[data-motion="reduce"] *::after {
    animation-duration: .01ms !important; animation-iteration-count: 1 !important; animation-delay: 0s !important;
    transition-duration: .01ms !important; transition-delay: 0s !important; scroll-behavior: auto !important; }
  ```
- The same block again inside `@media (prefers-reduced-motion: reduce)` (selector `.mkt *`), as the no-JS fallback.
- `.mkt[data-motion="reduce"] [data-reveal] { opacity: 1 !important; transform: none !important }`.
- Scroll-driven animations must be set to `animation: none` explicitly by each section (§4).

**Reduced transparency:** `@media (prefers-reduced-transparency: reduce)` sets `.mkt { --mkt-glass: var(--mkt-bg-elevated) }` and `.mkt .mkt-glass { backdrop-filter: none }`.

**Forced colours:** `@media (forced-colors: active)`:
- `.mkt-gradient-text, .mkt-iq { background: none; color: CanvasText }`
- `.mkt-glow::before { background: CanvasText }`
- Hide decor: `.mkt-beam, .mkt-horizon, .mkt-stars, .mkt-grain { display: none }`.
- `.mkt-btn { border: 1px solid ButtonText }`.

**View transition:** the `:root[data-mkt-vt]` rule from §2.1.

**Legacy privacy block.** Restyle these existing selectors with the new tokens so `/privacy` keeps working:
- `.mkt-legal`
- `.mkt-nav` (sticky top bar)
- `.mkt-nav-inner`
- `.mkt-brand`, `.mkt-brand-mark`, `.mkt-brand-text` (with the "IQ" gradient span)
- `.mkt-nav-cta`
- `.mkt-footer` (simple bordered block)
- `.mkt-section-lead`
- `.mkt-legal-main`, `-title`, `-meta`, `-section` and its children
- `.mkt-btn-ghost` and `.mkt-btn-primary` (covered by §3.3.6)

The homepage must **not** use `.mkt-nav*` or `.mkt-footer`. It uses `.mkt-topbar-*` and `.mkt-foot-*`.

#### 3.3.13 RTL and locale helpers

- `.mkt--rtl, [dir="rtl"] .mkt { direction: rtl }`. All spacing uses logical properties (`margin-inline`, `padding-inline`, `inset-inline-*`, `border-inline-*`, `text-align: start`).
- `.mkt:lang(hi), .mkt:lang(ar), .mkt:lang(zh)`:
  - all headings, kickers, pills and buttons get `letter-spacing: 0` and `text-transform: none`;
  - display sizes get line-height ≥1.2 (hi 1.25, ar 1.3);
  - `.mkt-gradient-text` gets `padding-block: .14em`.
- `.mkt:lang(ar)`: `--mkt-font-display` and `--mkt-font-body` become `'Noto Sans Arabic', 'Geeza Pro', 'Segoe UI', Tahoma, var(--font-mkt-body), system-ui, sans-serif`.
- `.mkt:lang(ru)`: `--mkt-font-display: var(--font-mkt-body), system-ui, sans-serif`. Sora has no Cyrillic.
- `.mkt:lang(ru), .mkt:lang(pl), .mkt:lang(az), .mkt:lang(it), .mkt:lang(fr), .mkt:lang(es)`: `.mkt-display-1 { font-size: min(clamp(2.5rem, 1rem + 4.8vw, 5.5rem), calc(8svh + 1.25rem)) }`. All headings get `hyphens: auto`.
- **Screenshot containers always carry `dir="ltr"`** in JSX: ShotFrame, PhoneFrame, Crop, plates, story canvas, compare figure. Text labels inside them (callouts, ring labels) get `dir={isRtl ? 'rtl' : 'ltr'}`.

### 3.4 `config.ts`

```ts
export const THEME_IDS = ['sovereign', 'galaxy', 'indigo', 'statuario'] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export const THEME_META: Record<ThemeId, { name: LandingKey; desc: LandingKey }> = {
  sovereign: { name: 'themeSovereign', desc: 'themeSovereignDesc' },
  galaxy: { name: 'themeGalaxy', desc: 'themeGalaxyDesc' },
  indigo: { name: 'themeIndigo', desc: 'themeIndigoDesc' },
  statuario: { name: 'themeStatuario', desc: 'themeStatuarioDesc' },
};
export const THEME_STORAGE_KEY = 'ventaiq.landing-theme';
export const MOTION_STORAGE_KEY = 'ventaiq.landing-motion';
export const MKT_BOOT_SCRIPT =
  "<script>(function(){var s=document.currentScript,r=s&&s.parentElement&&s.parentElement.parentElement;if(!r)return;" +
  "try{var t=localStorage.getItem('ventaiq.landing-theme');if(/^(sovereign|galaxy|indigo|statuario)$/.test(t||''))r.setAttribute('data-theme',t);" +
  "var m=localStorage.getItem('ventaiq.landing-motion')==='reduce';" +
  "if(m||(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches))r.setAttribute('data-motion','reduce')}catch(e){}})()</script>";
export const WHATSAPP_DEMO = process.env.NEXT_PUBLIC_DEMO_WHATSAPP ||
  'https://wa.me/919999999999?text=Hi%20VentaIQ%2C%20I%20want%20a%20demo';
export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.aicrm.aicrm_mobile';
/** Flip to true only after the team confirms the Play listing is public. */
export const SHOW_STORE_LINKS = false;
export const FILM_SRC = '/marketing/ventaiq-film-720p.mp4';
export const FILM_CHAPTERS = [ // seconds, from marketing/launch-video/README.md
  { key: 'filmChMeet', at: 2.0 }, { key: 'filmChRespond', at: 5.0 }, { key: 'filmChAutomate', at: 6.6 },
  { key: 'filmChAction', at: 8.3 }, { key: 'filmChSync', at: 9.8 },
] as const satisfies readonly { key: LandingKey; at: number }[];
export const NAV_SECTIONS = ['problem', 'how', 'features', 'pricing', 'faq'] as const;
export function cx(...c: (string | false | null | undefined)[]) { return c.filter(Boolean).join(' '); }
export type DemoValues = { name: string; business: string; whatsapp: string; city: string; note: string };
export function buildDemoWhatsAppUrl(base: string, template: string, v: DemoValues): string {
  const msg = template.replace(/\{(name|business|whatsapp|city|note)\}/g, (_, k: keyof DemoValues) => v[k].trim() || '—');
  try { const u = new URL(base); u.searchParams.set('text', msg); return u.toString(); } catch { return base; }
}
```

### 3.5 `crops.ts` (every number in one place, all measured on the current files)

```ts
export const IMG = {
  appInbox:          { src: '/marketing/app-inbox.webp',            w: 2400, h: 1350 },
  appHandoff:        { src: '/marketing/app-handoff.webp',          w: 2400, h: 1350 },
  cropChat:          { src: '/marketing/crop-chat.webp',            w: 1272, h: 1060 },
  cropHandoffChat:   { src: '/marketing/crop-handoff-chat.webp',    w: 1272, h: 1200 },
  cropList:          { src: '/marketing/crop-list.webp',            w: 640,  h: 1560 },
  cropAiPanel:       { src: '/marketing/crop-ai-panel.webp',        w: 660,  h: 860 },
  cropAiPanelBefore: { src: '/marketing/crop-ai-panel-before.webp', w: 660,  h: 860 },
  cropFollowup:      { src: '/marketing/crop-followup.webp',        w: 880,  h: 1260 },
  cropToasts:        { src: '/marketing/crop-toasts.webp',          w: 896,  h: 298 },
  cropModules:       { src: '/marketing/crop-modules.webp',         w: 536,  h: 860 },  // NEW §3.11
  cropAiControls:    { src: '/marketing/crop-ai-controls.webp',     w: 660,  h: 600 },  // NEW §3.11
  mobileChat:        { src: '/marketing/mobile-chat.webp',          w: 900,  h: 1949 },
  mobileInbox:       { src: '/marketing/mobile-inbox.webp',         w: 900,  h: 1949 },
  filmPoster:        { src: '/marketing/ventaiq-film-poster.jpg',   w: 1280, h: 720 },
  mark:              { src: '/marketing/ventaiq-mark.webp',         w: 456,  h: 362 },
} as const;
export type Rect = { x: number; y: number; w: number; h: number }; // % of the natural image
export const RECT = {
  wipePanes:      { x: 23,  y: 7,    w: 69,   h: 80 },   // app-inbox / app-handoff: three panes, excludes sidebar + composer (vendor label)
  signalsRow:     { x: 3,   y: 33,   w: 94,   h: 15 },   // crop-ai-panel: BUYING SIGNALS row
  leadsBlock:     { x: 0,   y: 49,   w: 100,  h: 47 },   // crop-ai-panel: Known info → Next stage → Still to collect
  followupTop:    { x: 0,   y: 0,    w: 100,  h: 85 },   // crop-followup: everything above the buttons
  internalNote:   { x: 6,   y: 75.5, w: 88.5, h: 12.3 }, // crop-handoff-chat: 8:02 AM internal note box
} satisfies Record<string, Rect>;
export const RING = {
  aiSummary:   { x: 4.5,  y: 11.6, w: 91,   h: 12.2 },   // crop-ai-panel
  aiHotChip:   { x: 5.2,  y: 38.8, w: 14.8, h: 3.5 },    // crop-ai-panel (never label its number)
  aiKnownInfo: { x: 4.5,  y: 54.7, w: 92.4, h: 12.2 },   // crop-ai-panel
  chatBubble3: { x: 3.1,  y: 49.8, w: 37.9, h: 9.4 },    // crop-chat "Polished finish. Site is in Jaipur."
  pauseChip:   { x: 51.5, y: 60.3, w: 32.9, h: 7.7 },    // crop-ai-controls "Replying · Pause"
  noteBox:     { x: 6,    y: 75.5, w: 88.5, h: 12.3 },   // crop-handoff-chat
} satisfies Record<string, Rect>;
export const POINT = {
  heroReply:    { x: 61,   y: 28.4 },  // app-inbox: first AI reply bubble
  heroSummary:  { x: 82,   y: 53.8 },  // app-inbox: AI summary paragraph
  heroKnown:    { x: 79.6, y: 70.5 },  // app-inbox: KNOWN INFO
  listUnread:   { x: 93,   y: 31.9 },  // crop-list: Sharma Tiles unread badge
  bubble3End:   { x: 41,   y: 54.5 },  // crop-chat: right-middle of bubble 3
  knownInfoIn:  { x: 5.2,  y: 61 },    // crop-ai-panel: left-middle of known-info rows
} as const;
export const CHAT_REVEAL = [31, 49, 61, 79] as const;   // % of crop-chat height: bubble 1 / AI 1 / bubble 3 / AI 2
export const MODULE_ROWS = { broadcasts: 5.3, photoGallery: 16.0, agentReports: 27.0, agentHealth: 37.7,
  calls: 48.1, callReport: 58.8, metaAds: 69.5, products: 80.2, catalogues: 91.2, rowHeight: 10.7 } as const; // crop-modules
```

### 3.6 `context.tsx`

```ts
export interface FilmHandle { play(atSeconds?: number): void }
export interface MktContextValue {
  t: (key: LandingKey) => string; locale: LandingLocale; setLocale: (l: LandingLocale) => void; isRtl: boolean;
  theme: ThemeId; setTheme: (id: ThemeId, origin?: HTMLElement | null) => void;
  reducedMotion: boolean; systemReducedMotion: boolean; setUserReducedMotion: (v: boolean) => void;
  scrollToId: (id: string) => void;           // smooth unless reducedMotion; block 'start'
  whatsappUrl: string;
  houseLights: boolean; setHouseLights: (v: boolean) => void;
  film: React.MutableRefObject<FilmHandle | null>;   // Film registers; Hero pill calls film.current?.play()
}
export const MarketingProvider: React.Provider<MktContextValue | null>;
export function useMkt(): MktContextValue; // throws if missing
```

### 3.7 `hooks.ts`

Every hook is SSR-safe, with no `window` access during render. Callback refs make composing hooks easy.

| Hook | Signature | Behaviour |
|---|---|---|
| `useMergedRefs` | `(...refs) => (node) => void` | Composes refs. |
| `useInView` | `<T extends Element>(opts?: { threshold?: number; rootMargin?: string; once?: boolean }) => readonly [(n: T \| null) => void, boolean]` | One IntersectionObserver per call. With `once`, it disconnects after the first hit. |
| `useRevealGroup` | `<T extends HTMLElement>() => (n: T \| null) => void` | Observes all `[data-reveal]` descendants (threshold .15, rootMargin `0px 0px -10% 0px`) and adds `.is-in` once. |
| `useSectionLive` | `<T extends HTMLElement>() => (n: T \| null) => void` | Toggles the `data-live` attribute while the node intersects (rootMargin `200px 0px`). |
| `usePointerGlow` | `<T extends HTMLElement>() => (n: T \| null) => void` | One delegated passive `pointermove` per container, rAF-throttled. It writes `--mx` and `--my` (px, relative to the card) on `e.target.closest('.mkt-glow')`. It is a no-op unless `(hover: hover) and (pointer: fine)` matches and motion is not reduced. |
| `usePointerParallax` | `<T extends HTMLElement>(opts?: { lerp?: number }) => (n: T \| null) => void` | Writes `--px` and `--py` in [−1, 1] (lerp .08, rAF) on the node, from pointer position over the node. `--px` is inverted under RTL. Fine pointers only, not under reduced motion, and only while in view. |
| `useMediaQuery` | `(q: string, serverValue = false) => boolean` | `matchMedia` with a change listener. |
| `useMotionPreference` | `(rootRef) => { reduced; system; setUser(v) }` | Used by MarketingPage only. `reduced = system \|\| user`. It writes or removes `data-motion="reduce"` on the root in `useLayoutEffect` and listens to `matchMedia` changes. |
| `useLandingTheme` | `(rootRef, reduced) => { theme; setTheme(id, origin?) }` | Used by MarketingPage only. In `useLayoutEffect` on mount it reads storage (whitelist, try/catch) and writes `root.dataset.theme` (always present after mount). `setTheme` follows §2.1. |
| `useActiveSection` | `(ids: readonly string[]) => string \| null` | One IntersectionObserver over the ids, rootMargin `-45% 0px -50% 0px`. Returns the id currently in the centre band. |
| `useScrolled` | `(threshold = 24) => boolean` | Passive scroll listener, rAF. |
| `useBodyScrollLock` | `(locked: boolean) => void` | Sets and restores `document.documentElement.style.overflow`. |

### 3.8 `primitives.tsx` (exact names and props)

```ts
Section(props: { id?: string; labelledBy?: string; ariaLabel?: string; tone?: 'default' | 'elevated';
  className?: string; children: ReactNode })      // <section class="mkt-section …"> + useSectionLive + useRevealGroup + usePointerGlow
Container(props: { wide?: boolean; className?: string; children: ReactNode })
SectionHeader(props: { id: string; kicker: string; title: string; lead?: string; align?: 'start' | 'center';
  as?: 'h2' | 'h3'; className?: string; children?: ReactNode })  // children render after lead (e.g. a quote)
Kicker(props: { children: ReactNode; as?: 'p' | 'span' })
Button(props: { variant?: 'primary' | 'secondary' | 'ghost' | 'wa' | 'link'; size?: 'sm' | 'md' | 'lg';
  href?: string /* '/x' → next/link; '#id' → <a> + scrollToId; 'http…' → target=_blank rel="noopener noreferrer" */;
  onClick?: (e: React.MouseEvent) => void; type?: 'button' | 'submit'; arrow?: boolean; icon?: ReactNode;
  block?: boolean; className?: string; children: ReactNode; 'aria-label'?: string; id?: string })
Pill(props: { tag?: string; children: ReactNode; onClick?: () => void; href?: string; className?: string })
GlowCard(props: { as?: 'div' | 'article' | 'li'; variant?: 'default' | 'featured' | 'plain'; className?: string;
  children: ReactNode } & HTMLAttributes)
Plate(props: { className?: string; children: ReactNode })                 // dir="ltr"
reveal(i?: number): { 'data-reveal': ''; style: CSSProperties }           // spread helper
Shot(props: { img: ImgDef; alt: string; sizes: string; className?: string; badge?: boolean })  // next/image, lazy
PhoneFrame(props: { img: ImgDef; alt: string; width: string /* css */; sizes: string; className?: string })  // next/image, lazy
Crop(props: { img: ImgDef; rect: Rect; alt: string; className?: string; children?: ReactNode /* rings */ })  // plain <img loading=lazy decoding=async>
Ring(props: { rect: Rect; label?: string; pulse?: boolean })
RealBadge(props: { className?: string })
Wordmark(props: { size?: 'sm' | 'md' | 'lg'; withMark?: boolean })      // mark img (alt "") + "Venta" + <span class="mkt-iq">IQ</span>
Marquee(props: { items: ReactNode[]; durationS?: number; label: string; className?: string })
Beam(props: { variant?: 'hero' | 'mini'; className?: string })
Horizon(props: { variant: 'hero' | 'plinth' | 'sunrise'; className?: string })
StarField(props: { heightPx: number; density?: 'hero' | 'sparse'; className?: string })
Grain(props: { className?: string })
CheckList(props: { items: string[]; className?: string })
Arrow(props: { size?: number })                                           // IconArrowRight + mkt-flip-rtl
VisuallyHidden(props: { children: ReactNode; as?: 'span' | 'p' | 'h2' })
```

Image rule:
- `app-*` and `mobile-*` go through `next/image` (`Image` or `getImageProps`), never with `quality`, `priority` or `preload`.
- `crop-*`, the poster and the mark use plain `<img loading="lazy" decoding="async" width height>`, because they are already 2× and small. The mark in the nav is `loading="eager"`.

### 3.9 `MarketingPage.tsx` (thin composition; owns demo state, locale, theme, motion, house lights)

```tsx
'use client';
export default function MarketingPage({ fontVars }: { fontVars: string }) {
  const { t, locale, setLocale } = useLandingI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  const motion = useMotionPreference(rootRef);
  const { theme, setTheme } = useLandingTheme(rootRef, motion.reduced);
  const [houseLights, setHouseLights] = useState(false);
  const [demo, setDemo] = useState<{ status: 'idle' | 'ready'; values: DemoValues | null }>({ status: 'idle', values: null });
  const film = useRef<FilmHandle | null>(null);
  useLayoutEffect(() => { rootRef.current?.setAttribute('data-js', ''); }, []);
  useEffect(() => { document.documentElement.setAttribute('data-mantine-color-scheme', 'dark'); }, []); // kept
  const scrollToId = useCallback((id: string) => document.getElementById(id)?.scrollIntoView({ behavior: motion.reduced ? 'auto' : 'smooth', block: 'start' }), [motion.reduced]);
  const ctx = useMemo(() => ({ /* MktContextValue */ }), [/* deps */]);
  return (
    <div ref={rootRef} className={cx('mkt', fontVars, locale === 'ar' && 'mkt--rtl')}
         data-house-lights={houseLights ? '' : undefined} suppressHydrationWarning>
      <div hidden dangerouslySetInnerHTML={{ __html: MKT_BOOT_SCRIPT }} />
      <MarketingProvider value={ctx}>
        <Nav />                       {/* renders skip link + header */}
        <main id="main" tabIndex={-1}>
          <Hero /><CapabilityStrip /><Problem /><NightShift /><Features /><Film /><OnTheFloor />
          <Why /><Pricing /><Faq />
          <Demo state={demo} onSubmit={(values) => setDemo({ status: 'ready', values })}
                onEdit={() => setDemo((d) => ({ status: 'idle', values: d.values }))} />
          <Finale />
        </main>
        <Footer /><StickyBar />
      </MarketingProvider>
    </div>
  );
}
```

The order above is **fixed**. Removed from the page:
- the hand-made HTML chat mock;
- Social proof (placeholders);
- the standalone One-pager (its `one1`–`one6` move to Why → "At a glance");
- the old Industries section (moved into Why).

### 3.10 i18n

#### 3.10.1 New keys

Add every key below to `en` (`as const`) **and** `hi` (typed `Dict`) in `frontend/src/i18n/landing.ts`. Other locales fall back to `en`.

| Key | en | hi |
|---|---|---|
| skipToContent | Skip to content | मुख्य सामग्री पर जाएँ |
| navLabel | Primary | मुख्य मेनू |
| brandHome | VentaIQ home | VentaIQ होम |
| menuOpen | Open menu | मेनू खोलें |
| menuClose | Close menu | मेनू बंद करें |
| themeLabel | Theme | थीम |
| themeChange | Change theme | थीम बदलें |
| themeSovereign | Sovereign | सॉवरेन |
| themeSovereignDesc | Navy and gold, the house colours | नेवी और गोल्ड — VentaIQ के अपने रंग |
| themeGalaxy | Black Galaxy | ब्लैक गैलेक्सी |
| themeGalaxyDesc | Granite black with gold flecks | सुनहरे कणों वाला ग्रेनाइट जैसा काला |
| themeIndigo | Indigo Hour | इंडिगो आवर |
| themeIndigoDesc | The product's own violet, after dark | प्रोडक्ट का अपना बैंगनी रंग, रात वाला |
| themeStatuario | Statuario | स्टैचुआरियो |
| themeStatuarioDesc | Warm marble daylight | मार्बल जैसी गुनगुनी दिन की रोशनी |
| motionToggle | Reduce motion | एनिमेशन कम करें |
| motionSystem | Your device already asks for reduced motion | आपके डिवाइस में पहले से कम एनिमेशन चुना है |
| quickActions | Quick actions | तुरंत करें |
| whatsappShort | WhatsApp | व्हाट्सऐप |
| footerNavLabel | Footer | फ़ुटर |
| footerApps | Apps | ऐप्स |
| footerWebApp | Web app | वेब ऐप |
| footerAndroid | Android app | एंड्रॉइड ऐप |
| heroPillTag | Film | फ़िल्म |
| heroPill | Meet VentaIQ, your Agentic CRM | मिलिए VentaIQ से — आपका एजेंटिक CRM |
| heroPillCta | Watch the film | फ़िल्म देखें |
| heroMicro | Works on your WhatsApp numbers · Web, Android & iOS · Humans stay in control | आपके व्हाट्सऐप नंबरों पर · वेब, एंड्रॉइड और iOS · कंट्रोल आपकी टीम के हाथ में |
| heroCallout1 | AI replies after hours | दुकान बंद, फिर भी एआई जवाब देता है |
| heroCallout2 | AI summary & buying signals | एआई सारांश और खरीद संकेत |
| heroCallout3 | Lead details, collected by AI | लीड की जानकारी, एआई ने जुटाई |
| altHero | VentaIQ product screen: Ramesh Granite's WhatsApp enquiry for Black Galaxy slabs, answered by the AI assistant | VentaIQ प्रोडक्ट स्क्रीन: ब्लैक गैलेक्सी स्लैब के लिए रमेश ग्रेनाइट की व्हाट्सऐप पूछताछ, जिसका जवाब एआई असिस्टेंट ने दिया |
| realScreens | Real product screens · demo workspace | असली प्रोडक्ट स्क्रीन · डेमो वर्कस्पेस |
| capLabel | Inside VentaIQ | VentaIQ के अंदर |
| cap1 | Unified WhatsApp inbox | एक व्हाट्सऐप इनबॉक्स |
| cap2 | AI auto-replies | एआई ऑटो-रिप्लाई |
| cap3 | AI summary per chat | हर चैट का एआई सारांश |
| cap4 | Buying signals | खरीद संकेत |
| cap5 | Lead fields the AI collects | एआई द्वारा जुटाई लीड जानकारी |
| cap6 | Automatic stage moves | स्टेज अपने आप आगे |
| cap7 | Scheduled follow-ups | शेड्यूल्ड फॉलो-अप |
| cap8 | Tasks & escalations | टास्क और एस्केलेशन |
| cap9 | Catalog in chat | चैट में कैटलॉग |
| cap10 | Call recordings | कॉल रिकॉर्डिंग |
| cap11 | Broadcasts | ब्रॉडकास्ट |
| cap12 | Agent reports | एजेंट रिपोर्ट |
| problemGloss | An enquiry came in at night… by morning, a competitor had the deal. | रात को पूछताछ आई… सुबह तक डील किसी कॉम्पिटिटर ने ले ली। |
| problem1Title | Night enquiries go cold | रात की पूछताछ ठंडी पड़ जाती है |
| problem2Title | Too many numbers, no single view | कई नंबर, एक जगह कुछ नहीं |
| problem3Title | Spreadsheets give up | एक्सेल साथ छोड़ देता है |
| problem4Title | Hiring doesn't scale | हर बार नया एजेंट रखना महंगा |
| storyRailLabel | Story chapters | कहानी के अध्याय |
| ch1Label | After hours | दुकान बंद होने के बाद |
| ch1Title | A buyer asks for a rate | खरीदार रेट पूछता है |
| ch1Body | Ramesh Granite messages about Black Galaxy slabs long after the showroom has closed. It lands in the same inbox as every other number. | शोरूम बंद होने के काफ़ी बाद रमेश ग्रेनाइट ब्लैक गैलेक्सी स्लैब के बारे में मैसेज करते हैं। यह बाकी सभी नंबरों वाले उसी इनबॉक्स में आता है। |
| ch2Label | Moments later | कुछ ही पलों में |
| ch2Title | The AI assistant replies | एआई असिस्टेंट जवाब देता है |
| ch2Body | It answers on your WhatsApp number, asks for the missing size and city, and uses every new detail in the next reply. | यह आपके व्हाट्सऐप नंबर से जवाब देता है, बाकी साइज़ और शहर पूछता है, और हर नई जानकारी अगले जवाब में इस्तेमाल करता है। |
| ch3Label | While it chats | बातचीत के साथ-साथ |
| ch3Title | Intent becomes a lead | दिलचस्पी बनती है लीड |
| ch3Body | A plain-language summary, buying signals, the facts collected so far and the next stage update beside the chat. | आसान भाषा में सारांश, खरीद संकेत, अब तक जुटाई जानकारी और अगला स्टेज — सब चैट के बगल में अपडेट होते हैं। |
| ch4Label | Before morning | सुबह से पहले |
| ch4Title | A follow-up is planned | फॉलो-अप तय हो जाता है |
| ch4Body | Pick a time and attach your rate card. At that time, the AI sends the planned message to the customer. | समय चुनें और अपना रेट कार्ड जोड़ें। उसी समय एआई तय किया गया मैसेज ग्राहक को भेज देता है। |
| ch5Label | By morning | सुबह तक |
| ch5Title | Your team takes over | अब आपकी टीम संभालती है |
| ch5Body | A team-only internal note assigns the chat to Priyanka for the morning close — with the full history. | सिर्फ़ टीम को दिखने वाला इंटरनल नोट चैट को सुबह की क्लोज़िंग के लिए प्रियंका को सौंप देता है — पूरी हिस्ट्री के साथ। |
| handoffNight | After hours | रात में |
| handoffMorning | By morning | सुबह तक |
| handoffSlider | Compare the inbox after hours and by morning | रात और सुबह के इनबॉक्स की तुलना करें |
| handoffHint | Drag to compare | तुलना के लिए खींचें |
| altStoryChat | Chat where the AI assistant answers a late-night enquiry for Black Galaxy slabs | चैट जिसमें एआई असिस्टेंट ब्लैक गैलेक्सी स्लैब की देर रात की पूछताछ का जवाब देता है |
| altStoryPanel | AI panel for the same lead: summary, buying signals, known info and next stage | उसी लीड का एआई पैनल: सारांश, खरीद संकेत, ज्ञात जानकारी और अगला स्टेज |
| altStoryFollowup | Next follow-up form with a planned message and a rate card for the AI to send | अगले फॉलो-अप का फ़ॉर्म, जिसमें तय मैसेज और एआई के भेजने के लिए रेट कार्ड है |
| altStoryToasts | Confirmations: follow-up scheduled and a task added | पुष्टि: फॉलो-अप शेड्यूल हुआ और एक टास्क जुड़ा |
| altHandoffNight | The VentaIQ inbox after hours, with the AI assistant's replies to Ramesh Granite | रात में VentaIQ इनबॉक्स, रमेश ग्रेनाइट को एआई असिस्टेंट के जवाबों के साथ |
| altHandoffMorning | The same inbox by morning: an internal note assigns the chat to Priyanka | सुबह तक वही इनबॉक्स: इंटरनल नोट चैट को प्रियंका को सौंपता है |
| altHandoffChat | The chat by morning, ending with a team-only internal note | सुबह तक की चैट, जो सिर्फ़ टीम को दिखने वाले इंटरनल नोट पर खत्म होती है |
| featuresLeadV2 | Everything a WhatsApp sales floor needs — one inbox, with AI doing the busywork and your team in charge. | व्हाट्सऐप सेल्स फ्लोर की हर ज़रूरत — एक इनबॉक्स, जहाँ भागदौड़ वाला काम एआई करता है और फ़ैसले आपकी टीम लेती है। |
| bentoToggleLabel | Show the AI panel | एआई पैनल दिखाएँ |
| bentoBefore | First message | पहला मैसेज |
| bentoAfter | After finish & city | फ़िनिश और शहर के बाद |
| featAiState | The same lead, as the AI learns more | वही लीड, जैसे-जैसे एआई और जानता है |
| noteSummary | AI summary written | एआई सारांश तैयार |
| noteScore | Buying signals updated | खरीद संकेत अपडेट |
| noteLearned | Finish and city learned | फ़िनिश और शहर दर्ज |
| featInboxMulti | Several WhatsApp numbers, one shared inbox | कई व्हाट्सऐप नंबर, एक साझा इनबॉक्स |
| featFollowNote | At the time you set, the AI can send the planned message with your photo or video. | आपके तय समय पर एआई तय किया गया मैसेज आपकी फोटो या वीडियो के साथ भेज सकता है। |
| bentoLeadsBody | Leads and stages live next to the chat — and move to the next stage automatically once the AI has collected what it needs. | लीड और स्टेज चैट के बगल में रहते हैं — और ज़रूरी जानकारी मिलते ही एआई लीड को अपने आप अगले स्टेज पर ले जाता है। |
| bentoStagesLabel | Pipeline stages: New, Qualified, Won | पाइपलाइन स्टेज: नया, क्वालिफाइड, जीता |
| featControlTitle | Humans stay in control | कंट्रोल इंसानों के पास |
| featControlLead | Pause the AI on any chat, assign a teammate, and keep internal notes private to your team. | किसी भी चैट पर एआई रोकें, टीम के साथी को सौंपें, और इंटरनल नोट सिर्फ़ टीम तक रखें। |
| altFeatAiBefore | AI panel after the first message: warm buying signals and the material known | पहले मैसेज के बाद एआई पैनल: वॉर्म खरीद संकेत और मटीरियल की जानकारी |
| altFeatAiAfter | AI panel after the customer shared finish and city: a summary, hot buying signals and more known info | ग्राहक के फ़िनिश और शहर बताने के बाद एआई पैनल: सारांश, हॉट खरीद संकेत और ज़्यादा जानकारी |
| altFeatInbox | Inbox list with hot and warm leads, city tags and a human-requested chat | इनबॉक्स सूची: हॉट और वॉर्म लीड, शहर टैग और इंसान से बात चाहने वाली चैट |
| altFeatFollow | Follow-up form with a planned message, date and marketing material | फॉलो-अप फ़ॉर्म: तय मैसेज, तारीख और मार्केटिंग मटीरियल |
| altFeatLeads | Known info, next stage and details still to collect | ज्ञात जानकारी, अगला स्टेज और जो जानकारी अभी बाकी है |
| altFeatModules | VentaIQ menu with Broadcasts, Photo Gallery, Agent Reports, Calls and Catalogues | VentaIQ मेनू: ब्रॉडकास्ट, फोटो गैलरी, एजेंट रिपोर्ट, कॉल और कैटलॉग |
| altFeatControl | Lead controls with the assigned agent and the AI "Replying · Pause" switch, above a team-only internal note | लीड कंट्रोल: असाइन किया गया एजेंट और एआई का "Replying · Pause" स्विच, नीचे सिर्फ़ टीम वाला इंटरनल नोट |
| filmKicker | The film | फ़िल्म |
| filmTitle | Meet VentaIQ. Your Agentic CRM. | मिलिए VentaIQ से। आपका एजेंटिक CRM. |
| filmLead | Eighteen seconds of the real product: a WhatsApp enquiry answered with context, a follow-up planned, and the same chat on web and mobile. | असली प्रोडक्ट के अठारह सेकंड: संदर्भ के साथ जवाब दी गई व्हाट्सऐप पूछताछ, तय हुआ फॉलो-अप, और वही चैट वेब और मोबाइल पर। |
| filmPlay | Play the film (with sound) | फ़िल्म चलाएँ (आवाज़ के साथ) |
| filmDuration | 0:18 | 0:18 |
| filmDesc | An 18-second launch film with music and on-screen text, no voice-over. Scattered WhatsApp chats come together in the VentaIQ inbox; the AI replies with context, plans the next follow-up and turns the conversation into a summary and buying signals; the same chat appears on web and mobile. It ends with "Sell smarter with VentaIQ." | 18 सेकंड की लॉन्च फ़िल्म — संगीत और स्क्रीन पर लिखे टेक्स्ट के साथ, बिना वॉइस-ओवर। बिखरी व्हाट्सऐप चैट VentaIQ इनबॉक्स में एक जगह आती हैं; एआई संदर्भ के साथ जवाब देता है, अगला फॉलो-अप तय करता है और बातचीत को सारांश और खरीद संकेतों में बदलता है; वही चैट वेब और मोबाइल पर दिखती है। अंत में: "Sell smarter with VentaIQ." |
| filmChaptersLabel | Jump to a moment in the film | फ़िल्म के किसी हिस्से पर जाएँ |
| filmChMeet | Meet VentaIQ | मिलिए VentaIQ से |
| filmChRespond | Respond with context | संदर्भ के साथ जवाब |
| filmChAutomate | Automate the next move | अगला कदम ऑटोमेट करें |
| filmChAction | Turn conversations into action | बातचीत को काम में बदलें |
| filmChSync | Web. Mobile. Always in sync. | वेब. मोबाइल. हमेशा साथ-साथ. |
| mobileKicker | On the floor | फ़्लोर पर |
| mobileTitle | Managers on the web. Agents on their phones. | मैनेजर वेब पर। एजेंट अपने फ़ोन पर। |
| mobileLead | The same inbox, AI summary and internal notes in the Android and iOS app — so the morning close can happen from the showroom, the yard or the site. | वही इनबॉक्स, एआई सारांश और इंटरनल नोट एंड्रॉइड और iOS ऐप में — ताकि सुबह की क्लोज़िंग शोरूम, यार्ड या साइट से हो सके। |
| mobileAndroid | Get it for Android | एंड्रॉइड पर पाएँ |
| altMobileInbox | VentaIQ mobile inbox: Priyanka's open chats with Ramesh Granite at the top | VentaIQ मोबाइल इनबॉक्स: प्रियंका की खुली चैट, सबसे ऊपर रमेश ग्रेनाइट |
| altMobileChat | The same conversation in the mobile app, ending with a team-only internal note | मोबाइल ऐप में वही बातचीत, आख़िर में सिर्फ़ टीम वाला इंटरनल नोट |
| whyLeadControl | Humans stay in control: pause AI, assign agents, leave internal notes. VentaIQ takes the first reply and the follow-ups, so your people spend their day closing. | कंट्रोल इंसानों के पास रहता है: एआई रोकें, एजेंट असाइन करें, इंटरनल नोट छोड़ें। पहला जवाब और फॉलो-अप VentaIQ संभालता है, ताकि आपकी टीम दिन भर डील क्लोज़ करे। |
| glanceTitle | At a glance | एक नज़र में |
| pricingLeadV2 | No price list here: every plan is quoted for your team's size and setup. | यहाँ कोई रेट लिस्ट नहीं: हर प्लान आपकी टीम के आकार और सेटअप के हिसाब से कोट होता है। |
| faqMoreTitle | Still deciding? | अभी सोच रहे हैं? |
| faqMoreBody | Ask us anything on WhatsApp. | व्हाट्सऐप पर हमसे कुछ भी पूछें। |
| demoSeeTitle | In your walkthrough | आपके वॉकथ्रू में |
| demoSee1 | Your WhatsApp enquiries in one inbox | आपकी व्हाट्सऐप पूछताछ एक इनबॉक्स में |
| demoSee2 | AI replies and the AI summary on a real chat | असली चैट पर एआई जवाब और एआई सारांश |
| demoSee3 | Leads, stages and follow-ups for your team | आपकी टीम के लिए लीड, स्टेज और फॉलो-अप |
| demoThanksTitle | One last step | बस एक कदम और |
| demoThanksBody | Send these details to us on WhatsApp to confirm your demo slot. | डेमो का समय पक्का करने के लिए ये जानकारी हमें व्हाट्सऐप पर भेजें। |
| demoSendWa | Send on WhatsApp | व्हाट्सऐप पर भेजें |
| demoEdit | Edit details | जानकारी बदलें |
| demoWaTemplate | Hi VentaIQ, I would like a demo. Name: {name} · Business: {business} · City: {city} · WhatsApp: {whatsapp} · Enquiries/day: {note} | नमस्ते VentaIQ, मुझे डेमो चाहिए। नाम: {name} · बिज़नेस: {business} · शहर: {city} · व्हाट्सऐप: {whatsapp} · रोज़ की पूछताछ: {note} |

#### 3.10.2 Reused keys (unchanged)

- **Nav and CTAs:** `navProblem`, `navHow`, `navFeatures`, `navPricing`, `navFaq`, `login`, `bookDemo`, `bookFreeDemo`, `seeHow`.
- **Hero:** `heroTitle`, `heroSub`.
- **Problem:** `problemKicker`, `problemHinglish`, `problemTitle`, `problemLead`, `problem1`–`4`.
- **How it works:** `howKicker`, `howTitle`, `howLead`, `how1Title`, `how2Title`, `how3Title`.
- **Features:**
  - `productKicker`, `featuresTitle`
  - `featInboxTitle`, `featInboxLead`, `featInbox2`–`4`
  - `featAiTitle`, `featAiLead`, `featAi1`–`4`
  - `featLeadsTitle`, `featLeads1`–`2`, `chipNew`, `chipQualified`, `chipWon`
  - `featFollowTitle`, `featFollowLead`, `featFollow1`–`2`
  - `featCatalogTitle`, `featCatalogLead`, `featCatalog1`–`3`
  - `featWeb3`
- **Why:** `whyKicker`, `whyTitle`, `whyLead2`, `industriesKicker`, `industriesTitle`, `ind1`–`6`, `one1`–`6`.
- **Pricing:** `pricingKicker`, `pricingTitle`, `planStarter`/`planStarterTag`/`planStarter1`–`3`, `planGrowth`/`planGrowthTag`/`planGrowth1`–`4`, `planTeam`/`planTeamTag`/`planTeam1`–`3`, `talkToUs`.
- **FAQ:** `faqKicker`, `faqTitle`, `faq1Q`–`faq5A`.
- **Demo:** `demoKicker`, `demoHinglish`, `demoTitle`, `demoLead`, `phName`, `phBusiness`, `phWhatsapp`, `phCity`, `phNote` (now used as visible labels), `demoNote`.
- **Finale:** `finalHinglish`, `finalTitle`, `finalSub`, `whatsappUs`, `loginApp`.
- **Footer and dock:** `footerTag`, `footerProduct`, `footerCompany`, `footerContact`, `footerPrivacy`, `stickyDemo`, `language`.

#### 3.10.3 Keys that must NOT render

Keep these in every dictionary, because other locales reference them. QA greps for them (§6).

| Keys | Reason |
|---|---|
| `proofKicker`, `proofTitle`, `proofLead`, `quote1`–`3`, `cite1`–`3` | Placeholder testimonials |
| `onepagerTitle`, `onepagerLead` | Section removed |
| `one7`, `whyLead1` | ROI claims |
| `pricingLead` | Reads as an internal note |
| `demoThanks` | Contains a developer note, and claims receipt |
| `how2Body` | Contains "10pm" |
| `featuresLead` | Salesforce comparison |
| `featInbox1` | Names an unofficial API and a vendor |
| `featLeadsLead` | "forecast" is unverified |
| `featLeads3`, `featLeads4`, `featFollow3`, `featFollow4` | Unverified features |
| `chipOpen`, `chipWa`, `chipHuman`, `chipOverdue`, `chipDue` | Invented numbers and names |
| `mock*` | The mock is removed |
| `featAiQuote`, `featInboxPanel`, `featAiPanel`, `featLeadsPanel`, `featFollowPanel`, `featCatalogPanel`, `featWebPanel` | Old placeholder panels |
| `featWeb1`, `featWeb2`, `how1Body`, `how3Body`, `featWebTitle`, `featWebLead` | Superseded by the story and On the floor |

### 3.11 Asset tool: two dedicated crops (no CSS-cropping of 2400px images on small tiles)

In `marketing/site-redesign/tools/make_assets.py`, add these entries to `WEB`:

```python
"crop-modules":     ("inbox-overview", (0, 650, 268, 430), 536),    # sidebar: Broadcasts → Catalogues (536×860)
"crop-ai-controls": ("inbox-overview", (1408, 101, 330, 300), 660), # AI panel top: Call/Copy, Stage, Assigned, "Replying · Pause", Open lead (660×600)
```

Add an optional name filter (`python3 …/make_assets.py crop-modules crop-ai-controls`) so the existing
files are not re-encoded. Run it, check both outputs visually, and commit them. The design lead verified
these rectangles on the source capture.

### 3.12 Stubs

For each section in §4, create:

- **`sections/<Name>.tsx`:** `'use client'`, imports its CSS file, and renders the section element with its DOM id and heading id. For example, `<Section id="pricing" labelledBy="mkt-h-pricing">` containing `<h2 id="mkt-h-pricing">{t('pricingTitle')}</h2>`.
- **`app/marketing-sections/<name>.css`:** a single comment line.

Nav and footer anchors must work from day one.

---

## 4. Sections and ownership

**Shared conventions:**
- Every section root is `Section` (or `<header>`/`<footer>`). Each section heading uses the id `mkt-h-<id>`.
- Body copy is never wider than 62ch.
- Every product image has a translated alt, or `alt=""` plus `aria-hidden` when it is decorative or duplicated.

**Cross-unit DOM contract** (do not rename):

| Item | Value |
|---|---|
| Section ids | `#top`, `#problem`, `#how`, `#handoff`, `#features`, `#film`, `#mobile`, `#why`, `#pricing`, `#faq`, `#demo`, `#mkt-finale` |
| Hero CTA row | `#mkt-hero-ctas` |
| Theme panel | `#mkt-theme-panel` |
| Root attributes | `data-theme`, `data-motion`, `data-js`, `data-house-lights` |

| Unit | Sections | Files (TSX in `frontend/src/components/marketing/sections/`, CSS in `frontend/src/app/marketing-sections/`) | Class prefix |
|---|---|---|---|
| **U1 Shell** | Nav (+ skip link, mobile sheet), ThemeSwitcher, Footer, StickyBar | `Nav.tsx`+`nav.css`, `ThemeSwitcher.tsx`+`theme-switcher.css`, `Footer.tsx`+`footer.css`, `StickyBar.tsx`+`sticky-bar.css` | `.mkt-topbar-`, `.mkt-theme-`, `.mkt-foot-`, `.mkt-dock-` |
| **U2 Hero** | Hero, Capability strip | `Hero.tsx`+`hero.css`, `CapabilityStrip.tsx`+`capability-strip.css` | `.mkt-hero-`, `.mkt-strip-` |
| **U3 Story** | Problem, The Night Shift (+ compare wipe) | `Problem.tsx`+`problem.css`, `NightShift.tsx`+`night-shift.css` | `.mkt-problem-`, `.mkt-story-`, `.mkt-wipe-` |
| **U4 Product** | Features bento, On the floor | `Features.tsx`+`features.css`, `OnTheFloor.tsx`+`on-the-floor.css` | `.mkt-bento-`, `.mkt-floor-` |
| **U5 Decide** | Why + Industries, Pricing, FAQ | `Why.tsx`+`why.css`, `Pricing.tsx`+`pricing.css`, `Faq.tsx`+`faq.css` | `.mkt-why-`, `.mkt-plans-`, `.mkt-faq-` |
| **U6 Convert** | Film, Demo, Finale | `Film.tsx`+`film.css`, `Demo.tsx`+`demo.css`, `Finale.tsx`+`finale.css` | `.mkt-film-`, `.mkt-demo-`, `.mkt-finale-` |

The same prefix applies to `@keyframes` (for example `mkt-hero-ignite`) and to `@property` names (for
example `--mkt-story-reveal`).

### 4.1 U1: Nav, ThemeSwitcher, Footer, StickyBar

#### Nav (`<header class="mkt-topbar">`, no id)

**Skip link.** The first element is `<a class="mkt-skip" href="#main">{t('skipToContent')}</a>`.

**Desktop (≥1024px): fixed floating capsule.**
- `.mkt-topbar-capsule`: fixed, `top: 16px`, centred, `width: min(1200px, 100% - 2*var(--mkt-gutter))`, height 56, radius 999, padding-inline 8 10.
- **States:**
  - At the top: transparent with no border.
  - Once `useScrolled(24)` is true: `class="mkt-glass"` applies `background: var(--mkt-glass); backdrop-filter: blur(16px) saturate(140%)`, a GlowCard hairline `::before`, and `box-shadow: 0 12px 40px -12px var(--mkt-shadow)`, transitioning over 240ms.
  - While `.mkt[data-house-lights]`: `transform: translateY(-140%)` over 320ms.
- **Left:** a brand link `href="/"` with `aria-label={t('brandHome')}`, containing `<Wordmark size="sm" withMark />`. The mark is 30×24 from `ventaiq-mark.webp` (eager, `alt=""`). The wordmark is Sora 700 18px, -0.03em.
- **Centre:** `<nav aria-label={t('navLabel')}>` with links `navProblem`→`#problem`, `navHow`→`#how`, `navFeatures`→`#features`, `navPricing`→`#pricing`, `navFaq`→`#faq`.
  - Each link is a real `<a href="#…">` whose `onClick` calls `preventDefault` and then `scrollToId`.
  - Style: Manrope 600 14px, `--mkt-text-muted`, hover `--mkt-text`, padding 8 12, `white-space: nowrap`.
  - **Scroll-spy:** `useActiveSection(NAV_SECTIONS)` sets `aria-current="true"` on the active link. A 32px-high `--mkt-surface-2` pill (radius 999) slides behind it. JS measures `offsetLeft` and `offsetWidth` into `--spy-x` and `--spy-w`, and the pill transitions `transform` and `width` over 300ms `--mkt-ease-out`. It is hidden when there is no active section.
  - Below 1200px, hide `navProblem` and `navFaq`.
- **Right:** `<ThemeSwitcher />` (orb), then the language select, then `login` (`Button variant="ghost" size="sm" href="/login"`), then `bookDemo` (`Button variant="primary" size="sm" href="#demo"`).
  - The language select is a native `<select aria-label={t('language')}>` styled as a 36px pill. It has `IconWorld` 16px at inline-start and a chevron at inline-end, `background: var(--mkt-secondary-bg)`, 1px `--mkt-border`, and the options come from `LANDING_LOCALE_LABELS`.

**Mobile/tablet (<1024px).**
- A full-width bar, height 60, `top: 0`, always glass, padding-inline 16.
- Brand at the start. At the end: the orb (36) and a menu button (44×44, `IconMenu2`, `aria-label={t('menuOpen')}`, `aria-haspopup="dialog"`).
- **No Login or Book a demo in the bar.** This fixes the baseline overflow at 390px; the dock and the sheet carry them.
- **Sheet:** a native `<dialog class="mkt-topbar-sheet">` opened with `showModal()`, which gives a focus trap, Esc and an inert background for free. `useBodyScrollLock(open)`.
  - Look: full-screen, `background: color-mix(in oklab, var(--mkt-bg) 96%, transparent)`.
  - Header row: brand plus a close button (`IconX`, `aria-label={t('menuClose')}`).
  - Then five links as 56px rows (Sora 600 24px, hairline separators). Clicking a link closes the dialog, then scrolls.
  - Then the language select (full width, 48px), `login` (secondary lg, block → `/login`) and `bookDemo` (primary lg, block → `#demo`).
  - Open animation: `clip-path: inset(0 0 100% 0)` → `inset(0)` over 420ms `--mkt-ease-out`. None under reduced motion.
  - Focus returns to the menu button on close.

**RTL.** The capsule mirrors via flex order. The globe icon and chevron swap sides through logical padding.

#### ThemeSwitcher

Exactly as §2.4. Export `default function ThemeSwitcher({ variant = 'orb' }: { variant?: 'orb' | 'swatches' })`.
Use `useMkt().theme`, `setTheme(id, orbRef.current)`, `reducedMotion`, `systemReducedMotion`, `setUserReducedMotion`.

#### Footer (`<footer class="mkt-foot">`)

**Layout.**
- Top gradient hairline; padding 80px top, 40px bottom; a container grid `2fr 1fr 1fr 1.2fr`, gap 40.
- **Col 1:** `<Wordmark size="md" withMark />`, `footerTag` (14px muted, max 32ch), and `© {year} VentaIQ` (13px dim).
- **Col 2:** heading `footerProduct` (kicker), then links `navHow`→`#how`, `navFeatures`→`#features`, `navPricing`→`#pricing`, `login`→`/login`.
- **Col 3:** heading `footerCompany`, then links `footerContact`→`#demo`, `whatsappShort`→`whatsappUrl` (external), `footerPrivacy`→`/privacy`.
- **Col 4:** heading `footerApps`, then `footerWebApp`→`/login` and, only if `SHOW_STORE_LINKS`, `footerAndroid`→`PLAY_STORE_URL`. Below them, `<ThemeSwitcher variant="swatches" />` and a second language select (36px pill).
- Wrap the link columns in `<nav aria-label={t('footerNavLabel')}>`.

**Watermark.**
- `aria-hidden`, below the grid: "Venta" plus "IQ" in Sora 800, `font-size: clamp(96px, 22vw, 320px)`, -0.06em, line-height .8.
- Fill: `linear-gradient(180deg, color-mix(in oklab, var(--mkt-text) 9%, transparent), transparent 80%)`. "IQ" uses the same gradient as the gold at 14%.
- A wrapper with `overflow: hidden; height: 0.62em` shows only the top 62%.

**Mobile.** Two columns, with Col 1 spanning both. `padding-bottom: calc(112px + env(safe-area-inset-bottom))`, so the dock never covers links.

#### StickyBar (dock, <768px only)

**Layout.**
- `<div class="mkt-dock" role="group" aria-label={t('quickActions')}>`.
- Fixed; `inset-inline: 12px; bottom: calc(12px + env(safe-area-inset-bottom))`; height 64; radius 999; glass (`--mkt-glass` plus `blur(16px)`) with a hairline; padding 6, gap 8.
- Two buttons: `stickyDemo` (primary md, flex 1.4, → `#demo`) and `whatsappShort` (wa md, flex 1, → `whatsappUrl`).

**Visibility.**
- The dock is hidden with `translateY(140%)` and `visibility` toggled after the transition (320ms `--mkt-ease-out`).
- It is **visible only when every one of these holds:**
  - `#mkt-hero-ctas` is out of view;
  - `#demo` is less than 25% visible;
  - `#mkt-finale` is less than 25% visible;
  - no `input`, `textarea` or `select` inside `.mkt` has focus (check with `focusin`/`focusout`);
  - house lights are off;
  - the mobile menu is closed.
- Under reduced motion it shows and hides instantly.

### 4.2 U2: Hero (`#top`) and Capability strip

#### Hero (`<Section id="top" labelledBy="mkt-h-hero" className="mkt-hero">`)

The hero overrides the section padding.

**Copy, top to bottom** (centred column, `max-inline-size: 980px`):
1. `<Pill tag={t('heroPillTag')} onClick={() => { scrollToId('film'); film.current?.play(); }}>`
   - Content: `{t('heroPill')}`, then `<span class="mkt-hero-pill-sep">·</span>`, then `{t('heroPillCta')}` and `<Arrow/>`.
   - Below 480px, hide the `heroPill` text, leaving the tag, the CTA and the arrow.
   - Calling `play()` inside the click handler keeps user activation, so sound is allowed.
2. `<h1 id="mkt-h-hero" class="mkt-display-1 mkt-gradient-text mkt-hero-title">{t('heroTitle')}</h1>` with `max-inline-size: 12.5em`. At 1440 this gives two lines.
3. `<p class="mkt-lead mkt-hero-sub">{t('heroSub')}</p>`, max 46ch.
4. `<div id="mkt-hero-ctas">` containing `Button primary lg arrow href="#demo"` {bookFreeDemo} and `Button secondary lg href="#how"` {seeHow}, with a 12px gap.
5. `<p class="mkt-hero-micro">{t('heroMicro')}</p>`, 13px/1.5 `--mkt-text-dim`.

**Desktop rhythm (≥1024).**
- Padding-top 136.
- Gaps: pill → 24 → H1 → 20 → sub → 32 → CTAs → 16 → micro → **96** → stage top.
- At 1440×900 the stage top sits at about 680px, so the impact flare and about 220px of the product are above the fold.
- At 1280×720 the stage top is about 640px, so the flare is still visible. **This is a QA gate.**

**Stage** (`.mkt-hero-stage`, `width: min(1200px, 100% - 2*var(--mkt-gutter))`, centred, `aspect-ratio: 2400 / 1180`).

The hero section has `overflow: clip`. Layers, back to front:

1. **Sky**, covering the whole section, `aria-hidden`: `--mkt-gradient-hero`, `<StarField heightPx={900} density="hero" />` (masked by `radial-gradient(ellipse 80% 70% at 50% 30%, #000 40%, transparent)`), and `<Grain />`.
2. **`<Horizon variant="hero" />`** with its line at the stage's top edge. The line spans 100vw and the section clips it.
3. **`<Beam variant="hero" />`**, centred, from `micro bottom + 16px` down to the stage top (height `var(--mkt-hero-gap) - 16px`, about 80px).
   - The beam's top 55% is masked, so **no glow sits behind the copy**.
   - The god-ray wedges fan upward from the impact point and are masked by the same gradient.
4. **The 3D shot.** The wrappers are nested so transforms never fight:
   ```
   .mkt-hero-fade (opacity entrance only; outside the 3D context)
   └ .mkt-hero-persp (perspective: 1800px; perspective-origin: 50% 0)
     └ .mkt-hero-enter (transform-style: preserve-3d; entrance transform)
       └ .mkt-hero-scroll (preserve-3d; scroll-driven tilt)
         └ .mkt-hero-pointer (preserve-3d; pointer tilt; dir="ltr")
           ├ <figure class="mkt-shot mkt-hero-frame"> <picture>… </picture> <RealBadge/> </figure>
           └ <ul class="mkt-hero-callouts" aria-hidden> …3 </ul>
   ```
   - **No `mask`, `filter`, `opacity < 1` or `overflow` other than visible** on `enter`, `scroll` or `pointer`. Any of those would flatten preserve-3d.
   - The bottom fade is on the **`<picture>`/`img`** only: `mask-image: linear-gradient(to bottom, #000 66%, transparent 86%)`. This also hides the composer and its vendor label at about 90%.
   - Resting transform on `.mkt-hero-scroll`: `rotateX(10deg) scale(.97)` with `transform-origin: 50% 0`. This is the fallback for browsers without scroll timelines.
   - `.mkt-hero-pointer`: `transform: rotateY(calc(var(--px, 0) * 2.5deg)) rotateX(calc(var(--py, 0) * -1.5deg))`.
5. **Impact flare** (`.mkt-hero-flare`, a sibling of the 3D stack, `aria-hidden`): an ellipse 720×80 centred on the stage's top edge, `radial-gradient(closest-side, var(--mkt-beam-core), var(--mkt-glow-1) 35%, transparent 70%)`, `opacity: calc(.9 * var(--mkt-beam-opacity))`.
6. **RealBadge**, inside the figure: `position: absolute; top: -12px; right: 24px`. Physical sides are fine because the figure is `dir="ltr"`.
7. **Callouts** (≥1100px only). Three `li` elements, each `style={{ '--x': '61%', '--y': '28.4%' }}` from `POINT.heroReply`, `heroSummary` and `heroKnown`.
   - Each has a 6px hotspot dot (`--mkt-accent-2`, with a 0 0 0 4px 20% ring), a 1px × 48px leader line (`--mkt-border-strong`), and a label pill. The pill is glass, 32px tall, 13px/600, with a 6px accent dot, `dir={isRtl?'rtl':'ltr'}`.
   - Text keys: `heroCallout1`, `heroCallout2`, `heroCallout3`.
   - Callout 1's label sits to the **left** of its hotspot; callouts 2 and 3 sit to the **right**.
   - Never mention the number on the "Hot · 72" chip.
   - The list is `aria-hidden`, because `altHero` covers it.

**Image** (art direction in one `<picture>`, built with `getImageProps` from `next/image`):

```ts
const common = { alt: t('altHero') };
const { props: { srcSet: desk } } = getImageProps({ ...common, src: IMG.appInbox.src, width: 2400, height: 1350,
  sizes: '(min-width: 1280px) 1200px, 92vw' });
const { props: { srcSet: mob, ...rest } } = getImageProps({ ...common, src: IMG.mobileChat.src, width: 900, height: 1949,
  sizes: '248px', loading: 'eager', fetchPriority: 'high' });
// <picture><source media="(min-width: 768px)" srcSet={desk} sizes="(min-width: 1280px) 1200px, 92vw" /><img {...rest} className="mkt-hero-img" /></picture>
```

- CSS: `.mkt-hero-img { width: 100%; height: auto; aspect-ratio: 2400/1350 }` at ≥768px. Below 768px it uses `aspect-ratio: 900/1949` and sits inside PhoneFrame styling.
- `.mkt-hero-frame` switches by media query: ShotFrame at ≥768px, PhoneFrame (`width: min(64vw, 248px)`) below.
- **Phones never download `app-inbox`.**

**Mobile (<768).**
- Padding-top 96. Gaps: pill → 20 → H1 (44px, 3 lines) → 16 → sub (17px) → 28 → CTAs stacked (full-width, 52px, 12px gap) → 16 → micro → 56 → phone.
- No tilt, scroll or pointer effects. The horizon line sits at the phone's top + 40px. The beam halo is 180px and the beam is 56px tall.
- The phone shows its top 420px and then fades: `mask` on the img from 70% to 100% of 420px, with a `max-height: 420px; overflow: hidden` wrapper outside the phone frame.
- **Signal card** (mobile only; decorative, `aria-hidden`, `alt=""`):
  - `<Crop img={IMG.cropAiPanel} rect={RECT.signalsRow} alt="" />` inside a `.mkt-plate`, 188px wide, `rotate(4deg)`.
  - `inset-inline-end: calc(50% - 124px - 36px); top: 58%` of the phone wrapper.
  - `loading="lazy"`; it is `display: none` at ≥768px, so desktop never fetches it.
- No callouts.

**Tablet (768–1099).** Desktop layout and tilt; no callouts; the stage is the full container width.

**Motion: on load.** Durations use `--mkt-ease-out`; the H1 is opaque from frame 0.

| Time | Element | Animation |
|---|---|---|
| 0 | Sky | Opacity 0 → 1, 600ms |
| 0 | H1 | `translateY(14px)` → 0, 700ms. **No opacity, no blur.** |
| 80 | Pill | Opacity, plus `translateY(10px)` → 0, 480ms |
| 200 | Sub | Opacity, plus `translateY(10px)` → 0, 480ms |
| 280 | CTAs | Opacity, plus `translateY(10px)` → 0, 480ms |
| 340 | Micro | Opacity, plus `translateY(10px)` → 0, 480ms |
| 300 | Horizon line | `scaleX(0 → 1)` from the centre, 1100ms |
| 300 | Horizon bloom | Opacity 0 → 1, 1400ms |
| 450 | Beam | Ignite, `scaleY(0 → 1)` from the top, 900ms |
| 600 | Shot | `.mkt-hero-fade` opacity 0 → 1 (700ms). `.mkt-hero-enter` goes from `translateY(80px) rotateX(18deg)` to none, 1400ms. |
| 1300 | Flare | `scale(.4 → 1)` plus opacity, 600ms |
| 1600 / 1700 / 1800 | Callouts | Opacity plus `translateY(6px)` → 0, 480ms. Hotspot ring pulses twice, then rests. |
| ≥1500 | Beam halo | Breathe (the hero's **only** loop, `.mkt-loop`) |

**Scroll** (inside `@supports (animation-timeline: scroll())`, at ≥768px):
- `.mkt-hero-scroll { animation: mkt-hero-flatten linear both; animation-timeline: scroll(root); animation-range: 0 600px }`, from `rotateX(14deg) scale(.96)` to `rotateX(0) scale(1)`.
- `.mkt-hero-flare` fades from 1 to 0 over `animation-range: 0 400px`.

**Pointer.** `usePointerParallax` on the hero, applied to `.mkt-hero-pointer`; fine pointers only.

**Reduced motion.**
- Everything is in its final state.
- `.mkt-hero-scroll { animation: none; transform: rotateX(8deg) scale(.97) }`.
- No ignite, breathe, pointer or callout pulse.

**RTL.**
- The copy centres as usual. The arrow flips.
- The 3D plane, callout positions and badge are physical, because the plane is `dir="ltr"`. Only the label text direction follows the locale.
- The parallax sign is inverted (handled by the hook).

#### Capability strip (`<section class="mkt-strip" aria-label={t('capLabel')}>`, no id)

**Layout.**
- A full-bleed band 72px tall (56 on mobile), with gradient hairlines top and bottom.
- At ≥1024px a fixed label `capLabel` sits at the inline-start: kicker style with a 32×1px `--mkt-horizon` rule, `--mkt-bg` behind it, and a 24px fade into the track.
- The track is `<Marquee label={t('capLabel')} items={cap1…cap12} durationS={48} />`.
  - Items: 13px Manrope 600, uppercase (Latin), +0.14em, `--mkt-text-dim`, 40px gaps.
  - Separator: a 6px rotated square (◆) in `color-mix(in oklab, var(--mkt-accent-2) 70%, transparent)`.
  - The marquee renders as a `<ul class="mkt-list">` with one `li` per item.

**Motion.** A 48s loop (the only loop in this viewport). It pauses on hover and focus-within, reverses in RTL, and is a static wrapped list under reduced motion.

### 4.3 U3: Problem (`#problem`) and The Night Shift (`#how` → `#handoff`)

#### Problem (`<Section id="problem" labelledBy="mkt-h-problem">`)

**Desktop (≥1024):** a `.mkt-grid-12`.

**Columns 1–5** (`position: sticky; top: 120px; align-self: start`):
1. Kicker `problemKicker`.
2. The quote `<p class="mkt-quote mkt-problem-quote">“{t('problemHinglish')}”</p>`, in `--mkt-text`. The opening mark is 1.6em in `--mkt-gradient-gold` and hangs into the inline-start margin (`margin-inline-start: -0.45em`).
3. The gloss `problemGloss`, 15px `--mkt-text-dim`, margin-top 12. **Not rendered when `locale === 'hi'`.**
4. 32px gap, then the H2 `problemTitle` (`.mkt-h2`; **solid** `--mkt-text`, not gradient).
5. The lead `problemLead` (`.mkt-lead`).

**Columns 7–12:** a ledger `<ol class="mkt-list mkt-problem-ledger">` with four rows. Each row:
- `display: grid; grid-template-columns: 56px 1fr; padding-block: 32px; border-bottom: 1px solid var(--mkt-border)`.
- An ordinal ("01"–"04", Sora 600 14px `--mkt-text-dim`, tabular numbers) and a 20px Tabler icon (`IconMoonStars`, `IconArrowsSplit`, `IconTableOff`, `IconUsersPlus`) in `--mkt-text-muted`, stacked.
- An H3 (`problem1Title`…`problem4Title`, 20px Sora 600) and a body (`problem1`…`problem4`, 16/26 `--mkt-text-muted`).

**Mobile:** stacked, with nothing sticky. The quote is 30px with a 48px mark, and the ledger is one column.

**Motion.** Rows use `reveal(i)`. When a row enters, a `::after` rule spans its bottom border:
- `scaleX(0 → 1)` from the inline-start, 900ms, in `--mkt-horizon`;
- then opacity 1 → 0 over 600ms, revealing the neutral border.

This runs once. Reduced motion: static.

**RTL.** The grid mirrors, the hanging mark flips side through logical margins, and the rule grows from the inline-start.

#### The Night Shift (`<Section id="how" labelledBy="mkt-h-how" className="mkt-story">`)

The night story is told **once** in depth.

**Header.** `<SectionHeader id="mkt-h-how" kicker={howKicker} title={howTitle} lead={howLead} align="center" />`.

**Sky clock** (`aria-hidden`, inside the section):
- `.mkt-story-night`: a radial `--mkt-glow-1` pool at the top.
- `.mkt-story-dawn`: a radial `--mkt-glow-2` pool rising from the bottom.
- The dawn layer's opacity is driven by `data-chapter` on the section: 0, .2, .45, .7, and 1 when `#handoff` is in view. It transitions opacity over 800ms. Opacity only.

**Chapters.** Data comes from one array in `NightShift.tsx`:

| # | Group label (12px dim) | Chapter label (pill) | Title (H3) | Body |
|---|---|---|---|---|
| 1 | `how1Title` | `ch1Label` | `ch1Title` | `ch1Body` |
| 2 | `how2Title` | `ch2Label` | `ch2Title` | `ch2Body` |
| 3 | `how2Title` | `ch3Label` | `ch3Title` | `ch3Body` |
| 4 | `how2Title` | `ch4Label` | `ch4Title` | `ch4Body` |
| 5 (finale, `#handoff`) | `how3Title` | `ch5Label` | `ch5Title` | `ch5Body` |

**Sticky mode.** Enabled only when `useMediaQuery('(min-width: 1100px) and (min-height: 700px)')`. The server value is `false`, so SSR renders the stacked mode. Both layouts exist in CSS, and the hook toggles a `data-mode="sticky"` attribute on the section after mount. Nothing above the section shifts, because the section is far below the fold.

- **Grid:** `.mkt-grid-12`.
  - Columns 1–5: `<ol class="mkt-story-chapters" aria-label={t('storyRailLabel')}>`. Each chapter `li` has `min-height: 72svh`, its content centred vertically, and `aria-current="step"` when active.
  - Inactive chapters have opacity .35; the active one is 1 (300ms).
  - Each chapter shows: the group label, a pill (`chNLabel`), the H3 (Sora 600 32/38), and the body (18/30 `--mkt-text-muted`, max 34ch).
- **Rail:**
  - A 2px vertical line at the chapters column's inline-start (`inset-inline-start: -28px`).
  - The fill overlay has `transform: scaleY(var(--progress))` with progress = (active − 1) / 3, transitioning over 600ms, with gradient `--mkt-accent-2` → `--mkt-horizon`.
  - Each chapter has a 10px node. The active node is 14px with a glow, and shows `IconMoon` for chapters 1–3 and `IconSunrise` for chapter 4 (14px, crossfaded).
- **Stage** (columns 6–12, `.mkt-story-stage`):
  - `position: sticky; top: 96px; height: min(720px, calc(100svh - 128px))`.
  - `GlowCard variant="plain"` with a `--mkt-stage` background, top light, and radius 28.
  - It contains a **square canvas** `.mkt-story-canvas`: `dir="ltr"`, `container-type: size`, `width: min(100%, 100cqh)` (or compute via `aspect-ratio: 1; height: 100%; max-width: 100%`), centred.
- **Active chapter:** one IntersectionObserver over the chapter `li`s with rootMargin `-45% 0px -45% 0px`. Ignore changes that happen less than 120ms apart (hysteresis). Write `data-chapter` on the section.

**Canvas actors.**
- Every actor is `position: absolute; left: 0; top: 0; width: 100cqw; transform-origin: 0 0`.
- Each actor has per-chapter `transform: translate(Xcqw, Ycqw) scale(S)` plus an `opacity`, transitioning over 700ms `--mkt-ease-in-out`.
- Images are plain `<img>` (crops), `loading="lazy"`, with explicit width and height.
- **Only the active primary image is exposed** to assistive tech; the others get `aria-hidden="true"`.

| Actor (image) | ch1 | ch2 | ch3 | ch4 |
|---|---|---|---|---|
| **chat** `cropChat` (alt `altStoryChat`) | translate(4,8) scale(.92), op 1, reveal 31% | same, reveal steps 31→49→61→79% | translate(2,10) scale(.56), op .55, reveal 79% | translate(2,10) scale(.56), op .2 |
| **panel** `cropAiPanel` (alt `altStoryPanel`) | translate(56,14) scale(.44), op 0 | op 0 | translate(54,8) scale(.44), op 1 | op 0 |
| **thread** (inline SVG) | hidden | hidden | draws | hidden |
| **follow-up** `cropFollowup` (alt `altStoryFollowup`) | translate(6,13) scale(.56), op 0 | op 0 | op 0 | translate(6,7) scale(.56), op 1 |
| **toasts** `cropToasts` (alt `altStoryToasts`) | translate(48,52) scale(.54), op 0 | op 0 | op 0 | translate(42,52) scale(.54), op 1, delay 500ms |

Notes on the actors:

- **Reveal.**
  - Register `@property --mkt-story-reveal { syntax: '<percentage>'; inherits: false; initial-value: 100% }`.
  - The chat image gets `clip-path: inset(0 0 calc(100% - var(--mkt-story-reveal)) 0)`.
  - Chapter 1 sets the value to 31%.
  - Chapter 2 runs `mkt-story-reveal-steps` over 1800ms, forwards, with keyframes `0% {31%} 22% {49%} 50% {49%} 62% {61%} 78% {61%} 100% {79%}`.
  - Chapters 3 and 4 hold 79%.
  - Values come from `CHAT_REVEAL`.
- **Rings** (children of their actor, so they move with it):
  - In chapter 3, `RING.chatBubble3` on the chat and `RING.aiKnownInfo` on the panel. 1.5px `--mkt-horizon` border, no labels.
- **Signal thread** (chapter 3; `aria-hidden` SVG covering the canvas; `viewBox="0 0 100 100"`; `preserveAspectRatio="none"`, which is fine because the canvas is square):
  - Path `M25 35.4 C38 35.4 44 43 56.3 43`. Its ends come from `POINT.bubble3End` and `POINT.knownInfoIn` mapped through the chapter-3 transforms.
  - Stroke: `url(#mkt-story-gold)` (`#F0D78C` → `#D4AF37`; in Indigo use `--mkt-horizon` → `--mkt-horizon-core` via `stop-color: var(...)`), width 2, `vector-effect: non-scaling-stroke`, round caps.
  - Drawn with `stroke-dasharray: 100; stroke-dashoffset: 100 → 0` (with `pathLength="100"`), 700ms, starting 300ms after chapter 3 activates.
  - Then a 6px end dot (white core, `--mkt-horizon` halo) fades in at the known-info end.
  - **Static (fully drawn) under reduced motion.**
- **Before/after:** the story shows only the **after** panel. The before/after comparison belongs to the bento (§4.4 A), so the story does not repeat it.

**The finale `#handoff`** sits inside the same section, below the grid, with 120px top spacing.

- **Header block** (centred, max 760): the group label `how3Title`, pill `ch5Label`, H3 `ch5Title` (styled as `.mkt-h2` size), and body `ch5Body`.
- **Desktop compare wipe** (≥1024px), `<figure class="mkt-wipe" dir="ltr">`:
  - `width: min(1200px, 100%)`; the aspect ratio comes from `RECT.wipePanes` (1656/1080, about 1.533); radius 20; `--mkt-shadow-shot`; a 6px `--mkt-shot-bezel-bg` bezel.
  - **Layers:**
    - Base: `appHandoff` (alt `altHandoffMorning`).
    - Top: `appInbox` (alt `altHandoffNight`), with `clip-path: inset(0 calc(100% - var(--split)) 0 0)`.
    - Both are rendered with the Crop geometry for `RECT.wipePanes`, but through `getImageProps({ width: 2400, height: 1350, sizes: '(min-width: 1280px) 1740px, 145vw' })` spread onto a custom `<img loading="lazy">`.
  - Both files are pixel-aligned. They differ only inside x 640–1877 and y 167–784, which is the list row, the internal note and the "Assigned" field.
  - **Handle:** a 2px line in `--mkt-horizon` with a glow, at `left: var(--split)`, and a 44px glass knob holding `IconArrowsHorizontal`.
  - **Corner pills:** `handoffNight` top-left and `handoffMorning` top-right, both glass and 13px. `<RealBadge />` sits bottom-left.
  - **Control:** a transparent `<input type="range" min={0} max={100} step={1}>` covers the figure. It has `aria-label={t('handoffSlider')}`, `aria-valuetext={`${split}%`}`, `touch-action: pan-y`, and `cursor: ew-resize`. Native arrow keys and PageUp/PageDown work.
  - A visible hint `handoffHint` (12px dim) sits under the figure.
  - **On first view (≥40% visible):** `--split` sweeps 50 → 30 → 70 → 50 over 2.4s `--mkt-ease-in-out`, driven by rAF, and only once. Skipped under reduced motion, which stays at 50.
- **Mobile/tablet compare** (<1024px), `.mkt-wipe-tabs`:
  - `role="tablist"` with two `role="tab"` buttons (`handoffNight`, `handoffMorning`), styled as a segmented control 40px tall.
  - The panel is a `.mkt-plate` with `aspect-ratio: 1272/1200` and background `#11141C` (the chat's own background).
  - It crossfades over 300ms between `cropChat` (alt `altStoryChat`, top-aligned) and `cropHandoffChat` (alt `altHandoffChat`).
  - In the morning tab, `<Ring rect={RING.noteBox} />` pulses once.
  - Arrow keys move between the tabs (roving tabindex).

**Stacked mode** (<1100 wide, or <700 tall). No sticky stage and no canvas; each chapter is a card:
- **ch1 and ch2:** both text blocks, then one figure: `cropChat` in a plate. The reveal steps run once on enter (31 → 79) and show 79% under reduced motion.
- **ch3:** text, then `cropAiPanel` in a plate (max-width 360, centred), with the two rings. No thread.
- **ch4:** text, then `<Crop img={cropFollowup} rect={RECT.followupTop}>` in a plate (max 360), with the toasts overlapping its bottom-end by 16px.
- **Rail:** becomes a horizontal 4-dot progress row pinned under the topbar while the section is in view (`position: sticky; top: 64px`).

**Reduced motion (both modes).**
- Actors jump to each chapter's state with no transition.
- The reveal is static per chapter (ch2 shows 79%).
- The thread is drawn statically, there is no wipe sweep, and the sky layers swap instantly.

**RTL.**
- The grid mirrors: the stage sits on the left and the rail on the inline-start, which is the right side.
- The canvas, wipe and plates stay `dir="ltr"`, so night is always on the left of the wipe. This is deliberate, because the wipe belongs to the LTR screenshot plane.
- Text labels follow the locale.

### 4.4 U4: Features bento (`#features`) and On the floor (`#mobile`)

#### Features (`<Section id="features" labelledBy="mkt-h-features">`)

**Header.** `<SectionHeader id="mkt-h-features" kicker={productKicker} title={featuresTitle} lead={featuresLeadV2} />`, start-aligned, in columns 1–8.

**Grid** (`.mkt-bento-grid`). Every tile is `GlowCard as="article" aria-labelledby` with padding 32 (24 on mobile), `min-width: 0`, `hyphens: auto`. **No fixed text heights.**
- **Desktop (≥1024):** `grid-template-columns: repeat(12, minmax(0,1fr)); grid-auto-rows: minmax(300px, auto); gap: 16px`.
- **Tablet (768–1023):** 6 columns.
- **Mobile:** 1 column, in the order **A, B, D, C, F, E**.

| Tile | Desktop | Tablet | Copy | Visual (always inside a `.mkt-plate`) |
|---|---|---|---|---|
| **A: AI Sales Agent ("Watch the AI learn")** | col 1/8, row 1/3 | col 1/7 | H3 `featAiTitle`; `featAiLead`; toggle; caption `featAiState` (13px dim); `CheckList` `featAi1`–`featAi4` (2×2 at ≥1280) | See below |
| **B: Operational Inbox** | col 8/13, row 1/3 | col 1/7 | H3 `featInboxTitle`; `featInboxLead`; `CheckList` `featInboxMulti`, `featInbox2`, `featInbox3`, `featInbox4` | See below |
| **C: Follow-ups & Accountability** | col 1/6, row 3 | col 1/7 | H3 `featFollowTitle`; `featFollowLead`; `CheckList` `featFollow1`, `featFollow2`; note `featFollowNote` (14px dim, leading `IconSparkles` 14px `--mkt-accent-2`) | See below |
| **D: Leads & Pipeline** | col 6/13, row 3 | col 1/7 | H3 `featLeadsTitle`; `bentoLeadsBody`; `CheckList` `featLeads1`, `featLeads2` | See below |
| **E: Catalog, Gallery & Call recordings** | col 1/5, row 4 | col 1/4 | H3 `featCatalogTitle`; `featCatalogLead`; `CheckList` `featCatalog1`–`3` | See below |
| **F: Humans stay in control** | col 5/13, row 4 | col 4/7 | H3 `featControlTitle`; `featControlLead` | See below |

**Tile A visuals.**
- Layout: `grid-template-columns: 1fr minmax(260px, 320px)` (stacked below 1280 on tablet).
- **Toggle:** `<fieldset>` with `<legend class="mkt-sr-only">{bentoToggleLabel}</legend>` and two native radios styled as a 36px segmented control: `bentoBefore` and `bentoAfter`.
- **Plate (`dir="ltr"`):** a label chip at the top-start mirrors the selected option (aria-hidden), then a stack of two images in one grid cell, 300px wide:
  - `cropAiPanelBefore` (alt `altFeatAiBefore`)
  - `cropAiPanel` (alt `altFeatAiAfter`)
  - The selected one has opacity 1 and the other has opacity 0 plus `aria-hidden`, crossfading over 400ms.
  - **This is a labelled toggle of two separate captures, not a morph.**
- **"After" rings:** `RING.aiSummary` (`noteSummary`), `RING.aiHotChip` (`noteScore`) and `RING.aiKnownInfo` (`noteLearned`). They appear 200ms after switching and pulse once.
- **Behaviour:**
  - The default is "First message".
  - The first time the tile is ≥40% in view, it auto-switches to "After" after 1.2s, **only if the user has not interacted**. This happens once.
  - Under reduced motion it starts on "After" with no auto-switch.

**Tile B visuals.**
- `cropList` (alt `altFeatInbox`) at width 300px, centred, in a window `height: 380px; overflow: hidden; mask-image: linear-gradient(#000 75%, transparent)`.
- On tile `:hover` or `:focus-within`, the img pans `translateY(0 → -38%)` over 6s `--mkt-ease-in-out`, and returns over 1.2s.
- **Ping:** at `POINT.listUnread`, two concentric 1.5px `--mkt-accent` rings scale from 1 to 2.4 and fade out, 1.6s each, **three cycles on first enter**, then they stop. They replay on hover.

**Tile C visuals.**
- `<Crop img={cropFollowup} rect={RECT.followupTop} alt={t('altFeatFollow')} />` at `min(100%, 360px)`.
- `cropToasts` (decorative, `alt=""`) is 78% of the plate wide, positioned `bottom: 16px; right: -8px`. It slides in from `translateX(24px)` with opacity over 600ms, 300ms after first enter, and replays on hover.

**Tile D visuals.**
- **Diagram** above the image: `<div role="img" aria-label={t('bentoStagesLabel')}>`.
  - Three pills `chipNew` → `chipQualified` → `chipWon`, with `aria-hidden` text inside, 28px tall, `--mkt-secondary-bg`, hairline.
  - They are joined by a 1px track.
  - A 6px `--mkt-accent` dot travels from New to Qualified over 1.2s on first enter and on hover. Qualified then gets an accent ring.
  - **It must read as a diagram:** no avatars, numbers or UI chrome.
- Below: `<Crop img={cropAiPanel} rect={RECT.leadsBlock} alt={t('altFeatLeads')} />` at `min(100%, 420px)`.

**Tile E visuals.**
- `cropModules` (alt `altFeatModules`), width 220px.
- **Highlight band:** `--mkt-accent-2` at 16% fill with a 1px 40% border, radius 8, height `MODULE_ROWS.rowHeight`%, centred on a row.
  - Default row: `photoGallery`.
  - First enter: it steps broadcasts → photoGallery → calls → catalogues → photoGallery, 900ms per step, once.
  - On fine-pointer hover, it follows the pointer's y and snaps to the nearest row.
  - Reduced motion: static on photoGallery.

**Tile F visuals.**
- The tile is wide, so the text sits at the start (max 34ch) and the visual at the end.
- The visual is `cropAiControls` (alt `altFeatControl`) at width 300, plus a `<Crop img={cropHandoffChat} rect={RECT.internalNote} alt="" />` card, 340px wide.
- The note card overlaps the controls' bottom-end by −32px and has `--mkt-shadow-pop`.
- `RING.pauseChip` pulses once on enter.

**Motion budget.** The bento has **no ambient loops**. Everything is once-on-enter or on hover. Tiles use `reveal(i)` with a 60ms stagger.

**RTL.** The grid placement mirrors naturally. Plates are `dir="ltr"`. Ring labels follow the locale direction.

#### On the floor (`<Section id="mobile" labelledBy="mkt-h-mobile">`)

**Desktop:** `.mkt-grid-12`.
- **Columns 1–5** (vertically centred): kicker `mobileKicker`; H2 `mobileTitle`; lead `mobileLead`; note `featWeb3` (14px dim).
- If `SHOW_STORE_LINKS`, add `Button variant="secondary" icon={<IconBrandAndroid/>} href={PLAY_STORE_URL}` {mobileAndroid}.
- **Columns 7–12:** the phone pair, 280px each, via `PhoneFrame` (next/image, `sizes="(min-width: 1024px) 280px, 44vw"`, lazy):
  - `mobileInbox` (alt `altMobileInbox`) in front, rotated −6°;
  - `mobileChat` (alt `altMobileChat`) behind, offset 216px toward inline-end and rotated +6°;
  - they overlap by 64px;
  - both stand on `<Horizon variant="plinth" />`.

**Mobile:** text first, then the phones side by side at 44% width each, overlapping by 12px, fanned ±4°.

**Motion.** On enter, the phones rise 40px and fan from 0° to their angle over 1000ms; the second phone starts 120ms later. Static under reduced motion.

**RTL.** The grid mirrors (phones on the left). The fan angles mirror via `--fan: -1`, which is set under `.mkt--rtl`.

### 4.5 U5: Why (`#why`), Pricing (`#pricing`), FAQ (`#faq`)

#### Why (`<Section id="why" labelledBy="mkt-h-why" tone="elevated">`)

**Desktop:** `.mkt-grid-12`.
- **Columns 1–6:** kicker `whyKicker`; H2 `whyTitle`; `.mkt-lead` `whyLeadControl`; body `whyLead2` (`--mkt-text-muted`, 17/28).
- **Columns 8–12:** a GlowCard containing H3 `glanceTitle` (20px) and a `CheckList` of `one1`–`one6`, with hairline separators and 14px row padding.
- **Do not render `whyLead1` or `one7`.**

**Industries** (full width, 96px below, centred):
- Kicker `industriesKicker`, then H3 `industriesTitle` (`.mkt-h3`).
- Then one wrapping line `<ul class="mkt-list mkt-why-industries">` of `ind1`–`ind6`: Sora 600 40px (24px on mobile), `--mkt-text-muted`, with 8px ◆ separators in `--mkt-text-dim`.
- On hover a word switches to `--mkt-gradient-gold` text over 200ms. That is a hover state, so the gold is allowed.

**Mobile:** stacked.

**Motion:** `reveal(i)`, with a 50ms stagger on the industry words. No loops.

#### Pricing (`<Section id="pricing" labelledBy="mkt-h-pricing">`)

**Header.** Centred `SectionHeader`: `pricingKicker`, `pricingTitle`, `pricingLeadV2`.

**Plans.** Three `GlowCard as="article"` in equal columns (gap 24), `min-height: 440px`, padding 32, `display: flex; flex-direction: column`. Each card contains:
- the name (`planStarter` / `planGrowth` / `planTeam`; Sora 600 26px);
- the tag (`…Tag`, `--mkt-text-muted`);
- a 1px hairline;
- a `CheckList` (`planStarter1`–`3`, `planGrowth1`–`4`, `planTeam1`–`3`);
- a `talkToUs` button pinned to the bottom (`margin-top: auto`) → `#demo`.

**Growth** is `variant="featured"`:
- a rotating conic border (the only loop in this viewport; paused off-screen);
- a top glow `radial-gradient(60% 40% at 50% 0, var(--mkt-glow-2), transparent)` at .5;
- a `Beam variant="mini"` falling 120px onto its top edge (at ≥1024 only);
- a primary CTA. The other cards use secondary CTAs.

**No badge, no prices, no "most popular".**

**Mobile:** stacked in source order. **Reduced motion:** a static conic border at 210deg.

#### FAQ (`<Section id="faq" labelledBy="mkt-h-faq">`)

**Desktop:** `.mkt-grid-12`.
- **Columns 1–4** (`position: sticky; top: 120px`): kicker `faqKicker`; H2 `faqTitle`; then a small GlowCard with H3 `faqMoreTitle` (18px), `faqMoreBody`, and `Button variant="wa"` {whatsappUs} → `whatsappUrl`.
- **Columns 6–12:** five native `<details class="mkt-faq-item">`, `faq1Q`/`faq1A` … `faq5Q`/`faq5A`, with the first one `open`.
  - Summary: Sora 600 19px, padding-block 22, hairline bottom, `list-style: none`, and a 16px plus icon made of two 1.5px bars in `--mkt-text-muted`. The vertical bar rotates 90° when open (300ms).
  - Answer: 16/26 `--mkt-text-muted`, max 62ch.
  - Height transition: `interpolate-size: allow-keywords` on the section plus `::details-content { transition: block-size 320ms var(--mkt-ease-out), content-visibility 320ms allow-discrete; block-size: 0; overflow: clip }`, with `[open]::details-content { block-size: auto }`, all inside `@supports selector(::details-content)`. Elsewhere it opens instantly.

**Mobile:** stacked, with the "Still deciding?" card **after** the list.

### 4.6 U6: Film (`#film`), Demo (`#demo`), Finale (`#mkt-finale`)

#### Film (`<Section id="film" labelledBy="mkt-h-film">`)

**Header.** Centred `SectionHeader`: `filmKicker`, `filmTitle`, `filmLead`.

**Player** (`.mkt-film-player`):
- `width: min(1040px, 100%)`, `aspect-ratio: 16/9`, radius 24 (16 below 768px), GlowCard hairline, `--mkt-shadow-shot`, `position: relative; z-index: 61`.
- **Do not create a stacking context on its ancestors.** No `transform`, `filter` or `z-index` on the section or container while it plays, so the player sits above the house-lights overlay.
- Decor, `aria-hidden`:
  - Above the player, a projector cone: `conic-gradient(from 180deg at 50% -10%, transparent 160deg, var(--mkt-glow-1) 180deg, transparent 200deg)` at opacity .18, 220px tall.
  - Below it, an under-glow ellipse 900×200 in `--mkt-glow-1`.
- **Media** (`dir="ltr"`):
  ```tsx
  <video ref={v} preload="none" playsInline width={1280} height={720} src={FILM_SRC} aria-describedby="mkt-film-desc" />
  ```
  It has **no `poster` attribute and no autoplay**. The `<p id="mkt-film-desc" class="mkt-sr-only">{t('filmDesc')}</p>` sits next to it.
- **Overlay** (until the first play):
  - `<img src={IMG.filmPoster.src} loading="lazy" decoding="async" width=1280 height=720 alt="">`, covering the player.
  - An 88px (72 on mobile) glass play button (`aria-label={t('filmPlay')}`). It has a 1.5px `--mkt-accent` ring and `IconPlayerPlayFilled` 28px in `--mkt-accent`.
  - Below the button, a duration pill `filmDuration`.
- **Hover:** the ring pulses (scale 1 → 1.15, fade, 900ms, repeating while hovered) and the poster scales to 1.02.
- **Click:** hide the overlay, set `v.controls = true`, then call `v.play()` synchronously in the handler, so sound is allowed. Move focus to the video.
- **Film handle:** register `film.current = { play(at) { …; if (at != null) v.currentTime = at; v.play(); } }`. The Hero pill calls it.

**Chapter chips.**
- `<div role="group" aria-label={t('filmChaptersLabel')}>` holding five `Pill` buttons from `FILM_CHAPTERS`.
- Clicking a chip seeks and plays. The active chip has `aria-current="true"` and follows `timeupdate`.
- Centred and wrapping at ≥768px. Below that, a horizontal scroll row with `scroll-snap-type: x mandatory` and 16px edge padding.

**House lights.**
- `play` → `setHouseLights(true)`.
- `pause`, `ended`, `Escape` (keydown while lit pauses the video), or the player dropping below 50% visible (IntersectionObserver) → `setHouseLights(false)`. Scrolling out does not pause.
- Overlay: `<div class="mkt-film-lights" aria-hidden>`, `position: fixed; inset: 0; background: var(--mkt-lights); z-index: 60; pointer-events: none`. Opacity goes 0 → 1 over 500ms on `.mkt[data-house-lights]`, and back over 600ms.
- The nav and the dock react through the root attribute (§4.1).

**Captions.** Verified: the shipped `ventaiq-film-720p.mp4` uses the **music-only** mix. Its audio matches `VentaIQ_Launch_1080p60_Web.mp4`, not the voice-over version. No captions track is needed; `filmDesc` and the chips cover the on-screen text. If the VO cut is ever shipped, add a `<track kind="captions">` using the lines in `marketing/launch-video/docs/VOICEOVER.md`.

**Reduced motion:** no pulse or scale. The house lights switch instantly.

#### Demo (`<Section id="demo" labelledBy="mkt-h-demo">`)

Props: `{ state: { status: 'idle' | 'ready'; values: DemoValues | null }; onSubmit(v: DemoValues): void; onEdit(): void }`.

**Panel:** one GlowCard, radius 32, padding 56 (24 on mobile, radius 24), with `background: color-mix(in oklab, var(--mkt-surface) 70%, transparent)` plus `radial-gradient(50% 60% at 0 0, color-mix(in oklab, var(--mkt-glow-2) 30%, transparent), transparent)`. Inside, a 12-column grid with a 56px gap.

**Columns 1–5:**
- kicker `demoKicker`;
- `<p class="mkt-quote mkt-demo-quote">` `demoHinglish` (24px, `--mkt-accent`);
- H2 `demoTitle`;
- lead `demoLead`;
- H3 `demoSeeTitle` (16px Sora 600);
- `CheckList` `demoSee1`–`3`.

**Columns 7–12:** a form card (`--mkt-surface-2`, radius 20, padding 28).

**Form** (`noValidate={false}`; native required validation). Every field has a **visible `<label>`**:

| Label key | name | Attributes |
|---|---|---|
| `phName` | name | required, `autoComplete="name"` |
| `phBusiness` | business | required, `autoComplete="organization"` |
| `phWhatsapp` | whatsapp | required, `type="tel"`, `inputMode="tel"`, `autoComplete="tel"` |
| `phCity` | city | required, `autoComplete="address-level2"` |
| `phNote` | note | `<textarea rows={3}>` |

- Two columns at ≥640px for name/business and whatsapp/city.
- Inputs: 52px, radius 12, `background: var(--mkt-input-bg)`, 1px `--mkt-border-strong`.
- `:focus-visible`: a 2px `--mkt-focus` outline plus `box-shadow: 0 0 0 6px color-mix(in oklab, var(--mkt-focus) 22%, transparent)`.
- When editing, default values come from `state.values`.
- Submit: `Button type="submit" variant="primary" size="lg" block` {bookFreeDemo}.
- `demoNote` (13px dim) sits below.

**Thanks state** (`status === 'ready'`). It replaces the form inside the same card, in an `aria-live="polite"` region:
- a 64px check orb (`IconCheck` in `--mkt-accent`, a 1.5px ring, one glow pulse);
- H3 `demoThanksTitle` with `tabIndex={-1}`, focused on mount;
- `demoThanksBody`;
- `Button variant="wa" size="lg" block href={buildDemoWhatsAppUrl(whatsappUrl, t('demoWaTemplate'), values)}` {demoSendWa};
- `Button variant="ghost"` {demoEdit} → `onEdit`.

**The page never claims the details were received.** The old `demoThanks` must not render.

**Mobile:** stacked (copy, form, then the list stays in copy order). The panel radius is 24.

#### Finale (`<section id="mkt-finale" class="mkt-section mkt-finale" aria-labelledby="mkt-h-finale">`)

**Layout.** `min-height: 820px` (640 on mobile), content centred, padding-top 160, `overflow: clip`.

**Decor** (`aria-hidden`): `<StarField density="sparse" heightPx={820} />`, `<Grain />`, and `<Horizon variant="sunrise" />` with the planet top at 66% of the section height.

**Copy, top to bottom:**
- the mark (96px, `ventaiq-mark.webp`, `alt=""`) with a 40px `--mkt-glow-2` bloom behind it;
- `<p class="mkt-quote mkt-finale-quote">` `finalHinglish` (26px, `--mkt-accent`);
- H2 `<h2 id="mkt-h-finale" class="mkt-display-2 mkt-gradient-text">` `finalTitle`, max 14ch;
- `finalSub` (`.mkt-lead`);
- CTAs (wrapping, gap 12): `bookFreeDemo` (primary lg arrow → `#demo`), `whatsappUs` (wa lg → `whatsappUrl`), `loginApp` (secondary lg → `/login`).

In each theme the sunrise is: Sovereign gold, Black Galaxy pale gold, Indigo Hour violet with a gold core, and Statuario a soft amber.

**Motion.** On enter (once):
- the planet rises from 60px down to rest over 1600ms;
- the rim layer's **opacity** goes from .5 to 1 (no `filter`);
- the sun streak goes `scaleX(0 → 1)` with a 900ms delay;
- the copy uses `reveal(i)`.

**Reduced motion:** the final state.

---

## 5. Explicit rules (for every unit)

1. **Honesty.** Follow §0.1 and the do-not-render list in §3.10.3.
   - No placeholder testimonials or logos.
   - No `Recommended` or `Most popular` badges.
   - No numbers or times from screenshots in copy.
   - `heroCallout*` never states a score.
2. **Strings.** Every visible string, aria-label and alt goes through `t()`. Add keys only through the U0 owner, who adds them to `en` and `hi` in the same change. Never remove keys.
3. **Dependencies.** None added. `package.json` must not change.
4. **Images.** Follow the Next 16 rules in §0.5 and §3.8.
   - Every `<img>`/`<video>` has `width` and `height`, or an aspect-ratio box.
   - Everything below the fold is `loading="lazy"`.
   - **Exactly one** eager, high-priority image exists per viewport (the hero `<picture>`), plus the 30px nav mark.
   - Never put eager images inside containers hidden by breakpoint.
5. **CSS scope.**
   - Each unit's CSS uses only its prefixes and the foundation tokens and classes.
   - No bare element selectors outside `.mkt …`.
   - No `[data-theme=…]` in section CSS.
   - No `!important` except in the foundation's reduced-motion block.
   - No `overflow: hidden`, `contain` or `content-visibility` on any ancestor of a sticky element. Do not use `content-visibility` at all.
6. **Motion.** §0.8 and the per-section budgets. Every JS loop or timer checks `reducedMotion` and in-view status, cleans up on unmount, and survives a StrictMode double mount.
7. **Accessibility.**
   - One `h1`, then an `h2` per section and `h3` per tile, chapter or card.
   - Landmarks: skip link → `header` (`nav[aria-label]`) → `main#main` → `footer`.
   - Decorative layers are `aria-hidden`.
   - Every interactive control is a native element (button, a, input, select, details, dialog, popover) with a visible focus style.
   - Touch targets are at least 44px.
8. **RTL and i18n.** Logical properties only. Screenshots are never mirrored. Arrows, marquee, fan angles and parallax are mirrored.
   - Layout must survive 40% longer strings: no fixed text heights, `min-width: 0` in grid children, and buttons that may wrap.
9. **Files.** Touch only your unit's files. Foundation bugs go to U0. Do not edit `MarketingPage.tsx`, `landing.ts`, `marketing.css`, `crops.ts`, `config.ts`, `context.tsx`, `hooks.ts` or `primitives.tsx` without U0.
10. **Verification before hand-off** (each unit):
    - `cd frontend && npx tsc --noEmit` (the build ignores TS errors, so run this explicitly);
    - `npm run lint`;
    - load `http://localhost:3100/` with no console errors or hydration warnings;
    - screenshots of your sections with `node marketing/site-redesign/tools/shoot-section.mjs '<selector>' out.png --width {1440,390} --theme {sovereign,galaxy,indigo,statuario}` and `--locale {hi,ar}`.

---

## 6. Acceptance checklist (QA phase)

### Visual (1440×900, 1280×720, 1024×768, 768×1024, 390×844, 360×740)

- [ ] **Hero:**
  - [ ] the H1 is two lines at 1440;
  - [ ] the beam, impact flare and gold horizon are visible **above the fold** at 1440×900 **and** 1280×720;
  - [ ] the real `app-inbox` is tilted and flattens on scroll (Chrome);
  - [ ] the three callouts sit on their hotspots (±8px) at ≥1100;
  - [ ] no composer or "DoubleTick" text is visible;
  - [ ] the RealBadge is present.
- [ ] **Mobile hero:** the phone shows `mobile-chat` with the signal card; no horizontal scroll at 360 or 390.
- [ ] **Capability strip:** scrolls, pauses on hover, and is static and wrapped under reduced motion.
- [ ] **Problem:** sticky column at ≥1024; the gloss is hidden for `hi`.
- [ ] **Story:**
  - [ ] the sticky stage engages only at ≥1100×700;
  - [ ] chapter changes move actors without jitter;
  - [ ] the chat reveal edges land between bubbles;
  - [ ] the thread connects bubble 3 to Known info (±1.5% of the canvas);
  - [ ] the stacked mode is correct below the breakpoint.
- [ ] **Compare wipe:** drag, arrow keys and touch all work; it sweeps once; the mobile tabs work; night is on the left in `ar` too.
- [ ] **Bento:**
  - [ ] the grid matches §4.4 at desktop, tablet and mobile (mobile order A, B, D, C, F, E);
  - [ ] the A toggle works with keyboard and pointer, and the rings sit on their targets;
  - [ ] the B ping sits on the Sharma Tiles badge;
  - [ ] the E band sits on its rows;
  - [ ] the F ring sits on "Replying · Pause".
- [ ] **On the floor:** phones are fanned on the plinth; the Android button is hidden while `SHOW_STORE_LINKS = false`.
- [ ] **Why, Pricing, FAQ:** "At a glance" lists `one1`–`one6`; Growth has the animated border and no badge; the FAQ opens with animation where `::details-content` is supported.
- [ ] **Film:**
  - [ ] no video bytes are requested before a click;
  - [ ] it plays with sound on click;
  - [ ] the chips seek;
  - [ ] house lights dim the page, hide the nav and dock, and restore on pause, Esc or scroll-out;
  - [ ] the hero pill scrolls to the film and starts it.
- [ ] **Demo:** visible labels; the native validation messages show; the thanks state focuses its heading and the WhatsApp link carries the filled template; "Edit details" restores the values.
- [ ] **Finale:** the sunrise animates once; all three CTAs work; `/login` links work.
- [ ] **Footer:** the watermark is clipped; theme swatches and language select work; the dock never covers footer links.

### Themes

- [ ] The four themes render every section with no hard-coded colour leaks. Grep section CSS for `#` hex values outside screenshot-related constants.
- [ ] The default with empty storage is **Sovereign**.
- [ ] Reloading with `ventaiq.landing-theme=galaxy|indigo|statuario` shows **no flash** of Sovereign. Verify with a filmstrip or a slow-3G screenshot of the first paint.
- [ ] Client-side navigation `/privacy` → Home → `/login` → back keeps the theme and leaves **no** theme attributes on `<html>` (except during an active view transition).
- [ ] The view-transition wipe starts from the orb in Chrome. Firefox and reduced motion get an instant swap. There are no colour transitions under the wipe.
- [ ] The popover offers keyboard selection (arrows, Space), Esc and light-dismiss. The bottom sheet appears below 640px. Preview tiles render in their own theme.
- [ ] The Reduce-motion switch persists (`ventaiq.landing-motion`), stops every loop and animation immediately, and is disabled-and-checked when the OS asks for reduced motion.
- [ ] Statuario: screenshots sit on dark stage plates with a bezel; no beam or stars; the primary button is navy.
- [ ] Contrast: every text token meets §2.3, **and** sampled rendered pixels meet at least 4.5:1 for body text (hero sub, micro line, story bodies, plan lists, FAQ answers, footer) in all four themes.

### Accessibility

- [ ] axe (or Lighthouse a11y) reports 0 serious or critical issues in every theme. Exactly one `h1`, and the heading order has no skips.
- [ ] The skip link is the first tab stop and focuses `main`.
- [ ] Every interactive element shows a visible focus ring.
- [ ] The full keyboard path works: nav, theme popover, menu dialog (with focus trap and return), film play and chips, story wipe range, mobile tabs, bento radios, FAQ, form, dock.
- [ ] Every product image has a translated alt or is `aria-hidden` with `alt=""`. Inactive story images are hidden from assistive tech.
- [ ] Moving content over 5s can be paused (hover, focus, or the global switch). Reduced motion has no autoplaying motion.
- [ ] Forced colours: text is readable and decor is hidden. Reduced transparency: glass becomes solid.

### Performance (mobile = Moto G Power profile, 4× CPU, Slow 4G)

- [ ] LCP < 2.5s (the H1 or the hero image). CLS < 0.05. INP < 200ms. No long task > 200ms during scroll.
- [ ] Mobile first load **never requests** `app-inbox.webp`, `app-handoff.webp`, the film, or any desktop-only stage images. Total transfer before interaction is under 600KB, fonts included.
- [ ] Desktop above-the-fold images are under 300KB. Only one image has `fetchpriority=high`. There are no `<link rel=preload>` image tags.
- [ ] Fonts come from `next/font`, and there is no render-blocking Google Fonts `@import`. Instrument Serif and Devanagari are not preloaded.
- [ ] No `filter: blur`. `backdrop-filter` appears only on the nav, popover, sheet, dock and pills. Loops stop when off-screen (check with the Performance panel).
- [ ] Scrolling holds 55fps or better at 4× CPU through the hero, story and bento.

### RTL (`ar`) and i18n

- [ ] `dir="rtl"` layouts mirror (grids, nav, rail, ledger). Arrows flip. The marquee reverses.
- [ ] **No screenshot, phone, wipe or film is mirrored.**
- [ ] Arabic headings have zero letter-spacing and no uppercase.
- [ ] `hi`: Devanagari renders in Noto Sans Devanagari with no clipped matras in the H1, H2s or gradient text. The Hinglish quotes render upright (not synthetic italic).
- [ ] `ru`: headings use Manrope Cyrillic, the H1 fits, and nothing overflows at 390 or 1024.
- [ ] `zh`: line breaking is acceptable and there is no forced uppercase.
- [ ] A +40% pseudo-length pass (manually lengthen `en` strings in a local branch) leaves the nav, chips, bento, plans and dock without overflow.

### Mobile

- [ ] At 360 and 390 there is no horizontal scroll anywhere. The nav bar fits (brand, orb, menu). Touch targets are at least 44px.
- [ ] The dock appears after the hero CTAs leave view. It hides over `#demo` and the finale, while an input has focus, while the menu is open, and during house lights. It respects the safe area.
- [ ] The story uses stacked mode, the compare uses tabs, and the film chips scroll.

### Honesty and code gates (automated grep in QA)

- [ ] No source under `frontend/src/components/marketing/` renders a retired key. For example, `grep -rnE "t\('(how2Body|whyLead1|one7|demoThanks|featuresLead|featInbox1|featLeadsLead|featLeads3|featLeads4|featFollow3|featFollow4|pricingLead|chip(Open|Wa|Human|Overdue|Due)|proof|quote[0-9]|cite[0-9]|mock|onepager|featAiQuote|feat[A-Za-z]*Panel)'"` returns nothing.
- [ ] The rendered DOM text (all locales checked: en, hi) contains none of: `10:14`, `8:02`, `10pm`, `Hot · 72`, `· 72`, `Warm · 45`, `Placeholder`, `Recommended`, `Most popular`, `DoubleTick`, `Unofficial`, `ROI`, `pays for itself`, `₹`, `$`.
- [ ] `package.json` is unchanged. There is no `priority=` on `next/image`. `quality` is absent everywhere. There is no `preload` on images.
- [ ] Every class in section CSS starts with `.mkt-` plus the unit prefix. No `[data-theme=` appears in `marketing-sections/*.css`.
- [ ] `/privacy` renders correctly (nav, buttons, legal text, footer) in the default theme. The dashboard and `/login` look exactly as before.
- [ ] `npx tsc --noEmit`, `npm run lint` and `npm run build` all pass. Production has no console errors or hydration warnings.

---

## Appendix A: Motion budget (ambient loops per viewport)

| Viewport region | The one allowed loop | Everything else |
|---|---|---|
| Hero | Beam halo breathe (7s) | One-shot entrance, scroll flatten, pointer tilt |
| Capability strip | Marquee (48s) | None |
| Problem | None | One-shot rule fills |
| Story | None | Chapter state changes, one-shot reveal, thread draw, wipe sweep |
| Bento | None | Once-on-enter or hover: toggle auto-switch, ping (3 cycles), pans, toasts, dot, band steps, ring pulse |
| Film | None (the ring pulse is hover-only) | House lights |
| On the floor, Why, FAQ, Demo, Finale | None | One-shot reveals and rises |
| Pricing | Growth conic border (8s) | Reveals |

All loops use `.mkt-loop` (paused unless their section has `data-live`) and stop under `data-motion="reduce"`.

## Appendix B: Image usage map

| Asset | Where | Loading |
|---|---|---|
| `app-inbox.webp` | Hero (≥768 source); wipe top layer (≥1024) | Hero: eager + `fetchPriority="high"` via `<picture>`; wipe: lazy |
| `app-handoff.webp` | Wipe base (≥1024) | Lazy |
| `mobile-chat.webp` | Hero (<768 fallback `img`); On the floor | Hero: eager + high; floor: lazy |
| `mobile-inbox.webp` | On the floor | Lazy |
| `crop-chat.webp` | Story ch1–3; mobile wipe tab | Lazy |
| `crop-handoff-chat.webp` | Mobile wipe tab; bento F note crop | Lazy |
| `crop-ai-panel.webp` | Story ch3; bento A (after), D (leads block); mobile hero signal card | Lazy |
| `crop-ai-panel-before.webp` | Bento A (before) | Lazy |
| `crop-list.webp` | Bento B | Lazy |
| `crop-followup.webp`, `crop-toasts.webp` | Story ch4; bento C | Lazy |
| `crop-modules.webp` (new) | Bento E | Lazy |
| `crop-ai-controls.webp` (new) | Bento F | Lazy |
| `ventaiq-film-720p.mp4`, `ventaiq-film-poster.jpg` | Film | Video `preload="none"`, loaded on click; poster lazy `<img>` |
| `ventaiq-mark.webp` | Nav, footer, finale | Nav eager (30px); others lazy |
| `app-panes.webp` | Not used | — |
