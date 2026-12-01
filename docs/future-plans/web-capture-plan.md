# Web capture — plan (v3: Autopilot, synced with master of 2026-11-05)

Status: plan. Nothing in this file is built yet unless the "Where we are" section says so.

**Web capture** is the VentaIQ feature that reads business information from other websites and puts it in the CRM: the **VentaIQ Capture** browser extension (`extensions/ventaiq-capture`), the **Web capture** page in VentaIQ web (`/dashboard/web-capture`), and the MCP tools behind them. (An earlier draft of this plan was about visitors of the customer's own website. That is a different track and now lives in `website-visitor-capture-plan.md`.)

## 1. Where we are (built, on master)

| Piece | What it does today | Where |
|---|---|---|
| Extension v1.1.1 (Chrome, manifest v3) | Product page: "Save supplier to VentaIQ". List page: "Save all on this page", one product page every 10–14 s, 300 pages a day, stops on a bot check | `extensions/ventaiq-capture/` |
| Site readers | One hand-written DOM reader per site: **StoneContact** and **IndiaMART** (`seller.indiamart.com/bltxn`) | `sites/stonecontact.js`, `sites/indiamart.js` |
| Sign-in | The same MCP OAuth flow as AI clients (dynamic registration + PKCE through `chrome.identity`); token in `chrome.storage.local` | `background.js` |
| Save as vendor or lead | `import_vendors` MCP tool → `VendorCaptureService`: vendor profile + draft offerings for the review queue, or a buyer lead. Dedupe by phone. A phone that already has a lead is never changed. Optional call task. Never sends a message to the contact. Lead source `web_capture`, tag `Source: <site>`. Batches of up to 50 | `backend/src/modules/vendors/vendor-capture.service.ts` |
| IndiaMART BuyLead buying | Reads each BuyLead card; owner's hard filters first (states, product words, min order value, GST, catalogue views, age), then one AI call per batch with the business's products and the owner's plain-words rules. Verdict buy/skip with a reason per card. Approve mode (a person presses Buy) or auto mode (20–35 s apart). Daily limit (default 25) held in VentaIQ across agents. Every purchase: reserve → click → watch answer → record. Unclear outcome counts as bought and stops auto-buying. The bought lead arrives through the normal IndiaMART pull and is matched and tagged "BuyLead: AI bought" with the reason as a note | `backend/src/modules/indiamart/buylead.*`, table `indiamart_buylead_decisions` (migration 0285) |
| Web capture page | Extension download and install steps, BuyLead settings (mode, rules, limit, filters), decision log with period/verdict/status filters | `frontend/src/app/dashboard/web-capture/page.tsx` |
| AI route | Own route `web_capture` (Settings → AI, budget caps, default effort low) | `ai-service-routing.util.ts` |
| MCP | `import_vendors`, `get/update_buylead_settings`, `evaluate_buyleads`, `reserve/record_buylead_purchase`, `list_buylead_decisions` | `mcp-buylead.*`, `mcp-coverage.tools.ts` |
| Access | Own nav section `web-capture` (owner/admin by default, can be given per member); belongs to the **Leads & pipeline** area switch, so a workspace with that area off (for example a Colony workspace) loses it | `member-pages.ts`, `org-modules.registry.ts` |

## 2. What is missing

1. **Two sites only, and fragile.** Each site is a hand-written reader. When the site changes its HTML the reader breaks silently, and every new site needs an extension release plus a manual reinstall.
2. **Manual install and updates.** Download a zip, switch on Developer mode, Load unpacked. No auto-update, no way to tell which version a team member runs, no way to force an upgrade after a breaking change.
3. **Only runs while someone sits on the tab.** No schedule, no "capture while I'm away", no phone.
4. **The page shows BuyLeads only.** There is no history of vendors and leads captured from directories, no per-site numbers, no per-person activity, no extension health.
5. **AI is used in one place** (judging BuyLead cards). Captured suppliers and buyers are not scored, classified, enriched or fuzzy-deduplicated.
6. **Nothing happens after capture** beyond the optional call task. No rules, no follow-up, no re-check of a supplier's changed price or contact.
7. **No outcome loop.** We do not know cost per bought BuyLead, which ones replied, which were won, or which rules produce good leads, so the rules never improve.
8. **No other ways in.** Pasting a link, forwarding a link on WhatsApp, a CSV or Excel of a directory export, the phone.

## 3. Principles

1. **Never contact anyone automatically from a capture.** This is the existing design (collect mode, no message sent). Outreach stays a drafted, approved action.
2. **Human gate for money and messages.** Buying BuyLeads stays inside the owner's limit, mode and rules; auto mode stays opt-in with a visible Stop.
3. **Polite and safe on other people's sites.** Human pace, daily caps, stop on bot checks, no stored passwords, only the page the person has open or public pages. Each site gets a rating and a plain note of its terms before it is turned on.
4. **Reuse before rebuilding.** Leads, vendors review queue, tasks, follow-up rules, approvals, the AI route and budget, MCP and member-page gating already exist.
5. **Seamless.** Install in one click, update itself, add sites without releases, show clear health, and fail visibly rather than silently.
6. **Repo rules.** English text with Hinglish/Hindi only through i18n; every feature also on MCP with the same permissions; MCP hints on the page; module switch respected (403 `module_off`); additive migrations; mobile gets `[skip apk]` until the owner asks for a build.

## 3b. Autopilot: what the owner still does by hand today

The Web capture page today (screenshot of 2026-11-05) asks the owner to do all of this:

| Today on the page | Hand work |
|---|---|
| Install the extension: 4 steps (download, unzip, Developer mode, Load unpacked), then press Connect and approve, then set tags and call task | About 10 minutes, repeated for every team member and every update |
| Allow buying, How to buy, What to buy (free text), BuyLeads per day, Minimum order value, Skip older than, Must have one of, Skip products with, Only these states, Never these states, catalog-view switch, GST switch | 12 settings the owner must guess; nothing says if they are good |
| "Bought today: 0 of 25", "Checked 0 / AI picked 0 / Bought 0 / Not bought 0 / In VentaIQ 0" | The extension only works while someone has the BuyLeads page open, so the numbers stay 0 |
| Pressing Buy on each pick in "Approve first" mode | A person sits on the page all day |
| After a buy: the lead arrives tagged | The team must notice it, call, and judge if the rules were right |

**Target: the owner answers a few questions once, then reviews a weekly report.** Everything below is automatic, each with a switch, a log line and Undo or pause.

### The autopilot ladder (one control instead of twelve)
| Level | What VentaIQ does | Who decides |
|---|---|---|
| 0 Watch | Marks every card buy/skip with a reason; buys nothing | Owner reads |
| 1 Approve | Same, and shows "5 picks waiting" on web, app and push; one tap buys | A person |
| 2 Auto | Buys picks within limit, rules and hours | VentaIQ |
| 3 Auto + self-tuning | Level 2, plus proposes and applies small, reversible rule changes with a note and Undo | VentaIQ, owner reviews weekly |

VentaIQ **suggests moving up a level** only when evidence supports it ("In 30 picks you agreed with the AI 93% of the time. Switch to Auto?"), and **drops a level by itself** when results get worse (reply rate falls, credits wasted, errors).

### 1. Zero-touch setup
1. **One-click install** from the Chrome Web Store (unlisted). Chrome updates it by itself; the 4-step manual install stays as a fallback.
2. **Auto sign-in.** The web page and the extension recognise each other (a small handshake with the page the person is logged in to), so "Connect to VentaIQ and approve" disappears. The page shows "Connected: Amit, v1.2.0".
3. **Org defaults for tags and call task**, so a new member needs no setup. Per-member overrides stay optional.
4. **Setup wizard replaces the 12 fields.** On first open VentaIQ reads the business: products and categories, catalogues, vendor and customer types, the states of past customers and won leads, and past IndiaMART leads (tracked in `indiamart` leads) with their win/loss and value. The AI proposes: what to buy in plain words, states, minimum order value, age limit, include/exclude words, daily limit and best hours. The owner sees one screen: "This is what I will buy. Edit or Accept."
5. **Plain words become hard filters.** The text "Only Italian marble and granite slab buyers, order above ₹50,000, no tiles" is compiled once into structured filters, so most cards are decided in code with no AI call and the AI is only used for the grey area (cheaper, faster, repeatable, and the owner sees the compiled filters).
6. **Team members join themselves.** An invite link installs and connects a member in two clicks; members who run the extension without rights are told why.

### 2. Always-on capture (no one sits on the page)
7. **Scheduled sessions.** The extension keeps a pinned BuyLeads tab and refreshes it at human-like, jittered intervals during the owner's hours (for example every 10–20 minutes from 9:00 to 19:00 India time, never at night), using `chrome.alarms` and an offscreen document. BuyLeads are first-come, so fresh ones are caught in minutes.
8. **Burst mode** when many new cards appear or the daily limit is nearly unused near the end of the day: slightly faster, never above the safe pace.
9. **Supplier watchlists.** The owner saves searches ("granite exporters Italy", "marble slab suppliers Rajasthan"); VentaIQ runs them on schedule on the directory sites and saves new suppliers automatically, classified and scored, into the review queue.
10. **Pause and resume by itself:** bot check, IndiaMART logged out, no credits, computer asleep. VentaIQ shows the exact reason and resumes when the cause clears (and notifies once, not repeatedly).
11. **Phone nudge in approve mode.** "4 picks waiting, 2 hours left to buy" push with the verdicts; one tap to approve from the app while the computer does the click.

### 3. Learning from outcomes (the part that makes it improve)
12. **Every override is a lesson.** "Buy anyway" on a skip, or a skipped pick, is stored with the card and used as examples in the next AI prompts (few-shot), so the AI learns this owner's taste without a long rules text.
13. **Outcome tracking by itself.** Each bought lead is followed through first reply, quote, won/lost and value. A weekly job writes a plain report: cost per lead, reply rate, win rate, revenue per credit, by product, state, order-value band and hour posted.
14. **Rule coach.** After enough outcomes the AI proposes diffs ("Leads under ₹40,000 never replied: raise minimum to ₹40,000", "Rajasthan buyers win 3x: raise their priority"). At Level 3 small changes apply automatically with Undo; larger ones wait for approval.
15. **Credit pacing.** The owner sets a weekly or monthly credit budget instead of a per-day number; VentaIQ spreads it over the days and hours when good leads actually appear, and holds back when quality is low.
16. **Buyer memory.** Buyers who never answer, repeat buyers, existing customers and competitors are recognised before a credit is spent.

### 4. After a buy or capture: the lead moves by itself
17. **Auto-assign** by routing rules plus capture rules (product, state, order value).
18. **"Call within 5 minutes" task** for bought BuyLeads with an escalation if missed; BuyLeads go stale fast.
19. **Draft a first WhatsApp message** from the buyer's own requirement (product, quantity, city). It waits in the approvals inbox, one tap to send. Fully off by default, enabled per rule. Nothing is ever sent without approval.
20. **Draft a follow-up** after N days of no reply, also needing approval.
21. **Auto-fill the lead:** requirement, quantity, budget, location, product interest, from the BuyLead text.
22. **Nurture and re-engage:** low-fit captures go to a nurture segment; a reply from a once-skipped buyer raises that source's score.

### 5. Suppliers and directory records: confirm themselves when safe
23. **Confidence-based auto-confirm.** Vendor offerings that match an existing product group with high confidence, a valid phone, and no duplicate are confirmed automatically; the rest wait in the review queue with the reason.
24. **Fuzzy duplicate merge** (phone, company + city, website). Exact duplicates merge silently; ambiguous ones ask.
25. **Enrich** from the supplier's public website and normalise phone, country and city.
26. **Monthly refresh:** revisit saved supplier pages, update price and contact, and notify on a real change ("FOB price 120 → 135").
27. **Stale marking** when the page disappears or the phone fails.

### 6. Self-healing and trust
28. **Reader health checks.** Each site reader declares the fields it needs; when they vanish, the site turns red, capture for that site pauses, and admins are told with the failing URL.
29. **Auto-repair proposal.** The AI reads the failing page and proposes new selectors for the recipe; VentaIQ tests them on a few saved pages and shows "Repair ready — Apply". A site can be fixed without an extension release.
30. **Extension version gate and auto-update** so a breaking change never runs on an old build.
31. **Kill switch** per site, per member and for the whole org; an audit log of every buy and every setting change.

### 7. Reporting nobody has to open
32. **Daily line in the morning digest:** "Yesterday: 18 checked, 6 bought, 4 replied. 2 waiting for approval."
33. **Weekly autopilot report** with outcomes, the money, the rule changes made and proposed, and broken sources.
34. **Alerts only on exceptions:** credits low, auto-pause, reader broken, unusual skip rate, a big-ticket BuyLead matched.

### Page redesign (replaces the screenshot's layout)
- **Top:** one Autopilot card: current level, today's picks/buys/limit, next run time, health lights (IndiaMART, StoneContact, extension version, credits), and the **Pause all** switch.
- **Setup wizard** appears only until accepted; afterwards the 12 fields live under "Advanced rules" with the compiled filters shown as readable chips.
- **Waiting for approval** list (picks with reason, age, order value; Approve all / skip) — appears only at Level 1.
- **Results** (outcomes, cost per win, by product/state/hour), **Rule suggestions** (Accept / Decline), **Sources and health**, **Review queue** (suppliers), **Activity**, **Team**, **Setup**. The "BuyLeads checked" panel keeps its counters but becomes live and shows what the AI said and why.
- **MCP:** every control (level, hours, budget, watchlists, accept suggestion, pause) has a tool, plus prompts on the page ("Set up autopilot for my business and show me before turning it on").

## 4. Phases

### C0 — Health, telemetry and updates (do first)
- **Capture run log.** New table `capture_runs` (org, user, site, kind: vendor|lead|buylead, started/ended, pages read, saved, skipped, failed, extension version, error summary). The extension reports one row per run through a new `report_capture_run` MCP tool.
- **Reader self-test.** Each reader declares the fields it must find; if a page has none of them the extension shows "This page looks different" and reports `reader_broken` with the URL. The server flags the site red on the page and notifies the owner/admin once.
- **Version gate.** The API answers each call with `minVersion` and `latestVersion`; the extension shows "Update needed" and stops capturing below `minVersion`.
- **Install and update.** Publish the extension (Chrome Web Store, unlisted) so install is one click and Chrome updates it itself. Keep the zip as a fallback. The page shows the installed version per member.
- **Web capture page: Activity and Health tabs** (runs, saved/skipped/failed per site and per person, last seen, version).
- MCP: `report_capture_run`, `get_capture_health`, `list_capture_runs`.
- Effort about 1–1.5 weeks.

### C1 — Add a site without a release (recipes + AI fallback)
- **Recipes:** a site is data, not code: URL patterns, where the list is, where each field is (CSS selectors, text patterns), field mapping, pace. Stored per site in `capture_sources` and sent to the extension at start. StoneContact and IndiaMART are rewritten as recipes (their special flows, such as BuyLead buying, stay as named handlers).
- **Point-and-click teaching:** "Teach this site" in the extension lets an admin click the name, phone, product and price once on a sample page; VentaIQ saves the recipe and tests it on 3 pages.
- **AI fallback extractor:** when selectors fail, send the page's visible text (not the HTML, not cookies) to the `web_capture` AI route with the capture schema, validate the result in code (phone format, company present, no invented fields), and mark the item `ai_read` for review. Only on pages the person is capturing.
- **Candidate sites** to add first, each after a terms check: IndiaMART supplier pages, TradeIndia, ExportersIndia, Alibaba, Made-in-China, Justdial and Google Maps business listings, industry directories relevant to the org (stone, tiles, hardware, textiles). Sites that forbid scraping stay off, and the page explains why.
- MCP: `list_capture_sources`, `update_capture_source` (enable, pace, caps), `test_capture_recipe`.
- Effort about 2 weeks.

### C2 — Smart capture (AI on every captured record)
- **Classify:** supplier, buyer, competitor, agent/trader, or junk; confidence stored.
- **Fit score** against the business's products and rules (the same business context the BuyLead judge uses).
- **Extract structure from free text:** products, grades, sizes, MOQ, price and currency, delivery terms, certifications.
- **Fuzzy dedupe** beyond phone: company + city + website + normalised name; "possible duplicate" instead of silent skip, with one-click merge into the existing vendor or lead.
- **Enrich** from the supplier's own public website using the existing safe-fetch and website-check code (about page, products, email, social links), flagged `enriched`.
- **Normalise** phones to E.164 with country, fix casing and obvious typos, detect shared/call-centre numbers.
- **Tag product interest** on the lead (the same field the chat AI uses).
- Cost control: one batched AI call per capture batch on the `web_capture` route; per-org budget caps already exist.
- Effort about 2 weeks.

### C3 — BuyLead engine v2 (learn from outcomes)
- **Outcome link:** each bought BuyLead is followed through reply → quote → won/lost and the lead's value. Table `capture_outcomes` view over `indiamart_buylead_decisions` + leads (no new heavy table).
- **ROI screen:** bought per day, cost per lead (credit price entered once per plan), reply rate, win rate, revenue, cost per win; by product, state, order-value band, hour posted, rule version.
- **Rule coach:** after N outcomes the AI proposes rule changes ("Leads under ₹50k never replied: raise minimum order value"), shown as a diff the owner accepts or declines. Never applied silently.
- **Smarter filters:** per-product budgets, time windows, freshness first, a "never buy from this buyer/phone again" list, and a competitor-lead detector.
- **Cross-portal duplicates:** the same buyer on IndiaMART and TradeIndia, or an existing customer, is detected before a credit is spent.
- **Auto-pause:** stops auto mode when reply rate drops below a floor, credits run out, or the site shows errors; tells the owner why and how to resume.
- MCP: `get_buylead_roi`, `get_buylead_rule_suggestions`, `apply_buylead_rule_suggestion`.
- Effort about 2–3 weeks.

### C4 — Capture without sitting there
- **Scheduled sessions in the extension:** `chrome.alarms` + an offscreen document run a recipe at set times in a pinned tab while the computer is on (IndiaMART BuyLeads in the morning, StoneContact pages overnight) with the same pace and caps. The page shows next/last run.
- **Public pages on the server (optional, later):** a small worker with a fetch queue for public directory pages only (no logins, no stored cookies), strict per-site rate limits, running on one worker thread because production has 2 CPUs.
- **Logged-in sites stay in the extension.** VentaIQ never stores a person's IndiaMART password or session.
- Effort about 2 weeks for the extension scheduler; the server worker is a separate decision.

### C5 — After capture: rules and automations
See section 5. This phase adds **capture rules** (if/then on a captured record), the **review queue** for suppliers and buyers, **outreach drafts** that wait for approval, and **monthly refresh** of saved suppliers.
- Effort about 2–3 weeks. Reuses lead routing, tasks, follow-up rules, the approvals inbox, nurture segments and the notification layer.

### C6 — Other ways in (phone, link, file)
- **Paste a link** box on the Web capture page: VentaIQ fetches the public page (safe-fetch), reads it with a recipe or the AI extractor, shows the result for one-tap save.
- **Forward a link on WhatsApp** to the org's own number or a dedicated group: the bot replies with what it found and a Save button (uses the existing group/inbox plumbing).
- **CSV / Excel of a directory export** through the existing import sheet, with the same dedupe and classify steps.
- **Mobile app:** read-only "Captured today" card and, in approve mode, a push "5 BuyLeads waiting" with the verdicts so the owner can approve from the phone while the computer runs the buy. Chrome on Android has no extensions, so phone capture is link-based.
- **Other browsers:** Edge (same build), Firefox build later.
- **Action button:** an owner button "Capture this link" using the new owner-buttons system (B-series) so it can sit on the lead, Vendors and Inbox screens.
- Effort about 2 weeks.

### C7 — Web capture hub (the page, redone)
Tabs: **Overview** (captured today/week, saved vendors, leads, BuyLeads bought/skipped, spend, replies, wins, site health lights) · **Sources** (each site: on/off, pace, daily cap, last run, health, terms note, recipe version) · **Rules** (BuyLead rules + capture rules) · **Review** (drafts to confirm: classified, fit score, duplicates, enrichment) · **Activity** (runs and log) · **Team** (who runs the extension, versions) · **Setup** (install, update, sign-in, paste a link). Export CSV on every table. Date/site/person filters, same design tokens as the other analytics screens.
- Effort about 2 weeks, can start with C0's tabs and grow.

## 5. Automations (all automatic, each with a switch, a log line and Undo or pause)

**While capturing**
1. Skip records that are already known: phone matches an existing lead or customer, or a possible duplicate by company + city + website (shown as "already in VentaIQ" with a link).
2. Classify and score each record; hide junk and competitors from the main list but keep them in a "Filtered" tray.
3. Normalise phone, country and city; extract products, MOQ and price from text.
4. Enrich from the supplier's public site when a website is present.
5. Pace and caps adjust: slow down when the site is slow, stop on a bot check, resume tomorrow, keep per-site daily caps.
6. If a reader breaks, mark the site red, stop that site only, and notify admins with the URL that failed.

**On save**
7. Tag by site, product group and fit band (`Source: StoneContact`, `Fit: high`).
8. Route by capture rules: supplier of marble from Italy → Vendor team + review task; buyer with fit ≥ 80 and order value ≥ rule → assign a sales agent + "Call within 15 min" task; low fit → nurture segment.
9. Create review items (vendor offerings stay drafts until confirmed).
10. Add to a nurture segment or follow-up sequence by type.
11. Notify the right person once per batch ("12 suppliers saved, 3 need review"), not per record.

**BuyLeads**
12. Auto-buy within the daily limit, rules and time window; hold the limit across agents.
13. Skip a lead that duplicates a known customer or an earlier buy; skip repeat phone numbers.
14. After buying: match the pulled lead, attach the AI reason, assign by routing rules, create a "Call now" task with a short deadline because BuyLeads go stale fast.
15. Track reply, quote and win; update ROI automatically.
16. Suggest rule changes from outcomes; auto-pause on poor results; resume reminder.

**Outreach (drafts only)**
17. Draft a first WhatsApp message or email for approved records (the AI writes, the owner approves in the approvals inbox, then it sends from the normal channel). Off by default per rule.
18. Draft a follow-up if the first message got no reply in N days, still needing approval.

**Maintenance**
19. Monthly refresh of saved suppliers: revisit the profile URL, update price, contact and products, and flag changes ("Price changed from FOB 120 to 135").
20. Mark a supplier stale when its page is gone or its phone fails.
21. Weekly digest to the owner: captured, bought, replies, wins, rule suggestions, broken sources.

## 6. More advancements to consider (backlog)

**Sources and capture**
- Supplier **price watch** and alerts when a competitor's or supplier's price drops.
- Trade-show and exhibitor lists, Google Maps "stone supplier near X" sweeps by city, and importer lists from customs or export data feeds the org already buys.
- LinkedIn and Facebook are out by default (terms); a manual "save this profile" button on a single page the person is viewing may be considered per site.
- Image capture: save product photos and videos from a supplier page into the vendor's offerings or the product library, with consent flag and watermark rules (the media pipeline exists).
- PDF price lists and brochures attached to a page: extract text and prices with the AI extractor.
- Business card photo and WhatsApp-shared contact (vCard) capture on the phone.

**Quality and trust**
- Verification: WhatsApp-registered check on the phone (without messaging), GST lookup for Indian suppliers, domain age, simple reputation signals.
- Per-source quality score: share of captures that were kept, replied, won.
- Duplicate clusters for the whole database with a merge assistant.

**Team and control**
- Per-member daily caps and a leaderboard of who captured what.
- Approval rules for who may turn on auto-buy; audit log of every buy, setting change and recipe change.
- A "capture kill switch" in Settings that stops all extensions at once.
- Policy notes per site shown to the member before first use.

**Platform**
- Webhook out for captured items; inbound API for other tools to push records into the same pipeline.
- Multiple IndiaMART accounts or sub-accounts per org with a shared limit.
- Multi-language field handling for non-English directories (translate names and product text, keep the original).
- Integration with the catalogue and vendor offerings: a captured offering can become a catalogue product after review, and catalogue analytics then shows how customers react to it.

## 7. Data model (additive, planned)

- `capture_runs(id, organization_id, user_id, site, kind, extension_version, started_at, ended_at, read, saved, skipped, failed, error text, meta jsonb)`; index `(organization_id, started_at desc)`.
- `capture_sources(id, organization_id nullable for built-ins, key, label, status, recipe jsonb, recipe_version, pace jsonb, daily_cap, terms_note, health, last_ok_at, last_error_at)`; unique `(organization_id, key)`.
- `capture_items(id, organization_id, source_id, run_id, kind, external_url, fingerprint, raw jsonb, parsed jsonb, classification, fit_score, status: new|review|saved|duplicate|filtered|stale, vendor_id?, lead_id?, created_at)`; unique `(organization_id, fingerprint)`. This gives the review queue, history and refresh jobs one place to live; `indiamart_buylead_decisions` keeps its own table and links by `lead_id`.
- `capture_rules(id, organization_id, name, when jsonb, then jsonb, enabled, run_count, last_run_at)`.
- Extend `organizations.settings.buyLeadBuying` with credit price, time windows and the never-buy list (settings JSON, no migration).
- Next free migration number at build time (master is at 0295 plus the catalogue analytics 0296).

## 8. API and MCP (planned)

| Method | Path | Purpose |
|---|---|---|
| POST | `/capture/runs` | Extension reports a run (MCP `report_capture_run`) |
| GET | `/capture/overview?days=` | KPIs for the hub |
| GET/PATCH | `/capture/sources` | List and update sources, recipes, pace |
| GET | `/capture/items?status=&site=` | Review queue and history |
| POST | `/capture/items/:id/(save|merge|filter)` | Review actions |
| GET/POST/PUT/DELETE | `/capture/rules` | Capture rules |
| POST | `/capture/link` | Paste a link |
| GET | `/indiamart/buyleads/roi?days=` | BuyLead ROI (C3) |

Every route has an MCP tool with the same permissions, and the page gets entries in `mcp-hints/hints.ts` and `webMcpHints.ts`. Run `python3 scripts/mcp-coverage-audit.py` and `node scripts/check-mcp-hints.mjs`.

## 9. Safety, privacy and compliance

- **Terms of each site** are checked before it is enabled; the page shows the note and requires the admin to acknowledge it.
- **No passwords or cookies stored** by VentaIQ. The OAuth token for VentaIQ stays in the extension; per-user revoke from the Team tab.
- **Minimum data:** only business contact information (company, contact name, phone, address, products). No private or personal-profile scraping.
- **Personal data rules** (India DPDP Act): purpose is business-to-business contact; captured contacts can be exported and deleted on request; first contact (when drafted) identifies the business and offers opt-out.
- **WhatsApp:** no automatic first message from a capture, in line with opt-in and anti-spam limits.
- **Server load:** one row per capture item, one batched AI call per batch, no per-event tables; any server-side crawler runs single-threaded with a queue (production has 2 CPUs).
- **Audit:** every buy, rule change, recipe change and setting change is logged with user and time.

## 10. Order, effort and success measures

| Order | Phase | Effort | Why now |
|---|---|---|---|
| 1 | C0 Health, telemetry, updates (items 28, 30, 31) + Web Store install and auto sign-in (items 1–3) | 1.5 weeks | Reliable base; kills the 4-step install |
| 2 | **A1 Autopilot core:** ladder levels 0–2, compiled filters (item 5), setup wizard (item 4), scheduled sessions (7, 10), approval list, auto-pause | 2–3 weeks | Biggest cut in daily hand work |
| 3 | C2 Smart capture (classify, score, enrich, fuzzy dedupe; items 21, 24, 25) | 2 weeks | Quality per captured record |
| 4 | **A2 Learning loop (built: owner choices as examples, repeat-buyer skip, ROI, rule coach with Undo, credit pacing, Level 3):** overrides as examples (12), outcome tracking (13), ROI, rule coach (14), credit pacing (15), buyer memory (16), Level 3 | 2–3 weeks | Makes the autopilot improve itself |
| 5 | C5 Rules after capture (17–22, 23, 26–27) incl. approved WhatsApp drafts | 2–3 weeks | Turns capture into action |
| 6 | C1 Recipes + AI auto-repair (29) | 2 weeks | Add and fix sites without releases |
| 7 | C6 Other ways in (paste link, WhatsApp link, CSV, phone nudge item 11) | 2 weeks | Phone and link capture |
| 8 | Watchlists (9) and optional server-side crawler for public pages | 2+ weeks | Hands-free supplier discovery |
| 9 | Reporting (32–34) alongside each phase | continuous | Owner never has to open the page |

Success measures: share of captures that are kept after review, reply rate on captured buyers, cost per won BuyLead, time from capture to first human action, reader breakage found by the system instead of by a user, and sites added per month without an extension release.

## 11. Open questions for the owner

1. Which sites matter most after StoneContact and IndiaMART? Any you are not allowed to capture from?
2. Is auto mode for BuyLeads staying owner-only, or may managers switch it on?
3. Should outreach drafts (C5) exist at all, or must every first message stay fully manual?
4. Do you want the extension published on the Chrome Web Store (one-click install, auto-update), or kept as a private download?
5. Is a server-side crawler for public pages acceptable, given the 2-CPU production server?
6. What does one BuyLead credit cost, so ROI can show cost per lead and per win?
7. Should captured suppliers' product photos be saved to your media library?
8. How far should autopilot go without asking: allow Level 3 (small rule changes applied automatically with Undo), or keep every rule change as a suggestion?
9. Which hours should scheduled BuyLead sessions run, and may a team computer stay on with the tab pinned?
10. Are WhatsApp drafts for bought BuyLeads wanted at all (always approved by a person before sending)?
