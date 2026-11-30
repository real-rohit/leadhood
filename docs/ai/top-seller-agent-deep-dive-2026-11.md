# Top-seller agent: deep dive on memory, learning and sales skill

Date: 2026-11-24. Status: research and plan only. No code until the owner accepts.
Builds on: `continuous-learning-memory-architecture-2026-11.md` (layers, approvals, data model) and `chat-brain-v3-recommendation-2026-11.md` (diagnosis).
Decisions already taken: Sonnet 5.5 for replies; AI discounts up to the owner's limit, then hands over; the 50 rules get split.

## 0. "By hook or crook"

The plan goes all in on the hook: sharper discovery, better negotiation, perfect memory, faster replies, relentless follow-up, real urgency, real proof.

It does not build the crook: invented stock pressure, made-up reviews, false claims about a stone, or pushing after someone says stop. Three practical reasons, apart from it being wrong to the customer: stone is a high-value purchase that people verify at the factory, so a lie kills the deal at the visit; WhatsApp numbers get blocked and quality-rated down on complaints; and the owner's own brief says "do not optimize conversion at the expense of truthful claims".

This costs little, because this business has **true** versions of every pressure tool: a single-block lot really is gone once sold, prices really are valid for a period, and real deliveries to the customer's city exist.

## 1. The raw material you already own

Stone eXpert, prod, last 60 days unless noted:

| Asset | Size | What it is good for |
|---|---|---|
| Human sales chats | 36,828 messages in 3,156 conversations by 15 staff | How your best people actually sell |
| Call transcripts | 7,745 | Objections and the answers that work, in real spoken Hindi |
| Labelled outcomes (all time) | 782 Won, 4,045 Lost, 572 Not Interested, 164 Visit Planned | Won-versus-lost comparison |
| AI chats with traces | about 1,400 turns a week | Where the AI loses people |

No vendor or paper can give you this. Most of the plan below is about mining it.

## 2. Memory, deeper

### 2.1 A model of the buyer's mind (not just facts about them)

Research on sales agents finds that the agent must track what the buyer has **not said**: hidden concerns, who really decides, how convinced they are (arXiv 2605.22240; CSALES, arXiv 2504.08754). After each customer message the brain updates a small structured state:

| Field | Example |
|---|---|
| Need | Flooring + stairs, whole house, 2000 to 3000 sqft |
| Taste | Beige, Italian look |
| Budget signal | Asked for "economic", reacted to ₹210 |
| Decision maker | Self; wife chooses colour (inferred) |
| Timeline | Within a month |
| Live objections | Distance from Varanasi, freight unknown |
| Hidden concern (guess) | Afraid shade will differ from the photo |
| Temperature | Warm: asking for rates, not yet for visit |
| Trust | Low: has not seen proof yet |
| Next small yes | Video call to see the slab |

Each field carries its standing: stated, inferred, or confirmed. Inferred fields guide what to ask, never what to claim.

### 2.2 Deal memory

A strict record of every commercial thing said to this customer: lots shown, each price quoted and when, discount offered, validity given, promises (call back, sample, freight quote). The brain reads it before every reply, and the code gate checks against it, so the AI never contradicts its own last price or forgets a promise. Stored as ledger events plus a per-lead summary.

### 2.3 Facts with two clocks

From Zep / Graphiti (arXiv 2501.13956): each fact keeps when it was true and when we learned it. "Site city was Varanasi until 22 Nov, now Lucknow." The schema already has `valid_from`, `valid_to`, `superseded_by`. Old values stay for the record; only current ones reach the prompt.

### 2.4 Linked memory: "customers like you"

From A-MEM (arXiv 2502.12110): each new memory is linked to related ones. Here every episode links to its product family, objection, city, customer type and outcome (`memory_links` exists). That makes one powerful move possible in a live chat: find won deals with the same city + use + budget, and say what those buyers chose, truthfully, with a real delivery photo if the business has one.

### 2.5 Thinking while the customer is away

From sleep-time compute (arXiv 2504.13171): spend model time between messages, not during them. When a chat goes quiet, a background job prepares:

