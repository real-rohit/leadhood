# U0 Foundation — notes for unit engineers (U1–U6)

This is the **actual** API that landed. Where it differs from `DESIGN_SPEC.md`, this file says so and why
(§9). Build against the code; when in doubt read `frontend/src/components/marketing/*.ts(x)` and
`frontend/src/app/marketing.css` — both are commented.

**Status (verified):** `npx tsc --noEmit -p .` → 0 errors. `npx eslint` on every U0 file → 0 errors (the only
warning is a pre-existing "unused eslint-disable" on an untouched line of `app/privacy/page.tsx`).
`/` loads in all 4 themes with **no console errors, no hydration warnings**; the boot script sets
`data-theme` / `data-motion` **before the H1 is even parsed** (checked with a parser-time MutationObserver for
sovereign/galaxy/indigo/statuario; an invalid stored value is ignored → Sovereign). No theme attribute ever
lands on `<html>` (only `data-mkt-vt` during a view transition, then removed). Client-side nav
`/privacy → / → /login → back` keeps the theme. No horizontal scroll at 360/390 (en + ar). `/privacy` renders
with the new tokens. Screenshots: `marketing/site-redesign/shots/build/u0/`.

---

## 1. Files

| File | What |
|---|---|
| `frontend/src/app/marketing.css` | Foundation (§3.3 order). ~1770 lines, every block commented. |
| `frontend/src/app/marketing-fonts.ts` | `mktDisplay` (Sora), `mktBody` (Manrope), `mktSerif` (Instrument Serif italic 400, not preloaded), `mktDeva` (Noto Sans Devanagari, not preloaded), `mktFontVars` (string of the 4 variable classes). |
| `frontend/src/app/page.tsx` | Server. Same metadata + `openGraph.images` (film poster 1280×720). Renders `<MarketingPage fontVars={mktFontVars} />`. |
| `frontend/src/app/privacy/page.tsx` | Only change: imports `mktFontVars`, root `className={\`mkt mkt-legal ${mktFontVars}\`}`. |
| `frontend/src/components/marketing/config.ts` | Theme ids/meta, storage keys, boot script, links, flags, film chapters, nav ids, `cx`, demo helpers. |
| `frontend/src/components/marketing/crops.ts` | `IMG`, `RECT`, `RING`, `POINT`, `CHAT_REVEAL`, `MODULE_ROWS`, `FULL_RECT`, helpers. |
| `frontend/src/components/marketing/context.tsx` | `MarketingProvider`, `useMkt()`, `FilmHandle`, `MktContextValue`. |
| `frontend/src/components/marketing/hooks.ts` | All hooks (§5). |
| `frontend/src/components/marketing/primitives.tsx` | All primitives (§6). `'use client'`. |
| `frontend/src/components/marketing/MarketingPage.tsx` | Thin composition (spec §3.9 order, fixed). |
| `frontend/src/components/marketing/sections/*.tsx` + `frontend/src/app/marketing-sections/*.css` | 16 **stubs** — yours to replace (§8). |
| `frontend/src/i18n/landing.ts` | +130 keys in `en` and `hi` (all of §3.10.1, generated from the spec table). No key removed. `t()` change: §9.10. |
| `frontend/public/marketing/crop-modules.webp` (536×860), `crop-ai-controls.webp` (660×600) | New crops, visually checked (rows / "Replying · Pause" line up with `MODULE_ROWS` / `RING.pauseChip`). |
| `marketing/site-redesign/tools/make_assets.py` | Two new `WEB` entries + name filter: `python3 …/make_assets.py crop-modules crop-ai-controls` re-encodes only those (unknown name → error). |

**You may not edit** anything above except your own `sections/<Name>.tsx` + `marketing-sections/<name>.css`.
Need a key, token, class or hook change → ask U0 (give exact en + hi text for keys).

---

## 2. Root, themes, motion (how it actually works)

```html
<div class="mkt <font vars> [mkt--rtl]" lang="{locale}" [data-house-lights]   ← React props
     data-theme="…" data-motion="reduce" data-js                               ← written imperatively, never by React
     suppressHydrationWarning>
  <div hidden><script>…MKT_BOOT_SCRIPT…</script></div>                          ← first child, runs while parsing
  <a class="mkt-skip" href="#main">…   <header class="mkt-topbar">…            ← from <Nav/>
  <main id="main" tabIndex=-1> Hero, CapabilityStrip, Problem, NightShift, Features, Film, OnTheFloor,
                               Why, Pricing, Faq, Demo, Finale </main>
  <footer class="mkt-foot">…  StickyBar
</div>
```

