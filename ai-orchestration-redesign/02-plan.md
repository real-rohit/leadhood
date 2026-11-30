# 02 — Redesign Plan

> Synthesizes `01-current-architecture-findings.md` (what VentaIQ actually does today) and
> `04-market-research-and-best-practices.md` (what the best 2025–2026 production systems do, with
> sourced evidence) into one actionable plan against VentaIQ's real files, tables, and MCP surface.
>
> **Status: DRAFT — awaiting owner (Harshit) sign-off before any implementation.** This is a live
> production CRM handling real WhatsApp customers; nothing below gets built until this plan is reviewed
> and approved, and even then it ships in shadow-mode / phased, never big-bang (see §8).

---

## 0. One-paragraph summary

Delete the five overlapping engines (Goal Engine DAG, business-rules-as-a-separate-consumption-path,
escalation-arbiter, objection-intelligence, the ai-agent-profiles/context-builder split) and replace them
with **one unified lead state**, **one versioned config layer that MCP manages directly** (not a shadow of
it), **one 4-step turn loop** (Understand → Retrieve → Act → Validate) instead of the current 4-separate-LLM-
calls-plus-DAG pipeline, and **deterministic gates** in front of every state-changing action (stage moves,
price approvals, artifact sends) instead of trusting the LLM to self-police. Segmentation becomes a grounded,
confidence-gated structured classification instead of a vibes-based call. Product discovery gets a real
photo+text fused embedding instead of text search that never touches embeddings. Every one of these is
MCP-editable by design, not bolted on after — because the whole point is that you (or I, in a future session)
can say "change the X segment definition" or "add an objection response for Y" and have it take effect
immediately, with a simulate/publish/rollback safety net, no code deploy.

---

## 1. Target architecture: 5 layers, 1 turn loop

```
  ┌─ L1 STATE ──────────────────────────────────────────────────────────────┐
  │  ONE lead_state row = business record AND agent state (kills the        │
  │  leads.aiMemory vs leadStates.extractedData split, kills                │
  │  canonical-state-builder / lead-state-reconcile as separate steps).     │
  │  Append-only conversation_events log; state is a reduction over it.     │
  ├─ L2 POLICY (data, MCP-editable, versioned, draft→simulate→publish) ─────┤
  │  segments · playbooks (nurture + objection, UNIFIED) · stage_definitions│
  │  + exit_criteria · pricing/negotiation/escalation rules · tone_profiles │
  │  · prompt_fragments. Every row: org_id, version, is_active, updated_by. │
  ├─ L3 CAPABILITY (code, deploy-gated) ────────────────────────────────────┤
  │  Tools the agent may call, SCOPED PER STAGE (not all 15+ at once):      │
  │  search_products, send_catalog, quote_price, propose_stage_change,      │
  │  escalate_to_human, schedule_followup, generate_artifact, ...           │
  ├─ L4 GATE (code, pure functions, zero model calls) ──────────────────────┤
  │  Every proposed mutation passes a gate BEFORE execution.                │
  │  allow | reject(structured_reason) → agent re-plans, never silently     │
  │  fails. This is the single highest-leverage fix (see research §5).      │
  ├─ L5 GENERATION ─────────────────────────────────────────────────────────┤
  │  One prompt, assembled just-in-time from L1 state + L2 policy rows.     │
  │  Hinglish/WhatsApp tone from tone_profiles. No hand-assembled prompt    │
  │  string scattered across a 4,583-line file.                            │
  └─────────────────────────────────────────────────────────────────────────┘
```

**Per inbound WhatsApp message** (replacing `AiAgentService.handleAggregatedMessages`'s current
4-separate-calls-plus-DAG pipeline):

1. **Understand** — one structured-output call, temperature 0, cheap/fast model:
   `{intent, objection_type|null, segment_signals[], stage_evidence[], confidence, reason}`.
   Replaces today's *three* separate calls (nurture-classify, analyzeMessageContext, and the
   segmentation half of deterministic-extraction) with one.
