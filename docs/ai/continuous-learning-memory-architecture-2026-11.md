# Continuous learning, memory and training: target architecture

Date: 2026-11-24. Status: research and plan only. No code is written until the owner accepts this plan.
Companion: `chat-brain-v3-recommendation-2026-11.md` (why replies feel dumb today, with prod numbers).
Basis: the owner's brief (neutral memory, five memory layers, two learning channels, governed approval), the live code, prod data, and current research.

## 0. How this fits with the first report

The owner's memory and training model is the right design and is the core of this plan. The first report under-covered it. This document is the full version.

One thing from the first report still holds and comes first in the build order: memory and learning only help if the model that writes the reply can use them. Today it cannot (section 1). So the plan has two halves that depend on each other:

- **The brain** reads memory well (one strong model, whole conversation, small prompt).
- **The memory and training system** below decides what that brain knows, what it is allowed to do, and how it gets better.

## 1. What exists today (prod, 2026-11-24)

| Layer in the brief | What is already in the database | State |
|---|---|---|
| Neutral memory (raw ledger) | `conversation_events`: 44,552 outbound, 42,643 inbound, 7,556 classification, 249 gate decisions, since 2026-09-15. `messages`, `ai_usage_logs` (prompt + tokens per call), `ai_mistakes` (1,514 rows) | Half built. No owner corrections, tool calls, outcomes or human replies as events. Not protected from edits. |
| Episodic | `memory_facts` type `episodic`: 27 rows. `memory_blocks` label `summary`: 256 | Almost empty |
| Semantic | `memory_facts` type `semantic`: 4,891 rows, 4,779 of them about leads | Written, **never read**: `used_count` is 0 on every one of the 5,276 facts |
| Behavioral | `ai_behavior_rules` (50 active for Stone eXpert), `objection_playbooks`, `memory_facts` type `procedural` (357) | Rules are free text in the prompt. No history table, no approver stored. |
| Working | Built per turn in `ai-agent.service.ts` | Last 10 messages + 400 tokens of memory |
| Policy | `pricing_rules`, `negotiation_rules`, guard settings | Chat guards log only (shadow), compare with product base price, not the owner's limits |
| Business-wide facts | `memory_facts` scope `org`: **1 row** | Missing |
| Owner training | `coaching_sessions`: 17. `ai_learning_reviews`: 55 | Barely used |

Two findings matter most:

1. **The agent has a memory it does not use.** 5,276 facts were extracted and none has ever been counted as used in a reply.
2. **The agent knows almost nothing about the business as memory.** One org-level fact. Everything about the business lives in 100,000 characters of rule text.

So the system needs fewer new tables than the brief lists. It needs the existing ones connected, made trustworthy, and actually read.

## 2. The memory model

Six logical layers, as in the brief. Three physical stores do the work: the ledger, `memory_facts`, and one new playbook/policy store. All in the existing Postgres.

```mermaid
flowchart LR
  subgraph Evidence
    L[Neutral memory<br/>experience ledger]
  end
  subgraph Interpreted
    E[Episodes]
    S[Semantic facts]
  end
  subgraph Governed
    B[Behavior playbook]
    P[Policy]
  end
  W[Working memory<br/>built each turn]
  L --> E --> S
  E --> C[Learning candidates]
  S --> C
  C -->|eval + approval| B
  C -->|authorized person only| P
  S --> W
  E --> W
  B --> W
  P --> W
  P -->|enforced in code| X[Send / tool gate]
  W --> X
```

### 2.1 Neutral memory: the experience ledger

What happened, before anyone interprets it. It is never an instruction.

- **Store:** extend `conversation_events` (already append-only by design, already 87,000 rows). No new table.
- **Add columns:** `actor_kind` (customer / ai / staff / owner / system), `actor_id`, `channel`, `source_ref` (table + id of the canonical record), `agent_version_id`, `turn_id`, `hash`.
- **Add event types:**

| Event | Written when | Points to |
|---|---|---|
| `inbound_message`, `outbound_message` | exists | `messages` |
| `human_reply` | staff sends in a chat the AI was handling | `messages` |
| `owner_correction` | owner edits or rejects an AI reply, with reason | `messages` + new text |
| `training_instruction`, `training_example` | owner uses Train | the training item |
| `tool_call`, `tool_result` | each tool the brain runs | `ai_usage_logs.turn_id` |
| `guard_hit` | a code limit blocked or flagged a reply | `ai_mistakes` |
| `outcome` | stage change, visit booked, proforma sent, sale, lost + reason, no response after N days | `leads`, `lead_activities` |
| `handoff`, `takeover` | AI escalates or a person takes over | `escalations` |

