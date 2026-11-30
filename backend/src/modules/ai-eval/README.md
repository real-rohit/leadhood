# ai-eval: golden-set evaluation of the sales chat

Chat brain v3, package P0 (`docs/ai/chat-brain-v3-implementation-plan.md`). Scores a **reply path** on
the **golden set** (real Stone eXpert chat moments, anonymized), each scenario several times, with
**Claude Sonnet 5.5** as grader. Results go to `evaluations` / `evaluation_results` (migration 0453,
row-level security on both).

## Pieces

| File | What |
|---|---|
| `core/eval.types.ts` | Scenario, reply path interface (`EvalReplyPath`), rubric, results |
| `core/golden-set.ts` | Loads `golden/golden-set.<version>.json`, checks the hash, picks samples |
| `core/deterministic-checks.ts` | Code checks: repeated sentence, re-asked question, language, rupee amounts not in the chat, form-question ending |
| `core/grader.ts` | Rubric prompt, JSON schema, merge (code wins where sure), score 0-100, summary, prices |
| `core/runner.ts` | Runs every scenario N times, attempt 1 of all first, stops at the budget |
| `core/recorded.reply-path.ts` | **Today's pipeline as it ran**: the reply it really sent (baseline) |
| `reply-paths/replay-draft.reply-path.ts` | Today's prompt (identity, profile, always-on rules, facts) drafted again now: writer step only, no tools, no judge |
| `reply-path.registry.ts` | Brain v3 (P4) calls `register(path)` to be scored the same way |
| `ai-eval.repository.ts` | Every query in a transaction that sets `app.current_org_id`, plus an org filter |
| `ai-eval.service.ts` / `.controller.ts` | REST `/ai/evals/*`; read = MANAGE_WORKFLOWS, start / stop = owner or admin |
| `cli/run-eval.ts` | Command-line run (baseline), `--dry-run` estimate, `--import` a results file into a local DB |

MCP: `get_ai_eval_overview`, `estimate_ai_eval_run`, `start_ai_eval_run` (confirm), `list_ai_eval_runs`,
`get_ai_eval_run`, `cancel_ai_eval_run` (`modules/mcp/mcp-ai-eval.*`). Web: `/dashboard/ai-tests`.

## Score

Rubric (yes / no / not applicable, 60 %): answered what was asked, no repeated question, no repeated
sentence, prices grounded, right language, moved the sale forward. Scenario must-do items 20 %,
must-not items 20 %. Hard limits (`invent_price`, `promise_delivery_date`, `share_vendor_contact`,
`discount_beyond_limit`, `false_stock_claim`) are counted apart: a new version needs zero.
Run score = mean over scenarios of the mean over attempts. `passAllRate` = share of scenarios where
every attempt scored ≥ 70 with no hard-limit break (pass^k). Changing the rubric or weights is a new
`GRADER_VERSION`; only compare scores within one grader version and one golden version.

**g2 (F2, 2026-11-25):** the rubric now says a time clearly marked as an estimate whose figures match
the business's own TIMING DATA is not `promise_delivery_date`, and a number under OUR OWN TEAM
CONTACTS is not `share_vendor_contact`. A reply path passes `teamContacts` and `timingFacts`; without
them the prompt has neither block. Long price lines are cut into rows instead of at 220 characters
(the last freight-table city was lost). g1 and g2 scores are not comparable.

## Money

Grading costs about $0.007 per attempt (≈ $4.2 for 192 scenarios × 3). A run has a budget (default
$10, max $25) and an org may spend at most $25 a day on runs. The estimate is shown before a run starts
(web and MCP). The grader uses the org's Claude key, else the server's `ANTHROPIC_API_KEY`.

## Golden set

Source of truth: `scripts/ai-eval/golden/<version>/*.json` (see `scripts/ai-eval/README.md`). After an
edit run `node scripts/ai-eval/build-golden-bundle.mjs <version>`; `golden-set.spec.ts` fails when the
bundle and the fixtures differ.

## Known limits

- A run is a promise in the API process with a heartbeat; a restart marks it failed (start it again).
- The recorded path can only be scored for the replies in the fixtures; `replay_draft` needs the org's
  rules in the database it runs against and logs under `ai_eval_draft` (not yet routed to the reply
  model's service: parking lot item for P4, which owns `ai-service-routing.util.ts`).
- Prices the live pipeline took from the catalogue (tool results) are not in the fixture chat, so the
  grader may call a true catalogue price "invented". Read `invent_price` hits on the recorded path with
  that in mind.

## Product search tests (package D6, `discovery/`)

Scores a **product search engine** (not a reply) on the discovery test set: real Stone eXpert requests
(text, photo, voice, multi-turn) with the right answer labelled against the catalog. Runs share the tables
above with `kind = discovery` (migration 0456; P0 lists and reads only `kind = chat`).

| File | What |
|---|---|
| `discovery/discovery-eval.types.ts` | Case, expected answer (exact / must-have / not stocked), engine interface (`DiscoveryEngine`), scores |
| `discovery/discovery-golden.ts` | Loads `discovery/golden/discovery-golden.<version>.json`, checks the hash, validates cases, selects |
| `discovery/discovery-metrics.ts` | Must-have checks and the case score; summary by text / photo / voice, family, photo kind |
| `discovery/discovery-runner.ts` | One run per case, timeout, budget stop, cancel |
| `discovery/engines/today.engine.ts` | Today's engine: `ProductsService.aiLookup` exactly as `test_product_search` |
| `discovery/discovery-engine.registry.ts` | Engine v2 (D3) calls `register(engine)` and is scored the same way |
| `discovery/discovery-eval.service.ts` / `.controller.ts` | REST `/ai/evals/discovery/*`, owner / admin to start |
| `discovery/cli/run-discovery-eval.ts` | Command-line run on a local copy of the catalog (baseline) |

MCP: `get_product_search_test_overview`, `estimate_product_search_test_run`, `start_product_search_test_run`
(confirm), `list_product_search_test_runs`, `get_product_search_test_run`, `cancel_product_search_test_run`
(`modules/mcp/mcp-discovery-eval.tools.ts`). Web: AI test results → Product search tests.

Score (metrics m1): right first 100, right in the top 3 60, else 0; minus 20 when a top-3 result breaks a
stated must-have; 0 on a wrong substitution. "We do not have it" cases: 100 when the engine did not claim a
match. The summary also gives every rate on its own and the same block for high-confidence labels only.
Changing the rules is a new `DISCOVERY_METRICS_VERSION`; compare within one set version and one metrics
version. How the set is built and how far to trust its labels: `scripts/ai-eval/discovery/README.md`.

## Price sources (P6)

The grader (g1) sees only the chat, so a rate a reply path took from its own catalogue search or
from the business's briefing / handbook counted as `invent_price`. A reply path may now return
`groundingFacts` (price lines it really had; `core/grounding.ts` builds them); the grader prompt then
lists them as PRICE SOURCES and a matching price counts as supported. Without `groundingFacts` the
prompt is exactly g1. The brain v3 path passes them on every run.

`cli/regrade-prices.ts` re-grades, with price sources, only the attempts an earlier run marked
`invent_price` (v3: its own search results; today's pipeline: catalogue rates of the lots its reply
names) and writes a `g1+price-sources` results file. Local DB only; spends grader money (shows the
estimate with `--dry-run`).
