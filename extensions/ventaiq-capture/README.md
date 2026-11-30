# VentaIQ Capture (browser extension)

Reads a company's name, contact, phone, address and products from B2B directory pages and saves
them in VentaIQ as vendors (vendor profile + draft offerings) or as buyer leads. Lead source is
`web_capture`; every lead gets the tag `Source: <site>`.

- Sites: one reader per site in `sites/` (StoneContact first). `content.js` only uses the object a
  reader sets on `window.VentaiqSite`.
- Saving: the `import_vendors` MCP tool (backend `VendorCaptureService`), deduped by phone. A phone
  that already has a lead is never changed. Nothing is ever sent to the contact.
- Sign-in: the same MCP OAuth flow AI clients use (dynamic registration + PKCE through
  `chrome.identity`), redirect `https://<extension id>.chromiumapp.org/`. See **Security (1.6.0)**.
- Pace: one product page every 10–14 s by default, 300 pages a day; it stops when the site shows a
  bot check and lets the person deal with it.

## Google Flow for the Video Studio (1.10.0)

The Studio's AI B-roll can be made in **Google Flow** (flow.google.com, before labs.google/fx/tools/flow;
Veo 3.1) by the person's own signed-in Chrome, with their own Google AI plan credits: provider
`flow` ("Google Flow (your Chrome)", 0 VentaIQ credits) in `backend/src/modules/video-studio`. Flow
has no API; this extension drives the page. Behind the Super Admin module `videoStudioFlow` (on by
default) and the org's switch in Studio settings (`settings.videoStudio.flow`: enabled, dailyCap,
preferWhenOnline, fallbackToVeo, thumbnails).

- **Pairing:** "Connect this browser" (Settings) works for Flow even where browser hands is off
  (`DeviceAccessService.assertPairable`); such a browser gets no AI browser commands.
- **Routes** (signed like `/api/device/*`, `StudioFlowDeviceController`): `POST /api/device/flow/pull`
  (confirm cards + the next job, at most one running per device), `batches/:id/confirm|decline`,
  `jobs/:id/progress` ({step, text}: one log line), `jobs/:id/refs/:i` (a product photo as bytes),
  `jobs/:id/upload?mimeType=&part=main|thumbnail` (raw bytes), `jobs/:id/finish` ({ok} or {ok:false, code}).
  The `x-viq-ext-version` header carries the version; below 1.10.0 every route answers `version_too_old`.