- the refreshed customer file and buyer-mind state,
- the three questions this customer will most likely ask next, with grounded answers ready (freight to their city, matching lots in stock),
- the best next move and the best time to follow up.

The live reply then starts from prepared work. Replies get faster and better at the same time. The paper reports about 5 times less work at reply time when the next question is predictable; in sales it usually is.

### 2.6 Product and market memory

- Which lots convert for which use, city and budget (from outcomes).
- What was out of stock when asked ("38 people asked for tiles") as a report to the owner.
- Real stock per lot, so scarcity statements are checked against data before they are sent.

### 2.7 Relationship memory

Personal details the customer volunteered (house-warming date, daughter's wedding, architect's name, preferred call time). Used lightly in later messages and follow-ups. This is the cheapest way to feel human.

### 2.8 Team memory from calls

7,745 call transcripts are mined nightly into: objection → the answer that led to a next step, with the exact words used. These become handbook entries and example lines in real spoken Hindi, after approval.

### 2.9 Reading memory well

- Structured match first (customer, product, stage, objection), then meaning search, then keep the few best.
- Every use is counted and tied to the outcome, so memory that never helps is retired.
- A fact used in a reply that the customer then corrects is fixed at once (memory is re-checked when used).
- Safety: customers can poison agent memory by chatting (MINJA, arXiv 2503.03704), and lessons that are locally right but do not transfer can poison a learning agent (OEP, arXiv 2605.18930). So customer text only reaches that customer's file, and every lesson passes the tests in 3.3.

## 3. Learning, deeper

### 3.1 Won versus lost mining

ReasoningBank (arXiv 2509.25140) shows agents improve more when they learn from failures as well as successes. Per segment (customer type × product family × source), the weekly reflector compares won and lost episodes and writes candidate moves: "For Kolkata buyers, sending the freight figure before asking for a visit: 14 of 31 won versus 3 of 29." Each candidate keeps its evidence links and sample size.

### 3.2 Cloning your best seller

Rank the 15 staff by conversion per segment (not overall: one may be best with architects, another with small home buyers). From the top person in each segment, extract:

- their opening, their order of questions, how they introduce price, how they answer the top five objections, how they ask for the visit or advance;
- 10 to 20 full chats as examples.

Research finds agents follow detailed real examples much better than summarized advice (arXiv 2601.22436). This is also where personality comes from: the AI sounds like your best person, not like a generic bot.

### 3.3 Every lesson is a hypothesis that must survive tests

From Falsification-Gated Self-Evolution (arXiv 2611.14326, Nov 2026): before a lesson is kept, test it three ways.

| Probe | Question | Here |
|---|---|---|
| Transfer | Does it help on chats it was not learned from? | Replay on held-out chats of the same segment |
| Falsification | Can we find cases where it should fail? | Replay on the opposite outcome and on a neighbouring segment |
| Regression | Does it break what already works? | Full golden set |

Kept, refined (narrower scope) or rejected. This is the direct answer to "frequent requests must not become rules".

### 3.4 A practice ground: simulated customers

Sales research now trains and tests agents against simulated buyers (SalesLLM / CustomerLM, arXiv 2604.07054; SalesSim, arXiv 2605.08334). Personas are built from your real customers: rate-only asker, shade-anxious home owner, contractor buying in bulk, architect, far-city buyer worried about freight, the one who goes silent after price.

Known weakness, from SalesSim: simulated buyers get persuaded too easily and drift from their persona. So the simulator is a filter for bad ideas, not proof of good ones. Proof comes from real traffic (3.5).

### 3.5 Learning which move works, live

Where several **approved** moves fit the same situation (for example three ways to answer "rate batao"), a small Thompson-sampling bandit chooses among them and learns from results. Research on LLM agents shows this beats always picking the current favourite, and that a discount on old evidence handles changing behaviour (arXiv 2404.02649, 2610.18354).

- It only chooses between items a person already approved. It cannot invent a move.
- Exploration is capped (for example 10% of chats).
- Reward has two speeds, following industrial sales-agent work (arXiv 2603.01481): fast signals (customer replied, answered the question, sent a photo, agreed to a call) and slow ones (visit, advance, sale).
- Results are reported per segment with sample sizes; a move is declared better only with enough data.

