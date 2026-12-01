# Phase 2 — AI Selling (Closing Runtime)

**Status:** Future — **start only after Phase 1 is stable in production**  
**Audience:** Coding agent (**including cheap models like Gemini**) — follow this doc **literally**. Do not invent product scope.  
**Constraint:** **Business-agnostic.** No industry-specific close scripts, factory-visit logic, or product names in core Nest/`if` branches. Orgs configure closing via Process / Goal Library + existing commerce rails.

**Related:** [ROADMAP.md](./ROADMAP.md) · [phase1_nurture_foundation_plan.md](./phase1_nurture_foundation_plan.md) · [phase3_human_collab_plan.md](./phase3_human_collab_plan.md) · [phase4_ai_bos_plan.md](./phase4_ai_bos_plan.md)

**Depends on Phase 1 (already shipped):** `leads.segment_id` / `intent_ids` / `engagement_status_id` / `nurture_summary`, nurture playbooks, NFD, session keeper, Evolution bridge, `FollowupLifecycleService.resolveMessagingPolicy`.

**Migrations:** follow `.cursor/rules/drizzle-migrations.mdc` — schema TS → `npm run db:generate` → review SQL → `db:migrate`. **Never** orphan SQL / `db:push` for prod.  
**2A preference:** avoid new tables; use `process_definitions.settings` JSON + `lead_states.runtime_context` JSON.

---

## AGENT BOOT (READ BEFORE ANY CODE)

You are implementing **Phase 2 of an existing NestJS + Next.js CRM**. Goal Engine / Process DAG / quotes / approvals **already exist**. Phase 2 is **wiring**, not a rewrite.

### Your default mission

1. Implement **slice 2A only** unless the user explicitly says `do 2B` or `do 2C` or `full Phase 2`.
2. After 2A, stop and paste the **§14 Acceptance checklist** results. Do not silently continue.
3. If unclear whether something is 2A vs 2B: **leave it for 2B** and note it.
4. Reuse existing services. Prefer extending files in §11 over creating parallel modules (`closing-engine/`, `ai-seller/`, etc.).
5. On money/safety conflict (discount, pause AI, WhatsApp window): **prefer not sending / require human / keep caps**. Ask the user before inventing commercial behavior outside this doc.

### One-sentence truth

> After qualify finishes, today the AI **pauses or is told not to sell**. Phase 2 adds **`start_closing_process` + mode=`closing`** so the AI continues under a **second process’s active goals**.

### What Phase 2 is NOT

| Myth | Reality |
|------|---------|
| “Build a new DAG engine” | DAG already exists (`process_definitions` + goals + edges) |
| “Add more goals in qualify = Phase 2 done” | Without `start_closing_process` + mode + prompt unlock, end still pauses / “don’t freestyle sell” |
| “AI + human collab / Action Card OS” | That is **Phase 3** (3A assist+note; 3B queue). Phase 2 only: soft AI close + hard escalate + approval gates |
| “AI-BOS / Secretary” | **Phase 4** — do not touch |

---

## 0. Anti-drift rules (NORMATIVE)

### MUST

1. Split **2A → 2B → 2C**. Do not start 2B until 2A acceptance checks pass.
2. Reuse rails — **do not** invent a second quote / negotiation / approval stack:
   - Goal engine + Process DAG
   - Commerce: `generate_artifact`, `NegotiationGuardrailService`, `PricingEngine`, `approval_requests`
   - Channel: `FollowupLifecycleService.resolveMessagingPolicy` (every outbound)
   - Phase 1 taxonomy on `leads` (engagement/intents = *state*; pipeline stage = *outcome*)
3. Soft path after qualify: AI may continue in mode **`closing`** without mandatory `pauseAi`.
4. Hard path: angry / over-cap / `REJECTED_BY_POLICY` / escalate tool / arbiter → **`human_owned`** + existing `pauseAi`.
5. Org defines “what closing means” via **closing process + goals** — never `if (industry === 'marble')` in Nest.
6. Outcomes map to **org pipeline stage IDs/names** (Won / Lost / Future-or-equivalent). Prefer existing Won helpers (`ilike %won%`). Do **not** invent a core DB enum `Future`.
7. Keep legacy modes working forever: `handoff_with_closing`, `keep_ai_active`.

### MUST NOT

