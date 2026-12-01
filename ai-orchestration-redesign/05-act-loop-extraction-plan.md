# 05 — Act-Loop Extraction Plan (Phase 4 continuation)

> This is the precise next-step plan for the single biggest remaining piece of Phase 4: extracting
> `ai-agent.service.ts`'s tool-execution logic into reusable pieces the new engine's "Act" step can call,
> WITHOUT rewriting or risking the live, working tool behavior. Read `03-task-tracker.md`'s Phase 4 entry
> first for full context on why this is being extracted rather than rewritten (same risk class as the
> classifier-merge decision — see that entry).
>
> **Owner decision (2026-09-15)**: extract from the existing loop, don't rebuild from scratch. Confirmed
> — do not revisit this choice without cause.

## Why this is a distinct, higher-risk piece of work

Everything built so far in Phase 4 (Understand, Retrieve, tool-scoping) is genuinely **additive** — new
files, zero changes to `ai-agent.service.ts`'s actual behavior, safe to leave half-finished indefinitely.
Act-loop extraction is different in kind: it means editing the live, currently-serving-real-customers
4,583-line file itself. Even a "pure extraction, no logic change" refactor carries real risk of subtle
behavior drift (an edge case handled slightly differently, a mutation ordering that mattered, an error
path that behaves differently once split across functions). Treat every step below as needing its own
careful verification pass — build, full test suite, and ideally a manual side-by-side read of old vs. new
logic — not just "does it compile."

## The 7 real tools, current location and approximate size

Found via `grep -n "tc.function.name === '\|toolName === '" ai-agent.service.ts` on 2026-09-15 (branch
`ai-orchestration-v2`) — **re-verify line numbers before starting, they will have shifted**:

| Tool | Approx. lines | Approx. size | Notes |
|---|---|---|---|
| `draft_product_enquiry` | ~3187–3224 | ~37 lines | **Simplest — start here.** |
| `park_for_later` | ~3645–3716 | ~71 lines | Investigated in this session (see below) — moderate coupling. |
| `search_products` | ~3422–3523 | ~101 lines | Also called from 3 other places for post-loop logic (`toolsCalled.includes('search_products')` at ~3762, 3887, 3984) — not fully self-contained. |
| `generate_artifact` | ~3523–3645 | ~122 lines | |
| `save_lead_memory` | ~3224–3422 | ~198 lines | |
| `update_lead_info` | ~2947–3187 | ~240 lines | Largest, also referenced at ~3139 and ~3377 elsewhere in the method. |
| `escalate_to_human` | ~3716–? | not measured | Likely large — touches escalation-arbiter gating (`gateSoftEscalationWithArbiter`, per findings §7). |

Tool *definitions* (the schema passed to the LLM) are separate from these *handlers* and live around
lines 2533–2760 — those are much smaller/simpler and lower-risk to extract first if a "definitions only"
warm-up pass is wanted before touching handler logic.

## Confirmed coupling pattern (from investigating `park_for_later` directly)

Every handler is tightly coupled to shared **mutable local state** in the giant method, not clean
function arguments:
- `leadState` — mutated directly (e.g. `leadState.activeGoals = []`, `leadState.activeProcessId = null`,
  nested `leadState.runtimeContext` field writes).
- `chatMessages` — an array the handler `.push()`es a `{ role: 'tool', name, content, tool_call_id }`
  result onto, which the *next* iteration of the outer `while` loop reads back.
- `tc` — the raw tool-call object from the LLM response (id, function.name, function.arguments as a JSON
  string that must be parsed, with try/catch per handler).
- `event`, `lead` — the inbound event and resolved lead row, read-only in most handlers.
- `this.dispatcher`, and other injected services, called directly.

## Recommended extraction interface (design, not yet built)

For each tool, extract a function shaped roughly like:

```ts
interface ToolHandlerResult {
  success: boolean;
  toolResultContent: string; // exactly what gets JSON.stringify'd into chatMessages today
  leadStateMutations?: Partial<LeadStateRuntimeShape>; // describe changes, don't mutate directly
  // + whatever tool-specific side data downstream post-loop logic needs (e.g. search_products'
  // effect on toolsCalled tracking)
}

async function executeParkForLater(
  deps: { dispatcher: BusinessActionDispatcherService; logger: Logger },
  ctx: { organizationId: string; leadId: string; activeProcessId: string | null },
  argsJson: string,
): Promise<ToolHandlerResult>
```

**Key design question to resolve before writing code**: should extracted handlers *mutate* the passed-in
`leadState` directly (mechanical, lowest-risk-of-behavior-drift, but perpetuates the mutable-state
pattern) or *return a description of mutations* for the caller to apply (cleaner, matches the plan's L4
gate pattern — mutations could then pass through a gate — but is a bigger behavioral refactor with more
surface area for subtle bugs)? Recommend starting with the mechanical/mutate-directly approach for the
first 1–2 tools to validate the extraction is safe at all, and only consider the cleaner
describe-then-apply pattern once that's proven — don't take on both risks (extraction + control-flow
redesign) at once.

## Recommended order

1. **`draft_product_enquiry`** (~37 lines, simplest) — ✅ **DONE (2026-09-15).** Extracted to
   `orchestration-v2/tool-handlers/draft-product-enquiry.handler.ts`
   (`buildReferencePhotos` + `executeDraftProductEnquiry`). Turned out to have a second call site
   beyond the main dispatch branch — a "photo demand safety net" fallback ~1100 lines away
   (~4306–4334) that duplicated the exact same `referencePhotos` mapping byte-for-byte. Both call
   sites in `ai-agent.service.ts` now use the shared extracted functions. 8 unit tests covering the
   extracted logic (mapping/filtering, success/failure JSON shape parity with the original inline
   code, the `parsedArgs || {}` null-handling quirk, the "photo count" message suffix). Verified:
   `npx tsc --noEmit` (0 errors), `npm run build` (clean), full suite 829/830 (1 pre-existing
   unrelated failure, unchanged), and specifically `src/modules/ai/tests` (99/99) since this directly
   edited the live file. **This validates the extraction pattern** — mechanical, behavior-preserving,
   safe to repeat for the remaining 6 tools. Key lesson for the next ones: grep the WHOLE file for a
   tool's name before assuming its dispatch branch is the only call site — this one wasn't.
