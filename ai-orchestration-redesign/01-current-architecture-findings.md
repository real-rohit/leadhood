# Current Architecture Findings

> Research notes on how the AI orchestration actually works TODAY (pre-redesign), gathered by investigating
> the codebase on `ai-orchestration-v2` (== `origin/master` at time of branch cut). This file is meant to be
> filled in incrementally — append findings under the relevant numbered section as they're confirmed. Cite
> `file:line` for every claim so it can be re-verified later.

## Status: PARTIAL — see gaps below

Deep-dive complete for all 12 questions with file:line evidence for every major claim. Gaps
(sub-systems touched but not read line-by-line) are called out inline in each section — mainly
escalation-arbiter's agent-guidance/process-subgraph-builder/state-correction internals (Q7),
canonical-state-builder / semantic-memory-grounding scoring details (Q2/Q5), and the full MCP
tools catalog beyond the settings-related tools (Q9). Recommend a follow-up pass on those before
finalizing 02-plan.md if they matter to the redesign. **Top priority gap**: relationship between
`process_definitions.ts` (the goal DAG) and `business_rules.ts`'s own `processes`/`flowGraphs`
tables is unresolved — could be a second, forgotten "process" system. Check this first.

## Open research questions (answer each with file:line evidence)

1. **End-to-end chat flow**: Inbound WhatsApp message → reply. Trace `ai-agent.service.ts` →
   `ai-core.service.ts`. What triggers a goal-engine process vs a plain LLM call? Where is the system
   prompt assembled (`context-builder.service.ts`, `goal-prompt-builder.service.ts`)? One LLM call per turn,
   or a pipeline (extraction → reply → classification, etc.)?

2. **Segmentation / customer classification**: Where/how are customer segments classified? LLM-based,
   rule-based, both? Fixed taxonomy anywhere (schema/enum/constants)? Why is accuracy likely low (vague
   prompt? no confidence gating? no validation? buried as a side-effect in a giant prompt?).

3. **Product discovery / catalog search**: `multimodal-embedding.util.ts` and `search_products` — how does
   product search work today? Is photo+text embedding wired into the live chat flow on master, or only on
   `new-arc`? Compare via `git log --oneline --all -- '**/multimodal-embedding*'` and diff master vs
   new-arc for this file + its call sites. Products/catalog schema (embedding column, vector type)?

4. **Lead pipeline / stage movement**: How are stages defined/transitioned? Stages table/schema, migration
   `0061_seed_stage_progression_rules.sql`, which service decides movement. Deterministic or LLM-decided?
   Known failure modes (`process-deadlock-linter.service.ts`, `deadlock-diagnosis.service.ts`)?

5. **Goal Engine (DAG)**: What is a "process definition" / "goal definition" concretely
   (`schemas/process-definition.schema.ts`, `schemas/canonical-workflow-model.schema.ts`,
   `services/goal-engine/*`)? How does `goal-planner.service.ts` (35 lines) relate to
   `process-manager.service.ts`, `process-evaluator.service.ts`, `process-transition.service.ts`,
   `goal-evaluator.service.ts`? Real DAG executor or looser?

6. **business-rules module** (`backend/src/modules/business-rules/`): AI-generated rules, user-authored, or
   both? How do they influence conversation? Overlap with Goal Engine or objection-intelligence?

7. **escalation-arbiter**: What decides an escalation (`escalation-arbiter.service.ts`,
   `deterministic-pre-flags.service.ts`, `agent-guidance.service.ts`, `process-subgraph-builder.service.ts`,
   `state-correction.service.ts`)? Cleanly separated or duplicates goal-engine logic? (Cross-reference
   `crm smart rule and optimization/crm_esclation_fix/` — 16 docs already written about this subsystem's
   known bugs: process routing deadlocks, extraction gaps, misleading errors, over-escalation, etc.)

8. **objection-intelligence.engine.ts / ai-agent-profiles**: Actually wired into live chat flow, or
   half-built/dead code? Grep actual injection/call sites.

9. **Settings → MCP surface**: What do `ai-agent-profiles.controller.ts` / `ai-rules.controller.ts` expose?
   Backing tables for playbooks/behavior-rules/nurture-playbooks/custom-intents (check
   `core/database/schema/business_rules.ts` + search schema/ dir). **Key question**: are these settings
   actually read into the live LLM prompt/decision loop, or do they exist in DB/API disconnected from
   actual behavior (this would explain "MCP se edit karne ka koi fayda nahi")?

10. **Provider/model layer**: `providers/*.provider.ts` — which LLM is actually live for chat replies today
    (claude/openai/gemini/self-hosted)? Any model routing logic?

11. **Dead weight check**: concrete duplication — two places that build prompts, two places that decide
    "what to say next", two places that store conversation state, etc. File:line evidence.

12. **Schema map**: `backend/src/core/database/schema/` files + key columns for: leads/lead state,
    process/goal definitions, business rules, playbooks (nurture + objection), behavior rules, custom
    intents, agent profiles, products/catalog (embedding column), lead stages.

## Compact summary — the shape of the mess (per question)

1. **Chat flow**: Not one LLM call — it's 4 separate calls per turn (segment classify → intent/escalation
   classify → field extraction → tool-calling reply loop, up to 5 iterations), and the final system-prompt
   *text* is hand-assembled inline in the 4,583-line `ai-agent.service.ts` rather than by either "builder"
   service.
2. **Segmentation**: LLM-based against an org-configurable vocab with a 0.75 confidence gate — reasonable
   design, but re-classification is gated by a hardcoded English/Hindi keyword regex, so a segment can get
   silently stuck if the customer's phrasing doesn't match that list.
3. **Product discovery**: Multimodal embedding *is* live for photo↔photo matching (real pgvector, Gemini
   Embedding 2) — but text search is 100% separate Meilisearch keyword search; text is never embedded, so
   the "photo+text same space" idea from new-arc genuinely doesn't exist on master.