- **`lang={locale}` is on the root** (addition) so every `:lang()` rule keys off the root. `mkt--rtl` when `locale === 'ar'`. `useLandingI18n` still sets `lang`/`dir` on `<html>` as before.
- **`data-theme`**: boot script (SSR) → `useLandingTheme` layout effect re-reads storage on mount (client nav) → always present after mount. Bare `.mkt` = Sovereign, so no-JS is correct.
- **`data-motion="reduce"`**: boot script (SSR) → `useMotionPreference` layout effect (skipped on the hydration render so it never flickers off). Source = OS `prefers-reduced-motion` OR `localStorage['ventaiq.landing-motion']==='reduce'`.
- **`data-js`**: set in a layout effect on mount. Reveal-hidden states exist only under `.mkt[data-js]`.
- **`data-house-lights`**: React prop from `houseLights` state (`setHouseLights` in context). Style your reaction with `.mkt[data-house-lights] .mkt-<yours>`.
- **Theme switch**: `setTheme(id, originEl)` — persists, then (Chrome, motion allowed) `document.startViewTransition` + circular `clip-path` reveal from the centre of `originEl` (700ms, `cubic-bezier(.65,0,.35,1)`), `data-mkt-vt` on `<html>` only during it; otherwise an instant swap. Then React `theme` state updates (UI only). Verified: attribute added then removed, theme persisted.

---

## 3. Tokens (CSS custom properties on `.mkt`)

**Theme tokens** (4 blocks, exactly §2.2; each also matches `.mkt [data-theme-preview="<id>"]`):
`--mkt-bg --mkt-bg-elevated --mkt-surface --mkt-surface-2 --mkt-border --mkt-border-strong --mkt-border-accent
--mkt-text --mkt-text-muted --mkt-text-dim --mkt-accent --mkt-accent-2 --mkt-accent-fill --mkt-accent-ink
--mkt-accent-glow --mkt-glow-1 --mkt-glow-2 --mkt-beam-core --mkt-beam-opacity --mkt-horizon --mkt-horizon-core
--mkt-flecks --mkt-star-opacity --mkt-grain-opacity --mkt-gradient-hero --mkt-gradient-text --mkt-gradient-gold
--mkt-selection --mkt-focus --mkt-glass --mkt-shadow --mkt-lights --mkt-secondary-bg --mkt-secondary-bg-hover
--mkt-input-bg --mkt-frame-bezel` (+ `color-scheme`).

**U0 additions to every theme block** (see §9):
| Token | Dark themes | Statuario | Used by |
|---|---|---|---|
| `--mkt-shot-bezel-bg` | `color-mix(in oklab, var(--mkt-surface) 70%, transparent)` | `var(--mkt-stage)` | `.mkt-shot` bezel (spec-requested) |
| `--mkt-shot-hairline` | `linear-gradient(180deg, var(--mkt-beam-core) 0%, var(--mkt-border-strong) 8%, var(--mkt-border) 40%)` | light-on-dark gradient | `.mkt-shot::before` |
| `--mkt-ring-color` | `var(--mkt-accent)` | `#d4af37` | `.mkt-ring`, `.mkt-ring-label` |
| `--mkt-sunrise-halo` | `var(--mkt-glow-1)` | `rgba(212,175,55,.16)` | `.mkt-horizon-halo` |

**Invariant:** `--mkt-wa #25d366`, `--mkt-wa-ink #04210f`, `--mkt-stage #0a0d16`, `--mkt-stage-edge`, `--mkt-stage-text #e6e9f2`, `--mkt-stage-muted #9aa3b8`, `--mkt-brand-gold(-bright|-deep)`, `--mkt-brand-navy`.
**Legacy aliases:** `--mkt-muted --mkt-card --mkt-sub --mkt-gold --mkt-gold-bright --mkt-gold-deep --mkt-navy --mkt-navy-mid`.

**Scales:**
- Fonts: `--mkt-font-display`, `--mkt-font-body`, `--mkt-font-serif` (stacks per §3.3.3; `ar`/`ru` overrides per §3.3.13).
- Layout: `--mkt-max: 1200px`, `--mkt-max-wide: 1320px`, `--mkt-gutter` (16 / 32 ≥768 / 40 ≥1280), `--mkt-section-y: clamp(96px,10vw,160px)`, **`--mkt-sh-gap`** (48 / 64 ≥768: header → content).
- Spacing `--mkt-s-1…11` (4 8 12 16 24 32 48 64 96 128 160). Radii `--mkt-r-xs 6 / sm 10 / md 14 / lg 20 / card 24 / xl 28 / 2xl 32 / phone 44 / pill 999`, **`--mkt-r-input 12`**.
- Shadows `--mkt-shadow-card`, `--mkt-shadow-shot`, `--mkt-shadow-pop`, `--mkt-shadow-btn`.
- Motion `--mkt-ease-out cubic-bezier(.16,1,.3,1)`, `--mkt-ease-in-out cubic-bezier(.65,0,.35,1)`, `--mkt-ease-std cubic-bezier(.2,0,0,1)`, `--mkt-dur-1…6` (120 240 480 700 1200 1800ms), **`--mkt-stagger: 60ms`**.
- Z: `--mkt-z-bg 0, -decor 1, -content 2, -stage 5, -callout 6, -topbar 40, -dock 45, -lights 60, -film 61, -skip 100`.
- Derived: `--mkt-star-glow` (flecks 55%).
- Registered: `@property --mkt-angle <angle>` (inherits: false).

