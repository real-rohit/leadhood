# Website visitor capture — plan (separate track)

> Not the VentaIQ "Web capture" feature. That is the browser extension that reads B2B directories and IndiaMART BuyLeads; its plan is [web-capture-plan.md](web-capture-plan.md). This file is about capturing visitors of a business's own website and builds on the website widget (G7.5).


Status: plan (nothing built yet). Follows G7.5 (the website widget) and the catalogue analytics visitor tracking.

"Web capture" = everything that turns a visitor on the business's **own website** (or a VentaIQ site, catalogue or pitch) into a **known lead with context**, and then acts on it automatically.

## 1. Where we are today

| Piece | What it does | Where |
|---|---|---|
| Website widget | One script tag adds a tracked WhatsApp button and a name + phone + message form | `backend/src/modules/website-check/website-widget.*`, table `website_widgets` |
| Enquiry endpoint | `POST /api/embed/:key/enquiry`: bot checks (hidden field, 3 s timer), same-site origin check, Redis rate limit, creates a lead (`source: own_website`), attributes it to the "own website" link | `WebsiteWidgetService.enquiry` |
| Tracked links + attribution | A ref code on WhatsApp links ties a chat to a post, QR code or page | `MarketingLinksService`, `marketing_attributions` |
| Weekly website check | Re-checks the site and tells the owner what got worse | `watchDue` |
| Visitor tracking | Random visitor id, sessions, beacons, tracked share tokens, lead timeline line | catalogue analytics (`catalog_sessions`, `catalog_share_links`), pitch analytics |

## 2. What is missing

1. **Anonymous visitors are invisible.** Only people who press the button or send the form exist. A visitor who read 5 product pages and left is lost.
2. **No identity bridge.** When a visitor later messages on WhatsApp, we cannot connect that chat to what they browsed.
3. **One form, one shape.** Name, phone, message only. No product, quantity, city, file, or per-page forms.
4. **Nothing happens after capture** except a lead row and a notification.
5. **No capture analytics.** We do not know the best pages, the drop-off, or the cost per lead by page.
6. **One channel in.** No exit-intent, callback, chat, or click-to-call capture.

## 3. Principles

1. **Revenue over vanity.** Measure by enquiries and sales a page started, not page views (same rule as G1).
2. **Capture first, ask later.** Never block a visitor. One tap to WhatsApp is always the main path.
3. **Consent is explicit.** Anonymous tracking is cookieless and stores no IP; identifying a person needs their own action (form, WhatsApp message, phone).
4. **One row per visit, not per event.** Prod has 2 CPUs. Same pattern as `pitch_sessions` and `catalog_sessions`.
5. **Every capture lands as one clean lead** with source, page, product and visit story, then flows through the existing routing and AI.
6. **Every feature is also on MCP, English first, Hinglish/Hindi only through i18n, and has MCP hints** (repo rules).

## 3b. Seamless by design (the bar for every phase)

The owner should never configure anything to get value, and the visitor should never feel the tool.

**Owner side: zero-touch**
1. **Paste a URL, done.** Website → Capture asks for the site link only. VentaIQ checks it (existing G7.1 check), detects WordPress / Shopify / Wix / Webflow / plain HTML, and shows one button: "Install". WordPress and Shopify install through the existing connection (no copy-paste); others show a single snippet with a "Check install" that turns green by itself when the script first loads.
2. **Smart defaults from the CRM.** Button number, greeting, language, business hours, reply promise, product list and routing come from what is already set up (WhatsApp number, business profile, catalogues, routing rules). Nothing to fill in to go live.
3. **Auto-detect pages and products.** The script and a one-time crawl find product pages, price pages and contact pages, and label them. No tagging work.
4. **Auto-built forms.** The first form is generated from the site's industry and products (stone: product, size, city, quantity). Owner edits only if they want.
5. **Self-tuning.** Triggers, button text and form wording adjust from results (W6 pulled forward as "safe auto mode"); the owner gets a one-line note of what changed, with Undo.
6. **Self-healing.** If the script is removed, the form fails or the origin is blocked, VentaIQ notices within the hour, fixes what it can (re-apply through WordPress/Shopify), and notifies once with the exact fix.
7. **Everything on one screen,** and everything also on MCP so the owner can say "turn on exit-intent for the Carrara page" to their AI.

