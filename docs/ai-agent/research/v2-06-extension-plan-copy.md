# VentaIQ Extension Super Powers: Plan (owner's Claude Doc, 2026-11-10, faithful copy for review)

## Goal
The VentaIQ Capture extension becomes the hands of the VentaIQ agent. It reads and acts on any website inside the owner's own Chrome, where they are already signed in. This is what the one-screen "AI employee" needs: scrape lead lists (CPWD, tender sites, directories), guide setup on Claude, Gemini, Meta, Instagram, YouTube, and run daily jobs that feed the morning newspaper. Today the extension only reads two fixed sites and pages described by a recipe.

## What we have today
extensions/ventaiq-capture (v1.3.0 on master, MV3, ~780 lines) can sign in through MCP OAuth, call any VentaIQ MCP tool, run on a schedule with alarms.
- Site readers sites/stonecontact.js, sites/indiamart.js — hand-written; new site = new code + release.
- Recipes sites/recipe-reader.js — CSS selectors per site saved in VentaIQ; only "one product page = one vendor"; no tables/lists/paging.
- extract_capture_page — AI reads one page's text; doesn't move through a site.
- Saving: import_vendors only (no generic leads/data sets).
- IndiaMART buy: clicks "Contact Buyer Now" — the only action, hard-coded.
Base is good: sign-in, MCP calls, alarms, optional_host_permissions https://*/*, bot-check stop carry over.

## First test site: CPWD contractors
cpwd.gov.in active contractor list: 10,167 contractors, ~30/page, ~340 pages; buyer list for Stone eXpert (Class I/I(A) building contractors in Rajasthan, Gujarat, Delhi, MP). Columns: S No, name, address, state, class, category, enlistment date, valid upto, enlistment order PDF, uploaded by. Filters: state/category/class dropdowns + Search. Paging: ASP.NET postback (__doPostBack Page$Next, __VIEWSTATE), URL never changes. No phone/email (needs enrich). PDF on cems.cpwd.gov.in. No bot check seen.

## Architecture: the browser bridge
Agent (or outside AI) calls browser_* MCP tools; backend sends each command over a WebSocket to the extension; extension runs it in the user's tab and sends back a page snapshot.
- Commands: open_tab, read_page (accessibility snapshot with numbered elements), click, type, select, scroll, wait_for, screenshot, fetch_in_page, run_recipe.
- Reader uses chrome.scripting (no banner). Clicker uses chrome.debugger (CDP) for real mouse/key events; Chrome shows a "being debugged" bar.
- Bridge: WebSocket from the MV3 service worker with 20 s ping (Chrome 116+), reconnects after sleep.
- Side panel (chrome.sidePanel) shows each step live with Approve and Stop.
- MCP first: every command is also an MCP tool with the user's own permissions.

## Agent panel on every website
Panel on the right of any site; the user types an instruction; the agent does it on that page with mouse and keyboard.
- Panel: chat, live steps, Approve, Stop; can be hidden; toolbar badge while running.
- Eyes: text snapshot first, then a screenshot read by Gemini vision when needed (canvas, images, charts, CAPTCHAs it must stop at). Org's own Gemini key, per-day cap.
- Hands: click, double/right-click, drag, scroll, hover, type, key combos, select, file upload from VentaIQ media, switch/open tabs.
- Three ways a task starts: ad hoc in the panel; scheduled ("every morning 9 open CPWD and add new contractors", alarm while Chrome is open); sent by the VentaIQ agent / outside AI over MCP, result returns to the agent.
- Same rules: no passwords, OTPs, payments, CAPTCHAs; Approve before send, buy, submit, delete; every step logged with a screenshot.
- Repeat cheaply: a task that worked is saved as a recipe/replayable step list.

## Two ways of working
Teach once, run many (lists/tables; AI writes a list recipe from 1-2 pages: rows, columns, filters, next-page step; runs without AI; cost once per site; repairs via propose_capture_repair) vs Live agent (one-off setup: keys, Meta, IG, YouTube, Evolution QR; AI picks one step at a time; Haiku for picking steps). List recipe adds rowSelector, columns, filters, next ({"kind":"click","selector":"…","waitFor":"table changes"}), page limit, pace; also detail blocks (row opens a detail page), infinite scroll, search results. Non-repeated work (forms, account setup, uploads, drafting) → live agent.