1. Do **not** implement Phase 3 real collab / “My work” / Action Card content rewrites here.
2. Do **not** implement Phase 4 AI-BOS / Secretary / multi-agent org scheduler.
3. Do **not** bake marble/stone/factory close copy into required runtime branches.
4. Do **not** bypass negotiation caps or mark quotes approved when guardrail says `APPROVAL_REQUIRED` / `REJECTED_BY_POLICY`.
5. Do **not** freestyle-sell after qualify when **no closing goals are active** — mode alone is not enough; need `activeGoals.length > 0` under `closing`.
6. Do **not** ignore Phase 1 channel policy on closing sends.
7. Do **not** merge nurture playbooks table into process definitions — closing = Goal Engine; silence nurture = Phase 1 playbooks (may *call* catalog helpers).
8. Do **not** rename or delete `handoff_with_closing` / `keep_ai_active`.
9. Do **not** clear `processCompletionHandled` in a way that re-fires handoff loops.
10. Do **not** put `salesMode` only on conversation without also updating `lead_states.runtime_context` (single source — see §7).

### Ambiguity rule

If this doc and code conflict on **money or safety**: prefer **not sending / require human / keep caps**. Ask the user before inventing behavior outside §0–§14.

### Token-saving rule for cheap agents

- Do **not** rewrite huge files when a small helper + 20-line call-site works.
- Do **not** refactor unrelated Goal Engine / Inbox code “while you are here”.
- Do **not** add new npm packages unless unavoidable.
- Prefer **unit tests** around pure helpers over spinning the full Nest app.

---

## 1. Problem (today) — measured against code

| What exists today | File / behavior | What’s missing |
|-------------------|-----------------|----------------|
| Qualify DAG completes | `processManager.evaluateLeadProcessState` → `status === 'completed'` | Soft close continuation |
| Default completion | `onProcessComplete: 'handoff_with_closing'` | → note + customer handoff + **`pauseAi`** |
| Alt completion | `keep_ai_active` | Clears process/goals; AI on but… |
| Prompt gate | `ai-agent.service.ts` `[PROCESS COMPLETE]` / `[PROCESS STALLED]` | **“Do NOT freestyle selling…”** |
| Quotes / caps / approvals | commerce module | No productized post-qualify **closing process loop** |
| `START_PROCESS` action | `goal-engine-action.registrar.ts` | Not auto-fired on qualify complete |
| Runtime modes | none formal | No `closing` / `human_owned` / `qualifying` / `nurturing` |

**Terminal handoff today** (`terminal-process-handoff.service.ts`):

1. Sets `runtimeContext.processCompletionHandled = true`
2. Clears `activeProcessId` + `activeGoals`
3. If `handoff_with_closing` → ADD_NOTE + handoff WhatsApp + `pauseAi(..., 'paused_by_system')`
4. If `keep_ai_active` → ADD_NOTE only (AI stays, **no new process**)

**One-liner:** Humans sell after qualify; AI stops. Phase 2 makes AI the closer on the soft path.

---

## 2. Goals (Phase 2 done = 2A+2B+2C)

1. Org can set: after qualify → **`start_closing_process`** (or keep legacy handoff).
2. Soft leads progress through org-defined closing goals **without** mandatory human handoff.
3. Quote/proposal stays inside existing guardrails; approval resume returns AI to closing goals.
4. Decision maps to pipeline Won / Lost / Future-or-equivalent; Phase 1 classifier still runs.
5. Hard cases escalate with context; channel policy unchanged.
6. No industry-specific close scripts in core.

---

## 3. Slices (what to implement when)

| Slice | Name | Ships | Default cheap-agent scope |
|-------|------|--------|---------------------------|
| **2A** | Closing mode + process handoff | Modes in `runtimeContext`; `start_closing_process`; prompt gates; Process Settings UI; inbox/lead badge | **YES — do this** |
| **2B** | Closing templates + outcomes + quote resume | Starter closing process/goals JSON; outcome stage settings; accept/approve → resume / stage updates | Only if asked |
| **2C** | Proof polish + hard-case hardening | Optional `send_proof` helper; Future→nurture polish; decisionTrace; hard-case tests | Only if asked |

---

## 4. Runtime model (normative)

### 4.1 Canonical mode storage (2A)

**Single source of truth:**

```
lead_states.runtime_context.salesMode
```

