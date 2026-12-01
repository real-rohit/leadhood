# VentaIQ browser extension: build plan for Phases 1b, 2, 3 and 4

I checked these facts against `the repo` at a6d0eb1b1:
- The last migration is `0305_capture_datasets` (journal idx 299).
- The i18n files are flat files in `frontend/src/i18n/app/web*.ts`.
- The Morning Brief has fixed section ids in `BRIEF_SECTION_IDS` and custom kinds `leads|tasks|ask|text` in `backend/src/shared/policies/member-brief.ts`.
- `S3StorageService.uploadBuffer` and `signedDownloadUrl` exist in `backend/src/infrastructure/storage/`.
- The `/dashboard/web-capture` page is built from cards in `frontend/src/components/web-capture/*`.
- MCP has no tool to create or connect a WhatsApp number (Evolution, or Meta in either mode). REST routes exist: `POST /whatsapp-instances`, `GET :id/qr`, `POST meta-cloud/embedded-signup`, `POST meta-cloud/manual`.
- YouTube and LinkedIn OAuth apps already have MCP tools: `social_save_oauth_app` and `social_disconnect_account`.

---

## 0. Things to settle before coding (shared by every phase)

### Migration numbers
Parallel tracks would otherwise clash, so the numbers are fixed now:

| No. | Track | Name |
|---|---|---|
| 0308 | A | `0308_capture_detail.sql` |
| 0309 | B | `0309_browser_bridge.sql` |
| 0310 | H | `0310_browser_schedules.sql` |

- Every migration is `IF NOT EXISTS` and additive only.
- `backend/src/core/database/migrations/meta/_journal.json` gets its entries in merge order (idx 300, 301, 302). Only the person merging edits the journal, so tracks never touch it in parallel.
- Locally, apply the SQL by hand (CLAUDE.md rule).

### Extension version plan
| Version | Contents |
|---|---|
| 1.7.0 | 1b, the detail block (1.6.0 went to the sign-in lock-down) |
| 1.7.0 | the bridge and side panel |
| 1.8.0 | playbooks and schedules |

- `CAPTURE_LATEST_VERSION` in `backend/src/modules/vendors/capture-health.util.ts` is bumped in the same change as each manifest bump.
- `CAPTURE_MIN_VERSION` stays at `1.2.0`. Browser-agent commands need a separate gate, `BROWSER_AGENT_MIN_VERSION='1.7.0'`, kept in the same util file.

### File ownership
These files are hot, so each one has a single owner track:

| File(s) | Owner |
|---|---|
| `extensions/ventaiq-capture/manifest.json` and `background.js` | Track C |
| `mcp-tools.catalog.ts`, `mcp.module.ts`, the `mcp-executor.service.ts` `call` chain | Track B (each other track gets one spread line and one `handles` line, added at merge) |
| `assistant-tools.ts`, `assistant-agent.service.ts` | Track D |
| `frontend/src/components/mcp-hints/hints.ts`, `webMcpHints.ts` | Each track adds its own keys. Merge order resolves the small conflicts. |

Track A needs one new background message case (`fetchDetail`). It goes in a new file `bg-detail.js`, loaded with `importScripts('bg-detail.js')` at the top of `background.js`. That one-line edit is the only change A makes to `background.js`.

### Owner decisions (answered 2026-11-10)

| # | Decision | Answer |
|---|---|---|
| D1 | `chrome.debugger` | Optional permission, asked when the user turns the agent on; without it the agent falls back to `chrome.scripting` events and no CDP screenshots. |
| D2 | Who presses Approve | Only a person (side panel or web run page); `approve_browser_step` is not on MCP. |
| D3 | Reading keys/tokens off a page | Yes: `read_secret` sends the value extension → server → save tool after Approve; the model never sees it, never logged, no screenshot. |
| D4 | Planner model | Claude Haiku 5.5 (`browser_agent` service, default route Claude when a Claude key is saved). Text never on Gemini; Gemini only reads screenshots, photos and audio with the org key. |
| D5 | Default caps | tasksPerDay 30, stepsPerTask 40, visionPerDay 100, recipeProposalsPerDay 20 (each editable on the web). |
| D6 | Scheduled results | Into data sets only; turning rows into leads always needs Approve (Morning Brief offers it). |
| D7 | AI Employees | May suggest a browser task; it is held for the person to approve. |
| D8 | Site access | One prompt for all sites (`https://*/*` optional) when the agent is turned on. |

### Second round of owner decisions (2026-11-10, after the 3-angle review)

Phase 2 is built as **WS8 "Browser hands"** of AI Employees v2 (`docs/ai-agent/ai-employees-v2-plan.md`, sections "Browser hands" and "Onboarding and browser help"; contract `backend/src/modules/ai-employees/contracts.ts`). That section wins over 2.1-2.9 below where they differ: tool tiers and the v2 gate, one Approvals inbox (v2 holds), the v2 journal, device pairing + pull bridge + attended mode, taint after reading an outside page, built-in never-touch sites, no `fetch_in_page` for AI. Order: bridge after v2 P1; AI Employees get browser tools after v2 P4; onboarding helpers after the Tech Provider review.

Owner choices that differ from the v2 review defaults:
- developers.facebook.com: the agent may fill forms with the person's Approve on every step. Ads Manager and the Facebook feed stay guide-only.
- Team setup: the AI may create accounts, set roles/pages and start a plan upgrade, each as an owner hold.
- Scraped leads: one soft WhatsApp intro with an opt-out is allowed (never a broadcast; an opt-out is never messaged again).
- Phone lookup for scraped rows: automatic, in the user's browser, at a slow pace.

## Phase 1b: the "detail" recipe block (Track A, starts now)

### Data shapes

The recipe gets a new optional block in `backend/src/modules/vendors/capture-recipe.util.ts`:
```ts
export type DetailRecipe = {
  linkColumn?: string;        // list recipe: list column holding the detail URL
  link?: FieldSpec;           // or a selector inside the row (list) — absolute href
  columns: ListColumn[];      // fields read on the detail page (same ListColumn shape)
  challenge?: string;         // optional extra challenge regex for detail pages
  maxPerRun?: number;         // 1–500, default 100
};
// CaptureRecipe gets: detail?: DetailRecipe
```