**Visitor side: zero friction**
1. **WhatsApp first, form second.** One tap opens WhatsApp with a pre-filled message naming the page or product. The form is only a fallback or a trigger.
2. **No typing when we already know them.** A returning visitor who gave a number before sees no form; the button says "Continue your chat".
3. **Progressive capture.** Ask phone only; everything else is learned from the visit or asked later in WhatsApp by the AI.
4. **Never blocks, never nags.** Frequency caps, no full-screen overlays, no layout shift, script under 15 KB loaded async and wrapped so it cannot break the site.
5. **Same conversation everywhere.** Website visit, catalogue link and WhatsApp chat share one visitor story on the lead, so the agent never asks "what were you looking at?".

**Agent side: invisible plumbing**
1. The lead arrives assigned, with product interest filled, a first reply drafted or sent, and a call task with a deadline. The agent opens one lead page, not five tools.
2. Hot-visitor alerts land where the agent already works (Inbox notification and lead timeline), not in a new dashboard.

**Engineering rules that make this true**
- Reuse, do not rebuild: leads, routing, tasks, AI harness, marketing links, apply path, notification and MCP layers all stay as they are.
- Every automation has a switch, a log line on the lead, and an Undo or pause.
- One visitor id model across site, catalogue and pitch so identity merges without a new system.
- Failure never reaches the visitor: beacons fail silent, enquiries are queued and retried so a real lead is never lost.

## 4. Target experience

A visitor reads 4 stone pages on the owner's site, taps WhatsApp. The chat opens with a pre-filled message naming the product they last viewed. In VentaIQ the lead appears already tagged (product interest, city, pages read, time on site), assigned by the existing routing rules, and the AI's first reply mentions the product. If they had left without writing, a form or callback prompt would have caught them on the way out.

## 5. Phases

### W0 — Zero-touch install (new, first)
- Website → Capture screen: paste URL → platform detection → one-click install (WordPress/Shopify through the existing apply connection; snippet + auto "Check install" for others).
- Defaults pulled from the CRM (number, language, hours, greeting); widget live without a single setting touched.
- Install health: script heartbeat (`lastSeenAt` exists), failure alerts, auto re-apply where possible.
- MCP: `get_capture_status`, `install_capture_widget`.
- Effort: about 1 week. Mostly wiring existing G7 pieces together.

### W1 — Visitor sessions on the site script (foundation)
- Extend the widget script to send **one beacon per visit** (same cadence as catalogues: 3 s, every 10 s, on hide): visitor id (localStorage), pages viewed (path + title, max 30), active time per page, scroll depth, referrer, UTM params, device, landing page.
- Table `web_sessions` (org, widget id, visitor id, lead id nullable, landing, referrer, utm jsonb, pages jsonb, active_ms, device, country/city from a coarse lookup done server side and **not stored as IP**, started/last_seen).
- Table `web_visitors` (org, visitor id, first_seen, last_seen, visit_count, lead id nullable) so repeat visits group.
- Skip: signed-in team members (same `accessToken` rule), bots (user agent + no-JS means no beacon), link-preview fetchers (no JS).
- Settings: new **Website → Capture** tab with the switch "Record visits", a plain consent line, and "Install check" (reuses `lastSeenAt`).
- Product detection: read `<meta property="product:*">`, JSON-LD `Product`, or a `data-viq-product` attribute so the session records which products/pages were viewed. For VentaIQ-hosted sites the page payload already knows.
- MCP: `get_web_capture_overview`, `get_web_sessions`.
- Effort: about 1 week. Risk: low.

### W2 — Identity bridge (anonymous → lead)
- Widget WhatsApp button appends a **short visit code** to the pre-filled message, e.g. `Hi, I'm interested in Statuario (#v7k2)`. The inbound webhook already extracts ref codes for attribution; extend it to resolve `#v7k2` to the `web_session` and set `lead_id`.
- Form submit attaches the current `visitor_id` and session id, so earlier anonymous visits of that browser are linked to the new lead (`web_visitors.lead_id`).
- Click-to-call links (`tel:`) and email links get the same tracking via a redirect or click event, and capture "call intent" as a signal.
- Lead timeline line per visit: `Browsed website · 6m 20s · Statuario, Carrara · from Google` (same one-line-that-fills-in pattern as `catalog_viewed`, type `web_visited`).
- Cross-link with catalogue tokens: if the same visitor id opens a tracked catalogue link, merge them into one story.
- MCP: `get_lead_web_activity`.
- Effort: 1–1.5 weeks. Risk: medium (message-code parsing must never break chats).