## Onboarding playbooks
The agent sets up every platform; the user only signs in, enters OTPs, uploads documents, pays. Live-agent run with Approve before every submit.
- Claude/Gemini API key: agent opens console, API keys, names key, offers "Save this key to VentaIQ", tests it, sets models; user signs in, adds billing, buys credit, presses Create and Save.
- WhatsApp personal (Evolution): agent creates instance, shows QR, sets AI mode and owner; user scans.
- WhatsApp API via Meta Embedded Signup (most customers): agent opens our Tech Provider popup, highlights steps, saves token/WABA/phone number ID; user logs in, picks business, adds number, OTP.
- WhatsApp API via customer's own Meta app: agent on developers.facebook.com creates app, adds WhatsApp product, webhook URL + verify token, permissions, reads IDs; user does login/2FA, verification docs, payment, password confirm for permanent token.
- Customer already has API: agent reads app/number, checks webhook, connects.
- Instagram/Facebook Page: agent starts OAuth, picks Page + IG, checks permissions; user logs in and allows.
- YouTube: Google OAuth, picks channel.
- Team members: agent creates accounts, roles, pages, permissions, upgrades plan at limit; user approves upgrade payment.
Ads Manager and Facebook feed are guide-only (no clicks; flag risk). Embedded Signup depends on Tech Provider review (in review since 2026-10-15).

## Saving and enriching data
Scraped rows go into a data set first; only rows with a phone become leads/vendors.
1. Data set: generic table (name, source, columns, rows, run log), on Web capture page, MCP-searchable, CSV download.
2. Map to leads/vendors: owner or AI (shown first) maps columns; import_leads / import_vendors, dedupe by phone, tag Source: <site>, customer type e.g. Contractor.
3. Enrich: rows without phone → search name + city on Google, JustDial, IndiaMART in the user's browser; read the PDF; each phone keeps the page it came from.
4. Hand-off: enriched leads start in a quiet stage; first message is a soft intro with opt-out, never a broadcast.
Open question: should data sets count toward the plan's lead limit?

## Safety rules
User always does sign-ins and payments; agent asks before anything it cannot undo.
- Never type passwords, OTPs, card/bank details, never solve a CAPTCHA; stop and say "Please sign in / pay here", continue when the page changes.
- API keys: user creates and pays; "Save this key to VentaIQ" only after the user presses it; keys write-only.
- Approve before acting: send, buy, submit, delete, publish, accept-terms → Approve in side panel; reading/moving need no approval.
- Permission per site: Chrome asks once per new site (optional_host_permissions).
- Human pace: 8–15 s between pages, daily page cap per site, stop on any bot check.
- Official connections first: WhatsApp Cloud API via Embedded Signup; Google/YouTube OAuth; developers.facebook.com form fills with Approve each step; Ads Manager/FB feed guide-only.
- Everything logged: every step with URL in the run log; Stop works anytime.
- Personal data (DPDP 2023): scraped contacts have not opted in; first message is a soft intro with opt-out; opt-out never messaged again.

## Phases (roadmap Nov 2026 – Apr 2027)
1 bridge + lists, 2 agent drives / panel (Gemini vision, mouse/keyboard, ad hoc + scheduled), 3 onboarding (depends on Meta Tech Provider review), 4 daily jobs. Each phase usable alone; Phase 1 gives Stone eXpert the CPWD list. Dates assume one developer with Claude.
Phase 1 slice exists locally: commit 3008b787e on branch claude/list-capture-datasets (NOT pushed): extension 1.5.0, migration 0305 (capture_datasets, capture_dataset_rows with seq), MCP save_capture_rows etc., safeFetch redirect cookie jar.

## Open decisions for the owner
- OK that Chrome shows "VentaIQ is debugging this browser" bar while the agent clicks?
- Should onboarding work without the extension (phone-only owners), extension as add-on? Recommended yes.
- Which plans get the browser agent; daily cap on agent steps (AI cost)?
- Should data sets count toward the plan's lead limit?
- CPWD first test: which states and classes for Stone eXpert?
- Which phone lookup sites are allowed for enrich (Google, JustDial, IndiaMART)?

## Owner's request now (2026-11-10)
"Check this too: the agent's work is extended here to help new user onboarding and existing users with browser-related help. There is room for improvement here too, and it relates to the AI Employees tasks, so consider it as well."
