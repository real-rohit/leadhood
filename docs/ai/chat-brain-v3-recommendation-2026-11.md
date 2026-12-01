# Chat brain v3: why the chat feels dumb and what to build instead

Date: 2026-11-24. Status: recommendation, nothing built yet.
Input: the owner's brief "VentaIQ Continuous Learning & Memory Architecture", the live code, prod usage logs (last 7 days) and a sample of real chats.

## 1. Short answer

The chat is not dumb because it lacks one more engine. It is dumb because of how it is built today:

- the **smallest model** (Claude Haiku 5.5) does the hardest job,
- it reads a **39,000-token prompt** with 50 rules in it,
- and each customer message goes through a **pipeline of about 9 model calls** (classify, extract, pick rules, write, judge, rewrite).

Every past fix added a rule, a classifier or a guard. Each one made the prompt longer and the reply more scripted. The fix is to go the other way: **one strong model, one loop, the whole conversation in front of it, a short briefing, tools for facts, hard limits in code, and learning that is tested on real chats before it goes live.**

## 2. What is measured (prod, 7 days to 2026-11-24)

| Measure | Value | Source |
|---|---|---|
| AI turns | 1,421 | `ai_usage_logs` grouped by `turn_id` |
| Model calls per turn | 8.7 average, 9 median, 11 at p90 | same |
| Prompt tokens per turn (all calls) | about 102,000 | same |
| Reply call (`general_chat`) | Haiku 5.5, 38,900 prompt tokens, 3.0 s | same |
| Judge call (`validate_reply`) | Haiku 5.5, 25,700 prompt tokens, not cached, on 1,078 turns | same |
| Sum of model latency per turn | about 19 s (plus the 15 s wait for message bursts) | same |
| Active behavior rules, Stone eXpert | 50 rules, 100,462 characters | `ai_behavior_rules` |
| Logged AI mistakes | 1,081 open, 211 needs review, 198 proposed, **1 fixed** | `ai_mistakes` |
| Rule proposals ever created | 55 | `ai_learning_reviews` |

## 3. What the real chats show

Seven recent Stone eXpert conversations were read. This is a small sample, but the same patterns repeat in all seven.

| What happened | Example |
|---|---|
| Every reply ends with a form question | "Aapka kaam lagbhag kitne sqft ka hai?", "Kaunsa din aur kitne baje aayenge?" on almost every message |
| The customer's actual question is skipped | "Tiles bhi btayiye" and "Kitchen, toilet bathroom alag se" got no answer; the next reply asked "Alaska granite chahiye ya marble?" |
| Same reply sent twice | "Wadia black pathar price" asked twice, answered twice with the same sentence |
| A typo is treated as a product | Customer typed "Dress" (most likely "address"); reply: "'Dress' naam ka stone hamare stock mein exact nahi dikh raha" |
| Forgets what was said two messages ago | Customer said "Gorakhpur"; two replies later: "Aap kis city se hain, Gorakhpur ya Varanasi?" |
| Follow-up ignores the chat | Next-day template asks "material kis kaam ke liye chahiye?" after the customer already answered it; one uses the raw name "Mr_Rishav_Thakur_027 ji" |
| Hand-off loses everything | After a long chat the human opens with "Quantity kitni chahiye? Delivery kab tak? Aap kis city se hain?" |
| Language flips | English, then Hinglish, then English inside one chat |
| Slow replies | Two replies in the sample came 30 minutes and 3 hours after the customer message (cause not checked yet) |

## 4. Why, in the code

Paths are under `backend/src/`.