Allowed string values exactly:

| Value | Meaning | AI behavior |
|-------|---------|-------------|
| `qualifying` | Active qualify process / goals | Today’s goal-scoped extraction |
| `nurturing` | No live close; Phase 1 follow-ups own silence | Inbound reply OK; primary outbound = nurture/NFD |
| `closing` | Active closing process / goals | May sell **within active closing goal scope** |
| `human_owned` | Escalated / paused | AI paused or holding only |

**Bootstrap rules (2A):**

- When a process is active and `salesMode` missing: treat as `qualifying` (backward compatible).
- On `start_closing_process` success: set `salesMode = 'closing'`.
- On `handoff_with_closing` / hard escalate `pauseAi`: set `salesMode = 'human_owned'`.
- On Future outcome (2B+): set `salesMode = 'nurturing'`.
- On Won/Lost terminal (2B+): set `salesMode = 'human_owned'` **or** pause per org (document choice in code comment; default pause AI like today’s handoff).

**Optional denormalize (ONLY if UI filter needs it in 2B+):**  
`leads.sales_mode varchar` + index `(organization_id, sales_mode)`.  
**2A: do NOT add this column** unless user asks — read from `runtime_context` for badge.

Helper (create small util, do not scatter string literals):

```ts
// backend/src/modules/ai/utils/sales-mode.util.ts
export const SALES_MODES = ['qualifying','nurturing','closing','human_owned'] as const;
export type SalesMode = (typeof SALES_MODES)[number];

export function getSalesMode(runtimeContext: Record<string, unknown> | null | undefined): SalesMode {
  const m = runtimeContext?.salesMode;
  if (m === 'qualifying' || m === 'nurturing' || m === 'closing' || m === 'human_owned') return m;
  return 'qualifying';
}

export function setSalesMode(runtimeContext: Record<string, any>, mode: SalesMode): void {
  runtimeContext.salesMode = mode;
}
```

### 4.2 Transitions

```
qualifying --(process complete + start_closing_process)--> closing
qualifying --(handoff_with_closing)--> human_owned
closing --(hard escalate / assign_human)--> human_owned
closing --(Won | Lost terminal)--> human_owned (or paused)     # 2B
closing --(Future / soft no)--> nurturing                      # 2B
nurturing --(optional re-engage)--> closing | qualifying       # 2C+; skip in 2A
```

### 4.3 Process completion modes

**Files to change (all of these):**

- `backend/src/modules/ai/constants/process-completion.ts`
- `backend/src/modules/ai/schemas/process-definition.schema.ts`
- `backend/src/modules/ai/dto/goal-engine/process-definition.dto.ts`
- `backend/src/modules/ai/services/goal-engine/terminal-process-handoff.service.ts`
- `frontend/src/components/process-builder/ProcessSettingsPanel.tsx`
- Any Zod/UI types that duplicate `ProcessCompletionMode`

**Modes:**

| Mode | Keep/New | Behavior |
|------|----------|----------|
| `handoff_with_closing` | Keep | note + customer handoff + `pauseAi` + clear process → `salesMode=human_owned` |
| `keep_ai_active` | Keep | note + clear process; AI stays; **do not** set `closing`; leave mode `qualifying` or set explicit `nurturing` if no process (document: prefer leave unset/`qualifying` for 2A compat) |
| `start_closing_process` | **New** | note; **do not** `pauseAi`; require `settings.closingProcessId`; dispatch `START_PROCESS` / `ProcessTransitionService.transitionProcess`; set `salesMode=closing`; reset completion flags appropriately (see §5) |

**Settings shape (JSON on `process_definitions.settings`):**

```ts
{
  onProcessComplete:
    | 'handoff_with_closing'
    | 'keep_ai_active'
    | 'start_closing_process',
  closingProcessId?: string, // uuid — REQUIRED when onProcessComplete === 'start_closing_process'
  // 2B only:
  outcomeStages?: {
    wonStageId?: string,
    lostStageId?: string,
    futureStageId?: string | null
  }
}
```

**Validation rules (2A):**

- If mode is `start_closing_process` and `closingProcessId` missing/invalid → **fallback to `handoff_with_closing`** (safe) + log error. Never leave AI freestyle with empty goals.
- `closingProcessId` must belong to same `organization_id` as the qualify process (verify in handoff executor).
- `normalizeProcessSettings` must accept the new mode and preserve `closingProcessId`.

