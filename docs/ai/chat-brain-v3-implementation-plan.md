# Chat brain v3: implementation plan

Date: 2026-11-24. Owner accepted the design on 2026-11-24.
Design docs (read these first, in this order):

1. `chat-brain-v3-recommendation-2026-11.md`: why the chat fails today, with prod numbers.
2. `continuous-learning-memory-architecture-2026-11.md`: memory layers, training, approvals, data model.
3. `top-seller-agent-deep-dive-2026-11.md`: buyer-mind state, deal memory, negotiation, learning methods.

Live status is in `CHAT_BRAIN_V3_TRACKER.md`. That file is deleted when the last package is done.

## 1. How the work is run

- **One planner, many builders.** The planning session writes packages, reviews every diff, merges, and keeps the tracker true. Each package is built by its own session on **Claude Opus 5.5**.
- **Integration branch:** `harshit/chat-brain-v3`, cut from `origin/master`. Every package branches from it as `harshit/cbv3-<id>-<slug>` in its own worktree and is merged back into it by the planner. Nothing goes to `master` (which deploys to prod) without the owner's word.
- **Parallel:** the owner's machine is a 24 GB MacBook Pro (since 2026-11-24), so as many builder sessions run at once as the dependency order allows. All run locally in their own worktrees.
- **Checks run locally:** `origin/master` has no branch test workflow, so a push runs no tests. Each builder runs the specs it touched plus `tsc --noEmit` (give Node more heap: `NODE_OPTIONS=--max-old-space-size=8192`); the planner runs the full backend `tsc`, full jest and the frontend lint on the integration branch after each merge.
- **Everything behind flags, off by default:** org module `chatBrainV3` (modes: off / shadow / live with rollout percent) and `learningV3`. Old reply path stays untouched as fallback until package P15.
- **Migrations:** `master` is at 0447 and moves daily. A package names its migration with the next free number on the integration branch; the planner renumbers at merge. All migrations are additive with `IF NOT EXISTS`.
- **Code references in the design docs** were read at commit `0d6183a47` (11 Nov). `master` has moved since (the reply path changed by about 100 lines, same structure). Builders find symbols by name, not by line number.

## 2. Rules every builder session follows

1. Read the three design docs and its own package below before writing code.
2. Stay inside the package's "Owns" list. A needed change outside it is written in the tracker's Parking lot, not made.
3. Full coverage is part of done, not a follow-up (section 3).
4. All user-facing text in English in code; Hinglish and Hindi only through i18n entries.
5. No prod changes. No push to `master`. No APK build: mobile commits carry `[skip apk]`.
6. Tests with the code. A flag-off test proving the old path is unchanged, where the package touches a shared file.
7. Boot-test the backend after any import change (`DISABLE_BACKGROUND_WORKERS=true`), after checking free memory.
8. On finish: update its rows in the tracker, list what was not verified, push the branch, stop. The planner merges.

## 3. Definition of done: the coverage grid

Each package fills this grid in the tracker. A cell is done, or marked "n/a" with a reason. Empty cells block the merge.

| Surface | What "done" means |
|---|---|
| Backend | Service + controller, org-scoped queries, permission checks |
| Database | Additive migration + drizzle schema + indexes; row-level security on new tables |
| MCP | Every new feature has tools with the same permissions as the app; registered in `list_capabilities` |
| Web UI | Page or panel in the warm-greige design tokens; loading, empty and error states |
| MCP hints | Entry in `frontend/src/components/mcp-hints/hints.ts` + titles in `i18n/app/webMcpHints.ts`; `check-mcp-hints.mjs` passes |
| i18n | English, Hinglish, Hindi for every new string (web and app export) |
| Mobile | Flutter screen or card where an owner or agent needs it on the phone; `flutter analyze` clean |
| Settings | Every setting has a web control (no hidden or MCP-only settings) |
| Tests | Unit tests; tenant-isolation test for new queries |
| Eval | Golden-set score not worse than the previous merged state, zero hard-limit failures (from P0 onward) |
| Docs | Tracker rows updated; README in the new module |

## 4. Packages

