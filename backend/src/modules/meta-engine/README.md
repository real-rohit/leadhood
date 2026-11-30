# Meta engine (package M4)

The daily loop over the Meta packages: reads spend and results, decides with plain rules, applies inside
hard caps or proposes, records every decision, tells the owner. Spec: `docs/ai/meta-engine-sales-records-2026-11.md`
§5.3. **Off by default** (`meta_ads_connections.metadata.metaEngine.mode = off`).

## Pieces

| File | What |
|---|---|
| `meta-engine.rules.ts` | Pure. Settings, hard caps, `decide()` (apply / propose / skip with the rule behind it), money picture, summary lines |
| `meta-engine.service.ts` | Settings, `run()` (dry or real), `decideNow()` (reads), `applyAndSave()`, report, proposals, approve / reject / undo |
| `meta-engine.repository.ts` | `meta_engine_runs` (RLS, via `withOrg`), ad-lead sales from the sales ledger, budget changes today, engine orgs |
| `meta-engine.scheduler.ts` | Every 30 min, once a day at the org's `runHour`, orgs with mode propose / apply. Not started under `DISABLE_BACKGROUND_WORKERS` |
| `meta-engine.controller.ts` | `GET/PATCH organizations/:org/meta-ads/engine[/settings]`, `POST run`, `GET runs[/:id]`, `GET proposals`, `POST proposals/:id/approve|reject`, `POST changes/:id/undo` |

Reused, not rebuilt: the optimiser's rules (`buildRecommendations`) give the loser / winner / tired
candidates; proposals are `meta_ad_recommendations` rows (new kind `lower_budget`), changes go through
`MetaAdChangesService` (change log + undo + M1's `budgetGuard`). M3 open `pause` proposals become pause
candidates (accepting the engine proposal accepts the M3 one). M1 readiness and M2 audience state only add
notes ("could not do"). M1 goal proposals are never applied.

## Caps (in code, settings can only make them stricter)

- At most **20 %** per budget change (`HARD_MAX_CHANGE_PCT`), at most **one** budget change per ad set /
  campaign per day (`HARD_MAX_BUDGET_CHANGES_PER_DAY`, counted from `meta_ad_changes`), at most **10**
  automatic changes per run.
- Total daily budget never above the owner's ceiling (`optimizer.accountDailyBudgetCeiling`, shared with the
  Ads manager). **No ceiling → propose only.** `budgetGuard` checks it again when a change is applied.
- Automatic pause only on the clear rule: spend ≥ `minSpendForPause`, leads ≥ `minLeadsForPause`, cost per
  qualified ≥ `pauseCpqMultiple` × the account's, older than `learningDays`, ad set not learning or
  learning-limited, no sale, not the last running ad of its ad set. Otherwise it stays a proposal.
- No budget change while an ad set is learning or younger than `learningDays`.
- Hands-off campaigns: skipped, not even proposed. Kill switch: nothing automatic (the optimiser's
  auto-apply honours it too); proposals still made.
- Modes: off / propose / apply. While off the optimiser keeps its own daily run; while on, the optimiser's
  run leaves the org to the engine (`optimizerOrgIds`).

## MCP

`get_meta_engine_report`, `list_meta_engine_runs`, `get_meta_engine_run`, `list_meta_engine_proposals`,
`approve_meta_engine_proposal` (confirm), `reject_meta_engine_proposal`, `get_meta_engine_settings`,
`update_meta_engine_settings`, `run_meta_engine` (dry run by default), `undo_meta_engine_change` (confirm).
Tier 8; run / settings / decisions `ask`. Approve, undo and settings are a person's decision.

## Tests

`meta-engine.rules.spec.ts` (every cap and rule), `meta-engine.service.spec.ts` (off by default, dry run,
apply / no ceiling / kill switch, roles, optimiser kill switch), `meta-engine.db.spec.ts`
(`META_ENGINE_TEST_DATABASE_URL`: tenant isolation, JSON storage, RLS with a non-superuser role).