**Validation rules**
- A `list` recipe needs `linkColumn` (a real list column) or `link`.
- A `listLinks` recipe with no `list` uses each link as the row: the row is `{url, ...detailColumns}`, and `keyColumns` defaults to `['url']`.
- Detail column names follow the `COLUMN_RE` rule and must not clash with list column names.
- List and detail columns together are capped at 30, the data-set column limit.

**New functions**
- `cleanDetail(raw, list?)`
- `applyDetailRecipe(html, url, detail): {values: Record<string,string>, emptyColumns: string[], challenge: boolean}`
- `detailLinksFromRows(rows, list, detail, baseUrl): {rowIndex, url}[]` (same-site check, hash removed)

**Migration 0308** (`backend/src/core/database/migrations/0308_capture_detail.sql`):
```sql
ALTER TABLE capture_dataset_rows ADD COLUMN IF NOT EXISTS detail_url text;
ALTER TABLE capture_dataset_rows ADD COLUMN IF NOT EXISTS detail_at timestamptz;
ALTER TABLE capture_dataset_rows ADD COLUMN IF NOT EXISTS detail_error varchar(120);
CREATE INDEX IF NOT EXISTS capture_dataset_rows_need_detail ON capture_dataset_rows (dataset_id) WHERE detail_at IS NULL AND detail_url IS NOT NULL;
```
Mirror these columns in `backend/src/core/database/schema/capture_runs.ts` (`captureDatasetRows`).

### MCP tools
They go in `mcp/mcp-capture-sources.tools.ts` and its executor.

**`save_capture_rows`** gets a new optional arg and a new result field:
- arg: `detailUrls?: (string|null)[]`, parallel to `rows`;
- result: `needDetail: [{rowKey, url}]` (at most 100) for rows where `detail_at IS NULL`.

**`save_capture_detail {key, items:[{rowKey, url, values?, error?}]}`** (new; write; same role as `save_capture_rows`)
- It does `data = data || values` (cleaned, values up to 1000 characters) and sets `detail_at` to `now()`, or stores `detail_error`.
- It recomputes `columns`.
- It returns `{merged, failed, stillNeeded}`.

**`test_capture_recipe`** (existing) gains a detail check when the recipe has `detail`:
- it reads the first 2 detail links with `safeFetch` and returns `detail:[{url, values, emptyColumns}]`;
- it also takes `detailUrls?: string[]` (up to 2) to test chosen pages.

**`propose_capture_recipe {want:'product'|'list'|'detail', url?, sampleUrls?: string[] (1–2), pages?: [{url, outline}] (1–2, sent by the extension for pages behind a login), fields?: string[], listRecipeKey?: string}`** (new; write-scope, not saved)
- Server steps:
  1. `pageOutline(html, 9000)` for each page;
  2. `generateStructured(org,'capture_recipe_propose', PROPOSE_SCHEMA, …,'medium')`;
  3. `validateRecipe`;
  4. `applyRecipe`, `applyListRecipe` or `applyDetailRecipe` on each sample;
  5. if errors or empty key columns, one repair round through the existing `proposeRepair` prompt.
- It returns `{recipe, errors[], test:{rows|vendor|detail…, emptyColumns}, outlineChars}`.
- It counts as a `capture_runs` row with kind `ai_recipe`, against the 100-a-day AI read cap.
- Add `capture_recipe_propose` to `SERVICE_OPERATIONS.web_capture` in `backend/src/modules/ai/utils/ai-service-routing.util.ts`.

### Backend files

| File | Change |
|---|---|
| `vendors/capture-recipe.util.ts` | detail types, `cleanDetail`, `applyDetailRecipe`, `detailLinksFromRows` |
| `vendors/capture-datasets.service.ts` | `saveRows` accepts `detailUrls` and returns `needDetail`; new `saveDetail(org, role, dto)` |
| `vendors/capture-sources.service.ts` | `test()` runs the detail check; new `propose(org, user, role, dto)` |
| `vendors/capture-sources.controller.ts` | `POST capture/sources/propose` |
| `vendors/capture-datasets.controller.ts` | `GET :key` shows `detailAt` and `detailError` per row, and the count still waiting for detail |
| `vendors/dto/*` | `SaveCaptureDetailDto`, `ProposeCaptureRecipeDto` |
| `mcp/mcp-capture-sources.tools.ts` and `.executor.ts` | the 2 new tools and the arg changes |

### Extension files

| File | Change |
|---|---|
| `sites/recipe-reader.js` | `readDetail(doc, url, detail)`, `detailLinks(rows, rowEls, detail)`; the site gets `.detail` |
| `list-capture.js` | after `saveRows`, take `needDetail` (respecting `maxPerRun`) and run the detail step below |
| new `bg-detail.js` | `fetchDetail {url}`: background `fetch`, needs the host permission for that site; `importScripts` from `background.js` |
| `content.js` | for a `listLinks` recipe with a `detail` block, "Save all on this page" writes rows (`save_capture_rows` with `url` as key, then `save_capture_detail`) instead of `import_vendors` |
| `popup.js` and `popup.html` | a "Teach this site with AI" button: injects an outline script into the active tab (`chrome.scripting.executeScript`), sends `propose_capture_recipe` with `pages`, shows the test rows, and saves through `save_capture_source` only after the user presses Save |

How `list-capture.js` reads detail pages:
- Same origin: `fetch(url, {credentials:'include'})`. Other origins: the background `fetchDetail` message.
- Check `isChallenge`, then `readDetail`.
- Wait `delaySeconds + rand*4` between pages.
- `countPages{n:1}` for each page; stop at `dailyLimit`.
- Send `save_capture_detail` in batches of 10.
- The panel shows "Details 12/40".
- `listJob` gets `detailQueue` and `detailDone`, so a reload resumes the run.

Version bump: manifest `1.6.0` and `CAPTURE_LATEST_VERSION='1.6.0'`.

### Web UI and i18n
- `frontend/src/components/web-capture/CaptureSourcesCard.tsx`:
  - recipe view shows the detail block (link and columns);
  - a "Write recipe with AI" modal takes sample URLs and a want type, calls `POST capture/sources/propose`, shows the test table and empty columns, and has Save (`POST capture/sources`) and Discard.