### 3.6 Weekly tuning of the briefing

GEPA-style (arXiv 2507.19457): take the week's failed chats, let a model propose briefing edits, score each edit on the golden set, show the owner the best diff with before / after replies.

### 3.7 Tell it once

TellOnce (arXiv 2606.13174) studies correcting an agent once so it stays corrected. Here: every owner correction is stored with its context and becomes both a playbook candidate and a permanent test case, so the same mistake cannot come back unnoticed.

### 3.8 Not now

Fine-tuning a model on your chats. Revisit only if, after all of the above, the eval shows a gap that examples and playbook cannot close.

## 4. Sales skill: what makes it a top seller

### 4.1 Decide the move, then write

A benchmark of selling skill found that strong agents drive toward the close while weak ones behave like passive question-answer bots (arXiv 2604.07054). Proactive-dialogue research gets this by choosing a strategy each turn, then writing under it (arXiv 2609.34948). Each turn the brain first notes privately: stage, buyer-mind state, the one move for this message. Then it writes. No separate classifier call; it is part of the same thinking.

### 4.2 Move library by stage

| Stage | Moves |
|---|---|
| Open | Answer what they asked first; one easy question |
| Discover | Use, size, city, timeline, who decides: woven into conversation, never a form |
| Recommend | Three options (good / better / best) from real stock; lead with the middle one |
| Prove | Slab video, single-block shade guarantee, inspection steps, delivery to their city |
| Objection | Acknowledge, find the real concern, answer with proof, check it landed |
| Negotiate | See 4.3 |
| Close | Ask for the next small yes: video call, visit slot, token advance |
| After | Delivery updates, care tips, referral ask |

### 4.3 Negotiation: code decides the number, the model says it

Findings from 15,000 model-versus-model negotiations: firm anchoring, measured concessions and patience win both more margin and more deals; conceding quickly does worst (arXiv 2604.16472). Models on their own tend to give in too easily (arXiv 2512.13063). The fix that works is to let code compute the offer and the model word it (OG-Narrator, arXiv 2402.15813).

So for the owner's discount decision:

- Code holds the list price, the limit, the floor and a concession schedule (for example: no discount on first ask; a third of the room on the second; never the full limit without something in return).
- The model handles the human side: value first, a reason for every concession, a trade asked for each step (quantity, faster confirmation, advance).
- Second push beyond the limit → hand over with the summary. No promise made.

### 4.4 Personal beats generic

In a controlled study, a model given basic personal details about the other person was clearly more persuasive than humans, and far less so without those details (Salvi et al., arXiv 2403.14380). The buyer-mind state and relationship memory are what turn that on.

### 4.5 Honest pressure tools

| Tool | True version here |
|---|---|
| Scarcity | "This lot is one block, 1,840 sqft left" (checked against stock) |
| Deadline | Real price validity; real dispatch slot |
| Social proof | Real deliveries in their city, real photos |
| Risk removal | Live video of the exact slabs, inspection before dispatch |
| Reciprocity | Free layout help, sample, quantity calculation |
| Commitment ladder | Small yeses: photo → video call → slot hold → advance |
| Loss framing | "If the lot sells, matching the shade later is hard" (true for natural stone) |

### 4.6 Speed and timing

- First reply inside a minute for ad leads. Today each turn adds about 19 s of model time on top of a 15 s wait.
- Follow-up time learned per customer (when they actually reply), not a fixed next-day template.
- Each morning, a next-best-action list per open lead: who to nudge and with what real reason (matching lot arrived, validity ending, visit slot free).

### 4.7 Voice, photo, video

- Voice notes in natural Hindi / Hinglish for moments where text feels cold (greeting, reassurance, after a long silence). Sarvam Bulbul V4 Flash is priced at ₹20 per 10,000 characters (verify on their pricing page before budgeting).
- The right slab video at the right moment, a marked-up quote image, a one-tap video-call slot.
- It already listens to customer voice notes and reads photos.

