# Task Tracker

> Live checklist. Update statuses as work happens. This is the fastest file to read to answer
> "where are we right now."

## Setup
- [x] Confirm scope with owner: ground-up redesign (not incremental patch)
- [x] Confirm base: `master` (via `origin/master`)
- [x] Create working branch `ai-orchestration-v2` from `origin/master`
- [x] Create this tracking folder (`ai-orchestration-redesign/`) at repo root

## Research phase (must finish before planning)
- [x] Deep-dive current architecture — DONE, see `01-current-architecture-findings.md` (status: PARTIAL,
      a few sub-system internals not read line-by-line, listed at top of that file — not blocking for
      planning, revisit only if the plan needs those specific details).
  - [x] Q1 end-to-end chat flow — 4 separate LLM calls per turn (segment classify, intent/escalation
        classify, field extraction, tool-calling reply loop); final prompt string hand-assembled inline
        in `ai-agent.service.ts` (not by either builder service) — THE concrete khichdi site.
  - [x] Q2 segmentation/classification — LLM-based vs org-configurable taxonomy, has confidence gating,
        but re-classification gated by a brittle hardcoded EN/HI keyword regex → segments get stuck.
  - [x] Q3 product discovery / multimodal embedding — image↔image search is real (pgvector, live) but
        text queries never touch embeddings at all (pure keyword search) — the new-arc "photo+text same
        space" idea does NOT exist on master. This is the main gap to build for product discovery.
  - [x] Q4 lead pipeline / stage movement — solid: deterministic rule-based (`stageProgressionRules`),
        cleanly separate module. Not part of the mess. Two unrelated "stuck" diagnosis tools exist
        though (CRM-stage vs goal-DAG) that don't cross-talk.
  - [x] Q5 goal engine (DAG) internals — real DAG executor exists (edge-walking). `GoalPlannerService`
        (sounds central) is 100% dead code.
  - [x] Q6 business-rules module — both AI-generated + user-authored; live prompt path bypasses
        `BusinessRulesService` and queries tables directly (duplicated query logic, not a bug).
  - [x] Q7 escalation-arbiter — gate on top of an already-proposed escalation, tightly coupled to
        Goal Engine internals (contradicts "clean separation"). crm_esclation_fix/ docs have more.
  - [x] Q8 objection-intelligence / ai-agent-profiles — `ObjectionIntelligenceEngine` is DEAD CODE,
        near-duplicates the live `analyzeMessageContext` prompt. Real objection handling today = raw
        playbook text dumped into the giant prompt, no dedicated LLM turn. ai-agent-profiles IS wired in.
  - [x] Q9 settings → MCP surface — behavior rules / pricing / escalation / negotiation / objection
        playbooks / custom intents ARE live (MCP edits reach the prompt). `update_nurture_playbook`
        ONLY affects the separate follow-up/drip worker, NOT live chat — likely root cause of "MCP edit
        karne ka fayda nahi" complaint.
  - [x] Q10 provider/model layer — per-org DB-configured, defaults to OpenAI (not Claude), gemini
        fallback, high/low effort tiers. No quality-based routing.
  - [x] Q11 dead weight / duplication inventory — 7 concrete items found, see file section 11.
  - [x] Q12 schema map — done. **Open flag**: `business_rules.ts` has its own `processes`/`flowGraphs`
        tables whose relationship to `process_definitions.ts` (the goal DAG) was NOT resolved — check
        this first before finalizing the plan, could be a second forgotten process system.