- `frontend/src/components/web-capture/CaptureDatasetsCard.tsx`: a "Details read" column and a "Waiting for detail: N" chip.
- i18n: `frontend/src/i18n/app/webCaptureSources.ts` and `webCaptureDatasets.ts`, keys `{english, hinglish, hindi}`. Then `node scripts/export-te-messages.mjs`.
- MCP hints, under `/dashboard/web-capture` in `hints.ts` plus titles in `webMcpHints.ts`:
  - `webCapture.detail`: tools `test_capture_recipe`, `save_capture_source`. Prompt: "Add a detail block to list site <key>: each row links to a page with <fields>. Test on 2 rows, show me, save only after I say yes."
  - `webCapture.propose`: tools `propose_capture_recipe`, `save_capture_source`. Prompt: "Write a capture recipe for <url> (and <second url>) reading <fields>. Show me the test rows and empty columns and save only after I say yes."

### Tests (unit, no server)
- `vendors/capture-recipe.util.spec.ts` (extend): `cleanDetail` accept and reject cases (clashing name, unknown `linkColumn`, more than 30 columns, risky regex), `applyDetailRecipe` on a fixture, `detailLinksFromRows` (relative URLs, other host dropped, hash removed).
- New `vendors/capture-recipe.parity.spec.ts`:
  - loads `extensions/ventaiq-capture/sites/recipe-reader.js` with `vm` against a small DOM. jsdom is not a dependency; add `jsdom` as a backend devDependency, or use `linkedom`, which is lighter;
  - runs the same fixture HTML through the browser reader and `applyListRecipe` / `applyDetailRecipe`, and expects equal rows.
  - It pins the known differences: the `:scope` comma rule, and `listLinks` query and cap. Fix those differences in the same change so the readers match: strip the query only when the server does, and add the 200 cap to the browser reader.
- `vendors/capture-datasets.util.spec.ts` (new pure helper `mergeDetail(data, values)`): merge, overwrite empty values, value cap.
- `capture-sources.propose.spec.ts`: mock aiCore; check that the propose → validate → test → repair-once order holds and that the cap is counted.

### How to verify locally
1. Run `memory_pressure` first.
2. Apply the 0308 SQL by hand.
3. Run `npx jest capture-recipe capture-datasets capture-sources`.
4. Run `tsc --noEmit -p backend`.
5. Run the backend with `DISABLE_BACKGROUND_WORKERS=true`.
6. Load the unpacked extension against `localhost:4000` and run a 3-page list on a public site with detail pages (for example a StoneContact search list). Check that rows get detail columns and that a rerun skips rows already done.
7. Run `propose_capture_recipe` once with gemini-3.1-flash-lite (testing-model rule).

---

## Phase 2: browser bridge and agent panel

### 2.1 Transport decision (in the design)
- A new socket.io namespace `/browser` in a new `BrowserAgentModule`. socket.io is already in the backend.
  - Auth: the extension's MCP key in `handshake.auth.token`, checked by `McpAuthService.authenticate`, which is fetched through `ModuleRef.get(McpAuthService,{strict:false})` to avoid a module cycle.
  - The JWT gateway is not touched.
- Extension: vendor `socket.io-client@4.8.x` as `extensions/ventaiq-capture/vendor/socket.io.min.js` (a local file, so MV3 allows it) and load it with `importScripts`. Settings: `transports:['websocket']`, a ping every 20 s to keep the MV3 service worker alive (Chrome 116+ keeps a worker alive while its WebSocket is active), and reconnect with backoff.
- Delivery across processes: there is no socket.io Redis adapter.
  - Each device connection writes Redis `browser:dev:<deviceId>` = `{pid, at}` with a 60 s TTL, refreshed on ping.
  - Commands go through Redis pub/sub channel `browser:cmd:<pid>`, using raw ioredis `duplicate()` from `RedisService.getClient()`.
  - Results come back on `browser:res:<commandId>` (a list; the runner calls `BLPOP` with the step timeout).
- The task **runner** works on the process that holds the device socket. A start request from any process publishes `browser:start` with the task id to that pid.
- An ad hoc run from the panel is not a queued job, so it works with `DISABLE_BACKGROUND_WORKERS=true`. Scheduled starts (Phase 4) are queued jobs and follow the flag.

### 2.2 Data: migration 0309 (`0309_browser_bridge.sql`)
Schema file: `backend/src/core/database/schema/browser_agent.ts`, exported from the schema index.

**`browser_devices`**
- `id uuid pk`, `organization_id`, `user_id`, `api_key_id`
- `name varchar(80)`, `extension_version varchar(20)`, `capabilities jsonb` (`{debugger:bool, sidePanel:bool}`)
- `last_seen_at`, `revoked_at`, `created_at`
- unique on (`organization_id`, `user_id`, `name`)

**`browser_tasks`**
- `id uuid pk`, `organization_id`, `user_id`, `device_id`
- `source varchar(12)`: `panel|agent|mcp|schedule|playbook|employee`
- `mode varchar(8)`: `goal|manual|recipe`
- `goal text`, `start_url text`, `recipe_key varchar(40)`, `playbook_key varchar(40)`, `schedule_id uuid null`
- `status varchar(12)`: `queued|running|waiting_approval|waiting_user|done|failed|stopped|missed`
- `result jsonb` (`{text, data, datasetKey?, rows?}`), `error text`
- `steps_used int`, `vision_used int`, `cost_usd numeric(10,4)`
- `assistant_ref jsonb` (`{messageId, blockId}`), `caller_api_key_id`
- `started_at`, `finished_at`, `created_at`
- index on (`organization_id`, `status`, `created_at`)

**`browser_task_steps`**
- `id uuid pk`, `task_id`, `seq int`
- `action varchar(20)`, `args jsonb` (redacted), `target jsonb` (`{ref, role, name}`)
- `status varchar(12)`: `ok|failed|blocked|needs_approval|approved|rejected`
- `approval_id uuid null`, `screenshot_key text null` (R2 key), `note text`, `duration_ms`, `created_at`

### 2.3 Command protocol (server → extension; one message type each)
- Envelope: `{t:'cmd', id, taskId, action, args, timeoutMs}`. The reply is `{t:'res', id, ok, data?, error?, blocked?:{reason}}`.

