# Episodes and background thinking (chat brain v3, package P7)

Design: `docs/ai/continuous-learning-memory-architecture-2026-11.md` §2.2, `docs/ai/top-seller-agent-deep-dive-2026-11.md` §2.4, §2.5, §4.6.
Switch: org module **`episodesV3`** (default **off**; Super Admin → Modules). Settings: `organizations.settings.episodes`, web card in
Settings → AI memory, MCP `get_episode_settings` / `update_episode_settings`. **Nothing here sends a message to anyone.**

## Tables (migration 0458, all org-scoped, row-level security on `app.current_org_id`)

| Table | What |
|---|---|
| `episodes` | One conversation stretch closed by an outcome (won / lost / visit) or 7 quiet days: ledger + message range, situation (with `from`: lead record or chat), `segment_key` (city\|use\|budget\|type), objections, moves in order, who handled it, outcome + time + reason, what the buyer chose (proforma lines first, else chat), quality grade, `agent_version_id`, summary, embedding (HNSW on the halfvec cast), model, tokens, cost. Unique (org, conversation, first message) = idempotency key. |
| `episode_links` | episode → product_family / objection / city / customer_type / use / budget_band / outcome (`memory_links` only links `memory_facts`, so episodes have their own). |
| `lead_quiet_preps` | One row per lead: 3 likely questions with answers that cite records (or `needsTeam`), next move, follow-up time + why, "customers like you" snapshot, expiry, model, cost. |
| `morning_actions` | One row per open lead per day: reasons (each with the record ref), priority, status open / done / dismissed. |

Every query runs in `withOrg()` (`episodes-db.util.ts`) and filters by org.

## Jobs (`EpisodesSchedulerService`, own timer + Redis lock, off under `DISABLE_BACKGROUND_WORKERS` / tests)

- **Quiet chats** (every tick): chats quiet ≥ `quietMinutes` (last 3 days) that moved since their last prep, 5 per tick. `QuietPrepService.runForLead`: P5 `BuyerMindService.runForLead` only if P5 has not read the newest message, then P5 `CustomerFileService.getForPrompt` + `DealMemoryService.forLead`, matching **listed** products, "customers like you", one model call (`episode_quiet_prep`). Answers without a valid record citation are dropped (`needsTeam`). Follow-up time: model hours clamped 2 h – 7 d, moved to the hour the customer usually writes.
- **Episode builder** (org-local `builderHour`): 10 stretches per tick until nothing is left or `maxEpisodesPerNight`; stops at the spend cap. Resumable (each episode commits alone; next tick / night continues). One model call per stretch (`episode_build`), embedding of the summary.
- **Morning list** (org-local `morningHour`, once a day): follow-up due (`lead_followups`), promise due (ledger `dealKind=promise`), proforma validity ending (≤ 3 days), new product matching the last episode's product family (≤ 2 days old), prepared follow-up time. No model call. A rebuild keeps done / dismissed.

Manual: `POST /episodes/build/estimate` (dry run: counts + cost, no call, no write) and `POST /episodes/build` (owner / admin, since / until / maxEpisodes ≤ 500, runs in the background). This is also the backfill mode. Do not run it on prod without the owner.

## For brain v3 (P6 owns the brain now)

`EpisodesModule` is global. Inject with `@Optional() @Inject(TOKEN)`:

```ts
QUIET_PREP_PROVIDER        → QuietPrepProvider.getForPrompt(orgId, leadId)  // { text: '<prepared_while_quiet>…' | '', questions, nextMove, followUpAt, empty? }
CUSTOMERS_LIKE_YOU_PROVIDER → CustomersLikeYouProvider.forLead(orgId, leadId) | find(orgId, query)  // { enough, sample, wording | null, … }
```

Both never call a model and never throw. The prep text is empty when the module is off, nothing is ready, it expired, or a newer message arrived (stale). Use "customers like you" **only** as `wording` (null below `minSample`; counts are distinct won leads; dropped match fields are listed).

## Surfaces

- REST `api/episodes/*` (`episodes.controller.ts`); lead reads use the lead page rule (owner / admin all, manager team, agent own); settings / builds / rebuild owner / admin.
- MCP (`mcp-episodes.tools.ts`): `get_morning_list`, `mark_morning_action`, `rebuild_morning_list`, `get_lead_episodes`, `get_quiet_prep`, `refresh_quiet_prep`, `find_customers_like_you`, `get_episode_settings`, `update_episode_settings`, `estimate_episode_build`, `run_episode_build`.
- Web: `/dashboard/leads/morning` (nav "Morning list" when the module is on), `components/leads/EpisodesPanel.tsx` on the lead page, `EpisodeSettingsCard` in Settings → AI memory. Phone: drawer → Morning list (`features/episodes/morning_list_screen.dart`).

## Tests

`episodes.units.spec.ts` (pure: boundaries, parsing, minimum sample, wording, grounding, follow-up time, morning grouping, settings) and `episodes.db.spec.ts` (needs `EPISODES_TEST_DATABASE_URL` or `MEMORY_TEST_DATABASE_URL` with 0448, 0451, 0458): dry run, build, idempotency, flag off, customers like you + tenant isolation, visibility, quiet prep + stale, morning list scoping, RLS under a non-superuser role.