4. **Pipeline/stage movement**: Fully deterministic, rule-based (`stageProgressionRules`), separate module
   from Goal Engine — this part is actually solid.
5. **Goal Engine**: A real DAG executor exists (edge-walking based on completed goals) — but
   `GoalPlannerService` (the piece named as if it decides "what to say next") is 100% dead/unused code.
6. **business-rules module**: Both AI-generated and user-authored; live prompt reads bypass
   `BusinessRulesService` and query tables directly — works, but duplicated query paths.
7. **escalation-arbiter**: A second-opinion gate on top of an already-proposed escalation, tightly coupled
   to Goal Engine internals (not cleanly separated as hoped).
8. **objection-intelligence / ai-agent-profiles**: `ObjectionIntelligenceEngine` is dead code that
   near-duplicates the live `analyzeMessageContext` prompt — the actual "objection handling" today is just
   raw playbook text dumped into the giant prompt. Agent profiles' persona/tone fields *are* wired in
   correctly.
9. **Settings → MCP**: Behavior rules, pricing/escalation/negotiation rules, objection playbooks, and
   custom intents genuinely do reach the live prompt via MCP edits — but nurture-playbook edits only affect
   the separate follow-up/drip worker, not live chat, which is the likely root of "MCP editing does
   nothing."
10. **Provider layer**: Per-org DB-configured, defaults to OpenAI (not Claude), with a gemini fallback and
    a high/low effort model tier — simple two-tier routing, nothing fancier.
11. **Dead weight**: Concretely — `GoalPlannerService` (dead), `ObjectionIntelligenceEngine` (dead,
    duplicate), two disjoint "stage" systems (CRM pipeline vs. goal DAG), two disjoint "customer memory"
    stores (`leads.aiMemory` vs. `leadStates.extractedData`), duplicated business-rules queries, duplicated
    agent-profile queries.
