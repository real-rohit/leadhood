# Agent memory + agent-led onboarding: plan

Date: 2026-11-11. Branch `feat/agent-memory-onboarding`. Status: for owner review, nothing built.
Method: code reading and web research only (no compile, no tests run).

## 1. What exists today

### Onboarding

| Part | Where | How it works |
|---|---|---|
| Steps | `backend/src/modules/onboarding/onboarding.service.ts` (`getStatus`) | A flat checklist, not a wizard. Owner/admin: `mcp_connected` (optional), `company_profile`, `whatsapp_connected`, `ai_key` (these three are `ORG_REQUIRED`), 11 setup sections from `onboarding-sections.ts`, `social`. Agents: 6 tour steps. |
| State | `organizations.settings.onboarding` (`completedAt`, `skippedAt`, `dismissedSteps`), per-user state on the membership | "Done" is derived from real data on every call (about 20 count queries). There is no draft, no current step, no history. |
| Web | `frontend/src/app/dashboard/onboarding/page.tsx` | Cards. Company name + timezone form, WhatsApp connect, AI key, then setup cards with a copy-prompt for the owner's own AI (MCP) and an "open page" link. |
| Phone | `mobile/lib/features/onboarding/org_onboarding_screen.dart` | Same steps (97969583f): paste Gemini/Claude key, company form, WhatsApp, "Not needed" on web-only cards. |
| Helpers | `backend/src/modules/browser-agent/playbooks` (f997a882f), `browser_playbook_runs` (0312) | Playbooks with done-checks (`evolution_qr`, `gemini_key`, `team_members`, …). "Do it with VentaIQ Agent" buttons; resumable; every step runs its MCP tool as the caller through the v2 gate. |
| MCP | `mcp-onboarding.tools.ts`, `mcp-playbooks.tools.ts`, hints for `/dashboard/onboarding` | WhatsApp connect tools, playbook tools, 3 hints. |

How the agent takes part: only through playbooks (button-driven) and through the owner's outside AI with pasted prompts. The in-app AI Agent (`assistant-agent.service.ts`) has no onboarding context and no onboarding tools.

Going back or editing today: no natural-language path. Edits happen on the Settings pages. `POST onboarding/steps/:id/complete` on an org step only adds it to `dismissedSteps`; there is no un-dismiss, no undo, and nothing remembers what the owner said.

### Memory (three separate stores, none with semantic recall)

| Store | Used by | Shape | Limits |
|---|---|---|---|
| `assistant_memory_items` + `assistant_memories` (`assistant-memory.service.ts`) | AI Agent per member | Items by kind (rule, preference, customer, promise, habit), pin, used count, soft delete 7 days, daily summary fold (≤1,200 chars) | Caps 15 rules / 100 customers / 40 others. Whole list goes into the prompt, sorted by pin and last use. No embeddings, no validity dates, exact-text dedupe only. |
| `ai_employee_memory` + versions (`ai-employees/memory/memory.service.ts`, a27bb94bd) | AI Employees v2 | Layers job / role / person / lead / summary, provenance, `trusted` flag, versions | Latest 60 rows under a token cap. Untrusted rows are wrapped as data. No search. |
| `leads.ai_memory`, lead facts, `lead_field_values` | Customer reply AI (Palak) | Extracted fields per lead | Slot values only; a changed fact overwrites (826eb0003 now protects form/person values). |

Good parts to keep: provenance + trust ("Rule of Two"), versions, `[used: M2]` marking, contact scrubbing, erasure (`erasure.service.ts`), MCP tools (`add_agent_memory`, …), Brain page.

## 2. Market research

