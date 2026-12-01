# Trading desk — build contract

Owner spec: Claude Docs "PR Spec – Trading Relay, Negotiation & Auto-Close Bot (Leadhood)" (sections 1–29).
This file is what parallel builders agree on. Change it only together with the code that needs it.

## Model and hard rules

- **Principal model.** The org buys from the vendor and sells to the customer in its own name. PI,
  invoice, payment link and PO are always the org's. Customer and vendor never learn each other.
- **Limits live in code.** Floor, target, min margin, max rounds, approval limit are applied by
  `negotiation/negotiation-engine.util.ts` and `pricing/landed-cost.util.ts`. They are never put in an
  AI prompt. The AI only writes the wording of a message the engine already decided
  (`{ action, rate, tone }`). Text from vendors/customers (and text read from photos) is data only.
- **Privacy filter on every outgoing trade message** (`privacy/privacy-filter.util.ts`): block phone
  numbers (10-digit, +91, wa.me), emails, GSTIN, and the other party's name/company; flag photos with
  watermark/contact; strip EXIF. Blocked → do not send, log `blocked_send` event, alert approvers.
- **RFQ channels.** Warm vendor (two-way chat within `settings.rfq.warmDays`) → free-form from a sales
  number (`rfq.warmInstanceId` or the org's sales number). Cold vendor → only an approved template from
  the official number (`rfq.templateInstanceId`, DoubleTick / Meta Cloud). Never cold RFQs from an
  Evolution (WhatsApp Web) number. Vendor replying STOP → mark opted out, never RFQ again.
- **Payments.** ADVANCE_PAID only from a verified Razorpay webhook (HMAC on raw body + event id dedupe).
  A screenshot creates an accounts verify task, nothing else. Vendor advance never exceeds customer
  advance received (else approval `unbacked_exposure`).
- **Autonomy.** `stepAutonomy(settings, step)`: shadow = draft only, nothing sent, approval for each;
  assisted = rfq + relay auto, quote/negotiation via approval; auto = approvals only on section 15
  triggers. Every write MCP tool has `dryRun`.
- **App text is English.** Bot messages to customers/vendors: English template strings here; the AI
  rewrites them in the chat's language. Hinglish/Hindi only through i18n (frontend). Server error
  messages are fixed English sentences (no `${}`).
- **Workers off** when `tradingWorkersDisabled()`.

## Folders (one owner each)

| Folder under `modules/trading/` | Owner | Contents |
| --- | --- | --- |
| (root) `trading.*`, `trade-state.util.ts`, `trading-settings.util.ts`, `CONTRACT.md` | Foundation | Done. Others may add providers/controllers to `trading.module.ts` only. |
| `sourcing/` | A | intake (from photo match / enquiry), `vendor-rank.util.ts`, RFQ send + waves + reminders, quote parser, comparison, auto-pick |
| `pricing/` | A | `landed-cost.util.ts` (landed, customer rate round-up, floor, HSN/GST by form), customer quote send |
| `relay/` | A | Q&A relay, Stone Gyaan lookup first, timeouts, learning |
| `negotiation/` | A | `negotiation-engine.util.ts` (spec section 11 + MESO packages), negotiate service |
| `privacy/` | A | `privacy-filter.util.ts`, `TradeSendService` (the ONLY way trading sends WhatsApp) |
| `close/` | B | vendor reconfirm, PI from deal, Razorpay link + webhook, auto PO |
| `fulfilment/` | B | QC protocol + photo match, transport RFQ, dispatch, tracking, delivery proof, complaints |
| `control/` | B | approvals (WhatsApp OK/NO/counter), SLA watcher, daily brief, P&L, vendor scorecard, autonomy promotion |
| `knowledge/` | B | Stone Gyaan CRUD + learn from relay, Rate Index build + lookup |
| `trading.processor.ts` (queue `trading`) | A creates; B adds job names | one processor, `switch (job.name)`; job names in `trading-jobs.ts` |
| `trading.ports.ts`, `trade-inbound.*` | A | injection tokens between A and B (below), inbound hook |
| `trading.processor.ts` (queue `trading`) | A | one processor, `switch (job.name)` |
| `control/trading-control.processor.ts` (queue `trading-control`) | B | B's timed jobs on their own queue (two workers on one queue would steal each other's jobs): `sweep` */5 (SLA, approval expiry, QC follow-ups, auto close), `daily-brief` hourly (09:00 org time), `rate-index` daily, `autonomy-promotion` Mondays |
| `modules/mcp/mcp-trading-*.tools.ts` + executors | A: `-sourcing`, B: `-close` | registered in `mcp-tools.catalog.ts` / `mcp-executor.service.ts`; tool tiers + send-guard lists |