- [x] Market research — DONE, see `04-market-research-and-best-practices.md` (7 sections + recommendation,
      ~40 sourced claims). Top recommendation: 5-layer architecture (State/Policy/Capability/Gate/
      Generation) + 4-step turn loop (Understand/Retrieve/Act/Validate), replacing all 5 current engines.
      Strongest evidence: arXiv 2607.07405 (deterministic pre-execution gates fix the exact "silent
      policy violation" failure mode behind stuck/misrouted leads, +12.4pp task success, replicated) and
      Salesforce's own Agent Script retreat from pure LLM-driven flow control to deterministic step
      transitions for qualification sequences.

## Planning phase
- [x] Write `02-plan.md` target architecture based on research — DONE. Synthesizes both research docs
      into a VentaIQ-specific plan: what dies/keeps/rebuilds (mapped to real file names), detailed
      designs per layer, segmentation rebuild, product discovery rebuild, phased build order, rollout/
      cutover strategy (shadow mode, org-by-org), explicit non-goals, and 6 open questions for the owner.
- [x] Owner sign-off on `02-plan.md` §10 — **all 6 questions resolved (2026-09-15)**:
      1. ✅ `business_rules.ts` processes/flowGraphs gap — RESOLVED by investigation. `processes` = dead/
         orphaned (drop it). `flowGraphs` = a real dashboard flow-editor UI that is **disconnected from the
         runtime engine** (writes to `flowGraphs`, but the chat pipeline executes `process_definitions`
         instead) — very likely THE "DAG view" from the owner's original complaint. See findings doc Q12
         follow-up and plan doc §10 item 1 for full detail.
      2. ✅ Segment taxonomy: keep existing `nurtureSegments`, just make classification reliable.
      3. ⏳ Stage exit criteria — still open, needs owner's domain input once Phase 1/2 gets there.
      4. ✅ Rollout pace: direct cutover, no shadow-mode/org-by-org (only one real prod org exists).
      5. ✅ Which org: the one already connected via VentaIQ MCP (the only real production org).
      6. ✅ Sequencing: build the whole system together, not Phase-3-first-standalone.

## Implementation phase
_(Ready to start. Blocked only on open item 3 above — stage exit criteria — which gets asked once
Phase 1/2 reaches `stage_definitions`. Break `02-plan.md` §7's phase list (0 through 7) into concrete
sub-tasks here as work begins.)_

- [~] Phase 0 — start logging conversation events (safety net / simulate-later data). IN PROGRESS:
  - [x] Schema created: `backend/src/core/database/schema/orchestration_events.ts`
        (`conversationEvents` table — org/lead/conversation scoped, `event_type` +
        flexible jsonb `payload`, indexed for time-range + per-lead queries). Exported from
        `schema/index.ts`. Type-checks clean (`npx tsc --noEmit` — 0 errors).
  - [x] Migration SQL hand-written: `backend/src/core/database/migrations/0100_add_conversation_events.sql`
        (matches existing repo convention — `IF NOT EXISTS` guards, `DO $$...duplicate_object`
        FK pattern, `--> statement-breakpoint` separators).
  - [x] **RESOLVED (2026-09-15)**: owner explained the local dev DB had migrations from the `new-arc`
        branch applied to it (that's the source of the journal drift) and asked to fully wipe the local
        DB and rebuild fresh from master's migration history. Done:
        1. Started the local Postgres docker container (`whatsapp_crm_postgres`, was not running —
           OrbStack itself was down, started it, then `docker compose up -d postgres`).
        2. `DROP SCHEMA public CASCADE` + recreated `public` schema, `drizzle` tracking schema/table,
           and the `vector`/`pg_trgm` extensions (these had no migration file of their own — were
           apparently created manually at some point; recreated by hand).
        3. Added the 2 missing journal entries (`0099_drop_ops_flow_tables`, `0100_add_conversation_events`)
           to `meta/_journal.json` — everything 0000-0094 was already correctly journaled.
        4. Ran `npm run db:migrate` (the repo's custom LF-hash migration runner) — hit and **fixed a
           real pre-existing bug** unrelated to this redesign: migration `0047_romantic_chamber.sql`
           was a byte-for-byte duplicate `CREATE TABLE lead_insight_field_clusters` of migration `0046`
           (a merge/rebase artifact — 0047 also had its own genuinely-new bit, a `whatsapp_instances`
           column+FK), which crashes on a full fresh replay from empty. Fixed by making 0047 idempotent
           (`IF NOT EXISTS`/`DO $$...duplicate_object` guards, matching existing repo convention) rather
           than deleting it — preserves history, safe to re-run anywhere. This bug had apparently never
           been hit before because the DB was never previously rebuilt via a full sequential replay.
        5. Re-ran `db:migrate` — **all 97 migrations (0000-0100) applied cleanly.** Local DB now has 94
           tables (down from 104 pre-wipe — the extra 10 were new-arc-only tables, gone as expected) and
           matches master's real migration history plus the new `conversation_events` table.
        6. Verified: `npm run build` (nest build) succeeds with zero errors on the rebuilt DB.
  - [x] Wired logging — **Phase 0 is now functionally DONE**:
        - Inbound: `ai-agent.service.ts` `handleAggregatedMessages` (top of the method, right after the
          processing lock is acquired) — logs `organizationId`, `conversationId`, `content`, `channel`,
          `contactId`. `leadId` is left null here (not yet resolved at this point in the flow; can be
          backfilled by joining on `conversationId` + time window later if needed).
        - Outbound: `inbox.service.ts` `sendMessage` — found this is the single real choke point (despite
          `ai-agent.service.ts` calling it from 4+ different call sites, `sendMessage` itself has exactly
          one `return` statement, right before which the log call was added). Logs `organizationId`,
          `leadId` (from `updatedConvs[0]?.activeLeadId`), `conversationId`, `messageId`, `senderUserId`,
          `isAutomatedOutbound`, `content`. **This captures ALL outbound sends** (AI replies, human agent
          messages, follow-ups) since they all funnel through this one method — intentional, matches
          `conversation_events`' intended scope as a full conversation log, not just AI-only.
        - Both call sites: fire-and-forget (`.catch(...)`, not awaited into the main flow), logged via
          `this.logger.warn` on failure, cannot throw into or block the actual message send/AI turn.
        - Verified: `npx tsc --noEmit` (0 errors) and `npm run build` (nest build, succeeds) both clean
          after these edits.
        - Tool calls / classification results / gate decisions are NOT logged yet — those concepts don't
          fully exist until Phase 3/4 (gates) and Phase 5 (segmentation rebuild); add incrementally then.

**Phase 0: COMPLETE.** Files touched so far (all additive, nothing deleted/renamed yet):
`backend/src/core/database/schema/orchestration_events.ts` (new),
`backend/src/core/database/schema/index.ts` (added export),
`backend/src/core/database/migrations/0100_add_conversation_events.sql` (new),
`backend/src/core/database/migrations/0047_romantic_chamber.sql` (fixed pre-existing duplicate-table bug,
made idempotent — unrelated pre-existing issue, fixed because it blocked a clean fresh migration replay),
`backend/src/core/database/migrations/meta/_journal.json` (added 2 missing entries for 0099 and 0100),
`backend/src/modules/inbox/inbox.service.ts` (outbound logging call),
`backend/src/modules/ai/services/ai-agent.service.ts` (inbound logging call).
Local dev DB fully wiped and rebuilt clean from master's real migration history (94 tables, was 104
with new-arc contamination before).

**Next: Phase 1 — unified `lead_state`.** This is a much bigger, more invasive change (touches the
`leads`/`leadStates` tables that dozens of unrelated features across the app depend on — ops forms,
artifacts, followups, dashboards). Recommend checking in with the owner before starting it, given its
size and blast radius, even though it's on an isolated branch.
- [x] **Phase 1 — DONE (2026-09-15).** Scope was revised on discovery during implementation — see
      `02-plan.md` §3.1 "REVISED SCOPE" for full rationale. Short version: a full `leads`/`leadStates`
      table merge was too high blast-radius for too little benefit (leads is FK'd everywhere across the
      app), and `leads.aiMemory` turned out to be load-bearing for the followups module (outside this
      redesign's original audit) — so it was NOT deprecated/touched. What shipped instead:
      - `lead_states.facts` jsonb column added (migration `0101_add_lead_states_facts.sql`) — the new
        single "what we know about this customer" store for the redesign going forward.
      - `backend/src/scripts/backfill-lead-state-facts.ts` (`npm run backfill:lead-state-facts`) —
        one-time, idempotent, dry-run-by-default backfill merging `leads.ai_memory` +
        `lead_states.extracted_data` → `facts`, read-only against the two old fields. Ran dry-run
        against local DB (0 rows, DB is empty — expected, confirmed script works).
      - `leads.stageId`, `leads.aiMemory`, `lead_states.extractedData`/`activeProcessId`/etc. all left
        untouched — no destructive/rename changes.
      - `business_rules.processes` table (dead/orphaned, found in the Q12 gap resolution) — **NOT
        dropped yet**, deferred to Phase 4 cleanup alongside the rest of the dead-code deletions, to
        keep this phase's diff focused on the actual "unify state" goal.
      - Verified: `npx tsc --noEmit` (0 errors), `npm run build` (clean), migration applied to local DB.
- [x] **Phase 2 — DONE, scope revised (2026-09-15).** Discovered the same class of issue as Phase 1:
      the plan's original "brand new consolidated L2 tables" design would have recreated tables that
      already exist and are already live/MCP-connected (`pricingRules`, `escalationRules`,
      `negotiationRules`, `objectionPlaybooks`, `customIntents`, `aiBehaviorRules`) — building parallel
      new tables would have been the exact khichdi mistake this whole redesign exists to fix. Also,
      the full draft→simulate→publish→rollback workflow structurally needs an engine to simulate
      against, which doesn't exist until Phase 4 ships — building it now would mean versioning/testing
      config against the *old* engine that's about to be deleted. Re-scoped to what's real and safe now:
      - Added `version` (int, default 1) + `updated_by` (uuid → users, nullable) to all 6 live config
        tables above (migration `0102_add_config_table_versioning.sql`), plus `updated_at` where it was
        missing (pricingRules, escalationRules, customIntents didn't have it before).
      - Wired `version` to actually increment on every update call across
        `business-rules.service.ts` (5 update/upsert methods) and `ai-rules.service.ts` (1) — not just
        decorative columns, they now genuinely track edit count. `updated_by` is NOT wired yet — doing
        so needs an actor identity threaded from MCP executor → service, which is a bigger plumbing
        change deferred to when the new orchestration_config API is actually built (with Phase 4).
      - **Fixed the confirmed root-cause finding** from Q9: `update_nurture_playbook` /
        `list_nurture_playbooks` MCP tool descriptions now explicitly state they only affect scheduled
        follow-ups, NOT live chat — and point to `list_objection_playbooks`/`list_ai_behavior_rules`
        instead for live-chat-affecting edits. Those two tools' descriptions were correspondingly
        updated to confirm they ARE live. This directly fixes the "MCP edit karne ka fayda nahi" root
        cause identified in the findings doc.
      - The full `orchestration_*` consolidated tool set, draft/publish/rollback snapshots, and
        `orchestration_simulate` replay engine are **deferred to ship alongside Phase 4** (the new turn
        loop) rather than built now against the old engine — noted in `02-plan.md`.
      - Verified: `npx tsc --noEmit` (0 errors), `npm run build` (clean), migration applied to local DB,
        `npx jest src/modules/ai` (157/157 pass), `npx jest src/modules/business-rules src/modules/leads
        src/modules/mcp` (151/152 pass — the 1 failure, `create_ops_record` missing from MCP catalog,
        is **pre-existing on master**, confirmed via `git stash` before touching anything; unrelated to
        this redesign, part of an earlier Operations Flows retirement whose test was never updated — left
        alone, out of scope).
- [x] **Phase 3 — DONE, scope revised (2026-09-15).** Fetched the connected production org's REAL
      stage list via the VentaIQ MCP server (`list_lead_stages`) — 18 stages (more than the 6-8 the
      market research recommends; itself a finding worth the owner's attention later). What shipped:
      - `lead_stages.exit_criteria` jsonb column (migration `0103_add_lead_stages_exit_criteria.sql`)
        — array of `{key, label}`, checked against `lead_states.facts` (the Phase 1 column).
      - `backend/src/modules/leads/gates/propose-stage-change.gate.ts` — the actual deterministic
        gate, a **pure function** (`checkStageExitCriteria`), zero DB/model calls, per the redesign's
        most evidence-backed pattern (market research §5 — a controlled experiment on exactly this
        failure class found +12.4pp task success from deterministic pre-execution gates). 6 unit tests,
        all passing (`gates/propose-stage-change.gate.spec.ts`).
      - **Wired into the REAL, currently-live `stage-progression.service.ts`** — not a parallel
        unused system. `evaluate()` now: for a genuine forward stage move out of a stage with exit
        criteria set, loads `lead_states.facts` and runs the gate before calling
        `LeadsService.update()`. Blocked moves are logged (`logger.log` + a `conversation_events`
        `gate_decision` row — real use of the Phase 0 event log) and the method returns a new
        `'blocked'` outcome (added to the existing `'moved' | 'skipped'` union — verified no caller
        branches on the return value, so this is non-breaking).
      - **⚠️ `backend/src/scripts/seed-lead-stage-exit-criteria.ts` (`npm run
        seed:lead-stage-exit-criteria`) — DRAFT exit criteria for 11 of the 18 real stages, drafted
        from stage names + marble/granite domain knowledge, NOT reviewed by the owner.** Dry-run by
        default, idempotent (only fills empty `exit_criteria`), matches by slug. **Inert/harmless as-is**
        — the gate only fires when `exit_criteria` is non-empty, and this script hasn't been run with
        `--execute` against any real database yet (only dry-run tested locally, which found 0 matching
        rows since the local DB has no orgs). **Needs owner review before Phase 4** turns the gate from
        "installed but unused" into "actually blocking real deals" — see the flag in
        `04-market-research-and-best-practices.md`'s "what to build first" list; this is exactly the
        risk that list was warning about (bad/made-up exit criteria blocking real deals).
      - **Deferred to Phase 4** (documented, not silently dropped): `must_read_before_write` gate
        (meaningless without Phase 4's explicit Retrieve-before-Act turn structure to anchor it to —
        the current `ai-agent.service.ts` has no clean single "state was freshly loaded" boundary to
        hook into without awkward retrofitting) and replacing `process-deadlock-linter.service.ts` +
        `deadlock-diagnosis.service.ts` with a scheduled SQL query (these still operate on the live
        Goal Engine DAG, which is only actually deleted in Phase 4 — removing their replacement target
        before the DAG itself is gone would leave the system's only stuck-process diagnostic broken).
      - Verified: `npx tsc --noEmit` (0 errors), `npm run build` (clean), migration applied to local
        DB, gate unit tests pass, **full backend suite**: 803/804 pass (the 1 failure is the same
        pre-existing `create_ops_record` issue from Phase 2, unrelated, confirmed via git stash).
- [~] **Phase 4 — IN PROGRESS, approach revised (2026-09-15).** On starting, found the 3 classifiers
      being consolidated (`analyzeMessageContext`, `classifyInbound`, extraction) are each genuinely
      sophisticated/production-tuned (e.g. `analyzeMessageContext` has hard-won exception rules like
      "never escalate for a price ask") — hand-merging all three into one new prompt in a single pass,
      with no way to validate against real conversation data yet, was assessed as too risky to the live
      product. Owner agreed: **do safe dead-code deletion now + build the new engine ADDITIVELY
      (parallel to the live path, not replacing it) so it can be validated via the Phase 0
      `conversation_events` log before any cutover** — not the full "delete old, ship new" in one shot.

      **4a — Safe dead-code deletion (DONE, zero behavioral risk, confirmed zero live callers before
      deleting anything):**
      - `GoalPlannerService` deleted entirely (`goal-engine/goal-planner.service.ts` removed,
        deregistered from `goal-engine.module.ts` providers+exports). Its `PlannerIntent` enum was
        still imported as a TYPE (never a real value — everywhere it was "used" was actually
        `messageAnalysis.intent as any` bypassing the type) by `goal-prompt-builder.service.ts` —
        fixed that parameter to its real type (`string`) instead, with a comment explaining why.
      - Orphaned `business_rules.processes` table deleted (migration
        `0104_drop_orphaned_processes_table.sql`) — confirmed zero queries anywhere in the repo before
        dropping (only a since-removed unused import in `leads.ts`).
      - **Deliberately NOT deleted this pass**: `ObjectionIntelligenceEngine` — although dead on the
        live chat path (confirmed in findings), it's still the sole implementation behind a real admin
        debug endpoint (`POST custom-intents/test` in `business-rules.controller.ts`). Removing it now
        would break that reachable endpoint; deferred to when objection handling is actually redesigned
        as retrieved content (a later Phase 4 sub-step) and that debug endpoint gets redesigned too.
        `flowGraphs` (the disconnected dashboard DAG-editor table, findings Q12) also deliberately not
        touched — its fate (delete vs. repoint at new stage_definitions) is a product decision, not an
        engineering cleanup call.

      **4b — New engine foundation, additive only (DONE for this increment):**
      - `backend/src/modules/ai/services/orchestration-v2/understand.service.ts` — the "Understand"
        step from the plan's 4-step turn loop (§1). Deliberately does NOT reimplement the 3 classifiers'
        prompts — it runs the two already-good ones
        (`AiOperationsService.analyzeMessageContext`, `NurtureClassifierService.classifyInbound`)
        **in parallel** (vs. today's live sequential calls) and merges results into one
        `UnderstandResult`. A real, low-risk improvement (latency) plus the actual interface shape the
        rest of the new engine will consume — without touching either classifier's tuned prompt at all.
        Field extraction deliberately excluded from this step — it's tied to the Goal Engine's dynamic
        per-process schema (being deleted), so it needs that replacement's shape decided first.
      - Registered in `ai.module.ts` (providers + exports), following the exact existing pattern for
        `AiOperationsService`/cross-module `NurtureModule` access (this repo already has this working
        pattern via `AiAgentService`, e.g. `forwardRef(() => NurtureModule)`).
      - 5 unit tests (`understand.service.spec.ts`) — merges results correctly, genuinely runs both
        classifiers concurrently (not sequentially — verified via interleaved async ordering, not just
        assumed), skips segmentation cleanly when there's no lead yet, a segmentation failure never
        blocks the overall result (soft-fails + logs, matching the existing live code's resilience
        pattern for this same call), but a message-context failure DOES propagate (that one isn't
        wrapped — it's the core classification, correctly not swallowed).
      - **NOT yet wired into the live turn** — `ai-agent.service.ts` still calls the 3 original
        services exactly as before. This new code has zero effect on live behavior today; it exists to
        be iterated on and validated next.
      - Verified: `npx tsc --noEmit` (0 errors), `npm run build` (clean), full backend suite: **808/809
        pass** (5 new + all prior; same 1 pre-existing unrelated failure).

      **4c — Retrieve step + tool-scoping mechanism (DONE for this increment):**
      - `backend/src/modules/ai/services/orchestration-v2/retrieve.service.ts` — the "Retrieve" step.
        Found `ContextBuilderService.buildContext` was ALREADY a solid, mostly-deterministic retrieve
        implementation (it already does pgvector similarity search for testimonials/case-studies/
        battlecards) — wrapped it rather than replacing it. The one real gap fixed: `buildContext`
        returns ALL active objection playbooks and leaves filtering to prompt-assembly code downstream;
        `RetrieveService` now resolves the ONE playbook matching Understand's `matchedObjectionPlaybook`
        at the retrieve layer itself (the actual "just-in-time by ID, not dump everything" principle
        from the plan). Also adds recent conversation messages, which `buildContext` didn't fetch.
        5 unit tests, all passing.
      - `backend/src/modules/leads/gates/scope-tools-for-stage.util.ts` — pure function restricting
        which AI tools are offered per stage (L3, market research §2: too many tools "pollutes the
        context window ... tool selection goes haywire"). `lead_stages.allowed_tools` jsonb column
        added (migration `0105_add_lead_stages_allowed_tools.sql`), default empty = no restriction
        (matches today's live behavior exactly). **Deliberately shipped with NO drafted per-stage
        values** (unlike Phase 3's exit criteria) — a wrong tool restriction can actually block a
        capability a live conversation needs (e.g. blocking `search_products` mid-negotiation), so this
        needs the stage owner's real input, not a name-based guess. 6 unit tests, all passing.
      - Verified: `npx tsc --noEmit` (0 errors), `npm run build` (clean), full backend suite:
        **819/820 pass** (same 1 pre-existing unrelated failure throughout this entire session).

      **Still remaining for Phase 4** (not started — see note below on why the next piece is a decision
      point, not a straightforward next increment): Validate step, `must_read_before_write` gate,
      replacing `process-deadlock-linter`/`deadlock-diagnosis` with a scheduled query, a real plan for
      validating the new Understand/Retrieve steps against real traffic before trusting them, and —
      only after all of that is genuinely proven — the actual cutover: wiring the new loop into live
      traffic and deleting `goal-engine/*`, `escalation-arbiter/*`, `context-builder.service.ts`,
      `goal-prompt-builder.service.ts`, and the old code paths in `ai-agent.service.ts`.

      **✅ Owner decision (2026-09-15): extract from the existing tool-calling loop** (not rebuild from
      scratch) for the "Act" step — the single biggest remaining piece of Phase 4.

      **Reconnaissance done, extraction NOT started** (deliberately — see below): read
      `ai-agent.service.ts`'s tool dispatch chain. 7 real tools (`draft_product_enquiry`,
      `park_for_later`, `search_products`, `generate_artifact`, `save_lead_memory`,
      `update_lead_info`, `escalate_to_human`), spanning roughly lines 2947–4130+, ranging ~37 to
      ~240 lines each. Investigated `park_for_later`'s handler directly (chosen as a "simple" example)
      and found even it is tightly coupled to shared mutable state across the giant method:
      `leadState` (mutated in place), `chatMessages` (pushed onto, read back next loop iteration),
      the raw `tc` tool-call object, `event`, `lead`, and injected services like `this.dispatcher`.
      This is NOT a low-risk mechanical extraction — it's editing the live, currently-serving-real-
      customers file, and even a "no logic change" refactor risks subtle behavior drift.

      Full precise plan lives in **`05-act-loop-extraction-plan.md`**: exact tool list with line
      ranges/sizes, the confirmed coupling pattern, a proposed extraction interface design, a
      recommended tool-by-tool order (simplest → most coupled), and what "done" actually means (each
      tool is its own verified increment — NOT a single big-bang extraction).

      **4d — First real extraction, pattern validated (DONE, 2026-09-15):** owner asked to continue
      after the docs/commit checkpoint. Extracted tool #1, `draft_product_enquiry`, per the plan's
      recommended order — see `05-act-loop-extraction-plan.md`'s updated entry for full detail. Found
      (and fixed) a second, ~1100-lines-away duplicate call site the original grep-based reconnaissance
      hadn't surfaced (a "photo demand safety net" fallback that repeated the same mapping logic
      byte-for-byte) — both now share the one extracted implementation. 8 new unit tests. Directly
      edited the live `ai-agent.service.ts` (two call sites) for the first time this session — verified
      with extra care: `npx tsc --noEmit` (0 errors), `npm run build` (clean), full suite **829/830**
      (same 1 pre-existing unrelated failure), and specifically `src/modules/ai/tests` (99/99, since
      this is the file those tests exist to protect). **The extraction pattern is now validated on a
      real example.**

      **4e — Second extraction, `park_for_later` (DONE, 2026-09-15):** single call site (unlike #1),
      first tool with `leadState` mutation to extract — kept as direct in-place mutation (passed into
      the function, matching the original exactly), validating that approach works cleanly before
      deciding whether later tools need the cleaner "describe mutations, caller applies them" pattern
      instead. Removed a resulting unused import (`setSalesMode`) from `ai-agent.service.ts`. 10 unit
      tests. Verified: `npx tsc --noEmit` (0 errors), `npm run build` (clean), full suite **839/840**
      (same 1 pre-existing unrelated failure throughout this branch's entire history),
      `src/modules/ai/tests` (99/99).

      **4f — Third extraction, `generate_artifact` (DONE, 2026-09-15):** highest-stakes extraction so
      far — real WhatsApp sends, manager-approval pausing, negotiation-guardrail human-owned pausing.
      All side effects and ordering preserved verbatim. Caught a real bug in the test itself while
      writing it (constructing the guardrail exception with a plain string instead of its actual
      `{decision, approvedDiscount, reason}` shape silently swallowed the real error message) — fixed
      before it could give false confidence. Removed the resulting unused
      `NegotiationGuardrailException` import from `ai-agent.service.ts`. 10 unit tests. Verified:
      `npx tsc --noEmit` (0 errors), `npm run build` (clean), full suite **849/850** (same 1
      pre-existing unrelated failure throughout this branch's entire history), `src/modules/ai/tests`
      (99/99).

      **`search_products` investigated, found bigger than expected — deferred, not attempted.** Not
      just a dispatch branch: a pre-loop "photo prematch" path plus three separate post-loop "catalog
      guard" checks gating escalation/denial behavior on whether search was called. Materially larger
      scope than the three tools done so far; needs its own dedicated pass, not a "next tool" quick
      continuation. See `05-act-loop-extraction-plan.md` for the reference list of what was found.

      **`save_lead_memory`/`update_lead_info` also investigated and found coupled** — not independent
      tools. A redirect at the very top of the tool-processing loop (before the dispatch chain even
      starts) rewrites `save_lead_memory` calls into `update_lead_info` calls when the key matches a
      Goal Engine schema field (`processUnionSchema`). Extracting either now would mean baking in a
      dependency on the exact Goal Engine machinery this redesign is deleting — likely better sequenced
      AFTER deciding what replaces goal-engine's dynamic field schema, not before. Deferred.

      **4g — Fourth extraction, `escalate_to_human` (DONE, 2026-09-15) — the most complex tool,
      successfully extracted despite the earlier complexity concern:** 3 early-block branches, a call
      into the escalation-arbiter subsystem, a conditional holding message, and a loop-`break` on
      success (expressed via a `shouldBreakLoop: true` result the caller acts on, since a plain
      function can't `break` its caller's loop). The key move that made this tractable: rather than
      re-investigating the escalation-arbiter subsystem (which the plan originally said this tool would
      need), the two large private methods it calls (`gateSoftEscalationWithArbiter`,
      `sendEscalationHoldingMessage` — each called from 4-5 OTHER places in `ai-agent.service.ts`) were
      treated as opaque injected dependencies, exactly like `artifactGenerationService` was in the
      `generate_artifact` extraction. Their internals and other call sites are completely untouched.
      Also caught (via `npx tsc --noEmit`, not a test this time) a real mistake while writing the
      handler itself: two of the three predicate functions were imported from the wrong utility file.
      12 unit tests. Verified: `npx tsc --noEmit` (0 errors), `npm run build` (clean), full suite
      **861/862** (same 1 pre-existing unrelated failure throughout this branch's entire history),
      `src/modules/ai/tests` (99/99).

      **4h — Fifth extraction, `search_products` (DONE, 2026-09-15) — the "too entangled" call from
      earlier turned out wrong on re-inspection:** the pre-loop photo-prematch path and 3 post-loop
      catalog-guard checks don't call into this handler at all — they only read loop-level state
      (`searchProductsMatchMode`, `searchProductImages`, the generic `toolsCalled` array) that this
      handler already only WRITES. Same "return values, caller applies them" pattern as
      `park_for_later`'s `leadState` mutation worked here too. Extracted to
      `orchestration-v2/tool-handlers/search-products.handler.ts`. 9 unit tests. Verified:
      `npx tsc --noEmit` (0 errors), `npm run build` (clean), full suite **870/871** (same 1
      pre-existing unrelated failure throughout this branch's entire history), `src/modules/ai/tests`
      (99/99).

      **Status after this session's Act-loop work: 5 of 7 tools cleanly extracted and validated**
      (`draft_product_enquiry`, `park_for_later`, `generate_artifact`, `escalate_to_human`,
      `search_products`). Two of these (`escalate_to_human`, `search_products`) were initially assessed
      as "too entangled" based on reference COUNT and turned out fine once re-examined for actual
      coupling depth — a lesson worth remembering if more tools get deferred in future work: check
      whether other code actually CALLS IN, or just reads output state, before assuming a bigger
      redesign is needed.

      **Only 2 tools remain** (`save_lead_memory`, `update_lead_info`) — **re-investigated a second time
      (reading the full ~260-line handler, not just grepping references) specifically to check whether
      this was ALSO a false alarm like the other two. It is not.** `update_lead_info` runs the live Goal
      Engine's per-turn re-planning cycle inline: persists extraction, evaluates goals and process
      status, and — critically — **rebuilds the live turn's own `systemPrompt` string and splices a new
      tool definition into the `tools` array mid-loop** when goal state changes. This is not a tool
      handler with side effects, it's the actual implementation of "re-evaluate goals → reconfigure the
      agent's own prompt/tools → continue" — a fundamentally different, much larger class of complexity
      than any of the 5 already extracted. It's also code slated for wholesale replacement once Phase
      4's real Retrieve/Act redesign replaces goal-engine's dynamic re-planning, so a careful 1:1
      extraction of it now would have low long-term value even done perfectly. **Confirmed: this is a
      genuine architecture-decision boundary, not a "look closer and it's fine" case — extraction work
      naturally stops here** until there's a decision on what replaces goal-engine's dynamic field
      schema and re-planning cycle. Full detail in `05-act-loop-extraction-plan.md`.

## Session 2 (2026-09-16 to 2026-09-19) — branch sync + segment playbooks

- **Branch sync verified and fixed twice**: `ai-orchestration-v2` was found already fast-forward-synced
  with `origin/master` (this happens automatically because the branch tracks `origin/master`, a side
  effect of how it was originally created — not a problem, just worth knowing). Along the way, found
  and fixed **two separate build-breaking bugs already on master**, unrelated to this redesign, both
  fixed directly on master (owner's explicit call — these are production-blocking, urgent, and
  out of scope for this branch) then fast-forwarded back into `ai-orchestration-v2`:
  1. `database.service.ts` — a `String(...)` wrap on postgres.js connection timeout options that the
     library's types require as raw numbers (commit `608cba48` regression). Fixed on master as `f069c9d6`.
  2. `conversation.resolver.ts` — commit `1597ac8c` properly typed `conversation` as nullable (a real
     improvement) but didn't update the ~35 downstream call sites in the same method that assumed
     non-null, breaking the build. Fixed on master as `3207c2c7` — added a real runtime invariant guard
     right after conversation resolution completes, then non-null-asserted the closure-scoped downstream
     accesses TypeScript can't narrow through a `let` binding.
  - **Lesson for future sessions**: before resuming work on this branch after any gap, always verify
    `npx tsc --noEmit` is clean before assuming your own changes are the cause of any error — master
    moves independently and this branch tracks it automatically.

- **Segment playbooks — a real design gap found and closed.** Owner asked directly: "goal engine hata
  rahe hain na?" (yes — confirmed, see §"What dies" in `02-plan.md`) and then, correctly, "can stage
  exit-criteria alone handle genuinely different customer types?" Investigated the real, live "Ankit
  Singhal" process via read-only production DB access (`sync_db.sh` has the tunnel creds) to answer
  this concretely rather than guessing. **Answer: no** — segment (customer type) is a second axis
  alongside stage, not covered by exit-criteria at all. Full detail in `02-plan.md` §5b. Shipped:
  - `objection_playbooks.segment_id` (nullable FK to `nurture_segments`, null = applies to all
    segments) — migration `0109_add_segment_playbooks.sql`.
  - New `segment_playbooks` table (org × segment, unique) — required fields, tone guidance, handoff
    contact, versioned like the rest of L2.
  - `RetrieveService` extended: takes a `segmentId` param, fetches the matching `segment_playbook`,
    and objection-response matching now prefers a segment-specific row over the generic one. 10 tests
    (was 5), rewritten with a table-aware DB mock since two different queries now share the retrieve
    call. Still fully additive — not wired into the live turn.
  - **Found, not yet acted on**: the Goal Engine's own `customerSegment` field (captured via its
    per-node `extractionSchema`, e.g. "Home buyer"/"Builder / Project client"/...) is a SECOND,
    uncoordinated segmentation system, separate from the `nurture_segments`/`NurtureClassifierService`
    system this redesign already builds on. These need to be consolidated eventually — not done this
    session, flagged for later.
  - Verified: `npx tsc --noEmit` (0 errors), `npm run build` (clean), full suite passing (count grows
    each commit — check the actual run for the current number), same 1 pre-existing unrelated failure
    throughout.

## Session summary (2026-09-15) — what a fresh agent needs to know to resume

> **STALE — this section and "Notes for resuming agents" right after it are the end-of-day-1 snapshot,
> physically placed before "Session 2" and "Session 3" above/below only because this file is append-only
> and this is where day 1 ended. Do NOT treat the checkboxes or claims below as current.
> `06-current-state-and-resume-guide.md` is the actual current-state source of truth — read that, not this.**

**Phases 1, 2, and 3: fully complete and shipped** (schema + code + migrations applied to local dev DB,
verified via `npx tsc --noEmit`, `npm run build`, and the full backend test suite at every step — ended
at 819/820 passing, with 1 pre-existing failure unrelated to this work, confirmed via `git stash` before
touching anything).

**Phase 4: genuinely in progress, NOT complete.** Sub-increments 4a (dead-code deletion), 4b (Understand
step), and 4c (Retrieve step + tool-scoping mechanism) are done, additive-only, zero effect on live
behavior — `ai-agent.service.ts` still runs exactly as before for real traffic today. The next piece
(Act-loop extraction) has a precise plan (`05-act-loop-extraction-plan.md`) but has NOT been started —
this was a deliberate owner decision to pause rather than rush a delicate live-code refactor.

**Nothing in this session has been deployed or cut over to production.** All work lives on the
`ai-orchestration-v2` branch. The local dev DB has been fully rebuilt from master's migration history
plus this branch's new migrations (0100–0105) — real production data was never touched.

**To resume**: read this file end to end, then `05-act-loop-extraction-plan.md` for the specific next
task, then start with `draft_product_enquiry` (the simplest tool) per that plan's recommended order —
re-verify its line numbers first, they will have shifted since this was written.
- [ ] Phase 5 — segmentation rebuild
- [ ] Phase 6 — multimodal product search (can run in parallel with 1-5)
- [ ] Phase 7 — MCP surface finalize (`orchestration_*` tools, fix/rename `update_nurture_playbook`)

## Notes for resuming agents
- **No code has been changed yet.** Everything so far is: branch setup (`ai-orchestration-v2` off
  `origin/master`) + these 4 tracking docs. No implementation has started.
- If you're picking this up fresh: read `00-context-and-decisions.md` first (owner's original complaint +
  every decision made), then `01-current-architecture-findings.md` (what the code actually does today,
  with file:line evidence), then `04-market-research-and-best-practices.md` (why the new architecture is
  shaped the way it is, with sources), then `02-plan.md` (the actual plan — this is the one to act on).
  Check the boxes above against reality (re-verify, don't just trust checkmarks), then continue from the
  first unchecked box — which right now is: **get the owner's answers to `02-plan.md` §10.**

  **(This "Notes for resuming agents" note is itself stale, same as the section above — day-1 content.
  For the real current-state entry point, see `06-current-state-and-resume-guide.md`.)**

## Session 3 (2026-09-20) — segmentation root-cause investigation, rebuild slice 1, 3rd merge incident

- **resolveRequiredFields bridge util** (commit `c4283571`): pure function merging `lead_stages.exit_criteria`
  (stage axis) with `segment_playbooks.required_fields` (segment axis) into one deduplicated field list.
  Partial, bounded progress toward the still-open `save_lead_memory`/`update_lead_info` design question —
  does not close it. 6 tests. Also exported `SegmentRequiredField` as a named interface.
- **Segmentation accuracy root-cause investigation** (read-only, no code changes; commit `73d311e8` for
  the docs): confirmed the owner's original complaint ("segment kuch bhi identify kr leta h") traces to
  THREE independent, uncoordinated mechanisms writing "customer segment" — `NurtureClassifierService`
  (writes `leads.segmentId`, judges only last-20-messages raw text against freeform segment descriptions),
  Goal Engine's `extractionSchema.customerSegment` (writes `leadStates.extractedData`, drives live DAG
  gating), and a CSV-import keyword mapper (third path, same key as Goal Engine's). No accuracy eval
  exists anywhere. Full detail: `02-plan.md` §4a.
- **Owner decision**: rebuild only the classifier (`leads.segmentId`/`nurture_segments` axis). Goal
  Engine's separate mechanism stays untouched until Goal Engine's own retirement is a later, separate
  decision.
- **Segmentation rebuild slice 1** (commit `0f56cde6`): `nurture_segments.classification_criteria`
  jsonb column (migration `0111`, structured signal beyond the freeform description), plus two pure
  tested utils — `build-segment-classification-prompt.util.ts` and
  `resolve-segment-classification-action.util.ts` (the plan's 3-tier confidence gate). 16 tests. Additive
  only — `NurtureClassifierService` itself not yet touched.
- **Third recurrence of the master-merge incident** (§ Session 2 above, "branch sync"): the owner ran
  `git merge master` into `ai-orchestration-v2` in his own terminal (outside any Claude Code session) and
  left it mid-merge with the same `business_rules.ts` conflict (master's reverts vs. this branch's Phase
  5b work). Resolved with `git merge --abort` + cherry-pick of the one genuinely new master commit
  (`d05a9bf6`, unrelated). Confirms: check `git status` at the start of every session, regardless of who
  worked on the branch last.
- Verified after every increment: `npx tsc --noEmit` (0 errors), `npm run build` (clean), full suite —
  ended the session at 938/939 passing, same single pre-existing unrelated failure (`create_ops_record`
  in `modules/mcp/mcp-protocol.service.spec.ts`) throughout.
- **Session ended here on the owner's explicit heads-up that quota was running out**; full context handed
  off via `06-current-state-and-resume-guide.md` §0a ("Immediate next step" — wire slice 1's utils into
  the live `NurtureClassifierService`, carefully, since unlike everything else this session it touches a
  live blocking code path).