- **Rules:** payloads hold references, not copies of long text. A database trigger blocks UPDATE and DELETE (same pattern as `ai_employee_journal`). Deleting a customer's data removes the canonical row and leaves a tombstone event, so a learning decision never silently loses its evidence.
- **Writer:** one small `LedgerService.append()` called from the places that already exist (message save, send, guard, stage change). Writes go through the existing `domain_events` outbox pattern so a crash cannot lose them.

Example from the brief: ten customers ask for a discount. The ledger holds ten `inbound_message` events. Nothing else changes.

### 2.2 Episodic memory

One meaningful experience, with its outcome.

- **Store:** new table `episodes` (the 27 episodic `memory_facts` are too thin to build on).
- **One episode =** one conversation stretch with one customer on one need, closed by an outcome or by 7 quiet days.

| Field | Meaning |
|---|---|
| `organization_id`, `lead_id`, `conversation_id` | owner and subject |
| `first_event_id`, `last_event_id` | the ledger range it covers |
| `situation` | customer type, product family, city, size of job, source (ad, IndiaMART) |
| `objections` | list, e.g. price, delivery distance, wants tiles |
| `moves` | what the seller did, in order: asked use, sent 3 lots, offered video call |
| `who_handled` | ai / human / both |
| `outcome`, `outcome_at` | visit, sale, lost + reason, no response |
| `quality` | graded by the nightly reflector: did it answer, repeat itself, stay grounded |
| `agent_version_id` | which brain version produced it |
| `summary`, `embedding` | for retrieval |

- **Built by:** a nightly job (the existing memory reflect scheduler), one model call per closed conversation. This is the "sleep-time" pattern: thinking happens off the customer's clock.
- **Used for:** the customer file, finding similar past chats, and as the raw material for learning. One episode is never a rule.

### 2.3 Semantic memory

Facts and patterns. Store: `memory_facts` (exists, good schema). Add two columns and use it properly.

- **Add `fact_class`:** `verified` (owner or staff confirmed, or from a system record), `stated` (the customer said it), `inferred` (the model concluded it), `statistical` (pattern over many episodes, with sample size).
- **Add `review_at`:** when the fact must be re-checked (prices, stock, freight change).
- **Already there:** scope (org / lead / member / vendor), provenance, `trusted`, confidence, `valid_from` / `valid_to`, `superseded_by`, `source_refs`, versions table.

| Scope | Examples | Who can create a trusted one |
|---|---|---|
| Customer | "Site is in Varanasi, lives in Gorakhpur", "wants beige, 2000 sqft, stairs too" | Stated by the customer; trusted only for that customer |
| Business | "We do not sell tiles", "freight is per truck, not per sqft", "factory is in Kishangarh" | Owner / admin only |
| Pattern | "Kolkata buyers under 500 sqft rarely convert after a visit ask (n=41)" | Never trusted on its own; it is a candidate |

Fixes needed here: fill business facts (move them out of rule text), make the reply path read facts and count `used_count`, retire `leads.ai_memory` and `lead_states.extracted_data` as separate stores.

### 2.4 Behavioral memory: the playbook

Approved ways of selling. This replaces free-text rules.

- **Store:** new table `playbook_items`, each a small structured item, not a paragraph.

| Field | Meaning |
|---|---|
| `kind` | style / qualification / objection_move / followup_timing / example_chat |
| `when` | structured trigger: customer type, product family, stage, objection, channel |
| `do` | the behavior, one or two sentences |
| `example_ref` | a real chat that shows it (optional) |
| `scope` | org, and optionally product / channel / team / segment |
| `source`, `source_actor`, `authority` | owner instruction, human example, AI-inferred |
| `risk_tier` | 1 wording, 2 selling approach, 3 commercial promise |
| `status` | candidate, pending_approval, shadow, active, rejected, superseded, expired |
| `version`, `supersedes_id`, `expires_at`, `review_at` | lifecycle |
| `helped_count`, `hurt_count`, `last_used_at` | measured effect, from episodes |

- **Example chats are first-class.** Research on self-improving agents finds models follow detailed real examples far better than condensed advice. The best human-handled chats become `example_chat` items.
- **Size is capped** (for example 40 active items per org). To add one past the cap, one must retire. This is what stops the rule pile-up that broke the current system.
- `ai_behavior_rules` is migrated into playbook items, business facts and policies, then frozen.