`Run` says where the session runs. `After` lists packages that must be merged first.

### Wave 0: foundation

| ID | Package | Owns | Delivers | Run | After |
|---|---|---|---|---|---|
| P0 | Golden set, grader, baseline | new `backend/src/modules/ai-eval/`, `scripts/ai-eval/` | 150 to 300 scenarios from real chats (the nine failure patterns, takeovers, labelled mistakes); grader rubric; runner that scores any reply path 3 times per scenario; baseline score of today's chat; `evaluations` table; web page "AI test results"; MCP tools to run and read evals | local | none |
| P1 | Experience ledger | `core/database/schema/orchestration_events.ts`, new `modules/ledger/`, small emit lines at message save / send / guard / stage change | Extended `conversation_events` (actor, channel, source ref, version id, turn id, hash); new event types; append-only trigger; outbox-backed `LedgerService.append`; read API + MCP `get_lead_timeline` enrichment | cloud | none |
| P2 | Rule split draft | new `docs/ai/rule-split-stone-expert.md`, seed JSON under `scripts/ai-eval/seed/` | Each of the 50 rules classified: hard limit / business fact / handbook / style / drop, with the proposed new text; draft one-page briefing; draft handbook. No prod change. Owner reviews the doc. | local | none |

### Wave 1: the new brain

| ID | Package | Owns | Delivers | Run | After |
|---|---|---|---|---|---|
| P3 | Policy store, gate, negotiation | new `modules/policy/`, `ai/utils/sales-guards.util.ts`, `business-rules` settings UI | `policies` + `policy_versions`; discount limit, floor and concession schedule set by the owner **in the web settings** and over MCP; code-computed offers; gate on enforce for v3; hand-over rule on second push past the limit; ledger events for offers | cloud | P1 |
| P4 | Brain v3 reply path | new `modules/ai/brain-v3/`, one hook in `ai-agent.service.ts`, `ai-service-routing.util.ts`, `org-modules.registry.ts` | Single loop on `claude-sonnet-5-5`; briefing + handbook tool + full conversation; prompt caching; tool set reused; `tool_choice: auto` with strict tools; shadow mode (draft saved beside the real reply, never sent); live mode with rollout percent; decision trace | cloud | P0, P1, P2 |
| P5 | Customer file, buyer-mind state, deal memory | `modules/memory/`, new lead-scope readers | Customer file block always in the v3 prompt; structured buyer state with stated / inferred / confirmed; deal memory from ledger offers; `fact_class`, `review_at`; `used_count` counted; web "Customer file" panel in the lead and inbox view; mobile card in chat; MCP read / edit tools | cloud | P1 |

### Wave 2: seeing it and feeding it

| ID | Package | Owns | Delivers | Run | After |
|---|---|---|---|---|---|
| P6 | Shadow review | `frontend/src/app/dashboard/playground/`, new compare page | Side-by-side old vs v3 replies on real chats, blind vote, per-pattern scores; playground runs v3; MCP tools to list and rate pairs | cloud | P4 |
| P7 | Episodes and background thinking | new `modules/episodes/`, memory reflect scheduler | `episodes` table and nightly builder; quiet-chat job preparing customer file, likely next questions, best next move and follow-up time; morning next-best-action list (web, mobile, MCP) | cloud | P5 |
| P8 | Mine human chats and calls | `scripts/ai-eval/mining/`, handbook and example candidates | Staff ranked by conversion per segment; top-seller openings, question order, price introduction, objection answers; 10 to 20 example chats per segment; call-transcript objection answers. Output is candidates for owner approval, not live. | local | P0 |

### Wave 3: governed learning and the owner's screens

