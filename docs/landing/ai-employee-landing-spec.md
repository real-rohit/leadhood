# VentaIQ landing page v4 — "AI employee" (spec)

Status 2026-11-12: spec final, build split over 4 cloud sessions (A shell + hero + jobs, B skills explorer,
C credit pricing, D job videos). The home page lives in `frontend/src/components/marketing/` (composition:
`MarketingPage.tsx`, sections in `sections/`, CSS in `frontend/src/app/marketing-sections/`, strings in
`frontend/src/i18n/landing.ts`).

## 1. Positioning

- VentaIQ is **not a CRM and not an ERP**. It is **an AI employee for your business**: it does the work,
  instead of waiting for you to type data into it.
- Jobs it does: sales chats (WhatsApp, Instagram, Messenger), follow-ups, social media (posts, reels,
  WhatsApp Status, comments), Meta ads (create, watch, pause, report), content studio (product photos,
  videos), operations and team (forms, tasks, stock, approvals), and a morning brief for the owner.
- Never use the words "CRM" or "ERP" in hero, headings or plan text. (SEO metadata may keep
  "WhatsApp" + "AI" terms; drop "CRM" from titles too.)
- Audience: Indian MSME owners who sell on chat (stone, tiles, granite, wholesale, manufacturing).
- Voice: plain, owner-to-owner, concrete. No "supercharge", "10x", "revolutionize", no fake counters, no
  stock-photo "employees", no logo marquees without real customers.

Copy (English source; Hindi goes in the `hi` dict; other locales fall back to English):

- Hero H1: **"One AI employee for your WhatsApp, Instagram and Meta ads."**
- Hero sub: "VentaIQ isn't software you have to fill in. It replies to every buyer, follows up, posts for
  you, watches your ad spend and gives you a brief every morning. Your team gets only the work that needs a
  person."
- Hero line under CTAs: "Made for Indian traders and manufacturers who sell on chat."
- CTAs: primary **"Start free trial"** (`/register?plan=growth`), secondary **"Chat with us on WhatsApp"**
  (`whatsappUrl`). "Book a demo" stays in nav and the Demo section.

## 2. Design system

Brand tokens are fixed (design/tokens.json, Ivory Crest): ivory page `--mkt-bg`, card `--mkt-surface`,
navy text `--mkt-text`, navy action `--mkt-accent`, gold `--mkt-emphasis` (highlights only), logo night
`--color-brand-logo-bg`. Fraunces display, Inter body. **No color literals** (`npm run lint:css` blocks
them) — only `var(--mkt-*)` / `var(--color-*)`. If a new color is really needed, add a token in
`design/tokens.json` + `npm run tokens:gen`.

Where the page gets its own character (inside the brand):
- **The night panel.** The hero's timeline sits on a deep-night panel (`--color-brand-logo-bg`) with
  ivory text and gold time stamps — the only dark block above the fold. It reads as "the shift your team
  doesn't work".
- **Time stamps as the structural device.** Times (11:40 pm, 2:10 am, 8:00 am) are the only numbering on
  the page, because the content really is a sequence. No 01/02/03 markers elsewhere.
- Section headings: Fraunces, sentence case, left aligned, no kicker pill above every heading (the old
  `SectionHeader` kicker is not used in new sections). No single highlighted word in headlines.
- Cards only where content is a set of equal things (job cards, plans). The skills list is a dense list,
  not cards. Mixed radii by hierarchy: panels `--mkt-r-2xl`, cards `--mkt-r-card`, chips pill.
- Motion: one orchestrated moment — the hero timeline plays once on load (≈ 9 s) and then waits for
  taps. Everything else is still unless the visitor acts (tabs, chips, expanders, slider). Respect
  `reducedMotion` from `useMkt()` (timeline shows all steps at once, videos show the poster).
- Mobile first: 16px gutters, no horizontal page scroll, horizontal snap rows for job cards, chips that
  scroll sideways, sticky bar stays (existing `StickyBar`, it watches `#mkt-hero-ctas`, `#demo`,
  `#mkt-finale` — keep those ids).

## 3. Page order (home `/`)

1. **Hero — "The night shift"** (session A). Left: H1, sub, CTAs (`id="mkt-hero-ctas"`), audience line.
   Right (below on mobile): night panel with a vertical timeline of one real-looking night:
   - 11:40 pm · WhatsApp — buyer asks "Black Galaxy slab rate? Need for a Jaipur site." → AI reply with
     rates + 4 photos.
   - 11:44 pm · Sales — asks size and city, scores the lead **Hot**.
   - 11:52 pm · Sales — sends proforma invoice PI-0142 as PDF.
   - 2:10 am · Meta ads — "Kitchen slabs – Jaipur" cost per lead up 62% → paused, waiting for your OK to
     move ₹1,500 to the winning ad set.
   - 7:00 am · Social — WhatsApp Status and an Instagram reel posted from new arrivals.
   - 8:00 am · Owner — morning brief: "3 hot leads, 1 site visit Saturday, ads saved ₹1,200 overnight.
     Priyanka has the Jaipur lead."
   Hour chips above the list let people jump; each step expands into a small chat/receipt card. Plays
   once (≈ 1.5 s per step), stops on the brief.