### 2.5 Working memory

Built fresh each turn, never saved as truth. Budget for the reply prompt:

| Part | Budget | Source |
|---|---|---|
| Persona + business briefing | about 2,000 tokens, cached | active playbook `style` items + business facts |
| Hard policy summary | about 300 tokens | policy store |
| Customer file | about 500 tokens | customer facts + latest episode summary |
| Applicable playbook items | up to 8 items | matched on structured `when`, then ranked |
| 2 to 3 similar example chats | about 1,500 tokens | episodes / `example_chat`, same segment |
| Full conversation | as long as it is | `messages` |
| Tool results | on demand | product search, handbook, delivery |

### 2.6 Policy store

Governed configuration, enforced in code. Not memory, not vector search.

- **Store:** new `policies` + `policy_versions`, absorbing `pricing_rules` and `negotiation_rules`.
- **Kinds:** price floor, discount limit, who can approve what amount, refund / warranty wording allowed, delivery promises allowed, banned claims, when to escalate, what data the AI may share.
- **Enforcement:** the existing guard code (`sales-guards.util.ts`) and the AI Employees policy gate read this store. The model sees a summary so it behaves sensibly; the gate decides.
- An active policy does not grant a tool. Tool permission stays in the existing tier and grant system.

## 3. Training: the two learning channels

### 3.1 Explicit owner training

Four ways to teach, all on one **Train** screen and over MCP:

| Owner action | Example | Becomes |
|---|---|---|
| Give an instruction | "Do not say sir; use the name" | Playbook `style` candidate, tier 1 |
| Correct a reply | Edits the AI's draft, says why | Ledger `owner_correction` + a before/after example + a candidate |
| Give an example | Marks a human chat "this is how we sell" | `example_chat` item |
| Explain a mistake | "Never quote freight before sqft" | Candidate, or a policy proposal if it is a commercial limit |
| State a fact | "We do not sell tiles" | Trusted business fact, live at once |
| Set a limit | "Max 5% discount without me" | Policy version, authorized role only |

A one-call classifier sorts each input into fact / style / approach / policy and shows the owner what it understood before saving ("I will treat this as a limit on discounts. Correct?").

### 3.2 Learning from live chats

```mermaid
flowchart TD
  A[Ledger events] --> B[Nightly: build episodes + grade them]
  B --> C[Weekly reflector: compare good vs bad episodes per segment]
  C --> D[Candidate with evidence links]
  D --> E{Checks}
  E -->|sample too small / conflicts with policy| R[Rejected, kept for audit]
  E --> F[Replay on golden set + similar past chats]
  F -->|worse or any hard-limit failure| R
  F --> G{Risk tier}
  G -->|1 wording| H[Auto-apply to 10%, watched]
  G -->|2 approach| I[Owner review]
  G -->|3 commercial| J[Authorized person only]
  H --> K[Active version]
  I --> K
  J --> K
  K --> M[Watch 14 days: helped / hurt]
  M -->|regressed| N[Auto-rollback + alert]
```

Rules for this channel:

- A candidate needs a minimum sample (start: 20 episodes in the segment, both outcomes present) and must say what it compared.
- It is worded as a correlation with its sample size, never as a cause.
- Segment, lead source and month are recorded so seasonal or lead-quality effects can be seen.
- Many customers asking for something creates a **report to the owner** ("38 customers asked for tiles this month"), never a behavior or policy change.
- The model that proposes never approves. A rejected candidate is stored and does not come back without new evidence (matched by a signature of trigger + behavior).

### 3.3 Learning lifecycle (one path for both channels)

Capture → normalize into ledger events → classify → extract candidate with evidence links → check (support, novelty, conflict) → resolve conflicts → risk gate → replay test → versioned rollout → watch → keep or roll back.

Nothing in this path runs inside a customer turn. The customer turn only reads what is already approved.

## 4. Conflict and authority

Deterministic order, applied in code when items collide:

