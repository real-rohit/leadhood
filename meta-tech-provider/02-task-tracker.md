# Task tracker — Meta Cloud API channel

**Resume here.** Read `00-context-and-decisions.md` (why / Meta state) and `01-plan.md` (what to build), then continue from the first unchecked box. Update this file after every finished step.

## Where the code lives
- Git worktree: `/Users/harshitchoudhary/Desktop/ventaiq-meta-cloud`, branch **`feat/meta-cloud-whatsapp`** (based on origin/master 466f9b61a).
- The main checkout (`~/Desktop/AI CRM Workspace`) has other people's uncommitted work — **do not build there, do not switch its branch**.
- `backend/node_modules` and `frontend/node_modules` in the worktree are symlinks to the main checkout (don't commit them).
- Local preview from a worktree: compile backend with `npx tsc -p tsconfig.json --outDir ./dist-tmp`, run with `node --env-file=<main>/backend/.env`, `DISABLE_BACKGROUND_WORKERS=true`; frontend needs `next dev --webpack`.

## Status legend
`[ ]` todo · `[~]` in progress · `[x]` done · `[!]` blocked (say why)

## Backend
- [x] `providers/meta-cloud-env.ts` — env helpers (`META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `META_GRAPH_VERSION`, `DISABLE_META_CLOUD_API`)
- [x] `providers/meta-cloud-api.client.ts` — send text/media/template, upload/download media, templates list/create/delete, code exchange, subscribe/unsubscribe app, register number, get phone number
- [x] `src/main.ts` — enable raw body for signature checks
- [x] `controllers/meta-cloud-webhooks.controller.ts` — GET verify, POST signature check + log + enqueue
- [x] `normalization/meta-cloud-message.normalizer.ts` + spec (+ `utils/meta-cloud-signature.util.ts` + spec)
- [x] `queues/evolution-webhooks.processor.ts` — `process-meta-cloud-webhook` / `process-meta-cloud-status-update`
- [x] `services/media-ingest.service.ts` — `meta_cloud` media source
- [x] `queues/outbound-messages.processor.ts` — `meta_cloud` text / media / template branches
- [x] `services/whatsapp-instances.service.ts` — embedded-signup connect, manual connect, disconnect (unsubscribe + drop token), templates
- [x] `controllers/whatsapp-instances.controller.ts` — routes: `POST meta-cloud/embedded-signup`, `POST meta-cloud/manual`, `GET/POST :id/meta-templates`, `DELETE :id/meta-templates/:name` (agents blocked)
- [x] `evolution.module.ts` — register client + controller
- [x] MCP: `list_meta_templates`, `create_meta_template`, `delete_meta_template` (confirm=true)
- [x] backend `tsc --noEmit` clean, eslint clean on new files, jest `src/modules/evolution` + MCP catalog: 18 suites / 100 tests green

## Frontend
- [x] `ConnectWhatsAppModal.tsx` — "WhatsApp Cloud API" option → new `MetaCloudConnectPanel.tsx` (FB SDK Embedded Signup + manual test-number form)
- [x] `utils/whatsapp-provider-label.ts` — `meta_cloud` label
- [x] `MetaTemplatesModal.tsx` (list + status, create with variable examples, delete) + "Templates" button on `meta_cloud` rows in `WhatsAppInstancesTable.tsx`
- [x] frontend `tsc --noEmit` clean; eslint clean on new files (the 1 error + 1 warning left in `ConnectWhatsAppModal.tsx` are on old pairing-code lines)

## Meta dashboard (owner confirms each step)
- [ ] WhatsApp → API Setup: test number on, 2–3 recipient numbers added
- [ ] Webhook: `https://<backend>/api/webhooks/meta-whatsapp` + verify token, subscribe `messages`
- [x] Facebook Login for Business → Configuration (WhatsApp Embedded Signup) → **config_id `969005062314268`** (from Meta template "WhatsApp Embedded Signup Configuration With 60 Expiration Token")
- [ ] App settings → Basic: privacy / terms / data-deletion URLs, app domain, icon, category
- [ ] Env vars set on prod (Coolify) — backend `META_*`, frontend `NEXT_PUBLIC_META_APP_ID`, `NEXT_PUBLIC_META_WA_CONFIG_ID`

## Verify + ship
- [ ] Local: manual-connect test number → send from inbox → arrives → reply shows in inbox with ticks
- [ ] Embedded Signup with the admin's own account (dev mode)
- [ ] Create template → PENDING in VentaIQ and WhatsApp Manager
- [x] Merged to master `45404013f` — live on prod 2026-10-15 11:57 UTC (verify GET 403, unsigned POST 401 until META_* env is set)
- [ ] Record 2 App Review screencasts, submit App Review

## Log
- 2026-10-15 — worktree + branch created; planning folder added; env helpers + Graph client written.
- 2026-10-15 — webhook controller (signature check, app-level route `/api/webhooks/meta-whatsapp`), normalizer, processor jobs (+ boot replay of `meta_cloud_event` logs), media ingest by media id, outbound text/media/template, module wiring. Backend tsc clean.
  - Note: outbound media from our R2 is uploaded to Meta as bytes (`/{phone_number_id}/media`), not sent as a link (R2 is private).
  - Note: template send id now also read via `extractProviderMessageId` (Cloud API returns `messages[0].id`).
- 2026-10-15 — instances service: embedded-signup + manual connect (exchange code → subscribe app → register number → save `meta_cloud` row, `followupsEnabled=false`), delete unsubscribes app, Meta template list/create/delete; `getTemplatesForInstance` returns APPROVED Meta templates for existing pickers. Added `isWabaProvider()` so Meta numbers skip every Evolution call (QR/status/delete/mark-read).
  - Security: `getInstances` now strips `metadata.accessToken` for `meta_cloud` rows (DoubleTick `apiKey` is still returned to the browser as before — existing behaviour, flag for phase 2).
  - Not on MCP on purpose: Embedded Signup (needs the browser popup) and manual connect (would pass a business token through chat).
- 2026-10-15 — frontend done. Frontend env is **build-time** (Next `NEXT_PUBLIC_*`): `NEXT_PUBLIC_META_APP_ID`, `NEXT_PUBLIC_META_WA_CONFIG_ID` (optional `NEXT_PUBLIC_META_GRAPH_VERSION`) must be set in Coolify *before* the frontend build. Without them the panel shows only the manual form.
- 2026-10-15 — local check (worktree build, local DB): webhook GET verify 200/403, signed POST 200 + `meta_cloud_event` log row, unsigned / bad signature 401. UI: Connect modal shows "WhatsApp Cloud API (official)" (provider switch now vertical — 3 options overflowed), notice + manual form when `NEXT_PUBLIC_META_*` missing; manual connect with fake values → Meta error shown ("Invalid OAuth access token"), nothing saved. End-to-end messaging still needs the deployed webhook + Meta test number.
- 2026-10-15 — owner feedback: keep provider switch horizontal on desktop. Now horizontal ≥36em (modal size `lg` so 3 labels fit), vertical on phones. Checked at 1280px and 375px, no overflow.
- 2026-10-15 — owner: keep manual connect behind the link for now, remove after App Review (added to phase 2 in `01-plan.md`).
- 2026-10-15 — merged to master 45404013f (built in the worktree on top of origin/master; main checkout untouched). Prod API host is **api.ventaiq.in** → webhook URL `https://api.ventaiq.in/api/webhooks/meta-whatsapp`.
- 2026-10-15 — Embedded Signup config created: `969005062314268`. Custom config only offers the "General" login variation for this app, so it came from Meta's template → **client tokens expire after 60 days**. Do NOT use the config's Edit page: it shows only "General" as login variation and saving could switch it. Phase 2: track token expiry (`metadata.tokenExpiresAt`), warn admins ~7 days before, and reconnect (Embedded Signup again updates the same row).
- 2026-10-15 — owner: implement the latest Embedded Signup properly. Code moved to **v4** per docs (extras `{ setup: {} }` only, all FINISH* events, CANCEL with error/current_step, 10 s guard for the 30 s code, saves `business_id`). Blocker for a proper v4 config: WhatsApp product not activated on the app (owner must accept terms in Use cases → Customize → Tools). Then: create custom config (WhatsApp Embedded Signup variation, products, token expiry Never if offered) → replace `NEXT_PUBLIC_META_WA_CONFIG_ID`, delete template config `969005062314268`.
- 2026-10-15 — owner accepted WhatsApp terms (Use cases → Customize → Tools → Continue): WhatsApp product now active (test number, templates, phone numbers, webhooks visible). Custom config wizard **still offers only "General"** login variation — cancelled, nothing created. Likely unlocks after access verification / App Review (not confirmed by docs). For now keep using template config `969005062314268` (a Meta-documented route; the v4 code works with it). Retry custom config (WhatsApp Embedded Signup + products + non-expiring token) after access verification is approved.
- 2026-10-23 — access verification still "In review" (6 business days). Opened Meta Direct Support case **#28939363879058706** (Dev: Onboarding → Onboarding Status Pending) from the Stone Expert portfolio. Support contact email set (@shreeramexpo.in) and WhatsApp case notifications on for owner's number ending 8266. Check replies at business.facebook.com/direct-support/?business_id=111429131792519.
- 2026-10-24 — access verification still "In review". Both support cases closed: #29408206568869548 (23 Oct 1:27 PM) got only a generic **Meta AI Agent** reply (check App Review docs / community forum) and was closed; #28939363879058706 closed with no reply (likely duplicate). Cases can't be reopened. Next: Agent Connect (human chat) on the Direct Support page, or keep waiting.
- 2026-11-11 — phase 2 ("Broadcasts, follow-up campaigns and IndiaMART welcome on meta_cloud") built on branch `feat/meta360-c6-cloudapi`: see "C6 notes" in `meta-360/PLAN.md`. Still open from phase 2: token encryption at rest, removing the manual connect form, migrating the live AiSensy number.