### 4.8 The human as closer

The AI's job on big deals is to bring a hot, informed buyer to a person at the right second: "final rate" asked, visit confirmed, advance discussed. The person gets an alert with the three-line summary and the deal memory. Nobody re-asks anything.

### 4.9 Winning back lost deals

Each lost reason is stored. When the reason changes (price dropped, tiles added, a lot in their shade arrived, freight to their city got cheaper), the customer gets one relevant message. 4,045 lost leads are a list no competitor has.

## 5. What to buy

| Item | For | Note |
|---|---|---|
| Claude Sonnet 5.5 | Live replies and background thinking | Decided |
| Claude Haiku 5.5 | Bulk mining of chats and calls | Cheap; already in use |
| Sarvam TTS (or similar) | Hindi voice notes | Optional, phase after the brain |
| Langfuse, self-hosted | Traces, eval sets, version comparison | Free |

Nothing else is needed. Memory, bandit and negotiation logic are small pieces of your own code on Postgres.

## 6. How we will know it is a top seller

Measured per version and per customer type, against the best human seller on the same kind of lead:

- reply rate after the first AI message, and after a price message
- chats reaching each stage: requirement, price shared, visit planned, won
- average discount given per sale (lower is better at the same win rate)
- time to first reply
- takeover rate, repeated-question rate, guard hits, complaints and blocks (must not rise)

## 7. Added to the build order

After steps 1 to 4 of the architecture plan (ledger, test set, policy, new brain):

| Step | What | Rough days |
|---|---|---|
| A | Mine human chats and calls: top-seller examples, objection answers | 4 |
| B | Buyer-mind state + deal memory in the customer file | 3 |
| C | Negotiation: code-computed offers, hand-over summary | 3 |
| D | Background thinking between messages; morning next-best-action list | 4 |
| E | Simulated customers + hypothesis tests for lessons | 5 |
| F | Move bandit on approved items | 4 |
| G | Lost-deal win-back; voice notes | 4 |

## 8. Sources (accessed 2026-11-24)

Only abstracts and summaries were read for the 2026 sales papers; numbers quoted from them are the authors' claims.

- Unlocking Proactivity in Task-Oriented Dialogue: https://arxiv.org/abs/2605.22240v1
- CSALES, personalized conversational sales agents: https://arxiv.org/pdf/2504.08754
- Sell More, Play Less (SalesLLM, CustomerLM): https://arxiv.org/html/2604.07054v2
- SalesSim: https://arxiv.org/abs/2605.08334
- Proactive dialogue policy via cognitive-state transition: https://arxiv.org/html/2609.34948
- REPO, persuasive price negotiation: https://arxiv.org/html/2510.04214
- Dual-horizon credit assignment for industrial sales agents: https://arxiv.org/pdf/2603.01481
- Frontier-model negotiation study: https://arxiv.org/html/2604.16472
- Human vs LLM bargaining: https://arxiv.org/pdf/2512.13063
- Measuring bargaining abilities, OG-Narrator: https://arxiv.org/html/2402.15813v3
- MERIT / AgoraBench: https://arxiv.org/html/2602.10467v2
- Personalized persuasion study (Salvi et al.): https://arxiv.org/abs/2403.14380
- Uncertainty and Thompson sampling with LLMs: https://arxiv.org/html/2404.02649v2
- Choosing LLMs for strategic agent interactions (discounted samplers): https://arxiv.org/pdf/2610.18354
- Sleep-time compute: https://arxiv.org/html/2504.13171v1
- A-MEM: https://arxiv.org/abs/2502.12110
- Falsification-gated self-evolution: https://arxiv.org/pdf/2611.14326
- OEP, poisoning self-evolving agents: https://arxiv.org/pdf/2605.18930
- TellOnce: https://arxiv.org/pdf/2606.13174
- Zep / Graphiti: https://arxiv.org/abs/2501.13956
- ReasoningBank: https://arxiv.org/abs/2509.25140
- GEPA: https://arxiv.org/abs/2507.19457
- Sarvam TTS pricing: https://docs.sarvam.ai/api/getting-started/pricing