### 4.4 Soft vs hard path

| Signal | Path |
|--------|------|
| Cooperative + discount auto-approved | Soft — stay `closing` |
| `APPROVAL_REQUIRED` | Soft-wait — may pause for approval (existing); on approve set AI active + keep `closing` |
| `REJECTED_BY_POLICY` / over max discount | Hard → `human_owned` |
| Angry / escalate tool / escalation rules | Hard |
| Goal `onMaxRetries: escalate` | Hard |
| Channel `ESCALATE_HUMAN` | Hard (Phase 1) |

---

## 5. Slice 2A — exact implementation steps

Do these in order. Check boxes as you go.

### Step 2A.1 — Constants + types

**Edit** `backend/src/modules/ai/constants/process-completion.ts`:

1. Add `'start_closing_process'` to `PROCESS_COMPLETION_MODES`.
2. Extend `ProcessSettings`:

```ts
export interface ProcessSettings {
  onProcessComplete: ProcessCompletionMode;
  closingProcessId?: string;
}
```

3. Update `normalizeProcessSettings` to:
   - accept new mode
   - copy `closingProcessId` if it is a non-empty string
   - else default `{ onProcessComplete: 'handoff_with_closing' }`

**Edit** Zod schema + Nest DTO to match (`process-definition.schema.ts`, `process-definition.dto.ts`).  
`@IsIn([...])` must include `start_closing_process`.  
Optional `@IsUUID()` on `closingProcessId`.

**Add** `sales-mode.util.ts` (§4.1).

**Add unit tests** for `normalizeProcessSettings` + `getSalesMode` (new or extend existing specs under `backend/src/modules/ai/tests/`).

### Step 2A.2 — Terminal handoff executor

**Edit** `terminal-process-handoff.service.ts`.

**Inject** (constructor) whatever is needed to start a process without reinventing:

- Prefer reusing `BusinessActionDispatcherService` with `START_PROCESS` **or**
- Inject `ProcessTransitionService` (same as `goal-engine-action.registrar.ts`) + then ensure initial goals activate.

**Known gap:** `ProcessTransitionService.transitionProcess` sets `activeProcessId` and resets goal arrays but comment says initial goals activate “as the next step in orchestration”. For 2A you **must** verify after transition that `activeGoals` becomes non-empty (call the same bootstrap the registrar / process manager uses when a process first starts). If no public API exists, extract a small internal method rather than duplicating 200 lines — search for `activateInitial` / `getInitialGoals` / first evaluate after assign.

**Pseudocode for new branch** (normative behavior):

```
if completionMode === 'start_closing_process':
  closingProcessId = settings.closingProcessId
  if !closingProcessId OR process not found OR org mismatch:
    log error
    fall through to handoff_with_closing behavior
    return

  ADD_NOTE: `Qualify process X completed; starting closing process Y.`

  // Clear qualify completion bookkeeping carefully:
  leadState.activeProcessId = null   // transitionProcess will set new
  leadState.activeGoals = []
  // IMPORTANT: reset processCompletionHandled so the NEW process can complete later
  leadState.runtimeContext.processCompletionHandled = false
  leadState.runtimeContext.terminalHandoffCompleted = false
  leadState.runtimeContext.qualifyProcessCompletedAt = nowIso
  leadState.runtimeContext.completedQualifyProcessId = processId

  await transitionProcess(leadId, closingProcessId)
  // ensure initial closing goals are active (verify in tests / playground)

  setSalesMode(leadState.runtimeContext, 'closing')
  leadState.runtimeContext.closingProcessId = closingProcessId

  // DO NOT pauseAi
  // DO NOT send “team will follow up” handoff customer message
  return true

if handoff_with_closing:
  (existing)
  setSalesMode(..., 'human_owned')

if keep_ai_active:
  (existing)
  // do not set closing
```

**Pass `settings` into `execute`:** today `TerminalHandoffParams` has `completionMode` only. Extend params to include full settings **or** `closingProcessId` so the executor can start the process.

Find call site in `ai-agent.service.ts` (~process complete → `TerminalProcessHandoffService.execute`) and pass `closingProcessId` from `processDef.settings`.

### Step 2A.3 — Prompt gates in `AiAgentService`

