# Catalog knowledge (chat brain v3, package D2)

Generic per-business knowledge about the catalog, with owner approval. Nothing here is about one
industry; stone is only the first seed (`scripts/ai-eval/seed/stone-expert/catalog-knowledge/`).

| Table (migration 0455) | What |
|---|---|
| `catalog_knowledge_entries` | A name customers ask for that the business does not stock: what it is, answer mode (`do_not_have` default, `do_not_have_offer_substitute`, `can_source`), approved substitute products or a described substitute, the stated difference |
| `catalog_knowledge_aliases` | Another name or spelling → a product, a variety, a category or a not-stocked entry; form (spelling, hinglish, sound_alike, trade_name, other) |
| `catalog_fit_rules` | Product kind × use → suits / suits_with_care / not_suited, thickness note, notes |
| `catalog_knowledge_audit` | Every create / update / approve / reject / delete with before and after |

Every row has a standing (`draft` / `approved` / `rejected`), a source (`seed` / `learned` / `person`)
and who approved it. RLS on all four tables (`app.current_org_id`, set by the repository in every
transaction) plus an org filter in every query.

## For other packages (D3 engine v2, P4 brain v3)

```ts
const r = await catalogKnowledgeLookup.lookup(orgId, customerText);
// r.kind: 'not_stocked' | 'alias' | 'none'
// r.notStocked[i].parts: statement ("We do not have Kota."), whatItIs, effectiveMode,
//   substitute { products, description, difference, sentence } | null, sourcing | null, rules[]
// r.aliases[i].means: { label, productIds, products, varietyKey, categoryId }
const rules = await catalogKnowledgeLookup.fitRules(orgId); // approved fit rules
```

- Deterministic: exact, normalised (doubled letters, Hinglish spellings like ph/f, kh/k, w/v, ee/i,
  spaces) and sound-alike (same consonant skeleton, same first letter, ≥ 3 consonants, lengths within
  2) — `catalog-knowledge-match.util.ts`. No vectors.
- Only approved rows: the index query asks for `status = 'approved'`, and the lookup filters again.
  `includeDrafts` exists for the owner's "test a phrase" preview only and is labelled in the result.
- A substitute is in the parts only in the substitute mode with a live approved substitute; otherwise
  the mode falls back to `do_not_have`. "We do not have X" is always first.
- Cached per org for 60 s; any write in this process clears the org's cache.

## Who can do what

Read: `read_products`. Draft / edit: `manage_products`. Approve / reject, delete an approved row:
owner or admin. An edit of an approved row by someone else sends it back to draft. Same rules over
MCP (`mcp-catalog-knowledge.tools.ts`, 8 tools).

## Keeping it current

`CatalogKnowledgeRefreshService` turns names asked by 2+ customers or 3+ times in 30 days
(`product_demand_misses`, minus ignored) into draft entries, every 6 hours (off under
`DISABLE_BACKGROUND_WORKERS` and in tests) and on demand (`POST /catalog-knowledge/draft-from-misses`,
MCP `draft_catalog_knowledge_from_misses`). A name that already has an entry or alias in any standing,
rejected included, is never drafted again. No AI cost.

## Screens

Web: `/dashboard/products/catalog-knowledge` (tabs: not stocked, other names, fit rules, test a
phrase), a count and badges on `/dashboard/products/missing-demand`. Mobile: Products → check-list
button (owner / admin): approve or reject drafts.
