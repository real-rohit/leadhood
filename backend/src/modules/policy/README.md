# Policy store, gate and negotiation engine (chat brain v3, package P3)

Governed limits enforced in code (docs/ai/continuous-learning-memory-architecture-2026-11.md §2.6, §12.1;
docs/ai/top-seller-agent-deep-dive-2026-11.md §4.3). **Code decides the number, the model says it, the gate checks.**
Nothing here is called by today's reply path: brain v3 (P4) calls it through `contracts.ts`.

## Store

- `policies`: one row per org + kind + scope (migration 0449). Scope: product id, product family (category slug),
  customer type (segment slug); all empty = the whole business. `active_version_id` points at the live version.
- `policy_versions`: every change is a new row (value, note, author id, author kind web / mcp / import, time).
  A trigger refuses UPDATE; history is never edited. An unchanged save writes nothing.
- Kinds and values (`policy-values.util.ts` validates them; bad input throws a fixed English sentence):

| Kind | Value |
|---|---|
| `discount_limit` | `{ maxPercent }` 0–90 |
| `price_floor` | `{ minPrice, maxPercentBelowList, unit }` floor = the higher of the two |
| `concession_schedule` | `{ steps: [0, 35, 65, 100], fullLimitNeedsTrade }` share of the limit per ask |
| `handover_conditions` | `{ pushesPastLimit: 2, belowFloorAsk: true }` |
| `promises_not_allowed`, `data_not_shared` | `{ items: string[] }` (add up across scopes) |

- Read path (`policy-resolve.util.ts`): narrowest matching active policy (product 8 > family 4 > customer type 2 >
  business 0; parts add) → else today's `negotiation_rules.max_discount_percent` / active `pricing_rules`
  `minimum_price_floor` rows (**legacy**, read only) → else defaults (0 % discount). The old tables are never written.
- Import: `POST /api/policy/import-legacy` / MCP `import_sales_limits` copies the legacy values in as version 1
  (author `import`), skipping anything already saved.
- Permissions: owner / admin write; manager reads; agents get 403 (REST and MCP alike). Every query has the org id;
  a product scope must be one of the org's own products.

## Negotiation engine (`negotiation-engine.ts`, pure)

`decideNextOffer(terms, history, ask)` → `hold` / `offer` / `accept` / `hand_over`, with the price, % off, lowest
allowed (= max(floor, list × (1 − limit)), rounded up), ask number, pushes past the limit, `needsTrade` and a reason.

- First ask: no discount (step 0). Then measured steps; never back above an earlier offer.
- Full limit only for something in return (`fullLimitNeedsTrade`); otherwise the AI holds and asks for a trade.
- An ask past the limit holds the first time; the second time (`pushesPastLimit`) → hand over. A named price below
  the floor → hand over at once. Limit 0 %: every discount ask is past the limit.
- `previewNegotiation` plays a short chat for the settings preview; `buildHandoverSummary` writes the three lines
  (offered, wants, gap).

## Gate (`PolicyGateService`, implements `PolicyGate` in `contracts.ts`)

- `snapshot(org, scope)`: effective values, where each came from, and a prompt summary for the model.
- `nextOffer(...)`: the engine on the effective policy; history from the caller or from the ledger (this lead's
  `offer` / `counter_offer` events, same product). Writes `counter_offer`, then `offer` or `handoff`
  (`payload.source = 'policy'`), deduped per turn id. `record: false` for previews.
- `checkReply(...)`: every price in the reply against each product's lowest allowed (no customer-figure exemption;
  with one product in play, also unnamed figures ≥ 50 % of list), "N% discount" above the limit, promises not
  allowed, data not shared. `enforce` → `verdict: 'block'`; `shadow` → hits only. Each hit is a `guard_hit` event.
- `checkOffer(...)`: one price against the lowest allowed for that product scope.
- Ledger writes go through `LedgerService.append`; new types are stored only while the org's ledger is on. With the
  ledger off the gate still decides, but has no deal memory: the caller must pass `history`.

## Surfaces

- REST `api/policy`: `GET /`, `GET /:id/versions`, `PUT /negotiation`, `PUT /`, `POST /:id/deactivate`,
  `POST /import-legacy`, `POST /preview`.
- MCP (`mcp/mcp-policy.tools.ts`): `get_sales_limits`, `update_sales_limits`, `set_sales_policy`,
  `switch_off_sales_policy`, `get_sales_policy_history`, `preview_negotiation`, `import_sales_limits`.
- Web: Settings → AI → Negotiation → "Sales limits for the new chat brain" (`SalesLimitsCard.tsx`), with the
  "customer asks → AI offers" preview.

## Tests

`negotiation-engine.spec.ts` (engine, preview, summary), `policy-store.util.spec.ts` (values, scopes, legacy
fallback, reply check, old path unchanged), `policy.db.spec.ts` (versions, trigger, import, tenant isolation,
roles, ledger events, ledger off). The DB spec needs `POLICY_TEST_DATABASE_URL` (local DB with 0448 + 0449).