1. Law, WhatsApp / Meta platform rules, system safety.
2. Business policy set by an authorized role.
3. Explicit owner / admin instruction, within their role and scope.
4. Approved playbook items.
5. AI-inferred patterns.
6. What this customer asked for (governs this customer's chat only: language, contact time, name).

Tie-breakers inside a level: narrower scope beats wider, then explicit `supersedes`, then newer. If two same-level instructions from authorized people still conflict, the system does not guess: it opens a question for the owner and keeps the older one active.

The brief's example resolves like this: owner's "no discount without approval" is level 2. A sales rep's "offer 5%" is level 3 from a role without discount authority, so it is stored as a rejected candidate with a note to the owner. Customer requests are level 6 evidence. The correlation the AI noticed is a level 5 candidate that is tier 3, so only the owner can turn it into policy.

Conflict detection: a new item is compared with active items that share the same structured trigger (exact match on fields), then one model call judges only those few. Vector similarity is used to find neighbors, never to decide.

## 5. Approval and safety

| Change | Tier | Handling |
|---|---|---|
| Wording, tone, language within policy | 1 | Auto-apply after replay passes; 10% first; watched |
| Objection handling, qualification order | 2 | Replay, then owner review or limited rollout |
| New selling approach or follow-up sequence | 2 | Person reviews first |
| Discount, price, refund, warranty, delivery promise | 3 | Authorized person only |
| Legal or product claims | 3 | Approval plus evidence attached |
| Permissions, tools, data access | none | Never changed by learning |

One table, `learning_candidates`, with `approvals` rows that store **who** decided, when, the replay result they saw, and any edit they made. This replaces the JSON packed into `ai_learning_reviews` and fixes the missing approver identity. While something is pending, the last approved behavior stays live.

## 6. Data model summary

| Table | New? | Runtime reads it? | Notes |
|---|---|---|---|
| `conversation_events` (ledger) | extend | no | append-only, references, hash; kept 24 months then archived to R2 |
| `episodes` | new | yes (customer file, similar chats) | index on org + lead, org + segment, vector |
| `memory_facts` | extend | yes | add `fact_class`, `review_at`; HNSW index + pgvector iterative scan for per-tenant search |
| `playbook_items` | new | yes | structured trigger columns indexed; versioned |
| `policies`, `policy_versions` | new | yes, in the gate | absorbs pricing and negotiation rules |
| `learning_candidates` | new | no | replaces `ai_learning_reviews` |
| `evidence_links` | new | no | candidate / fact / item → ledger events or episodes, many-to-many |
| `approvals` | new | no | approver, decision, replay id |
| `evaluations` | new (extends `ai_rule_replays` idea) | no | golden-set and replay results per version |
| `agent_versions` | new | yes (pointer) | snapshot of briefing + active items + policy versions + model; rollout percent; rollback = move pointer |
| `conflicts` | new, small | no | open questions for the owner |
| Jobs | existing BullMQ | | idempotent by event id; retries with backoff; failed jobs to a dead-letter list shown in System flow |

Every table carries `organization_id`. All reads take the org from the server session, never from the model. Postgres row-level security is added on the new tables as a second wall (today isolation is application-only).

Not built: a separate vector database, a graph database, a memory vendor, a policy engine, a multi-agent framework, fine-tuning.

## 7. One customer turn

1. Resolve org, number, lead, customer type, stage.
2. Load active `agent_version` (by rollout hash for this conversation).
3. Load hard policies and what tools are allowed.
4. Load customer file and business facts.
5. Pick playbook items by structured match; pick 2 to 3 similar example chats.
6. Build working memory within the budget in 2.5.
7. Model writes the reply, calling tools for products, handbook, delivery.
8. Code gate checks the reply and every tool call against policy. Block, fix once, or hand off.
9. Send. Append ledger events (reply, tools, guard hits, version id, which items and facts were used).

Each item in the prompt is labelled with its standing: observed, inferred, approved, authorized. Step 9 is what makes "helped / hurt" counting and full traceability possible.

## 8. What the owner sees

Four areas, plain words, each with MCP tools, MCP hints and i18n per repo rules.

- **Train:** tell it something, fix a reply, add a good chat, explain a mistake.
- **What it knows:** business facts, how it sells (playbook), with source, how often used, when it expires.
- **Needs your approval:** what it noticed, what it wants to change, the evidence chats, before / after replies, approve / edit / reject / later.
- **How it is doing:** takeovers, repeated questions, guard hits, visits and sales, by version and by customer type; history and one-tap rollback.

## 9. Evaluation

- **Golden set:** 150 to 300 scenarios from real chats (failures, takeovers, labelled mistakes), versioned.
- **Replay:** candidate version vs current on the golden set and on recent chats of the affected segment; a simulated customer for multi-turn; each scenario 3 times.
- **Hard gate:** zero policy failures. Then: must not be worse on answered-the-question, no-repeat, grounded, right-language.
- **Live:** shadow → 10% → 50% → 100%, watched 14 days, automatic rollback on regression.
- **Governance numbers tracked:** policy violations, unauthorized actions (target zero), wrong promotions, approval turnaround, rollbacks, share of live items with evidence links (target 100%).

## 10. Research behind the choices

Accessed 2026-11-24. Facts are the sources' claims; the design choice is this plan's judgment.

| Source says | Design choice here |
|---|---|
| ACE (arXiv 2510.04618): small incremental playbook edits beat rewriting; rewriting loses detail | `playbook_items` as small items with counters |
| ReasoningBank (arXiv 2509.25140): learn from failures as well as successes, as short strategy items | Reflector compares good and bad episodes |
| GEPA (arXiv 2507.19457): improve prompts offline by reflecting on failures and testing candidates | Weekly offline improvement of the briefing against the golden set |
| "Not always faithful self-evolvers" (arXiv 2601.22436): agents under-use condensed summaries, follow detailed experience | Real example chats as first-class playbook items |
| 2026 memory surveys (arXiv 2602.06052, 2603.07670): episode-to-fact consolidation is the weak spot, usually heuristic | Evidence thresholds and replay before any promotion |
| Zep / Graphiti (arXiv 2501.13956): facts need validity periods | Use `valid_from` / `valid_to` / `superseded_by` already in `memory_facts` |
| MINJA (arXiv 2503.03704): users can poison agent memory by chatting | Customer text never reaches business scope; provenance decides trust |
| "Your Agent May Misevolve" (ICLR 2026): self-evolution drifts into unsafe behavior | Proposer never approves; tier 3 is human only; auto-rollback |
| tau-bench (arXiv 2406.12045): measure reliability over repeated runs | Each scenario runs 3 times |
| Letta benchmark: plain file-style memory matched paid memory layers | No memory vendor; use Postgres |
| Anthropic context engineering: small, high-value context; fetch the rest with tools | Working-memory budget; handbook as a tool |

## 11. Build order (after the owner accepts this plan)

| Step | What | Rough days |
|---|---|---|
| 1 | Ledger: extend `conversation_events`, write the missing event types, append-only trigger | 3 |
| 2 | Golden set + grader; baseline score of today's chat | 3 |
| 3 | Business facts and policies moved out of the 50 rules; policy enforced in the gate | 4 |
| 4 | Brain v3 reading customer file, facts, playbook, examples; shadow mode | 6 |
| 5 | Episodes + nightly builder; customer file fed from episodes | 4 |
| 6 | Train screen + `learning_candidates`, `approvals`, `evidence_links`, `agent_versions`, rollback | 7 |
| 7 | Live-chat reflector, replay gate, staged rollout, watch | 6 |
| 8 | Performance screen; retire old rules, old memory stores, old review tables | 4 |

Steps 1 to 3 help even before the new brain exists. Step 4 is where the owner will feel the difference. Steps 6 and 7 are the continuous-learning system proper.

## 12. Decisions taken by the owner (2026-11-24)

| Topic | Decision |
|---|---|
| Reply model | **Claude Sonnet 5.5** (`claude-sonnet-5-5`). Opus is out on cost: the return would not cover it. |
| Discounts | The AI **may give a discount by itself up to the owner's limit**, and should try to close the deal inside that limit. If the customer still insists on more, it **hands over to a person**. |
| The 50 rules | **Yes**: split them, with a backup, into briefing, handbook and code limits. |

### 12.1 How the discount decision works

- **Policy** (in `policies`, taken from today's `negotiation_rules.max_discount_percent`): one limit per business, optionally per product family or customer type.
- **How the AI negotiates** (playbook, not policy): it does not open with the full limit. It first sells value (single-block lot, inspection, video call), then gives in small steps, and tries to trade each step for something (bigger quantity, faster confirmation, advance).
- **Code gate:** every price in a reply is checked against `list price × (1 − limit)` and the price floor. A reply below it is blocked, whatever the model wrote.
- **Hand-over:** when the customer asks for more than the limit a second time, or names a price below the floor, the AI says it will check with the team, makes no promise, and hands over with a three-line summary: what was offered, what the customer wants, the gap.
- **Ledger:** each offer, counter-offer and hand-over is an event, so "discount given vs deal closed" can be measured per customer type.

## 13. Questions still open

1. What is the discount limit (one number, or per product family)?
2. Who may approve selling-approach changes: owner only, or admins too?
3. May wording changes go live without you, after passing tests?
4. How long to keep raw chat evidence (proposed 24 months)?
5. Cap on active playbook items per business (proposed 40)?
6. Should what is learned in one business ever help another (proposed: never)?