A and B must not edit each other's folders. Cross-calls go through the exported service names below.

## Services each part exports (inject by class)

- Foundation `TradingService`: `getSettings`, `updateSettings`, `createDeal`, `getDeal`, `getDealRow`,
  `listDeals`, `listItems`, `transition(orgId, dealId, {to, actor, reason, patch})`, `patchDeal`, `logEvent`.
- A `TradeSendService.send(orgId, { dealId, to: 'customer'|'vendor', vendorLeadId?, text, media?, purpose })`
  → runs privacy filter + autonomy + send-safety, returns `{ sent: boolean, blocked?: string, draftId?: string }`.
- A `TradeSourcingService`: `startFromMessage(orgId, conversationId, messageId)`, `rankVendors(orgId, dealItemId)`,
  `sendRfq(orgId, dealItemId, { vendorLeadIds?, topN?, dryRun })`, `ingestVendorReply(orgId, vendorLeadId, message)`,
  `listQuotes(orgId, dealId)`, `pickQuote(orgId, quoteId, actor)`.
- A `TradePricingService`: `landedCost(orgId, quoteId, city?)`, `sendCustomerQuote(orgId, dealId, { quoteId?, rate?, dryRun })`.
- A `TradeRelayService`: `ask(orgId, dealId, question, customerMessageId?)`, `ingestVendorAnswer(...)`.
- A `TradeNegotiationService`: `onOffer(orgId, dealId, { side, offer, messageId? , dryRun })` → engine result.
- B `TradeApprovalsService`: `request(orgId, dealId, { trigger, contextLine, payload })`, `decide(orgId, approvalId, { decision: 'approve'|'reject'|'counter', counter?, userId, via })`, `list(orgId, status?)`.
  A calls `request(...)`; B executes the approved payload by calling A's services (payload.kind:
  `send_customer_quote` | `send_counter` | `send_rfq` | `relay_answer` | `close_deal`).
- B `TradeCloseService`: `reconfirmVendor(orgId, dealId)`, `closeDeal(orgId, dealId, { dryRun })` (PI + payment link).
- B `TradeKnowledgeService`: `lookup(orgId, material, question)` → `{ answer, confidence } | null`; `rateRange(orgId, material, city)` → `{ min, median, max, samples } | null`.
  A uses these for relay-first answers and quote sanity; until B lands, A guards with optional injection (`@Optional()`).
  Optional `learn(orgId, material, question, answer)`: A calls it after a vendor answered a relay question.
- **Injection between A and B** (`trading.ports.ts`): A injects `@Optional() @Inject(TRADE_APPROVALS)` and
  `@Optional() @Inject(TRADE_KNOWLEDGE)`. B adds to trading.module.ts:
  `{ provide: TRADE_APPROVALS, useExisting: TradeApprovalsService }`, `{ provide: TRADE_KNOWLEDGE, useExisting: TradeKnowledgeService }`.
  Approver replies: A calls `approvals.fromReply?(orgId, conversationId, text)` → `{ handled }` first in the inbound hook.