2. **Plain facts strip** (A): four facts, not vanity counters — "Replies in seconds, 24 × 7" · "8 jobs,
   112 skills" · "English, Hindi, Hinglish" · "Web, Android and iPhone".
3. **"A CRM waits. An employee works."** (A) — five situations, each a pair "With software" / "With
   VentaIQ": lead at 11 pm; day-3 follow-up; this week's Instagram posts; an ad wasting money; the quote
   / proforma. Desktop: two-column rows; mobile: stacked pairs (no wide table).
4. **Meet the jobs** (A, videos from D) — six job cards in a snap row (mobile) / 3 × 2 grid (desktop):
   Sales desk · Follow-ups · Social media · Meta ads · Content studio · Operations & team. Each card: job
   title, one-line job description, "First job on day one: …", 3 bullet skills, a square looping video
   (`/marketing/employee/<job>.mp4`, poster `/marketing/employee/<job>.jpg`; show the poster if the video
   is missing), and "See all N skills" → scrolls to the explorer with that job selected
   (`#skills?job=<job>` or a context setter).
5. **You stay the boss** (A) — the autonomy ladder per job: **Suggests** (drafts, you send) → **Asks**
   (does it after your OK, e.g. ad budget moves) → **Acts** (does it, tells you). Plus: shows you first
   before sending/deleting, undo for ad and setup changes, pause AI on any chat in one tap, the team gets
   the chat when AI pauses.