| ID | Package | Owns | Delivers | Run | After |
|---|---|---|---|---|---|
| P9 | Learning core | new `modules/learning/` | `playbook_items`, `learning_candidates`, `evidence_links`, `approvals` (approver stored), `agent_versions` (snapshot, rollout percent, rollback pointer), conflict order in code, risk tiers; migration of `ai_behavior_rules` and `ai_learning_reviews` readers; full MCP tool set | cloud | P4, P5 |
| P10 | Owner screens, web | new `frontend/src/app/dashboard/ai-training/` | Train (instruct, fix a reply, add a good chat, explain a mistake, state a fact, set a limit); What it knows; Needs your approval (evidence, before / after, approve / edit / reject / later); How it is doing (by version and customer type, history, one-tap rollback); MCP hints; i18n | cloud | P9 |
| P11 | Owner and agent screens, mobile | `mobile/lib/` feature folder | Fix-a-reply from the chat; approvals list with approve / reject; hand-over alert with the three-line summary and deal memory; morning action list; performance summary; i18n export | local | P9, P7 |

### Wave 4: getting better by itself, then rollout

| ID | Package | Owns | Delivers | Run | After |
|---|---|---|---|---|---|
| P12 | Reflector, lesson tests, simulated customers | `modules/learning/reflector/`, `modules/ai-eval/sim/` | Weekly won-versus-lost comparison per segment with sample sizes; three probes per lesson (transfer, falsification, regression); customer personas from real chats; weekly briefing-improvement run with owner diff | cloud | P9, P8 |
| P13 | Move chooser | `modules/learning/bandit/` | Thompson sampling over approved moves only, exploration cap, fast and slow rewards from the ledger, per-segment report | cloud | P9, P7 |
| P14 | Follow-ups, hand-off, win-back | `modules/followups/`, `modules/escalations/` | Follow-ups written from the customer file (no blind templates inside the 24-hour window); hand-over summary to staff; lost-deal win-back when the lost reason changes; optional Hindi voice notes behind a setting | cloud | P5, P7 |
| P15 | Rollout and cleanup | flags, old pipeline, old stores | Shadow → 10% → 50% → 100% for Stone eXpert with owner sign-off at each step; then remove classifier, rule filter, judge, old memory stores, orphaned `approval_requests`; delete the tracker | local | all |

### Discovery track (runs beside waves 1 to 3)

Design: `product-discovery-engine-v2-2026-11.md`.

| ID | Package | Owns | Delivers | Run | After |
|---|---|---|---|---|---|
| D0 | Discovery data repair | `modules/products/product-embedding.service.ts`, `catalog-sync.service.ts` | Fix the embedding prefix defect (documents are embedded with the query prefix), rebuild stale vectors, remove vectors of dead products, re-embed on every content change, record model on every vector, tidy colour values, report lots without price; health checks in the existing Discovery health panel | local | none |
| D1 | Product truth cards | new `modules/products/truth-card/` | Fixed attribute lists; vision extraction from all photos of a lot; standing per field; review queue; web editor on the product page; MCP tools; mobile card | local | D0 |
| D2 | Stone knowledge | new `modules/products/stone-knowledge/` | Do-not-stock names, aliases, approved substitutes, fit rules; seeded from logged misses and staff chats; owner approval; web page, MCP, hints, i18n | local | none |
| D3 | Discovery engine v2 | new `modules/products/discovery-v2/` behind a setting | Requirement state, hard filters, candidates, rerank, catalog index for the prompt, explicit answer types, no silent relaxing; search tool returns full attributes to the brain | local | D1, D2, P4 |
| D4 | Photo, voice, video | `modules/products/discovery-v2/media/` | Photo kind check, crop, attribute reading, multi-photo compare, evidence-based wording, voice correction against catalog names, video frames plus direct video and audio embedding (Gemini Embedding 2), image-model comparison on labelled pairs | local | D1 |
| D5 | Teach search | web inbox, mobile chat, `modules/products/discovery-v2/feedback/` | One-tap feedback under AI product suggestions (web + mobile), automatic signals from the ledger, corrections queue, MCP tools, hints, i18n | local | D3, P9 |
| D6 | Discovery test set | `modules/ai-eval/discovery/`, `scripts/ai-eval/discovery/` | Scenarios from search logs (text, photo, voice), metrics, baseline of today's engine, merge gate | local | P0 |

### Sales records and Meta engine track

Design: `meta-engine-sales-records-2026-11.md`.