**Actions**
- `open_tab {url, active?}` → `{tabId}`
- `read_page {tabId, maxNodes?:400}` → `{url, title, nodes:[{ref, role, name, value?, checked?, disabled?, href?}], text?}`
  - CDP `Accessibility.getFullAXTree`, then `backendDOMNodeId → ref` numbering.
  - Refs live per tab and snapshot. If the debugger permission is missing, the fallback is a content-script DOM walk.
- `click {tabId, ref}`, `type {tabId, ref, text, submit?}`, `select {tabId, ref, value}`, `scroll {tabId, ref?|dy}`, `key {tabId, keys}`, `hover {tabId, ref}`, `drag {tabId, fromRef, toRef}`
  - These use CDP `DOM.getBoxModel` and `Input.dispatchMouseEvent` / `Input.insertText` / `Input.dispatchKeyEvent`.
- `screenshot {tabId, quality?:60}` → `{jpegBase64}` through CDP `Page.captureScreenshot`.
- `wait_for {tabId, text?|ref?|urlMatch?, timeoutMs ≤ 30000}`
- `run_recipe {tabId, key}` → uses the existing reader on that tab and returns rows or vendor data.
- `highlight {tabId, ref, note}`: an overlay used by guide-only playbooks.
- `read_secret {tabId, ref, saveAs}`: the value goes straight to `POST /api/browser/secret`, never into `res.data` (decision D3).
- `hand_over {tabId, message}`: the panel shows "Your turn: …" and a Continue button; the reply comes when the user presses it.

### 2.4 Safety, enforced in code twice (server plan and extension executor)
- **Shared rules file:** `backend/src/modules/browser-agent/browser-safety.util.ts`, with a twin at `extensions/ventaiq-capture/agent/safety.js`. Both are tested against the same JSON fixtures in `backend/src/modules/browser-agent/__fixtures__/safety-cases.json`.
- **Typing never allowed** into:
  - `input[type=password]`;
  - `autocomplete` values `cc-*`, `one-time-code` or `current-password`;
  - names, labels or ids matching `/otp|cvv|cvc|card.?number|pin|passcode|password|upi/i`.
  - The step is blocked and becomes `hand_over`.
- **CAPTCHA:** iframes from recaptcha, hcaptcha, turnstile or `challenges.cloudflare.com`, or the text "verify you are human", stop the step with `hand_over`. The agent never solves one.
- **Irreversible click:** buttons or links whose name matches `/send|submit|pay|buy|purchase|place order|delete|remove|confirm|publish|post|transfer|subscribe|upgrade/i`, or any form submit through `type{submit:true}`, become `needs_approval`. They wait for Approve in the panel or on the web (D2), up to 10 minutes, then the task is `stopped`.
- **Host rules:**
  - `blockedHosts` from settings;
  - always blocked: `chrome://`, the Web Store, bank and payment hosts (a list in the util), and `accounts.google.com` password pages (hand-over only).
- **Redaction:** typed text is stored masked when the field was sensitive. No screenshot is taken on `read_secret` or hand-over steps.
- **Caps, checked before each step on the server:**
  - `stepsPerTask`, `tasksPerDay`, `visionPerDay`, through Redis counters `browser:cap:<org>:<day>:*`;
  - the AI spend cap through the normal `assertSpendCapNotExceeded`.

### 2.5 Backend module `backend/src/modules/browser-agent/`

| File | What it does |
|---|---|
| `browser-agent.module.ts` | imports the Database, Redis and Storage modules; **no** import of MCP or Assistant modules (ModuleRef lookups only) |
| `browser.gateway.ts` | `@WebSocketGateway({namespace:'/browser'})`; auth middleware; `hello {deviceName, version, capabilities}` upserts `browser_devices`; presence key; relays `res` frames; panel events `approve`, `reject`, `stop`, `continue`, `chat` |
| `browser-bridge.service.ts` | `send(deviceId, action, args, timeoutMs)`: local socket, or Redis publish and `BLPOP`; `online(deviceId)` |
| `browser-tasks.service.ts` | create, list, get, stop, approve; status changes; emits EventEmitter2 `browser.task.finished` / `browser.task.waiting` |
| `browser-runner.service.ts` | the goal loop (section 2.6); the manual-mode session lock |
| `browser-vision.service.ts` | `look(org, task, jpeg, question)` → `aiCore.generateStructuredFromMedia(org,'browser_agent_vision',…)`; counts `visionPerDay` |
| `browser-settings.util.ts` | `BrowserAgentSettings` normalize and defaults (section 2.8) |
| `browser-safety.util.ts` | section 2.4 |
| `browser-agent.prompt.ts` | system prompt: snapshot-first, vision only when needed, never types secrets, irreversible actions need approval, and finishes with `finish{result}` |
| `browser-agent.controller.ts` | `@Controller('browser-agent')` with JWT: `GET devices`, `DELETE devices/:id`, `GET tasks`, `GET tasks/:id` (steps plus signed screenshot URLs), `POST tasks`, `POST tasks/:id/stop`, `POST tasks/:id/approve/:stepId {approve}`, `GET/PATCH settings` |
| `browser-secret.controller.ts` | `POST /api/browser/secret {taskId, stepId, saveAs, value}` with MCP-key auth; checks that the task is a running playbook that asked for this `saveAs`, then runs the save tool; the value never reaches logs |
| `browser-retention.service.ts` | daily cleanup of screenshots older than 14 days (`S3StorageService.delete`, prefix `browser-runs/<org>/`); skipped when `DISABLE_BACKGROUND_WORKERS` is set |

Also add the `browser_agent` and `browser_agent_vision` operations to `SERVICE_OPERATIONS` in `ai-service-routing.util.ts`, as a new service `browser_agent` (vision stays on Gemini, like `PHOTO_OPS`).

### 2.6 Runner loop (`browser-runner.service.ts`)
1. `read_page`.
2. Call `aiCore.generateForService(org,'browser_agent', messages, system, {tools: BROWSER_MODEL_TOOLS, timeoutMs:60000, abortSignal})`.
3. Model tools: `click`, `type`, `select`, `scroll`, `key`, `hover`, `drag`, `open_tab`, `wait_for`, `look_at_screen{question}`, `run_recipe`, `hand_over`, `finish{text, data}`.
4. Safety check, then `bridge.send`, then save a step row (with a screenshot after a state-changing action when `screenshots:'actions'`).
5. Loop until `finish`, a cap, Stop, or an approval timeout.
6. Snapshot text is capped at 6000 characters; old snapshots are dropped from history (keep the last 2).

