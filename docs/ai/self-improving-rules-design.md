# Self-improving AI rules: replay test + after-approval tracking

Status: design, 2026-10-30. Builds on PR #279 (Claude rule-review queue, live 3220ecffd).

## Why

Today the loop is: Claude's Galti Zero audit finds a mistake → `create_ai_rule_review` →
owner approves in AI Brain → rule is live. Nobody checks whether the rule fixes the mistake,
breaks good replies, or still matters a week later. Rules pile up and start to contradict.

Target loop:

```
signals ─► mistake log ─► classify (rule / knowledge / code / setting)
                               │ rule
                               ▼
                         proposal (PR #279) ─► replay test ─► owner approves
                                                                  │
                         auto-revise ◄─ not working ◄─ rule watch ◄┘
```

Every step is an MCP tool with the same permission as the app (owner rule: MCP covers every
feature), so Claude can run, read and steer the whole loop.

## What already exists (reuse, don't rebuild)

| Need | Existing piece |
|---|---|
| Rule store, versions, audience | `ai_behavior_rules` (`version`, `audience`, `isCoreRule`, tags, embedding) |
| Proposal queue | `ai_learning_reviews` + `ai-rules.service.ts` (create/update/merge/deactivate since #279) |
| Judge | `orchestration-v2/validate.service.ts` `validateReply(org, draft, customerMsg, rules, ctx)` — standalone, no DB |
| Draft without sending | Playground (`modules/playground`) runs the full pipeline on `playground_instance_<org>`, rows cleaned by `playground-cleanup.service.ts` |
| Per-turn trace | message metadata `decisionTrace` (`rulesUsed`, `pipeline.validate.outcome`), `ai_decision_traces` |
| Country gating | `gateRulesForCountry` (`ai-agent.service.ts:1844`) |
| Eval harness pattern | `backend/scripts/evaluate-group-ai.cjs` (group AI only) |

Missing: a mistake log, a "draft for this conversation with this rule set" entry point, replay
results, and any tracking after approval.

## Phase A — Mistake log (small, do first)

New table `ai_mistakes`:

| column | note |
|---|---|
| organization_id, conversation_id, message_id | the AI reply that was wrong (message_id nullable for "should have replied") |
| kind | `rule` \| `knowledge` \| `code` \| `setting` — only `rule` goes to the rule queue |
| cluster_key | short stable slug, e.g. `quoted-usd-to-domestic`; same mistake = same key |
| description, evidence | what went wrong, quote from chat |
| source | `galti_zero` \| `validate_block` \| `agent_takeover` \| `coach` \| `manual` |
| status | `open` \| `proposed` \| `fixed` \| `wont_fix` |
| review_id, rule_id | link to the proposal / rule that is meant to fix it |

Free signals written automatically (no LLM):
- Validate blocked a draft (`decisionTrace.pipeline.validate.outcome = blocked`).
- Agent paused AI or replied by hand within 10 min of an AI reply (`pause_ai` / human message).
- Playground coach feedback (`coaching.service.ts draftRule`).

`kind = code` mistakes become a developer task, `knowledge` a catalog/FAQ task — not rules.
(The International Buyer bug of 26–30 Oct was `code`; a rule would not have fixed it.)

`ai_learning_reviews` gets `mistake_cluster_key` (and `create_ai_rule_review` accepts it) so a
proposal knows which mistakes it is for.

MCP: `log_ai_mistake`, `list_ai_mistakes` (filter kind/cluster/status/source/date),
`update_ai_mistake` (classify, link, close), `get_ai_mistake_clusters` (counts per cluster, trend).

## Phase B — Replay test before approval

**Cases**
- *Fail cases*: the AI replies in `ai_mistakes` for the proposal's cluster (max 10).
- *Guard cases*: 20 recent AI replies from the same audience whose turn used at least one of
  the rules the proposal touches (`rulesUsed`), with no mistake logged and a customer reply
  after it. These catch regressions.

**Run** (one BullMQ job per replay, `DISABLE_BACKGROUND_WORKERS` respected):
1. For each case, load the conversation up to the customer message before the AI reply.
2. Generate a draft with the *proposed* rule set: active rules with the proposal applied in
   memory (create adds, update replaces text, merge/deactivate remove). Entry point: a new
   `AiAgentService.draftForReplay(conversationId, uptoMessageId, rulesOverride)` that reuses the
   playground path (suppressed outbound, playground instance) — no customer message is sent and
   rows are cleaned as playground rows are today.
3. Judge each draft:
   - fail case → "does this draft still make mistake X?" (one structured call with the mistake
     description + evidence),
   - every case → `validateReply` with the proposed rule set (regressions = newly non-compliant
     or contradicting the old good reply's key facts).
4. Save `ai_rule_replays` (review_id, status, fixed/total fail, regressed/total guard, cost, per-case
   JSON with old reply, new draft, verdict).

**Owner card** (AI Brain pending review): "Fixes 7/9 past mistakes · 0/20 good replies changed
for worse · cost ₹4". Approve stays enabled; a red line when regressions > 0.

**Cost guard**: max 30 cases per run, per-org daily replay cap in AI settings; reuse the
org's spend cap (`get_ai_spend_cap`). Local tests use gemini-3.1-flash-lite only.

MCP: `run_rule_replay(reviewId, maxCases?)`, `get_rule_replay(replayId | reviewId)`,
`list_rule_replays`. `create_ai_rule_review` gets `autoReplay: true` (default) so Galti Zero
proposals arrive already tested.

## Phase C — Rule watch after approval

On approve (in `approveReview`), insert `ai_rule_watches`: rule_id, review_id, cluster_key,
baseline = mistakes per 100 AI replies for that cluster in the 14 days before, check_at
+7d and +14d.

Daily job:
- *working*: cluster rate dropped ≥ 50% → mark mistakes `fixed`, watch closed.
- *not working*: rate not lower → auto-create an `update` proposal (source `rule_watch`) with
  the new examples, or `deactivate` if the rule never appears in `rulesUsed` (it is not even
  being selected — a tag/selection problem, logged as `kind = code`).
- *regressed*: Validate blocks citing this rule rose → `deactivate` proposal + owner alert. (a proposal only:
  nothing is switched off until a person approves it).

MCP: `list_rule_watches`, `get_rule_effect(ruleId)` (before/after numbers, examples).

## Phase D — Rule budget and conflicts

- Org setting `maxCoreRules` (default 25). A proposal that would exceed it must be a merge.
- On `createReview`: compare against the 5 most similar active rules (embedding exists via
  `rule-auto-heal.service.ts`; selection does not use it yet) and one LLM call "conflicts /
  duplicates?". Result shown on the card; Galti Zero told to prefer `update`/`merge`.

MCP: existing `update_ai_orchestration_settings` gets `maxCoreRules`; `check_rule_conflicts(text)`.

## Phase E — Auto-approve (only after A–C have run 4+ weeks)

Setting `ruleAutoApprove { enabled: false, categories: ['Tone'], minFixRate: 0.8,
maxRegressions: 0 }`. A proposal passing replay inside those limits is applied without the
owner. Owner sees a daily "auto-applied" list. Off by default; owner switches it on.

**What the code does (checked 2026-11-24, `rule-watch.service.ts`):** the rule watch never rolls a rule
back by itself. On "not working" it queues an `update` proposal and on "regressed" a `deactivate`
proposal plus an owner alert; both wait in the review queue like any other proposal. Undoing an applied
rule is `rollbackReview` (`rollback_ai_rule_review`), started by a person. Automatic rollback on
regression is part of chat brain v3 (learning core P9 versions + the watch in P12), not of this design.

## Order and size

| Phase | Size | Depends on |
|---|---|---|
| A mistake log + free signals + MCP | ~2 days | — |
| B replay (draftForReplay, judge, card, MCP) | ~4–5 days | A |
| C rule watch + daily job + MCP | ~2 days | A |
| D budget + conflicts | ~1 day | — |
| E auto-approve | ~1 day | B, C running a month |

A and D can start in parallel. B is the one that changes owner decisions most.

## Open questions for the owner

1. Replay cost: OK to spend up to ~₹5 per proposal on the live model? (cheaper model = less
   trustworthy result)
2. Should an agent hand-reply within 10 min always count as an AI mistake, or only when the
   agent's reply contradicts the AI's?
3. Core-rule limit: 25 a good start?