**File:** `backend/src/modules/ai/services/ai-agent.service.ts`

Today (~line with `processCompleteMode` / `processStalledMode`):

- `[PROCESS COMPLETE]` — don’t discovery / don’t handoff links / short thanks
- `[PROCESS STALLED]` — **Do NOT freestyle selling**

**Required change:**

1. Compute `salesMode = getSalesMode(leadState.runtimeContext)`.
2. Inject into system prompt always when useful:

```
[MODE: closing]
```

(or qualifying / nurturing / human_owned)

3. **Selling unlock condition (exact):**

```
const closingSellAllowed =
  salesMode === 'closing' &&
  Array.isArray(leadState.activeGoals) &&
  leadState.activeGoals.length > 0;
```

4. When `closingSellAllowed`:
   - Do **NOT** inject `[PROCESS STALLED]` “don’t freestyle sell”.
   - Do **NOT** inject the weak “process complete / only thanks” block.
   - Inject instead:

```
[MODE: closing]
You are in CLOSING mode. Active closing goal(s) are in [GOAL CONTEXT].
You MAY sell, send relevant proof/media, and use generate_artifact ONLY as needed to satisfy the ACTIVE GOAL.
Stay STRICT GOAL SCOPE — do not invent a parallel sales pitch outside the active goal.
Respect [NEGOTIATION] caps. Prefer escalate_to_human on anger or when blocked by policy.
```

5. When `salesMode === 'closing'` but `activeGoals.length === 0`:
   - Treat as stalled/safe: keep **don’t freestyle sell** (or short holding). Log warn `closing mode without active goals`.

6. When `processCompleteMode` is true **because qualify just finished** and handoff already started closing in same turn: ensure prompt uses **new** leadState after handoff (order of operations: run terminal handoff **before** building the customer-facing reply for that turn if a reply is still sent). If current code sends handoff message and returns, keep that; for `start_closing_process`, prefer continuing the turn with closing goal context if the architecture already supports mid-turn process switch — otherwise next inbound is enough **if documented**. Preferred UX: same turn can answer briefly and chase first closing goal if tools allow; **minimum bar:** next customer message runs under closing goals.

### Step 2A.4 — Hard escalate sets mode

Wherever `pauseAi` is called for escalation / arbiter / max-retries escalate, also:

```
setSalesMode(leadState.runtimeContext, 'human_owned')
```

(persist lead state as those paths already do). Minimum: terminal handoff + primary escalate path in `ai-agent.service.ts`. Do not hunt every pause in the repo in 2A — cover the main escalate + process handoff paths; list any missed in your PR notes.

### Step 2A.5 — Process Settings UI

**Edit** `frontend/src/components/process-builder/ProcessSettingsPanel.tsx`:

1. Add option:

```
value: 'start_closing_process'
label: 'Start closing process (AI keeps selling)'
description: 'When this process finishes, start another process (closing) without pausing AI. Soft leads continue with the AI closer.'
```

2. When that value is selected, show a **required** Select/Combobox of org processes (`closingProcessId`).
   - Load process list from existing process API used by process builder.
   - Exclude current process id from options (or allow but warn).
3. Persist `settings: { onProcessComplete, closingProcessId }` via existing process save.
4. Keep copy business-agnostic (no marble examples required).

### Step 2A.6 — Inbox / lead badge

**Minimum 2A UI:**

- Lead detail and/or inbox conversation header: badge text from `salesMode`:
  - Qualifying / Closing / Nurturing / Human
- Fetch: extend existing lead or conversation payload if `leadState.runtimeContext` already returned; if not, add `salesMode` to the DTO the inbox already loads — **do not** invent a new microservice.

Styling: reuse existing Badge components; no new design system.

### Step 2A.7 — Channel policy (verify only in 2A)

Do **not** rewrite channel policy. Add a short comment near closing outbound / follow-up send sites if you touch them: “Phase 2 closing must still call resolveMessagingPolicy”.  
If closing uses the same inbox send path as today, **no code change required** — mention in PR: verified reuse.

### Step 2A.8 — Tests (2A must-have)

Add focused specs (Jest/Vitest — match repo):

