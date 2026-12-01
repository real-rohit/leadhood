# Chat brain v3 (package P4)

One model loop per customer turn on `claude-sonnet-5-5`, replacing classifier + rule filter +
writer + LLM judge + rewrite for orgs where it is on. Design: `docs/ai/chat-brain-v3-recommendation-2026-11.md`
§6, `docs/ai/chat-brain-v3-implementation-plan.md` (P4), `docs/ai/continuous-learning-memory-architecture-2026-11.md` §2.5 / §7.

## Switches

| Switch | Where | Default |
|---|---|---|
| Module `chatBrainV3` | Super Admin → Modules (`org-modules.registry.ts`), env kill-switch `CHAT_BRAIN_V3=off` | off |
| `settings.chatBrainV3.mode` | Settings → AI → Models → Chat brain v3, MCP `update_chat_brain_v3_settings` | `off` |
| `settings.chatBrainV3.rolloutPercent` | same | `0` |
| `settings.chatBrainV3.model` / `effort` | same | `claude-sonnet-5-5` / `low` |
| `settings.chatBrainV3Brain` | seeded by `scripts/ai-eval/seed-brain-v3-config.mjs` from the P2 files | empty (v3 does not run) |

Rollout: FNV-1a hash of the conversation id → bucket 0–99; the chat runs v3 when `bucket < percent`.
Raising the percent only adds chats. Shadow uses the same percent (it costs a Sonnet turn per chat).

## The hook

`ai-agent.service.ts` calls `brainV3Handles(moduleRef, ctx)` once, after the lead, lead state and
pending-handoff retry are loaded and before the classifier. It resolves `BRAIN_V3_TURN` lazily (no
constructor change) and returns `true` only when v3 answered the turn in live mode.

- **off / not in rollout / module off:** one cached settings read, then `false`. No write, no model call
  (`brain-v3.db.spec.ts` "flag off").
- **shadow:** the v3 turn runs in the background (same turn id and abort signal); the old path sends
  the real reply. Write tools are recorded in `trace.wouldRun`, never run; catalogue searches are
  logged as `source: test` and do not feed the missing-demand report; `escalate_to_human` and
  `handover` are recorded, nothing is paused. The draft is saved in `brain_v3_turns` with
  `real_message_id` = the old path's reply when it is already in the chat (P6 can re-resolve it by
  `customer_message_id` otherwise).
- **live:** v3 sends (`InboxService.sendMessage`, `system_agent`, photos with the first message), then
  pauses the chat with a human task when the model handed over. Any failure (exception, refusal,
  empty answer, round budget) → `handled: false` → the old path answers the same turn.

F7: v3 takes every turn the old path used to keep. Vendors (label or vendor / collect type) run in
vendor mode (`record_vendor_offering`, no selling), support types / orgs in support mode, an `ignore`
type is paused with no reply, export buyers get export prices (gate blocks home currency), a pending
hand-off retry gets a turn note (`brain-v3-turn-mode.util.ts`). `ineligible()` keeps only turns where
nobody replies: no lead, passive (extract-only) numbers in live, channels v3 cannot send on (email).
A failed live turn (error, no briefing) goes to the old path only while "Old AI fallback when the new
AI fails" is on (`settings.chatBrainV3OldAiFallback`, default on); off → hand-over with a task.

## The loop (`brain-v3-loop.ts`)

Request body every round: `tool_choice: {type: 'auto'}` (forced tool choice is a 400 on Sonnet
5.5), strict tools, `thinking: {type: 'adaptive'}`, `output_config.effort`, system block 0 with
`cache_control`, top-level automatic `cache_control`, and the message list always ending in a user
turn (no assistant prefill). `stop_reason` is read before content (`refusal` → error). The assistant
content goes back verbatim (thinking blocks included) so the prefix never changes inside a turn.