| Framework | Memory model | Write path | Read path | Time | Stack / licence | Fit for us |
|---|---|---|---|---|---|---|
| **Mem0** | Facts per user/agent/run; optional graph | LLM extracts facts, compares with similar old ones, decides ADD / UPDATE / DELETE / NONE | Vector search (+ rerank, graph) | History log, no validity window | Apache-2.0. TS SDK (`mem0ai`) with pgvector since Mar 2026; defaults OpenAI + SQLite history; graph mainly Python + Neo4j; best scores are the paid platform | Best write-path idea. SDK does not know our spend caps, trust rules or Haiku/Gemini routing. |
| **Letta (MemGPT)** | Core blocks (always in prompt), recall (chat history), archival (indexed) | Agent edits its own blocks; sleep-time agent rewrites memory in the background | Blocks always in context + search tools | None built in | Apache-2.0 server (Python), TS client only | Take: core blocks + sleep-time consolidation. Do not run a second agent server. |
| **Zep / Graphiti** | Temporal knowledge graph: episodes → entities → fact edges | LLM entity + edge extraction per episode; contradictions invalidate the old edge, never delete | Hybrid: embeddings + BM25 + graph hops, no LLM at read time | Bi-temporal (when true, when learned) | Graphiti Apache-2.0, Python only, needs Neo4j / FalkorDB / Neptune. Zep cloud is paid | Best time model. Needs a new database and Python service on a 2-CPU prod box: no. |
| **LangMem / LangGraph store** | Semantic / episodic / procedural primitives | Hot-path tools or background manager; prompt optimiser for procedural | Store search by namespace | None | MIT, tied to LangGraph | Take the three-type vocabulary only. |
| **Cognee** | Graph + vectors from an extract-cognify-load pipeline | Ontology-driven | Graph + vector | Partial | Apache-2.0, Python | Document-knowledge oriented; we already have knowledge sources. |
| **A-MEM** | Zettelkasten notes with links; a new note can update its neighbours | LLM per note | Embedding + links | None | Research code | Take: links between memories. |
| **MemoryOS** | Short / mid / long-term tiers with "heat" promotion | Promotion by use | Tiered | Heat decay | Research code | Take: importance from real use (we already count `used_count`). |
| **Hindsight (2026)** | World facts, experiences, opinions, observations; retain / recall / reflect | Structured, time-aware extraction; reflect step writes new insights | Multi-strategy recall | Time-aware | Open source; vendor reports 89–91% LongMemEval | Take: reflection as a nightly job. |

Benchmark numbers (LongMemEval, DMR) are all vendor-reported and conflict with each other; not used for the decision.

What the best systems share: (1) small always-on core memory, (2) LLM-judged writes that update instead of append, (3) facts are closed with an end date, not deleted, (4) hybrid retrieval with no LLM call at read time, (5) background consolidation.

## 3. Recommendation: build, Postgres-native

Build one memory service inside the backend, on the Postgres + pgvector we already run, using Claude Haiku for extraction and `gemini-embedding-2` (`AiCoreService.generateEmbedding`, 3,072 dims) for vectors. Reasons: every framework with a temporal graph needs Python plus a graph database; the one TS SDK (Mem0) would bypass spend caps, provenance/trust, org isolation and erasure that we already have; and scopes are small (hundreds of facts per member or lead), so plain SQL is fast.

### Schema (migrations 0360–0369)

| Migration | Table | Main columns | Indices |
|---|---|---|---|
| 0360 | `memory_facts` | `organization_id`, `scope_kind` (org / member / employee / lead / vendor), `scope_id`, `mem_type` (semantic / episodic / procedural), `slot_key` (nullable, e.g. `business.whatsapp_number`), `text`, `embedding vector(3072)`, `tsv`, `importance`, `confidence`, `provenance`, `trusted`, `pinned`, `valid_from`, `valid_to`, `superseded_by`, `source_refs jsonb`, `used_count`, `last_used_at`, `version`, `deleted_at` | `(organization_id, scope_kind, scope_id) WHERE valid_to IS NULL AND deleted_at IS NULL`; GIN on `tsv`; unique live `(org, scope, slot_key)`; vector: exact scan inside a scope first, HNSW on `halfvec` later only if needed |
| 0361 | `memory_fact_versions` | fact id, version, text, who, when | `(organization_id, fact_id)` |
| 0362 | `memory_links` | `from_fact`, `to_fact` or entity (`lead` / `product` / `member` id), `relation`, `weight` | both directions, with org |
| 0363 | `memory_blocks` | scope, `label` (persona / business / working / summary), `text`, char cap, version | unique `(org, scope, label)` |
| 0364 | `memory_ingest_cursors` | scope, source (assistant_messages / messages / calls / onboarding), `last_id`, `last_run_at` | unique per scope + source |
| 0365 | `onboarding_sessions`, `onboarding_changes` | session: org, user, `current_step`, `draft jsonb`, `pending_confirm jsonb`, channel; changes: step, field, before, after, by, undone_at | `(organization_id, user_id)` |
| 0366 | Backfill | Copy `assistant_memory_items`, `ai_employee_memory`, `leads.ai_memory` into `memory_facts` (old tables stay, read-only mirror for one release) | |
| 0367–0369 | Reserved | | |