### 2.7 MCP tools
New file `mcp/mcp-browser-agent.tools.ts` and `.executor.ts`, registered in the catalog, the module and the `call` chain.

**Extension-facing**
- `get_browser_agent_settings` (read): the extension reads its own caps and whether it is turned on.

**Callers (VentaIQ agent, outside AI)**
- `list_browser_devices` (read)
- `start_browser_task {goal, startUrl?, deviceId?, recipeKey?, waitSeconds?:0–120}` (write): runs `mode:'goal'`; with `waitSeconds` it returns the result when done or `{taskId, status}`.
- `get_browser_task {taskId}` (read): status, steps (redacted), result, signed screenshot links.
- `list_browser_tasks {status?, source?, days?}` (read)
- `stop_browser_task {taskId}` (write)
- Manual low-level session (each needs a `sessionId`; one session per device):
  - `browser_start_session {deviceId?}` → `{sessionId}`
  - `browser_open_tab {sessionId, url}`
  - `browser_read_page {sessionId, tabId}`
  - `browser_click {sessionId, tabId, ref}`
  - `browser_type {sessionId, tabId, ref, text, submit?}`
  - `browser_select`, `browser_scroll`, `browser_key`, `browser_hover`, `browser_drag`
  - `browser_screenshot` (returns an image content block)
  - `browser_wait_for`
  - `browser_run_recipe {sessionId, tabId, key}`
  - `browser_end_session`
  - These go through the same safety util. A blocked step returns `{needsApproval:true, stepId, message:'Ask the person to press Approve in the VentaIQ side panel'}`.
- `get_browser_agent_settings` / `update_browser_agent_settings` (owner/admin, `settings.write`): the same normalize as the web control.
- `approve_browser_step` is **not** an MCP tool (D2a). It exists only on JWT REST and the panel socket.

Scopes: reads use `browser.read`; tasks, sessions and actions use `browser.write`. Add a `browser` group to `MCP_SCOPE_GROUPS` in `mcp.constants.ts`.

Also add `capture` to `MCP_CLIENTS` in `mcp.constants.ts`, so the extension key gets `clientType='capture'` and a readable name. This fixes the gap the maps found.

Permissions: a member may run tasks on their own device only; owner and admin may list everyone's runs. `settings.enabled=false` makes every tool except `get_*` fail with a readable message.

### 2.8 Settings (`organizations.settings.browserAgent`, with a web control for each)
```ts
{ enabled:false, who:'owner_admin'|'managers'|'all', mcpTasks:false, scheduleOn:false,
  tasksPerDay:30, stepsPerTask:40, visionPerDay:100, screenshots:'actions'|'all'|'off',
  blockedHosts:string[] (≤50), allowedHostsOnly?:string[] }
```
Clamped in `browser-settings.util.ts`; the PATCH applies `definedOnly()`.

### 2.9 Extension (Track C)

**`manifest.json` → 1.7.0**
- `permissions`: + `sidePanel`, `tabs`; + `optional_permissions: ["debugger"]` (D1b).
- `"side_panel": {"default_path":"sidepanel.html"}`.
- `"minimum_chrome_version":"116"`.

**New files**
- `vendor/socket.io.min.js`
- `agent/bridge.js`: connect, hello, ping and reconnect; dispatches commands to `agent/actions.js`
- `agent/actions.js`: CDP actions; `chrome.debugger.attach({tabId},'1.3')` attaches once per tab and detaches on finish or tab close; scripting fallback
- `agent/snapshot.js`: AX tree → numbered refs, plus a DOM-walk fallback in the page
- `agent/safety.js`: the twin of the server util
- `sidepanel.html`, `sidepanel.js`, `sidepanel.css`

**Side panel**
- Device name.
- Chat box: typing a goal sends a panel `chat` event, which creates a task with source `panel`.
- Live steps list, with Approve/Reject cards and a "Your turn" Continue card.
- Stop button.
- Run history link to the web run page.
- A "Hide" toggle: `chrome.sidePanel.setOptions({enabled:false})` per tab. A hidden panel is reopened from the popup.

**Changes to existing files**
- `background.js`: `importScripts('vendor/socket.io.min.js','agent/bridge.js','agent/actions.js','agent/snapshot.js','agent/safety.js')`; on connect or startup, `bridge.start()`; disconnect closes the socket; `chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:false})`.
- `popup.js` and `popup.html`: an "Open agent panel" button (`chrome.sidePanel.open` inside the click); "Turn on agent" requests `debugger` (and all-site access, per D8) inside the click.
- `CAPTURE_LATEST_VERSION='1.7.0'`.

### 2.10 VentaIQ agent integration (Track D, after B's service API is fixed)

**Backend**
- `assistant/assistant-tools.ts`: add `browser_task` to `UI_TOOLS`, with args `{goal, startUrl?, wait?:boolean}`. Add all `browser_*` and `*_browser_task` MCP tools to the hidden set, so the agent uses only the UI tool.
- `assistant/assistant-agent.service.ts` `runUiTool`, new `case 'browser_task'`:
  - `ModuleRef.get(BrowserTasksService,{strict:false}).create({source:'agent', assistantRef})`;
  - with `wait`, poll up to 90 s (the `waitForReplay` idiom);
  - return `{result:{queued|done…}, blocks:[{type:'browser_task', taskId, goal, status}]}`.
- New `assistant/assistant-browser.listener.ts`: `@OnEvent('browser.task.finished')` → `markBlock`, save a synthetic `[Event: browser task done …]` pair (as `form_submitted` does), `RealtimeGateway.emitToUser`.
- `assistant.types.ts`: add `browser_task` to the `AssistantBlock` union and `'browser_task_done'` to `ASSISTANT_EVENT_TYPES`.
- Step label `assistant.step.browser_task` in `backend/src/modules/task-engine/i18n/messages.ts`.