- **Confirm:** every batch is a confirm card in the panel ("Make N in Google Flow?", the prompts, shape,
  length, photos, today's count against the cap, the notice). Only that card's trusted click (600 ms arm)
  confirms; VentaIQ queues as many as today's cap allows and fails the rest with `daily_cap`. Unconfirmed
  batches expire after 6 h (the B-roll slot then keeps its product photo).
- **Runner** (`agent/flow-runner.js`, worker): pulls on the `viqFlow` alarm (1 min) and on the socket's
  `cmd` nudge; one job at a time: open / reuse a pinned Flow tab → signed in? → New project when on the
  home page → Video or Image → Ingredients or Frames → model → shape, x1, length → up to 3 product
  photos (Add ingredients → Upload media, or the Start / End frame slots) → prompt → Generate (pressed
  once: the press is noted in `storage.session` first, so a restarted worker only waits) → wait up to
  8 min → download the MP4 (fetched here from flow-content.google, else read in the page in 1 MB parts)
  → upload → optional Nano Banana thumbnail → finish. Every step is an activity line and a log line on
  the job (Studio → Settings → Google Flow shows it).
- **Page steps** (`agent/flow-page.js`, injected into the Flow tab): every selector and text in
  `FLOW_UI`, nowhere else. A missing control answers `page_changed` with its name ("The Flow page has
  changed… Update the extension"); Flow's own messages map to `no_credits`, `policy_blocked`,
  `generation_failed`.
- **Never:** opens accounts.google.com (a redirect there, or a Sign in button with no composer, ends the
  job with `signed_out` and the panel shows "Sign in to Flow in Chrome" + Open Google Flow), types a
  password, or stores anything about the Google account. "Allow Google Flow" asks Chrome for
  flow.google.com, labs.google and flow-content.google once (`optional_host_permissions`).
- **Import from Flow** (web, no extension needed): Studio editor → swap a B-roll clip → Import from Flow
  uploads a downloaded MP4 onto that slot (`PUT /api/video-studio/projects/:id/broll/import-flow`).
- **Specs:** `test/flow-page.spec.js` (the steps on the saved pages in `test/fixtures/flow/`) and
  `test/flow-runner.spec.js` (a whole clip through mocked chrome.*, signed out, no second Generate after
  a restart, not allowed). Both need jsdom: `jest-environment-jsdom` is a backend devDependency since
  1.10.0. From the repo root:
  `npx --prefix backend jest --rootDir . --config '{"testEnvironment":"node","transform":{}}' --testRegex 'extensions/ventaiq-capture/test/.*\.spec\.js$'`
  (site-rules.spec.js and actions.spec.js load backend TypeScript and need a ts-jest transform as well).

## Agent panel (1.9.0)

Spec: `docs/extension/agent-panel-v2.md`. The toolbar button opens a **panel on the right of whatever
website is open** (Chrome side panel, `openPanelOnActionClick`); there is no popup and no confirm
window any more, and capture no longer draws its own boxes in the page. Where older sections below
say "popup", "confirm window" or "capture panel", read "the panel".

- **Chat first** (`sidepanel.html/js/css`, `panel/*.js`): header (connection, pages read today,
  language, Settings) → context bar (site, page type, recipe, rows and pager) → thread → running
  strip → chips → input. The thread (`viqThread` in `chrome.storage.session`, newest 100) holds what
  was said, **form cards** (the agent asks for what it needs; typing the answer works too),
  **confirm cards**, result cards and one live activity line per job.
- **Chips = one tap, no AI.** The page type is decided locally (`agent/page-context.js`): `list`,
  `detail`, `indiamart_buyleads`, `stonecontact`, `linkedin`, `social`, `ventaiq_app`, `blocked`,
  `generic`; `agent/actions.js` (`chipsFor`) picks the chips.
- **Actions** (`agent/actions.js`, the same names as the backend's `capture-agent-actions.ts`;
  `test/actions.spec.js` compares them): `connect`, `disconnect`, `settings.save`, `site.allow`,
  `recipe.teach`, `recipe.save`, `list.capture`, `job.stop|pause|resume`, `page.save|saveAll|aiRead`,
  `dataset.show`, `dataset.saveAsLeads`, `lookup.start|pause|resume|cancel|status`,
  `buylead.check|buy|buyPicks|pause|status`, `comment.*`, `linkedin.*`, `device.pair|disconnect`,
  `hands.start|stop`, `help`. A chip, a submitted form and an answer of the chat AI all go through
  `VentaiqActions.plan()`: params are cleaned against the catalogue, manager-only actions need an
  owner / admin / manager, and an action marked `confirm` always shows its confirm card first. Only
  that card's own trusted click (600 ms arm, as the hold cards) passes `confirmed: true`, and it is
  the only place Chrome's permission question is asked.
- **Chat** (`chat` message → `POST /api/mcp/capture/agent/chat`, capture sign-in only): gets the
  message, the page facts (no HTML), the jobs, the last 8 turns and the offered action names;
  answers `reply | form | confirm | action`. The answer is made safe by `safeAnswer()` and only
  proposes: the action still runs through `plan()`. When VentaIQ does not answer, `localIntent()`
  understands the few plain requests (capture, all pages, phone numbers, leads, stop) and the chips
  keep working.
- **Never silent** (`agent/activity.js`): every runner sends events (`agentEvent`: list, detail,
  lookup, buylead, hands, save, teach); jobs and the last 300 events live in `chrome.storage.session`
  and go to the panel on the `viq-panel` port. Toolbar badge when the panel is closed: page / row
  count while running, `…` waiting, `!` when the person is needed (also a Buy approval), `✓` done.
  A run that is alive says "Still working" after 20 s of silence; the worker's watchdog (`viqWatch`
  alarm) turns a list run that said nothing for 90 s into "The page stopped answering" with Resume
  and Stop. In the page only stay: the BuyLead marks, an outline on the rows being read and on the
  next-page control, and one small pill ("VentaIQ: page 3 … · Open") that opens the panel.
- **Paging** (`sites/pager-detect.js`, same rules as `detectPager` in the backend): the recipe's
  `list.next`, else a Next link / button, else the page numbers (ASP.NET GridView
  `__doPostBack('…','Page$N')`, with the `...` link for the next block), else "last page" or "none".
  `list.pager: 'none'` = one page on purpose. `clickInPage` presses only the element that carries the
  run's mark (`data-viq-next=<runId>`), in the tab of a running list run, and only a GridView page
  link or a same-origin link. Every end of a run names its reason (`list.ended`: `last_page`,
  `no_next_control`, `page_limit`, `daily_limit`, `stopped`, `paused`, `bot_check`,
  `next_not_loaded`, `same_page_again`, `no_rows`, `save_failed`, `not_connected`).
- **Phone numbers after a list**: when a list run ends the agent reads the data set's phone counts
  (`get_capture_dataset`) and offers "Find phone numbers for N rows" → a form when the name column is
  unclear → a confirm card with the pace (rows an hour, a day, quiet hours) → `start_phone_lookup` +
  Start. Each lookup tick is an activity line, also the ticks that wait (quiet hours, daily cap,
  the gap). "Save rows as leads" shows the dry-run counts (`import_capture_dataset`) before it saves.
- **Buy approval**: "Buy with VentaIQ" on a card shows a confirm card in the panel (the panel opens
  on that click; the badge shows `!` until it is answered). The approval token rules are unchanged.
- **Still in the page (not moved yet):** the comment box on Instagram / Facebook and the LinkedIn
  note box, because the draft sits next to the site's own text box. The panel's chips start, add,
  skip, redraft and stop them.
- **Specs:** `test/list-capture.spec.js` (a whole run on a GridView whose recipe has no Next selector:
  it pages, tells every step and names its end), `test/pager-detect.spec.js` (GridView postback paging, the real CPWD page 1 in
  `test/fixtures/`, rel=next, disabled Next, last page; `test/mini-dom.js` stands in for jsdom),
  `test/activity.spec.js`, `test/actions.spec.js`, `test/lookup.spec.js`. Run from `backend/`:
  `npx jest --config '{"rootDir":"..","testRegex":"extensions/ventaiq-capture/test/.*\\.spec\\.js$","transform":{},"testEnvironment":"node"}' extensions/ventaiq-capture/test/pager-detect.spec.js`
  (the specs that load backend TypeScript or jsdom need the full backend config).
  Manual page: `test/eval-pages/gridview.html` (a 3-page postback GridView on `localhost:5050`).

## List pages into data sets (1.5.0)

A recipe can carry a `list` block instead of (or beside) the product fields: `rows` (selector of each
row), `columns` (`[{ name, spec: { selector inside the row, attr?, regex?, strip? } }]`), `next` (the
site's Next link or button) and `keyColumns` (what makes a row unique). Example: the CPWD list of
enlisted contractors (`cpwd.gov.in/Contractors/activecontractorlist.aspx`), about 10,000 rows.

- `list-capture.js` shows **Capture this list**: it reads every row of the page, saves them with
  `save_capture_rows` into the data set named by the recipe key, presses Next and waits for the next
  page, at the set delay plus up to 4 s, until the last page, the page count asked for, the daily page
  limit, a bot check or Stop.
- Next is clicked in the page's own world (`chrome.scripting.executeScript`, `world: 'MAIN'`) so
  `javascript:__doPostBack(…)` links work. A run survives a full page reload (`listJob` in storage);
  a reload that shows the same rows stops the run instead of saving the page again.
- Rows are deduped by `keyColumns`. No lead is made and nobody is contacted: on the Web capture page
  (Data sets) or with `import_capture_dataset`, rows that have a phone become leads; the rest wait.
- Recipe content scripts are registered as `viq-v2-<key>-<host>` so installs of 1.4.0 pick up the new
  script on the next refresh.

## Detail pages and "Teach this site with AI" (1.7.0)

A recipe can carry a `detail` block: `columns` read on each row's own page, the link to that page
(`linkColumn`, a list column that holds the address, or `link`, a selector inside the row; `href` by
default), an optional extra bot-check `challenge` regex and `maxPerRun` (1–500, default 100).

- **List recipe + detail** (`list-capture.js`): after each page's rows are saved, `save_capture_rows`
  (with `detailUrls`, one per row) answers `needDetail`, the rows of the data set still waiting for
  their page, oldest first. The extension opens them one by one at the set delay plus up to 4 s, reads
  the detail columns (`sites/recipe-reader.js` `readDetail`) and saves them with `save_capture_detail`
  in batches of 10; a page that reads nothing is saved as an error so it is not tried again. The panel
  shows "details 12/40". Each detail page counts as a page read today; the run stops at the daily
  limit, at Stop, at a bot check (or a 403 / 429 answer) and after `maxPerRun` detail pages (rows still
  go on). `listJob` keeps `detailQueue`, `detailDone` and the values not sent yet, so a reload in the
  same tab goes on with the detail pages instead of saving the rows again.
- **Product links + detail, no list** (`content.js`): "Save all on this page" saves one row per product
  link (`{url}`, keyed by `url`) into the data set named by the recipe key, then reads each product
  page into `save_capture_detail` the same way. No vendor or lead is made.
- **Links:** made absolute, kept only on the same site as the page (a leading `www.` does not count),
  `#fragment` removed; the query stays. Product links stop at 200 per page, as on the server. A page on
  the list's own origin is fetched by the page; another origin of the same site goes through
  `fetchDetail` in `bg-detail.js` (the person's cookies, only for an allowed site, only for the tab that
  asked).
- **Row selectors** are row-relative on every part of a comma list (`:scope a, :scope b`), as cheerio's
  `find()` is on the server.
- **Teach this site with AI** (popup, owner / admin / manager): the popup reads a text outline of the
  page in the active tab (`chrome.scripting.executeScript` with `activeTab`, so pages behind a login
  work; form values are never read) and sends it to `propose_capture_recipe` with what the page is
  (list, product or detail page), the fields wanted and, for a detail page, the list recipe. VentaIQ
  writes the recipe and tests it; the popup shows the test rows and the columns that found nothing.
  Nothing is saved until the person presses **Save recipe** (`save_capture_source`); Save also asks
  Chrome for the site. An answer that arrives after the popup closed is shown again for 30 minutes.
  Each proposal counts against the 100 AI page reads a day.
- Never types passwords or solves a bot check: a check stops the run and the person deals with it.

## Hardening (1.7.1)

Groundwork before the extension becomes the agent's browser hands (W0 of
`docs/extension/ws8-browser-hands-plan.md`). No backend change except `CAPTURE_LATEST_VERSION`.

- **Default deny for content scripts** (`checkSender` in `background.js`). The extension's own pages
  (popup, confirm window) may send every message. A content script may send only the types of an
  explicit set, only from the top frame of an `https` page (the shown page, or a prerendered page's
  own top frame, checked by its `documentId`; sub-frames are refused), and never from a never-touch
  site. Each site kind has its own set:
  - `seller.indiamart.com`: `kvGet` / `kvSet` / `kvRemove` (`imPending` only), `captureRun`,
    `captureGate`, `status`.
  - `www.stonecontact.com` (the vendor panel): `kvGet` / `kvSet` / `kvRemove`, `setImportAs`,
    `status`, `countPages`, `aiRead`, `import`, `captureRun`, `captureGate`. No recipe, list or
    detail types.
  - A host of a recipe the person allowed in Chrome: the StoneContact set plus `recipeFor`,
    `saveRows`, `saveDetail`, `fetchDetail`, `clickInPage`. `recipeFor` answers for the asking page's
    own host only (the popup may name a host).
  - `INDIAMART_ONLY` (BuyLead messages): only from `seller.indiamart.com`.
  - `SOCIAL_ONLY` (comment messages, now with `commentStop`): only from Instagram / Facebook.
  - Every other type (settings, Connect, Allow, Teach, Buy approval, `sourcesStatus`,
    `autopilotStatus`, and any unknown type) is refused from a content script.
  - `imPending` (a purchase in progress) can be read and written only by the IndiaMART page, the other
    stored keys only by the capture panels.
- **Next click** (`clickInPage`): only the `list.next` selector of the recipe for the asking page's
  host, run in that document only (`documentId`); any other selector is refused, and the click does
  nothing if the page moved to another site.
- **Detail fetches** (`fetchDetail`): the address is checked first (never-touch / guide-only page and
  host, same site as the list, allowed in Chrome) and asked once with the person's cookies and
  `redirect: 'manual'`. Chrome hides a redirect's `Location` from extensions, so a redirect is asked
  again without cookies and the page it lands on must pass the same checks. The hops themselves are
  requested (without cookies) before that check.
- **Never-touch list** (`agent/site-rules.js`, loaded by the worker and the popup): banks, payments
  and UPI, mail, WhatsApp Web, password managers, government ID and tax sites, Google sign-in, the
  Chrome Web Store and every non-web page (`chrome://`, extension pages) are `never`; Ads Manager,
  Business Manager ads pages, the Facebook feed (`www`, `web`, `m`, `mbasic` and the bare
  `facebook.com`) and the Google / Anthropic consoles are `guide_only`.
  On both (Teach and the in-tab test also check the whole host), `fetchDetail` (also after a
  redirect), the Next click, the recipe content scripts, Allow, Teach, the in-tab test and Save recipe
  are refused with a plain message. `developers.facebook.com`
  is not blocked (it becomes "approve every step" in 1.8.0). The comment queue on Instagram /
  Facebook is unchanged. 1.8.0 takes the lists from the backend (see **Browser hands (1.8.0)**).
- **Signed out:** when VentaIQ refuses the sign-in (401, or a refused refresh), the worker notes
  `signedOutAt` before it removes the tokens, and the popup shows "Signed out. Connect again." until
  the next Connect (pressing Disconnect yourself does not show it).
- **Fix:** "Save all on this page" on a product-links + detail recipe no longer stops with
  `noFields is not defined`.

## Browser hands (1.8.0)

VentaIQ's AI can work on a tab while the person watches, from the **helper side panel** (Track C of
`docs/extension/ws8-browser-hands-plan.md`). Everything is off until the org has the `browserHands`
module and the Browser hands switch on (the server's `DEVICE_GATE_READY` code switch is on); AI
Employees never get the browser before P4 (`BROWSER_EMPLOYEES_READY`). Capture, list / detail
recipes, IndiaMART BuyLeads and the comment queue work exactly as before.

- **Open:** the toolbar button (since 1.9.0 it opens the panel; see **Agent panel (1.9.0)**). Chrome
  116 or newer.
- **Connect this browser** (panel, a real click): `agent/device-key.js` makes a non-extractable
  ECDSA P-256 key (WebCrypto), keeps the `CryptoKeyPair` in IndexedDB `viq-device/keys` and sends only
  the public JWK to `POST /api/device/pair` (signed with the new key: `pair\n<thumbprint>\n<ts>`).
  Every `/api/device/*` call then carries the capture sign-in token plus `x-viq-device`, `x-viq-ts`
  and `x-viq-sig` = ECDSA(sha256) over `POST\n<path as sent>\n<ts>\n<sha256hex(body)>` (raw r||s,
  base64url). A 401 `device_auth` shows "Reconnect this browser" and keeps the key; `device_revoked`
  deletes it; any other 401 is the sign-in (one refresh, then signed out).
- **Bridge** (`agent/bridge.js`): a hand-written socket.io v4 / engine.io v4 websocket client for the
  `/device` namespace (`auth: {deviceId}`; the server's `challenge {nonce}` is answered with `hello
  {sig over device-hello\n<deviceId>\n<nonce>, extVersion, panelOpen, sessionId}`; then `ready`). The
  socket only nudges (`cmd`, `hold:update`, `task:update`, `stop`, `session:end`); the bearer token
  never goes on it. Commands are pulled with `POST /api/device/pull` on connect, on every nudge, on the
  `viqCommands` alarm (1 minute) and every 2 s while a task runs. Each result goes to
  `POST /api/device/commands/<idem key>/result`; a command delivered twice re-posts its stored result
  (`storage.session`, last 200) and never runs twice; a 409 is marked "answer came too late"; a
  network failure is sent again on the next pull. Heartbeat `panel {open, sessionId}` every 20 s.
- **Attended:** an AI command runs only while the panel is open (`viq-panel` port), a local click
  ("Start helping on this tab", "Still here", Send, Start, Approve) was less than 30 minutes ago, and
  the command is for this session. Otherwise it answers `unattended` and is never kept for later.
- **Executor** (`agent/executor.js` + `agent/page-agent.js`, ISOLATED world, top frame only): before
  every command the session tab, the site being allowed in Chrome, the never-touch list on the tab's
  real address (`blocked_origin`), the origin match (`origin_mismatch`), guide-only / own-app sites
  (look-only tools, `guide_only`) and approve-every-step sites (`developers.facebook.com`: every acting
  step needs a hold). In the page, in the same tick as the act: the element fingerprint, the field
  rule (never password, OTP / PIN, card, UPI, IBAN, Aadhaar, PAN or file fields, English and Hindi
  labels; a postal "pin code" is not a PIN), and the commit rule (submit inputs, form buttons, typing
  with submit, `__doPostBack` that is not a pager, `beforeunload`, and labels like Send / Pay / Delete /
  Save only raise it): a commit without an approved hold answers `needs_approval` with `fp`, `snap`
  and a screenshot. A forged "approved" flag changes nothing: only `holdId` marks an approved step,
  and it never lifts the site, origin or field rules.
- **After approval (§7a, owner decision 2026-11-10):** no hold expiry of its own. The page is checked
  again: the same element (fingerprint) → it runs; changed → the extension finds the target again by
  role and name (same page, form field names and values; never by position or ref), reopening the
  hold's URL if needed; not found or different → no click, `stale` with a fresh screenshot, and
  VentaIQ asks again with a new linked hold.
- **Commands** (§6): `browser_open_tab` (≤3 tabs a session, in the session window), `read_page`
  (outline with refs, input values masked `•••`, `sk-ant-` / `AIza` / `EAA` tokens removed, iframes
  read-only), `screenshot` (secret fields and key-like text blurred first, JPEG ≤1280 px / ≤600 KB,
  raw upload to `/api/device/screenshots`), `scroll`, `wait_for`, `click`, `type`, `select`,
  `run_recipe` (the saved list recipe, ≤5 pages, rows saved with `save_capture_rows`, counts back),
  `highlight` (overlay), `hand_over` (a "Your turn" card), probes, and control commands.
  `browser_fetch_in_page` does not exist.
- **Chrome debugger** (optional, `agent/cdp.js`): a panel switch asks Chrome for the `debugger`
  permission; then clicks and typing use Chrome's own input events after the same checks, a tab
  that is not in front can be captured, and `beforeunload` listeners are found. Detached on Stop,
  session end, tab close and Disconnect.
- **Side panel** (`sidepanel.html/js/css`, text in `i18n/panel.json`): connection header, "Watching
  <site>, N min left" + Still here, a big Stop, the goal box, requested-task cards (Start / Decline),
  hold cards (Approve / Reject with a one-time nonce, buttons off for 600 ms after a card appears or
  changes; "Allow for this session" when VentaIQ offers it), "Waiting for <owner>" cards, "Your turn"
  cards with Continue, a Stuck card with Ask support, "Allow <site>" cards, the live step list with
  thumbnails, and Settings (debugger, phone lookup, Disconnect this browser). Every button needs a real
  click.
- **Stop:** the panel's Stop (`POST /api/device/stop`) or a `stop` nudge (Stop all, a stopped run,
  revoke) aborts the next steps, removes overlays and blur, detaches the debugger, ends the session
  here and shows "Stopped by <name>". Disconnect (panel or popup) revokes the device on VentaIQ and
  deletes the key.
- **Phone lookup** (`agent/lookup.js`, §9): a person's Start click (panel) asks Chrome for the
  search sites; the `viqLookup` alarm then looks up one row at a time in a pinned background tab
  (Google, JustDial, IndiaMART directory; fixed URLs built here, never from the server), reads the
  visible text, takes the Indian phone number nearest the name and posts it with the source page.
  No AI, no clicks, no typing. A consent page, `/sorry/`, "unusual traffic" or a CAPTCHA pauses the job
  for the person. Pace: VentaIQ's gap between rows plus 8–15 s between pages here; the daily cap and
  quiet hours (21:00–08:00 IST by default) come from the org settings.
- **Scheduled capture reads** (`agent/executor.js` `runSchedule`, commands of kind `schedule` from
  VentaIQ → Web capture → Schedules): one page address per command, run without the panel and without
  AI, read-only, in their own pinned background tab and on their own queue (they never hold up a panel
  step). Only a saved recipe's site that the person allowed in Chrome; never a never-touch,
  guide-only or approve-every-step site; not in the quiet hours; at most the org's pages per site per
  day (counted here, India day). The rows go back to VentaIQ, which saves them into the data set.
- **Site rules:** the lists are the backend's (`backend/src/modules/ai-employees/device/
  site-rules.data.ts`), copied by the build script into `agent/site-rules.json` and
  `agent/site-rules.data.js`; `agent/site-rules.js` matches them exactly like `siteRuleFor()`
  (`test/site-rules.spec.js`). A few 1.7.1 never-touch entries the backend list does not have yet stay
  in `LOCAL_NEVER` (restrictions only). Organisation additions arrive with the pull and only restrict.
- **Specs:** `extensions/ventaiq-capture/test/*.spec.js` (backend jest; `executor.spec.js` needs
  `jest-environment-jsdom`). Eval pages for §13 are in `test/eval-pages/`. Neither goes in the zip.

## IndiaMART BuyLeads (`sites/indiamart.js`, `indiamart-content.js`)

IndiaMART has no API to list or buy BuyLeads (its CRM API only returns leads already bought), so on
`seller.indiamart.com/bltxn` the extension reads each card and asks VentaIQ (`evaluate_buyleads`):
the owner's filters first, then the AI (route "Web capture" in Settings → AI). Each card gets a
buy / skip mark with the reason. Settings and the log are on the Web capture page.

- Approve first: a person presses "Buy with VentaIQ" (or "Buy anyway" on a skip).
- Automatic: the extension buys the picks one by one, 20–35 s apart, until today's limit.
- Every purchase: `reserve_buylead_purchase` (VentaIQ holds the daily limit) → click "Contact Buyer
  Now" → watch IndiaMART's answer (confirm popup is accepted once; contact details / Lead Manager =
  bought; "no credits" text = not bought) → `record_buylead_purchase`. Anything unclear is counted
  as bought and stops automatic buying.
- The bought lead arrives through the normal IndiaMART pull (type B) and is tagged
  "BuyLead: AI bought" with the reason as a note.

## Autopilot (1.2.0)

The Web capture page has one **Autopilot** card: level **Watch** (marks buy/skip, buys nothing),
**Approve first** (a person approves each pick on the page or in the extension) or **Automatic**
(the extension buys the picks within the daily limit and the owner's buying hours, India time).

- **Approved picks:** approving on the web page marks the pick in VentaIQ; the extension buys it the
  next time it is on the BuyLeads page, even outside the hours.
- **Scheduled sessions:** with "Keep the BuyLeads page fresh" on, an alarm wakes the extension every
  minute; inside the hours it keeps one pinned `seller.indiamart.com/bltxn` tab and reloads it every
  N minutes (±20% jitter, 5 minute minimum). It never reloads during a purchase, and does not open
  more tabs when IndiaMART has signed out (the popup says so). Chrome and the computer must be on.
- **Pause:** VentaIQ pauses by itself when IndiaMART says no credits / plan problem (until the owner
  resumes) or three purchases fail in a row (two hours), and the extension pauses it when it cannot
  tell if a purchase went through. A person can press "Pause all" on the page.
- **Setup wizard:** "Set up with AI" reads the business and proposes the rules, filters, limit and
  hours; nothing changes until the owner accepts.

## Learning loop (A2)

VentaIQ learns from what happens after a purchase; the extension needs no change for it.

- **Your own choices teach the AI.** When you press "Buy anyway" on a skip or decline a pick, VentaIQ
  keeps it and shows the latest ones to the AI as examples. A pick you declined or approved is never
  re-decided when the rules change.
- **Repeat buyers.** A similar BuyLead (same product group and city) bought in the last 14 days is
  skipped before it costs a credit.
- **Results.** Bought BuyLeads are followed into the CRM: customer replied (a customer message after
  the purchase), won or lost (lead stage), revenue (lead value). With the credit price set, the page
  shows spend, cost per lead / reply / win and money back, by state, product, order value and time of day.
- **Rule coach.** Plain rules from the numbers: a state or product bought 5+ times with no reply is
  suggested for the skip lists, a low order-value band that rarely replies suggests a higher minimum,
  a skip word you keep overriding is suggested for removal. Accepting a change makes VentaIQ check
  the BuyLeads not yet bought again; every change is in the log with Undo.
- **Credit budget.** A weekly credit budget is spread over the days left (Monday start, India time),
  never above the daily limit.
- **Self-tuning (level 3).** At the Automatic level, every night VentaIQ applies the small,
  well-supported suggestions (skip-list additions for a state, removal of skip words you overrode)
  by itself and logs them with Undo. Product skip words and minimum order value always wait for you.

## After a purchase (C5)

Three switches on the Autopilot card, all off by default, run once the bought BuyLead has reached
VentaIQ through the IndiaMART connection, been matched to its decision and routed to an owner:

- **Call task:** "Call buyer now: <product>" for the lead owner (the person who bought it when no
  owner was set), high priority, due in 1–240 minutes (default 5), with the facts and the reason.
- **Fill the lead:** a `buyLead` block in the lead's data (product, quantity, order value, place, GST,
  buyer history), the order value (lower end) when the lead has none, and a note with the details.
- **Suggested first message:** a short plain message on the lead and in the task. VentaIQ never sends
  it; the IndiaMART connection's own welcome message is unchanged.

## Health (C0, 1.2.1)

- **Run log:** each session reports what it read and saved (`report_capture_run`); the Web capture
  page shows the lights per site, each member's extension version and the latest sessions.
- **Reader check:** when a product page (or three product pages of a run) cannot be read, or BuyLead
  cards are on the page but none can be read, the site turns red and the failing page is shown.
  The readers themselves are not changed by this; a broken one still needs a fix.
- **Version gate:** VentaIQ sets the newest and the oldest accepted version
  (`backend/src/modules/vendors/capture-health.util.ts`). Below the oldest, the extension shows
  "update needed" and does not save or buy; raise `CAPTURE_LATEST_VERSION` (and, for a breaking change,
  `CAPTURE_MIN_VERSION`) when you publish a new build.

## Other sites by recipe (C1, 1.3.0)

A recipe (Web capture → Other sites, or the MCP tools `save_capture_source` / `test_capture_recipe`)
says where a directory's supplier name, phone, country and products are on its pages, and which
links on a list page lead to products. The extension runs it with `sites/recipe-reader.js`, the same
rules as `backend/src/modules/vendors/capture-recipe.util.ts` (keep the two in step).

- **Allow once:** a new site needs the person's OK once: the popup lists each recipe site with an
  "Allow" button (Chrome asks; `optional_host_permissions`). Then the extension registers a content
  script for it (`chrome.scripting`), so no new release is needed to add a site. The built-in
  StoneContact and IndiaMART readers are unchanged.
- **AI reader:** when the reader finds nothing on a product page, the page's visible text goes to
  `extract_capture_page` (100 pages a day per organization). Only values found in that text are kept,
  and the save is tagged "Read by AI".
- **Repair:** when a recipe's site turns red, give VentaIQ a live product page; the AI proposes new
  selectors from an outline of the page, VentaIQ tests them on it, and the owner saves the repair
  (`propose_capture_repair`). Nothing is saved without a person.
- Not built yet: point-and-click teaching inside the extension; recipes are written as JSON.

Build the download (Vendors → Supplier capture links to it) after any change:

```bash
node scripts/build-capture-extension.mjs
```

Install: unzip, open `chrome://extensions`, switch on Developer mode, Load unpacked.

Local testing against `http://localhost:4000`: `node scripts/build-capture-extension.mjs --dev` makes a
dev copy (prints the folder to Load unpacked). The release manifest never lists localhost, and the
build refuses one that does.

## LinkedIn people search → Prospecting (1.11.0, `sites/linkedin-search.js` + `linkedin.js`)

On a LinkedIn people-search page (`/search/results/people/`) a box on the left offers
**Save these N people** into a Prospecting list (a LinkedIn list, or a new one by name).

- `sites/linkedin-search.js` reads only what the page shows: name, headline, place, the "Current:"
  role when LinkedIn shows it, and the `/in/` profile link. It leans on profile links and text
  lines, not class names, because LinkedIn changes its markup often. "LinkedIn Member" cards and
  links outside `main` (the signed-in member) are skipped.
- It never clicks, scrolls or turns pages: the person presses LinkedIn's **Next** and saves again.
  At least 10 s between saves, and a page already saved cannot be saved twice.
- VentaIQ takes 25 people a save and 150 a day per person (`save_linkedin_prospects`;
  `list_linkedin_prospect_lists` fills the picker). People land with stage `no_email` and can go
  to the LinkedIn queue (source `extension`); emails are a later step.
- Text: `extPanel.liSave.*` in `frontend/src/i18n/app/extPanel.ts` (asked from the worker as
  `liText`, in the panel language).
- Spec: `test/linkedin-search.spec.js` on `test/fixtures/linkedin/people-search.html` (hand-made;
  check on a live search page after LinkedIn redesigns).

## LinkedIn Contact info → VentaIQ (1.12.0)

When the person opens **Contact info** on a profile (`/in/<slug>/overlay/contact-info/`), the
email and phone LinkedIn shows them (only to connections, only what that person shares) go to
VentaIQ once per page view (`save_linkedin_contact_info`). VentaIQ keeps them only for people it
already has: Prospecting rows get the email (usable, source `linkedin`), and a queue person who
accepted gets it on their lead where the lead's email / phone is empty. Nobody new is created; a
short "Saved to VentaIQ" box shows only when something was saved. Nothing is clicked or opened.
Reader: `readContactInfo` in `sites/linkedin-search.js` (spec on `test/fixtures/linkedin/contact-info.html`).

## Comment queue on Instagram / Facebook (1.4.0, `social-comment.js`)

Social Media → Comment queue lists other people's public posts to comment on: Instagram hashtag
posts and competitors' posts (VentaIQ looks every 6 hours when switched on), and posts a person adds.

- **Start commenting** (popup): VentaIQ gives the next post (`next_comment_post`) with three AI
  drafts and the extension opens it. The panel on the post lets the person pick or edit a draft,
  ask for new drafts, or skip.
- **Put in comment box** fills the site's comment box the way typing does. The person presses the
  site's own Post button; the extension never presses Post or Enter. When the box empties and the
  text shows on the page, it records the comment (`mark_comment_post`), waits 20–40 s and opens the
  next post. "I posted it" is there when the page does not show the comment.
- **Add this post / Comment here now** (popup, on a post page): queue the post in this tab, or
  start commenting on it right away.
- Limits live in VentaIQ: a daily limit per person (default 25, 5–40), one comment per account in
  7 days, a claimed post goes back to the queue after 30 minutes.
- New host permissions in 1.4.0 (instagram.com, facebook.com): Chrome asks the person to accept
  them once after the update.

## Security (1.6.0)

Built before the extension becomes the VentaIQ agent's browser hands; every point is enforced on
the server, not only here.

- **Fixed extension ID.** The manifest `key` pins the ID to `mnabanljigflkocdiplpodglaeggfcna` for
  every unpacked install. VentaIQ's sign-in accepts a `*.chromiumapp.org` redirect only for that ID
  and the IDs in the backend env `CAPTURE_EXTENSION_IDS` (comma separated; add the Chrome Web Store
  ID there when it is published). Any other extension is refused. The private key is not in the repo
  (owner's laptop: `~/.config/ventaiq/ventaiq-capture-key.pem`, only needed to publish with the same ID).
- **Capture-only sign-in.** The extension's key (client type `capture`, known by its redirect, never
  by what the caller says) gets the scopes `leads.write` + `products.write`, works in its own
  organization only, and can call only the tools listed in `CAPTURE_TOOLS`
  (`backend/src/modules/mcp/mcp.constants.ts`; add a tool there when the extension starts calling it).
  The access token lasts 24 h; the refresh token (90 days, renewed on each use) gets a new pair and
  the old one stops working. Disconnecting it in Live Connect ends the refresh too.
- **Messages.** The worker answers only this extension. Connect, Disconnect, settings, Allow site,
  starting a comment session and Buy approval are accepted only from the extension's own pages
  (popup, confirm window); BuyLead requests only from `seller.indiamart.com`, comment requests only
  from Instagram / Facebook. Content scripts cannot read `storage.local` (tokens); they keep their
  own data (`seen`, `listJob`, `imPending`) through the `kvGet` / `kvSet` / `kvRemove` messages.
  The VentaIQ address can only be `api.ventaiq.ai` / `.si` / `.in` (localhost in a dev build).
- **Buy press.** "Buy with VentaIQ" / "Buy anyway" shows a confirm card in the extension's own panel
  (a confirm window until 1.8.0). Only a press there makes the worker ask `POST /api/mcp/capture/buylead-approval` (extension sign-in only;
  not an MCP tool, so no AI can call it) for a single-use approval token (2 minutes, this card,
  this person). `reserve_buylead_purchase` takes it as `approvalToken`; the old `approvedByUser`
  flag is ignored. Without a token only picks approved in VentaIQ or, at the Automatic level, the
  AI's own picks inside the hours can be bought.
- **Upgrading from 1.5.0.** The new ID means the extension starts signed out: press Connect once.
  Old 1.5.0 tokens keep working (limited to the capture tools, this org only) until 2026-12-10, but
  their manual Buy press no longer works; update to 1.6.0.

## LinkedIn outreach (1.7.2, `linkedin.js`)

Social Media → LinkedIn lists real-estate builders' owners and purchase heads (imported from RERA /
CREDAI / Apollo CSVs, added on the web page, over MCP, or with "Add this profile" in the popup).

- **Start LinkedIn** (popup): VentaIQ gives the next person (`next_linkedin_person`) with two AI
  notes (max 300 characters) and opens their profile. A person with no profile link yet opens a
  LinkedIn search; on the right profile the panel asks "Yes, this is the person"
  (`set_linkedin_profile`).
- The person presses **Connect** and **Add a note** on LinkedIn; the panel puts the chosen note in
  the box by itself. The person presses LinkedIn's **Send**. The extension never clicks Connect,
  Send or any LinkedIn button. When "Pending" appears it records the request
  (`mark_linkedin_person` result=sent), waits the pause from the settings (plus a little at random)
  and opens the next person. "I sent it" is there when the page does not show "Pending".
- **Accepted**: opening My Network → Connections sends the profile links on that page to
  `mark_linkedin_accepted`; a queued profile showing "1st" is marked accepted too. With the setting
  on, each one becomes a lead (source `linkedin`, tag "Source: LinkedIn"), assigned to the sender.
- **First message**: on the profile of someone who accepted, the panel shows two AI first messages
  (`draft_linkedin_message`), fills LinkedIn's message box after the person presses Message, and
  records it once the message shows in the chat (`result=messaged`).
- Limits live in VentaIQ: per person 20 a day (5–30) and 100 in 7 days (10–100); a claimed person
  goes back to the queue after 30 minutes.
- New host permission in 1.7.2 (linkedin.com): Chrome asks the person to accept it once.