All SQL `IF NOT EXISTS` (local DB rule).

### Write path (background, "sleep-time")

1. `memory-ingest` queue, debounced per scope (after a quiet 2 minutes or 20 turns): read new rows by cursor.
2. Extract: one Haiku call (effort medium) returns candidate facts as JSON with type, slot key, importance, and "when true".
3. Consolidate: embed each candidate, fetch top 5 similar live facts in the same scope, one Haiku call (low) decides ADD / UPDATE / SUPERSEDE / NOOP. SUPERSEDE sets `valid_to` and `superseded_by` on the old row. A slot key match skips the LLM.
4. Link: connect facts that share a lead, product or member (cheap, no LLM).
5. Nightly `memory-reflect`: per active scope, turn repeated episodes into one semantic or procedural fact, rewrite the `summary` block, decay importance of unused facts, archive low-importance facts unused for 90 days (never pinned or owner rules).

Trust rule stays: owner-written facts are trusted; anything from customer text or a tainted run is stored untrusted and reaches prompts as data.

### Read path

`MemoryRecallService.recall({ organizationId, scopes[], query, tokenBudget, asOf? })`:
core blocks and pinned facts always; then hybrid candidates (cosine + `ts_rank`, merged by reciprocal rank), plus one hop over `memory_links`; score × recency half-life (by type) × importance × trust; drop near-duplicates; cut to budget. No LLM call; one embedding call per turn (cached for repeat text). Returns numbered ids so the existing `[used: M2]` marking keeps feeding `used_count`.

### Where it plugs in

| Surface | Scopes read | Writes |
|---|---|---|
| AI Agent (owner/member) | org + member + the open lead | `AssistantMemoryService` becomes an adapter; "remember/forget" tools unchanged |
| AI Employees v2 | org + employee + run's lead | `ai-employees/memory/memory.service.ts` adapter; layers map to scope + type; gate still never reads memory |
| Customer reply AI (Palak) | org (trusted only) + lead | Lead-scope facts from chats and calls, always untrusted; form/person values still win (826eb0003) |
| Onboarding | org + member | Every confirmed answer becomes a trusted org fact, so the agent and Palak know the business from day one |

### Privacy, erasure, budget

- `organization_id` on every row and in every query; recall takes scopes only from the server-side viewer, never from model output.
- Member-scope facts keep contact scrubbing. Lead erasure (`ErasureService.eraseLead`) also hard-deletes lead-scope facts, versions and links. "Forget everything about X" for owner over UI and MCP.
- Calls go through `generateForService` with new services `memory_extract`, `memory_consolidate`, `memory_reflect`, so the org spend cap applies; when the cap is hit, ingestion waits (cursor keeps the place). Expected cost: 2 small Haiku calls per active scope per burst.
- Settings (UI + MCP + hints, per the owner rule): memory on/off per surface, retention days, reflect on/off. Brain page gets search, timeline ("was true until…"), and delete.

## 4. Agent-led onboarding

Keep the checklist and forms; add a conversation on top of the same state.

| Piece | Design |
|---|---|
| Step graph | `onboarding-graph.ts`: one node per existing step with its fields (name, type, validator), the existing done-check, the MCP write tool (already listed in `onboarding-sections.ts`), dependencies ("review pipeline if industry changes"), platform. |
| Turn API | `POST onboarding/agent/turn { text \| action }`. Haiku (low) returns structured output: `intent` (answer / goto_step / edit_field / skip / undo / status / help), `step`, `patches[]`, `confidence`. Code, not the model, applies it. |
| State patching | Patches go to `onboarding_sessions.draft`. New values save straight away; a change to a saved value, or anything sensitive (WhatsApp number, team invite, plan), shows a confirm card with before → after. On confirm the write runs through `McpExecutorService` as the caller, through the v2 gate (same as playbooks). Each write is logged in `onboarding_changes`. |
| Go back / edit | "Go back to business details" only moves `current_step`; nothing is lost. "My WhatsApp number is actually X" at any step becomes `edit_field` on that step, confirm, write, then return to where the owner was. "Undo that" reverts the last change from `onboarding_changes`. |
| Low confidence | Under the threshold the agent asks one short question with two or three tappable options; it never guesses a write. |
| Keys | API keys are never read from chat text; the agent opens the existing key field (existing playbook rule). |
| Web | Chat panel beside the existing cards; clicking a card or the step rail is the same `goto_step`; forms and chat update each other live. |
| Phone | Same panel as a sheet on `org_onboarding_screen.dart`, with voice input; cards stay. |
| Text | All fixed lines from i18n (`webOnboarding.agent.*`, exported to the app); model replies follow the writer's language as the AI Agent already does. |
| MCP + hints | `get_onboarding_session`, `update_onboarding_answer`, `goto_onboarding_step`, `undo_onboarding_change`; update the `/dashboard/onboarding` hints and titles. |

