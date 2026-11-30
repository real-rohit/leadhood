# Product search engine v2 (chat brain v3, package D3)

Text requests to product search, behind a per-org setting (`organizations.settings.discoveryV2`,
off by default). The old engine stays the default and the fallback. Generic: attribute keys and values
come from the org's truth-card definitions (D1); no industry words in code.

## Flow (`DiscoveryV2Service.search`)

1. **Requirement** (`requirement.util.ts`, pure): search-tool arguments, the customer's latest and
   earlier messages, buyer-mind values (P5) and lead-memory hints, photo attributes (D4). Every allowed
   value and synonym of a select / multi attribute, and every number attribute with a unit ("18 mm"),
   becomes a constraint: must / nice, said / inferred. A newer value replaces an older one; a guess never
   replaces what was said. A product named now makes its own facts decide type / colour / category (those
   words turn nice); numbers said now stay must. A short query word nothing knows ("Labradorite",
   "Blue Dot") is a `term` must: the lot must be that thing.
2. **Stock check first**: `CatalogKnowledgeLookupService.lookup` (D2). A known not-stocked name returns
   `not_stocked` with D2's sentence parts and only approved substitutes; aliases become name constraints.
3. **Hard filters in SQL** (`discovery-v2.repository.ts`) on `product_truth_cards` facets / measures /
   price / stock, in a transaction that sets `app.current_org_id` (RLS) plus `organization_id` filters.
   Nothing passes → `nothing_fits` with the blocking must-haves and the two cheapest relaxations
   (`countWithout`) as one question. Never relaxed silently. Price-on-request lots with a budget only
   when `priceOnRequestWithBudget` (owner question 9; default no).
4. **Candidates** in the filtered set: name / alias / typo-tolerant term match, meaning search
   (`ProductEmbeddingService.searchSimilarByText`, D0 query format), photo similarity (D4's
   `PhotoDiscoveryInput`).
5. **Rerank** ≤ 20 (`rerankers.ts`): `gemini_decision` (Decisions API, one call, a choice per lot),
   `claude` (strict tool), `rules` (facts only). Every model verdict passes `guardVerdict`: a model never
   calls a lot "fits" when its card shows a must-have not met. Below `minConfidence` = nothing fits.
6. **Honest order** (`honestOrder`): verdict, then recorded must-haves, then confidence; pinned /
   preferred / promoted lots only break ties.
7. **Result contract** (`DiscoveryV2Result`): `answerType` exact_match / fits_with_difference /
   nothing_fits / not_stocked, ≤ `maxLots` lots with attributes, price, stock and their own photos
   (`productId` + `productName` on every photo), guidance for the reply model, and a full trace.

## Wiring

- `search_products` (`ai/services/orchestration-v2/tool-handlers/search-products.handler.ts`) asks
  `discoveryV2Port` (registered by `DiscoveryV2Module` on start). Setting off, module not loaded, or a
  photo with no search words (until D4) → old engine, unchanged. v2 error → old engine when
  `fallBackToOldEngine`. With v2 the tool result has `engine: 'v2'`, `answerType`, `requirement`,
  products with `verdict` / `difference` / `attributes`, and `searchProductImages` only of those lots
  (empty for nothing fits, so earlier photos are not attached).
- Photos until D4: `photoFromOldMatcher` reads the old matcher through `PhotoDiscoveryInput`; D4
  replaces it by passing `photo` in `DiscoveryV2Input`.
- Catalog index: `CatalogIndexService.getForPrompt(org)` (`CatalogIndexProvider`) — `<catalog_index>`
  text, one line per live lot (D1 index line, or name | category | price), version hash for prompt
  caching, size cap; over the cap = no index (never a half catalog).
- REST `/products/discovery-v2/{settings,test,catalog-index}`; MCP `get_ / update_product_search_v2_settings`,
  `test_product_search_v2`, `get_product_catalog_index`. Settings change: owner / admin / Manage settings.
- Test set (D6): engines `v2-gemini`, `v2-claude`, `v2-rules` register with `DiscoveryEngineRegistry`.

## Checks

`npx jest src/modules/products/discovery-v2` (units); the DB spec needs
`DISCOVERY_V2_TEST_DATABASE_URL` (local DB with 0455 + 0457). No migration: settings live in
`organizations.settings`.
