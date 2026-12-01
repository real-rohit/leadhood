# WS8 Browser hands: device API (Track A, frozen 2026-11-10)

Plan: `docs/extension/ws8-browser-hands-plan.md`. Code: `backend/src/modules/ai-employees/device/`.
Everything is off until: org module `aiEmployeesV2` + `browserHands` on, `settings.browserHands.enabled`
true, extension ≥ `BROWSER_HANDS_MIN_VERSION` (1.8.0). `DEVICE_GATE_READY` is `true` (R1 landed);
`BROWSER_EMPLOYEES_READY` stays `false` until P4. The bearer must be a key made by the extension's
own OAuth sign-in (scope `browser_bridge` on the key row, R7): a token from before R7 gets
`token_invalid` and the person connects again once.

## 1. Signed HTTP (`/api/device/*`, all POST, JSON unless noted)

Headers on every call:
- `Authorization: Bearer <capture OAuth token>` (client type `capture`, scope `browser_bridge` on the
  key row; only the extension's own OAuth sign-in puts it there)
- `x-viq-device: <deviceId>`, `x-viq-ts: <unix seconds>`
- `x-viq-sig: base64url(ECDSA P-256 SHA-256, raw r||s)` over `${METHOD}\n${path}\n${ts}\n${sha256hex(body)}`
  (`path` = `/api/device/...` without query; body = the exact bytes sent; empty body = `''`)

A signature is accepted once (5 min replay window, keyed on its low-s form so a rewritten (r, n−s) copy
counts as seen), `ts` within ±120 s. Failures: the bearer (sign-in, key scope, member removed or blocked):
`401 {error:'token_invalid'}` (refresh once, then signed out); the device key / signature:
`401 {error:'device_auth'}`; revoked device: `401 {error:'device_revoked'}` (delete the key). Switch off / role / version:
`403 {error:'browser_hands_off', code: v2_off|module_off|not_enabled|role_not_allowed|version_too_old|not_a_member, message}`.

| Route | Body | Answer |
|---|---|---|
| `pair` | `{publicKey: JWK{kty:'EC',crv:'P-256',x,y}, name, extVersion, capabilities:{debugger,sidePanel}, grantedOrigins[]}`; headers `x-viq-pair-sig` (sig over `pair\n<RFC7638 thumbprint>\n<ts>`) + `x-viq-ts`, no `x-viq-device` | `{deviceId, name, replaced: deviceId[]}` (4th device revokes the oldest, `replaced`) |
| `me` | `{}` | `{deviceId, name, userId, role, organizationId, usable, gateReady, lookupEnabled, debuggerAllowed, screenshots, sessionId, attendedMinutesLeft, heartbeatMs}` |
| `pull` | `{panelOpen, sessionId?, extVersion?, grantedOrigins?, capabilities?}` | `{off:true, …}` when switched off, else `{off:false, commands: Envelope[] (≤5, leased), holds: PanelHold[], tasks: PanelTask[], lookup: {jobId, state, pauseReason, done, found} \| null, session: {sessionId, attendedMinutesLeft} \| null, siteRules: {blockedOrigins[], approveEveryStepOrigins[]}}` |
| `commands/:idemKey/result` | `{ok, data?, error?, message?, origin, tabId?, fp?, durationMs?, screenshotId?}` (`idemKey` URL-encoded) | `200 {ok:true}` · `200 {duplicate:true}` (same answer again) · `409 {state}` (cancelled/expired/lost or a different answer: "came back too late") · `404` |
| `screenshots` | raw JPEG, `Content-Type: application/octet-stream`, ≤600 KB; headers `x-viq-idem` (an open command of this device), `x-viq-sha256` (hex), `x-viq-blurred` (count), optional `x-viq-width`, `x-viq-height`, `x-viq-origin`, `x-viq-purpose: step` (the picture after a done step) | `{screenshotId}` · `403 browser_hands_off` (switched off) · `403 screenshots_holds_only` (a `step` picture while screenshots = holds_only) · `409 no_open_command` |
| `sessions` | `{tabId, origin}` (a trusted local click) | `{sessionId, lastClickAt, attendedUntil}` (starts or extends; wakes parked runs) |
| `sessions/:id/end` | `{reason: 'closed'\|'signed_out'}` | `{ended}` (cancels the session's open commands) |
| `tasks` | start: `{sessionId, goal, startUrl?, continueOf?: taskId, tab?:{origin,url,title}}` (tab url / title reach the model as page data only) · answer a request: `{taskId, accept:true\|false, sessionId, tab?}` | `{taskId, runId, status:'running'\|'failed'}` · decline `{declined}` · `403 {error:'unattended'}` without a live attended session |
| `holds/:holdId/nonce` | `{}` | `{nonce}` (rotates; the old one stops working) |
| `holds/:holdId/decide` | `{action:'approve'\|'reject', nonce, seenFp?, forSession?}` | `HoldDecisionResult {holdId, status, grantId?, resumedRunId?, refused?}` · `403 bad_nonce\|stale\|not_an_approver\|for_session_not_allowed\|not_this_browser` · `404 hold_gone`. Runs `HoldsService.decide` inside `withHumanAction(person)` (a self hold is decided only by the person's own tap). `forSession:true` (T2, not a commit, a normal site, not approve-every-step) passes `forSession:{endsAt}` = the session's last click + 30 min: R3 makes a `panel_session` grant for that origin (`grantId`) |
| `stop` | `{sessionId?}` | `{stopped: n}` |
| `disconnect` | `{}` | `{disconnected:true}` (works with the module off) |
| `lookup/start` · `lookup/pause` · `lookup/resume` | `{jobId}` | `LookupJobView`. A lookup paused by a person (or Stop all) or by a check-you-are-human page resumes only by the person's own tap: this panel route or the web page (kind human) on their own job; owner / admin, MCP and AI callers get `403` |
| `lookup/next` | `{jobId}` | `{state:'lookup', jobId, rowId, query, source, url, leaseUntil}` · `{state:'wait', waitSec}` · `{state:'paused', reason: challenge\|daily_cap\|quiet_hours\|device_offline\|person}` · `{state:'done'\|'stopped'\|'not_running'}` |
| `lookup/result` | `{jobId, rowId, phone?, sourceUrl?, source, status: found\|not_found\|failed\|try_next\|challenge}` | `{accepted:true, phone, job}` · `{accepted:true, next: <lookup envelope>}` (try_next) · `{accepted:true, paused:'challenge'}` · `{accepted:false, reason:'not_leased'}` |

**Envelope** (`pull.commands[]`): `{idemKey, kind:'tool'|'probe'|'control'|'lookup'|'schedule', sessionId, tool, args (full),
target:{tabId?, origin}, holdId?, expectedFp?, expectedSnap?, issuedAt, expiresAt}`. A probe answers
`data = {fp, snap, origin, url, commit:{is, why}, field:{kind}, label, role, name, formFields[], formValues{}, rect, screenshotId, found?, ref?}`;
with `args.reload` + `args.find:{role,name}` it reloads and finds the element again by role and name (§7a).
Probe args also say the step after it: `action: click|type|select`, `text?`, `submit?`, `value?`, `label?`.
A failed result keeps its `data` (needs_approval: `{fp, snap, target, screenshotId, why}`; stale:
`{reason, reopened, screenshotId}`). A step command refused before it acted (`stale` / `needs_approval`)
is queued again under the same idem key for a different `holdId`; the extension's "already ran" memory is
per idem key + holdId.

**Probe seal.** `needs_approval` answers to the model carry `seal` = HMAC(server secret) over the run, the
tool and `{ref, snapshotId, fp, snap, screenshotId, target}`. The panel card (`label`, `screenshotId`, `fp`),
the `seenFp` check and the approved step (§7a) use those fields only when the hold's args carry a valid
seal; otherwise they count as absent and the approved step asks again with a fresh, sealed probe.

**PanelHold**: `{holdId, runId, taskId, tool, tier, origin, label, commit, preview, reason, screenshotId, fp, expiresAt, nonce | nonceIssued:true, forSessionAllowed}`.

**Browser holds and screenshots (WS5 web / WS6 app Approvals).** A browser hold's screenshot is
`preview.params.screenshotId` (fallback `args.screenshotId`); its signed link is
`GET /api/browser-hands/screenshots/:id/url` → `{url, expiresInSeconds, blurredFields, origin}` (`url` is
null without R2). Every hold WS8 itself creates (the §7a "page changed" hold) sets
`preview.params.screenshotId`; the gate's first holds (R1) carry it in `args.screenshotId`. Self holds
(`approverIds:[person]`, `selfApprove:true`, flags on `preview.params`, read with `holdMeta(row)`) are
not pushed to the phone; WS8 nudges the panel on `HOLD_CREATED_EVENT`.

**§7a re-hold.** When an approved step finds the page changed, the executor creates a new self hold
with `supersedesHoldId` = the old one (HoldsService marks it `stale`) and returns the gate's hold shape
`{error, policy:{outcome:'hold', reason, holdId:<new>}, supersedesHoldId, stale:true}`: the engine parks
the run on the new hold under the same idem key.

**Scheduled capture reads (kind `schedule`).** `DeviceScheduleAdapter` (bound to `CAPTURE_SCHEDULE_DEVICE`
in `vendors.module.ts`) queues one command per page address of a capture schedule run: idem key
`sched:<runId>:<i>`, `tool:'run_recipe'`, `args {url, recipeKey, maxPages ≤20, kind:list|detail|lookup,
rowKey?, datasetKey, limits:{pagesPerSitePerDay, quietHours}}`, `target.origin`, expiry = the run's 6 h
(kept on re-lease; the lease is 15 min). `queued` when the person has a paired, not revoked device,
else `waiting_device`. They are not cancelled when the device goes offline. The extension runs them
unattended (no AI, read-only, a pinned background tab, only on a saved recipe's hosts the person
allowed in Chrome, never on never-touch / guide-only / approve-every-step sites, outside quiet hours,
within the per-site daily page cap) and posts `data = {rows?, detailUrls?, detail?, pages, firstPageRows,
emptyColumns, challenge?}`; the server hands it to `CaptureSchedulesService.saveDeviceResult`. A
cancelled (Stop, revoke), expired or lost schedule command is reported there as a failed page. A
`lookup` schedule is answered `not_supported` (phone lookups run as lookup jobs).
**PanelTask**: `{taskId, status, goal, startUrl, sessionId, runId, runStatus, requestedByKind, requestedByUserId, resultText, expiresAt, createdAt}`.

Result error codes the server understands: `offline timeout blocked_origin stopped failed stale unattended guide_only needs_approval origin_mismatch stale_ref tab_not_visible challenge`.

`commandOutcome(idemKey)` (the engine's `effectExists` for a claimed `browser_*` step) answers
`{status:'done'|'lost'|'none', result?}`: done = reuse the result; lost = leased / cancelled / expired /
lost (unknown); none = no command, still queued, or failed before acting.

## 2. Socket `/device` (nudges only)

1. `io('/device', {auth:{deviceId}, transports:['websocket']})` (no bearer token).
2. Server → `challenge {nonce}`; client → `hello {sig, extVersion, panelOpen, sessionId}` with `sig` over
   `device-hello\n<deviceId>\n<nonce>`. No valid hello in 10 s → disconnect; bad key / signature →
   `device_auth` + disconnect; switched off or extension too old → `device_off {reason}` + disconnect
   (not a key problem: the extension waits 10 minutes before it opens the socket again).
3. Success → `ready {}`. Client → `panel {open, sessionId}` every 20 s.

Server → client: `cmd {n}` (pull now) · `hold:update {holdId, status}` · `task:update {taskId | lookupJobId}` ·
`stop {scope:'all'|'employee'|'run'|'task'|'session'|'device', revoked?, byName?, taskId?}` · `session:end {reason, sessionId?}`.

## 3. Web (`/api/browser-hands/*`, JWT + org role guard)

`GET status` · `GET devices?userId&includeRevoked` · `POST devices/:id/disconnect` · `GET tasks?status&days&userId` ·
`POST tasks {goal, startUrl?, userId?}` · `GET tasks/:id` · `POST tasks/:id/stop` · `GET screenshots/:id/url` ·
`GET screenshots/:id/image` · `GET settings` · `PATCH settings` (whole lists; allowedOrigins only here) ·
`GET lookup/jobs?status&userId` · `POST lookup/jobs {datasetKey, nameColumn, cityColumn?, extraColumns?, sources?, limitRows?, userId?}` ·
`POST lookup/jobs/:id/start|pause|resume|cancel`.
Members see their own rows; owner / admin see everyone's and the settings.

## 4. Services for other tracks (all in the @Global v2 module after R8)

- `DeviceChannelService` (DeviceChannel): `isOnline`, `send(DeviceSendCommand)`, `probe({…, probeKey})`,
  `deviceIdFor`, `screenshotRef`, `commandOutcome`, `wakeWaitingRuns`.
- From WS4 (R3/R4, master `4eebc6cf6`), used as is: `RunEngineService.ensurePanelEmployee(org, userId)`
  (the only place the hidden `browser_panel` employee is made; device journal lines never create it),
  `HoldsService.create({approverIds, selfApprove, supersedesHoldId})`, `decide(…, {forSession:{endsAt}})`,
  `STOP_ALL_EVENT` / `RUN_STOPPED_EVENT` (engine/run-engine.service.ts) and `HOLD_CREATED_EVENT`
  (contracts.ts), which `DeviceEventsListener` listens to.
- `request_browser_task {goal ≤500, startUrl? (https), userId?}` → `{taskId, status:'awaiting_start', expiresAt}`;
  `get_browser_task {taskId}` → `{taskId, status, result, task, commands, steps, holds, screenshotIds}`
  (setup playbooks read `status` and `result`). Guide-only playbooks: `browser_read_page`,
  `browser_highlight` and `browser_hand_over` work on guide-only and own-app sites; acting tools there
  answer `guide_only`.
- `DeviceApprovedStepService.run(ApprovedStepInput)` → `{kind:'ran'|'failed', result}` | `{kind:'rehold', holdId, result}` (§7a).
- `DeviceManageService` (same permissions for web and MCP), `DevicePanelService` (`requestTask`, `getTask`,
  `listTasks`, `stopTask`), `DeviceLookupService` (`start` = make a job, `begin` = the person's Start, `list`,
  `pause`, `resume`, `cancel`), `DeviceScreenshotsService` (`signedUrl`, `read`, `eraseFor`), `DeviceAccessService`.
