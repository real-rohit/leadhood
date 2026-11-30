# Product truth cards (discovery engine v2, package D1)

One structured, typed record per product. Each fact has a **standing**: from the catalog feed,
read by AI from the photos (with a confidence), or confirmed by a person (who, when). A
person-confirmed value is never overwritten by the AI or the feed.

## Pieces

| File | What |
|---|---|
| `core/database/schema/product_truth.ts`, migration `0457_product_truth_cards.sql` | `product_attribute_defs` (per org / category: key, label, type, allowed values, synonyms, fill, feed key, filter / search / index switches), `product_truth_cards` (status, photo kinds, SQL-filterable `facets` (GIN) / `measures`, `price_amount`, `price_on_request`, `in_stock`, `stock_qty`, `index_line`), `product_truth_values` (value, standing, confidence, AI read, suggestion, review state, who / when), `product_truth_jobs` (runs). RLS on all four |
| `truth-card-presets.ts` | `natural_stone` and `general` presets. Generic code never names stone words |
| `truth-card-values.util.ts` | Allowed-list enforcement, feed parsing (thickness, size, money, price hidden), **standing rules** (`applyIncoming`), card summary, index line, search lines |
| `truth-card-vision.util.ts` | Photo-reader prompt + Gemini response schema (enums = allowed lists), parser, cost estimate |
| `truth-card.service.ts` | Read API, edits, review queue, bulk confirm, settings, attributes |
| `truth-card-extraction.service.ts` | Runs: estimate, dry run, start, pause / resume / cancel; budget; resumable (`pending` on the row) |
| `truth-card.controller.ts` | REST `/products/truth-cards/*` |
| `cli/run-sample.ts` | Local-only development sample + review table |
| `mcp/mcp-truth-card.tools.ts` / `.executor.ts` | 15 MCP tools |

## Rules

- Owner / admin confirm (open owner question 10); anyone else's correction is a suggestion in the
  review queue.
- AI-read values below `reviewBelow` (default 0.70) go to review. A confident AI read that differs
  from the feed goes to review as a conflict; the feed value stays. A dismissed suggestion is not
  raised again.
- Only confirmed, feed, or confident AI values count for filters, the index line and search text.
- Settings: `organizations.settings.truthCards` (off by default), edited on the web page.
- The photo model is the truth-card setting, else the org's photo-reading model.

## For other packages (D3, D4, D5)

- `TruthCardService.getCard(org, productId)`: full card.
- `TruthCardService.compactLine(org, productId)` / `getIndex(org)`: one line per lot
  (name | family | colour | pattern | thickness | price | stock).
- `TruthCardService.filterProducts(org, { facets, priceMax, inStock, measures, ... })`: hard
  filters in SQL. Read through the service: RLS is forced on these tables.
- `TruthCardService.searchFactsFor(org, productId)` → pass as the 5th argument of
  `buildProductSearchText` (product-profile.util.ts). `null` keeps the old text.
  **Not wired yet**: the call site is D0's `ProductEmbeddingService.searchTextFor` (used by both `upsertTextVector` and the re-embed plan's content hash); the planner wires it at merge.

## Checks

`npx jest src/modules/products/truth-card src/modules/products/product-profile.util.spec.ts`
(the DB spec needs `TRUTH_TEST_DATABASE_URL` = the local DB with migration 0457).