| ID | Package | Owns | Delivers | After |
|---|---|---|---|---|
| S1 | Sales ledger | new `modules/sales/` | `sales` table; writers from proformas, trade deals, forms and mark-as-customer; lead Won / new deal / customer update; ledger outcome with amount; revenue from the ledger; web and mobile sales list; MCP | P1 |
| S2 | Link every sale | `modules/sales/linking/`, group bot lookups | Name + context matching with confidence; bot asks for the number; Unlinked sales list (web + mobile); lead merge that re-points everything; backfill proposals | S1 |
| S3 | Capture the amount | sale forms, `modules/sales/value/` | Rate and amount on sale forms; estimate from lot price x sqft; confirm prompts; value on mark-as-customer over MCP | S1 |
| S4 | Clean data | new `modules/data-quality/` | Fixed lost reasons, normalised city / type / source, one phone normaliser, stage-change logging everywhere, duplicate report and merge UI, structuring proposals for free-text group messages | S1 |
| M0 | Meta signals complete | `modules/meta-ads/` (events, attribution) | Purchase with value from the sales ledger; attribution carried across a person's leads; referral-less click-to-WhatsApp recovery; more identifiers; signal health panel | S1 |
| M1 | Aim at buyers | `modules/meta-ads-manager/` (builder) | Conversion-leads goal for form ads; verified purchase / qualified goals for WhatsApp ads; migration guide for running campaigns | M0 |
| M2 | Audiences | `modules/meta-ads/meta-audiences*` | Value-weighted buyer seed, qualified and visitor seeds, exclusions, refreshed lookalikes, email identifiers, per product family | M0 |
| M3 | Creative learning | new `modules/meta-ads/creative-learning/` | Outcomes per creative; weekly report; creative proposals from selling lots and top-seller lines | M0 |
| M4 | Meta engine loop and page | new `modules/meta-engine/`, web page, mobile approvals | Daily loop, proposals with approve / undo, auto-apply setting with limits, owner page, MCP, hints, i18n | M1, M2, M3 |
| M5 | Pixel on hosted pages | `modules/sites/`, frontend public pages | Browser pixel with consent, view and enquiry events deduplicated with server events | M0 |

## 5. Order and gates

```mermaid
flowchart LR
  P0 --> P4
  P1 --> P3
  P1 --> P4
  P1 --> P5
  P2 --> P4
  P4 --> P6
  P5 --> P7
  P0 --> P8
  P4 --> P9
  P5 --> P9
  P9 --> P10
  P9 --> P11
  P7 --> P11
  P9 --> P12
  P8 --> P12
  P9 --> P13
  P7 --> P13
  P5 --> P14
  P7 --> P14
  P10 --> P15
  P11 --> P15
  P12 --> P15
  P13 --> P15
  P14 --> P15
```

Owner gates (work stops until the owner answers):

| Gate | When | Owner decides |
|---|---|---|
| G1 | After P2 | Is the rule split, briefing and handbook right? |
| G2 | After P6 | Does v3 beat today's chat on the blind compare and the score? Go live at 10%? |
| G3 | After P8 | Which mined examples and answers become live? |
| G4 | Each rollout step in P15 | Continue, hold or roll back |

## 6. What the planner checks before each merge

1. Diff stays inside the package's "Owns" list.
2. Coverage grid complete.
3. Local checks green: touched specs, `tsc --noEmit`, frontend lint where the web changed.
4. Flag off: old behavior unchanged (test present).
5. Golden-set score not worse; zero hard-limit failures.
6. Tenant-isolation test present for new queries.
7. Tracker updated by the builder and true.

## 7. Risks in the build itself

| Risk | Guard |
|---|---|
| Two sessions edit the same file | "Owns" lists; only P4 touches `ai-agent.service.ts`, with one hook |
| `master` moves under us (dozens of commits a day) | Planner rebases the integration branch on `origin/master` after each wave |
| Migration number clashes | Planner renumbers at merge |
| No CI on branches | Planner runs full `tsc`, jest and lint on the integration branch after each merge |
| Scope creep | Parking lot in the tracker; nothing outside the plan is built without the owner |
| Cost of eval runs | Per-run budget set in P0, shown before each run |
