# Reflector and lesson tests (chat brain v3, package P12)

Weekly won-versus-lost comparison per segment, three lesson tests per finding, and a weekly
briefing-improvement run. Spec: `docs/ai/continuous-learning-memory-architecture-2026-11.md` §3.2,
§3.3, §9 and `docs/ai/top-seller-agent-deep-dive-2026-11.md` §3.1, §3.3, §3.6. Simulated customers live
in `modules/ai-eval/sim/` (its own README).

## Owner rules, and where the code enforces them

| Rule | Where |
|---|---|
| Customer behaviour is evidence, never permission | requests are counted (`requestReport`) into `reflector_runs.report` only; `RequestCount` has no move / action / text |
| A correlation is never called a cause | `reflector-wording.util.ts`: every statement is built by `correlationStatement` and checked by `assertCorrelationWording` (needs "correlation" and "N of M", refuses causal phrases) before it is stored or sent to P9 |
| The proposer never approves | candidates go to P9 with `proposerKind` `system` (code) or `ai` (briefing edits, a model proposed them); only a person decides through P9 |
| Frequent requests become a report, never a rule | `assertNoRequestCandidates` (only `won_lost_comparison` / `briefing_tuner` origins); a request is never a behaviour (`BEHAVIOURS`) |
| Honest selling | moves are written as suggestions within the rules; briefing edits with invented scarcity, discounts, delivery dates or phone numbers are refused (`applyBriefingEdit`) |

## Flow

1. **Read** (`ReflectorDataSource`): decided conversations in the window (default 90 days). Today
   `DbReflectorDataSource` reads leads, stage history and messages with the same rules as the P8 mining
   scripts (won = reached a visit-or-later stage or a won stage; lost = a lost stage; imported existing
   customers, vendors, job seekers left out; messages up to the outcome + 6 h). When P7's `episodes` table
   is merged, an episodes source implements the same interface. The SQL text (`reflectorQueries`) is
   shared with the command-line dry run.
2. **Compare** (`reflect`): segments = all customers, customer type, type × product family, type ×
   family × source; only with `minSample` (default 20) chats and `minPerOutcome` (default 5) of each
   outcome. Twelve code-measured behaviours (`reflector-features.util.ts`: photos, 3+ photos, video,
   early price, freight info, need question before price, follow-up after a day of silence, repeated
   message, first reply in 5 min, voice note, video call, visit invite). A finding needs |z| ≥ 2 and a
   10-point gap. A narrower segment that repeats its parent's finding is dropped. Behaviours the AI
   cannot do, and outcome-adjacent ones (visit / video call invites), are observations, never proposed.
3. **Lesson tests** (`lesson-probes.util.ts`):
   - transfer: the segment's chats split in two by a hash of the conversation id; the gap must show in
     each held-out half on its own (inconclusive with fewer than 3 chats per outcome per half → not kept);
   - falsification: (a) opposite outcome matched on chat length (4 bands of customer messages): the gap
     must survive inside the bands; (b) neighbour segments: a reversal inside the segment narrows the
     lesson to the part that agrees (or rejects it), a reversal next door keeps it to its own segment;
   - regression (paid): the golden set through P0's runner on brain v3 with the lesson added to the
     briefing (`LessonReplyPath`, registered as `lesson_<id8>`), against brain v3 without it (a baseline
     done or running in the last 7 days is reused). Hard limits (setting `hardLimitMode`): `added`
     (default, planner 2026-11-24) compares hits per scenario and kind over the attempts both runs scored
     and rejects automatically on any hit the lesson adds; `strict` rejects on any hit. Both counts and
     the added hits are stored for the approver. A score
     more than 1.5 points below the baseline rejects.
   Verdict: keep, narrow, reject or pending (paid probe not run yet), with reasons.