**AI Employees (D7)**
- `assistant-employees.util.ts`: put `browser_task` in `EMPLOYEE_SUGGEST_ONLY_TOOLS`.
- `assistant-employee-runner.service.ts` `runWrite`: hold the task.

**Frontend**
- `services/assistant.service.ts`: the block type.
- `components/assistant/AssistantBlocks.tsx`: a `case 'browser_task'` card with status, the last screenshot, an "Open run" link and Stop.
- i18n `webAgent.ts`.

### 2.11 Web UI (Track E, after B's REST is fixed)

**New page `frontend/src/app/dashboard/browser-agent/page.tsx`**, with tabs:
- **Runs:** filter by source and status.
- **Devices:** revoke a device.
- **Approvals waiting.**
- **Settings:** every field from 2.8; owner/admin only.

**New page `frontend/src/app/dashboard/browser-agent/runs/[id]/page.tsx`**
- step timeline with screenshots, Approve/Reject on a waiting step, Stop, and the result data.

**Components and wiring**
- New components in `frontend/src/components/browser-agent/*`.
- Add a nav entry next to Web Capture in `app/dashboard/layout.tsx`.
- i18n: new `frontend/src/i18n/app/webBrowserAgent.ts`, registered in `frontend/src/i18n/app/index.ts`.

**MCP hints**

`/dashboard/browser-agent`:
- `browserAgent.run` (`start_browser_task`, `get_browser_task`): "In my browser, <goal>. Show me each step that sends, buys, submits or deletes and wait for me to press Approve in the panel."
- `browserAgent.runs` (`list_browser_tasks`, `get_browser_task`): "What did the browser agent do today? Failures and why."
- `browserAgent.settings` (`get_browser_agent_settings`, `update_browser_agent_settings`): "Set the browser agent caps to <…>. Show first, save after I say yes."
- `browserAgent.drive` (`browser_start_session`, `browser_read_page`, `browser_click`, `browser_type`): manual driving.

`/dashboard/browser-agent/runs/[id]`:
- `browserAgent.runDetail` (`get_browser_task`): "Explain run {id}: each step, where it failed, what to change."

### 2.12 Tests (unit)
- `browser-agent/browser-safety.util.spec.ts`: driven by `safety-cases.json` (password, OTP, card, UPI, captcha iframes, irreversible names, blocked hosts).
- `extensions/ventaiq-capture/agent/safety.parity.spec.ts`, run from backend jest: loads `safety.js` with `vm` and runs the same JSON cases. Both rule sets must agree.
- `browser-settings.util.spec.ts`: clamps and defaults.
- `browser-runner.service.spec.ts`: a mock bridge and a mock `aiCore` returning a scripted tool sequence. Check:
  - caps stop the run;
  - an irreversible click becomes `waiting_approval`;
  - a timeout becomes `stopped`;
  - `finish` saves the result;
  - an abort on Stop works.
