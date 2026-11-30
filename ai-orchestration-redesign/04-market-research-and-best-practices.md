# 04 — Market Research & Best Practices (AI Orchestration, state of the art as of Sept 2026)

> Companion to `00-context-and-decisions.md`. This is **external** research (web, Sept 2026) — not a
> codebase audit. Purpose: decide the architectural shape of the VentaIQ AI orchestration rebuild.
>
> **Hard constraint driving everything below** (from the product owner): orchestration behavior
> (segments, playbooks, rules, prompts, pipeline stages, objection responses) must be **editable live
> through MCP tool calls**, with no code deploy per change. So every pattern below is judged on one extra
> axis: *is this behavior expressible as structured data a management API can CRUD, or does it require
> logic in application code?*
>
> Source-quality note: claims marked **[primary]** come from the vendor's / author's own docs or a paper.
> Claims marked **[secondary]** come from analyst/aggregator posts and should be treated as directional.

---

## 1. State of the art in conversational commerce / sales AI agents (2025–2026)

### The convergent shape: "declarative procedures + deterministic guardrails + LLM for language"

Every serious production platform researched has landed on roughly the same three-layer split. Nobody
ships a single free-form prompt, and nobody ships a rigid decision tree.

**Sierra AI** — the most architecturally explicit of the group.
- **Constellation of models, not one LLM.** "Agents built on Sierra are assembled using 15+ frontier,
  open-weight, and proprietary models, depending on the job to be done" — low-latency models for routine
  tasks, **high-precision classifiers for nuanced behavior identification**, long-context reasoners for
  policy analysis, tone-optimized models for brand voice.
  ([sierra.ai/blog/constellation-of-models](https://sierra.ai/blog/constellation-of-models)) **[primary]**
- **Task decomposition, not a monolith.** Agent OS breaks agent behavior into *"cleanly separated
  capabilities — retrieval, classification, tools, policies, and tone"* and picks the best model per job.
  **[primary]**
- **Supervisors enforce guardrails.** "Certain tasks get more 'agency'… enabled by employing supervisors
  to enforce guardrails, policies, and quality checks." Agency is *graded per task*, not global. **[primary]**
- **Declarative agent definition.** The Sierra Agent SDK is *"a declarative programming language… using
  composable skills to express procedural knowledge,"* letting developers express *"the goals they want
  their agent to achieve as well as deterministic guardrails that the agent cannot cross."*
  ([sierra.ai/product/agent-sdk](https://sierra.ai/product/agent-sdk), [sierra.ai/blog/agent-development-life-cycle](https://sierra.ai/blog/agent-development-life-cycle)) **[primary]**
- **Everything is versioned and snapshotted.** "Each agent release [is] a snapshot that includes the
  underlying source code, prompts, model version dependencies, and an immutable snapshot of all knowledge
  available to the agent." Journeys, configuration and simulations are versioned automatically. **[primary]**
- **Agent Data Platform (Nov 2025) / Agent OS 2.0** added a persistent memory+context layer unifying
  unstructured conversation with structured CRM/billing/inventory data, so agents move "from conversations
  to relationships." ([sierra.ai/blog/agent-data-platform](https://sierra.ai/blog/agent-data-platform),
  [sierra.ai/blog/agent-os-2-0](https://sierra.ai/blog/agent-os-2-0)) **[primary]**
- Reported Q1 2026: 72% of inbound interactions resolved without human escalation, up from ~55% end-2024. **[secondary]**

**Decagon — Agent Operating Procedures (AOPs).** The single most relevant precedent for VentaIQ's MCP
constraint, because AOPs exist *specifically* so non-engineers can change agent behavior live.
- AOPs are *"a dynamic, conversational approach that mirrors the adaptability of human agents"* — natural
  language instructions written by business teams, blended with executable logic engineers maintain.
  ([decagon.ai/blog/why-we-built-aop](https://decagon.ai/blog/why-we-built-aop),
  [decagon.ai/product/aop](https://decagon.ai/product/aop)) **[primary]**
- **Explicit rejection of decision trees**: they are *"inherently linear and static"*, and because
  *"customer queries rarely adhere to these neat, predefined routes"* they degenerate into *"an enormous,
  unwieldy network of branches that require constant maintenance."* — This is a near-exact description of
  VentaIQ's current DAG goal-engine problem. **[primary]**
- **Hybrid guardrails**: critical operations (refunds, identity verification) execute validation **in code**,
  never in the natural-language layer. **[primary]**
- Traceability is a first-class claim: *"full traceability — no black boxes — to trace agent reasoning,
  audit behavior, and iterate with confidence."* **[primary]**
- They shipped an **AOP Copilot** — an AI assistant for building and optimizing AOPs
  ([decagon.ai/blog/aop-copilot](https://decagon.ai/blog/aop-copilot)). This is exactly the "Claude edits
  the orchestration config via a management surface" pattern VentaIQ wants over MCP. **[primary]**

**Intercom Fin — the Fin AI Engine.**
- Three-phase pipeline per message: **Refine Query → Generate Response → Validate Accuracy**. If the output
  doesn't meet certainty parameters, Fin asks a clarifying question or hands off rather than guessing.
  ([fin.ai/ai-engine](https://fin.ai/ai-engine), [intercom.com/help/en/articles/9929230-the-fin-ai-engine](https://www.intercom.com/help/en/articles/9929230-the-fin-ai-engine)) **[primary/vendor-doc]**
- Two distinct config surfaces, both natural-language and both editable by non-engineers:
  - **Guidance** — coaching on *how* Fin answers (policy + tone).
  - **Procedures** (formerly "Fin Tasks") — natural-language instructions that let Fin follow business
    rules, call APIs/data connectors, and take actions (update an order, tag a ticket). **[primary/vendor-doc]**
- Note the shape: **a generate step sandwiched between a query-understanding step and a validation step.**
  The validator is a separate, cheaper call — not the same LLM being asked to grade itself inline.

**Salesforce Agentforce / Atlas.**
- Behavior is **declarative metadata**: *Topics* (a domain subset, carrying instructions, constraints,
  policies and the allowed actions), *Actions* (Flow, Apex, or prompt template), and *Instructions*
  (natural language). *"Topics, instructions, and actions work together as control levers that engineer
  the prompts used by the Atlas Reasoning Engine."*
  ([salesforce.com/agentforce/what-is-a-reasoning-engine/atlas](https://www.salesforce.com/agentforce/what-is-a-reasoning-engine/atlas/),
  [developer.salesforce.com/blogs/2025/01/how-to-write-effective-natural-language-instructions-for-agentforce](https://developer.salesforce.com/blogs/2025/01/how-to-write-effective-natural-language-instructions-for-agentforce)) **[primary]**
- ReAct loop (reason → act → observe) *inside* a topic; topic selection is the routing step. **[primary]**
- Every decision — planning, tool selection, execution, reflection — is logged for audit/debug/training. **[primary]**
- **Crucially, Salesforce then had to walk back pure LLM-driven flow control.** See §5 on Agent Script.

**Ada.** Launched a *"unified Reasoning Engine™"* — a single intelligence layer across all channels
sharing *customer context, business logic, and policies* plus *"multiple layers of safeguards,"*
positioned explicitly as the replacement for *"rigid decision trees."*
([ada.cx/media-center/press-release/ada-launches-industrys-first-unified-reasoning-engine](https://www.ada.cx/media-center/press-release/ada-launches-industrys-first-unified-reasoning-engine/)) **[primary]**
The word that matters: **unified**. One engine, shared policy store, many channels — not per-channel engines.

**Forethought** was acquired by Zendesk (Mar 2026) and is now Zendesk-native, "routing-first" / structured
triage. ([eesel.ai/blog/ada-vs-forethought](https://www.eesel.ai/blog/ada-vs-forethought)) **[secondary]**

### How they handle objections and varied personas specifically

There is no evidence anyone does this with a dedicated "objection engine" service. The pattern is:
**objections are retrieved content, not orchestration code.**

- Sales-enablement practice: *"turning the top 12 objections from win/loss reviews into scripted scenarios"*;
  live assistants **surface battlecards mid-call when objection keywords appear**; AI *"predicts likely
  objections from the persona and industry"* and supplies tested responses.
  ([leadhaste.com/blog/ai-objection-handling-for-sales-2026](https://leadhaste.com/blog/ai-objection-handling-for-sales-2026),
  [glean.com/perspectives/how-ai-enhances-sales-playbooks-for-better-coaching](https://www.glean.com/perspectives/how-ai-enhances-sales-playbooks-for-better-coaching)) **[secondary]**
- Persona adaptation is modeled as **context supplied to one generator**, keyed on *buyer type, industry,
  deal stage, objection, competitor, account context* — not as separate agents per persona.
  ([mindtickle.com/blog/how-ai-role-play-supports-persona-specific-objection-handling](https://www.mindtickle.com/blog/how-ai-role-play-supports-persona-specific-objection-handling/)) **[secondary]**

**Implication for VentaIQ:** `objection-intelligence.engine.ts` as a *separate engine* is the wrong shape.
An objection playbook should be a **row in a table that gets retrieved and injected into the generation
prompt** when an objection classifier fires — which also makes it trivially MCP-editable.

---

## 2. Agent orchestration frameworks & patterns — how much structure?

### Anthropic's own guidance (the anchor document)

[anthropic.com/engineering/building-effective-agents](https://www.anthropic.com/engineering/building-effective-agents) **[primary]**

- The core distinction: **workflows** = "LLMs and tools are orchestrated through predefined code paths";
  **agents** = "LLMs dynamically direct their own processes and tool usage."
- Five named workflow patterns: **Prompt Chaining, Routing, Parallelization, Orchestrator-Workers,
  Evaluator-Optimizer.**
- Agents are for *"open-ended problems where it's difficult or impossible to predict the required number
  of steps."*
- Customer support is called out as *"a natural fit"* — conversational interface + tool integration +
  clear success metrics + feedback loops.
- **The simplicity rule**, verbatim: *"You should consider adding complexity **only** when it demonstrably
  improves outcomes."* Optimize a single LLM call with retrieval first.
- **The framework warning**, verbatim: frameworks *"often create extra layers of abstraction that can
  obscure the underlying prompts and responses."* Developers should *"start by using LLM APIs directly"* —
  most patterns are a few lines of code.

Secondary commentary on that post converges on: *"the most common mistake in agentic system design is
reaching for multi-agent architectures when a well-written chain of three prompts would have done the job."*
([mer.vin/2026/05/when-not-to-build-ai-agents-anthropics-workflow-vs-agent-playbook](https://mer.vin/2026/05/when-not-to-build-ai-agents-anthropics-workflow-vs-agent-playbook/)) **[secondary]**

Companion: [anthropic.com/engineering/effective-context-engineering-for-ai-agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) **[primary]** —
**just-in-time retrieval** (pull content into context only when needed, via lightweight identifiers rather
than pre-loading everything), plus compaction and structured note-taking. The framing: *"thoughtfully
curating what information enters the model's limited attention budget at each step."*

### Framework landscape, Sept 2026

| Framework | Organizing question | Where it fits |
|---|---|---|
| **LangGraph** | *"What shape does this computation have?"* — nodes, edges, typed state, checkpoints | Explicit, inspectable, resumable state machines; human-in-the-loop; audit trails |
| **OpenAI Agents SDK** | *"Who is in charge right now?"* — Agents + **Handoffs** (a specialized tool call transferring control) + guardrails | Known graph of specialist agents routed by handoffs; conversational front door |
| **Claude Agent SDK** | Opinionated single-agent loop | One agent, good tools, managed context |
| **CrewAI** | Role-based workflows | Team-of-roles framing |
| **AutoGen** | — | **Moved to maintenance mode ~April 2026**; Microsoft shipped Agent Framework 1.0 as the successor |

Sources: [cipherprojects.com/blog/posts/openai-agents-sdk-vs-langgraph-2026](https://www.cipherprojects.com/blog/posts/openai-agents-sdk-vs-langgraph-2026/),
[dreaming.press/posts/agent-sdk-decision-2026-loop-graph-or-handoffs.html](https://dreaming.press/posts/agent-sdk-decision-2026-loop-graph-or-handoffs.html),
[dev.to/gabrielanhaia/crewai-vs-autogen-vs-the-rest-the-2026-multi-agent-framework-landscape-14hb](https://dev.to/gabrielanhaia/crewai-vs-autogen-vs-the-rest-the-2026-multi-agent-framework-landscape-14hb) **[secondary]**

### Is the industry converging on "one smart agent" or "many rigid states"?

**Neither — it has converged on a hybrid, and the split point is consistent:**

> *"Most serious production shops end up running both: OpenAI Agents SDK for the conversational front door,
> LangGraph (or an equivalent durable-execution layer) for the paths that touch money, long-running jobs,
> or audit trails."* — [dreaming.press](https://dreaming.press/posts/agent-sdk-decision-2026-loop-graph-or-handoffs.html) **[secondary]**

> *"A hybrid pattern commonly shipped: … a simple tool-calling loop for the open-ended generative phase,
> then hand off a structured JSON payload to a … state machine for the deterministic execution phase."* **[secondary]**

On single vs multi-agent, the 2026 consensus is explicitly anti-fashion:
> *"Single-agent vs multi-agent is the architectural decision that determines most downstream pain, with
> single-agent being right for ~80% of cases — the trap is reaching for multi-agent because it sounds more
> capable."* — [dev.to/gabrielanhaia](https://dev.to/gabrielanhaia/crewai-vs-autogen-vs-the-rest-the-2026-multi-agent-framework-landscape-14hb) **[secondary]**

The counter-caveat is real and worth respecting: a single agent with ~15 tools and a giant system prompt
*"pollutes the context window, causes the agent to lose track of objectives, and tool selection goes
haywire because there are too many options competing for attention."* **[secondary]**
→ The resolution is **scoped tool sets per conversational mode**, not separate agents.

**For "qualify a lead, handle objections, negotiate price, close a deal" in chat:** this is a *known,
finite, non-branching-in-practice* business process with hard gates (price approval, order creation). Per
Anthropic's own criteria this is a **workflow with an agentic inner loop** — not an open-ended agent, and
not a 25-file DAG either.

---

## 3. Customer segmentation / classification — getting it reliable, not vibes-based

This is the area where VentaIQ's current system is weakest, and where the literature is most prescriptive.

### The known failure mode: untuned LLM as free-text classifier

> *"Untuned LLMs tend to predict categories less accurately than traditional machine learning models,"*
> and *"LLM predictions are functionally non-deterministic, meaning they won't always generate the same
> prediction for identical inputs, adding unpredictability undesirable for fully automated systems."*
> — [springlabs.com](https://www.springlabs.com/blog/slicing-through-data-benchmarking-llms-for-segmentation-and-classification-tasks) **[secondary]**

That is a precise diagnosis of "AI identifies *some* segment but it's arbitrary/inconsistent."

### The production recipe that keeps recurring

1. **Force structured output / function-calling. Never free text.** *"Force structured output so you never
   parse malformed responses; set temperature to 0 for determinism; handle low-confidence outputs explicitly
   with a routing tier rather than hiding uncertainty."*
   ([dev.to/…/building-a-document-classification-system-with-llms](https://dev.to/ayinedjimi-consultants/building-a-document-classification-system-with-llms-504c)) **[secondary]**
2. **Reason-before-label.** The structured schema should carry a `reason` field *requiring the model to
   produce a short justification before committing to a classification* — chain-of-thought in schema form,
   shown to improve classification accuracy. **[secondary]** It also gives you a human-auditable trail per
   segment assignment, which is exactly what "no accuracy" complaints need.
3. **Confidence as a tunable gate, not decoration.** *"Confidence scores introduce a tunable parameter for
   post-hoc filtering, where predictions below a given confidence threshold can be flipped to the negative
   class."* High threshold → precision; low → recall. Route sub-threshold cases to a **review tier**, don't
   silently accept. **[secondary]**
4. **Taxonomy versioned separately from the classifier.** Sierra's model of *"an immutable snapshot of all
   knowledge available to the agent"* per release is the enterprise version of this. **[primary]** In practice:
   a `segments` table with a `taxonomy_version`, and every classification row stamped with the version it
   was produced under — otherwise you can never tell "the model got worse" from "we changed the definitions."
5. **Hybrid over pure-LLM where accuracy matters.** *"For problems requiring much higher accuracy, a mix of
   basic NLP techniques alongside fine-tuned, transformer-based language models can achieve higher
   reliability."* **[secondary]** Sierra's practical version: *high-precision classifiers* as dedicated
   small models in the constellation, separate from the generation model. **[primary]**
6. **Re-classification over one-shot.** Sierra ADP's premise is that segments emerge from *behavioral
   signals across time* + structured records, not from the first message
   ([sierra.ai/blog/agent-data-platform](https://sierra.ai/blog/agent-data-platform)). **[primary]**
   Academic work on B2B segmentation likewise frames it as *temporal and dynamic*
   ([arxiv 2605.17151](https://arxiv.org/pdf/2605.17151)); LLM-guided clustering of multi-turn support
   conversations is framed as *lifecycle-aware* ([arxiv 2601.04388](https://arxiv.org/pdf/2601.04388)). **[primary-ish]**

### Embeddings vs LLM judgment for segment matching

The multimodal-retrieval literature (§4) supports a **two-stage** shape that transfers directly: embeddings
are good at *candidate generation* over a fixed taxonomy, an LLM is good at *adjudication with reasons*.
For a taxonomy of ~6–12 marble/granite buyer segments, embedding-similarity alone is likely too coarse;
the durable answer is **structured LLM classification, constrained to an enum, with reason + confidence,
over a deterministically-assembled feature bundle** (order history, ticket size, geography, product
categories browsed, language register) — so the classifier is grounded in facts, not vibes.

---

## 4. Multimodal product discovery (photo + text)

### The three candidate architectures

| Approach | Description | Verdict from the evidence |
|---|---|---|
| **A. CLIP-style joint embedding** | One model, shared image/text space | Works; baseline |
| **B. Separate embeddings fused at query time** | Embed image and text separately, average/weight, normalize | **Best effort/reward for a small team** |
| **C. VLM-generated descriptions, then text-embed** | Caption the photo with a VLM, embed the text | **Caution — measurably worse than human copy** |

### The concrete, replicable result (the most useful finding in this section)

Elastic Search Labs benchmarked exactly this on 5,000 fashion products
([elastic.co/search-labs/blog/multimodal-embeddings-ecommerce-product-search](https://www.elastic.co/search-labs/blog/multimodal-embeddings-ecommerce-product-search)) **[primary]**:

- Models: `jina-clip-v2` (dual encoder, ~865M params, **1024-dim**) and `jina-embeddings-v5-omni-small`
  (~1.74B params, 1024-dim).
- **Fusion is trivially simple** — literally L2-normalize each, average, L2-normalize again:
  ```python
  combined = l2((l2(image_vecs) + l2(text_vecs)) / 2)
  ```
- Results (Recall@1, jina-clip-v2, German cross-lingual queries): **image-only 0.043, text-only 0.054,
  combined 0.065** — i.e. combined is ~1.5× image-only. English: image 0.052, text 0.073, **combined 0.076**.
- **Cost:** *"Inference cost: unchanged; embedding cost: roughly doubled."* One extra vector per product.
- **When images help:** visually distinctive attributes — colour, pattern, texture, shape.
  **When they don't:** *"adding images to embeddings adds next to nothing"* for attributes invisible in
  photos (e.g. fabric composition).
- **The warning that matters most for VentaIQ:** *"AI-generated descriptions scored worse than
  human-written ones"* — auto-generated captions were *"less accurate and less oriented toward salient
  product features."* → **Do not replace the dealer's own product text with VLM captions.** Add the image
  vector alongside it.

**Why this maps unusually well to marble/granite:** the entire product differentiator is *visual* — vein
pattern, base colour, movement, finish. This is the highest-signal case for image embeddings, and the
weakest case for text-only search (dealer SKU names like "Statuario Premium 3" carry almost no retrievable
semantics). The one caveat: slab photos of the *same* material vary hugely, so per-product you may want to
average several photo vectors before fusing with text.

Supporting literature: adaptive modality weighting outperforms naive averaging, with *"text weight averages
around 0.65"* across queries, and *"both adaptive modality weighting and explicit cross-modal interaction
are essential"* ([arxiv 2603.04836 "Beyond Text"](https://arxiv.org/html/2603.04836)) — i.e. a weighted
average (tunable per tenant!) beats 50/50. Early fusion (concatenation) is noted as *"computationally
efficient and attractive for industry deployments."* **[primary]**
VL-CLIP ([arxiv 2507.17080](https://arxiv.org/pdf/2507.17080)) reports LLM-based text enrichment + visual
grounding outperforming plain CLIP at e-commerce scale — but that's a training-time investment, not a
weekend for a small team.

### Doing it in Postgres + pgvector (2026 practice)

- **Hybrid > pure vector.** *"Combine vector KNN with structured prefilters (e.g., tenant_id, language,
  recency) so the ANN index only scans a narrowed candidate set, which usually beats 'vector-only' scans by
  an order of magnitude."* ([clickhouse.com/resources/engineering/scale-vector-search-postgres](https://clickhouse.com/resources/engineering/scale-vector-search-postgres)) **[secondary but concrete]**
- **pgvector 0.8+ iterative HNSW scans** fix the classic "filter kills recall" problem:
  `SET hnsw.iterative_scan = strict_order` (or `relaxed_order` for lower latency). **[secondary]**
- Crunchy Data and others document the standard **BM25/`tsvector` + vector + Reciprocal Rank Fusion**
  pattern entirely inside Postgres
  ([crunchydata.com/blog/hybrid-vector-search](https://www.crunchydata.com/blog/hybrid-vector-search),
  [devya.dev/blogs/postgres-pgvector-hybrid-search-rag-field-notes](https://www.devya.dev/blogs/postgres-pgvector-hybrid-search-rag-field-notes)). **[secondary]**
- Sizing: ~1M vectors @1536-dim, m=16 ≈ 6 GB + ~60 MB graph metadata, and *"for best latency, both must fit
  in shared_buffers or the OS page cache."* **[secondary]**
- **When to leave Postgres:** only if you need sub-20ms p99, billions of vectors, or high re-embedding churn
  causing MVCC bloat. **[secondary]** An MSME marble catalog is 10³–10⁴ products. **pgvector is
  comfortably the right answer and will be for years.**

---

## 5. Deterministic pipeline / stage progression

### The CRM-vendor consensus: gate on evidence, not on AI opinion

- **Exit criteria as required fields.** *"Stage validation rules, required properties, guided forms, and
  automated reminders can stop deals from jumping ahead without evidence… exit criteria can be turned into
  required fields or stage-gate checklists that block deals from advancing until they're filled in."*
  ([orm-tech.com/blog/sales-stage-exit-criteria-template](https://orm-tech.com/blog/sales-stage-exit-criteria-template),
  [demandfarm.com/blog/salesforce-opportunity-stages-best-practices](https://www.demandfarm.com/blog/salesforce-opportunity-stages-best-practices-are-you-managing-deals-or-losing-them/)) **[secondary]**
- **Exit criteria must be *documented buyer actions*, not rep/AI sentiment.** *"Exit criteria should require
  documented buyer actions, enforced by conditional properties that prevent advancement without the data."*
  ([dealcollab.io/blog/hubspot-deal-stages-best-practices](https://dealcollab.io/blog/hubspot-deal-stages-best-practices)) **[secondary]**
- **HubSpot Breeze writes nothing unsupervised.** *"Breeze AI can suggest updates on standard fields after
  recorded calls, but every suggestion requires rep approval before writing to the record."*
  ([askelephant.ai](https://www.askelephant.ai/blog/hubspot-deal-stages-explained-default-stages-custom-stages-and-what-moves-deals-automatically)) **[secondary]**
- **Don't automate advancement — automate the hygiene around it.** *"Rather than automating stage
  advancement, teams should automate the surrounding hygiene: required properties, stagnation alerts, and
  manager notifications."* Keep to **6–8 stages**. **[secondary]**
- Salesforce Einstein Opportunity Scoring is *prioritization/risk-flagging*, not stage control:
  *"Automation should assist decision-making, not replace it."* **[secondary]**

### The named pattern: "LLM proposes, deterministic gate disposes"

This now has real literature behind it, not just folklore.

**"Reason Less, Verify More: Deterministic Gates Recover a Silent Policy-Violation Failure Mode in
Tool-Using LLM Agents"** ([arxiv 2607.07405](https://arxiv.org/html/2607.07405v1)) **[primary]**

- **The failure mode — "silent policy violations"** — is *precisely* VentaIQ's stuck/misrouted-lead class of
  bug: the agent performs a forbidden write, *"no error is raised, and the agent confidently reports task
  completion, leaving the system in a wrong state."*
- **The fix:** *"lightweight, deterministic pre-execution gates — pure functions with no model calls that
  inspect proposed tool calls against current database state before execution."* Gates **allow, or reject
  with a structured reason so the agent can re-plan.**
- Example gates from the paper, which translate almost 1:1 to a sales pipeline:
  `cancellation_eligibility`, **`must_read_before_write`** (prevents writing to unread records),
  `baggage_allowance` (policy limit), `passenger_count` (immutable field).
- **Results:** budget model Pass¹ **29.6% → 42.0%** (+12.4pp, P=0.0012), replicated on a disjoint 15-seed
  set at +12.3pp. Pass⁵ **8.0% → 26.0%**. Frontier model (GPT-5.2) **61.2% → 71.6%** (+10.4pp).
  The `cancellation_eligibility` gate achieved **100% precision — 161 true blocks, 0 false blocks.**
- Headline takeaway: *"An LLM proposes; the runtime admits, commits, and projects,"* and *"the gate
  adjudicates a concrete proposed state transition before mutation."*

Related: *"LLM-as-a-Judge Is Not an Oracle: Why Self-Improving Agents Need Deterministic Guardrails"*
([arxiv 2609.02246](https://arxiv.org/html/2609.02246)) — do not use an LLM to validate an LLM on things
that have a checkable ground truth. **[primary]**
Practitioner framing of the same idea (uncertainty gating, deterministic overrides, rate/budget caps):
[rulebricks.com/blog/deterministic-guardrails-for-llms](https://rulebricks.com/blog/deterministic-guardrails-for-llms-building-safe-auditable-ai-systems). **[secondary]**

### Salesforce's own retreat from LLM-driven flow control — Agent Script

This is the strongest evidence that a pure reasoning-loop cannot own a qualification sequence, because it
comes from the vendor whose whole pitch was the reasoning loop.
([salesforce.com/blog/architect-deterministic-conversational-flows-agent-script](https://www.salesforce.com/blog/architect-deterministic-conversational-flows-agent-script/)) **[primary]**

- The problem it exists to solve: *"A generative agent that skips questions, goes off-topic, and can't find
  its way back creates a bad user experience, incomplete data, and a pipeline that's difficult to rely on."*
  Two named failure modes in Agentforce Builder: **question-skipping** and **off-topic instability**.
- The fix: a `current_step` state variable that is *"a logic anchor. The agent always knows exactly where it
  is, regardless of what has happened previously."*
- *"Instead of relying on the LLM to infer the next step from prompt context, you define transitions
  programmatically."* Declarative syntax, e.g. `if @variables.current_step == "Need": transition to @subagent.Need_Discovery`.
- LLM flexibility is preserved *inside* a step — subagents handle natural language, with loop-back logic
  that nurtures off-topic input and then returns to the unresolved question.
- *"A passing test is a verified state transition where the orchestrator, not the LLM, controls the
  execution flow. A 'pass' occurs only when the agent stays on the current step until all required data has
  been collected and validated."*
- Explicitly recommended for *"any use case that requires a strict conversational sequence, such as
  onboarding flows, compliance interviews, or structured intake forms"* — i.e. lead qualification.

---

## 6. MCP as the config / management layer

### What the spec actually gives you for safe mutation

[MCP spec, Tools (2025-06-18)](https://modelcontextprotocol.io/specification/2025-06-18/server/tools) **[primary]**

- **`outputSchema` + `structuredContent`.** *"If an output schema is provided: Servers MUST provide
  structured results that conform to this schema. Clients SHOULD validate structured results against this
  schema."* → Config-read tools should declare output schemas so Claude sees typed config, not prose.
- **Tool annotations** describe behavior: `readOnlyHint`, `destructiveHint`, `idempotentHint`,
  `openWorldHint`. **Caveat straight from the spec:** *"clients MUST consider tool annotations to be
  untrusted unless they come from trusted servers."* Annotations are hints for UX, **never** your
  authorization mechanism.
- **Human-in-the-loop is a spec-level SHOULD:** *"For trust & safety and security, there SHOULD always be a
  human in the loop with the ability to deny tool invocations."* Clients SHOULD *"prompt for user
  confirmation on sensitive operations"* and *"show tool inputs to the user before calling the server."*
- **Server-side security MUSTs:** *"Validate all tool inputs; implement proper access controls; rate limit
  tool invocations; sanitize tool outputs."* Clients SHOULD *"log tool usage for audit purposes."*
- **`notifications/tools/list_changed`** — if the config surface itself is dynamic (e.g. tools generated per
  tenant's configured segments), the server can tell the client the tool list changed.
- **Two error channels:** JSON-RPC protocol errors (unknown tool, invalid args) vs. tool execution errors
  with `isError: true` for *business logic errors*. **Validation failures on a config write belong in the
  second channel with an actionable message**, so Claude can correct and retry rather than crash.

### Anthropic's tool-design guidance, applied to config CRUD

[anthropic.com/engineering/writing-tools-for-agents](https://www.anthropic.com/engineering/writing-tools-for-agents) **[primary]**

- **Namespacing** matters measurably: *"Prefix- versus suffix-based approaches (e.g. `asana_search` vs
  `search_asana`) can meaningfully impact performance."* → `orchestration_*` prefix for all config tools.
- **Consolidate, don't mirror your REST API.** Instead of `list_users` + `list_events` + `create_event`,
  ship one `schedule_event` that handles the workflow internally. → Don't expose 40 thin CRUD endpoints;
  expose a handful of intent-shaped tools (`orchestration_upsert_playbook`, `orchestration_simulate`).
- **Return high-signal context**, replace UUIDs with interpretable names, offer a `response_format`
  (concise vs detailed).
- **Token budget:** Claude Code caps tool responses at ~25,000 tokens by default.
- **Error messages should steer:** *"specific and actionable improvements,"* optionally with examples of
  correctly formatted input. → A rejected config write should return *which field failed which rule*.
- **Evaluation-driven tool design**: build realistic eval tasks from actual workflows and iterate.
- Gap worth noting: the post *"does not address write/mutating tool safeguards, confirmation requirements,
  or destructive change warnings"* beyond mentioning annotations. **There is no official Anthropic playbook
  for config-mutation MCP servers yet — you're designing into open space, so borrow from feature-flag vendors.**

Also relevant: Anthropic's **Tool Search Tool** (Nov 2025) — register many tools with `defer_loading: true`
and let the agent search for what it needs. Reported ~77K → ~8.7K tokens for the same tool library (~85%
reduction) with accuracy improvements on MCP evals. **[secondary]** Useful once the orchestration surface
grows past a dozen tools.

### Real-world precedent: this is a solved genre (feature flags)

Every major feature-flag vendor now ships an MCP server doing exactly "agent mutates another system's live
behavior config":

- **ConfigCat** — *"full CRUD operations for ConfigCat entities (Feature Flags, Configs, Environments,
  Products)"* over their Public Management API
  ([configcat.com/docs/advanced/mcp-server](https://configcat.com/docs/advanced/mcp-server/),
  [github.com/configcat/mcp-server](https://github.com/configcat/mcp-server)). **[primary]**
- **LaunchDarkly** — hosted MCP server spanning feature management, **AgentControl (managing agent configs)**,
  and observability ([launchdarkly.com/docs/home/getting-started/mcp](https://launchdarkly.com/docs/home/getting-started/mcp)). **[primary]**
  *AgentControl is the closest published analogue to what VentaIQ wants: agent behavior as flag-managed,
  versioned, environment-scoped config.*
- **Unleash** — five tools: Get Projects, Get Features, Create Feature Flag, Update Feature Flag, Get Flag. **[primary]**
- **Datadog** ([docs.datadoghq.com/feature_flags/feature_flag_mcp_server](https://docs.datadoghq.com/feature_flags/feature_flag_mcp_server/))
  and **VWO** ([developers.vwo.com/v2/docs/fme-mcp-server](https://developers.vwo.com/v2/docs/fme-mcp-server)) similar. **[primary]**

The reusable lesson from that genre: **environment scoping** (change staging before prod), **the flag is
the unit of change**, and the underlying management API — not the MCP layer — owns validation and audit.
MCP is a *transport*, not a safety boundary.

Security posture reminder: *"MCP servers are a significant attack surface: treat all tool inputs as
untrusted and apply defence-in-depth… tool output may hide prompt injection."*
([webfuse.com/mcp-cheat-sheet](https://www.webfuse.com/mcp-cheat-sheet)) **[secondary]** — Particularly
sharp here, because config written via MCP later becomes *prompt content* fed to the live chat agent. A
malicious or careless playbook edit is a stored prompt-injection vector. Config writes need the same input
sanitization you'd apply to user content.

---

## 7. Guardrails against re-accumulating "khichdi"

### Named anti-patterns your current system already exhibits

- **Monolithic Mega-Prompt** — *"overloading a single agent with hundreds of instructions it cannot reliably
  follow."* (→ `ai-agent.service.ts`, 4,583 lines.)
- **Prompt sprawl** — *"agent instructions live in multiple places across databases, environment variables,
  and hardcoded strings."* (→ business-rules + playbooks + agent-profiles + inline prompts.)
- **Agent sprawl** — *"scaling multi-agent systems increases coordination drift as more roles, prompts, and
  handoffs accumulate."* (→ goal-engine + escalation-arbiter + objection-intelligence.)
- **Business logic hidden inside enormous prompts** is called out explicitly as an anti-pattern.
  ([achan2013.medium.com — AI Agent Anti-Patterns](https://achan2013.medium.com/ai-agent-anti-patterns-part-1-architectural-pitfalls-that-break-enterprise-agents-before-they-32d211dded43),
  [machinelearningmastery.com/building-ai-agents-here-are-some-anti-patterns-to-avoid](https://machinelearningmastery.com/building-ai-agents-here-are-some-anti-patterns-to-avoid/)) **[secondary]**

### The 12-Factor Agents principles (the most directly actionable named pattern set)

[github.com/humanlayer/12-factor-agents](https://github.com/humanlayer/12-factor-agents) **[primary]** —
the ones that matter most for this rebuild:

| # | Factor | Why it applies to VentaIQ |
|---|---|---|
| 1 | **Natural Language → Tool Calls** | Every AI decision becomes a typed call, never prose parsed downstream |
| 2 | **Own Your Prompts** | Prompts are your product surface — versioned data, not framework defaults |
| 3 | **Own Your Context Window** | Actively curate; don't dump every rule/playbook into every turn |
| 4 | **Tools Are Just Structured Outputs** | Kills the need for bespoke "engines" per behavior |
| **5** | **Unify Execution State and Business State** | **The single biggest fix available.** Today: goal-engine state + canonical-state-builder + lead-state-reconcile + escalation state, all separate and drifting. There should be **one lead state, in Postgres, that is both the business record and the agent's state.** |
| 6 | Launch/Pause/Resume with Simple APIs | Maps to existing `pause_ai` / `resume_ai` MCP tools |
| **7** | **Contact Humans with Tool Calls** | **Escalation should be a tool the agent calls, not a separate arbiter service** that races the main loop. This alone deletes `escalation-arbiter/*` as an engine. |
| **8** | **Own Your Control Flow** | *"You should own the while loop and not let a framework hide the logic of when an agent retries, pauses, or terminates."* |
| 9 | Compact Errors Into Context Window | Failed tool call → structured retriable message |
| 10 | **Small, Focused Agents** — one agent, one job | Compose; don't build monoliths |
| 11 | Trigger From Anywhere | WhatsApp, dashboard, cron all enter the same loop |
| **12** | **Stateless Reducer** | *"a pure function that takes the current state and an action as inputs, and returns a new state"* — state lives in Postgres, the agent is `(state, event) → (new state, actions)`. Replayable, testable, debuggable. |

Overarching thesis from the same source: *"the fastest way to achieve production-quality AI software is to
take modular agent concepts and integrate them into existing products"* rather than adopting a framework
wholesale — which lines up exactly with Anthropic's "start with the LLM API directly."

### The layer separation the owner asked about, as it appears in practice

Sierra's own decomposition is the cleanest published statement of it — *"retrieval, classification, tools,
policies, and tone"* as **cleanly separated capabilities** with orchestration handled centrally. **[primary]**
Reference-architecture write-ups converge on: experience layer / orchestration / model layer / tools &
integrations / retrieval / memory / **guardrails** / **observability** as distinct tiers, with the policy
tier itself split into *representation (schemas) → storage → matching/conflict-resolution → enactment*, so
that *"policy representation is decoupled from storage, matching logic, and execution semantics."*
([procreator.design/blog/guide-to-ai-agent-architecture-components](https://procreator.design/blog/guide-to-ai-agent-architecture-components/),
[eicta.iitk.ac.in/knowledge-hub/artificial-intelligence/ai-agent-architecture-explained](https://www.eicta.iitk.ac.in/knowledge-hub/artificial-intelligence/ai-agent-architecture-explained)) **[secondary]**

### The discipline layer: Evaluation-Driven Development (the actual anti-cruft mechanism)

Architecture diagrams don't stop khichdi; **regression tests do.** Sierra's Agent Development Life Cycle is
the concrete model ([sierra.ai/blog/agent-development-life-cycle](https://sierra.ai/blog/agent-development-life-cycle)) **[primary]**:

1. **Develop** — declarative goals + deterministic guardrails, abstracted from the underlying LLM so
   *"agents benefit from model upgrades without requiring code changes."*
2. **Release** — immutable atomic snapshots (models + prompts + knowledge) enabling rollback and A/B.
3. **QA** — SMEs annotate real conversations daily, capturing *"the trace of reasoning behind every agent
   decision."*
4. **Test** — annotated conversations become **conversation tests**: *"a snapshot of the conversation that
   is simulated against mock APIs to reliably reproduce the problem."*

*"The ADLC avoids brittleness through composition, traceability, and systematic testing rather than relying
on prompt engineering alone."* Academic framing of the same: Evaluation-Driven Development and Operations
of LLM Agents ([arxiv 2411.13768](https://arxiv.org/pdf/2411.13768)). **[primary]**

---

## Recommendation for VentaIQ

Constraints assumed: small eng team; Postgres + Drizzle; NestJS; WhatsApp primary; Claude/OpenAI/Gemini
providers already abstracted; **behavior must be MCP-editable live.**

### The shape: one agent loop, config-driven, with deterministic gates on every mutation

Kill all five current engines (goal-engine DAG, business-rules, escalation-arbiter, objection-intelligence,
ai-agent-profiles). Replace with **five layers and exactly one decision loop**:

```
  ┌─ L1 STATE ──────────────────────────────────────────────────────────────┐
  │  ONE lead_state row in Postgres = business record AND agent state.      │
  │  (12-Factor #5). Append-only conversation_events log; state is a        │
  │  reduction over it (12-Factor #12). No canonical-state-builder, no      │
  │  state-reconcile, no separate escalation state.                         │
  ├─ L2 POLICY (data, MCP-editable, versioned) ─────────────────────────────┤
  │  segments · playbooks · objection_responses · stage_definitions +       │
  │  exit_criteria · pricing_rules · tone_profiles · prompt_fragments       │
  │  Every row: tenant_id, version, is_active, updated_by, updated_at.      │
  ├─ L3 CAPABILITY (code, deploy-gated) ────────────────────────────────────┤
  │  Tools the agent may call: search_products, send_catalog, quote_price,  │
  │  propose_stage_change, escalate_to_human, schedule_followup, …          │
  ├─ L4 GATE (code, pure functions, no model calls) ────────────────────────┤
  │  Every proposed mutation passes a gate BEFORE execution.                │
  │  Gates return allow | reject(structured_reason) → agent re-plans.       │
  ├─ L5 GENERATION ─────────────────────────────────────────────────────────┤
  │  One prompt assembled just-in-time from L1 state + L2 policy rows.      │
  │  Hinglish/WhatsApp tone from tone_profiles.                             │
  └─────────────────────────────────────────────────────────────────────────┘
```

**Per inbound WhatsApp message, the turn is a fixed 4-step workflow** (Anthropic's *routing* pattern, not
an open-ended agent):

1. **Understand** — one structured-output call → `{intent, objection_type|null, segment_signals[],
   stage_evidence[], confidence, reason}`. Cheap/fast model. Temperature 0.
2. **Retrieve** — deterministic: fetch the active playbook for (segment × stage), the objection response if
   one fired, matching products (hybrid search), last N turns. Just-in-time, ID-based, not everything.
3. **Act** — the tool-calling loop, with a **tool set scoped to the current stage** (avoids the 15-tool
   context-pollution failure). Every mutating call hits an L4 gate first.
4. **Validate & send** — a cheap second pass checks the draft against active behavior rules
   (Fin's Refine → Generate → **Validate** shape); low confidence → ask a clarifying question or escalate,
   never guess.

**Why this and not the alternatives:** VentaIQ's flow (qualify → discover product → objection → price →
close) is a *known* sequence with hard gates. Anthropic's criterion says that's a workflow, not an agent.
And a DAG goal-engine is the thing Decagon explicitly rejected — *"inherently linear and static… an
enormous, unwieldy network of branches that require constant maintenance."* You already lived that.

### Segmentation

Structured-output classification against a **versioned enum taxonomy stored in L2**, never free text.
Schema: `{segment_id, confidence: 0-1, reason: string, evidence_message_ids: []}` — reason field **before**
the label. Temperature 0.

- **Ground it in facts, not vibes:** assemble the classifier input deterministically (order history, ticket
  size, city/region, product categories viewed, language register, enquiry source) and pass that bundle in.
  The reason the current one is arbitrary is almost certainly that it's judging raw chat text alone.
- **Confidence gates:** ≥0.8 auto-apply · 0.5–0.8 apply as *provisional* + flag for owner review · <0.5
  keep previous segment, ask a qualifying question. Never silently accept a low-confidence label.
- **Re-classify on events, not once**: first message, then on every stage change / order / 5 new messages.
  Store history with `taxonomy_version` — so "model regressed" is distinguishable from "definitions changed."
- Start pure-LLM. Once you have ~1,000 owner-confirmed labels, that's a fine-tune or a small classifier
  (Sierra's "high-precision classifier in the constellation"), and the labelled set is the eval set.

### Product discovery

**Separate embeddings, fused at query time** — Elastic's `l2((l2(img) + l2(txt)) / 2)` in pgvector. One
extra 1024-dim column per product; embedding cost roughly doubles, inference cost unchanged.

- **Keep the dealer's own product text.** Elastic measured AI-generated descriptions as *worse* than
  human-written. Use a VLM only to *enrich* (extract vein pattern / base colour / finish as **structured
  attributes** into real columns, which also makes them filterable), never to replace.
- Marble/granite is the best possible case for image embeddings: the differentiator is entirely visual and
  SKU text is semantically empty.
- Make the text/image weight **a tenant config row in L2** (literature suggests text ≈0.65 as the starting
  default) — MCP-tunable, so the owner can dial it per catalog.
- **Hybrid always**: `tsvector` + vector + RRF, with structured prefilters (`tenant_id`, category, in-stock)
  and `hnsw.iterative_scan = relaxed_order`. At MSME catalog size (10³–10⁴ SKUs) pgvector is not close to a
  limit — do not add a vector database.
- Average multiple slab photos per product into one image vector before fusing.

### Pipeline / stage progression

**LLM proposes, deterministic gate disposes** — the single highest-confidence recommendation in this
document, because it has a controlled experiment behind it (+12.4pp, replicated; 100%-precision gate).

- `stage_definitions` rows carry **`exit_criteria`: a list of machine-checkable facts** (`budget_captured`,
  `quantity_confirmed`, `site_location_known`, `quote_sent`, `sample_dispatched`). Not sentiment.
- The agent can only call `propose_stage_change(to_stage, evidence[])`. A **pure function** checks the
  evidence against `exit_criteria` from the DB and returns allow / reject-with-reason. The agent re-plans
  on reject rather than failing silently — that's what recovers the "silent policy violation" failure mode
  that is almost certainly behind your stuck/misrouted leads.
- Add a `must_read_before_write` gate: no mutation of a lead the agent hasn't loaded current state for.
  (Straight from the paper; cheap; catches a real class of race bug.)
- **Anti-stuck is a separate deterministic job, not agent cognition**: a cron scanning `time_in_stage >
  threshold` → follow-up or escalate. That replaces `process-deadlock-linter` + `deadlock-diagnosis` with a
  SQL query. Keep to **6–8 stages** (vendor consensus).
- Follow HubSpot Breeze: for anything irreversible or commercial (final price, order creation, marking Won),
  **AI suggests, human approves.**

### Config / MCP management

Treat the orchestration config exactly the way ConfigCat/LaunchDarkly treat feature flags — that genre has
already solved this.

- **One `orchestration_config` API in NestJS owns all validation, versioning, and audit. MCP is a thin
  transport over it, never the safety boundary** (spec: annotations are untrusted; do your own authz).
- **Intent-shaped, consolidated tools** with an `orchestration_` prefix — not 40 thin CRUD endpoints:
  `orchestration_get_config`, `orchestration_upsert_segment`, `orchestration_upsert_playbook`,
  `orchestration_upsert_objection_response`, `orchestration_upsert_stage`, `orchestration_simulate`,
  `orchestration_publish`, `orchestration_rollback`, `orchestration_diff`.
- **Declare `outputSchema` on every read tool** so Claude sees typed config, and return
  `isError: true` + a message naming *which field broke which rule* on validation failure, so Claude
  self-corrects instead of retrying blind.
- **Draft → simulate → publish.** Writes land in `draft` state. `orchestration_simulate` replays a saved set
  of real conversations against the draft (Sierra's conversation tests — *"simulated against mock APIs to
  reliably reproduce the problem"*). `orchestration_publish` creates an **immutable versioned snapshot** of
  the whole config; `orchestration_rollback` restores a prior version id. This is the mechanism that stops
  khichdi from regrowing: **every behavior change must pass the saved conversations before it can go live.**
- Every row: `updated_by` (the MCP caller), `updated_at`, `version`. Full audit trail — spec-recommended
  and the thing that makes live editing safe to hand to an agent.
- **Sanitize config writes as untrusted input.** Playbook text written via MCP becomes prompt content in the
  live chat loop — that is a stored prompt-injection path. Validate and escape at the API boundary.
- Scope by `is_active` + environment so a bad edit can be dark-launched, matching feature-flag practice.

### What to build first (dependency order)

1. **L1 unified `lead_state` + event log.** Nothing else is testable until execution state and business
   state are one thing. (12-Factor #5 — the single biggest structural fix available here.)
2. **L2 config tables + the management API + `orchestration_simulate`**, seeded from today's playbooks.
   Build simulation *before* the new engine, so the engine has a target to pass.
3. **L4 gates + `propose_stage_change`.** Deterministic, testable without any LLM, immediately fixes stuck
   leads.
4. **L5 the 4-step turn loop**, replacing `ai-agent.service.ts` and deleting the four other engines.
5. **Segmentation classifier** with confidence gating.
6. **Multimodal search column + hybrid query.** Independent of 1–5; can run in parallel by a second dev.

### What to explicitly NOT do

- ❌ Adopt LangGraph/CrewAI/OpenAI Agents SDK. Anthropic: frameworks *"often create extra layers of
  abstraction that can obscure the underlying prompts"*; start with the API directly. Your problem is too
  much abstraction, not too little. (AutoGen went to maintenance mode in April 2026 — a reminder that
  framework bets have a half-life.)
- ❌ Multi-agent handoffs. Single-agent is right for ~80% of cases and you have one channel, one domain,
  one language register.
- ❌ Rebuild the DAG in a nicer form. Decagon's stated reason for abandoning decision trees is your exact
  symptom list.
- ❌ A separate escalation arbiter. Escalation is a **tool the agent calls** (12-Factor #7).
- ❌ VLM-generated product descriptions replacing dealer copy. Measured worse than human-written.
- ❌ A dedicated vector database. pgvector handles this catalog size by an enormous margin.
- ❌ LLM-judges anything a pure function can check.

---

### Source index (primary sources, for re-reading)

- Anthropic — [Building Effective AI Agents](https://www.anthropic.com/engineering/building-effective-agents) · [Writing tools for AI agents](https://www.anthropic.com/engineering/writing-tools-for-agents) · [Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- MCP spec — [Tools (2025-06-18)](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)
- Sierra — [Constellation of models](https://sierra.ai/blog/constellation-of-models) · [Agent Development Life Cycle](https://sierra.ai/blog/agent-development-life-cycle) · [Agent SDK](https://sierra.ai/product/agent-sdk) · [Agent Data Platform](https://sierra.ai/blog/agent-data-platform) · [Agent OS 2.0](https://sierra.ai/blog/agent-os-2-0)
- Decagon — [Why we built AOP](https://decagon.ai/blog/why-we-built-aop) · [AOP product](https://decagon.ai/product/aop) · [AOP Copilot](https://decagon.ai/blog/aop-copilot)
- Intercom/Fin — [The Fin AI Engine](https://fin.ai/ai-engine)
- Salesforce — [Atlas Reasoning Engine](https://www.salesforce.com/agentforce/what-is-a-reasoning-engine/atlas/) · [Agent Script: deterministic conversational flows](https://www.salesforce.com/blog/architect-deterministic-conversational-flows-agent-script/)
- Ada — [Unified Reasoning Engine](https://www.ada.cx/media-center/press-release/ada-launches-industrys-first-unified-reasoning-engine/)
- HumanLayer — [12-Factor Agents](https://github.com/humanlayer/12-factor-agents)
- Elastic Search Labs — [Multimodal embeddings for ecommerce product search](https://www.elastic.co/search-labs/blog/multimodal-embeddings-ecommerce-product-search)
- arXiv — [Reason Less, Verify More (deterministic gates)](https://arxiv.org/html/2607.07405v1) · [LLM-as-a-Judge Is Not an Oracle](https://arxiv.org/html/2609.02246) · [Beyond Text: vision-language e-commerce retrieval](https://arxiv.org/html/2603.04836) · [VL-CLIP](https://arxiv.org/pdf/2507.17080) · [Evaluation-Driven Development of LLM Agents](https://arxiv.org/pdf/2411.13768)
- Feature-flag MCP precedents — [ConfigCat](https://configcat.com/docs/advanced/mcp-server/) · [LaunchDarkly](https://launchdarkly.com/docs/home/getting-started/mcp) · [Datadog](https://docs.datadoghq.com/feature_flags/feature_flag_mcp_server/)
- Crunchy Data — [Hybrid search patterns with Postgres and pgvector](https://www.crunchydata.com/blog/hybrid-vector-search)

---

## 8. Addendum (2026-09-23): AI-to-human handoff triggers — what replaces Goal Engine's terminal-handoff

Written for a specific, concrete gap: `update_lead_info`/`save_lead_memory` (the last 2 Act-loop tools,
wired live 2026-09-22) write only to `lead_states.facts`, so Goal Engine's own process-completion
detection — which drove `TerminalProcessHandoffService`, the "qualified → hand off to a human" trigger —
no longer advances. This section researches how production platforms decide WHEN to hand a conversation
to a human, to design the replacement deliberately instead of guessing. The owner had already independently
named the two biggest triggers before this research ("handoff when qualified, and when the lead goes
silent") — the silent case is already shipped (`EscalationTaskService.onAutoFollowupExhausted`, §10a of
`06-current-state-and-resume-guide.md`); this addendum is about the qualified case and how it fits the
fuller picture.

### The converging trigger taxonomy across Intercom Fin, Salesforce Agentforce/Atlas, and Decagon

Every production platform researched converges on the same handful of trigger categories, not a single
rule:

1. **Explicit request.** Customer directly asks for a human — *"talk to a person," "speak to an agent."*
   Universal, always immediate, no retries. **[secondary — multiple aggregator sources agree]**
2. **Confidence threshold.** The agent's own structured-output confidence drops below a set bar (2026
   guides default to ~0.7) → escalate instead of guessing.
   ([buildmvpfast.com/agent-handoff-patterns](https://www.buildmvpfast.com/blog/agent-handoff-patterns-ai-human-escalation-confidence-threshold-2026)) **[secondary]**
3. **Sentiment / frustration / repeated-loop detection.** Intercom Fin's own shipped defaults: *"escalate
   when Fin detects strong frustration or anger… when the customer is stuck in a repetitive loop… if the
   customer expresses irritation… or asks the same question twice."*
   ([intercom.com — Manage Fin's escalation guidance and rules](https://www.intercom.com/help/en/articles/12396892-manage-fin-ai-agent-s-escalation-guidance-and-rules)) **[primary]**
4. **Qualification threshold reached** — the "hot lead" trigger. Decagon: the agent *"qualif[ies] inbound
   responses, ask[s] discovery questions using defined criteria (budget, authority, need, timeline), and
   either book[s] a meeting directly or route[s] the conversation to a human account executive"* once
   criteria are satisfied. ([decagon.ai — What is an AI SDR?](https://decagon.ai/glossary/what-is-an-ai-sdr)) **[primary]**
   **This is VentaIQ's exact open gap.**
5. **Policy/authority boundary.** Salesforce Atlas: *"some tasks fall outside the agent's defined
   boundaries, such as issuing a refund above an approved limit. When that happens, the agent stops rather
   than proceeding anyway… some decisions aren't about missing data. They're calls a person should make."*
   ([salesforce.com/agentforce/what-is-a-reasoning-engine/atlas](https://www.salesforce.com/agentforce/what-is-a-reasoning-engine/atlas/)) **[primary]**
6. **Missing/contradictory required information.** Same source: the agent escalates rather than guessing
   when required facts are absent or conflict — the same principle already implemented in `4L GATE`
   (`propose-stage-change.gate.ts`, §"Pipeline / stage progression" above), just extended to the
   "hand off the whole conversation" case, not only individual stage moves. **[primary]**
7. **High-value / VIP / compliance threshold.** Intercom example: an Escalation *Rule* firing when "order
   total" exceeds a value; a WhatsApp-specific source names "customer is on the VIP list" the same way.
   Not built for VentaIQ yet — noted as optional/future, not required for this gap. **[secondary]**
8. **Silence / no-response after exhausting follow-ups** — **already shipped**, see above. Validated by
   general sales-ops research: *"an AI sales agent monitors intent signals… escalates to a human account
   executive only when the opportunity meets a defined qualification threshold… brings a human in at the
   right moment with context intact"* — i.e. exhausting automated attempts is itself a legitimate,
   named trigger category, not a fallback hack. ([hermetic.ai — Lead Response Automation](https://www.hermetic.ai/lead-response-automation)) **[secondary]**

### The mechanism split that matters most: two complementary trigger TYPES, not one

Intercom Fin's own architecture draws a sharp, useful line that maps directly onto a real fork VentaIQ
already has half-built:

> *"Escalation Rules trigger a handoff when defined data attributes are detected in a conversation…
> Escalation Guidance is for nuanced, scenario-based escalations using natural language (e.g., 'If a
> customer mentions "refund"')."*
> ([intercom.com — Manage Fin's escalation guidance and rules](https://www.intercom.com/help/en/articles/12396892-manage-fin-ai-agent-s-escalation-guidance-and-rules)) **[primary]**

In other words, even the most sophisticated production system in this category runs **both** a
deterministic, data-attribute-based rule engine AND an LLM-judged natural-language guidance layer for the
cases a pure function genuinely can't express — and treats them as two different tools for two different
jobs, not competing designs. VentaIQ already has an analogue of BOTH, pre-redesign: `exit_criteria` (the
deterministic side, already live) and Goal Engine's old `HandoffCriteriaJudgeService` (the NL-judged
deferred-criteria side, now orphaned along with the rest of Goal Engine's completion detection).

This directly resolves the design question for the qualified-lead trigger: **build the deterministic
side first** (matches this document's own already-validated thesis, "LLM proposes, deterministic gate
disposes," and the explicit anti-pattern warning "LLM-judges anything a pure function can check"), and
**do not rebuild the NL-judged layer speculatively** — only add it later if a real conversation surfaces a
qualification case the deterministic rule genuinely can't express (same discipline already applied this
session to dropping the semantic-memory pre-check for `update_lead_info`).

### Concrete shape this suggests for VentaIQ

- A stage-level flag (orthogonal to `lead_stages.kind`, which already means terminal-vs-open pipeline
  bookkeeping — won/lost/future/open — not "should a human take over now") marking a stage as
  handoff-worthy. When `StageProgressionService` (already invoked on every `update_lead_info` call, already
  the thing that checks `exit_criteria` against `lead_states.facts` to allow a stage move) advances a lead
  **into** such a stage, that is the deterministic "qualified" signal — no LLM judgment needed, matching
  trigger #4 above and this document's core "deterministic gate disposes" thesis.
- Reuse the exact human-task-creation mechanism already built for the silent-lead trigger
  (`EscalationTaskService`'s dedupe → create task → `generateAndAttachBrief` → realtime-emit pipeline) for
  this trigger too, rather than building a second, parallel "notify a human" pathway. One mechanism, two
  triggers — consistent with 12-Factor #7 ("contact humans with tool calls," here: one shared capability)
  and with what Salesforce/Decagon both call a **warm handoff**: *"a summary of what the agent has already
  checked and ruled out. A human picking up the case isn't starting from zero"* — exactly what
  `generateAndAttachBrief`'s AI-generated brief already produces, needing no change.
- Do not conflate this with `escalate_to_human` (the existing live tool) — that tool already covers
  triggers #1/#3/#5 (explicit request, frustration/anger, policy-blocked) as an **LLM-initiated,
  in-the-moment** call. The qualified-lead trigger is different in kind: it's an **objective, fact-based,
  server-side** event (a stage transition just happened), and should fire deterministically the same way
  stage advancement itself already does — not depend on the LLM remembering to call a tool for it.
- Warm-handoff context-packet research (Salesforce, Decagon, and generic AI-to-human handoff guides)
  converges on a three-tier structure — a 2-3 sentence summary, a structured data block, and the full
  transcript available on demand — which is already what `generateAndAttachBrief` + a linked task in the
  Tasks UI provides; no redesign needed there, only reuse.

### What this addendum explicitly does NOT resolve

Which stages, for which orgs, should carry the handoff flag is a **content/product decision**, not an
architectural one — same category as exit-criteria content review (§"Pipeline / stage progression" above)
and segment `classification_criteria` content (`06-current-state-and-resume-guide.md` §6f). Do not guess
which stage(s) mean "qualified, hand off now" for the real org — ask, or draft-and-flag for review, per
this document's own established discipline.

### Addendum source index

- [socialintents.com — AI Chatbot with Human Handoff: Guide (2026)](https://www.socialintents.com/blog/ai-chatbot-with-human-handoff/) **[secondary]**
- [intercom.com — Manage Fin AI Agent's escalation guidance and rules](https://www.intercom.com/help/en/articles/12396892-manage-fin-ai-agent-s-escalation-guidance-and-rules) **[primary]**
- [intercom.com — AI-Human Collaboration in Support: Handoffs That Work](https://www.intercom.com/learning-center/ai-human-collaboration-procedures-handoffs) **[primary]**
- [salesforce.com — The Art of the Handoff: How Agentforce Voice Escalation Works](https://www.salesforce.com/blog/agent-handoff/) **[primary]**
- [salesforce.com — How the Atlas Reasoning Engine Powers Agentforce](https://www.salesforce.com/agentforce/what-is-a-reasoning-engine/atlas/) **[primary]**
- [decagon.ai — What is an AI SDR?](https://decagon.ai/glossary/what-is-an-ai-sdr) **[primary]**
- [decagon.ai — What is AI agent handoff?](https://decagon.ai/glossary/what-is-ai-agent-handoff) **[primary]**
- [sybill.ai — BANT vs MEDDIC](https://www.sybill.ai/blogs/bant-vs-meddic) **[secondary]**
- [hermetic.ai — Lead Response Automation](https://www.hermetic.ai/lead-response-automation) **[secondary]**
- [buildmvpfast.com — Agent Handoff Patterns: AI to Human Escalation](https://www.buildmvpfast.com/blog/agent-handoff-patterns-ai-human-escalation-confidence-threshold-2026) **[secondary]**
- [cresta.com — AI to Human Agent Handoff Best Practices](https://cresta.com/guides/ai-to-human-agent-handoff-best-practices) **[secondary]**
- [respond.io — Best WhatsApp AI Agents & chatbots](https://respond.io/blog/best-whatsapp-chatbots) **[secondary]**

---

## 9. Addendum (2026-09-23): product discovery / hybrid search — what's actually built vs. the gap

Written after discovering the codebase is much further along than §5's original "Product discovery
rebuild" section (and the resume guide's "❌ NOT STARTED") assumed — worth reading this before touching
`ProductsService.aiLookup` or `ProductEmbeddingService`, so work doesn't duplicate what already exists.

### What's already live (built August 2026, well before this redesign started)

- `product_embeddings` table, pgvector, 3072-dim, Gemini Embedding 2 — a genuinely multimodal model
  (text/image/video/PDF in one shared vector space), already the current state of the art (see below).
- Customer sends a WhatsApp/IG photo → embedded → pgvector cosine search against the catalog. This path
  is solid, already prioritized first, nothing wrong with it.
- A text-query vector search path (`searchSimilarByText`) also exists — **but only fires as a
  last-resort fallback**, when the primary keyword pass finds zero results.
- The primary keyword pass is plain `ILIKE '%query%'` substring matching on name/description/metadata —
  not Postgres full-text search (`tsvector`), not Meilisearch (despite §5's plan assuming Meilisearch —
  it was never actually used), and not fused with the vector results at all.

### The actual gap, now grounded in fresh research

**Hybrid search (keyword + vector, fused) beats either alone — this is not a close call.** Pure vector
search caps out around 62% precision; adding lexical search (`tsvector`/`pg_trgm`) fused via Reciprocal
Rank Fusion lifts it to 84%+, because the two retrievers fail in different, complementary ways — dense
vector search under-weights short literal tokens (SKU codes, exact names) that keyword search nails, and
keyword search misses synonyms/paraphrases that vector search catches.
([devya.dev — field notes on HNSW, tsvector, RRF](https://www.devya.dev/blogs/postgres-pgvector-hybrid-search-rag-field-notes)) **[secondary]**

**Reciprocal Rank Fusion (RRF) is the industry-standard fusion algorithm**, used by Azure AI Search,
MongoDB Atlas, Chroma, and the Postgres-native pattern alike: rank-based (not score-based), so it
sidesteps the hard problem of normalizing BM25/ILIKE scores against cosine similarity — it only needs
each retriever's *rank order*.
([redis.io — Reciprocal Rank Fusion: How Hybrid Search Really Works](https://redis.io/blog/reciprocal-rank-fusion/),
[learn.microsoft.com — Hybrid Search Scoring (RRF), Azure AI Search](https://learn.microsoft.com/en-us/azure/search/hybrid-search-ranking)) **[primary]**
Formula, with the conventional constant `k=60` (found to have the best average result across
benchmarks): for each retriever's ranked list, `score(d) += 1 / (k + rank)`; sum across retrievers.
**Implementable as a single Postgres query** — two CTEs (one vector-ranked via `ORDER BY embedding <=>
query`, one text-ranked via `ts_rank`/`ORDER BY` over a `tsvector` column), each using `ROW_NUMBER()` and
capped with a `LIMIT` (top ~20-50 candidates, not the whole table), joined with `FULL OUTER JOIN` so an
item ranked by only one retriever still gets a partial score, then sorted by the summed RRF score.
([paradedb.com — Hybrid Search in PostgreSQL: The Missing Manual](https://www.paradedb.com/blog/hybrid-search-in-postgresql-the-missing-manual),
[singlestore.com — Hybrid Search Using RRF in SQL](https://www.singlestore.com/blog/hybrid-search-using-reciprocal-rank-fusion-in-sql/)) **[secondary]**

**At VentaIQ's scale (thousands of SKUs per org, not millions), plain Postgres full-text search is the
right call — not Algolia, not Elasticsearch, not a dedicated search service.** *"For document counts
under 10 million and query rates under a few hundred per second, PostgreSQL FTS is faster to implement,
cheaper to operate, and simpler to maintain."* This extends §5's existing "don't add a vector database"
conclusion to the keyword side too: don't add a search service either, Postgres already does the whole
job at this scale.
([viprasol.com — PostgreSQL Full-Text Search in 2026](https://viprasol.com/blog/postgres-full-text-search/)) **[secondary]**
(Commercial platforms like Algolia's NeuralSearch layer a third signal — behavioral/click reranking — on
top of hybrid search; that needs real usage-volume data VentaIQ doesn't have yet at MSME scale, and is
not worth building now.
([businesswire.com — Algolia Gartner Magic Quadrant Leader](https://www.businesswire.com/news/home/20260323482440/en)) **[secondary]**)

**Gemini Embedding 2 (the model already in use) is validated, not something to replace.** A real
deployment (Nuuly/URBN, matching warehouse photos to catalog SKUs) pushed accuracy from 60% to 87%
Match@20 after adopting it.
([developers.googleblog.com — Building with Gemini Embedding 2](https://developers.googleblog.com/building-with-gemini-embedding-2/)) **[primary]**
Some benchmarks show task-specific fine-tuned models (Qwen3-VL, fine-tuned CLIP) edging it out on narrow
retrieval tasks, but that requires fine-tuning infra VentaIQ doesn't have and isn't worth the complexity
here — the existing choice is sound.

**VLM structured-attribute extraction (vein pattern, finish, base colour as real filterable columns) —
real, but still maturing, not a slam-dunk.** 2026 research shows zero-shot VLM attribute extraction at
~64% macro-F1 — a real improvement over older methods, but far from reliable enough to trust unreviewed.
*"VLMs excel at fine-grained classification but struggle with applicability detection"* — i.e. knowing
WHEN an attribute even applies to a product is the harder, less-solved problem.
([arxiv.org — Zero-Shot Product Attribute Labeling with VLMs](https://arxiv.org/html/2601.15711v1)) **[primary]**
This tempers §5's original confidence on this piece specifically — worth deferring, not building
speculatively, until hybrid search alone is shown to leave a real gap `metadata.color`/`category_name`
(already populated from catalog import) doesn't already cover.

### What this means for VentaIQ, concretely

1. **Build real hybrid text search** — add a `tsvector` generated column + GIN index on `products`
   (name/description/metadata fields), run it and the existing `productEmbeddings` vector search **in
   parallel** for every text query (not fallback-only), fuse via RRF (`k=60`) in one SQL query. This
   directly fixes the actual gap: today, a query that gets a few weak ILIKE hits never touches the
   embeddings at all, even when a vector match would be much better.
2. **Leave the image-search path alone** — already using the right model, already prioritized correctly,
   nothing broken there.
3. **Defer VLM attribute extraction and tenant-configurable fusion weight** — both real ideas from §5's
   original plan, but lower-value / higher-risk right now given the research above. Revisit only if
   hybrid text search alone doesn't close the gap in practice.
