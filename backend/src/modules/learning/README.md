# Learning core (chat brain v3, package P9)

Governed continuous learning: what the AI is taught, who approved it, which version is live, and how to go
back. Spec: `docs/ai/continuous-learning-memory-architecture-2026-11.md` §2.4, §3 – §6. Owner screens: `/dashboard/ai-training`
(P10, "Train your AI").

## Switch

Org module `learningV3` (`org-modules.registry.ts`, default **off**, env kill switch `LEARNING_V3`).

- Off: teaching, deciding and the legacy mapping answer 403; the Coach writes `ai_learning_reviews` exactly
  as before (tested). Settings stay readable (and the owner can set them ahead).
- The read side for brain v3 (`BrainConfigProvider`, `ApplicablePlaybook`) serves whatever version exists,
  whatever the switch: only brain v3 reads it (behind its own `chatBrainV3` switch), never the old path.
- Rollback and rollout also work while the switch is off (a safety action, nothing is learned).

## Tables (migration 0452, all org-scoped, row-level security on `app.current_org_id`)

| Table | What |
|---|---|
| `playbook_items` | Small structured items: `kind`, `when_*` trigger columns (customer type, product family, stage, objection, channel; NULL = any), `do_text`, `example_ref`, scope, source / actor / authority, `risk_tier`, status, version, `supersedes_id`, expiry / review dates, helped / hurt, last used, `signature` |
| `learning_candidates` | Every proposed change: input, what the classifier understood, class (fact / style / approach / policy), proposal, tier, authority, status, signature, proposer, legacy review id |
| `evidence_links` | candidate / item → ledger events, chats, messages, mistakes, legacy reviews (many-to-many) |
| `learning_approvals` | The spec's `approvals`: who decided, when, decision, edit before / after, evaluation id seen |
| `agent_versions` | Full snapshot (briefing, handbook, business facts, example + active item ids, policy version ids, model, effort), author, approver, eval, status draft / shadow / live / retired, rollout percent, fallback version. **One live row per org** (partial unique index) = the live pointer |
| `learning_conflicts` | The spec's `conflicts`: open questions for the owner |

Every query runs in `withOrg()` (`learning-db.util.ts`): a transaction with `app.current_org_id` set, so
RLS lets the session see only that org (tested with a non-superuser role; a superuser bypasses RLS).

## Rules in code (`learning-rules.util.ts`, unit-tested)

- **Conflict order:** law / platform (1) → business policy (2) → owner / admin instruction (3) → approved
  playbook (4) → AI-inferred (5) → customer request (6). Inside a level: narrower scope coexists (used where
  it applies), then explicit `supersedes`, then newer, except two same-level instructions from authorized
  people (levels 1 – 3): a `learning_conflicts` row opens and the older item stays live.
- **Conflict detection:** same kind, overlapping trigger (each field equal or empty on one side), and named
  by the classifier (`conflictsWith`, one model call at teaching time) or by an explicit `supersedesId`.
  Vectors never decide.
- **Risk tiers:** style 1, approach / facts 2, policy and claims 3. The classifier's hint can only raise it.
- **Who decides** (`canDecide`): never an AI (MCP also runs `requirePersonDecision`); never the proposer,
  except the owner confirming their own teaching and an owner / admin stating a business fact; tier 3 and
  policy owner only, a claim needs evidence; tier 2 owner only (setting `tier2Approvers` = `owner_admin`
  lets admins); tier 1 owner or admin.
- **Signature:** sha256 of kind + trigger + normalized behavior. A rejected candidate keeps it: the same
  idea is refused (`already_rejected`) unless it brings evidence the rejected one did not have.
- **Cap:** `playbookCap` (default 40) active items; past it, approve with `retireItemId`.
- **Rollout:** sha256 of the conversation id → bucket 0 – 99; a live version below 100 % serves that share
  and its `fallback_version_id` the rest (also turns without a conversation id).

## Flows

- **Teach** (`LearningCandidatesService.preview` → `teach`): instruction, corrected reply, example chat,
  explained mistake or fact. Preview classifies (one call, `learning_classify`) and shows what it understood,
  tier, who must approve, past rejection, collisions; saves nothing. Teach saves the candidate (or reports
  `already_known` / `already_pending` / `already_rejected` / `blocked_by_authority`). A fact from an owner /
  admin is live at once; `approveNow` lets the owner approve their own teaching in the same step.
  Permission / tool / data-access changes are refused.
- **Approve** (optionally edited): runs the conflict order, the cap, inserts the item, supersedes / retires,
  copies evidence to the item and makes a new `agent_versions` snapshot (live, shadow or a percent). Facts go
  into the snapshot and, best effort, into trusted org memory (`MemoryService.add`). Policy candidates are
  recorded as approved; the limit itself is set in the policy store (P3).