- `browser-bridge.service.spec.ts`: local versus Redis path, with a mocked ioredis.
- `mcp-browser-agent.executor.spec.ts`: permissions (a member cannot touch another member's device; turned off means a readable error); `approve_browser_step` is not in the catalog.
- `mcp-hints` check: `node scripts/check-mcp-hints.mjs`.

### 2.13 How to verify locally
1. Check memory first.
2. Apply the 0309 SQL.
3. Run one backend (`DISABLE_BACKGROUND_WORKERS=true`) and `next dev --webpack`.
4. Load the unpacked 1.7.0 extension and connect to `localhost:4000`.
5. In the side panel, type "open example.com and tell me the heading". Check the steps, screenshot and result.
6. Try a test form on a local page such as `localhost:3000/forms`. A submit must stop for Approve, and a password field must hand over.
7. From Claude Code as an outside AI, through the local MCP: `start_browser_task {waitSeconds:60}`.
8. From the web agent: "use my browser to …". The block flips to done.
9. Kill the backend mid-run: the extension reconnects and the task is marked `failed` with "bridge lost".

---

## Phase 3: onboarding playbooks (Tracks F and G, after 2.5 to 2.9)

### 3.1 Playbook engine
- New `backend/src/modules/browser-agent/playbooks/`:
  - `playbook.types.ts`
  - one file per playbook
  - `index.ts` (registry)
  - `playbook-runner.ts`, which wraps the runner and adds the playbook steps to the system prompt
- Shape:
```ts
type Playbook = { key; title; guideOnly?:boolean; roles:('owner'|'admin')[]; startUrl;
  steps: { id; goal; humanOnly?:'sign_in'|'pay'|'otp'|'captcha'|'scan_qr'|'consent'; approveEach?:boolean;
           secret?:{ saveAs:'claude_key'|'gemini_key'|'meta_token'|'google_client_secret' } }[];
  finish: { tool:string; argsFrom:(collected)=>object }   // runs as the user's McpActor via executor (ModuleRef)
  check?: { tool:string } }                               // e.g. get_ai_model_settings / get_whatsapp_instance_status
```
- `humanOnly` steps always emit `hand_over`.
- `approveEach` turns every click into `needs_approval`, which is what the customer's own Meta app playbook uses.
- Every playbook ends by running its `check` tool and showing ok or not.

### 3.2 The playbooks and the tools each one ends with

| key | start | human steps | ends with (existing or **new**) |
|---|---|---|---|
| `claude_key` | console.anthropic.com/settings/keys | sign in, billing | `read_secret` then `update_ai_model_settings {provider:'claude', apiKey}` (existing, write-only, tested before save) |
| `gemini_key` | aistudio.google.com/apikey | Google sign-in | `update_ai_model_settings` gemini key |
| `evolution_qr` | VentaIQ `/dashboard/settings/whatsapp` | scan QR on the phone | **new** `create_whatsapp_instance {name, provider:'evolution'}`, **new** `get_whatsapp_qr {instanceId}`, existing `get_whatsapp_instance_status` |
| `meta_embedded` | VentaIQ WhatsApp settings → Meta panel (`MetaCloudConnectPanel`) | FB login and consent in Meta's popup | **new** `get_whatsapp_connect_status {instanceId?}`; the existing embedded-signup REST finishes in the page |
| `meta_own_app` | developers.facebook.com | sign in, 2FA, business verification; **approveEach** | **new** `connect_meta_cloud_manual {phoneNumberId, wabaId, accessToken, appSecret?}` (wraps `POST meta-cloud/manual`); token through `read_secret` |
| `meta_existing_api` | the panel asks for the provider (DoubleTick or Cloud) | none | the existing connect tools for that provider, plus the manual tool above |
| `ig_fb_page` | VentaIQ Social settings | FB OAuth consent | `social_get_meta_status`, `social_check_meta_live` (existing) |
| `youtube` | console.cloud.google.com (OAuth client) | Google sign-in, consent screen | `social_save_oauth_app {provider:'youtube', clientId, clientSecret}` (existing; secret through `read_secret`), then the user connects in Social settings |
| `team_members` | VentaIQ Team | pay (plan upgrade) | `invite_team_member`, `change_member_role`, `get_billing_plans`, `create_billing_payment_link` (existing); the agent opens the payment link, the user pays |
| `ads_manager_guide`, `fb_feed_guide` | adsmanager.facebook.com, facebook.com | everything | `guideOnly:true`: only `highlight` and text, no clicks or typing (enforced: the runner rejects state-changing actions for guide-only playbooks) |

### 3.3 Filling MCP gaps (Track G; also gives the web UI parity the rules want)
- New `mcp/mcp-onboarding.tools.ts` and `.executor.ts`, with tools `create_whatsapp_instance`, `get_whatsapp_qr` (returns a data-URL image), `connect_meta_cloud_manual`, `get_whatsapp_connect_status`.
- The executor calls `WhatsappInstancesService` through ModuleRef, with the same role checks as `whatsapp-instances.controller.ts`.
- MCP tools: `list_browser_playbooks` (read) and `start_browser_playbook {key, deviceId?}` (write, owner/admin). Add them to `mcp-browser-agent.tools.ts`.
- The AI Agent's UI tool `browser_task` gets an optional `playbook`.

### 3.4 Web UI, extension and i18n
- `/dashboard/browser-agent`: a **Setup helpers** tab with one card per playbook (Start, last run, check status).
- Add "Do it with the browser agent" buttons on:
  - `settings/organization/ai`: Claude and Gemini keys;
  - `settings/whatsapp`: Evolution, Meta and own app;
  - `settings/instagram` and Social settings: Page, YouTube;
  - `settings/team`: members.
- Extension side panel: playbook mode shows a numbered checklist (step ids) and "Your turn" cards with the reason (sign in, pay, OTP, scan QR).
- i18n: `webBrowserAgent.ts` (playbook titles and step texts, all English with Hinglish and Hindi entries). Backend hand-over messages are English strings in the playbook files, and their keys are mirrored in `task-engine/i18n/messages.ts` if they appear in the agent chat.
- Hints:
  - `browserAgent.playbook` (`list_browser_playbooks`, `start_browser_playbook`): "Set up <Claude key / WhatsApp QR / …> with my browser. Tell me each step I must do myself and wait for my Approve."
  - Add a playbook hint on each settings page that has the button. Those pages already have entries; add hints to them.

### 3.5 Tests and verification
- Specs:
  - `playbooks/playbooks.spec.ts`: every playbook validates. Every `secret` step has a matching `finish` arg. Every `finish` and `check` tool exists in `MCP_TOOLS`. Guide-only playbooks have no state-changing step.
  - `playbook-runner.spec.ts`: `humanOnly` steps always hand over. `approveEach` gates clicks. The `read_secret` value never appears in step args, logs or model messages (assert on the mock `aiCore` call payloads).
  - `browser-secret.controller.spec.ts`: rejects a `saveAs` not asked for, or a finished task.
  - `mcp-onboarding.executor.spec.ts`: role checks.
- Local checks:
  1. Run `gemini_key` against a throwaway Google account on the local org.
  2. `get_ai_model_settings` shows the key saved; the run log has no screenshot or value on that step.
  3. `evolution_qr` up to the QR on screen only. Don't connect a real number without the owner.

---

## Phase 4: scheduled jobs and the Morning Brief section (Track H; backend can start after 2.2 and 2.5 are merged)

### 4.1 Data: migration 0308 (`0310_browser_schedules.sql`)
**`browser_schedules`**
- `id`, `organization_id`, `user_id`, `device_id null` (null = any online device of that user)
- `name varchar(80)`, `kind varchar(8)`: `recipe|goal`
- `recipe_key`, `urls jsonb` (≤20), `max_pages int`, `goal text`
- `every varchar(16)`: `daily|weekdays|hours`; `at_time varchar(5)` (HH:mm, India time); `every_hours int` (1–24)
- `output jsonb`: `{datasetKey?, notify:'brief'|'none'}`
- `active bool default true`, `next_run_at`, `last_run_at`, `last_task_id`, `last_status`, `created_at`
- index on (`active`, `next_run_at`)

### 4.2 Backend
- `browser-agent/browser-schedules.service.ts`: CRUD, `nextRun()` in a pure util `browser-schedule.util.ts`, and `runNow`.
- `browser-agent/browser-schedules.processor.ts`:
  - BullMQ queue `browser-schedules`, repeatable `every: 5 min`, `jobId 'browser-schedules-tick'`, as in `catalog-sync.service.ts`;
  - `ensureScheduler` is skipped when `DISABLE_BACKGROUND_WORKERS=true` or `settings.scheduleOn=false`;
  - the tick creates `browser_tasks` (`source:'schedule'`, status `queued`) and publishes `browser:start`;
  - a queued task with an offline device waits; after 6 h it is `missed`;
  - on device `hello`, the gateway drains that device's queued tasks.
- Recipe kind: the runner opens each URL, runs `run_recipe` (list and detail from Phase 1b), and saves through `CaptureDatasetsService.saveRows` / `saveDetail` (ModuleRef), with the same `dailyLimit` and delays. The result is `{datasetKey, added, alreadySaved, detailMerged}`.
- Leads (D6a): never automatic. The brief and the run page offer "Import N new rows with a phone", which calls `import_capture_dataset` (dryRun first).

**MCP tools** in `mcp-browser-agent.tools.ts`:
- `list_browser_schedules` (read)
- `save_browser_schedule {id?, name, kind, recipeKey?, urls?, maxPages?, goal?, every, atTime?, everyHours?, deviceId?, datasetKey?, active?}` (write; merges by id; `definedOnly`)
- `delete_browser_schedule {id}` (delete, confirm first)
- `run_browser_schedule_now {id}` (write)

### 4.3 Morning Brief section
- `backend/src/shared/policies/member-brief.ts`: add `'webJobs'` to `BRIEF_SECTION_IDS` and to `BRIEF_LIST_SECTIONS`. The default is on for owner and admin only when the org has an active schedule (otherwise it is hidden). Changing this list means checking `parseBrief` and its spec.
- `assistant/assistant-brief.service.ts`: a `webJobsSection(org, user, since)` builder. It reads `browser_tasks` where `source='schedule'` since the last brief: ran / failed / missed counts, new rows per data set, rows with a phone not yet leads, and tasks waiting for approval. It is built from rules, with no LLM. It outputs items with actions: "Open run", "Import N as leads" (a confirm hold through the existing `confirm` path), "Retry".
- `assistant/assistant-edition.service.ts` `build()`: include the same summary line in the Morning Edition, and in `summaryForModel` so the chat agent knows about it.
- Frontend: render the section in the brief UI (`components/assistant/*` brief section switch) and the brief settings toggle (owner rule: a UI control) in the `webBrief.ts` i18n.
- Mobile: the brief is also on mobile (`mobile/lib/features/assistant/`). Add a generic list rendering for `webJobs` and run `node scripts/export-te-messages.mjs`. That touches `mobile/**`, so a CI APK is built unless the top commit has `[skip apk]` (ask the owner).

### 4.4 Web UI and hints
- `/dashboard/browser-agent`: a **Schedules** tab:
  - table with name, what it reads, when, last result and next run;
  - an editor modal (kind, recipe picker from capture sources, URLs, time, device, data set);
  - Run now; turn on or off.
- `settings.scheduleOn` toggle in the Settings tab.
- i18n `webBrowserAgent.ts`.
- Hints:
  - `browserAgent.schedule` (`list_capture_sources`, `save_browser_schedule`): "Every <day/time> read <list site / urls> into data set <name>. Show me the schedule first and save after I say yes."
  - `browserAgent.overnight` (`list_browser_tasks`, `get_capture_dataset`): "What did last night's browser jobs bring? New rows, failures, missed runs."

### 4.5 Tests and verification
- Specs:
  - `browser-schedule.util.spec.ts`: `nextRun` for daily, weekdays and hours; India timezone; a DST-free check.
  - `browser-schedules.processor.spec.ts`: the flag skips scheduling; due → queued; an offline device past 6 h → missed.
  - `member-brief` spec: the new id parses, and a default-off case.
  - `assistant-brief.webjobs.spec.ts`: builder output from fixture rows.
- Local checks:
  1. With the flag on, call `run_browser_schedule_now` by hand. The tick is not running, which is expected.
  2. Check the data-set rows.
  3. Run `POST /assistant/brief/:userId/preview` to see the `webJobs` section.

---

## Parallel build map

| Track | Phase | Owns (no other track edits these) | Can start | Depends on |
|---|---|---|---|---|
| **A** detail block | 1b | `capture-recipe.util.ts`, `capture-datasets.*`, `capture-sources.*`, `mcp-capture-sources.*`, `sites/recipe-reader.js`, `list-capture.js`, `content.js`, `popup.*` ("Teach" button), new `bg-detail.js`, `web-capture/CaptureSources/DatasetsCard.tsx`, `webCaptureSources/Datasets.ts`, 0306 | now | none |
| **B** bridge backend | 2 | `modules/browser-agent/*` (except playbooks and schedules), `schema/browser_agent.ts`, 0309, `mcp-browser-agent.*`, catalog, `mcp.module`, executor chain, `mcp.constants.ts` (`capture` client and `browser` scope), ai-routing ops | now | none (agree the command protocol in 2.3 with C on day 1) |
| **C** extension bridge and panel | 2 | `manifest.json`, `background.js`, `vendor/`, `agent/*`, `sidepanel.*` | now (against a mocked socket) | B's gateway for the end-to-end check; A's `importScripts` line merged first |
| **D** VentaIQ agent integration | 2 | `assistant-tools.ts`, `assistant-agent.service.ts`, `assistant.types.ts`, new listener, `AssistantBlocks.tsx`, `assistant.service.ts`, employee utils | after B fixes the `BrowserTasksService` API | B |
| **E** web pages | 2 | `app/dashboard/browser-agent/**`, `components/browser-agent/**`, `webBrowserAgent.ts`, layout nav | after B's REST shapes | B |
| **F** playbooks | 3 | `browser-agent/playbooks/**`, `browser-secret.controller.ts`, Setup tab, settings-page buttons | after B and C | B, C, G |
| **G** onboarding MCP gaps | 3 | `mcp-onboarding.*` | now | none |
| **H** schedules and brief | 4 | `browser-schedules.*`, 0308, `member-brief.ts`, `assistant-brief.service.ts`, edition build, brief UI, `webBrief.ts`, mobile brief | backend after B; brief part now | B; A (detail runner on recipe kind) |

Can run at the same time from day one: **A, B, C (mocked), G, and H's brief part.** Then D and E, then F and the rest of H.

- Shared files merged in order: `_journal.json`, `hints.ts`, `webMcpHints.ts`, `frontend/src/i18n/app/index.ts`, `capture-health.util.ts` (version), `mcp-tools.catalog.ts`.
- One compile or test server at a time (8 GB laptop rule).
- Each track runs `tsc --noEmit -p backend` and its own jest specs.
- One full boot test at the end of each phase, because a module-import cycle once broke prod boot even though tsc passed. Then check the Coolify deploy.

## Release order
1. **1b (A).** Push to master; it deploys itself. Extension 1.6.0 zip.
2. **Phase 2 (B + C + D + E).** One push with `browserAgent.enabled=false` by default. Extension 1.7.0. Turn it on for Stone eXpert only after the owner says so.
3. **G + F (Phase 3).** Playbooks appear only when turned on.
4. **H (Phase 4).** `scheduleOn=false` by default. If the mobile brief changed, ask about `[skip apk]`.

Server and prod data changes (turning settings on, any backfill) wait for the owner's go-ahead.