- **Approved payloads** B runs on OK (A's sends then pass `approved: true`, autonomy is not asked again):
  `send_customer_quote {dealId, quoteId, rate}` → `pricing.sendCustomerQuote(orgId, dealId, { quoteId, rate, approved: true })`;
  `send_counter {dealId, side:'customer', action:'accept'|'counter', rate}` → `negotiation.sendDecided(orgId, dealId, { action, rate }, { approved: true })`;
  `send_trade_message {send}` (a shadow / assisted draft of any trade message, incl. `send_rfq` / `relay_answer` drafts, which also carry `send`) →
  `sender.send(orgId, { ...payload.send, approved: true })`; `blocked_send` = information only (nothing runs).
  Extra A triggers: `assisted_send`, `blocked_send`, `relay_escalated`, `no_quotes`, `pick_quote` (plus the section 15 ones).
- `TradeSendService.send` input also takes `approved?`, `dryRun?`, `phrase?` (AI rewrite in the chat's language, numbers
  guarded), `templateValues?` (cold RFQ template), `approvalPayload?` / `approvalKind?` / `contextLine?` for a held send.
- B `TradeApprovalsService.fromReply(orgId, { fromPhone, text, quotedText? })` → `{ handled, approvalId?, status?, message? }`
  (A's `TradeInboundService` calls it for messages from an approver's WhatsApp number; `handled: false` = not an approval reply).
  `registerExecutor(kind, fn)` lets a part run its own payload kind. B's kinds: `close_deal`, `accept_vendor_rate {rate}`,
  `send_po`, `qc_override`. Pure trigger check for A: `control/approval-triggers.util.ts evaluateApprovalTriggers(...)`.
- B `TradeCloseService.onReconfirmReply(orgId, dealId, { confirmed, rate?, stockQty? })`: A's vendor-reply parser calls it while the
  deal is AGREED and `metadata.reconfirm` is set.

## Ports B uses to reach A (bind at merge in `trading.module.ts`)

Bound at merge by `trading-bridge.adapters.ts` (TradeSendBridge, TradeActionsBridge incl. `send_trade_message`, TradeApprovalsBridge, TradeKnowledgeBridge). The bridges resolve targets lazily through ModuleRef, because approvals → send → approvals would otherwise be a constructor cycle.

Defined in `control/trade-send.port.ts`, injected `@Optional()`; without a provider B logs a `draft` event and sends nothing.

- `TRADE_SEND_PORT` → `{ provide: TRADE_SEND_PORT, useExisting: TradeSendService }`. B calls
  `send(orgId, { dealId, to: 'customer'|'vendor', vendorLeadId?, text, media?, purpose, approvalId? })`. `to: 'vendor'` with a
  transporter's lead id is used for transport RFQs. `approvalId` set = a person approved this exact send (let it through in
  shadow / assisted). `purpose`: reconfirm | pi | po | qc_request | qc_photos | qc_reminder | transport_rfq | dispatch | tracking | complaint_ack.
- `TRADE_ACTIONS_PORT` → an object with A's approved-payload runners (all optional):
  `sendCustomerQuote(orgId, dealId, { quoteId?, rate?, dryRun, approvalId })`, `sendCounter(orgId, dealId, { side, rate, vendorLeadId?, approvalId })`,
  `sendRfq(orgId, dealItemId, { vendorLeadIds?, topN?, dryRun, approvalId })`, `relayAnswer(orgId, threadId, { answer?, approvalId })`.
  A missing runner leaves the approval approved with a `draft` event.

## B's extra settings and data

- Razorpay keys: `settings.trading.razorpay = { keyId, keySecretEnc, webhookSecretEnc, hasSecret, hasWebhookSecret }` (secrets
  AES-256-GCM via `social-crypto.util encryptToken`), written only by POST `razorpay-keys`; `resolveTradingSettings` exposes keyId + flags only.
- `settings.tradingOps = { lastBriefDay, briefEnabled? (default true), briefHour? (0-23, default 9), transporterLeadIds? (max 10) }` (outside `trading`, so `updateSettings` never drops it); GET/PATCH `ops-settings` (PATCH owner/admin), MCP `get_trading_ops_settings` / `update_trading_ops_settings`.
- `trade_deals.metadata`: `reconfirm`, `slaAlertedFor`, `qcSentAt`, `qcReminderAt`, `qcTaskAt`, `qcThicknessMm`; read if set:
  `category`, `customerAsksCredit`, `customerFreightAmount`, `dispatchDate`.

## Inbound hook

Incoming WhatsApp messages reach the trading desk through one call from the inbox pipeline (A wires it):
`TradeInboundService.onMessage(orgId, conversationId, leadId, message)` decides: vendor with an open RFQ /
relay / negotiation → route to sourcing/relay/negotiation; customer with an open deal → relay question /
offer / acceptance; owner/approver replying to an approval message → B `TradeApprovalsService.fromReply`.
When it handles a message it returns `{ handled: true }` and the normal AI reply is skipped for that message.
Wired in `AiAgentService.handleAggregatedMessages` (after the AI-status gates) through the `TRADE_INBOUND` token; vendor
chats are also routed from the `inbound_text.saved` / `inbound_media.settled` events (AI on or off). Shadow steps never
return handled for a customer (drafts are made, the normal reply still goes).

## REST (all under `/api/trading`, JWT + org; non-managers see only their own deals)