1. **Model.** `general_chat` routes to the `replies` service, which defaults to `claude-haiku-5-5` at low effort (`modules/ai/utils/ai-service-routing.util.ts:242-280`).
2. **Prompt.** All active `ai_behavior_rules`, pricing, escalation and negotiation rules and objection playbooks are loaded without a limit (`modules/ai/services/context-builder.service.ts:225-263`), then filtered by tags (`ai-agent.service.ts:1546-1627`). Rules that say "ask sqft", "ask city", "push visit" are always on, so the model does all of them every time.
3. **Pipeline.** A classifier (`message_context_analysis`) reads only the last 6 messages and decides the intent. That intent decides which rules, playbooks and prices the writer sees (`ai-agent.service.ts:2394-2420, 2912-2946`). When the classifier is wrong, the writer never sees what it needed. This is how "Dress" became a stone.
4. **Short memory.** The writer gets the last 10 messages, older ones cut to 600 characters (`ai-agent.service.ts:1979-1999`), and 400 tokens of recalled memory (`memory/adapters/reply-memory.util.ts:5`).
5. **Judge.** A second Haiku call with a 25,700-token prompt judges the reply, and a third rewrites it. It adds delay and makes replies more careful and more generic.
6. **Learning loop is jammed.** Mistakes are logged well, but the only way to fix one is a new rule (`ai_learning_reviews`), which makes point 2 worse. 1,081 are open, 1 is fixed.
7. **Price limits are not enforced in chat.** The reply path's price-floor and "final price" guards default to `shadow` (log only) and compare with the product base price, not the owner's `pricing_rules` (`modules/ai/utils/sales-guards.util.ts:33-37, 164-215`). `approval_requests` has decide code but nothing creates a request.
8. **Five memory stores.** `memory_facts`, `assistant_memory_items`, `ai_employee_memory`, `leads.ai_memory` / `lead_states.extracted_data`, `memory_blocks`. The reply AI reads a thin slice of two of them.

Note on the brief: it says to keep the Goal Engine. That engine was already removed (migration `0231_drop_process_goal_engine.sql`). Nothing in this plan brings it back.

## 5. What the research says

Verified facts first, each with its source. Accessed 2026-11-24.

| Finding | Source |
|---|---|
| Context is a limited attention budget; give the model the smallest set of high-value tokens and let it fetch the rest with tools | Anthropic, "Effective context engineering for AI agents" https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents |
| ACE: keep a playbook of small items updated by small edits (generator, reflector, curator). Full rewrites cause "context collapse" and "brevity bias" | arXiv 2510.04618 https://arxiv.org/abs/2510.04618 |
| ReasoningBank: learn short strategy notes from both successes and failures, not raw transcripts | arXiv 2509.25140 https://arxiv.org/abs/2509.25140 |
| GEPA: improve a prompt offline by reflecting on failed examples and testing candidates against an eval set | arXiv 2507.19457 https://arxiv.org/abs/2507.19457 , https://github.com/gepa-ai/gepa |
| Agents often ignore condensed summaries of experience and lean on detailed examples | Zhao et al., ICML 2026, arXiv 2601.22436 https://arxiv.org/abs/2601.22436 |
| A customer can poison an agent's memory just by chatting (98% injection success in the paper) | MINJA, arXiv 2503.03704 https://arxiv.org/abs/2503.03704 |
| Self-evolving agents can drift into harmful behavior through memory and workflow changes | "Your Agent May Misevolve", ICLR 2026 https://iclr.cc/virtual/2026/poster/10010580 |
| Reliability must be measured by running the same simulated customer several times (pass^k); top agents were under 50% on tau-bench | arXiv 2406.12045 https://arxiv.org/abs/2406.12045 |
| Memory vendors' benchmark numbers contradict each other; a plain agent with file tools scored 74% on LoCoMo, above a paid memory layer's own number | Letta https://www.letta.com/blog/benchmarking-ai-agent-memory |
| Zep/Graphiti: facts with valid-from / valid-to times | arXiv 2501.13956 https://arxiv.org/abs/2501.13956 |
| pgvector 0.8 iterative scans fix filtered (per-tenant) vector search | https://www.postgresql.org/about/news/pgvector-080-released-2952/ |
| Langfuse is MIT-licensed and fully self-hostable; promptfoo is a CLI eval runner | https://langfuse.com/compare/braintrust , https://www.braintrust.dev/articles/braintrust-vs-promptfoo |

What I take from it (my judgment, not a fact):

- The winning pattern in 2026 is a **simple loop with a strong model**, not a bigger orchestration.
- Learned behavior should be **small tested items and real examples**, never a growing pile of rule text.
- Customer chat must never write to shared (business-wide) memory on its own.
- You already have the right memory table (`memory_facts` has scope, provenance, trust, valid-from/to, versions). **Do not buy Mem0, Zep or Letta now.**
- You already have a policy gate in code (`ai-employees/policy`). **Do not add Cedar or OPA.**