1. `normalizeProcessSettings` accepts `start_closing_process` + `closingProcessId`.
2. Missing `closingProcessId` → safe fallback behavior (unit the decision helper if you extract one).
3. `getSalesMode` defaults.
4. Prompt helper (if extracted): `closingSellAllowed` true/false matrix.
5. Prefer one service-level test for terminal handoff branch with mocked `transitionProcess` / dispatcher: asserts **no** `pauseAi`, asserts `salesMode === 'closing'`.

---

## 6. Slice 2B — only if user asks

### 6.1 Closing process = second process (recommended)

Do **not** force orgs to merge qualify+close into one DAG. Provide importable starter.

**Starter JSON location:**

`backend/src/modules/ai/closing/starter-templates/`  
(or `backend/src/modules/ai/services/goal-engine/closing-templates/`)

Files:

- `generic_retail_closing.json`
- `generic_b2b_closing.json`

Each must define (in the **existing** process import / create shape used by Process Library — **inspect current process export format first**, do not invent a parallel schema):

Suggested goal template names (slugs/labels — industry neutral):

| Order | Goal name | Success when | Tools |
|-------|-----------|--------------|-------|
| 1 | Book next step | org fields filled OR `appointment` artifact | ask; optional `generate_artifact` appointment |
| 2 | Send relevant proof | proof sent OR customer declines | `search_products` + images / link |
| 3 | Advance commercial | quote/proposal created+delivered (or N/A edge) | `generate_artifact` + guardrails |
| 4 | Await commercial decision | accept / reject / timeout per existing tracker | wait; objection inject |
| 5 | Capture outcome | `UPDATE_STAGE` Won/Lost/Future | stage actions |

**Import API (optional):**  
`POST /v1/processes/import-closing-starter` `{ templateId: 'generic_retail_closing' }`  
Org-scoped; creates goals+process; does not overwrite without confirm.

### 6.2 Quote loop wiring

**Reuse:**

- `artifact-generation.service.ts`
- `negotiation-guardrail.service.ts`
- `artifact-approval.service.ts` (already sets `aiStatus` paused on approval request; restores `active` on approve — verify)
- `artifact-response-tracker.service.ts`

**New behavior:**

| Event | Action |
|-------|--------|
| Artifact delivered | Stay/advance to await-decision goal via edges |
| Customer accepts | Edge success → next goal or outcome; keep `salesMode=closing` until outcome done |
| Customer rejects | Objection playbook + renegotiate **or** Lost/Future via edges |
| Manager approves | Ensure `aiStatus=active` + `salesMode=closing` (set if missing) |
| Manager rejects / policy reject | Escalate or constrained re-ask — **never** invent higher discount |

### 6.3 Outcome stages

Process settings `outcomeStages` (§4.3). UI pickers for Won / Lost / Future stages from org pipeline.  
On Future: `salesMode=nurturing` + ensure NFD (call existing nurture scheduling helper — do not invent).  
Dead copy = Lost.

### 6.4 Book next step / decision goals

Implement as **goal templates** (instructions + extraction schema), not Nest special-cases for “site visit”.

---

## 7. Slice 2C — only if user asks

1. Optional thin tool `send_proof` wrapping `search_products` + policy + activity log.
2. DecisionTrace metadata on closing sends:

```json
{
  "source": "closing_runtime",
  "mode": "closing",
  "closingGoalId": "...",
  "artifactId": null
}
```

3. Hard-case matrix automated tests: angry, over-cap, policy reject, channel closed.
4. Future → nurturing + NFD cleanly; re-engage rule optional.

---

## 8. Data model summary

| Change | Slice | Approach |
|--------|-------|----------|
| `settings.onProcessComplete` new enum value | 2A | JSON — no migration if column already jsonb |
| `settings.closingProcessId` | 2A | JSON |
| `runtime_context.salesMode` | 2A | JSON |
| `settings.outcomeStages` | 2B | JSON |
| `leads.sales_mode` column | optional 2B+ | Only if filtering requires; migrate properly |
| New tables | avoid | Prefer none |

**Confirm:** `process_definitions.settings` is already jsonb (see `backend/src/core/database/schema/process_definitions.ts`).  
**Confirm:** `lead_states.runtime_context` is already jsonb.

---

## 9. Prompt / tools reference

### Tools (existing — prefer)