- **Policy versions (P3):** every snapshot stores the policy store's live limits (`active_version_id` of each
  active row in `policies`) as `policy_version_ids`. `attachPolicyVersions(actor, null, summary)` makes a
  snapshot right after a limit changed (P3 can call it after saving).
- **Reject / defer / resolve conflict / retire item.**
- **Versions:** `rollback` (to an earlier version; current one retired), `setRollout`, `promoteShadow`.
- **Evaluations (P0):** `evaluation_id` on `learning_approvals` and `agent_versions` is a foreign key to
  `evaluations` (migration 0453 runs first in the journal). An approval with `evaluationId` checks the run is
  this org's and copies its score to the new version.
- **Tier 1 auto-apply** (`maybeAutoApply(org, candidateId, evaluationId)`, for P12): only with the owner's
  `tier1AutoApply` on, style tier 1, and a run that is done with 0 hard-limit failures and a score not below
  the live version's (`evaluationPassed`); goes live at 10 %. Default off.
- **Coach:** with the switch on, `CoachingService` (draft rule and coach chat) calls `createFromCoaching`
  instead of inserting into `ai_learning_reviews`.

Every decision writes `audit_logs` (`learning.*`, when a person acted) and a `learning_change` ledger event
(when the org's ledger is on). Teaching inputs also write `training_instruction` / `training_example`.

## Interfaces for brain v3 (P4)

`contracts.ts`: `BrainConfigProvider.getConfig(org, { conversationId, mode: 'live' | 'shadow' })` and
`ApplicablePlaybook.forSituation(org, { customerType, productFamily, stage, objection, channel }, { kinds,
limit })`, both implemented by `LearningProvidersService` and also provided under the tokens
`BRAIN_CONFIG_PROVIDER` / `APPLICABLE_PLAYBOOK` (global module). Items come from the served snapshot by id,
so a rollback serves the old items exactly. `markUsed` / `recordEffect` count use and helped / hurt.

## Settings (`organizations.settings.learning`, owner only)

`tier2Approvers` (`owner`), `tier1AutoApply` (false), `playbookCap` (40, 5 – 200), `crossBusinessLearning`
(always false; true is refused). API `GET|PATCH /api/learning/settings`, MCP `get_learning_settings` /
`update_learning_settings`. The web control is P10.

## API and MCP

`/api/learning`: `settings`, `teach/preview`, `teach`, `candidates` (+ `/:id`, `/approve`, `/reject`,
`/defer`), `playbook` (+ `/:id/retire`), `conflicts` (+ `/:id/resolve`), `versions` (+ `/:id`,
`/:id/rollback`, `/:id/promote`, `live/rollout`, `stats`), `legacy/map`, `status` (P10: switch, settings and what
this person may do).
MCP (`mcp-learning.tools.ts`): `get_learning_settings`, `update_learning_settings`, `preview_teaching`,
`teach_ai`, `list_ai_playbook`, `list_learning_candidates`, `get_learning_candidate`,
`approve_learning_candidate`, `reject_learning_candidate`, `defer_learning_candidate`,
`retire_ai_playbook_item`, `list_learning_conflicts`, `resolve_learning_conflict`, `list_agent_versions`,
`get_agent_version`, `get_agent_version_stats` (P10), `rollback_agent_version`, `set_agent_version_rollout`, `promote_agent_version`,
`map_legacy_rule_reviews`. Deciding tools are AI Employee tier 8.

## Old tables

`ai_behavior_rules` and `ai_learning_reviews` are never changed. `LearningLegacyService.mapReviews` (MCP
`map_legacy_rule_reviews`, dry run by default) reads the old queue into candidates once (unique per review
id), keeping old approvals / rejections as history and linking the mistakes that pointed at each review.

## Seed importer (local DB only)

`node --env-file=backend/.env scripts/learning/import-seed-version.mjs --org <id> [--seed stone-expert]
[--status live|shadow]` turns `scripts/ai-eval/seed/<seed>/*.json` (P2) into version 1: briefing, 22
handbook topics, the facts that need no owner check. Hard limits are left to the policy store. Refuses a
non-local DB and an org that already has a version. Not for prod.

## Tests

- `learning-rules.util.spec.ts` (pure): conflict order, tiers, who decides, signature, triggers, cap,
  rollout, settings, classifier clean-up, legacy mapping, seed builder, translatable refusal texts.
- `learning.db.spec.ts` (needs `LEARNING_TEST_DATABASE_URL` or `MEMORY_TEST_DATABASE_URL` with 0452):
  switch off (old Coach path unchanged), Coach through candidates, proposer cannot approve, tier gating,
  authority block, rejected signature, conflicts and resolution, cap, versions / rollback / rollout /
  providers, audit + ledger, tenant isolation (app and RLS), legacy mapping read-only.
- `mcp/mcp-learning.executor.spec.ts`: catalogue + tiers, AI caller refused on decisions.