4. **Candidate** (only a real run, only after all three probes pass): `LearningCandidatesService.
   createCandidate` (P9's public service) with source `ai_inferred`, class `approach`, the segment as
   `when`, the comparison and probe results in `inputText`, the chats as `conversation` evidence and both
   golden-set runs as `evaluation` evidence. Then `maybeAutoApply` (P9) is called; it only acts on a
   tier 1 wording change with the owner's switch on, so for reflector lessons (tier 2) it does nothing.
5. The same idea is not queued twice: an open lesson with the same signature blocks it; a rejected one
   comes back only when its segment has 50 % more chats.

## Briefing-improvement run (`briefing-tuner.*`)

Failed golden scenarios (attempt 1, score < 70 or a hard limit) of the newest finished `brain_v3` run plus
labelled mistakes of the last 14 days → one Claude Sonnet 5.5 call → up to three edits (`add` a
paragraph or `replace` one exact passage) → unsafe ones refused → each scored as a `briefing_edit` lesson
by the regression probe → when all are settled, the best (0 hard limits, not worse than baseline,
highest gain) gets before / after replies and goes to P9 as a `style` candidate proposed by `ai`. Never
applied by itself. P9 has no "briefing diff" candidate type yet: approving adds the edit text as an
always-on playbook item (Parking lot item for P9 / P10).

## Switches and settings (`organizations.settings.learningReflector`)

`enabled` (false), `dayOfWeek` (1 = Monday), `hour` (6, org time zone), `minSample` (20), `minPerOutcome`
(5), `lookbackDays` (90), `autoRegression` (false), `regressionScenarioLimit` (0 = whole golden set),
`regressionRepeats` (1), `regressionBudgetUsd` (15), `hardLimitMode` (`added` | `strict`), `briefingRunEnabled` (false), `enabledById` (who
switched it on: paid runs of the weekly job are started in that person's name, and stop if they are no
longer owner / admin). Owner or admin, a person only. The weekly job also needs `learningV3` on, never
runs with `DISABLE_BACKGROUND_WORKERS=true` or under tests, and settles finished probes every 15 minutes.
Web controls: P10 (Parking lot); the words are in `frontend/src/i18n/app/webReflector.ts`.

## Tables (migration 0460, row-level security on `app.current_org_id`)

`reflector_runs` (one run: kind, dry run, summary, owner report), `lesson_hypotheses` (one lesson:
statement, counts, probes, verdict, status, evaluation ids, candidate id, briefing edit). Every query in
`withOrg` (P9's helper).

## API (`/api/learning/reflector`, read = MANAGE_WORKFLOWS; run for real / paid / settings = owner or admin)

`GET|PATCH settings`, `POST runs` (`{ dryRun, segment }`, dry run by default), `GET runs`, `GET runs/:id`,
`GET lessons`, `GET lessons/:id`, `POST lessons/:id/regression` (`{ limit, repeats }`),
`GET lesson-tests?candidateIds=a,b` (for P10's approval list: lesson tests keyed by candidate id),
`POST briefing-runs`.

MCP (`mcp-reflector.tools.ts`): `get_reflector_settings`, `update_reflector_settings`,
`run_reflector_dry_run`, `list_reflector_reports`, `get_reflector_report`, `get_lesson_test_results`,
`list_lessons_under_test`, `start_lesson_regression_probe`, `run_briefing_improvement`, plus the
simulated-customer tools (see `ai-eval/sim/README.md`). Paid tools are AI Employee tier 7 with ask + AI cost.

## Command-line dry run (read-only, free)

```bash
node_modules/.bin/tsx src/modules/learning/reflector/cli/reflector-dry-run.ts --org <uuid> --psql "<read-only psql command>" --out <file.json> --cache <dir outside the repo>
```

Used for `docs/ai/reflector-dry-run-stone-expert.md`.

## Tests

- `reflector-rules.spec.ts` (pure, 34): minimum sample rule, wording guard, requests-never-become-rules,
  behaviours, probes (transfer pass / fail / inconclusive, length explains it, neighbour narrows,
  hard limit rejects, regression tolerance), overlay, briefing edits, weekly slot, off by default,
  data-source outcome rules.
- `reflector.db.spec.ts` (local DB with 0452 / 0453 / 0460): job off by default, dry run writes no
  candidate, real run needs the switch and a person, candidate only after the probe passes (with
  evaluation evidence), hard limit rejects with no candidate, no double queue, tenant isolation (app and
  RLS as a non-superuser), settings rules, briefing run sends only the best edit and applies nothing, the
  real SQL source.