| Tool / action | Closing use |
|---------------|-------------|
| `update_lead_info` | Closing goal fields |
| `search_products` + media reply | Proof |
| `generate_artifact` | Quote / proposal / appointment |
| `escalate_to_human` | Hard path |
| `UPDATE_STAGE` | Outcomes (2B) |
| `START_PROCESS` | Qualify → closing (2A) |
| `SCHEDULE_FOLLOWUP` | Optional meeting FU |

### Channel

Every outbound: same preflight as Inbox / follow-ups (`resolveMessagingPolicy`). No freeform send on closed DT window unless Evolution bridge / template path from Phase 1 org settings.

---

## 10. APIs / UI checklist

### 2A UI

| Surface | Change |
|---------|--------|
| `ProcessSettingsPanel.tsx` | New mode + closing process picker |
| Inbox / lead detail | Mode badge |
| Process save API | Persist settings JSON (likely already) |

### 2B UI

| Surface | Change |
|---------|--------|
| Process / Goal library | Import closing starter |
| Process settings | Outcome stage pickers |
| Pipeline settings | Help text: add Future stage for soft-no |
| Approvals page | Unchanged UX; verify resume |

### Optional APIs

- `POST /v1/processes/import-closing-starter`
- Lead/inbox payload includes `salesMode`

---

## 11. File anchors (touch these)

### Prefer extending

| Concern | Path |
|---------|------|
| Completion modes | `backend/src/modules/ai/constants/process-completion.ts` |
| Terminal handoff | `backend/src/modules/ai/services/goal-engine/terminal-process-handoff.service.ts` |
| Start process | `backend/src/modules/ai/services/goal-engine/goal-engine-action.registrar.ts` |
| Transition | `backend/src/modules/ai/services/goal-engine/process-transition.service.ts` |
| Orchestration / prompts | `backend/src/modules/ai/services/ai-agent.service.ts` |
| Process schema/DTO | `backend/src/modules/ai/schemas/process-definition.schema.ts`, `.../dto/goal-engine/process-definition.dto.ts` |
| Process settings UI | `frontend/src/components/process-builder/ProcessSettingsPanel.tsx` |
| Sales mode util | `backend/src/modules/ai/utils/sales-mode.util.ts` (**new, small**) |
| Quotes / caps | `backend/src/modules/commerce/services/artifact-generation.service.ts`, `negotiation-guardrail.service.ts`, `artifact-approval.service.ts` |
| Accept/reject | `backend/src/modules/commerce/services/artifact-response-tracker.service.ts` |
| Channel | `backend/src/modules/followups/followup-lifecycle.service.ts` |
| Escalation | `backend/src/modules/ai/services/escalation-arbiter.service.ts` (path may vary — search) |
| Stages | leads `UPDATE_STAGE` registrar |

### Avoid rewriting

- Entire Goal Engine evaluator
- Phase 1 nurture classifier / playbooks (call only)
- Phase 3/4 docs as code
- New commerce pricing engine

---

## 12. Out of scope (entire Phase 2)

- Google Calendar OAuth (appointment artifact fields enough)
- Phase 3 real collab / Action Card note bridge / My work queue
- Phase 4 AI-BOS
- Replacing humans on hard exceptions
- Industry-specific close scripts in core
- Replacing Phase 1 nurture with closing DAG
- Freestyle selling with zero active closing goals

---

## 13. Build order (copy into your todo list)

### 2A (default)

- [ ] 2A.1 constants + DTO/Zod + `sales-mode.util` + unit tests  
- [ ] 2A.2 terminal handoff `start_closing_process` (+ org check + fallback)  
- [ ] 2A.2b ensure closing process **initial goals activate** after transition  
- [ ] 2A.3 prompt gates + `[MODE: …]`  
- [ ] 2A.4 hard escalate sets `human_owned` on main paths  
- [ ] 2A.5 ProcessSettingsPanel + process picker  
- [ ] 2A.6 inbox/lead badge  
- [ ] 2A.7 channel policy note / verify  
- [ ] 2A.8 tests green  
- [ ] Paste §14.2A acceptance results to user — **STOP**

### 2B (only if asked)

- [ ] Starter templates + import  
- [ ] outcomeStages settings + UI  
- [ ] Quote approve/accept resume wiring  
- [ ] Future → nurturing + NFD  
- [ ] Soft path to Won without pause  

### 2C (only if asked)

- [ ] proof helper / decisionTrace  
- [ ] hard-case matrix tests  