2. **Retrieve** — deterministic, no LLM: active playbook for (segment × stage), objection response if one
   fired, matching products (hybrid text+vector search), last N turns, relevant behavior rules. Just-in-time
   by ID, not "dump every rule into every prompt" (today's approach).
3. **Act** — the tool-calling loop, **tool set scoped to current stage** (e.g. a lead in "Qualifying" doesn't
   see `generate_artifact`). Every mutating tool call hits an L4 gate first.
4. **Validate & send** — cheap second-pass check against active behavior rules before sending. Low
   confidence → ask a clarifying question or escalate, never guess. (This is the step VentaIQ is fully
   missing today — there is no validation pass on the generated reply at all currently.)

This is deliberately a **workflow with an agentic inner loop** (Anthropic's own framing), not an open-ended
multi-agent system and not a rebuilt DAG — VentaIQ's flow (qualify → discover product → handle objection →
price → close) is a known, finite sequence with hard gates, which is exactly the case the research says
should NOT be a free-form agent or a rigid decision tree.

---

## 2. What dies, what's kept, what's rebuilt

| Current piece | Fate | Why |
|---|---|---|
| `ai-agent.service.ts` (4,583 lines) | **Deleted, replaced** by the 4-step loop, split into `understand.service.ts`, `retrieve.service.ts`, `act.service.ts` (tool loop), `validate.service.ts` | God-file; prompt-string assembly scattered inline is the core khichdi site |
| `goal-engine/*` (25+ files, DAG executor) | **Deleted** | Decagon explicitly rejected this exact shape ("unwieldy network of branches"); replaced by `stage_definitions` + `exit_criteria` (L2) + `propose_stage_change` gate (L4) |
| `GoalPlannerService` | **Deleted** | Already 100% dead code (confirmed, §5 of findings) |
| `escalation-arbiter/*` (5 services) | **Deleted**, replaced by `escalate_to_human` as a plain L3 tool call gated by L4 rules | 12-Factor Agents #7: escalation is a tool call, not a racing second-opinion service. Removes the Goal-Engine coupling that made it "not cleanly separated" (findings §7) |
| `objection-intelligence.engine.ts` | **Deleted** | Already 100% dead code on the live path, duplicates `analyzeMessageContext` |
| `ai-operations.service.ts` (`analyzeMessageContext`) | **Merged into** the new Understand step | Currently the one classification call that IS live; becomes the seed of the unified structured-output call |
| `deterministic-extraction.service.ts` | **Kept, renamed** to something honest (it's LLM-based, not deterministic) — becomes part of Understand/Retrieve | Misleading name was actively dangerous for reasoning about the system (findings §11.7) |
| `nurture-classifier.service.ts` | **Rebuilt** as the segmentation half of Understand, with grounded features + confidence gates (see §5) | Current version's brittle keyword-regex re-classification gate is the likely root of "no accuracy" |
| `context-builder.service.ts` + `goal-prompt-builder.service.ts` | **Deleted**, replaced by L5's single just-in-time prompt assembler | Two builders + one more inline assembly site was the 3-way prompt split (findings §1) |
| `business-rules.service.ts` + `business-rules-generation.service.ts` | **Kept**, becomes (part of) the L2 management API — but the live-prompt-path duplicate-query pattern is deleted; there is exactly one read path now | AI+user-authored rule editing is a good pattern, just needs to be the only path |
| `stage-progression.service.ts` + `stageProgressionRules` table | **Kept, extended** into the L4 gate for `propose_stage_change` | Already the most solid piece of the current system (findings §4) — deterministic, rule-based. Mostly needs `exit_criteria` added and to become the enforcement gate rather than a passive listener |
| `leads.stageId` / `leadStates.activeProcessId` (two disjoint "progress" concepts) | **Unified** into one `lead_state.stage` + `lead_state.exit_criteria_met` | Findings §11.3 — these drift today with no reconciliation; this was named as *the* single biggest fix in the research (12-Factor #5) |
| `leads.aiMemory` / `leadStates.extractedData` (two disjoint "memory" stores) | **Unified** into one `lead_state.facts` jsonb | Same class of fix — one source of truth for "what we know about this customer" |
| `multimodal-embedding.util.ts` / `ProductEmbeddingService` | **Kept, extended** — add a `kind: 'text'` embedding row fused with the existing `kind: 'image'` row at query time | The pgvector infra and image embedding are already good; text-side embedding is the actual gap |
| `ai-agent-profiles` (persona/tone) | **Kept**, becomes `tone_profiles` rows in L2, read exactly once per turn (kills the duplicate-query pattern, findings §11.6) | Fields are real and wired in correctly today, just need dedup + move into the versioned config model |
| MCP tool `update_nurture_playbook` | **Fixed or renamed** — must either actually feed the live chat path, or be explicitly documented/renamed (e.g. `update_followup_playbook`) so it's clear it only affects the drip worker | This is the concrete, confirmed cause of "MCP edit karne ka fayda nahi" (findings §9) |
| `business_rules.ts`'s own `processes`/`flowGraphs` tables | **Investigate first** (open gap from findings §12) — likely deleted/merged once resolved | Could be a second forgotten process system; must resolve before Phase 1 starts so it isn't silently duplicated again |

---

## 3. Detailed designs

### 3.1 Unified lead state (L1) — REVISED SCOPE after implementation start (2026-09-15)

**Original plan (as first written) called for a brand-new physical `lead_state` table replacing the
combination of `leads`'s CRM columns + `leadStates`.** On starting implementation, this was revised to a
much narrower, safer scope, for two concrete reasons found while building it:

1. `leads` (the table) is a foreign key target for dozens of unrelated features across the whole app —
   ops forms, artifacts, followups, dashboards, filters. Physically renaming/replacing it has enormous
   blast radius for close to zero actual benefit — nothing in the findings ever showed `leads` itself
   (as the CRM business record) being part of the "khichdi." The actual duplication found was narrower:
   two *specific* overlapping concepts, not the whole table.
2. Investigating `leads.aiMemory` (one of the two "customer facts" stores flagged as duplicated) found
   it is **more deeply load-bearing than the original findings pass surfaced** — the followups module
   (`followup-message-generator.service.ts`, `followup-lifecycle.service.ts`, `followups-monitor.service.ts`)
   depends on its specific typed `AiMemory` shape. That module was outside this redesign's original audit
   scope. Deprecating/deleting `aiMemory` now, before that module is actually reviewed, would risk breaking
   a working, unrelated feature.

**What was actually built for Phase 1** (surgical, additive, matches the *intent* — one source of truth
for AI-orchestration facts going forward — without the blast radius):
- Added `facts` (jsonb) to the existing `lead_states` table — this is the new unified "what we know about
  this customer" store. New code (Phase 4+) reads/writes `facts`, not the two old fields.
- `leads.aiMemory` and `lead_states.extractedData` are **not deleted or deprecated**. They stay fully in
  place. `leads.aiMemory`'s fate is explicitly deferred until the followups module is reviewed.
- One-time backfill script (`backend/src/scripts/backfill-lead-state-facts.ts`, `npm run
  backfill:lead-state-facts`) seeds `facts` from a read-only merge of the two old fields — idempotent,
  dry-run by default.
- `leads.stageId` (CRM pipeline stage) is untouched and stays the sole stage authority — no duplication
  was actually found here requiring a schema change; the *drift* between `leads.stageId` and
  `leadStates.activeProcessId` resolves naturally once `activeProcessId` and the rest of the Goal Engine's
  runtime columns are deleted in Phase 4, not by adding a new column now.
- `segment_confidence`, `segment_history`, `active_objection`, `pending_escalation`, `exit_criteria_met`,
  `taxonomy_version`, `config_version` from the original draft above were **deliberately deferred** to the
  phases that actually consume them (5, 3, 2 respectively) rather than added speculatively now — avoids
  unused columns sitting around before there's code to read/write them.

New table `conversation_events` (Phase 0, already shipped) — append-only log of every inbound message and
outbound reply (tool calls / classifications / gate decisions to be added incrementally as those concepts
get built in later phases). This is what makes `orchestration_simulate` (§3.6) possible later: replay the
event log against a draft config and see what would have happened differently.

### 3.2 Policy / config layer (L2)

Tables (new or consolidating existing ones): `segments`, `objection_responses` (replaces
`objectionPlaybooks` + the dead `ObjectionIntelligenceEngine.PLAYBOOKS` constant), `stage_definitions` +
`exit_criteria`, `pricing_rules`/`negotiation_rules`/`escalation_rules` (keep existing tables, just make
them the only read path), `tone_profiles` (from `aiAgentProfiles`), `prompt_fragments`.

Every row carries `org_id`, `version`, `is_active`, `updated_by`, `updated_at` — matching the feature-flag
vendor precedent (ConfigCat/LaunchDarkly) the research points to.

### 3.3 Capability layer (L3)

Existing tools (`search_products`, `generate_artifact`, `escalate_to_human`, `draft_product_enquiry`, etc.)
are kept, but **scoped per stage** via `stage_definitions.allowed_tools` — a lead in early qualification
doesn't get `generate_artifact` offered at all, which both improves reliability (less tool-selection
confusion, a named failure mode in the research) and is itself MCP-editable.

### 3.4 Deterministic gates (L4)

**Phase 3 implementation note (2026-09-15)**: `propose_stage_change`'s gate now exists and is wired into
the real, live `stage-progression.service.ts` — see `03-task-tracker.md` Phase 3 entry for full detail.
`must_read_before_write` and the deadlock-linter replacement are deferred to Phase 4 (they need Phase 4's
new turn loop / engine deletion to make sense). **The seeded exit criteria are drafts pending owner
review** — do not assume they're correct business logic.

Pure functions, no model calls, run before any mutation:
- `propose_stage_change(lead_id, to_stage, evidence[])` — checks `evidence` against
  `stage_definitions.exit_criteria` for the target stage. This directly extends the existing
  `stage-progression.service.ts` logic (already the right shape) rather than replacing it.
- `must_read_before_write` — no mutation of a lead the agent hasn't loaded current state for (catches races;
  directly from the research's cited paper).
- Price/discount approval gates — extend the existing `approvalRequests` flow to be a hard gate, not a
  prompt-level instruction the LLM might skip.

This is the single most evidence-backed recommendation in the research (arXiv 2607.07405: +12.4pp task
success, replicated, 100%-precision gate) and it's the most likely fix for "leads get stuck / misrouted" —
today the system has *linters* that detect deadlocks after the fact (`process-deadlock-linter.service.ts`);
gates *prevent* them before they happen.

### 3.5 Generation (L5)

One prompt assembler, one place. Built just-in-time per turn from: `lead_state` (facts, stage, segment),
the retrieved playbook/objection-response/products from step 2, and `tone_profiles`. No more three
prompt-building sites (findings §1).

### 3.6 MCP config management (fixes the "settings don't matter" complaint at the root)

**Phase 2 implementation note (2026-09-15)**: the versioning primitive (`version`/`updated_by`/
`updated_at`) described below now exists on all 6 live config tables, and `version` genuinely increments
on every write. The full `orchestration_*` consolidated tool set and the draft→simulate→publish→rollback
workflow are deferred to ship together with Phase 4 — `orchestration_simulate`'s whole point is replaying
against the new engine, which doesn't exist yet; building it against the old `ai-agent.service.ts` now
would mean testing against code that's about to be deleted. See `03-task-tracker.md` Phase 2 entry for
full rationale. The design below is unchanged as the target; only the build timing moved.

One NestJS `orchestration_config` API owns validation, versioning, and audit — MCP is a thin transport over
it, per the research's explicit warning that "annotations are untrusted, MCP is a transport not a safety
boundary." Consolidated, intent-shaped tools (not 40 thin CRUD endpoints):

- `orchestration_get_config`, `orchestration_upsert_segment`, `orchestration_upsert_playbook`,
  `orchestration_upsert_objection_response`, `orchestration_upsert_stage`,
  `orchestration_simulate`, `orchestration_publish`, `orchestration_rollback`, `orchestration_diff`.

**Draft → simulate → publish**: an edit lands in `draft` state; `orchestration_simulate` replays saved real
conversations (from `conversation_events`) against the draft and shows what would change; `publish` creates
an immutable versioned snapshot; `rollback` restores a prior one. This is the mechanism that stops the
khichdi from regrowing — every future change (by me, by you, by any future Claude session) has to pass real
conversations before going live, instead of being a blind edit hoping it doesn't break something else.

This directly answers your original ask: "kal ko agar user MCP ke through mujhe bole ki pura orchestration
setup kar de, aur time-to-time update kare" — that's exactly what this API is for, and the
simulate/publish/rollback loop is what makes it safe to let an agent do that repeatedly over time without
the system decaying back into a mess.

---

## 4. Segmentation rebuild

- Structured output only, temperature 0: `{segment_id, confidence, reason, evidence_message_ids[]}` —
  reason field *before* the label (forces the model to justify, improves accuracy, gives an audit trail).
- **Grounded in a deterministically-assembled fact bundle** — order history, ticket size, city/region,
  product categories viewed, language register, enquiry source — not raw chat text alone. This is the
  single most likely fix for "no accuracy": today's classifier judges the last 20 messages' text only.
- Confidence gates: ≥0.8 auto-apply · 0.5–0.8 apply as provisional + flag for owner review in the
  dashboard · <0.5 keep previous segment, ask a qualifying question instead of guessing.
- Re-classify on events (first message, stage change, order, every 5 new messages), not gated behind a
  brittle EN/HI keyword regex like today.
- Store `segment_history` with `taxonomy_version` stamped, so "the model got worse" is distinguishable from
  "we changed the segment definitions."

### 4a. Confirmed current-state finding: THREE independent, uncoordinated segment writers (2026-09-19)

Read-only code investigation (no changes made) found the root cause is worse than "one bad classifier" —
there are three separate mechanisms writing what is conceptually the same "customer segment," none aware
of each other:

1. **`NurtureClassifierService`** (`backend/src/modules/nurture/services/nurture-classifier.service.ts:75`)
   — one LLM structured-output call per inbound message (gated by a keyword-regex "did anything change"
   check, `shouldRunNurtureClassify`), judging only the **last 20 chat messages' text**, against segment
   rows whose only classification signal is a freeform `description` string (no `classification_criteria`/
   keywords/examples columns exist on `nurture_segments` at all — confirms §4's fact-bundle-not-raw-text
   diagnosis). Writes `leads.segmentId`. Runs **synchronously, blocking the reply pipeline**, on every real
   customer inbound turn (`ai-agent.service.ts:1202`, inside `handleAggregatedMessages`).
2. **Goal Engine's `customerSegment` extraction field** — not a separate service at all: every active goal
   node's `extractionSchema.properties` (which can include a `customerSegment` enum) gets dynamically merged
   into the **same `update_lead_info` tool schema the main reply-drafting LLM call already uses**
   (`ai-agent.service.ts:2521-2553`), persisted by `GoalExtractionService.parseAndPersistExtraction` into
   **`leadStates.extractedData.customerSegment`** — a different table/column from `leads.segmentId`/
   `nurture_segments`. This value actively **drives DAG edge gating**
   (`ProcessGoalManagerService.evaluateCondition`, condition shape `{field:'customerSegment', operator, value}`)
   and is consulted by `SemanticMemoryService` to fast-forward/skip discovery goals — so it's not inert,
   it's load-bearing on live conversation branching, right alongside (not coordinated with) axis #1.
3. **CSV-import keyword mapper** — `mapLeadTypeToCustomerSegment` in
   `backend/src/modules/leads/utils/import-extracted-facts.util.ts:48-69`, a deterministic string map used
   only when bulk-importing leads, writes the same `extractedData.customerSegment` key as #2 via a totally
   different (non-LLM) path.

No accuracy eval exists anywhere in the repo for any of the three (confirmed by search — only unit specs
for helper/schema logic, none testing classification correctness against real conversations).

**Implication for §4's design**: the segmentation rebuild is not just "make the one classifier smarter" —
it needs an explicit decision on whether Goal Engine's DAG-gating consumer of `customerSegment` (mechanism
#2) is kept, migrated to read the new grounded classifier's output, or retired alongside Goal Engine itself
(recall §0/§2: Goal Engine DAG is slated to die in this redesign, so #2 must be replaced by *something* the
DAG-successor state machine reads, not silently dropped, or DAG-equivalent gating conditions in production
processes like "Ankit Singhal" — see §5b — will silently stop firing). **Not yet decided; needs an explicit
owner call before any implementation touches live classification behavior.** See
`06-current-state-and-resume-guide.md` for the plain-language version of this finding.

## 5. Product discovery rebuild

- Add a `kind: 'text'` row to `productEmbeddings` (schema already supports this — the unique index on
  `(productId, kind)` was built for exactly this and is simply unused today).
- Fuse at query time: `l2((l2(image_vec) + l2(text_vec)) / 2)` — the Elastic-benchmarked approach, ~1.5x
  recall over image-only, doubles embedding cost only (inference cost unchanged).
- **Keep the dealer's own product text as the text embedding input** — do not replace with VLM-generated
  captions (measured worse than human-written in the research). Use a VLM only to extract structured
  attributes (vein pattern, base colour, finish) into real filterable columns, as an addition, not a
  replacement.
- Marble/granite is close to the best-case scenario for this: the differentiator is entirely visual, and
  SKU names carry almost no retrievable text semantics.
- Make text/image fusion weight a tenant-level L2 config row (MCP-tunable), starting around text-weight
  0.65 per the cited literature, tuned per catalog.
- Wire this into `ProductsService.aiLookup`'s existing pass structure — replace the pure-Meilisearch
  text pass with hybrid `tsvector` + vector + RRF.

## 5b. Segment playbooks — the second axis alongside stage (added 2026-09-19)

Investigated the real, live "Ankit Singhal" production process (via read-only production DB access —
see `sync_db.sh` for tunnel credentials) to answer the owner's question: "can stage exit-criteria alone
handle genuinely different types of customers?" **Answer: no — it's a second axis, not covered by
stage-criteria at all.**

The real process branches into 7+ customer segments (Home buyer, Builder/Project client, Architect/
Interior Designer, Marble Dealer/Reseller, Marble Fitter, Tiles Dealer, Export (Indian), plus an
international sub-branch with its own CIS/Poland split), and **each segment needs**:
- Different required fields to extract (a home buyer needs `budgetRange`/`bathroomMaterial`; a builder
  needs `project_stage`/`laying_start_timeline`; an international exporter needs `qualityGrade`/
  `shippingPort` — completely different vocabularies, not a subset/superset relationship).
- A different tone/script — Hinglish "ji" for home buyers vs. formal English "Mr. [Name]" for
  international buyers; different objection-handling scripts (a builder's "same lot/wastage" concern
  vs. a home buyer's "mehnga hai/local se le lenge" concern); different units and currency for
  international (sqm/CBM, USD) vs. domestic (sqft, INR).
- A different handoff contact (Manvendra ji for builders, Priyanka ji for exports, Ankit Sir for
  consultancy).

This is real, necessary business complexity that already exists in production today — the redesign's
job is to represent it safely (versioned, MCP-editable, no mid-loop prompt/tool rebuilding), not to
avoid it. **Not over-engineering**: building this now would be over-engineering only if the complexity
didn't already exist; it does, encoded as giant hand-written per-node prompts in the Goal Engine DAG
today, which is exactly the fragile, hard-to-edit-safely form this whole redesign exists to fix.

**Design**: a new `segment_playbooks` table (org_id × segment_id, unique), keyed off the *existing*
`nurture_segments` taxonomy (not the Goal Engine's own separate ad-hoc `customerSegment` enum field
found inside the process's extraction schema — that's a second, uncoordinated "what type of customer
is this" system, worth consolidating later). Each row carries `requiredFields` (replaces a goal-engine
node's `extractionSchema`), `toneGuidance` (replaces a node's giant `description`), and a handoff
contact. `objection_playbooks` gained a nullable `segment_id` (null = applies to every segment, same
pattern as `aiBehaviorRules.agentId`) so objection responses can be segment-specific too, with the
Retrieve step preferring a segment-specific match over the generic one for the same objection type.

Implemented in `RetrieveService` (Phase 4c, extended): `retrieve()` now takes a `segmentId` parameter,
resolves the matching `segment_playbooks` row alongside the objection response, and the objection
matching itself is now segment-aware (segment-specific row wins, falls back to the generic row).
Still additive-only — not wired into the live turn.

## 6. Pipeline / stage progression

Smallest-delta area — already the most solid subsystem. Changes:
- Add `exit_criteria` (machine-checkable facts) to `stage_definitions`, replacing/extending
  `stageProgressionRules`.
- Make `propose_stage_change` the only path to a stage move, gated by L4 (§3.4) instead of the current
  passive "rule listens for a signal and applies it" model.
- Replace `process-deadlock-linter.service.ts` + `deadlock-diagnosis.service.ts` with a simple scheduled
  SQL query: `time_in_stage > threshold` → follow-up/escalate. Cron, not agent cognition.
- Unify with the goal-DAG's separate "stuck process" concept per §2 — there's only one stage/progress
  concept after this, so there's only one way to get stuck and one way to detect it.

---

## 7. What to build, in order

Matches the research's dependency ordering, mapped onto VentaIQ specifics:

1. **Resolve the `business_rules.ts` `processes`/`flowGraphs` open gap** (findings §12) before anything
   else — must know if this is a second hidden process system before building L1/L2 on top of it.
2. **Phase 0 — safety net**: start logging real conversations into a `conversation_events`-shaped log now
   (even before the rest exists), so there's real data to build `orchestration_simulate` against later, and
   a baseline to compare the new system's replies against the old system's replies on the same inputs.
3. **Phase 1 — L1 unified `lead_state`**: merge `leads`'s CRM columns + `leadStates` into one row; migrate
   `aiMemory`/`extractedData` into one `facts` jsonb. Nothing else is testable until this exists.
4. **Phase 2 — L2 config tables + management API + `orchestration_simulate`**, seeded from today's
   `objectionPlaybooks`/`aiBehaviorRules`/`pricingRules`/etc. Build simulate before the new engine, so the
   engine has a target to pass against real historical conversations.
5. **Phase 3 — L4 gates + `propose_stage_change`**: fully deterministic, testable with zero LLM calls,
   should measurably reduce stuck/misrouted leads on its own even before the rest ships.
6. **Phase 4 — L5 four-step turn loop**, replacing `ai-agent.service.ts`. Delete
   `goal-engine/*`, `escalation-arbiter/*`, `objection-intelligence.engine.ts`,
   `context-builder.service.ts`, `goal-prompt-builder.service.ts` in this phase.
7. **Phase 5 — segmentation rebuild** (§4).
8. **Phase 6 — multimodal product search** (§5) — independent of 1–5, can run in parallel on a separate
   track.
9. **Phase 7 — MCP surface finalize**: ship the `orchestration_*` tools, fix/rename `update_nurture_playbook`,
   retire the tools that pointed at deleted services.

---

## 8. Rollout / cutover strategy — DECIDED with owner (2026-09-15)

**Owner decision**: only ONE organization is actually live/production right now — the org already connected
to this session's VentaIQ MCP server. Every other account in the system is dummy/trial. So the "org-by-org,
smallest-risk-first" caution from the research doesn't apply here — there is only one org that matters, and
it's the one we're building for. Owner explicitly asked for a **direct cutover** to that org once the system
is built, not a staged multi-org rollout.

Adjusted plan:
- **Build the whole system together** (all phases in §7), not Phase-3-first-standalone — owner's explicit
  choice over shipping deterministic gates alone first.
- **No shadow-mode waiting period, no org-by-org staging** — ship straight to the one real org once ready,
  configured with whatever settings are relevant to it specifically (not generic defaults meant to cover
  many tenants).
- **Still keep the cheap safety net that costs nothing extra**: `orchestration_simulate` replaying real
  saved conversations against the new system before flipping traffic over is part of the architecture
  anyway (§3.6) — use it once, right before cutover, as a sanity check. This is not the multi-week
  shadow-mode the research suggested for a multi-tenant rollout; it's a fast pre-flight check, consistent
  with "direct cutover."
- **Keep old tables/code readable (not hard-deleted) until the new system is confirmed working** on real
  traffic for a few days — cheap insurance, doesn't slow down the cutover itself, just means "don't `DROP
  TABLE`/delete files the same day."
- Feature-flag the cutover for this one org anyway (single boolean), so a bad regression is a flag flip,
  not an emergency redeploy.

---

## 9. Explicitly NOT doing

(Carried from the research, all with cited reasoning in `04-market-research-and-best-practices.md`)

- ❌ Adopting LangGraph/CrewAI/OpenAI Agents SDK — the problem is too much abstraction already, not too
  little; build on the LLM API directly like the current provider layer already does.
- ❌ Multi-agent handoffs — one channel (WhatsApp), one domain (marble/granite sales), one language
  register; single-agent is right here.
- ❌ Rebuilding the DAG in a "nicer" form — this is the exact thing Decagon publicly walked away from.
- ❌ A separate escalation-arbiter-style service — escalation is a tool call, gated like any other mutation.
- ❌ VLM-generated product descriptions replacing dealer copy.
- ❌ A dedicated vector database — pgvector handles this catalog size (10³–10⁴ SKUs) comfortably.
- ❌ Using an LLM to validate/judge anything a pure function can check deterministically.

---

## 10. Open questions for owner sign-off

**Answered by owner (2026-09-15):**

2. ✅ **Segment taxonomy**: keep the existing `nurtureSegments` org-configured taxonomy as-is — just make
   classification against it reliable (grounded features, confidence gating). No redefinition.
4. ✅ **Rollout pace**: direct cutover, no shadow-mode/org-by-org staging — see §8, only one org is real.
5. ✅ **Which org goes first**: the single org already connected via the VentaIQ MCP server (the only real
   production org — everything else is dummy/trial).
6. ✅ **Timeline/sequencing**: build the whole system together, not Phase-3-first-standalone.

1. ✅ **`business_rules.ts` `processes`/`flowGraphs` gap — RESOLVED (2026-09-15)**, see
   `01-current-architecture-findings.md` Q12 follow-up for full evidence. Short version: `processes` is
   dead/orphaned (unused import, zero queries — drop it). `flowGraphs` is very likely **the actual "DAG
   view" the owner meant in the original complaint** — a real dashboard screen
   (`frontend/src/app/dashboard/layout.tsx` + `operations.service.ts`) lets someone visually edit a
   flow and save it to `flowGraphs`, but **the runtime chat engine never reads `flowGraphs` at all** — it
   executes `process_definitions.nodes`/`.edges` instead, a completely separate table. So the visual DAG
   editor the owner most likely looks at when they say "DAG view" may not be the thing actually driving
   AI behavior. Decision for the redesign: delete `flowGraphs`, and if the visual flow-editor UI is worth
   keeping, repoint it at the new `stage_definitions`/`exit_criteria` (L2) instead of an orphaned table —
   there must be exactly one DAG/flow concept, not two.

**Still open — need input before the relevant phase starts:**

3. **Stage exit criteria** — what are the actual machine-checkable facts per pipeline stage for this org
   today (e.g. what concretely counts as "qualified" vs "negotiating" vs "won")? This needs the owner's
   domain input — will ask once Phase 1/2 reach the point of defining `stage_definitions.exit_criteria`,
   pulling the org's *current* stage list from the DB first as a starting point for that conversation.