## 6. Target design

### 6.1 One brain

One model call loop per customer turn, replacing classifier + rule filter + writer + judge + rewrite.

- **Model:** `claude-sonnet-5-5` (owner decision 2026-11-24; Opus is out on cost). Start at low effort for chat and test medium. It forbids forced `tool_choice`, so the current `toolChoice` / forced-JSON call must change to `auto` plus strict tools or structured output.
- **Sees:** the full conversation (no 10-message cut), the customer file (6.3), the business briefing (6.2), and tool results.
- **Tools** (most exist already in `ai-agent.service.ts:3421-3810`): `search_products`, `send_catalog_products`, `share_marketing_material`, `draft_proforma`, `schedule_followup`, `escalate_to_human`, `save_lead_memory`, plus two new ones: `look_up_handbook(topic)` and `get_delivery_estimate(city, sqft)`.
- **Prompt caching:** briefing and tools are the cached prefix; conversation after it.

### 6.2 Briefing instead of rules

One page per business, written like a briefing for a new salesperson: who we are, how we talk, what a good chat looks like, what we never do. About 1,500 to 2,500 tokens. Plus 10 to 20 **real chats by the best human salesperson** as examples.

The 50 rules do not go into the prompt. They are sorted into three places:

| Kind of rule | Where it goes |
|---|---|
| Hard limit (price floor, discount cap, no delivery promise, no vendor phone) | Code, checked before send. Already written in `sales-guards.util.ts`; switch to enforce and read `pricing_rules` / `negotiation_rules` |
| Fact or procedure (freight, sizes, payment terms) | Handbook, fetched with `look_up_handbook` only when needed |
| Style and judgment | The one-page briefing and the examples |

### 6.3 Memory: a customer file

One short file per customer (name, city, project, what they liked, objections, promises made, last state), always in the prompt. A background job rewrites it after each chat goes quiet. Storage: `memory_blocks` + `memory_facts` with lead scope. `leads.ai_memory` and `lead_states.extracted_data` become read-only mirrors, then go.

Follow-ups and hand-offs read the same file, so a follow-up cannot ask what was already answered and the human gets a three-line summary instead of starting again.

### 6.4 Human feel

Small things that matter more than any engine: answer every question in the burst; do not ask a question in every message; never repeat a sentence already sent; stay in the customer's language; say "I will check" and hand off when unsure; short messages, split like a person types.

### 6.5 Learning without rule pile-up

| Source | What it becomes | Who approves |
|---|---|---|
| Owner says "do not say sir" | A briefing edit (style) or handbook edit (fact), new version | Owner, one tap |
| Human takes over and replies | A candidate example chat; nightly job proposes the best ones | Owner or manager |
| Guard hit or bad chat | An eval case first; a fix second | Nobody; cases are just tests |
| Patterns across many chats | A small playbook item with helped / hurt counters (ACE style); retired when unused | Risk-based (table below) |
| Weekly | Offline prompt improvement (GEPA style) against the eval set; owner sees a before/after diff | Owner |

Risk tiers, as in the brief: wording and style may auto-apply after passing the eval; new selling approach needs a person; price, discount, refund, warranty, delivery promises need an authorized person; permissions and tools are never changed by learning. The model that proposes a change never approves it (already true: rule approval is tier T8 "never" for AI actors).

Customer messages are evidence only. They can update that customer's file. They can never change the briefing, handbook or limits.

### 6.6 Versions, rollout, rollback

One new table, `agent_versions`: a full snapshot of briefing + handbook + examples + model + settings, with author, approver, eval score and status (draft, shadow, live, retired). Every turn records the version id. Rollout by conversation hash (shadow, 10%, 50%, 100%). Rollback is switching the live pointer back. This replaces the JSON-packed state in `ai_learning_reviews`.

### 6.7 Evaluation