2. **`park_for_later`** (~71 lines) — ✅ **DONE (2026-09-15).** Extracted to
   `orchestration-v2/tool-handlers/park-for-later.handler.ts` (`executeParkForLater`). Single call
   site (unlike tool #1). Preserved the original's inconsistency of parsing `tc.function.arguments`
   itself rather than reusing the shared `parsedArgs` variable other branches use — extraction rule is
   "don't change behavior," not "clean up while you're in there." `leadState` mutation kept as
   direct in-place mutation (passed into the function, mutated exactly as the original did) — first
   tool to test the mutate-directly approach the plan flagged as an open question; it worked cleanly.
   Found `setSalesMode` became an unused import in `ai-agent.service.ts` after the extraction (only
   this handler used it) — removed it, kept `getSalesMode` (still used in 4 other places). 10 unit
   tests. Verified: `npx tsc --noEmit` (0 errors), `npm run build` (clean), full suite **839/840**
   (same 1 pre-existing failure), `src/modules/ai/tests` (99/99).
3. **`generate_artifact`** — ✅ **DONE (2026-09-15).** Extracted to
   `orchestration-v2/tool-handlers/generate-artifact.handler.ts` (`executeGenerateArtifact`). Single
   call site, but the highest-stakes extraction so far — real customer-facing side effects (sends the
   generated document over WhatsApp via `inboxService.sendMessage`) and a real business workflow
   (pauses the AI for manager approval via `inboxService.pauseAi`; on a `NegotiationGuardrailException`,
   marks the lead human-owned via `applyHardHumanOwned` and pauses with `createHumanTask: true`). All
   side effects and their exact ordering preserved. Removed the now-unused `NegotiationGuardrailException`
   import from `ai-agent.service.ts` (kept `applyHardHumanOwned` — still used in 6 other places there).
   10 unit tests — including one that caught a real test-authoring mistake (constructing
   `NegotiationGuardrailException` with a plain string instead of its actual
   `{decision, approvedDiscount, reason}` payload shape silently produced a generic "Bad Request"
   message instead of the real reason) — good validation that testing against the *actual* exception
   shape, not an assumed one, matters. Verified: `npx tsc --noEmit` (0 errors), `npm run build`
   (clean), full suite **849/850** (same 1 pre-existing unrelated failure), `src/modules/ai/tests`
   (99/99).

   **`search_products`** — ✅ **DONE (2026-09-15), turned out tractable after all.** Re-investigated
   with fresh eyes: the pre-loop "photo prematch" path and the three post-loop "catalog guard" checks
   don't actually call into this handler's logic — they only read two pieces of loop-level state this
   handler already only WRITES (`searchProductsMatchMode`, `searchProductImages`) plus the generic
   `toolsCalled` array every tool populates. So the "return values, caller applies them" pattern
   (already used for `park_for_later`'s `leadState` mutation) worked here too, without needing to touch
   or even fully understand the pre-loop/post-loop code. Extracted to
   `orchestration-v2/tool-handlers/search-products.handler.ts` (`executeSearchProducts`). 9 unit tests
   covering price normalization, match-mode-specific hint text, and the image-overwrite/keep logic
   (visually-ranked results always overwrite; non-visual results only overwrite when there's nothing to
   protect). Verified: `npx tsc --noEmit` (0 errors), `npm run build` (clean), full suite **870/871**
   (same 1 pre-existing unrelated failure), `src/modules/ai/tests` (99/99). **Lesson**: the earlier
   "too entangled" assessment was based on reference COUNT (18 grep hits), not actual coupling depth —
   worth re-checking each deferred tool with this same "does the other code call in, or just read
   output state" question before assuming it needs a bigger redesign.
4. **`save_lead_memory`**, **`update_lead_info`** — investigated twice (2026-09-15): once via the
   redirect coupling (the top-of-loop rewrite from `save_lead_memory` → `update_lead_info` keyed on
   `processUnionSchema`), and a second time reading `update_lead_info`'s full ~260-line handler body
   after the `escalate_to_human`/`search_products` "too entangled" false alarms raised the question of
   whether this pair was ALSO simpler than it looked. **Confirmed genuinely different, not a
   false alarm this time.** `update_lead_info` doesn't just save data and push a tool result — it runs
   the live goal-engine turn cycle inline:
   1. Sanitizes/filters extraction data (`sanitizeExtractionPayload`, hallucinated-`UNKNOWN` filtering).
   2. Persists via `this.goalExtraction.parseAndPersistExtraction`.
   3. Mutates `leadState.extractedData` directly.
   4. Calls `this.goalStateManager.updateGoalStates` (goal evaluation) and
      `this.processManager.evaluateLeadProcessState` (process status), each real service calls with
      further branching.
   5. On process failure: calls `this.pauseForRoutingStall` (another large private method) with 3-way
      branching (`arbiter_blocked` → recompute active nodes; `clarify` → `break` the tool loop;
      otherwise → push an error tool result AND `break`).
   6. On success with goal/process state change: **rebuilds the live turn's own `systemPrompt` string
      (regex-replacing the `[GOAL CONTEXT]` section) and rebuilds the `tools` array itself** — computes
      a new extraction JSON schema from the newly-active goal nodes and splices a new `update_lead_info`
      tool definition into the array the LLM is being offered, **mid-loop, before the next iteration**.

   This is not "a tool handler with some side effects" — it's the live implementation of the Goal
   Engine's per-turn re-planning cycle (re-evaluate goals → reconfigure the agent's own available tools
   and prompt → continue the loop). Extracting it would mean recreating this cycle in a new file with
   real risk of subtle bugs in something that's slated for wholesale replacement once Phase 4's actual
   Retrieve/Act redesign replaces goal-engine's dynamic re-planning — i.e. this code is not meant to
   survive long-term in anything like its current shape, so investing in a careful 1:1 extraction of it
   specifically has low long-term value even if done perfectly. **Confirmed deferred — this is the one
   piece in the original plan that genuinely needs the "what replaces goal-engine's dynamic field
   schema and re-planning cycle" design decision before any extraction work, not a mechanical-extraction
   candidate at all.**
5. **`escalate_to_human`** — ✅ **DONE (2026-09-15).** Extracted to
   `orchestration-v2/tool-handlers/escalate-to-human.handler.ts` (`executeEscalateToHuman`). The most
   complex extraction of the four done in this session — 3 early-block branches (language-detection,
   price-ask-only, product-unavailable-without-search), a call into the escalation-arbiter subsystem
   via `gateSoftEscalationWithArbiter`, a conditional holding message via
   `sendEscalationHoldingMessage`, and a `break` out of the tool-processing loop on success (which a
   plain function can't express — solved by returning `shouldBreakLoop: true` and having the caller do
   the actual `break`).

   Key realization that made this tractable despite the complexity: `gateSoftEscalationWithArbiter`
   and `sendEscalationHoldingMessage` are large PRIVATE methods on `AiAgentService` itself, each called
   from 4-5 OTHER places in that file. Rather than re-investigating/extracting the escalation-arbiter
   subsystem behind them (the "dedicated re-read" this entry originally called for), they were treated
   as opaque injected dependencies — same pattern as `artifactGenerationService` in the
   `generate_artifact` extraction — so their own internals and other call sites are completely
   untouched. This validates that the "treat existing services as deps, don't re-derive them" pattern
   scales to even the most entangled tool without needing the escalation-arbiter re-investigation after
   all.

   Also caught and fixed a real mistake while writing the handler (not just the test, this time): two
   of the three predicate functions (`isLanguageDetectionEscalationReason`,
   `isProductUnavailableEscalationReason`) were initially imported from the wrong utility file (assumed
   colocated with `isPriceAskOnlyEscalation` in `ai-price-ask.util.ts`; actually live in
   `resolve-reply-language.util.ts` and `normalize-ai-reply.util.ts` respectively) — `npx tsc --noEmit`
   caught it immediately, exactly the safety net this careful step-by-step process exists to provide.

   Removed the resulting unused imports (`isLanguageDetectionEscalationReason`,
   `isProductUnavailableEscalationReason`) from `ai-agent.service.ts` — `isPriceAskOnlyEscalation`
   stays, still used elsewhere. 12 unit tests covering every branch and outcome. Verified:
   `npx tsc --noEmit` (0 errors), `npm run build` (clean), full suite **861/862** (same 1 pre-existing
   unrelated failure throughout this branch's entire history), `src/modules/ai/tests` (99/99).

## Status after this session's Act-loop work

**5 of 7 tools cleanly extracted and validated**: `draft_product_enquiry`, `park_for_later`,
`generate_artifact`, `escalate_to_human`, `search_products`. Each is its own commit, each
independently verified. Two "too entangled" assessments (`escalate_to_human`,
`search_products`) turned out wrong on closer inspection — both were tractable once re-examined
for actual coupling depth rather than raw reference count.

**Only 2 tools remain, genuinely coupled to each other and to the dying Goal Engine — not a
reference-count illusion this time**: `save_lead_memory` / `update_lead_info`, coupled via a
pre-dispatch redirect keyed on `processUnionSchema` (a Goal Engine schema). Extracting either now
would bake in a dependency on the exact system this redesign is deleting. Better sequenced after
deciding what replaces goal-engine's dynamic field schema — this is a real design decision, not
an investigation task like the other two turned out to be.

## What "done" looks like for this piece

Not "all 7 tools extracted" as a single milestone — each tool extraction is its own verified increment,
same discipline as every phase in this redesign so far (schema/build/test-suite check after each one, doc
update in `03-task-tracker.md` after each one). Only once ALL 7 are extracted AND the new engine's Act
step is wired to call them AND validated against real traffic (via `orchestration_simulate` once that
exists, or manually via the `conversation_events` log) does the actual cutover — deleting the old
in-`ai-agent.service.ts` dispatch logic — become safe to consider.
