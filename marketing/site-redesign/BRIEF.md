# Homepage redesign — brief

**Request (from the VentaIQ team):** "Redesign the VentaIQ homepage and make it look like a
billion-dollar SaaS/CRM website like huly.io, etc., with the coolest themes."

## What exists today

- Route `/` → `frontend/src/app/page.tsx` (server, exports `metadata`) → renders
  `frontend/src/components/marketing/MarketingPage.tsx` (`'use client'`, ~535 lines).
- Styles: `frontend/src/app/marketing.css` (~1086 lines), everything scoped under `.mkt`. It
  `@import`s Google Fonts (Sora 500–800, Manrope 400–700). The rest of the app (dashboard) uses
  Mantine and must not be affected — keep all marketing CSS scoped.
- Copy: `frontend/src/i18n/landing.ts`. `en` is the full dictionary (`as const`, `LandingKey =
  keyof typeof en`). `hi` is typed `Dict` (all keys). Other locales are `Partial<Dict>` in `extras`;
  `t(key)` falls back to `en`. Locales: en, hi, es, ar (RTL — sets `dir="rtl"`), fr, zh, az, ru,
  pl, it. A language `<select>` lives in the nav. New keys: add to `en` (and `hi` for type-correctness);
  other locales fall back to English automatically.
- Sections today: sticky nav (logo, Problem / How it works / Features / Pricing / FAQ, language
  select, Login, Book a demo) → hero (logo, "Never lose a WhatsApp lead again.", sub, 2 CTAs,
  a hand-made HTML mock of a chat) → Problem (4 pains) → How it works (3 steps) → Features (6
  feature articles with fake grey placeholder panels) → Why MSMEs → Industries → Social proof
  (**placeholder quotes, labelled "Placeholder"**) → Pricing (3 plans, "Talk to us", no prices) →
  FAQ (5) → One-pager → Demo form (client-only, shows a thanks message) → Final CTA (demo,
  WhatsApp, login) → footer → mobile sticky bar (demo + WhatsApp).
- Baseline screenshots: `marketing/site-redesign/baseline-desktop.png` (1440 wide, full page) and
  `baseline-mobile.png` (390 wide @2x).

## Brand

- Name renders as **Venta** + gold-gradient **IQ** (Sora 700, tight tracking). Mark:
  `/marketing/ventaiq-mark.webp` (transparent, 456×362) or `/brand/ventaiq-logo.png` (on black).
- Tokens (marketing.css): bg `#020617`, surface `#0b1224`, card `#111827`, border
  `rgba(148,163,184,0.18)`, text `#f8fafc`, muted `#94a3b8`, navy `#0a2a6b` / `#1e3a8a`, gold
  `#d4af37` / `#f0d78c` / `#a67c1a`, WhatsApp green `#25d366`. In-product accent is violet `#8b5cf6`
  (Mantine primary) — the product UI screenshots are violet/indigo on dark slate.
- Display font Sora; body Manrope. (Product UI uses Geist.)

## Positioning & honest claims

VentaIQ is an AI WhatsApp CRM / "AI sales brain for WhatsApp", built first for Indian MSMEs
(stone, tiles, granite, building materials, wholesale) — "Agentic CRM". Verified product capabilities
(all exist in the codebase): unified WhatsApp inbox across numbers/instances (+ Instagram &
Messenger), AI auto-replies & nurture with human control (pause/resume AI, escalate/hand off), AI
summary per conversation, buying signals score (Hot/Warm/Cold), known info / lead fields the AI
collects, next stage automation ("Moves to Qualified automatically once collected…"), leads &
pipeline with stages, follow-ups (scheduled; can be AI-sent with a marketing material), tasks &
escalations, catalog/photo sharing in chat, photo gallery, call recordings attached to chats,
broadcasts, agent reports, web dashboard + Android/iOS mobile app (Play Store id
`com.aicrm.aicrm_mobile`), multiple languages.

**Do not invent**: customer counts, revenue/ROI numbers, ratings, logos of customers or partners,
testimonials, awards, integrations not listed above, prices. The current "placeholder" quotes must
not be shown on the redesigned page. Status-style numbers (e.g. "Hot · 72", "10:14 PM") may appear
only inside real product screenshots.