### W3 — Smarter capture surfaces
- **Form builder** (Website → Capture → Forms): fields (name, phone, email, city, product picker, quantity, requirement, file/photo upload, budget), per-page or per-product forms, success message, WhatsApp redirect after submit. Reuses Operations forms field types where possible so we do not build a second form engine.
- **Smart triggers** (all optional, off by default): exit-intent (desktop), scroll 60% on a product page, 30 s on page, returning visitor. Each shows the form or a "Get price on WhatsApp" prompt. Frequency cap per visitor.
- **Callback request** ("Call me in 5 minutes") that creates a call task with a deadline.
- **Product enquiry button** on product pages: opens WhatsApp with "Interested in <product> (from website)", tags the lead with that product.
- **Click-to-chat on any element** via `data-viq-whatsapp="<product>"`.
- **Language**: forms and prompts in English or Hindi (existing widget `language`), more later through i18n.
- MCP: `list_capture_forms`, `create_capture_form`, `update_capture_form`.
- Effort: 2 weeks.

### W4 — Automatic actions after capture
See section 6 for the full list. Phase delivers: instant WhatsApp acknowledgement, routing by page/product/city, task creation, hot-visitor alerts, AI first reply with context.
- Effort: 2 weeks. Reuses routing rules, follow-up rules, task engine, AI harness.

### W5 — Capture analytics and funnel
- Screen **Website → Capture analytics**: visitors, sessions, leads, conversion rate, top landing pages, top pages that lead to enquiries, source/UTM split, device split, time to first reply, lead to won, cost per lead when an ad link is attributed.
- Page table: views, avg time, enquiries, enquiry rate, "pages people read but never enquire from" (candidates to fix).
- Product table: views, enquiries, link to the catalogue interest score so website interest and catalogue interest are one list.
- Funnel: visit → viewed product → started form → submitted → replied → quote → won.
- Weekly note to the owner (extends the existing weekly website watch): "3 pages bring 80% of enquiries; Carrara page has 400 views and 0 enquiries".
- MCP: `get_capture_funnel`, `get_capture_pages`.
- Effort: 1.5 weeks.

### W6 — Growth loop
- **Safe auto mode first:** small, reversible tuning (button text, trigger timing, form order) applied automatically with a note and Undo; bigger changes (page rewrites) stay as suggestions.
- A/B test of form wording, button text and trigger timing; AI picks the winner after N visits.
- Retargeting audiences: push converted and high-intent visitors to Meta Custom Audiences, send Meta CAPI events for website leads (shared with catalogue Phase 3).
- AI suggestions: page rewrites for pages with high views and low enquiries, using the existing website fix engine (G7.2) and apply path (WordPress/Shopify).
- Effort: 3+ weeks, after W1–W5 have data.

## 7. Automations (all automatic, each with a switch)

**On first contact**
1. Instant WhatsApp acknowledgement within seconds (template or session message), in the lead's language, naming the product or page.
2. Create the lead with source, landing page, UTM, referrer, device, city, pages read, products viewed, time on site.
3. De-duplicate against existing leads and customers by phone (existing conflict path): attach the visit to the existing lead and notify its owner instead of creating a duplicate.
4. Auto-assign through the current routing rules, with new conditions: page/product, city, UTM campaign, business hours, language.
5. Create a "Call within N minutes" task with a deadline; escalate to the manager if it is missed (existing escalation reminders).
6. Tag product interest on the lead from viewed products (`set_lead_products` equivalent).
7. AI first reply that references what they looked at, using the web story as context (same plan as catalogue Phase 2).

**Hot-visitor automations**
8. Score visitors live: pages, time, return visits, pricing page, product depth, form started but not sent.
9. Alert the owner or assigned agent when a **known lead** is browsing the site now (rate limited, once per 6 h per lead).
10. Alert when an anonymous visitor crosses a high-intent score and a WhatsApp number is not yet known (shows as "hot visitor", no personal data).
11. Auto-open a proactive prompt for hot visitors ("Want the price list on WhatsApp?").

