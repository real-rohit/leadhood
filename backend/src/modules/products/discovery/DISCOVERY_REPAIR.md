# Discovery data repair (chat brain v3, D0)

Files: `discovery-repair.util.ts` (pure), `discovery-repair.service.ts`, `discovery-repair.controller.ts`
(`/api/products/discovery/repair/*`), `discovery-repair.processor.ts` (queue `discovery-repair`),
MCP `mcp-discovery-repair.*`, web `DiscoveryRepair.tsx` inside the Discovery health card.
Migration 0454: `product_embeddings.content_hash`, table `product_reembed_runs`.

- **Formats.** `formatEmbeddingText` (ai/utils/multimodal-embedding.util.ts): text-only queries get
  `task: search result | query: …`, stored texts get `title: {title|none} | text: …` (Google's
  gemini-embedding-2 guidance). Inputs with an image get no prefix. A caller that passes no
  `inputType` keeps the old query prefix. Product text vectors are documents; searches are queries.
- **Marker.** Every product vector written stores `model` and `model_version = 'f2'`; text vectors
  also a `content_hash` of title + text. Old vectors: `model_version` null.
- **Cutover.** Once an org has a `done` run on `f2`, every vector search ignores text vectors that
  are not `f2` on the current model (image vectors are unaffected: they never had a prefix). Before
  that, old and new text vectors are both used (the panel shows "Old format still used").
- **Triggers.** Edits (web, MCP, catalog sync) re-queue the text vector when name, description,
  category, colour or the feed's category name changes (`searchableInputKey`); price and stock are
  not in the search text. One delayed job per product (`text-<id>`, 20 s), and the worker skips the
  API call when the hash, model and format are unchanged. Restored / reactivated lots are embedded
  again.
- **Dead vectors.** Every search query joins live products of the same org. Vectors of deleted /
  inactive lots are deleted by catalog sync, by the purge action and at the end of a run. Label
  vectors are kept (owner teaching; they cannot be rebuilt without the customer photo).
- **Run.** Dry run first (count, reasons, tokens, USD). Start needs `confirm`. The product list is
  fixed at start; batches of 10 at `perMinute` (default 30, max 120); cursor saved after every
  product; stop / resume; a spend-cap error fails the run (resumable); one active run per org
  (unique index). The run never writes variety profiles (no vision cost outside the estimate).
- **Colour tidy.** Preview, then owner-confirmed: lots changed and the spelling saved in
  `organizations.settings.catalogDataFixes.colourMap`, which catalog sync applies to the feed.
  Blank colours and lots without price are listed only.