---

## 14. Acceptance checks

### 14.1 Slice 2A

- [ ] Org can set qualify process to `start_closing_process` + pick `closingProcessId`.
- [ ] Completing qualify **starts closing process** and **does not** call `pauseAi`.
- [ ] After start, `lead_states.runtime_context.salesMode === 'closing'`.
- [ ] Closing process has **non-empty** `activeGoals` (or next inbound activates them — state which in PR; nonempty preferred).
- [ ] Legacy `handoff_with_closing` still pauses AI + handoff message.
- [ ] Legacy `keep_ai_active` still does not pause and does **not** auto-start closing.
- [ ] Missing `closingProcessId` → safe fallback to handoff (no freestyle).
- [ ] While `closing` + active goals: prompts allow goal-scoped selling (no “don’t freestyle sell”).
- [ ] While stalled **without** closing sell allowed: old don’t-sell remains.
- [ ] Inbox/lead shows Closing vs Human (and Qualifying) badge.
- [ ] No new industry hardcode (`rg` for `marble` / `factory` / `site_visit` required branches in new Phase 2 code — starter JSON labels OK).

### 14.2 Slice 2B

- [ ] Importable generic closing process (no industry hardcode in Nest).
- [ ] Quote approval → AI active + closing resumes.
- [ ] Outcomes can move Won / Lost / Future (if configured).
- [ ] Soft path can reach Won without mandatory human handoff.

### 14.3 Slice 2C

- [ ] Proof path used from closing goals.
- [ ] Hard-case matrix covered.
- [ ] Future → nurturing/NFD clean.
- [ ] DecisionTrace includes `closing_runtime`.

---

## 15. Test plan (normative scenes)

1. **Soft close (2A smoke):** Qualify terminal → `start_closing_process` → `salesMode=closing` → AI not paused → first closing goal active.  
2. **Legacy handoff:** Same qualify with `handoff_with_closing` → pause + handoff text.  
3. **Fallback:** `start_closing_process` without `closingProcessId` → behaves like handoff.  
4. **Prompt:** Closing + active goal → system prompt contains `[MODE: closing]` and does **not** contain `Do NOT freestyle selling`.  
5. **Soft close full (2B):** proof → auto-approved quote → accept → Won; AI never paused for handoff.  
6. **Approval wait (2B):** quote needs approval → pause → manager approve → AI continues.  
7. **Over-cap (2B/2C):** above max → reject/escalate → `human_owned`.  
8. **Angry (2B/2C):** escalate → pause.  
9. **Future (2B):** soft no → Future stage → `nurturing` + NFD.  
10. **Channel:** closed WA window → policy bridge/escalate/snooze — no illegal freeform.

---

## 16. End-to-end flow (target)

```mermaid
sequenceDiagram
  participant C as Customer
  participant AI as AiAgentService
  participant Q as Qualify process
  participant T as TerminalProcessHandoff
  participant CL as Closing process
  participant CM as Commerce/Approvals
  participant H as Human

  C->>AI: inbound (qualify)
  AI->>Q: goal extract / tools
  Q-->>AI: process completed
  alt start_closing_process
    AI->>T: execute(start_closing)
    T->>CL: transitionProcess(closingProcessId)
    Note over AI: salesMode=closing, no pauseAi
    loop closing goals
      AI->>C: goal-scoped ask / proof / quote
      C->>AI: reply
      AI->>CM: generate_artifact if needed
      alt approval required
        CM->>H: approval
        H->>CM: approve
        CM-->>AI: aiStatus=active, mode=closing
      end
    end
  else handoff_with_closing
    AI->>T: execute(handoff)
    T->>H: pauseAi
    Note over AI: salesMode=human_owned
  end
```

---

## 17. Sequencing reminder

```
Phase 1 stable in prod (tags + NFD + playbooks + channel)
  → 2A modes + start_closing_process + prompt unlock + badge
  → 2B templates + quote resume + outcomes
  → 2C proof polish + hard-case hardening
  → Phase 3 real collab (SEPARATE DOC — do not implement here)
```

### Final instruction to the coding agent

If the user message is only “implement Phase 2” or “do phase 2”:

1. Implement **2A only**.  
2. Run / list acceptance checks in §14.1.  
3. Stop. Ask before 2B/2C.