**Primitive knobs** (set on the primitive or an ancestor): `--mkt-beam-h` (120px), `--mkt-beam-w` (360 / 180 <768 / mini 140), `--mkt-beam-ignite-delay`, `--mkt-beam-breathe-delay`, `--mkt-horizon-bloom-h` (220px), `--mkt-planet` (2400 / 1200 <768), `--mkt-marquee-gap` (40px), `--mkt-marquee-dur` (from `durationS`), `--mkt-phone-w`, `--i` (reveal index), `--mx/--my` (pointer glow), `--px/--py` (parallax).

---

## 4. Foundation classes

Type: `.mkt-display-1` (hero H1, never hidden) · `.mkt-display-2` · `.mkt-h2` · `.mkt-h3` · `.mkt-lead` · `.mkt-small` · `.mkt-kicker` · `.mkt-quote` (serif italic only for en/es/fr/it/pl; upright display 0.8× otherwise) · `.mkt-gradient-text` · `.mkt-iq`.
Layout: `.mkt-container` (`.mkt-shell` alias) · `.mkt-container--wide` · `.mkt-section` (padding `--mkt-section-y`, `scroll-margin-top: 88px`) · `.mkt-section--elevated` (bg-elevated + top/bottom gradient hairlines, done with backgrounds — no pseudo-elements used) · `.mkt-grid-12` (gap 16 / 24 ≥768) · `.mkt-list` (on ul/ol: list reset).
Buttons: `.mkt-btn` + `.mkt-btn-{primary|secondary|ghost|wa|link}` + `.mkt-btn-{sm|md|lg}` + `.mkt-btn-block`; parts `.mkt-btn-label`, `.mkt-btn-icon`, `.mkt-btn-arrow`.
Chips: `.mkt-pill`, `.mkt-pill-tag`, `.mkt-pill--action` · `.mkt-badge-real`, `.mkt-badge-real-dot`.
Cards: `.mkt-glow`, `.mkt-glow--featured`, `.mkt-glow--plain` · `.mkt-plate`.
Header: `.mkt-sh`, `.mkt-sh--center`, `.mkt-sh-kicker`, `.mkt-sh-dot`, `.mkt-sh-title` (max 20ch), `.mkt-sh-lead` (max 58ch).
Media: `.mkt-shot`, `.mkt-shot-badge` · `.mkt-phone`, `.mkt-phone-screen` · `.mkt-crop`, `.mkt-crop-img`, `.mkt-crop-space` · `.mkt-ring`, `.mkt-ring--pulse`, `.mkt-ring-label(--bottom|--left|--right)`.
Decor: `.mkt-beam(--hero|--mini|--ignite)` + `-core -halo -rays` · `.mkt-horizon(--hero|--plinth|--sunrise)` + `-paint -line -bloom -under -atmos -halo -planet -sun -streak` · `.mkt-stars` + `-s -m -l` · `.mkt-grain` · `.mkt-marquee` + `-track -list -item -sep`.
Utilities: `.mkt-sr-only` · `.mkt-skip` · `.mkt-flip-rtl` · `.mkt-checklist`, `.mkt-checklist-icon` · `.mkt-glass` (bg `--mkt-glass` + `blur(16px) saturate(140%)`) · `.mkt-wordmark(--sm|--md|--lg)`, `.mkt-wordmark-mark`, `.mkt-wordmark-text` · `.mkt-arrow` · `.mkt-loop`.
Legacy (privacy only — the homepage must not use them): `.mkt-legal .mkt-nav .mkt-nav-inner .mkt-brand .mkt-brand-mark .mkt-brand-text .mkt-nav-cta .mkt-footer .mkt-section-lead .mkt-legal-main/-title/-meta/-section`.
Foundation keyframes (don't reuse the names): `mkt-btn-sheen mkt-angle-spin mkt-ring-pulse mkt-beam-ignite mkt-beam-breathe mkt-marquee`.

Root behaviour classes/attrs: `[data-reveal]` / `[data-in]` / `.is-in`, `.mkt-loop` + `[data-live]`, `.mkt[data-motion="reduce"]`, `.mkt[data-js]`.

---

## 5. Hooks (`hooks.ts`, all SSR-safe)

Observer hooks return a **React 19 callback ref with cleanup** (`RefCallback<T>`): `ref={hook()}`; compose with `useMergedRefs`.

```ts
useMergedRefs<T>(...refs: (Ref<T> | undefined)[]): RefCallback<T>        // max 6 refs; pass STABLE refs
useInView<T extends Element>(opts?: { threshold?: number; rootMargin?: string; once?: boolean })
  : readonly [RefCallback<T>, boolean]                                     // defaults 0, '0px', false
useRevealGroup<T extends HTMLElement>(): RefCallback<T>                    // used by <Section>
useSectionLive<T extends HTMLElement>(): RefCallback<T>                    // used by <Section>, <Marquee>
usePointerGlow<T extends HTMLElement>(): RefCallback<T>                    // used by <Section>
usePointerParallax<T extends HTMLElement>(opts?: { lerp?: number }): RefCallback<T>   // lerp .08
useMediaQuery(q: string, serverValue = false): boolean                     // useSyncExternalStore
useIsClient(): boolean                                                     // false on SSR + hydration render
useMotionPreference(rootRef: RefObject<HTMLElement | null>)
  : { reduced: boolean; system: boolean; setUser: (v: boolean) => void }   // MarketingPage only
useLandingTheme(rootRef: RefObject<HTMLElement | null>, reduced: boolean)
  : { theme: ThemeId; setTheme: (next: ThemeId, origin?: HTMLElement | null) => void }  // MarketingPage only
useActiveSection(ids: readonly string[]): string | null                    // rootMargin -45% 0px -50% 0px
useScrolled(threshold = 24): boolean
useBodyScrollLock(locked: boolean): void                                   // <html> overflow hidden/restore
```

Behaviour details:
- `useRevealGroup`: IO (threshold .15, rootMargin `0px 0px -10% 0px`) on every `[data-reveal]` descendant, **including ones added later** (MutationObserver). Marks once with class `is-in` **and** attribute `data-in`.
- `useSectionLive`: toggles `data-live` (rootMargin `200px 0px`).
- `usePointerGlow`: one passive delegated `pointermove` (mouse/pen only), rAF; writes `--mx/--my` px on `closest('.mkt-glow')`, **removes them when the pointer leaves that card** (so the hairline returns to neutral). No-op unless `(hover: hover) and (pointer: fine)`; checks the live `data-motion` at event time (honours the user switch without re-binding).
- `usePointerParallax`: writes `--px/--py` ∈ [−1,1] on the node, eases back to 0 on leave; `--px` negated when inside `.mkt--rtl`; stops its rAF when out of view; fine pointers only; 0 under reduced motion.
- `useActiveSection`: returns the first id (in `ids` order) intersecting the centre band, else `null`. Elements are looked up by id once on mount.

---

## 6. Primitives (`primitives.tsx`) — exact props

```ts
Section({ id?, labelledBy?, ariaLabel?, tone?: 'default'|'elevated', className?, children, ref?: Ref<HTMLElement>,
          ...HTMLAttributes<HTMLElement> })            // <section class="mkt-section …"> + live + reveal + pointer glow
Container({ wide?, className?, children, ...HTMLAttributes<HTMLDivElement> })
SectionHeader({ id, kicker, title, lead?, align?: 'start'|'center', as?: 'h2'|'h3', className?, children? })
   // <div.mkt-sh>[p.mkt-sh-kicker(dot+kicker)] [H#id.mkt-sh-title.mkt-h2.mkt-gradient-text] [p.mkt-sh-lead.mkt-lead] {children}
Kicker({ children, as?: 'p'|'span', className? })      // .mkt-kicker
VisuallyHidden({ children, as?: 'span'|'p'|'h2' })
MktLink({ href, className?, children, onClick?(e: MouseEvent<HTMLAnchorElement>), ...AnchorHTMLAttributes })
   // '#id' → <a> + preventDefault + scrollToId (skipped if YOUR onClick called e.preventDefault())
   // '/x' → next/link · /^https?:/ → target=_blank rel="noopener noreferrer" · else (mailto:, tel:) plain <a>
Button({ variant?: 'primary'|'secondary'|'ghost'|'wa'|'link' = 'primary', size?: 'sm'|'md'|'lg' = 'md', href?,
         onClick?(e: MouseEvent<HTMLElement>), type?: 'button'|'submit' = 'button', arrow?, icon?, block?,
         disabled?, className?, children, 'aria-label'?, id? })
   // href → MktLink routing; else <button>. wa gets IconBrandWhatsapp 18 automatically (unless icon given).
   // arrow → IconArrowRight 16 .mkt-btn-arrow.mkt-flip-rtl (nudges 3px to inline-end on hover)
Pill({ tag?, children, onClick?(e), href?, className?, ...HTMLAttributes })   // button if onClick, link if href, else span
Arrow({ size? = 16, className? })                      // IconArrowRight .mkt-arrow.mkt-flip-rtl, aria-hidden
CheckList({ items: string[], className? })             // ul.mkt-list.mkt-checklist; IconCheck 16 in --mkt-accent-2; text colour inherited
GlowCard({ as?: 'div'|'article'|'li'|'aside' = 'div', variant?: 'default'|'featured'|'plain', className?, children,
           ref?: Ref<HTMLElement>, ...HTMLAttributes })   // featured adds `mkt-loop`
Plate({ className?, children, ref?: Ref<HTMLDivElement>, ...HTMLAttributes })   // dir="ltr" always
reveal(i = 0): { 'data-reveal': ''; style: CSSProperties }   // style = { '--i': i }
Shot({ img: ImgDef, alt, sizes, className?, badge? })      // <figure.mkt-shot dir=ltr> next/image (lazy) + RealBadge.mkt-shot-badge
PhoneFrame({ img, alt, width: string /*css*/, sizes, className? })   // next/image lazy; --mkt-phone-w = width
Crop({ img, rect: Rect, alt, className?, children? })     // plain <img loading=lazy decoding=async>; children in NATURAL-image % space
Ring({ rect: Rect, label?, pulse?, placement?: 'top'|'bottom'|'left'|'right' = 'top', className? })   // aria-hidden; label dir follows locale
RealBadge({ className? })                                 // t('realScreens')
Wordmark({ size?: 'sm'|'md'|'lg' = 'md', withMark? = false, eager? = false, className? })   // dir=ltr; mark alt=""
Marquee({ items: ReactNode[], durationS? = 48, label, separator?: ReactNode, className? })
Beam({ variant?: 'hero'|'mini' = 'hero', className? })
Horizon({ variant: 'hero'|'plinth'|'sunrise', className? })
StarField({ heightPx, density?: 'hero'|'sparse' = 'hero', className? })
Grain({ className? })
type StyleVars = CSSProperties & { [k: `--${string}`]: string | number | undefined }   // for style={{ '--x': … } as StyleVars}
```

Geometry/look notes:
- **Button sizes** min-height 36/44/52, padding-inline 14/18/24, font 14/15/16, 700. Base `.mkt-btn` alone = md (privacy relies on this). `white-space: nowrap`, but `normal` for `.mkt-btn-block` and below 480px; `max-width: 100%`. Primary sheen runs once per hover; lift −1px; active `scale(.98)`.
- **Pill** min-height 32, `nowrap`, `backdrop-filter: blur(10px)`; `.mkt-pill--action::after` expands the hit area to 44px.
- **GlowCard** radius `--mkt-r-card`. `::before` = 1px hairline at `z-index: 1` (above content), `::after` = spotlight at `z-index: -1` (below content). Featured: conic arc rotates 8s while its section is live; static at 210deg under reduced motion. **No padding** — set your own.
- **Plate** radius 16, `overflow: hidden`, `--mkt-stage` + glow-1 top light, `color: --mkt-stage-text`. **No padding** — set your own.
- **Shot** radius 18, padding `--mkt-frame-bezel` (6 / Statuario 10), inner img radius 12, badge `top:-12px; right:24px`.
- **PhoneFrame** 8px bezel `#0b0d14`, radius 44/36, screen aspect 900/1949, `max-width: 100%`.
- **Crop** `aspect-ratio: (W·w)/(H·h)`, `overflow: hidden`, **radius 10 by default** (override with your class). `alt=""` → the crop root gets `aria-hidden`. Use `FULL_RECT` for an uncropped image that still gets ring space.
- **Ring** 1.5px `--mkt-ring-color`, radius 8, 4px halo; label 22px chip on `--mkt-stage`, 8px outside the ring; `pulse` = 1200ms × 2 each time the class turns on.
- **Beam** `position:absolute; left:50%; top:0; translate:-50% 0`; height `--mkt-beam-h`; bottom = impact point; top 55% masked; opacity `--mkt-beam-opacity` (0 in Statuario). `.mkt-beam--ignite` = scaleY 0→1 from the top, 900ms `--mkt-ease-out`, delay `--mkt-beam-ignite-delay`. Halo breathe 7s alternate (a `.mkt-loop`), delay `--mkt-beam-breathe-delay`.
- **Horizon** root = `position:absolute; inset-inline:0; top:0; height:0` — **set `top` to the line** (hero/plinth) or **to the planet's top edge** (sunrise). Parts are absolutely positioned inside `.mkt-horizon-paint` (`contain: paint`). Hero: line full-bleed (`max(100%,1600px)` — clip it with the section), bloom 1400×`--mkt-horizon-bloom-h` above at .55, under-glow 1600×260 at .30. Plinth: line 70% (15% insets) + 520×80 under-glow. Sunrise: 2400px planet (1200 <768), crisp rim + 90px warm shadow, `-halo` (cool outer glow, §9.2), `-atmos` 1600×400 at .35, 8px `-sun`, 1px `-streak` (60%). Animate the parts from your CSS, e.g. `.mkt-hero-horizon .mkt-horizon-line { animation: mkt-hero-line … }`.
- **StarField**: 40 small everywhere; +30 medium +10 large at ≥768 (`sparse`: 26/14/6). Seeded (`mulberry32(7)`), identical SSR/CSR. Covers the top `heightPx` of its positioned parent; x in vw.
- **Marquee**: two `ul.mkt-list.mkt-marquee-list` in `.mkt-marquee-track.mkt-loop` (2nd `aria-hidden`); edge mask; pauses on hover/focus-within; has its **own** `data-live` (works inside a raw `<section>`); RTL mirrors; reduced motion → static wrapped, centred list, 2nd copy hidden, no mask. `separator` is rendered inside each `li` (aria-hidden) so the seam stays even.

---

## 7. config / crops / context

```ts
// config.ts
THEME_IDS = ['sovereign','galaxy','indigo','statuario'] as const; type ThemeId; DEFAULT_THEME = 'sovereign'
THEME_META: Record<ThemeId, { name: LandingKey; desc: LandingKey }>; isThemeId(v: unknown): v is ThemeId
THEME_STORAGE_KEY = 'ventaiq.landing-theme'; MOTION_STORAGE_KEY = 'ventaiq.landing-motion'; MKT_BOOT_SCRIPT (exact §3.4)
WHATSAPP_DEMO; PLAY_STORE_URL; SHOW_STORE_LINKS = false; FILM_SRC; FILM_CHAPTERS (key/at, satisfies LandingKey)
NAV_SECTIONS = ['problem','how','features','pricing','faq'] as const; type NavSectionId
cx(...c: (string|false|null|undefined)[]): string
type DemoValues = { name; business; whatsapp; city; note: string }; type DemoState = { status: 'idle'|'ready'; values: DemoValues|null }
stripBidi(s: string): string                                  // removes LRM/RLM/embeddings/isolates
buildDemoWhatsAppUrl(base: string, template: string, v: DemoValues): string   // strips bidi controls first; '—' for empty fields

// crops.ts  (all % of the natural image; values exactly §3.5)
type ImgDef = { readonly src; readonly w; readonly h }; IMG.{appInbox, appHandoff, cropChat, cropHandoffChat, cropList,
  cropAiPanel, cropAiPanelBefore, cropFollowup, cropToasts, cropModules, cropAiControls, mobileChat, mobileInbox, filmPoster, mark}
type Rect = { x; y; w; h }; type Point = { x; y }; FULL_RECT = {0,0,100,100}
RECT.{wipePanes, signalsRow, leadsBlock, followupTop, internalNote}; RING.{aiSummary, aiHotChip, aiKnownInfo, chatBubble3, pauseChip, noteBox}
POINT.{heroReply, heroSummary, heroKnown, listUnread, bubble3End, knownInfoIn}; CHAT_REVEAL = [31,49,61,79]; MODULE_ROWS.{…, rowHeight: 10.7}
cropAspect(img, rect): number            // (W·w)/(H·h)
toCropSpace<T extends Point|Rect>(r: T, crop: Rect): T   // image-% → crop-% (for positioning things yourself)

// context.tsx — useMkt(): MktContextValue (throws outside the provider)
{ t(key: LandingKey): string; locale: LandingLocale; setLocale(l); isRtl: boolean;
  theme: ThemeId; setTheme(id: ThemeId, origin?: HTMLElement | null): void;
  reducedMotion: boolean; systemReducedMotion: boolean; setUserReducedMotion(v: boolean): void;
  scrollToId(id: string): void;      // smooth unless reducedMotion, block 'start'
  whatsappUrl: string; houseLights: boolean; setHouseLights(v: boolean): void;
  film: RefObject<FilmHandle | null> }          // FilmHandle = { play(atSeconds?: number): void }
```

---

## 8. Stubs (what you are replacing)

Each `sections/<Name>.tsx` is `'use client'`, imports `@/app/marketing-sections/<name>.css` (one comment line), and renders the contract element:

| Stub | Renders now | Contract you must keep |
|---|---|---|
| `Nav` | skip link + `<header class="mkt-topbar">` with plain nav links + `<ThemeSwitcher/>` | skip link first (`.mkt-skip` → `#main`), header, `nav[aria-label=navLabel]` |
| `ThemeSwitcher({ variant?: 'orb'\|'swatches' })` | a plain `<select>` calling `setTheme(id, el)` (keeps themes testable) | `#mkt-theme-panel` popover (§2.4) |
| `Footer` | `<footer class="mkt-foot">` + plain links | footer anchors |
| `StickyBar` | `null` | `.mkt-dock[role=group]` |
| `Hero` | `<Section id="top" labelledBy="mkt-h-hero" className="mkt-hero">`, `h1#mkt-h-hero.mkt-display-1.mkt-gradient-text`, sub, `#mkt-hero-ctas` with 2 Buttons | `#top`, `#mkt-h-hero`, `#mkt-hero-ctas` |
| `CapabilityStrip` | empty `<section class="mkt-strip" aria-label=capLabel>` | no id |
| `Problem` | `#problem` / `#mkt-h-problem` | same |
| `NightShift` | `#how` (`className="mkt-story"`) / `#mkt-h-how`, contains `div#handoff` | `#how`, `#handoff` |
| `Features` | `#features` / `#mkt-h-features` | same |
| `Film` | `#film` / `#mkt-h-film` | same + register `film.current` |
| `OnTheFloor` | `#mobile` / `#mkt-h-mobile` | same |
| `Why` | `#why` (tone elevated) / `#mkt-h-why` | same |
| `Pricing` | `#pricing` / `#mkt-h-pricing` | same |
| `Faq` | `#faq` / `#mkt-h-faq` | same |
| `Demo(props: DemoProps)` | `#demo` / `#mkt-h-demo` | `export type DemoProps = { state: DemoState; onSubmit(values: DemoValues): void; onEdit(): void }` — keep this export/shape, MarketingPage passes it |
| `Finale` | `<Section id="mkt-finale" labelledBy="mkt-h-finale" className="mkt-finale">` (same DOM as the spec's raw section, plus reveal/live) | `#mkt-finale`, `#mkt-h-finale` |

---

## 9. Deviations from the spec (and why)

1. **Link reset is `.mkt :where(a) { color: inherit; text-decoration: none }`**, not `.mkt a`. The literal `.mkt a` is (0,1,1) and beat `.mkt-btn-primary` (0,1,0): every `<a>` button inherited the page text colour (white on gold; navy on navy in Statuario). Found visually, fixed, verified per theme.
2. **Sunrise's third rim layer is an element, not a box-shadow.** `0 -160px 300px -60px var(--mkt-glow-1)` on a 2400px circle rasterises with visible rectangular tile seams in Chromium (isolated by toggling layers). Replaced by `.mkt-horizon-halo` — a radial gradient with the same geometry (centre raised 160px, edge at R−60, ~300px falloff). The crisp rim and the 90px warm shadow stay box-shadows. Its colour is the new token `--mkt-sunrise-halo` (= glow-1 in dark themes) because navy glow-1 read as a grey smudge on Statuario marble; Statuario uses soft amber (the spec's "Statuario a soft amber").
3. **New tokens** `--mkt-shot-hairline` (Statuario: the beam-core/border hairline is invisible on its dark bezel) and **`--mkt-ring-color`** (Statuario `--mkt-accent` #7E5B10 is a text colour; rings sit on dark screenshots → brand gold). Plus scale helpers listed in §3.
4. **Marquee RTL** mirrors with `--mkt-marquee-sign: -1` (keyframe `translateX(calc(-50% * sign))`), not `animation-direction: reverse`: in RTL the track grows leftwards, so reversing a −50% loop starts on an empty half.
5. **Reveal marks `[data-in]` as well as `.is-in`**; hidden selector is `.mkt[data-js] [data-reveal]:not([data-in]):not(.is-in)`. React rewrites `class` whenever your `className` prop changes, which would drop `is-in` and re-hide the element.
6. **`useMergedRefs` merges at most 6 refs** — the repo's React-compiler lint (`react-hooks/use-memo`, an error) requires a literal dependency array.
7. **`film` is `RefObject<FilmHandle | null>`** (React 19's `RefObject` is mutable; `MutableRefObject` is deprecated). Assign `film.current = { play }`.
8. **No `// eslint-disable-next-line @next/next/no-img-element`.** This repo's `eslint.config.mjs` turns that rule **off**, so the directive itself raises "Unused eslint-disable directive". Plain `<img>` lints clean — omit the comment.
9. **`lang={locale}` on the root** so `:lang()` styling never depends on `<html>`.
10. **`t()` isolates English fallbacks under `ar`**: it returns `⁨…⁩` (FSI…PDI, like `<bdi>`) when an `ar` key falls back to `en`. Without it, "Connect. Nurture. Close." rendered as ".Connect. Nurture. Close" in RTL blocks (most `ar` strings are fallbacks). CSS alternatives (`unicode-bidi: plaintext`, `dir=auto`) left-align English inside the mirrored layout. `buildDemoWhatsAppUrl` strips the controls.
11. **Extensions (additive):** extra HTML attrs + `ref` on `Section`, `Container`, `GlowCard`, `Plate`, `Pill`; `Button.disabled`; `Wordmark.eager/className`; `Ring.placement/className`; `Marquee.separator`; `Kicker/Arrow.className`; exports `MktLink`, `StyleVars`, `DEFAULT_THEME`, `isThemeId`, `NavSectionId`, `DemoState`, `stripBidi`, `FULL_RECT`, `Point`, `cropAspect`, `toCropSpace`, `useIsClient`, `InViewOptions`, `DemoProps`.
12. **Small look decisions:** `.mkt-crop` radius 10; `.mkt-sh-title` max 20ch and `.mkt-sh` bottom margin `--mkt-sh-gap`; arrows nudge 3px on hover for every button variant (via the `translate` property, so it composes with the RTL flip); `.mkt-btn-wa:hover` lightens to `#3ade79`; pills get `blur(10px)` (allowed list) and a 44px hit area; `StarField` sparse counts 26/14/6 (unspecified); `Shot` is a `<figure>`.
13. **`ar` font stack kept exactly as specified** (Arabic fonts first). Trade-off for the design lead: English fallback strings in `ar` render in the Arabic stack's Latin (Segoe UI / Geeza Pro on real devices), not Sora/Manrope. Putting Sora first doesn't work cleanly because next/font's "Sora Fallback" (local Arial, no unicode-range) would then capture the Arabic glyphs.
14. **Fonts:** `subsets: ['latin']` as specified is correct — verified next/font still ships latin-ext (Sora, Manrope, Instrument Serif) and cyrillic (Manrope) via `unicode-range`; `subsets` only controls preloads. Preloaded: Sora + Manrope latin only (plus Geist from the root layout). No Google `@import`, no image preloads.

---

## 10. Gotchas for unit engineers

- **CSS order:** `marketing.css` is imported before your section CSS, so an equal-specificity rule of yours wins. Locale rules are deliberately stronger (`.mkt:lang(hi) :is(h1,…,.mkt-btn)` = (0,3,0)): you can't re-add tracking/uppercase for hi/ar/zh by accident.
- **Never** write `[data-theme=…]`, `!important`, bare element selectors or another unit's prefix in your CSS. Hex colours only for screenshot-related constants; everything else via tokens.
- **`{...reveal(i)}` + `style`:** TS errors (TS2783) if `style` comes first. Do `<li {...reveal(i)} style={{ ...reveal(i).style, … }}>`. Reveal works **only inside `<Section>`** (it owns the observer); `Nav`, `Footer`, `CapabilityStrip` aren't Sections. Never `data-reveal` the H1 or anything above the fold in the hero.
- **`.mkt-loop` runs only under an ancestor with `[data-live]`.** `<Section>` provides it. A loop inside a raw `<section>`/`<header>` stays paused — attach `useSectionLive()` yourself (Marquee already does).
- **Pointer glow needs an ancestor with `usePointerGlow`** — `<Section>` has it; a GlowCard in the footer or a popover gets no gold-follow unless you attach the hook.
- **Stable refs:** passing an inline arrow as `ref` to `Section`/`GlowCard` re-creates all observers every render. Use `useRef` or `useCallback`.
- **`Shot` and `PhoneFrame` are lazy** — not for the hero LCP (Next warns "detected as LCP… add loading=eager"). Hero uses `getImageProps` (§4.2).
- **`Crop` children are in natural-image % space and are clipped** by the crop's `overflow: hidden` (ring labels near edges too). Place labels inside, use `placement`, or put an unclipped wrapper with the same geometry.
- **`overflow: hidden` lives on** `.mkt-plate`, `.mkt-crop`, `.mkt-btn`, `.mkt-marquee`, `.mkt-stars`, `.mkt-phone-screen`. Never wrap a sticky element in them. `.mkt` itself is `overflow-x: clip` (sticky-safe).
- **Don't set `transform` on `.mkt-beam` / `.mkt-horizon-paint`** (they centre with the `translate` property; beam ignite uses `transform`). Wrap them if you need your own transform.
- **`.mkt-glow` stacking:** border `::before` is z 1 above content; give a child z ≥ 2 if it must sit over the border (e.g. a badge on the edge).
- **Reduced motion:** the global block forces `.01ms` durations and 1 iteration. Scroll-driven animations must also be set to `animation: none` in **both** `.mkt[data-motion="reduce"] …` and `@media (prefers-reduced-motion: reduce) { .mkt … }`. JS loops/timers must read `reducedMotion` from `useMkt()`.
- **SSR:** never read `window` in render; use `useMediaQuery(q, serverValue)` (returns `serverValue` during hydration). Never render `data-theme`, `data-motion` or `data-js`.
- **`t()` under `ar`** may return a string wrapped in U+2068/U+2069: don't compare it, don't use it as a React key or id, and run `stripBidi()` before putting it into a URL or `mailto:`.
- **Pills are `nowrap`** — keep their content short on phones (U2 hides the `heroPill` text below 480px as specced).
- **`.mkt-btn-sm` is 36px tall** — desktop only (touch targets ≥ 44).
- **Statuario:** `--mkt-beam-opacity: 0`, `--mkt-star-opacity: 0`, `--mkt-flecks: transparent`, bezel 10px on `--mkt-stage`. Screenshots must sit on `.mkt-plate` / `.mkt-shot` / `.mkt-phone`, never directly on its light surfaces.
- Text over imagery or glow needs a `--mkt-bg` scrim ≥ 70% (§2.3); the beam's top 55% is already masked.
- **Arabic punctuation in Latin quotes:** Hinglish quotes falling back to English inside `ar` are isolated by `t()`, but the typographic quote marks you add around them in JSX (“ ”) sit outside the isolate — put them inside one element with `dir="auto"` or include them inside a `<bdi>`.

---

## 11. Open items for the integrator / design lead

1. **`metadataBase` is not set** (root `layout.tsx`, not a U0 file). The spec-mandated relative OG image makes Next print a dev/build warning (`metadataBase … using "http://localhost:3100"`), forwarded once to the browser console after a recompile. The repo suggests `https://ventaiq.in` (support emails, `s3.ventaiq.in`), but the production URL is not confirmed, so I did not guess. Fix once confirmed: `metadataBase: new URL('https://<prod-host>')` in `app/layout.tsx`.
2. `app/privacy/page.tsx` line 22 has a pre-existing "unused eslint-disable directive" warning (rule is off repo-wide); left untouched to honour the one-change rule.
3. `ar` font-stack trade-off (§9.13).