Small fixes found while reading, to do in the same work: add un-dismiss for org steps; move the `completedAt` write out of the GET; cache the status counts.

## 5. Workstreams (parallel after WS0)

| WS | Scope | Files | Tests |
|---|---|---|---|
| WS0 (first, small) | Contract: types, scope rules, service names, flags `agentMemoryV2`, `agentLedOnboarding` (both off) | `backend/src/modules/memory/contracts.ts`, `docs/agent-memory/CONTRACT.md` | type-only |
| WS1 | Store: migrations 0360–0364, schema, `MemoryStoreService`, versions | `core/database/schema/memory.ts`, `modules/memory/*` | store spec, org-isolation spec |
| WS2 | Write path: ingest, extract, consolidate, reflect, decay | `modules/memory/ingest/*`, queue processors | golden-file extraction, supersede, budget-stop |
| WS3 | Read path: recall, scoring, cache | `modules/memory/recall/*` | ranking spec, recall eval set (60 questions incl. changed facts) |
| WS4 | Adapters: AI Agent, AI Employees, Palak; backfill 0366 | `assistant-memory.service.ts`, `ai-employees/memory/memory.service.ts`, reply pipeline | existing memory specs stay green, injection corpus |
| WS5 | Onboarding backend: 0365, graph, turn, undo, MCP tools, tier rows | `modules/onboarding/agent/*`, `mcp-onboarding.*`, `tool-tiers` | intent set (go back / edit / undo, EN + Hinglish + Hindi), reducer spec |
| WS6 | Web: onboarding chat panel, Brain page search + timeline, memory settings, hints, i18n | `frontend/src/app/dashboard/onboarding`, `mcp-hints/hints.ts`, `i18n/app/*` | lint + hints check |
| WS7 | Phone: onboarding sheet, memory settings | `mobile/lib/features/onboarding/*` | flutter analyze, `[skip apk]` until owner asks |
| WS8 | Erasure, retention, spend-cap wiring, rollout notes | `erasure.service.ts`, settings DTOs | erasure spec |

Order: WS0 → (WS1, WS5 backend skeleton) → (WS2, WS3, WS6, WS7) → (WS4, WS8). Rollout: flags off; VentaIQ org first, then Stone eXpert in shadow (write only, old read path) for a week, then switch reads.

## 6. Risks

| Risk | Mitigation |
|---|---|
| Wrong fact remembered and repeated to a customer | Lead-scope and customer-sourced facts stay untrusted data; validate step unchanged; owner can see and delete on the Brain page |
| Prompt injection through memory | Trust flag from provenance only; the gate never reads memory; injection corpus runs on the new path |
| Cost creep | Debounce, slot-key fast path, spend-cap services, nightly reflect only for scopes active that day |
| Prod DB is 2 CPUs | No global vector index at first; all queries scoped by org + scope; jobs at low concurrency |
| Three stores → one, behaviour change | Adapters keep the same API and caps; one release of mirror + shadow before reads switch |
| Onboarding agent writes the wrong setting | Code applies patches, confirm on overwrite, change log with undo, low-confidence asks |
| Local migration numbering clashes with other branches | Range 0360–0369 reserved here; additive `IF NOT EXISTS` only |

## Sources

- Mem0: https://docs.mem0.ai/open-source/overview, https://docs.mem0.ai/changelog/highlights, https://npmjs.com/package/mem0ai, paper https://arxiv.org/abs/2504.19413
- Letta: https://www.letta.com/blog/agent-memory, https://docs.letta.com/guides/legacy/memgpt-agents-legacy
- Zep / Graphiti: https://github.com/getzep/graphiti, https://arxiv.org/abs/2501.13956
- LangMem: https://langchain-ai.github.io/langmem
- Cognee comparison (vendor): https://www.cognee.ai/blog/guides/best-ai-memory-layers-for-ai-agents-in-2026-comparison
- Survey table incl. MemoryOS, A-MEM: https://arxiv.org/html/2604.01707v1
- Hindsight: https://arxiv.org/pdf/2512.12818
