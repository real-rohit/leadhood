# Meta WhatsApp Cloud API channel for VentaIQ (App Review slice)

## Context
VentaIQ is now a Meta Tech Provider (app `2186641002210322`, Stone Expert portfolio verified, access verification in review). App Review for `whatsapp_business_messaging` + `whatsapp_business_management` needs screencasts of VentaIQ itself doing: Embedded Signup ("Connect WhatsApp"), sending/receiving messages via Cloud API, and creating a template. Today WhatsApp runs only via Evolution (unofficial) and DoubleTick (BSP) — there is no direct Cloud API code. Everything below works in dev mode with Meta's free test number, before App Review.

Goal: add a third WhatsApp provider `meta_cloud` that plugs into the existing pipeline, modelled on DoubleTick (the existing WABA-style provider), so inbox, leads, AI replies work unchanged.

## Design
- New provider value `meta_cloud` on `whatsapp_instances` (varchar column, no enum migration needed).
  - `providerInstanceId` = Meta `phone_number_id` (unique, used for webhook routing).
  - `phoneNumber` = display number; `metadata` = `{ wabaId, businessId, accessToken, tokenType, connectedVia: 'embedded_signup'|'manual' }` (same pattern as DoubleTick `metadata.apiKey`).
- One app-level webhook (configured once in the Meta app dashboard), not per-instance.
- Env: `META_APP_ID`, `META_APP_SECRET`, `META_WA_CONFIG_ID`, `META_WEBHOOK_VERIFY_TOKEN`, `META_GRAPH_VERSION` (default v23.0); frontend `NEXT_PUBLIC_META_APP_ID`, `NEXT_PUBLIC_META_WA_CONFIG_ID`.

## Backend (`backend/src/modules/evolution/`)
1. **`providers/meta-cloud-api.client.ts`** (new): thin Graph client — `sendText`, `sendMedia` (upload bytes to `/{phone_number_id}/media`, then send by media id, since R2 is private), `sendTemplate`, `getMediaUrl`/`downloadMedia`, `listTemplates`/`createTemplate`/`deleteTemplate` (`/{waba_id}/message_templates`), `exchangeCode` (`oauth/access_token`), `subscribeApp`/`unsubscribeApp` (`/{waba_id}/subscribed_apps`), `registerNumber`, `getPhoneNumber`. Mirror error/`handleSkippedSend` conventions of `doubletick-api.client.ts`.
2. ~~`providers/meta-cloud.provider.ts`~~ — dropped: `DoubletickProvider` is a pure pass-through, so callers use `MetaCloudApiClient` directly. Env helpers live in `providers/meta-cloud-env.ts`.
3. **`controllers/meta-cloud-webhooks.controller.ts`** (new, route `webhooks/meta-whatsapp`):
   - GET: `hub.verify_token` === `META_WEBHOOK_VERIFY_TOKEN` → echo challenge (pattern: `modules/messenger/controllers/messenger-webhooks.controller.ts`).
   - POST: verify `X-Hub-Signature-256` with `META_APP_SECRET` over raw body (enable `rawBody: true` in `NestFactory.create` in `src/main.ts`, Fastify supports it); log to `whatsappWebhookLogs`; for each `entry.changes[].value` enqueue `process-meta-cloud-webhook` (messages) or `process-meta-cloud-status-update` (statuses) on the existing `evolution-webhooks` queue with `providerInstanceId = metadata.phone_number_id`, same priorities as DoubleTick.
