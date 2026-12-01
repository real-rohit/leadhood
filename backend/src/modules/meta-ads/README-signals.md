# Meta signals complete (package M0)

Meta is told about every ad lead's progress, with the sale value, on every channel Meta allows.
Spec: `docs/ai/meta-engine-sales-records-2026-11.md` §5.3 job 1. Dry run: `docs/ai/meta-signals-dry-run-stone-expert.md`.

Everything new is behind Conversions API settings (`meta_ads_connections.metadata.capi`), **off by
default**, with web controls (Settings → Meta Ads → Conversions API → "Sales and matching") and MCP
(`update_meta_capi_settings`). With all of them off the events are exactly today's, except HighIntent.

## Meta's rules this code follows (Meta developer docs, read 2026-11-24)

| Rule | Source | What the code does |
|---|---|---|
| `event_time` at most 7 days before the send, every action source; one older event fails the whole request | Server event parameters; CRM integration "backfill up to 7 days" | Send within a minute (realtime) and hourly; older outcomes are never sent, only counted (`too_late`) |
| Business Messaging events: LeadSubmitted, QualifiedLead, Purchase, InitiateCheckout (and others); `ctwa_clid`, page / scoped ids never hashed | Conversions API for Business Messaging | Unchanged names; ids sent raw |
| WhatsApp event without `ctwa_clid`: hashed customer data + `page_id`; matched to an ad interaction of the last 7 days; some countries only; `external_id` not used | Business Messaging | `ctwaHashedFallback` (off) + `ctwaPageId`; only within 7 days of the ad chat (`click_too_old` otherwise); never `external_id` |
| Conversion leads: event after the lead was generated; hashed ph / em / fn / ln may go with `lead_id` | Conversion Leads integration | Stages never before the click; `extraIdentifiers` (off) adds em, fn, ln, external_id, country |
| Same `event_id` + `event_name` inside 48 h is dropped; no way to update or retract a sent event | Deduplication | One stable id per sale (`<channel>:sale:<saleId>`); a later value change or cancel is **not** re-sent (it would count twice); shown as "value changed after it was sent" |
| Event match quality shown for web events only | Best practices | Our own estimate per channel (`matchStrength`), labelled as an estimate |

Physical-store events (62 days) were not used: the same page repeats the 7-day error rule and the path
needs an offline event setup this app does not have. Verify with a real token before relying on it.

## Settings

| Setting | Default | Effect |
|---|---|---|
| `salesLedgerPurchases` | off | Each `sales` row (S1) of an ad lead = one Purchase with its value and currency. A PI sale uses the PI's order milestone (`purchase:<first PI id>`), so a Purchase already sent for that PI is not repeated; the won-stage Purchase already sent counts as the first sale. While on, the won stage and accepted PIs send no Purchase of their own for leads with ledger sales. |
| `saleValueMode` | `exact_and_estimated` | `exact_only` holds estimated sales (`estimated_off`). A sale without an amount never goes (`no_value`); it goes once the amount arrives, if still inside 7 days. |
| `personAttribution` / `personAttributionDays` | off / 90 | A lead without its own click reports with its person's click (rule below). |
| `extraIdentifiers` | off | Lead forms and website: hashed email, first / last name, hashed person id (`sha256(org:lead)`), hashed country (India from the phone only). Chat events never. |
| `ctwaHashedFallback` / `ctwaPageId` | off / empty | WhatsApp ad chats without a click id: hashed phone (+ email, name, country) + Page id. |
| `sendHighIntent` | **off** (was on in code) | Off unless saved on; an org that saved it keeps its value. |

## Person rule (`meta-signals.util.ts` `pickPersonLink`, stored in `meta_signal_attribution`)

1. Only the same person: a lead merged into this one (an attribution with `metadata.mergedIntoLeadId`
   = this lead), an earlier deal in this deal's `previous_lead_id` chain, a lead of the same customer,
   or a lead on the same phone (last 10 digits, a number on at most 5 leads, never one flagged as the
   org's own or a test lead).
2. The click may be at most `personAttributionDays` older than the lead, never in the future; an outcome
   later than that many days after the click is not sent (`click_too_old`).
3. Strongest rule first (merged, previous deal, same customer, same phone), then the newest click.
4. A linked lead sends only its own qualified / visit / sales: never Lead, Disqualified or HighIntent.
   A stage the clicking lead already reported is not sent again (same event id `<channel>:<origin>:<stage>`).
5. A lead with its own sendable click always uses it; an "ad chat, click unknown" lead is never re-linked.

## Ad chats without a click id

Prod (2026-11-24): 333 of 498 click-to-WhatsApp referrals in 90 days came without `ctwa_clid` from
DoubleTick; the raw webhooks show Meta sent none (mostly `wa.me` ad links). `recoverClickIds` fills it
from `whatsapp_webhook_logs` when another payload of the same phone and ad carried it (4 of 333). The rest
get `meta_signal_attribution.kind = click_unknown` and count in the health panel. The DoubleTick
normalizer also reads `referralObject` and Meta's `entry[]` envelope.

## Code

| File | What |
|---|---|
| `meta-signals.util.ts` | Pure rules: person link, sale milestone / hold / time, phone, names, external id, match keys and strength, health grid |
| `meta-capi.util.ts` | Settings, candidates (sales, linked rows, hashed CTWA, audit mode), event builder |
| `meta-capi.service.ts` | `loadRows` (own + linked + hashed clicks, any window), `loadSales`, `evaluate` (shared by send, health, dry run), `record` (sale, origin, event id, match keys) |
| `meta-signal-attribution.service.ts` | `refresh` (links + click unknown), `recoverClickIds`, `forLead`; all in `withOrg` |
| `meta-signal-health.service.ts` | `health`, `forLead`, `catchUp` (dry run first, max 1000 events) |
| Migration 0471 | `meta_signal_attribution` (RLS FORCE) + `meta_capi_events.sale_id / origin_lead_id / event_id / value_standing / match_keys` |

REST (owner / admin / manager read, owner / admin catch-up): `GET capi/health?days`, `GET capi/leads/:leadId`,
`POST capi/catch-up?dryRun`. MCP: `get_meta_signal_health`, `get_lead_meta_signals`, `catch_up_meta_signals`.
Realtime: `sale_recorded` (S1) and other outcome signals queue a send even before a link exists while
`personAttribution` is on.

## Tests

- `meta-signals.util.spec.ts`: one Purchase per sale, PI sale not doubled, value modes, late outcomes,
  person rule, identifier hashing, `ctwa_clid` never hashed, HighIntent default, settings off.
- `meta-signals.db.spec.ts` (`META_SIGNALS_TEST_DATABASE_URL`, migrations 0464 + 0471): fake Graph API;
  Purchase per sale with value, repeat deal reports with the first deal's click, no event for a person
  without a click, late sale counted not sent, value change not re-sent, catch-up dry run sends nothing,
  tenant isolation, settings off = today.