**Recovery**
12. Abandoned form: if a visitor typed a phone (blur on the phone field with a valid number) but did not submit, save a partial lead after a short delay, flagged `partial`, and send a soft WhatsApp nudge only if consent text was shown on the form.
13. Returning visitor who earlier gave a phone: greet by name, skip the form, and notify the agent.
14. "Visited, no reply in 24 h": follow-up task or message through the follow-up rules.

**Enrichment**
15. Normalise phone numbers to E.164 and detect country; fill city/state from the number or the visit.
16. Spam and junk filter: honeypot, timing, duplicate text, disposable numbers, rate limits, optional hCaptcha or Turnstile when attack patterns appear; junk goes to a review tray, not the pipeline.
17. AI classifier on the message: requirement type, urgency, quantity, budget, language; writes into lead fields.
18. Auto-translate non-English messages for the agent while keeping the original.

**Reporting**
19. Weekly owner digest: leads by page, best/worst pages, hot visitors not yet contacted.
20. Auto-pause a form or trigger that stops converting (open rate falls) and tell the owner.
21. Install health: script missing, form failing, or origin blocked for N hours triggers a notification with the fix.

## 8. Full list of advancements (beyond the phases)

**Capture channels**
- Embedded WhatsApp chat widget with a welcome message and quick replies per page.
- Voice note or photo upload in the form (customers send a stone photo they want).
- Click-to-call with call tracking by number swap per source (needs telephony).
- QR on printed material landing on a capture page with the source baked in.
- Popup for newsletter or catalogue download that returns a **tracked catalogue link** (ties website to catalogue analytics).
- Instant quote calculator or size/price estimator that captures phone before showing the number.
- Product comparison and shortlist on the site, "Send my shortlist on WhatsApp".
- Live availability ("12 slabs in stock") that nudges enquiry.
- Multi-step quiz ("What are you building?") that scores and routes.
- Google Business Profile and Maps messages into the same lead funnel.
- Embedded Instagram/Facebook lead forms mapped into the same lead shape.
- Email capture and email-in parsing for sites that only expose an email address.

**Intelligence**
- Visitor-to-company resolution for business visitors (reverse IP to company, only for company ranges, no personal data) — optional, off by default.
- Intent topics per visitor from page text ("granite countertops", "export").
- Lookalike scoring: which visitor behaviours preceded past wins.
- Best time to call per lead from visit times.
- Attribution beyond last click: first touch, last touch and assist per lead.
- Offline conversion upload (sales that closed after a visit) back to Google Ads and Meta.

**Experience and conversion**
- Per-page prefilled WhatsApp messages (product name, URL, quantity).
- Personalised banner for returning leads ("Welcome back, Ramesh — your Carrara quote is ready").
- Smart button text by device and hour ("Chat now" when the team is online, "Leave a message" when not).
- Business-hours aware widget with the real reply time promise.
- Multi-language widget (English, Hindi, Hinglish via i18n) chosen by browser language.
- Accessibility: keyboard, screen reader labels, focus trap (widget already has close and focus handling).

**Platform and integrations**
- Plugins or one-click install for WordPress and Shopify (extends the existing apply path), Wix/Webflow snippets, Google Tag Manager recipe.
- Server-side events and a JS API: `viq('identify', {phone})`, `viq('track', 'quote_viewed')` for sites with their own checkout or forms.
- Webhooks and Zapier-style outbound of captured leads.
- Inbound webhook endpoint for any form tool (Typeform, Jotform, Elementor) mapped to a lead.
- Multiple sites per organization (today one widget per org) and per-site settings.
- Subdomain and multi-brand sites, with separate numbers and routing per site.

**Operations**
- Role-based access: managers see all sites; agents see only their captured leads.
- Audit log of widget changes and form edits.
- Data retention controls and one-click export/delete of a visitor's data on request.
- Cache-friendly script with versioning and a signed config so a script update never breaks customer sites.
- Health dashboard: script load rate, form success rate, beacon errors.

## 9. Data model (additive, planned)