4. **`normalization/meta-cloud-message.normalizer.ts`** (new): Cloud API message → `NormalizedMessage` (text, image/video/audio/document/sticker with media id, button/interactive replies, `context.id` → `parentMessageId`), `mediaSource: 'meta_cloud'`.
5. **`queues/evolution-webhooks.processor.ts`**: add the two job names next to the DoubleTick branches (line ~98–107); status updates go through `MessageDeliveryStatusService.updateByProviderMessageId`.
6. **`services/media-ingest.service.ts`**: add `'meta_cloud'` to `resolveMediaSource` — fetch media URL by id with the instance token, download, store to R2 (like the `graph` branch).
7. **`queues/outbound-messages.processor.ts`** (~line 404): add `isMetaCloud` beside `isDoubletick`; text/media/template branches call `MetaCloudProvider`; template sends also write `whatsappOutboundTemplateSends`.
8. **`services/whatsapp-instances.service.ts`**:
   - `connectMetaCloudEmbedded({ code, wabaId, phoneNumberId })`: exchange code → token, subscribe app, register number (skip for test number), read display number, create/update instance (`status: CONNECTED`).
   - `connectMetaCloudManual({ wabaId, phoneNumberId, accessToken })` for the Meta test number in dev.
   - delete/disconnect: unsubscribe app + drop token (promised on /data-deletion).
   - templates: extend the existing `getTemplates` path (line ~943) for `meta_cloud`; add `createTemplate`, `deleteTemplate`.
   - Default `followupsEnabled = false` for `meta_cloud` until the 24-hour-window/template follow-up logic is extended (phase 2).
9. **`controllers/whatsapp-instances.controller.ts`**: `POST :org/whatsapp-instances/meta-cloud/embedded-signup`, `POST .../meta-cloud/manual`, `GET/POST/DELETE :id/meta-templates` with the same permission guards as the DoubleTick routes (line ~199).
10. **MCP** (owner rule: every feature on MCP): add `list_meta_templates`, `create_meta_template` in `modules/mcp/mcp-coverage.tools.ts` + executor, same permissions as `list_doubletick_templates`.

## Frontend (`frontend/src/`)
1. **`components/whatsapp/ConnectWhatsAppModal.tsx`**: third option "WhatsApp Cloud API (official)" in the provider `SegmentedControl` (line ~287) → "Connect with Facebook" button: load FB JS SDK, `FB.login({ config_id, response_type: 'code', override_default_response_type: true, extras: { sessionInfoVersion: 3 } })`, capture `WA_EMBEDDED_SIGNUP` `message` event for `waba_id`/`phone_number_id`, POST to the embedded-signup endpoint. Collapsible "Manual (test number)" fields for dev.
2. **`utils/whatsapp-provider-label.ts`**: label `meta_cloud` → "WhatsApp Cloud API".
3. **Templates panel** (new `components/whatsapp/MetaTemplatesModal.tsx`, opened from `WhatsAppInstancesTable.tsx` for `meta_cloud` rows): list with status, create form (name, category, language, body with `{{1}}` vars, optional header/footer), delete.
4. Inbox needs no change: messages arrive through the normal pipeline.

## Out of scope (phase 2, after App Review)
- **60-day client tokens** (Embedded Signup config `969005062314268` comes from Meta's 60-day template): store expiry, warn the workspace admin before it lapses, reconnect flow.
- **Remove the manual connect form** (WABA id / phone number id / token) from `MetaCloudConnectPanel.tsx` once the test-number phase is over — owner decision 2026-10-15: keep it behind the "Connect manually" link until then; clients only use "Continue with Facebook".
Broadcasts, follow-up campaigns and IndiaMART welcome on `meta_cloud` (they branch on `'doubletick'` in ~30 files); token encryption at rest (DoubleTick key is stored the same way today); migrating the live AiSensy number.

## Meta dashboard setup (done in browser, user confirms each)
WhatsApp → API Setup: enable test number, add 2–3 recipient numbers; Configuration: webhook URL `https://<backend>/api/webhooks/meta-whatsapp` + verify token, subscribe `messages`; Facebook Login for Business → Configurations: WhatsApp Embedded Signup → `config_id`; App settings Basic: privacy/terms/data-deletion URLs (live), app domain, icon.

## Verification
- Unit specs: normalizer (text/media/button/context), signature verification (good/bad/missing), outbound branch selection.
- `npx tsc --noEmit` + eslint on backend and frontend.
- Local: `backend-safe-test` launch config + frontend; connect the Meta test number via manual connect; send from inbox → arrives on phone; reply on phone → appears in inbox with delivery ticks (webhook reachable via the deployed backend, or a tunnel locally).
- Embedded Signup with the admin's own account in dev mode; create a template → shows "PENDING" in VentaIQ and WhatsApp Manager.
- Then record the two App Review screencasts.