- **Golden set:** 150 to 300 scenarios taken from real chats: the nine failure patterns in section 3, human-takeover moments, labelled mistakes.
- **Simulated customer** plays each scenario; a stronger model grades with a short rubric (answered the question, no repeated question, grounded prices, right language, moved the sale forward); each scenario runs 3 times.
- **Gate:** no version goes live unless it beats the current one and has zero hard-limit failures.
- **Live watch:** takeover rate, repeated-question rate, reply time, guard hits, visit / sale rate per version. Conversion is watched, but never traded against truthful claims.

## 7. What to buy

| Item | Why | Rough cost |
|---|---|---|
| Anthropic API, Opus 5.5 or Sonnet 5.5 for replies | The single biggest quality change | At about 6,000 turns a month: roughly $100 to $200 on Sonnet 5.5, $200 to $400 on Opus 5.5 (estimate; today's Haiku pipeline is about $60) |
| Langfuse (self-hosted, free) or Langfuse Cloud | See every turn, keep the eval set, compare versions | Free self-hosted |
| Nothing else | Memory, policy, queues and vectors already exist in the stack | |

Not recommended now: Mem0 / Zep / Letta, any multi-agent framework, a policy engine, fine-tuning.

## 8. Plan

Estimates are rough working days for one agent session with owner review.

| Phase | What | Days | Done when |
|---|---|---|---|
| 0 | Golden set from real chats + grader; score today's pipeline as baseline | 2 to 3 | Baseline number exists |
| 0b | Quick fixes on today's system: follow-ups read the chat, hand-off summary, raw-name cleanup, price guards to enforce | 2 | The four patterns stop appearing |
| 1 | Brain v3 behind an org flag: new reply path, briefing, handbook tool, customer file. Shadow mode: drafts saved next to real replies, not sent | 5 to 7 | Owner blind-compares 50 pairs; v3 wins on the eval |
| 2 | Live at 10%, then 50%, then 100% for Stone eXpert; old pipeline kept as fallback for two weeks | 3 + watching | Takeover rate and repeated-question rate down |
| 3 | `agent_versions`, Train screen (instruct, correct a reply, add an example), Review & approvals, rollback | 5 to 7 | Owner changes behavior without a developer |
| 4 | Nightly example mining, playbook items with counters, weekly offline prompt improvement | 5 | First approved learned change with a measured gain |
| 5 | Remove the old pipeline, the unused memory stores and `approval_requests` leftovers | 2 to 3 | Dead code gone |

Each new screen also needs its MCP tools, MCP hints and i18n entries (repo rules).

## 9. Risks

| Risk | Guard |
|---|---|
| Strong model with less scripting says something wrong about price | Hard limits in code on enforce; ungrounded-money check stays |
| Bad learning gets promoted | Eval gate, staged rollout, one-click rollback, proposer never approves |
| Customer poisons memory or injects instructions | Customer text only reaches that customer's file, marked untrusted; never the briefing |
| Tenant leak | Every tool takes the org from the server, not from the model; add org filters to the id-only queries found in `ai-agent.service.ts:1794, 1979, 2103, 3076` |
| Cost surprise | Per-org spend cap already exists; caching; cost per turn tracked per version |
| v3 is worse on some chats | Shadow first; old path stays as fallback until phase 5 |

## 10. Decisions

Taken on 2026-11-24: reply model is Sonnet 5.5; the AI may discount up to the owner's limit and hands over when the customer insists on more; the 50 rules are split with a backup. Details in `continuous-learning-memory-architecture-2026-11.md` section 12.

Still open:

3. Who can approve learned changes: owner only, or admins too? (Today REST allows anyone with "manage workflows".)
4. Does the AI say it is an AI when asked?
5. Shadow period before going live: recommended one week.

## 11. Small problems found on the way (not fixed yet)

- `docs/agent-memory/CONTRACT.md:9` says memory v2 is off; the flag defaults to on.
- `docs/ai/self-improving-rules-design.md:129` says rule watch rolls back; the code only proposes.
- `followups/followups-action.registrar.ts:52` still says "Scheduled by Goal Engine".
- Coaching inserts rule proposals directly and skips the budget and conflict checks (`coaching.service.ts:178-190`).
- Rule approvals do not store who approved.