- `web_visitors(id, organization_id, widget_id, visitor_id, lead_id?, first_seen_at, last_seen_at, visit_count)` — unique `(widget_id, visitor_id)`.
- `web_sessions(id uuid from browser, organization_id, widget_id, visitor_id, lead_id?, lead_activity_id?, landing, referrer, utm jsonb, device, geo jsonb (city/region only), active_ms, pages jsonb, products jsonb, events jsonb (form_started, cta_click, call_click), started_at, last_seen_at)`.
- `capture_forms(id, organization_id, widget_id, name, page_rule jsonb, fields jsonb, trigger jsonb, success jsonb, enabled, version)`.
- `capture_submissions(id, form_id, session_id?, lead_id?, status: lead|partial|junk, payload jsonb, created_at)`.
- Extend `website_widgets`: `record_visits`, `consent_text`, `triggers jsonb`; keep one-per-org unique index until W6 multi-site, then drop it.
- Indexes: `web_sessions(organization_id, started_at desc)`, `(lead_id, started_at desc)`, `(widget_id, started_at desc)`.

## 10. API (planned)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/embed/:key/track` | public, rate limited 120/min/IP, origin check | Visit beacon |
| POST | `/api/embed/:key/enquiry` | public | Existing; adds visitor and session ids, extra fields |
| GET | `/api/embed/:key/config` | public, cacheable | Forms, triggers, texts |
| GET | `/website/capture/overview?days=` | manager+ | KPIs, funnel, pages |
| GET/POST/PUT/DELETE | `/website/capture/forms` | manager+ | Form builder |
| GET | `/leads/:id/web-activity` | lead access | Visits of a lead |

## 11. Privacy, abuse, performance

- No IPs stored (only the rate-limit key). Geo is coarse (city/region) and computed on the fly.
- Visitor id is random, in localStorage, never a fingerprint. No cross-site tracking.
- Cookieless by default; a configurable consent line shown on the form and on the widget. Honour Do Not Track and a `data-viq-optout` switch.
- Compliance: India DPDP Act (consent, purpose, deletion on request), WhatsApp opt-in rules for outbound messages. Acknowledgement messages go only after the visitor gave their number in a form that showed consent text.
- One row per visit; the beacon is skipped when nothing changed. Cap 30 pages and 100 events per session.
- Origin allow-list per widget; strict validation; Redis rate limits that fail open; Product and page names come from the database or a verified page payload, never raw from the browser into the timeline.
- Script size budget under 15 KB gzipped, loaded async, no layout shift, no blocking of the host page. Wrapped in try/catch so it can never break the customer's site.

## 12. Repo rules checklist for each phase

- UI text in English; Hinglish/Hindi through `frontend/src/i18n/app/*.ts` and `node scripts/export-te-messages.mjs`.
- Every feature on MCP with the same permissions; run `python3 scripts/mcp-coverage-audit.py`.
- New pages get an entry in `frontend/src/components/mcp-hints/hints.ts` and `webMcpHints.ts`; run `node scripts/check-mcp-hints.mjs`.
- Add the screens to member nav sections (frontend and backend lists) so they can be turned on per member.
- Migrations are additive (`IF NOT EXISTS`); apply by hand on the local DB if the migrator skips them.
- Mobile gets a read-only "Website activity" card on the lead screen, like the catalogue views card. Use `[skip apk]` until the owner asks for a build.
- Tests: unit specs for beacon cleaning, scoring and routing rules; DB specs for the visit → lead link, partial leads and de-duplication; a manual run on the Local Admin org.

## 13. Suggested order and effort

| Order | Phase | Effort | Why now |
|---|---|---|---|
| 1 | W0 Zero-touch install | 1 week | Makes every later phase usable without setup |
| 2 | W1 Visitor sessions | 1 week | Everything else needs the data |
| 3 | W2 Identity bridge | 1–1.5 weeks | Turns anonymous visits into lead context |
| 4 | W4 Core automations (items 1–7, 12, 16) | 1–2 weeks | Biggest value: faster, richer first response |
| 5 | W3 Forms and triggers | 2 weeks | More ways in, per-page capture |
| 6 | W5 Analytics and funnel | 1.5 weeks | Shows what works |
| 7 | W6 Growth loop (safe auto mode first) | 3+ weeks | Needs data from the earlier phases |

## 14. Open questions for the owner

1. Is the target the **business's own website** (the widget), VentaIQ-hosted sites, or both at the start?
2. Should hot-visitor alerts go to the lead owner only, or also to a manager group?
3. Do we allow the automatic acknowledgement on WhatsApp before a human replies, in every case, or only inside business hours?
4. Is reverse-IP company detection acceptable, or should we leave it out for privacy?
5. Multiple websites per organization: needed in the first release or later?
6. Which platforms first for one-click install: WordPress, Shopify, or a Google Tag Manager recipe?
