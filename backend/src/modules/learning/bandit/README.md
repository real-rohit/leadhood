# Move chooser (chat brain v3, package P13)

Learns which of several **approved** ways of handling the same situation works better, live. Spec:
`docs/ai/top-seller-agent-deep-dive-2026-11.md` §3.5; research: Thompson sampling beats greedy picks for
LLM agents (arXiv 2404.02649), discounted samplers handle changing behaviour (arXiv 2610.18354), fast and
slow rewards (arXiv 2603.01481). Offline check: `docs/ai/move-chooser-dry-run-stone-expert.md`.

## What it may and may not do

- It only chooses among playbook items (P9) that a **person** grouped as alternatives. Nothing is grouped
  automatically. An arm must be in the turn's items from P9, have status `active`, and not be paused.
- It never writes, edits, approves or retires an item, and never touches policies, tools, permissions or
  wording outside the item. The only way an alternative leaves the playbook is a person promoting the winner,
  which calls P9's `retireItem` (owner / admin, makes a new agent version).
- Verdicts say "is doing better" with counts; never why.

## Switches

- Org module `learningV3` (P9) **and** `settings.moveChooser.enabled` (own switch, default **off**, owner /
  admin and a person). Off → `applyToTurn` returns the very same array: brain v3 gets what it gets today.
- Settings (`organizations.settings.moveChooser`): `explorationCapPercent` 10 (0–50), `halfLifeDays` 60
  (7–365), `minPerArm` 20 (5–500), `pauseAfterHarms` 3 (1–50, in 30 days), `fastWindowHours` 48 (6–168),
  `slowWindowDays` 30 (3–120). API + MCP; the web control is a P10 touch-up (tracker Parking lot).

## Tables (migration 0466, RLS forced on `app.current_org_id`)

| Table | What |
|---|---|
| `move_alternative_groups` | name, note, status active / archived / promoted, default item, who made / promoted it |
| `move_alternative_members` | one arm: group, playbook item (unique per org: an item is in one group only), label A / B / …, paused at / reason, resumed at / by |
| `move_choices` | which arm a chat got: bucket + key + level, serving probabilities, explored, seed, agent version, turn ids, turns served; fast / slow rewards, slow kind and value, harms, effect sent to P9. One open row per chat and group (sticky) |
| `move_arm_stats` | discounted Beta posterior per arm and bucket key, rebuilt by the job |

## The turn (`MoveChooserService.applyToTurn`, token `MOVE_CHOOSER`)

For every active group with items in this turn: drop all its members from the list, add back one.

1. The chat already has an open choice whose item is still an arm → that one (sticky; turn counted).
2. One arm left (others paused / not active) → that one; an open choice for another arm is superseded.
3. Otherwise a new choice: bucket = customer type, product family, stage, channel. The narrowest level where
   every arm has `minPerArm` chats with a result is used (type + family + stage + channel → type + family →
   type → all chats). Thompson shares from 2,000 seeded draws; the arms other than the current best (highest
   posterior mean, ties → the default) together get at most the exploration cap. Pick with a seeded uniform
   (seed = conversation + group, so a chat always gets the same pick from the same evidence; tests pass a
   seed). Written to `move_choices` and as a `move_choice` ledger event (bucket + probabilities) when the
   org's ledger is on.

Any error → the original items (never breaks a turn).

## Rewards (`MoveChooserRewardsService`, hourly; off with `DISABLE_BACKGROUND_WORKERS` / tests)

Per choice, from the moment of choice until it was superseded:

- **Fast** (48 h): customer replied, sent a photo / video, `update_lead_info` succeeded (ledger tool result),
  or the lead moved to a stage named planned / scheduled / booked.
- **Slow** (30 days): sale (won stage, accepted / paid proforma, or a `sales` row from S1, value from the sales
  ledger first) > proforma sent (value) > a "visit … done / complete / visited" stage; a lost stage closes it as
  0. Null while waiting; a late outcome updates the same choice.
- **Harms**: `guard_hit` events in the turns this arm was served (by turn id; without turn ids, from the choice
  to 15 min after the last served turn) and AI `handoff` events. A harm adds 3 failures (counts strongly).
- Posterior: Beta(1, 1) + Σ weight × (0.3 fast + 0.7 slow), weight = 0.5^(age / half-life).
- Pause: `pauseAfterHarms` harms on an arm's choices in 30 days (since its last resume) → paused for review
  (ledger `learning_change`); a person resumes it.
- P9 counters: `recordEffect` once per choice (claimed in the row first): helped = slow success, hurt = harm.

Idempotent: rewards are a pure function of the data, stats are rebuilt from scratch, effects are claimed once.

## Report (`GET /learning/move-chooser/report`, MCP `get_move_chooser_report`)

Per group, for all chats and per customer type: chats, explored, fast and slow successes / decided with Wilson
95% intervals, sales value, harms, posterior mean, paused. Verdict only when both arms have `minPerArm` chats
with a result, the better one has ≥ 5 successes (10 together) and |z| ≥ 1.96 (slow first, then fast):
"B is doing better for home buyer: 31 of 80 vs 14 of 76 reached a visit, quote or sale." Otherwise
"Not enough data yet for …". Web words with placeholders: `frontend/src/i18n/app/webMoveChooser.ts`.

## API and MCP

`/api/learning/move-chooser`: `settings` (GET / PATCH), `groups` (GET / POST), `groups/:id` (GET / PATCH:
name, note, add / remove items, default, archive), `groups/:id/items/:itemId/resume`, `groups/:id/promote`,
`report?groupId=`, `conversations/:id/choices`, `recompute`. Read = MANAGE_WORKFLOWS; changes owner / admin,
a person (checked in the services, shared with MCP).
MCP (`mcp-move-chooser.tools.ts`): `get_move_chooser_settings`, `update_move_chooser_settings`,
`list_move_alternatives`, `group_move_alternatives`, `update_move_alternatives`, `get_move_chooser_report`,
`resume_move_alternative`, `promote_move_alternative` (confirm), `recompute_move_chooser_results`. Deciding
tools are AI Employee tier 8 and refuse AI callers.

## Tests

- `bandit-core.util.spec.ts` (pure, 21): seeded determinism, Beta draws, cap and default, cap 0, exploration
  share over 3,000 chats ≈ 10%, ties, bucket keys and fallback, fast / slow / lost / superseded windows, late
  outcome, harm weight and pause threshold, discount, verdict wording and thresholds, intervals, settings.
- `move-chooser.db.spec.ts` (needs `MOVE_CHOOSER_TEST_DATABASE_URL` / `LEARNING_TEST_DATABASE_URL` with 0452,
  0464, 0466; 11): grouping rules (person, owner / admin, learningV3, active live items, same situation, one
  group per item), flag off = same array and no rows, settings, one arm per turn + ledger event, stickiness and
  seed, inactive / paused arms, rewards + attribution + idempotency + helped once, pause on hard-limit failures
  and resume, report, tenant isolation (app + RLS), promote through P9.
