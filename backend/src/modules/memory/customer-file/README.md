# Customer file, buyer-mind state, deal memory (chat brain v3, package P5)

Design: `docs/ai/top-seller-agent-deep-dive-2026-11.md` §2.1–2.9, `docs/ai/continuous-learning-memory-architecture-2026-11.md` §2.3, §2.5.
Switch: `organizations.settings.memory.customerFile` (default **off**, web control in Settings → AI memory, MCP `update_memory_settings`). Needs the `agentMemoryV2` module on.

## For brain v3 (P4)

`CustomerFileService` (exported by `MemoryModule`) implements `CustomerFileProvider` from `customer-file.contracts.ts`:

```ts
getForPrompt(orgId, leadId, tokenBudget = 500) → { text, factIds, dealItemIds, tokens, buyerMindVersion, empty? }
markUsed(orgId, leadId, factIds) → number   // call once the reply that used the file was sent
```

- `getForPrompt` never calls a model and never throws; it returns `text: ''` with `empty: 'off' | 'no_lead' | 'nothing_known'`.
- `text` is wrapped in `<customer_file>…</customer_file>`; stored text cannot open or close the tag. Lines carry their standing ("customer said", "guess", "checked"); guesses guide questions, never claims.
- Budget cut order: name → buyer's mind ("Last state") → deal so far → promises → objections → who they are → project → taste → shown → state → personal → other. A line that does not fit is dropped whole; only ids of lines that made it in are returned.
- `markUsed` counts only live facts of that lead in that org.

## Parts

| Part | File | Notes |
|---|---|---|
| Fact class, review date, section | migration 0451 (`memory_facts.fact_class`, `review_at`, `topic`) | Class from provenance: owner / staff / system → verified, customer → stated, AI → inferred. Customer text is capped at stated. |
| Customer-text guard | `MemoryStoreService.add` → `provenanceAllowedInScope` | Customer text can only be written to `lead` scope, vendor text only to `vendor` scope (MINJA guard). |
| Buyer's mind | `buyer-mind.service.ts`, `buyer-mind.util.ts`, table `lead_buyer_states` | Run by `MemorySchedulerService` for chats quiet ≥ 15 min (last 3 days), 5 per tick, one call each (operation `memory_buyer_mind`, cost in `ai_usage_logs`, tokens + model on the row). Never in the customer turn. Standing rules: confirmed is never changed by the job; a guess never overwrites what the customer said; values marked wrong never come back. |
| Deal memory | `deal-memory.service.ts`, `deal-memory.util.ts` | Built on read from ledger events whose payload carries `dealKind` (`DealLedgerPayload`), sent proformas and follow-ups. `strict` (last price per product, open promises, max discount) is for the policy gate; `contradictsLastPrice()` helps it. |
| Relationship memory | `ingest/extract.ts` | Lead extraction returns `topic` (incl. `relationship`) and slots `relationship.*`. |
| Business facts | `business-facts.util.ts`, `CustomerFileService.importBusinessFacts` | Owner / admin only. Keys → slots `business.<key>`; re-import supersedes. `needs_owner_check` skipped unless asked. Prices / freight / dispatch / offers get a 90-day review date. Local: `node scripts/memory/import-business-facts.mjs`; prod: MCP `import_business_facts` (dry run first). |
| Org-wide meaning search | `MemoryStoreService.nearestInOrg` | Orders by `embedding::halfvec(3072)` so the HNSW index (0451) can serve it, with `hnsw.iterative_scan = relaxed_order`. |

## Surfaces

- REST: `GET /memory/customer-file/:leadId`, `POST …/facts`, `PATCH …/facts/:factId` (edit / confirm / wrong), `PATCH …/buyer-mind`, `POST …/buyer-mind/refresh`, `POST /memory/business-facts/import`. Permissions = `MemoryService.assertScope` (owner / admin / org-wide roles, or the assigned member).
- MCP (`mcp-customer-file.tools.ts`): `get_customer_file`, `correct_customer_file_fact`, `add_customer_file_fact`, `correct_buyer_mind`, `refresh_buyer_mind`, `import_business_facts`.
- Web: `components/leads/CustomerFilePanel.tsx` on the lead page and in the inbox side panel. Phone: `features/inbox/widgets/customer_file_sheet.dart` from the chat menu.

## Tests

`customer-file.units.spec.ts` (pure) and `customer-file.db.spec.ts` (needs `MEMORY_TEST_DATABASE_URL` with 0360–0365, 0448, 0451): budget cut, standing, customer text cannot write business scope, tenant isolation, `used_count`, flag off, buyer-mind run, deal memory, business-facts import.