12. **Schema**: Two "process"-shaped tables exist (`process_definitions.processes/nodes/edges` and
    `business_rules.ts`'s own `processes`/`flowGraphs`) whose relationship was not resolved in this pass —
    flagged as the top priority gap to close before finalizing the redesign plan.

## Findings (confirmed)

### 1. End-to-end chat flow

Entry point: `AiAgentService.handleAggregatedMessages` in
`backend/src/modules/ai/services/ai-agent.service.ts:1078` — this single method runs to the end of
the class (`}` at `ai-agent.service.ts:4583`), i.e. it is a ~3,500-line function. This is the
primary orchestrator for one customer turn.

It is a **pipeline of multiple separate LLM calls**, not one call per turn:
1. **Segmentation** — `this.nurtureClassifier.classifyInbound(...)` at `ai-agent.service.ts:1180`,
   awaited synchronously before reply generation. Own LLM call via
   `NurtureClassifierService.classifyInbound` (`backend/src/modules/nurture/services/nurture-classifier.service.ts:287`,
   `aiCore.generateStructured(...,'lead_nurture_classification',...)`).
2. **Intent/escalation/objection/language classification** — `this.aiOperations.analyzeMessageContext(...)`
   called at `ai-agent.service.ts:1613`, implemented at
   `backend/src/modules/ai/services/ai-operations.service.ts:138`, another `generateStructured` call
   returning `intent`, `requiresEscalation`, `matchedObjectionPlaybook`, `detectedLanguage`, `matchedTags`.
3. **Field extraction** — `this.deterministicExtraction.extractGoalFields(...)` at
   `ai-agent.service.ts:2034`; despite the class name "Deterministic", `DeterministicExtractionService.extractData`
   (`backend/src/modules/ai/services/deterministic-extraction.service.ts:20`) itself calls
   `this.aiCore.generateStructured` at lines 314 and 372 — it is LLM-based structured extraction, not
   rule-based. "Deterministic" refers to the schema-validated JSON output shape, not the method.
4. **Main reply generation** — a single call site, `this.aiCore.generateText(...)` at
   `ai-agent.service.ts:2841`, called inside a `while (maxLoops > 0)` agentic tool-calling loop
   (`maxLoops = 5` at `ai-agent.service.ts:2757`; loop starts `ai-agent.service.ts:2822`). Tool calls
   (`search_products`, `generate_artifact`, `escalate_to_human`, `draft_product_enquiry`, etc.) are
   parsed from `genericResponse.toolCalls` at `ai-agent.service.ts:2897`.

**System prompt assembly is split three ways** (not cleanly separated — a real "khichdi" point):
- `ContextBuilderService.buildContext` (`backend/src/modules/ai/services/context-builder.service.ts:67`)
  fetches business profile, agent persona, pricing/escalation/negotiation/objection rules, and
  behavior rules from DB and returns a `V3GlobalContext` object — data only, not prompt text.
- `GoalPromptBuilderService.buildContext` (`backend/src/modules/ai/services/goal-engine/goal-prompt-builder.service.ts`,
  201 lines) builds the goal-specific portion (active goals, fields to collect) — called at
  `ai-agent.service.ts:2157`, `3083`, `3321`.
- The actual final prompt **string** (template literals with `[RULES]`, `[DYNAMIC CONTEXT]`,
  `[CUSTOMER METADATA]`, mode flags like `[MODE: closing]`/`[PROCESS COMPLETE]`/`[NEED CLARIFICATION]`)
  is assembled directly inline inside `ai-agent.service.ts` (e.g. lines 2410–2483), not delegated to
  either builder service. This is the concrete site of the "duniya bhar ka" mixing the owner described.

Triggers goal-engine vs plain LLM: a process is only entered if `leadState.activeProcessId` is set
(`ai-agent.service.ts:1876`, falling back to the agent profile's `processId` from
`aiAgentProfiles.processId`, `ai-agent.service.ts:1869-1873`); if no process, the same `generateText`
tool-loop still runs but with an empty/near-empty goal context — there is no clean "plain LLM call"
code path, the giant prompt path is universal.

Gap: I did not trace every branch inside the 2757–4127 tool-result-handling block (it is very large);
the high-level shape above is solid, but edge-case branches may exist that would need re-reading for
a full behavioral spec.

### 2. Segmentation / customer classification

Lives in `backend/src/modules/nurture/services/nurture-classifier.service.ts`, **not** under
`modules/ai/` — a naming trap for anyone searching only the `ai` module.

- LLM-based, JSON-schema-constrained (`NURTURE_CLASSIFICATION_JSON_SCHEMA`,
  `nurture-classifier.service.ts:38-62`), called via `aiCore.generateStructured(..., 'low')` effort
  level (`nurture-classifier.service.ts:287-294`) — i.e. it deliberately uses the cheaper/faster model
  tier (`gpt-4o-mini`/`gemini-1.5-flash`, see `ai-core.service.ts:76-78`).
- **Fixed taxonomy is NOT hardcoded** — it is org-configurable via DB tables `nurtureSegments`,
  `nurtureIntents`, `nurtureEngagementStatuses` (`backend/src/core/database/schema/nurture.ts`),
  fetched per-call at `nurture-classifier.service.ts:158-201` and injected into the prompt as a
  bullet list (`segmentsPrompt`, `nurture-classifier.service.ts:230-235`). The LLM is instructed
  "Do not invent slugs" and must pick from the exact list (`nurture-classifier.service.ts:257-282`).
- Confidence gating **does exist**: `shouldWriteSegment` in
  `backend/src/modules/nurture/utils/classification-result.util.ts:52-62` — writes a new segment if
  currently empty, but requires confidence ≥ 0.75 (config default) to overwrite an existing different
  segment. `normalizeConfidence` (`classification-result.util.ts:21-28`) tolerates 0–100 or 0–1 scales.
- Validation against the DB-backed vocab happens post-hoc: `validatedSegmentSlug` only accepted if
  `segmentMap.has(...)` (`nurture-classifier.service.ts:305-308`) — invented slugs are dropped, not
  written.
- Re-classification is throttled: `shouldRunNurtureClassify`
  (`classification-result.util.ts:81-92`) skips the LLM call unless the lead is untagged, "who" is
  unclear, or a `SEGMENT_UPGRADE_HINT` regex (`classification-result.util.ts:66`) fires on the latest
  customer text (keywords like dealer/reseller/architect/contractor/etc., English/Hindi mix).

**Why accuracy is plausibly poor** despite this scaffolding: (a) it runs on only the last 20 messages
of the conversation (`nurture-classifier.service.ts:105-119`) with a low-effort/cheap model; (b) the
`SEGMENT_UPGRADE_HINT` regex gate means a genuine segment change can be silently skipped if the
customer's phrasing doesn't match the hardcoded keyword list, freezing a wrong segment indefinitely
until a lucky keyword appears; (c) it depends entirely on the org's `nurtureSegments` vocabulary
having good `description` text — no validation exists that descriptions are non-empty or
discriminative; a vague/thin vocab silently degrades classification quality with no error surfaced.
This is a **separate LLM call from segmentation actually used to drive the chat reply** — there is no
shared "customer understanding" step between this and the goal-engine's own `extractedData`, meaning
segment and goal-extraction can disagree with no reconciliation logic found.

### 3. Product discovery / catalog search

`multimodal-embedding.util.ts` (`backend/src/modules/ai/utils/multimodal-embedding.util.ts`, 178
lines) **is wired into the live chat flow on master/this branch** — it was added by a single commit
(`git log --oneline --all -- '**/multimodal-embedding*'` → only `eec95f0fd "Use Gemini Embedding 2
for true multimodal product photo search."`; there is no separate new-arc-only version to diff, the
capability already landed on master before this branch was cut).

Call chain: `AiCoreService.generateMultimodalEmbedding` (`ai-core.service.ts:491-535`) →
`ProductEmbeddingService` (`backend/src/modules/products/product-embedding.service.ts`) calls it at
lines 235, 283, 325 → invoked from `ProductsService.aiLookup`
(`backend/src/modules/products/products.service.ts:990`) → invoked from the `search_products` tool
handler in `ai-agent.service.ts:3403-3430`.

**However, this is image-only embedding, not combined photo+text embedding** (i.e. the owner's
new-arc goal — "catalog photos embedded together with product text" — is NOT what's implemented):
- `productEmbeddings` table (`backend/src/core/database/schema/products.ts`) has `kind varchar` with
  `default('image')` and a unique index on `(productId, kind)`. Grepping
  `product-embedding.service.ts` for the literal `kind:` value shows only `kind: 'image'` is ever
  written (`product-embedding.service.ts:182`) — no `kind: 'text'` row is ever created.
- Indexing calls `aiCore.generateMultimodalEmbedding(organizationId, { image: imageRef })` — **image
  only**, no `text` field passed — at `product-embedding.service.ts:235-238`, inside
  `buildProductEmbedding` (`product-embedding.service.ts:224-242`), even though the method receives a
  `textParts: string[]` parameter that is unused for the multimodal call (only used in a fallback
  vision-caption + text-embedding path per the comment at `product-embedding.service.ts:220-222`).
- Text-side catalog search is a **completely separate, non-embedding mechanism**: `ProductsService.findAll`
  (`products.service.ts:295`) queries "the external product search API (Meilisearch-style)"
  (comment, `products.service.ts:206`) — i.e. keyword search, not vector search.
- `aiLookup` (`products.service.ts:990-1230`+) runs up to 3 passes: Pass 0 = customer-photo → vision
  caption → `embeddingService.searchSimilarByImage` vector search
  (`products.service.ts:1071`, pgvector `<=>` distance query in
  `ProductEmbeddingService.searchByEmbeddingVector`, `product-embedding.service.ts:369-394`); Pass 1/2 =
  Meilisearch keyword search via `findAll`; Pass 3 = soft-similar preferred-product fallback.

Net effect: image-to-image / image-to-catalog matching is genuinely good (real pgvector cosine
search, 3072-dim Gemini Embedding 2), but **a text query like "16mm white marble for flooring" never
touches embeddings at all** — it's pure Meilisearch keyword matching, so it can't do the kind of
semantic/visual-concept matching the owner wants from combined photo+text embedding. Rebuilding this
as one shared embedding space (photo + text in the same vector space) is the real gap vs. the
new-arc idea, not "is it wired in" (it partially is).

### 4. Lead pipeline / stage movement

**Deterministic, rule-based — not LLM-decided.** Fully separate module:
`backend/src/modules/leads/stage-progression.service.ts` (`StageProgressionService`).

- Schema: `leadStages` (pipeline stage rows per org, `kind` enum open/won/lost/future, `order`) and
  `stageProgressionRules` (`backend/src/core/database/migrations/0061_seed_stage_progression_rules.sql:4-30`)
  with columns `trigger` (enum: `first_customer_reply`, `memory_qualified`, `sales_intent`,
  `nurture_intent`, `keyword_any`, `artifact_sent`, `artifact_accepted`, `artifact_rejected`,
  `outcome`), `min_confidence` (default 0.75), `priority`, `forward_only` (default true).
- `StageProgressionService.evaluate(organizationId, leadId, signal)`
  (`stage-progression.service.ts:66-201`) is the sole decision point: loads current stage, skips if
  stage is terminal (`won`/`lost`) or a human-shield window is active
  (`isHumanShieldActive`, 2-hour window, `stage-progression.service.ts:47` constant
  `HUMAN_SHIELD_MS`), queries enabled rules matching `signal.trigger`, filters by
  `ruleMatchesSignal`, sorts by `priority`, picks the top match, and enforces `forwardOnly` (never
  moves a lead backward in `order` unless the rule explicitly disables it,
  `stage-progression.service.ts:180-183`).
- Callers/triggers found: `NurtureClassifierService` (`nurture-classifier.service.ts:365`, trigger
  `nurture_intent`, fired after segmentation), `memory-extraction.worker.ts` (multiple call sites,
  e.g. `backend/src/modules/ai/workers/memory-extraction.worker.ts:317,325,332,339`, triggers like
  `memory_qualified`/`sales_intent`), and commerce module
  (`artifact-response-tracker.service.ts:57,70`, `artifact-delivery.service.ts:96`, triggers
  `artifact_sent`/`artifact_accepted`/`artifact_rejected`).
- **This is entirely separate from the Goal Engine's "process" state.** The goal DAG's runtime state
  lives in a different table, `leadStates` (`backend/src/core/database/schema/leads.ts:~738`,
  columns `activeProcessId`, `activeGoals`, `completedGoals`, `failedGoals`, `extractedData`,
  `objections`, `commitments`) and is managed by `RuntimeStateService`
  (`backend/src/modules/ai/services/goal-engine/runtime-state.service.ts`). `leads.stageId` (CRM
  Kanban stage) and `leadStates.activeProcessId` (conversational goal DAG) are two unrelated
  "progress" concepts that can drift independently — see Q11 for the dead-weight framing of this.
- `process-deadlock-linter.service.ts` (`backend/src/modules/ai/services/goal-engine/process-deadlock-linter.service.ts`)
  and `deadlock-diagnosis.service.ts` operate on the **Goal Engine DAG**, not on
  `stageProgressionRules` — they are static linters for process-definition authoring (see Q5), not
  runtime CRM-stage stuck-lead detectors. So "stuck leads" in the CRM pipeline sense
  (`leads.stageId` never advancing) and "stuck processes" in the goal-DAG sense
  (`leadState.activeGoals` empty / routing deadlock, `process-manager.service.ts:81-88`) are two
  different failure modes with two different tools, which likely explains inconsistent "leads get
  stuck" reports from the owner — the two systems don't cross-diagnose each other.

### 5. Goal Engine (DAG)

A "process definition" (`backend/src/modules/ai/schemas/process-definition.schema.ts`) is
`{ id, organizationId, name, isActive, healthStatus, settings, nodes: ProcessGoalNode[], edges:
ProcessGoalEdge[] }`, persisted in `process_definitions` table
(`backend/src/core/database/schema/process_definitions.ts`: `nodes`/`edges` as raw `jsonb`,
`logicalProcessId` + `version` + `status` enum draft/published for versioning).

- `ProcessManagerService.getProcessDefinition` (`process-manager.service.ts:18-43`) loads/parses a
  row into the typed shape. `evaluateLeadProcessState` (`process-manager.service.ts:50-94`) is the
  main orchestrator: calls `ProcessEvaluatorService.evaluateProcessState` to check terminal/failure
  (`process-evaluator.service.ts:23-62` — a node with no outgoing edges or `isTerminal: true` and in
  `completedGoalIds` = process completed; any node in `failedGoalIds` = process failed), then
  `ProcessGoalManagerService.calculateActiveGoals` to walk the DAG edges and compute the next active
  goal set from `dataContext`. If no goals result, it returns a `routing_deadlock` failure
  (`process-manager.service.ts:81-88`) — this **is** a real DAG executor (edge-walking based on
  completed goals + extracted data), not a stub.
- **`GoalPlannerService` (`goal-planner.service.ts`, 35 lines) is dead code.** It's registered as a
  provider in `goal-engine.module.ts` but `grep -rln "GoalPlannerService" backend/src` returns only
  the module file and its own definition file — **nothing else in the codebase injects or calls it**.
  Its logic is also trivial/stubbed: hardcoded objection check, a commented-out escalation check
  (`goal-planner.service.ts:29-30`), default `COLLECT_DATA`. The real "what to say next" decision is
  made implicitly by the LLM inside the tool-calling loop in `ai-agent.service.ts`, guided by
  `GoalPromptBuilderService`'s context — `GoalPlannerService`'s intended role was apparently
  superseded and never removed.
- `ProcessTransitionService.transitionProcess` (`process-transition.service.ts:24-99`) handles
  process-to-process handoffs (e.g. Sales → Onboarding): resets `activeGoals`/`completedGoals`/`failedGoals`
  on the lead's runtime state, recalculates initial goals for the new process, and (new addition per
  comment at line 70-72) runs a "semantic / deterministic fast-forward" via
  `GoalStateManagerService.updateGoalStates` to skip goals already satisfied by prior
  `extractedData` — explicitly designed to avoid re-asking known facts, and explicitly NOT allowed
  to invent segment/routing values (guarded by semantic-memory grounding, comment at line 72).
- `goal-evaluator.service.ts` (279 lines) — not read line-by-line; based on naming and its place in
  the import graph alongside `process-evaluator.service.ts`, it appears to evaluate individual goal
  completion (vs. `ProcessEvaluatorService` evaluating whole-process state), but I did not verify
  this distinction with method-level evidence — **flagging as a gap**, worth a follow-up read before
  the redesign plan assumes any specific division of responsibility here.

### 6. business-rules module

`backend/src/modules/business-rules/` (`business-rules.service.ts` 484 lines,
`business-rules-generation.service.ts` 280 lines, `business-rules.controller.ts` 221 lines) owns
tables in `backend/src/core/database/schema/business_rules.ts`: `businessProfiles`, `pricingRules`,
`escalationRules`, `negotiationRules`, `approvalRequests`, `objectionPlaybooks`, `customIntents`,
`flowGraphs`, `processes`.

- **Both AI-generated and user-authored.** `BusinessRulesGenerationService.generate`
  (`business-rules-generation.service.ts:10-26`) is an LLM-assisted authoring helper — it takes the
  admin's "rough bullet points" and a `type` (profile/pricing/escalation/playbook/behavioral/intent/etc.)
  and calls `aiCoreService.generateStructured` to produce a structured rule row, which is then saved
  via the plain CRUD `business-rules.service.ts` (also directly editable via API/MCP without going
  through the generator).
- **Consumption is split, and not through `BusinessRulesService` at all for the live chat path.**
  `grep` shows `BusinessRulesService` is imported only by `mcp-executor.service.ts` (i.e. MCP reads
  go through this service) — but the actual **live prompt injection bypasses this service** and
  queries the `business_rules.ts` tables directly via Drizzle from `context-builder.service.ts`
  (`pricingRules`, `escalationRules`, `negotiationRules`, `objectionPlaybooks` at
  `context-builder.service.ts:13-17, 73-76, 253-284`) and from `ai-agent.service.ts` directly
  (`customIntents` at `ai-agent.service.ts:25, 1507-1511`). Two different code paths read the same
  tables for two different purposes (MCP tool responses vs. live prompt) — functionally consistent
  since they hit the same rows, but it's duplicated query logic (see Q11).
- **Overlap with objection-intelligence**: `objectionPlaybooks` rows are used in two independent
  places — (a) injected as raw text into the live system prompt (`ai-agent.service.ts:2378-2420`,
  filtered by `relevantPlaybooks`), and (b) passed into `ObjectionIntelligenceEngine`'s dead
  `detectObjection`/`generateObjectionResponse` methods (see Q8) which are NOT on the live path. So
  the "real" objection handling today is just raw playbook text stuffed into the giant prompt and
  left to the general-purpose LLM call — there is no dedicated objection-handling LLM turn actually
  running.
- **Overlap with Goal Engine**: none found at the data-model level — `business_rules.ts` tables are
  independent of `process_definitions`/`leadStates`. The only functional overlap is both being
  concatenated into the same final system prompt string inside `ai-agent.service.ts`.

### 7. escalation-arbiter

`EscalationArbiterService.evaluateSoftEscalation`
(`backend/src/modules/ai/services/escalation-arbiter/escalation-arbiter.service.ts:67`) is a
**gating/second-opinion layer**, not a standalone escalation detector — it's called from
`ai-agent.service.ts:764` (`gateSoftEscalationWithArbiter`, `ai-agent.service.ts:695-813`) only
*after* the main LLM has already proposed a pause/escalation (`proposedPauseReason` /
`proposedEscalationReason` params, `escalation-arbiter.service.ts:29-48`) — i.e. actual escalation
*detection* happens earlier via `AiOperationsService.analyzeMessageContext`'s `requiresEscalation`
field (Q1 item 2) and via the tool-calling loop's `escalate_to_human` tool call; the arbiter then
decides whether to *allow* that proposal or block/redirect it.

- Hard bypasses skip the arbiter entirely for `ANGRY_CUSTOMER`/`HUMAN_REQUEST`/`BOT_AUTOREPLY`
  intents (`escalation-arbiter.service.ts:23-27, 62-65, 74-80`) and for price-ask-only escalations
  (`isPriceAskOnlyEscalation`, `escalation-arbiter.service.ts:82-90`, imported from
  `ai-price-ask.util.ts`).
- It composes: `DeterministicPreFlagsService.computePreFlags`
  (`deterministic-pre-flags.service.ts:23-36`) — rule-based checks (`detectEnumMismatch`,
  `detectRoutingDeadlock`, duplicate-holding-message) that read `ProcessGoalManagerService` state —
  **this directly couples the escalation-arbiter subsystem to Goal Engine internals**, contradicting
  a "cleanly separated" design; plus `ProcessSubgraphBuilderService` (112 lines, not read
  line-by-line — gap) and `StateCorrectionService` (128 lines, not read line-by-line — gap), then an
  LLM call (via `aiCore`) for the final arbiter decision, logged to `escalationArbiterLogs`
  (`escalation-arbiter.service.ts:5, ~90+`).
- `AgentGuidanceService` (292 lines) was not read in this pass — **gap**; based on its name and place
  in the constructor list of `escalation-arbiter.service.ts` it is likely NOT part of the core
  arbiter (it's not in the constructor at `escalation-arbiter.service.ts:54-60`) — worth checking who
  calls it separately before the redesign.
- Given `crm smart rule and optimization/crm_esclation_fix/` already has 16+ docs cataloguing known
  bugs in this exact subsystem (per `00-context-and-decisions.md`), I did not re-derive those bugs
  independently — recommend reading that folder directly rather than re-diagnosing from scratch.

**Verdict**: not a clean separation from Goal Engine — it's a rules+LLM gate bolted on top of
Goal-Engine-derived signals, called from one specific site in `ai-agent.service.ts`, with real
coupling (shared `ProcessGoalManagerService`, shared `ProcessDefinition` type) rather than duplicated
logic.

### 8. objection-intelligence.engine.ts / ai-agent-profiles

**`ObjectionIntelligenceEngine` is effectively dead code on the live chat path.**
`backend/src/modules/ai/services/objection-intelligence.engine.ts` (355 lines) defines
`detectObjection` (`:263`), `generateObjectionResponse` (`:28`), and `getPlaybook` (`:99`) plus a
hardcoded `PLAYBOOKS` constant (`:32-...`, types PRICE/TRUST/TIMING/COMPETITOR/FEATURE/AUTHORITY).
`grep -rln "ObjectionIntelligenceEngine" backend/src` shows it is imported only by:
`business-rules.controller.ts` (only calls `.testCustomIntent` at
`business-rules.controller.ts:219` — a manual test/debug endpoint), `ai.module.ts` (DI registration
only), and itself. **`ai-agent.service.ts` never imports or calls it.**

Worse: `detectObjection`'s prompt (`objection-intelligence.engine.ts:238-282`, "Analyze the following
customer message to determine both its primary intent, whether it requires immediate human
intervention... and if it contains any specific customer objection") is **near-duplicate logic** of
`AiOperationsService.analyzeMessageContext`
(`backend/src/modules/ai/services/ai-operations.service.ts:138-287`) — same intent/escalation/
objection-playbook-matching JSON schema shape, same "DO NOT escalate for price objections" rules text
— except `analyzeMessageContext` is the one actually called live (`ai-agent.service.ts:1613`). This
is a concrete, unambiguous example of the "two places that decide the same thing" dead-weight pattern
(see Q11) — one fully live, one fully dead, with materially overlapping prompts that will drift out
of sync if only one is maintained going forward.

**`ai-agent-profiles`**: schema (`backend/src/core/database/schema/ai_training.ts:16-47`,
`aiAgentProfiles`) has real fields — `prompt`, `toneOfVoice`, `agentIdentityName`, `agentPersona`,
`knowledgeBaseNamespace`, `overrideSettings`, `processId`. These **are** wired in, via two separate
DB queries keyed on the same `agentId`: `context-builder.service.ts:84-99` fetches
`agentIdentityName`/`agentPersona`/`toneOfVoice`/`prompt` into `agentPersona` on `V3GlobalContext`,
injected into the prompt at `ai-agent.service.ts:2306-2411`; separately, `ai-agent.service.ts:1869-1873`
does its own `aiAgentProfiles.findMany` query just to read `.processId` (used to seed
`leadState.activeProcessId` if unset). Both queries are consistent (same `agentId`), so not a
correctness bug, but it is duplicated query logic for the same row (see Q11) and `knowledgeBaseNamespace`
/ `overrideSettings` do not appear to be read anywhere in `ai-agent.service.ts` — worth checking if
those fields are silently unused dead schema too (not fully confirmed — **gap**, would need a
repo-wide grep for `knowledgeBaseNamespace` beyond the ai module, which I did not do).

### 9. Settings → MCP surface

**Good news relative to the owner's fear**: for behavior rules, pricing/escalation/negotiation
rules, objection playbooks, and custom intents, **MCP edits DO reach the live chat prompt** — same
underlying tables, verified end to end:

- `list_ai_behavior_rules` MCP tool → `mcp-executor.service.ts:1091-1092` → `AiRulesService.listRules`
  (`ai-rules.service.ts:26`) → table `aiBehaviorRules` (`ai_training.ts`) — same table read by
  `context-builder.service.ts:302` (`behaviorRules: rawBehaviorRules.map(...)`) and injected into the
  live prompt at `ai-agent.service.ts:2471, 4503`. **Confirmed live.**
- `list_objection_playbooks` / `list_custom_intents` / `list_pricing_rules` MCP tools →
  `mcp-executor.service.ts:1095-1098` → `BusinessRulesService.list*` → tables `objectionPlaybooks`,
  `customIntents`, `pricingRules` — same tables read directly by `context-builder.service.ts:280-284`
  and `ai-agent.service.ts:1507-1511`, injected at `ai-agent.service.ts:2378-2481`. **Confirmed live.**
- `get_ops_flow_flags` / `update_ops_feature_flags` → `mcp-executor.service.ts:1129-1134` →
  `this.operations.getFlowFlags` — not traced further (**gap**), presumably feature-flag toggles for
  ops forms, likely unrelated to chat orchestration.

**Caveat / likely source of "MCP se edit karne ka koi fayda nahi" confusion**: `update_nurture_playbook`
(`mcp-executor.service.ts:975`) writes to `NurturePlaybookService`
(`backend/src/modules/nurture/services/nurture-playbook.service.ts`), which is consumed by the
**follow-up/drip module** (`followup-lifecycle.service.ts`, `followups.worker.ts`) — **not** by
`ai-agent.service.ts`'s live reply generation at all. So editing a nurture playbook via MCP changes
scheduled follow-up message sequences, but has **zero effect on live inbound-message replies** — a
legitimate scope split architecturally, but very likely the exact thing the owner experienced as
"editing settings does nothing," if they were testing nurture-playbook edits against live chat
behavior rather than follow-up behavior. This distinction is not documented or enforced anywhere in
the MCP tool descriptions I found — worth flagging explicitly in the redesign.

Gap: I did not enumerate the full MCP tools catalog (`mcp-tools.catalog.ts`) beyond the
settings/playbook/rules tools directly relevant to this investigation.

### 10. Provider/model layer

Per-organization, DB-driven, not hardcoded to one provider. `AiCoreService.getProvider`
(`backend/src/modules/ai/services/ai-core.service.ts:42-123`):
- Reads `organizations.settings.aiSettings` (`ai-core.service.ts:47-52`).
- `providerType = aiSettings.provider || 'openai'` — **default is OpenAI**, not Claude, despite
  `ClaudeProvider` existing (`ai-core.service.ts:54`).
- Fallback provider: `aiSettings.fallbackProvider || 'gemini'` (`ai-core.service.ts:56-58`), used when
  `getProvider(orgId, fallback=true)` is called (see fallback logic in `generateText`/`generateStructured`
  around `ai-core.service.ts:395, 434-437, 656, 694-697`).
- Model defaults: `gpt-4o` for openai, `llama3-8b-8192` for groq, `gemini-1.5-pro` for gemini
  (`ai-core.service.ts:60-66`); a separate `effortLevel: 'low'` path swaps to cheaper models
  (`gpt-4o-mini` / `gemini-1.5-flash`, `ai-core.service.ts:72-81`) — used for classification calls
  (segmentation, intent classification) vs. `'high'` for the main reply generation
  (`ai-agent.service.ts:2847` passes `'high'`).
- Four providers implemented: `OpenAIProvider`, `GeminiProvider`, `ClaudeProvider`,
  `SelfHostedProvider` (each ~all implement `generateText`/`generateStructured`/`generateEmbedding`,
  confirmed via `grep` of `backend/src/modules/ai/providers/*.ts`). `groq` is not its own class — it's
  routed through `OpenAIProvider` with `baseUrl: 'https://api.groq.com/openai/v1'`
  (`ai-core.service.ts:99-105`).
- **No cross-provider model routing/selection logic beyond org settings + high/low effort** was
  found — no quality-based routing, no per-task provider preference beyond the org's single configured
  provider+fallback. This is a simple two-tier (primary/fallback) system, not "multi-model
  orchestration."
- I did not check what the *actual* configured `aiSettings.provider` value is for the live production
  org(s) (e.g. Stone Expert) — that lives in DB data, not code, and is out of scope for a read-only
  code investigation. **Gap** — worth a direct DB query before the redesign assumes which provider is
  actually in use today.

### 11. Dead weight check (concrete duplication, file:line evidence)

1. **`GoalPlannerService` is entirely dead code.** `goal-planner.service.ts` (35 lines) — registered
   in `goal-engine.module.ts` but never injected anywhere else (`grep -rln "GoalPlannerService"
   backend/src` → only the module + itself). Its `planNextAction` logic is also trivial/stubbed
   (hardcoded, commented-out escalation branch).
2. **`ObjectionIntelligenceEngine` is dead code on the live chat path**, and near-duplicates the
   prompt/schema logic of the live `AiOperationsService.analyzeMessageContext`. See Q8 for full
   evidence (`objection-intelligence.engine.ts:238-282` vs. `ai-operations.service.ts:138-287`).
3. **Two unrelated "stage/progress" systems both called "stage"/"process" in conversation but backed
   by disjoint schemas**: `leads.stageId` → `leadStages` (CRM Kanban pipeline, deterministic rules in
   `stageProgressionRules`) vs. `leadStates.activeProcessId` → `processDefinitions` (conversational
   goal DAG). See Q4/Q5/Q12. No code was found that keeps these in sync or even cross-references them
   except indirectly (nurture classification can trigger both a `nurture_intent` stage-progression
   rule AND independently feed goal-engine's semantic-memory grounding) — they can and likely do drift.
4. **Two places read the same `business_rules.ts` tables independently** — `BusinessRulesService`
   (used only by `mcp-executor.service.ts`) vs. direct Drizzle queries in
   `context-builder.service.ts` and `ai-agent.service.ts` (see Q6/Q9). Functionally consistent (same
   rows) but duplicated query/mapping logic that will diverge if one path is updated and not the
   other (e.g. a new filter condition added to the MCP-facing service but not the prompt-facing
   query, or vice versa).
5. **Two places store "what we know about this customer"**: `leads.aiMemory` (jsonb column,
   `backend/src/core/database/schema/leads.ts`), populated by `SalesMemoryExtractorService`
   (`backend/src/modules/ai/services/sales-memory-extractor.service.ts`, comment at line 169
   referencing "leads.aiMemory") — vs. `leadStates.extractedData` (jsonb), populated by
   `DeterministicExtractionService`/`GoalExtractionService` inside the goal-engine loop. Both are
   "facts about the customer," extracted by separate LLM pipelines, stored in separate tables, with
   `SemanticMemoryService` (`goal-engine/semantic-memory.service.ts`) providing a third
   grounding/verification layer on top. I did not find code that reconciles `aiMemory` and
   `extractedData` against each other — **gap**, worth confirming there's truly no reconciliation
   before assuming this is pure duplication vs. intentional layering.
6. **Two independent DB queries for the same `aiAgentProfiles` row** in one turn
   (`context-builder.service.ts:86-89` and `ai-agent.service.ts:1869-1872`) — see Q8, minor
   inefficiency rather than a correctness bug, but exemplifies the lack of a single "load agent
   profile once" step.
7. **The name "Deterministic" is misleading** for `DeterministicExtractionService` — it is LLM-based
   (`generateStructured` calls at `deterministic-extraction.service.ts:314, 372`), not rule-based.
   Anyone reasoning about the system from names alone (as the redesign is likely to, given the doc's
   own listing of files by name) would misclassify this as the "safe deterministic" layer when it is
   actually another LLM call with its own failure modes.

### 12. Schema map

Key tables/columns confirmed by direct read of `backend/src/core/database/schema/`:

- **`leads`** (`leads.ts:184+`): `id`, `organizationId`, `conversationId`, `customerId`,
  `previousLeadId`, `dealSequence`, `isOpen`, `stageId` → FK `leadStages.id`, `segmentId` → FK
  `nurtureSegments.id`, `intentIds` (jsonb array of `nurtureIntents.id`), `engagementStatusId` → FK
  `nurtureEngagementStatuses.id`, `nurtureSummary` (jsonb `{who, wants, stuck, last_topic}`),
  `aiMemory` (jsonb — sales-memory pipeline output), `customerData`/`industryData` (jsonb),
  `nfdDueAt`, `nurtureDeliveryState`.
- **`leadStates`** (`leads.ts:~738`): `id`, `leadId`, `activeProcessId` → FK
  `processDefinitions.id`, `activeGoals`/`completedGoals`/`failedGoals` (jsonb string arrays),
  `goalRetries` (jsonb), `extractedData` (jsonb — goal-engine facts, separate from `leads.aiMemory`),
  `objections`/`commitments` (jsonb arrays), `preferredLanguage`, `runtimeContext` (jsonb).
- **`leadStages`** (`leads.ts:38+`): `id`, `organizationId`, `name`, `slug`, `order`, `kind` enum
  (open/won/lost/future).
- **`stageProgressionRules`** (added in migration `0061_seed_stage_progression_rules.sql:4-30`):
  `toStageSlug`, `fromStageSlug`, `trigger` enum (9 values, listed in Q4), `config` jsonb,
  `minConfidence` (default 0.75), `priority`, `enabled`, `forwardOnly` (default true).
- **`processDefinitions`** (`process_definitions.ts`): `id`, `organizationId`, `name`,
  `logicalProcessId` (groups versions), `version`, `status` enum draft/published, `healthStatus`,
  `nodes`/`edges` (raw jsonb — the DAG), `settings` (jsonb, e.g. `onProcessComplete`).
- **`business_rules.ts`**: `businessProfiles`, `pricingRules`, `escalationRules`,
  `negotiationRules`, `approvalRequests`, `objectionPlaybooks`, `customIntents`, `flowGraphs`,
  `processes` (this last `processes` table name is confusingly close to `process_definitions` —
  I did not resolve whether `business_rules.ts`'s `processes`/`flowGraphs` overlap with
  `process_definitions.ts` — **gap**, worth checking before redesign, could be yet another
  parallel "process" concept).
- **`ai_training.ts`**: `aiAgentProfiles` (`id`, `organizationId`, `name`, `prompt`, `processId` → FK
  `processDefinitions.id`, `internalName`, `toneOfVoice`, `agentIdentityName`, `agentPersona`,
  `knowledgeBaseNamespace`, `overrideSettings` jsonb), `aiBehaviorRules` (`agentId` → FK
  `aiAgentProfiles.id`, nullable = global rule), `aiLearningReviews` (not detailed — gap).
- **`nurture.ts`**: `nurtureSegments`, `nurtureIntents`, `nurtureEngagementStatuses` (each with
  `slug`, `label`, `description`, `isActive`, org-scoped) — the org-configurable segmentation
  taxonomy (Q2). Nurture playbook tables not fully enumerated — **gap**.
- **`products.ts`**: `products` (`embedStatus`, `embedError` columns for the async embed pipeline),
  `productEmbeddings` (`kind` varchar default `'image'`, unique on `(productId, kind)`, `imageUrl`,
  `embedding` — `vector('embedding', { dimensions: 3072 })`, i.e. pgvector). Confirmed only `kind:
  'image'` rows are ever written (Q3) — no text-kind embedding exists today.

Overall schema picture: there is real, deliberate multi-tenancy (`organizationId` on every table) and
real versioning (`processDefinitions.logicalProcessId`/`version`/`status`).

### Q12 follow-up — RESOLVED (2026-09-15): `business_rules.ts`'s `processes`/`flowGraphs` vs `process_definitions.ts`

- **`processes` table (`business_rules.ts:229-249`) is dead/orphaned schema.** Imported once in
  `leads.ts:23` (`import { processes } from './business_rules.js'`) but never referenced again in that
  file (no FK, no query) — an unused import. No other file in `backend/src` queries this table at all.
  Safe to drop.
- **`flowGraphs` table (`business_rules.ts:210-227`) is a real, live, but *runtime-disconnected* system —
  and this is very likely the exact "DAG view" the owner referred to in the original complaint.** It's a
  simple per-agent-profile (`agentId` → `aiAgentProfiles.id`) nodes/edges blob with plain
  get/update — `AiAgentProfilesService.getFlow`/`updateFlow`
  (`backend/src/modules/ai/services/ai-agent-profiles.service.ts:122-164`), exposed via
  `ai-agent-profiles.controller.ts:91-112`, and **confirmed wired to a real frontend surface**
  (`frontend/src/services/operations.service.ts`, `frontend/src/app/dashboard/layout.tsx` both reference
  it). So there is a real dashboard screen where someone can visually edit a flow/DAG and save it —
  **but nothing in the runtime chat pipeline reads `flowGraphs` at all.** The DAG that actually executes
  is `process_definitions.nodes`/`.edges` (Q5), a completely separate table with no connection to
  `flowGraphs`. **This means the visual DAG editor in the dashboard — the thing the owner most likely
  points to when saying "DAG view" — may not be editing the thing that actually drives AI behavior.**
  This is one of the most concrete, high-value findings in this investigation: it would explain real
  confusion/frustration if edits made in that visual flow editor appear to do nothing.
- **Implication for the redesign**: `flowGraphs` should be deleted (or, if the dashboard flow-editor UI is
  worth keeping as a *visualization* of the real thing, repointed to read/write `stage_definitions` +
  `exit_criteria` from the new L2 policy layer instead of its own orphaned table) — either way, there must
  be exactly one DAG/flow concept going forward, not two.