## Real product imagery (use these — never draw fake dashboards)

`frontend/public/marketing/` — cut from real renders of this repo's web & mobile apps with a demo
workspace (VentaIQ's own landing-page story: Ramesh Granite asks for Black Galaxy slabs at 10:14 PM,
AI replies, AI summary, handed to Priyanka at 8:02 AM):

| File | Size | Shows |
|---|---|---|
| `app-inbox.webp` | 2400×1350 | Full web app: header w/ logo, nav, inbox list, chat thread with AI replies, AI side panel |
| `app-handoff.webp` | 2400×1350 | Same, morning state: internal note "Assigning to Priyanka", assigned Priyanka |
| `app-panes.webp` | 2200×1639 | Just the three inbox panes (list, chat, AI side panel) — no app chrome |
| `crop-chat.webp` | 1272×1060 | Chat thread: customer enquiry → AI auto-reply → detail → context-aware AI reply |
| `crop-handoff-chat.webp` | 1272×1200 | Chat thread incl. 8:02 AM internal note |
| `crop-list.webp` | 640×1560 | Conversation list (9 chats, unread, Hot/Warm badges, city chips, "Human requested") |
| `crop-ai-panel.webp` | 660×860 | AI panel: AI summary, Hot · 72 buying signals, known info, next stage, still to collect |
| `crop-ai-panel-before.webp` | 660×860 | Same panel earlier: Warm · 45, less known info |
| `crop-followup.webp` | 880×1260 | "Next Follow up" modal filled; "At this time the AI sends the planned message…" |
| `crop-toasts.webp` | 896×298 | Success toasts "Follow-up scheduled successfully" |
| `mobile-chat.webp` | 900×1949 | Mobile app chat (same thread, AI Assistant bubbles, internal note) |
| `mobile-inbox.webp` | 900×1949 | Mobile app inbox (Priyanka · Open · 9 chats) |
| `ventaiq-film-720p.mp4` | 2.2 MB, 18 s | The VentaIQ launch film (with sound) |
| `ventaiq-film-poster.jpg` | 1280×720 | Poster frame ("Meet VentaIQ. Your Agentic CRM.") |
| `ventaiq-mark.webp` | 456×362 | Logo mark, transparent |

## Technical constraints

- Next.js **16.2.6** (App Router, Turbopack), React 19.2. Per `frontend/AGENTS.md`, consult
  `frontend/node_modules/next/dist/docs/` before using Next APIs. Notable: `next/image` `priority`
  is deprecated → use `preload`; image `quality` must be 75 (the default allowlist) or omitted;
  plain `<img>` needs `// eslint-disable-next-line @next/next/no-img-element`.
- **No new npm dependencies.** Motion = CSS (keyframes, transitions, `@property`, scroll-driven
  where it degrades gracefully) + small React hooks (IntersectionObserver, pointer tracking,
  `requestAnimationFrame`). Respect `prefers-reduced-motion`.
- Keep: i18n `t()` for every visible string, the language select, RTL support (`mkt--rtl` + `dir`),
  `/login` links, demo form (client-side thanks), WhatsApp link (`NEXT_PUBLIC_DEMO_WHATSAPP`),
  mobile sticky actions, anchors used by the nav, `metadata` in page.tsx (may be refreshed).
- Performance: hero must not ship megabytes; the film loads lazily (`preload="none"`, poster).
- Accessibility: semantic landmarks, visible focus, contrast ≥ 4.5:1 for body text in every theme,
  alt text on product images.
- Quality bar: compare against huly.io, linear.app, attio.com, vercel.com, raycast.com. Huly's
  signature: near-black canvas, enormous tight headline, a glowing light-beam/horizon behind a
  tilted real product screenshot, star/particle field, bento grids with live-feeling mini UIs,
  gradient hairline borders that catch light on hover, generous spacing, a cinematic closing CTA.

## "Coolest themes"

Ship a theme switcher in the nav with several polished themes (persisted in `localStorage` key
`ventaiq.landing-theme`; default = the brand theme). Every theme must keep the real screenshots
looking good and pass contrast.