6. **Everything it can do — 112 skills** (session B) — explorer: count, search box ("type what you need:
   proforma, Status, ads…"), job chips (All + 8 jobs), list grouped by job; per job the top 3 are shown
   with one line each, the rest behind "+ N more". Empty search → "No skill matches “x”. Ask us on
   WhatsApp — we may already do it." with the WhatsApp button. Data: `skills-data.ts` (list in §6).
7. **Watch it work** (A) — the existing `AgentFilm` (AI Agent film) stays, retitled "Watch a day with
   the AI employee". `Film`, `NightShift`, `Problem`, `Why`, `Features`, `CapabilityStrip`, `OnTheFloor`
   leave the home page; delete each one no page uses any more (and its CSS + now-unused i18n keys).
8. **Pricing in credits** (session C) — §5.
9. **FAQ** (A) — new questions: Is VentaIQ a CRM? · What is a credit? · What happens when credits run
   out? · Will AI talk to customers without my control? · Do I need the WhatsApp API? (works on WhatsApp
   Web numbers and the official API) · Which languages? · Can my whole team use it?
10. `Demo`, `Finale` (new copy: "Give your business an employee who never sleeps." / sub "Start free.
    Your AI employee starts working on day one."), `Footer` (tag line: "The AI employee for Indian
    MSMEs."), `StickyBar`, `AppDownloadPopup` — existing components.

Nav pages (`NAV_SECTIONS` routes stay, labels and contents change):
- `/problem` → label "Why VentaIQ": Not-a-CRM + You stay the boss.
- `/how-it-works` → "A day at work": Hero timeline section + Meet the jobs + Watch it work.
- `/features` → "112 skills": Meet the jobs + skills explorer.
- `/pricing` → pricing + FAQ.  `/faq` → FAQ.
Update each route's `metadata` (title/description) to the new positioning.

## 4. Strings and i18n (avoid merge conflicts)

Each session puts its strings in its **own file** `frontend/src/i18n/landing-sections/<name>.ts`
exporting `export const <name>En = {…} as const` and `export const <name>Hi: Record<keyof typeof
<name>En, string> = {…}`, and adds exactly one spread to each of `en` and `hi` in `landing.ts`
(`...employeeEn` / `...employeeHi`). Names: A `employee`, B `skills`, C `creditPricing`. Key prefixes:
A `emp*`, B `skl*`, C `cp*`. English is the source; Hindi in Devanagari; never Hinglish in code strings.
The skills list itself (112 items) lives in `skills-data.ts` as English (it is product data); the explorer
chrome is translated.

## 5. Pricing in credits (session C)

Facts (code: `backend/src/modules/ai/utils/ai-credits.util.ts` `DEFAULT_AI_CREDITS`, plans in
`backend/src/modules/billing/billing-plans.ts`; super admin can edit both):
- Starter ₹2,999/mo (₹29,990/yr), 3 users, 1 WhatsApp number, **3,000 credits / month**.
- Growth ₹6,999/mo (₹69,990/yr), 10 users, 3 numbers, **7,000 credits / month** (featured).
- Business ₹14,999/mo (₹149,990/yr), 25 users, 5 numbers, **15,000 credits / month**.
- Trial: 1,000 credits once. Yearly plans get the same credits each month.
- Credits reset on the 1st (IST), no carry-over. Top-up packs (Business and Custom): ₹2,000 → 3,000,
  ₹5,000 → 7,500, ₹10,000 → 15,000 credits, valid 12 months, used after plan credits.
- At zero: AI pauses for that business — chats are saved and go to your team, nothing else stops, no
  surprise bills. 80% used → warning.
- Prices + 18% GST. 30-day money-back on the first payment (keep the existing note).

Backend: `GET /public/billing-plans` adds `aiCredits` (monthly credits) per plan, read from the saved
`platform_settings.aiCredits` row through `parseAiCreditsSettings` (pure util, import only that file —
no AI module import into billing, to avoid circular imports; boot-test after). Also return
`trialCredits` and `topupPacks` (price + credits only) so the page follows Super Admin edits. Spec test.

What one credit buys (approximate, at today's margin; keep as constants in one place with a comment that
they come from `ai_usage_logs` averages in `docs/billing/ai-credits-plan.md`):
- one customer chat handled end to end by AI (reply + checks + notes) ≈ **3 credits**
- one AI product photo ≈ **10 credits**
- one 30-second product video (voice + photos) ≈ **30 credits**
- one 8-second AI-generated video clip ≈ **100 credits**

Plan card: name, who it is for, price (/month, yearly line), **credits big** ("7,000 AI credits a
month"), then "That's about: 2,300 AI chats · or 700 product photos · or 230 short videos" (say "or",
it is one-or-the-other; add "most businesses use a mix"), then users/numbers, then 3 plan items
(no "unlimited AI replies" — that is no longer true), CTA "Start free trial".

Under the cards:
- "What credits buy" strip (the four rates above).
- **Credit calculator**: three sliders — AI chats per day (0–300), product photos per month (0–500),
  short videos per month (0–100) → credits per month → "Growth fits you" (or "Business + a ₹2,000
  top-up"). Live result, `aria-live="polite"`, works by keyboard; on mobile sliders stack full width.
- Rules list: resets monthly · top-ups from ₹2,000 · at zero AI pauses, your team takes over, no
  surprise bills · Meta's WhatsApp template charges billed at actual cost.
Plan items rewrite (English): Starter — "AI sales desk and follow-ups", "Inbox, leads and tasks",
"Android and iPhone app"; Growth — "Everything in Starter", "Social media and Meta ads jobs",
"Broadcasts, call recordings, lead routing, dashboards"; Business — "Everything in Growth",
"Operations: forms, process chains, stock", "Top-up credit packs and setup help".

## 6. Skills list (session B) — 112 skills, 8 jobs

See `docs/landing/skills-inventory.md` (same branch). Jobs and ids: `sales` (1–25), `followups`
(26–35), `social` (36–49), `ads` (50–62), `studio` (63–72), `operations` (73–89), `manager` (90–101),
`sourcing` (102–108), `connect` (109–112). Each item: `{ id, job, title, top?: true }`; mark 3 `top`
per job. Count shown = list length (don't hard-code 112).

## 7. Videos (session D)

Six square loops, 1080 × 1080, 30 fps, 8–12 s, silent, seamless loop, made with HyperFrames
(`marketing/landing-videos/` project, one composition per job). Output `frontend/public/marketing/employee/
<job>.mp4` (H.264, ≤ 1.5 MB each, `-movflags +faststart`) + `<job>.jpg` poster (first meaningful frame,
≤ 120 KB). Jobs: `sales`, `followups`, `social`, `ads`, `studio`, `operations`. Each shows the job being
done with real-looking product UI (reuse `frontend/public/marketing/*.webp` screens and draw chat bubbles,
cards, ad numbers in the brand tokens' hex values — the video is a rendered file, not page CSS). Text in
video: English, large (≥ 44 px at 1080), one short line per beat, readable on a phone. No voice, no
music (page plays them muted).

## 8. Quality bar for every session

- `cd frontend && npx tsc --noEmit -p tsconfig.json` on your files, `npm run lint` (includes color
  literals + MCP hints check). Marketing pages are not dashboard pages, so no MCP hint entry needed.
- Keyboard focus visible, `prefers-reduced-motion` respected, contrast AA, works at 360 px wide.
- Branch `claude/landing-<a|b|c|d>-…`, push it; CI runs the checks. Don't push to master.