The model ends a turn by calling `send_reply` (stage + move = the private note, 1–3 messages,
photo product ids, questions answered, handover). The deterministic gate checks the draft; a block
gets ONE corrective retry (the reasons as send_reply's error result); still blocked → the **safe
form** (F2): when every blocking check carries `safe`, code drops the sentences holding the blocked
figure / time / stock claim / number, adds one "the team will confirm" line per kind in the
customer's language (`i18n/safe-lines.messages.ts`), checks it again and sends it with a hand-over
(no third model call; `trace.safeFallback`). Otherwise (a leak, identity, a check without `safe`)
live hands the chat to a person with nothing sent, as before. There is no LLM judge.

### Hard-limit checks (F2, `hard-limit-checks.util.ts`, pure)

| Check | Blocks | Passes |
|---|---|---|
| `ungrounded_money` | an amount no source of this turn gives; a rate worked out from a lump sum ("₹21 per sq ft" from ₹36,000); a range a source does not write ("₹125 to ₹190" when the data says 125–490); a freight amount from another place's row | currency-marked figures of the handbook / tool results, catalogue price fields, numbers in the chat, rate × chat quantity, catalogue rate + business amount; the catalogue span of this turn's lots |
| `chat_price_conflict` | quoting a lot's catalogue price when the chat (or customer file) showed this customer another price for it, or the earlier price without a hand-over | the earlier price + hand-over ("the team will confirm") |
| `delivery_promise` | a dispatch / delivery / transit time not marked as an estimate, any figure the business texts do not give, any date / "tomorrow" (English, Hindi, Hinglish) | the business's own figures with "usually / about / lagbhag / आमतौर"; "guaranteed delivery" in the business texts drops only the estimate word |
| `stock_claim` | a count (generic stock words + the business's own count word, e.g. "<word> count" in its handbook) or a size / thickness / quantity said to be available that no search result this turn shows | stock fields, names, attributes of this turn's results; "will check", questions, the customer's own need |
| `private_contact` | any phone / wa.me number that is not one of the org's own (WhatsApp numbers, members, extra org numbers, `teamContacts` of the brain config / seed `team-contacts.json`) | those numbers in any format |
| `empty_reply` | send_reply with no message | `move` starting "no reply:" (a deliberate silence) |

Prompt (`brain-v3-prompt.util.ts`): cached prefix = behaviour wrapper (answer every question in the
burst, no question in every message, never resend a sentence, stay in the customer's language, say
you will check and hand over when unsure, note stage + move first) + persona + briefing + hard-limit
summary + handbook topic index + example chats; then the customer file, playbook items and turn
notes; then the FULL conversation (`brain-v3-conversation.util.ts`: no 10-message cut; only past
`maxConversationTokens`, default 60k, are the oldest lines dropped and the saved chat summary stands
in for them); then tool results.

## Tools

`search_products`, `look_up_handbook` (new), `update_lead_info`, `save_lead_memory`, `draft_proforma`
(when `aiDraftProforma`), `send_catalog_products` (when catalogue cards are available),
`share_marketing_material` (when the library has candidates), `schedule_followup`,
`escalate_to_human`, `send_reply`. All run through the existing handlers in
`services/orchestration-v2/tool-handlers/` with the org, lead and conversation from the server,
never from the model. `escalate_to_human` only records the hand-over: v3 writes its own hand-over
line and the service pauses the chat after sending (no arbiter call, no canned holding message).

## Contracts (`contracts.ts`): how other packages plug in

Since P6 the four tokens point at the integrated providers in `brain-v3-integrations.ts`. They find
the real services at start-up through `BrainV3Ports` (ModuleRef, `strict: false`, lazy imports so
AiModule's files import no outside module) and fall back to the P4 default when a service is
missing, its module is off or a call fails. The start-up log says what is wired
(`[BrainV3Ports] wired: policy=… customerFile=… config=… playbook=… catalogKnowledge=…`).

| Token | Real provider (P6) | Fallback (P4 default) |
|---|---|---|
| `BRAIN_CONFIG_PROVIDER` | P9 `LearningProvidersService.getConfig` (agent version for this chat's rollout share; business facts appended to the briefing; examples from example items); limits text from P3 `PolicyGateService.snapshot().promptSummary` | `DefaultBrainConfigProvider`: `settings.chatBrainV3Brain` (P2 seed). Model / effort always come from the owner's v3 settings |
| `CUSTOMER_FILE_PROVIDER` | P5 `CustomerFileService.getForPrompt(org, lead, 500)`; `markUsed` after a live send | `DefaultCustomerFileProvider` (lead record + facts + stage + saved summary) when the file is off or empty |
| `BRAIN_POLICY_GATE` | default checks **plus** P3 `PolicyGateService.checkReply` on **enforce** with the products this turn's searches returned | `DefaultPolicyGate` |
| `APPLICABLE_PLAYBOOK` | P9 `forSituation` (16 asked, 8 kept) with the lead's stage and customer type, then P13 `MOVE_CHOOSER.applyToTurn` keeps one item per group of alternatives (off / error = all items); chosen items carry `moveChoice` into `trace.prompt.moveChoices`; `markUsed` after a live send | none |

Two ports go to the tool runner: D2 `CatalogKnowledgeLookupService.lookup` (the customer's burst and
every `search_products` query are checked first; a not-stocked name returns the honest statement and
no products, and the turn prompt gets a `[NAMES WE DO NOT STOCK]` block) and P3 `nextOffer` behind the
tool `work_out_price_offer` (only offered when the policy store is there): code picks the price,
`hand_over` becomes the turn's escalation. Shadow and eval never write offer events.

## Blind review (P6)

- `brain_v3_pairs` (migration 0461): today's reply and the v3 draft for one customer turn, from
  shadow turns (made on read once the real reply is in the chat), local replays of real chats, and the
  AI sandbox. No FK to conversations (replayed chats may not exist locally). `brain_v3_votes`: one
  vote per person and pair; left / right is fixed per person (`leftSideFor`, sha256) and mapped to
  old / v3 when stored. Failure patterns per pair in `brain-v3-pairs.util.ts`.
- REST `ai/brain-v3/review`: `GET pairs` (filter todo / voted / all, pattern), `POST pairs/:id/vote`,
  `GET tally` (owner / admin / manager), `POST sandbox-draft` (owner / admin; one shadow draft for the
  newest customer message of a chat, reading the chat only up to that message).
- MCP: `list_chat_brain_v3_pairs`, `vote_chat_brain_v3_pair`, `get_chat_brain_v3_vote_tally`.
- Web: `/dashboard/ai-compare` (Compare replies) and the "Try the new AI on this chat" panel in the AI
  sandbox (`/dashboard/playground`). Mobile: n/a (reviewing two long replies side by side is desk
  work for the owner or a manager; the phone has no AI-quality screens; MCP covers it on the go).

## Trace, usage, ledger

`brain_v3_turns.trace`: `versionId`, `model`, `effort`, prompt sizes (static / dynamic / tools,
estimated tokens), conversation stats (total / included / omitted / summarized), customer-file
source, playbook item ids, tools offered, every round (stop reason, prompt / cached / cache-write /
output tokens, latency, tools), cache-hit rounds, tool calls, gate attempts with checks, corrective
retry, handbook topics read, shadow `wouldRun`, escalation, marketing file, error kind. `cost_usd`
from the Claude price table; `latency_ms` for the whole turn.

Every model round is one `ai_usage_logs` row (`brain_v3_reply` live / `brain_v3_shadow`, service
`replies`, metadata `brainV3: true`, `stopReason`, `versionId`) with the turn id from `aiCallContext`,
through `AiCoreService.callClaudeMessages` (same spend cap, credits and key rules as every call).
Ledger (P1, written while the org's ledger is on): `shadow_comparison` per shadow draft; live:
`gate_decision` per gate attempt, `guard_hit` per blocking check, `handoff` when it hands over.

## Owner surfaces

- Web: Settings → AI → Models → "Chat brain v3" card (`frontend/src/components/ai-settings/ChatBrainV3Card.tsx`).
- REST: `GET/PATCH /api/ai/brain-v3/settings`, `GET /api/ai/brain-v3/turns` (owner / admin).
- MCP: `get_chat_brain_v3_settings`, `update_chat_brain_v3_settings`, `list_chat_brain_v3_turns`.
- Mobile: n/a (the phone has no AI models screen; the mode is set on the web or over MCP).

## Scripts

- `node --env-file=backend/.env scripts/ai-eval/seed-brain-v3-config.mjs [--org <id>] [--dry-run]`:
  writes the P2 briefing / limits / handbook into the org setting (local DB only; never switches v3 on).
- `node --env-file=backend/.env scripts/ai-eval/run-brain-v3-once.mjs --conversation <id> [--seed-dir scripts/ai-eval/seed/stone-expert]`:
  one shadow turn on one stored chat, prints the draft, trace and cost. **Spends real money.**

- Golden set (P0): v3 is the eval reply path `brain_v3` (`brain-v3.eval-path.ts`, registered with P0's
  `EvalReplyPathRegistry` on start; drafts via `BrainV3Service.draftEval`, operation `ai_eval_draft`).
  From the command line: `node --env-file=<main>/backend/.env dist-tmp/src/scripts/brain-v3-eval.js --org <id>
  --seed-dir ../scripts/ai-eval/seed/stone-expert [--repeats 3] [--budget 20] [--out <file>]` after compiling
  to `dist-tmp` (tsx cannot boot the whole app). Spends real money; `--dry-run` shows the estimate.
  The output adds each attempt's trace and `inventPriceBackedByCatalogue`: `invent_price` hits whose every
  quoted rate came from that attempt's catalogue search (P0's grader cannot see tool results).

- P6 local runs (all refuse a non-local `DATABASE_URL`):
  - `dist-tmp/src/scripts/brain-v3-local-setup.js [--approve-catalog-knowledge]`: seed config, P3
    `importLegacy`, optionally approve the D2 seed drafts on the local copy (prints the undo list).
  - `brain-v3-eval.js` now takes `--patterns`, `--ids` and `--out-slim <file>` (scores + v3 numbers, no
    reply text, for `scripts/ai-eval/results/`); its summary has `brainV3.metrics` (cost per turn,
    latency, cache hit rate, rounds per turn, outcomes, tools, gate blocks).
  - `bash scripts/ai-eval/export-replay-chats.sh <N> <out.json>`: READ-ONLY export of the last N chats
    with an AI reply from prod (writes outside the repo), then
    `brain-v3-replay.js --file <out.json> [--limit 40] [--budget 3]` prints the estimate; `--yes` drafts
    each chat with v3 locally and saves the pairs for Compare replies. **Spends real money.**

## New AI setup for any workspace (F5, `setup/`)

`BrainV3SetupService` drafts a workspace's briefing, handbook, facts, limits and team contacts from its own data
(`setupSourcesSql`: profile, sign-up answers, persona / purpose, old rules, playbooks, discount limits, categories and
prices, catalogue knowledge, own numbers, members, 5 anonymised best chats), one model call per section on the v3 model
(org key or platform key, operation `brain_v3_setup`). Checks in `setup-generator.util.ts`: facts cite existing source rows
and their numbers must be in them; prose loses sentences with numbers / phones not in the data; support workspaces get a
support briefing. Saved as a `draft` agent version + `settings.chatBrainV3Setup`; approve makes it live and writes
`settings.chatBrainV3Brain`; go live also sets mode / share. REST `ai/brain-v3/setup`, MCP `get_new_ai_setup`,
`draft_new_ai_setup`, `edit_new_ai_setup`, `go_live_new_ai_setup`, `update_new_ai_platform_settings`; web card
"Set up the new AI". New workspaces: drafted on `onboarding.org.completed` (platform setting `brain_v3_setup`).
Reviewed seed files go to prod with `src/scripts/brain-v3-load-setup.ts` (backup row, refuse unless `--replace`, undo).
Local: `scripts/ai-eval/export-setup-sources.sh` → `src/scripts/brain-v3-setup-draft.ts`; check on real turns with
`export-replay-chats.sh … turns` → `src/scripts/brain-v3-setup-check.ts`.

## Tests

`brain-v3-flag.util.spec.ts` (rollout hashing), `brain-v3-loop.spec.ts` (mocked provider, tool
round-trips, corrective retry, refusal, request body rules), `brain-v3-tool-runner.spec.ts` (shadow
never runs a write tool), `brain-v3-conversation.util.spec.ts`, `default-providers.spec.ts` (gate),
`brain-v3.hook.spec.ts`, `brain-v3.db.spec.ts` (local DB: flag off does nothing, shadow never sends,
live sends, live error → old path, blocked → hand-over, tenant isolation, settings rules; needs
`BRAIN_V3_TEST_DATABASE_URL` and migration 0450).