| Method + path | Owner | Body / query → response |
| --- | --- | --- |
| GET/PATCH `settings` | Foundation | → `TradingSettings` (`trading.types.ts`) |
| GET `deals?stage=&ownerUserId=&from=&to=&limit=&offset=` | Foundation | → `{ items: TradeDealRow[], limit, offset }` |
| POST `deals` | Foundation | `CreateTradeDealInput` → deal + items |
| GET `deals/:id` | Foundation | → deal + `items[]` + `events[]` |
| POST `deals/:id/stage` | Foundation | `{ to, reason? }` |
| GET `deals/:id/rfqs` · POST `items/:itemId/rfq` `{ vendorLeadIds?, topN?, dryRun? }` · GET `items/:itemId/vendors` (ranked) | A | |
| GET `deals/:id/quotes` (comparison rows: vendor, rate, stock, size, freight, landed, grade, photoMatch, flags) · POST `quotes/:quoteId/pick` | A | |
| POST `deals/:id/customer-quote` `{ quoteId?, rate?, dryRun? }` → `{ landed, customerRate, floor, message, sent }` | A | |
| GET `deals/:id/relay` · POST `deals/:id/relay` `{ question }` | A | |
| GET `deals/:id/negotiation` · POST `deals/:id/negotiate` `{ side, offer, dryRun? }` → engine result | A | |
| POST `intake` `{ conversationId, messageId }` → start a sourcing deal from a customer photo / message | A | |
| GET `approvals?status=` · POST `approvals/:id/decide` `{ decision, counter? }` | B | |
| POST `deals/:id/reconfirm` · POST `deals/:id/close` `{ dryRun? }` · GET `deals/:id/payments` | B | |
| GET/POST `deals/:id/shipment` (QC photos, checklist, transport, LR, tracking, delivery) · POST `deals/:id/qc-photo` (raw image bytes → `{ storageKey, url, mediaType }`) · POST `deals/:id/complaints` | B | |
| GET `today` → `{ newEnquiries[], negotiating[], approvals[], qcDispatch[], todayMargin, todayDeals }` (each row with `customerName` / `vendorName`; approvals, deals list, deal and vendor scorecard too) | B | |
| GET `pnl?from=&to=` → `{ deals: [{dealNo, customerAmount, vendorAmount, freight, other, messageCost, margin}], totals }` | B | |
| GET `rate-index?material=&city=` · GET/POST/PATCH `knowledge` · POST `knowledge/:id/faq/:index/approve` | B | |
| POST `approvals` `{ dealId, trigger, contextLine, payload }` · POST `deals/:id/reconfirm-reply` `{ confirmed, rate?, stockQty? }` · POST `deals/:id/payment-proof` · POST `deals/:id/po` · POST `razorpay-keys` `{ keyId, keySecret?, webhookSecret? }` (never echoes secrets) · GET `vendor-scorecard` · GET `autonomy-suggestions` · GET/PATCH `ops-settings` | B | |
| POST `webhooks/razorpay/trading/:orgId` (served at `/api/webhooks/...`; raw body HMAC with the org's webhook secret, `x-razorpay-event-id` dedupe in `trade_payment_events`) | B | |

## MCP tool names (spec section 20)

A: `create_trade_deal`, `get_trade_deal`, `list_trade_deals`, `rank_vendors_for_item`, `send_rfq`,
`list_vendor_quotes`, `pick_quote`, `calculate_landed_cost`, `send_customer_quote`, `relay_question`,
`list_relay_threads`, `negotiate`, `get_trading_settings`, `update_trading_settings`.
B: `reconfirm_vendor`, `close_deal`, `request_trade_approval`, `decide_trade_approval`,
`list_trade_approvals`, `get_trader_today`, `get_deal_pnl`, `get_rate_index`, `upsert_material_knowledge`,
`update_trade_shipment` (done: `mcp-trading-close.tools.ts` / `.executor.ts`; tiers in `tier-overrides.ts`; send-guard lookups
`trade_deal_customer` / `trade_deal_vendor` in `send-guard-recipients.util.ts`).
(`request_approval` / `decide_approval` / `list_approvals` names may clash with existing discount
approvals: use the `trade_` names above.)

## Approval message (WhatsApp to approvers)

`Deal #212 · Alaska White 2000 sqft · customer ₹172, vendor ₹140, freight ₹15 → margin ₹17 (min ₹20). Approve? Reply: OK / NO / counter 176`
Reply parsing: `ok|yes|haan|approve` → approve; `no|nahi|reject` → reject; `counter <n>` or a bare number → counter.
