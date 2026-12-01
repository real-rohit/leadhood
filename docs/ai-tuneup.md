# AI Tune-up (weekly) — implementation spec, revision 2

Worktree `/Users/harshitchoudhary/Desktop/wt-claude-haiku`. Revision 2 resolves every blocker/major from the review and the cheap minors. Changes versus revision 1 are marked **[R2-fix]** where they matter for the implementer.

## 0. What it is (one paragraph for the owner)

A page `Automation → AI Tune-up` every org sees. Each week it shows a **health strip** (7 numbers, this week vs last) and **6 cards**: 3 **always-on** tasks that rot when skipped (label 15 mistakes, rule proposals & watches, provider errors) and 3 **rotating theme** tasks from a fixed 4-week rotation (Money & cache → Mistakes & judge → Conversations → Segments, pipeline, calls). Every card is closed automatically from data ("checked, nothing to do") or asks the owner for exactly one decision, capped at the `estimatedMinutes` printed on the card (whole week ≤ 30 min of owner time). **Copy prompt** gives a short prompt; pasted into an MCP-connected Claude / ChatGPT, the agent calls `get_ai_tuneup` first, reads the guide it returns, runs the tasks through the listed MCP tools, asks the owner one question per task in chat, records the answer with `decide_ai_tuneup_task`, and closes tasks with `complete_ai_tuneup_task` (the server, not the agent, records which tools were called). Monday 9:00 org time an in-app notification (optionally WhatsApp) says the week is ready.

**Dependency order [R2-fix]:** roadmap R2 (`ai_usage_logs` scalar columns `lead_id`, `turn_id`, `tools_hash`, `cache_created_tokens`, `language`, plus the `(organization_id, operation_type, created_at)` index) merges **before** this feature. The Tune-up never reads `ai_usage_logs.metadata` jsonb; every usage number comes from scalar columns or `getMonitoringStats`. Until a given R2 column exists the dependent number is shown as "available after R2", never computed from jsonb.

## 1. Data model + migration

`backend/src/core/database/schema/ai_tuneup.ts` (new, exported from `schema/index.ts`) + `backend/src/core/database/migrations/0251_ai_tuneup.sql` (additive, `IF NOT EXISTS`; apply by hand on the local DB because newer timestamps may skip it).

```sql
CREATE TABLE IF NOT EXISTS "ai_tuneup_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "week_start" date NOT NULL,                 -- Monday in the org timezone
  "week_no" smallint NOT NULL,                -- 1..4 rotation slot
  "status" varchar(12) NOT NULL DEFAULT 'open',   -- open | done | skipped
  "health" jsonb NOT NULL DEFAULT '{}'::jsonb,    -- health strip snapshot (nightly, see §2.5)
  "health_computed_at" timestamptz,
  "notified_at" timestamptz,
  "reminded_at" timestamptz,
  "completed_at" timestamptz,
  "agent_runs" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "ai_tuneup_runs_org_week_uidx" ON "ai_tuneup_runs" ("organization_id","week_start");

CREATE TABLE IF NOT EXISTS "ai_tuneup_tasks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "run_id" uuid NOT NULL REFERENCES "ai_tuneup_runs"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "key" varchar(40) NOT NULL,
  "kind" varchar(10) NOT NULL,                -- always_on | rotating
  "position" smallint NOT NULL,
  "status" varchar(16) NOT NULL DEFAULT 'pending', -- pending | in_progress | done | skipped | nothing_to_do
  "findings" jsonb NOT NULL DEFAULT '{}'::jsonb,   -- {computedAt, severity, nothingToDo, summary[], items[], numbers{}, progress?}
  "decision" jsonb,                           -- {choiceKey, note, items[{id, choiceKey}], byUserId, via: 'web'|'mcp', at}
  "result" jsonb,                             -- {summary (agent/user free text), mcpCalls[] (server-filled), at}
  "run_started_at" timestamptz,               -- set by run_ai_tuneup_task; window start for mcpCalls
  "done_by" varchar(8),                       -- user | agent | system
  "done_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "ai_tuneup_tasks_run_key_uidx" ON "ai_tuneup_tasks" ("run_id","key");
CREATE INDEX IF NOT EXISTS "ai_tuneup_tasks_org_created_idx" ON "ai_tuneup_tasks" ("organization_id","created_at" DESC);

-- [R2-fix] explicit owner label on AI mistakes, separate from status (wont_fix keeps meaning "real, not fixing")
ALTER TABLE "ai_mistakes" ADD COLUMN IF NOT EXISTS "review_verdict" varchar(16);   -- confirmed | false_positive | unsure
ALTER TABLE "ai_mistakes" ADD COLUMN IF NOT EXISTS "reviewed_at" timestamptz;
ALTER TABLE "ai_mistakes" ADD COLUMN IF NOT EXISTS "reviewed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "ai_mistakes_org_reviewed_idx" ON "ai_mistakes" ("organization_id","reviewed_at") WHERE "reviewed_at" IS NOT NULL;

-- [R2-fix] notifications.type is a pgEnum (schema/notifications.ts:13), same pattern as 0117
ALTER TYPE "notification_type" ADD VALUE IF NOT EXISTS 'ai_tuneup_due';
```

Schema: `aiMistakes` gets `reviewVerdict: varchar('review_verdict',{length:16}).$type<AiMistakeReviewVerdict>()`, `reviewedAt`, `reviewedBy`; `export type AiMistakeReviewVerdict = 'confirmed' | 'false_positive' | 'unsure'`. `AiMistakeStatus` is unchanged. `notificationTypeEnum` array and `createNotification` type union get `'ai_tuneup_due'`.

`ai-mistakes.service.ts` gets `review(orgId, id, verdict, userId)`: sets `reviewVerdict`, `reviewedAt = now()`, `reviewedBy`; `confirmed` on a `needs_review` row also moves status to `open`; `false_positive` leaves status untouched (R5 decides later whether false positives get their own status). `update_ai_mistake` MCP tool and `PATCH /ai/mistakes/:id` accept the new `reviewVerdict` field (DTO optional, `definedOnly`). **Nothing reads `wont_fix` as a label anywhere in this feature.**

Settings live in `organizations.settings.aiTuneup` (jsonb, `COALESCE(settings,'{}') || {aiTuneup: next}` merge like `assistant-watch.service.ts`, patch filtered with `definedOnly()`):

```ts
interface AiTuneupSettings {
  enabled: boolean;              // default true
  weekday: 1|2|3|4|5|6|7;        // ISO, default 1
  hour: number;                  // 0-23 org tz, default 9
  recipients: 'owners_admins' | string[];  // default owners_admins; explicit list = replace, never merge
  whatsapp: boolean;             // default false; default agent-notifier instance
  notifierInstanceId?: string | null;
  reminder: boolean;             // default true: ping again 3 days later if < half the cards are done
  anchorWeekStart?: string;      // ISO date of the org's first run; rotation = weeks since anchor mod 4
}
```

## 2. Rotation + task catalogue

`ai-tuneup.rotation.util.ts`: `weekStartFor(now, tz)` (Monday 00:00 org tz via `zonedParts`/`zonedDayStart`), `weekNoFor(weekStart, anchorWeekStart)` = `(weeksBetween % 4) + 1`, first run always week 1. `AI_TUNEUP_WEEKS = {1:'Money & cache', 2:'Mistakes & judge', 3:'Conversations', 4:'Segments, pipeline, calls'}`.

`ai-tuneup.catalogue.ts` exports `AI_TUNEUP_CATALOGUE: TuneupTaskDef[]`:

```ts
interface TuneupToolRef { name: string; costly?: boolean; write?: boolean; }   // [R2-fix] costly = spends the org's AI budget
interface TuneupTaskDef {
  key: string;
  kind: 'always_on' | 'rotating';
  week: 0 | 1 | 2 | 3 | 4;                    // 0 = every week
  position: number;
  estimatedMinutes: number;                   // [R2-fix] printed on the card; sum per week ≤ 30
  title: string; why: string;                 // English for MCP; web renders i18n by key
  ownerPart: { questionKey: string; choices: Array<{ key: string; label: string }>; perItem?: boolean; maxItems?: number } | null;
  mcpTools: TuneupToolRef[];                  // the only tools the agent may call for this task
  autoCloseWhen: string;
  check: (ctx: TuneupCheckContext) => Promise<TuneupFindings>;   // SQL only, never LLM, never ai_usage_logs.metadata
  nightly?: boolean;                          // [R2-fix] true = computed only by the scheduler, never on page open
}
interface TuneupFindings {
  computedAt: string; severity: 'ok'|'watch'|'act'; nothingToDo: boolean;
  summary: string[]; numbers: Record<string, number|null>; items: Array<Record<string, unknown>>;
  progress?: { done: number; target: number };   // label_mistakes, gold transcripts
}
```

Choice identifiers are stable keys (`keep`, `soften`, `off`, `confirmed`, `false_positive`, `unsure`, `resume_ai`, `assign`, `approve`, `reject`, `leave`, `undo`, `watch_more`, `add_ignore_word`, `set_cap`, `extend`, `switch_off`, `fill`, `trim`, `cut_attempts`, `lengthen`, `require_exit`, `raise_confidence`); the web shows `webTuneup.task.<key>.choice.<choiceKey>`, PATCH /decision and `decide_ai_tuneup_task` validate against the task's choice keys **[R2-fix]**.

`TuneupCheckContext`: `orgId`, `tz`, `weekStart`, `db`, injected services (`AiCoreService.getMonitoringStats`, `AiMistakesService`, `AiRulesService`, `RuleReplayService`, `RuleWatchService`, `StageProgressionService`, `FollowupsMonitorService`, `EscalationsService`, `LeadsService`, `TemplateOffersService`, `McpOrchestrationService.status`, `RecordingsReportService`, nurture segment service). Every check is org-scoped, ≤ 28 days, bounded `LIMIT`.

### 2.1 Always-on tasks (every week, positions 1–3) **[R2-fix: split from the rotation]**

| key | title | est. min | automated check | owner part | MCP tools |
|---|---|---|---|---|---|
| `label_mistakes` | Label 15 AI mistakes | 10 | Pick 15 `ai_mistakes` with `review_verdict IS NULL`, created last 14d, priority order: (1) clusters matching the promise/identity regex (`pakka|dealer price|special price|confirm ho gaya|guarantee|not a bot|insaan`) and, after R6, clusters `code:human_claim`, `price:below-floor`, `promise:*`; (2) the biggest spiking cluster (`recent ≥ 5 and ≥ 2× previous`, 7d); (3) `status=needs_review` (agent takeovers); (4) `source=validate_block`; max 3 per `cluster_key`. Each item: AI reply text + the customer line it answered (two `messages` rows by `message_id`), description, cluster; "open 6 messages" is a link / `get_messages` on demand, not preloaded. `progress = {done: COUNT(reviewed_at in this week), target: 15}`. Never `nothingToDo` while unlabelled rows exist in 14d; `nothingToDo` when 0 unlabelled. `numbers.judgePrecision[]` = per `cluster_key` `(false_positive count) / (reviewed count)` over all labels to date (read-only here, decided in week 2). | Per item (perItem, maxItems 15): **Confirmed / Not a mistake / Unsure** → `aiMistakes.review(verdict)`. The card and the agent accept partial progress; the task is `done` when progress reaches 15 or the owner marks done. | `list_ai_mistakes`, `get_messages`, `update_ai_mistake` (write, field `reviewVerdict`) |
| `pending_rule_reviews` | Rule proposals & watches | 5 | Pending `ai_learning_reviews` count + oldest age; latest replay per review (`fail_fixed/fail_total`, `guard_regressed/guard_total`), stuck `running` > 1h; `ai_rule_watches` with verdict `not_working`/`regressed` last 28d, plus `watching` rows past `check_7d_at`. Until R7 lands findings carry `replayCalibrated:false` and the guide says to present replay numbers as "not yet trustworthy". `nothingToDo` if 0 pending and 0 flagged watches. | Per item (maxItems 5): proposals **Approve / Reject / Leave**; regressed watches **Undo / Keep and watch 14 more days**. Agent summarises each proposal in 3 lines; replay only on an explicit yes with cost quoted first. | `list_ai_rule_reviews`, `get_rule_replay`, `list_rule_watches`, `check_rule_watch`, `run_rule_replay` (**costly**), `approve_ai_rule_review` (write), `reject_ai_rule_review` (write), `rollback_ai_rule_review` (write) |
| `provider_errors` | Provider failures & chats waiting on AI | 3 | `leads.listAiProviderWaiting` count + oldest age; `getMonitoringStats` error count by provider (its existing cached aggregation; no new usage-log scan); spend-cap paused flag (`getSpendCapRedisKey` + `aiSettings`). `nothingToDo` if 0 waiting, 0 errors, not paused. | **Resume the N waiting chats now?** (agent confirms the last hour had successful calls via `get_ai_monitoring` first). | `list_ai_provider_waiting`, `get_ai_monitoring`, `resume_ai_provider_waiting` (write), `update_ai_orchestration_settings` (write, only `resumeAfterSpendCap`) |

### 2.2 Rotating tasks (3 per week, positions 4–6)

**Week 1 — Money & cache**

| key | title | est. min | automated check | owner part | MCP tools |
|---|---|---|---|---|---|
| `money_and_cache` | Spend, pace, cache & cost per reply | 5 | **[R2-fix merged + nightly]** From the nightly health snapshot (§2.5): 7d spend vs previous 7d (`SUM(cost_estimate::numeric)`), month projection vs `dailySpendCapUsd × days` (and `monthlySpendCapUsd` after R4); spike day (> 2× 7d median) with its top `operation_type`; cache hit % `SUM(cached_tokens)/SUM(prompt_tokens)` on `general_chat` 7d vs prior; cost per AI reply by `model` (denominator `COUNT(DISTINCT turn_id)` after R2; before R2 "approx" = outbound messages with `metadata->'decisionTrace'` counted once nightly); after R2 also distinct `tools_hash` per day and cache-write share from `cache_created_tokens`. `act` if no cap or projection > cap; `watch` if cache hit dropped > 10 pts or cost/reply > +25%; `nothingToDo` if cap set, projection ≤ 85%, cache ≥ 60% and not down > 10 pts, cost/reply within ±15%. | **Set the daily cap to X?** (`set_cap` with one number, agent proposes 1.2 × 7d average) — only when no cap / over pace. A cache-hit drop or cost rise is **reported, not decided**: the card says "engineering signal — see roadmap R1/R3" and the agent lists the drivers (prompt tokens, rounds, model change) read-only. | `get_ai_monitoring`, `get_ai_spend_cap`, `get_ai_model_settings`, `list_ai_models`, `update_ai_orchestration_settings` (write, only `dailySpendCapUsd`) |
| `offers_and_models` | Housekeeping: offers, models, setup issues | 5 | Active `template_offers` with `validUntil` past or within 7d; `serviceModels` entries in `MODEL_SUNSET` or missing from `list_ai_models`; `McpOrchestrationService.status()` high-severity items. `nothingToDo` if none. | Per offer: **Extend / Switch off**. Models and status issues are information. | `list_template_offers`, `update_template_offer` (write), `get_ai_model_settings`, `get_ai_orchestration_status` |
| `catalogue_gaps` | Catalogue & knowledge gaps the bot hit | 5 | `get_missing_demand_report` (28d); products asked ≥ 3 times with no price; `list_products_missing_media` count; categories in `[CATEGORY PRICE RANGES]` asked about with no range. `nothingToDo` if all zero. | **Which one gap do we fill this week?** (single pick; agent does the edit with the owner's numbers). | `get_missing_demand_report`, `list_products_missing_media`, `search_products`, `update_product` (write), `update_category` (write), `ignore_missing_demand` (write) |

**Week 2 — Mistakes & judge**

| key | title | est. min | automated check | owner part | MCP tools |
|---|---|---|---|---|---|
| `judge_precision` | Validator false blocks per rule | 5 | **[R2-fix]** `ai_mistakes source='validate_block'` grouped by `cluster_key` over all rows with `reviewed_at IS NOT NULL` (labels accumulate weekly now): false-block rate = `COUNT(review_verdict='false_positive') / COUNT(reviewed)`; flag `≥ 5 reviewed and ≥ 40% false`. R5's `judge:false_block:*` clusters slot in unchanged. `nothingToDo` if no flagged rule; `watch` with "not enough labels yet (n/5)" otherwise. | Per flagged rule (maxItems 3): **Keep / Soften wording (agent drafts one line) / Switch off**. | `get_ai_mistake_clusters`, `get_ai_rule`, `check_rule_conflicts` (**costly**, embedding similarity), `update_ai_behavior_rule` (write) |
| `new_mistake_cluster` | Biggest new mistake cluster | 5 | `aiMistakes.clusters(7d)`: `recent ≥ 5`, `recent ≥ 2× previous`, no linked review, and (new) at least 3 `confirmed` labels inside it from `label_mistakes`. `nothingToDo` if none. | **Draft a rule proposal for this cluster?** (lands in pending reviews, not live). | `get_ai_mistake_clusters`, `list_ai_mistakes`, `get_messages`, `check_rule_conflicts` (**costly**), `create_ai_rule_review` (write) |
| `prompt_hygiene` | Rule set size & conflicting rules | 3 | **[R2-fix narrowed]** `list_ai_behavior_rules`: count and total characters of always-on rules vs `maxCoreRules` (rule-improvement settings); `check_rule_conflicts` pairs. No "unused rules" list: `rulesApplied` is not recorded in any decision trace today; when it lands (R2 follow-up) "not triggered in 28d" is shown as information with the rule's trigger text, never as a switch-off list. `nothingToDo` if under the cap and 0 conflict pairs. | Per conflict pair (maxItems 2): **Merge these two / Keep both**. | `list_ai_behavior_rules`, `check_rule_conflicts` (**costly**), `update_ai_behavior_rule` (write) |

**Week 3 — Conversations**

| key | title | est. min | automated check | owner part | MCP tools |
|---|---|---|---|---|---|
| `handoff_health` | Escalations, paused chats & noise | 5 | `escalations.getSummary(7d)` (opened, no human reply, first-reply p50, AI-takeover share); conversations `paused_by_human/system` > 48h with no outbound human message (one SQL over `conversations`+`messages`, LIMIT 50); **folded in** paused-chat reply tasks of the last 7d with the share closed < 10 min without action (noise) and top 10 trigger tokens not in `get_paused_reply_ignore_words` and not product names. `nothingToDo` if 0 stale chats, no-reply share < 20%, noise < 20%. | One typed checklist (maxItems 15): stale chat rows **Resume AI / Assign**; suggested-word rows **Add as ignore word**. | `get_escalation_summary`, `list_escalations`, `get_task_facets`, `get_paused_reply_ignore_words`, `assign_escalation` (write), `renotify_escalation_agent` (write), `resume_ai` (write), `update_paused_reply_ignore_words` (write) |
| `language_register` | Reply language & script | 5 | Over AI replies last 7d: script mismatch (language ∈ {hinglish, english} with Devanagari `[ऀ-ॿ]`, or hindi with none); register defection (hinglish replies with ≥ 6 Latin words and zero marker hits). **[R2-fix]** Language comes from R2's `ai_usage_logs.language` scalar (or `messages.metadata->'decisionTrace'->>'language'` only in the nightly job); the marker test uses `HINGLISH_MARKER_WORDS` exported from `resolve-reply-language.util.ts`, with the JS regex and a Postgres `~*` pattern using `\m…\M` both built from that array and a parity spec. `nothingToDo` if mismatch < 1% and defection < 10%. | **Approve this one example exchange for {language}?** — **[R2-fix]** 1 scrubbed example per language per week (3 items max, rotating through languages the org uses), from human-agent replies on leads that reached Visit/Qualified, scrubbed with the `findInternalLeak` helpers. Yes → `replyExamples` via `update_ai_orchestration_settings` after R8; before R8 a tagged rule "Reply language examples" via `create_ai_behavior_rule`. | `search_conversations`, `get_messages`, `update_ai_orchestration_settings` (write) / `create_ai_behavior_rule` (write) |
| `followup_effect` | Follow-ups: effect & don't-disturb | 5 | `followupsMonitor.getSummary` + one SQL on `followups`/`messages`: reply within 48h per attempt number; STOP/opt-outs; sends outside `scheduleHours` or inside `agentContactPauseHours`; DoubleTick fallbacks sent. `nothingToDo` if attempt-3+ reply rate ≥ 3% and 0 breaches. | **Cut maxAttempts to N / Lengthen the ladder to X hours / Keep** — only when attempt-3+ reply rate < 3%. | `get_followup_monitor`, `get_followup_campaign_settings`, `list_followup_fallbacks`, `update_followup_campaign_settings` (write) |

**Week 4 — Segments, pipeline, calls**

| key | title | est. min | automated check | owner part | MCP tools |
|---|---|---|---|---|---|
| `segment_accuracy` | Customer types vs staff corrections | 5 | **[R2-fix]** `lead_activities type='lead_type_change'` last 28d keyed on `metadata.source`: AI sets = `source='ai_classifier'` only (one-line additive change in `leads.service.ts` ~4039/5609 writes `source: 'ai_classifier' | 'user' | 'import' | 'routing' | 'mcp'`; rows without source are excluded, not assumed AI); a human change on the same lead within 14d = correction; rate per from→to pair, top 2 pairs with 3 lead ids each; unsegmented active leads. `nothingToDo` if correction rate < 10% and unsegmented < 5% of active. | **Approve this distinguishing line / example quotes for the top pair?** (agent drafts from the corrected chats; `distinguishesFrom`/`exampleQuotes` once R9 adds them, else the type's `description`). | `list_nurture_segments`, `search_leads`, `get_lead`, `get_messages`, `update_customer_type` (write) |
| `stage_rule_reverts` | Auto stage moves that got reverted | 5 | `progression.progressionStats` + `lead_activities type='stage_change'` with `metadata.source='auto_progression'` followed by a manual move back within 7d → revert % per rule; flag > 25% with n ≥ 10. `nothingToDo` if none flagged. | Per flagged rule (maxItems 3): **Require exit criteria / Raise min confidence / Switch off**. | `get_stage_progression_stats`, `list_stage_progression_rules`, `update_stage_progression_rule` (write), `disable_stage_progression_rule` (write) |
| `call_transcripts_check` | Call transcript spot check | 5 | `recordingsReport.report(7d)`: transcribed count, STT cost (transcription usage rows), Devanagari share > 20%, no speaker labels, recordings < 12 s transcribed. Picks **1** call ≥ 60 s from a hot stage not yet human-corrected. **[R2-fix]** `nothingToDo` when the org has 0 recordings in 28d or transcription is off; otherwise `progress = {done: human-corrected transcripts to date, target: 30}` is a counter, the task closes each week after the one correction (or skip). | **Correct this one transcript** (agent shows it; owner replies with fixes; `save_call_transcript`, which marks the recording as human-corrected). | `get_call_recordings_report`, `list_call_recordings`, `get_call_recording`, `save_call_transcript` (write) |

Dropped as standalone cards (folded, not lost): `cost_pace`, `cache_health`, `cost_per_reply` → `money_and_cache`; `rule_watch_results` → `pending_rule_reviews`; `promises_and_identity` → `label_mistakes` selection priority (the Real/Fine verdict is the same `review_verdict`); `paused_reply_noise` → `handoff_health`.

### 2.5 Health strip + nightly compute **[R2-fix]**

`ai-tuneup-health.service.ts` `compute(orgId)` → 7 tiles `{key, value, previous, unit, direction, status}` over 7d vs previous 7d: AI spend + pace, cost per AI reply, cache hit %, mistakes / 1,000 replies, validator blocked %, follow-ups sent / replied-48h % + overdue, waiting on humans (paused > 48h + provider waiting). Spend/cost/cache numbers come from `getMonitoringStats` (already cached) and **one** grouped query per org over `ai_usage_logs` scalar columns using the R2 composite index, run **only by the scheduler** at night (03:00 org time, Redis lock `ai:tuneup:nightly`, per org, `LIMIT`ed, 200 ms sleep between orgs). Results are written to `ai_tuneup_runs.health` + `health_computed_at` and to `findings` of `nightly: true` tasks (`money_and_cache`, `language_register`). Page open, `get_ai_tuneup` and `run_ai_tuneup_task` **never** run these aggregations; they read the snapshot and show "computed {n} hours ago". The other tiles (mistakes, follow-ups, waiting) are cheap indexed counts and run live under `swrCache` (fresh 600 s, max age 24 h). `getMonitoringStats` stays the only live usage-log aggregation.

## 3. Services (`backend/src/modules/ai/tuneup/`, registered in `AiModule`)

- `ai-tuneup.service.ts`
  - `ensureCurrentRun(orgId)` **[R2-fix]**: one transaction: upsert run `ON CONFLICT (organization_id, week_start) DO NOTHING`, then insert the 6 task rows `ON CONFLICT (run_id, key) DO NOTHING`, then `SELECT` the run + tasks back. Idempotent under concurrent page open / scheduler / MCP.
  - `getCurrent(orgId, actor, { refresh? })`: ensure run; for non-nightly tasks run `check()` when `findings.computedAt` older than 10 min (or `refresh`); auto `status='nothing_to_do', done_by='system'` when `nothingToDo` and pending; returns `{ run, weekNo, weekLabel, weekStart, weekEnd, health, healthComputedAt, tasks[], carryOver[], guide, prompt, mcpConnected, canAct }` where `canAct` = owner/admin (§10).
  - `preview(orgId, weekNo)`: catalogue shape for another week, no checks, not persisted.
  - `refreshTask(orgId, key, actor)`: re-run non-nightly check, set `in_progress`, `run_started_at = now()` and `agent_runs += 1` when actor is MCP; returns findings, `mcpTools` (with `costly`/`write` flags), `ownerPart`, `steps[]`, and **`spendCapHeadroom`** `{dailyCapUsd, spentTodayUsd, remainingUsd}` from `getSpendCapRedisKey` + `aiSettings` **[R2-fix]**.
  - `decide(orgId, key, decision, actor)`: validates `choiceKey` (and per-item keys) against the catalogue; stores `decision` with `via`; status stays `in_progress`. Owner/admin only.
  - `complete(orgId, key, { summary }, actor)` **[R2-fix]**: if the task's `ownerPart` is not null and `decision` is null → `BadRequestException('Record the owner's decision first (decide_ai_tuneup_task)')` (readable error the agent relays). `result.mcpCalls` is **server-filled** from `mcp_audit_logs` (`api_key_id = actor.apiKeyId AND created_at >= run_started_at`, distinct `tool_name` + counts) when actor is MCP, or `[]` for web; the agent's `summary` is stored as free text only. Sets `done`, `done_by`; closes the run when every task is done/skipped/nothing_to_do.
  - `skip(orgId, key, reason, actor)`: owner/admin only.
  - `history(orgId, weeks = 8)`.
  - `getSettings / updateSettings(orgId, actor, patch)`: owner/admin, `definedOnly`, `recipients` replace.
  - Role check helper `assertCanAct(actor)`: role owner/admin, with the super-admin "View tenant" fallback to owner (memory rule: requester-membership lookups fall back to owner).
- `ai-tuneup-health.service.ts`, `ai-tuneup.catalogue.ts`, `ai-tuneup.rotation.util.ts` (§2).
- `ai-tuneup-scheduler.service.ts`: `OnModuleInit`, `setInterval` 10 min, `unref()`, off when `DISABLE_BACKGROUND_WORKERS=true` or `NODE_ENV=test`; Redis lock `ai:tuneup:lock`. Per org with `enabled !== false`: (a) nightly compute window → §2.5; (b) past `weekday hour` and `notified_at IS NULL` → `ensureCurrentRun` + notify; (c) `reminder` and 3 days later < 50% done and `reminded_at IS NULL` → remind.
- Notifications: `createNotification(orgId, userId, 'AI Tune-up week N is ready', '<k> checks passed, <m> need your decision', 'ai_tuneup_due', { href: '/dashboard/ai-tuneup', weekNo })` to owners + admins (or configured ids). WhatsApp when `whatsapp=true`: instance resolved like `task-engine-notifier.service.ts` L235–260, one English text per recipient with a verified phone: "AI Tune-up week N (Money & cache) is ready: 3 checks passed, 2 need your decision. Open: {APP_URL}/dashboard/ai-tuneup".

## 4. Endpoints

`@Controller('ai/tuneup')`, `JwtAuthGuard`:

- `GET /ai/tuneup` (`?refresh=1`, `?week=1..4`), `GET /ai/tuneup/history`, `GET /ai/tuneup/prompt` → permission `MANAGE_WORKFLOWS` (managers may read) **[R2-fix]**.
- `POST /tasks/:key/refresh`, `PATCH /tasks/:key/decision` `{ choiceKey, note?, items?: [{id, choiceKey}] }`, `POST /tasks/:key/complete` `{ summary }`, `POST /tasks/:key/skip` `{ reason }`, `GET/PUT /settings` → `MANAGE_WORKFLOWS` + `assertCanAct` (owner/admin) in the service.

Every controller method calls `this.tuneup.<method>(`; the MCP executor calls the same methods so `scripts/mcp-coverage-audit.py` reports COVERED.

## 5. MCP tools (declared in `mcp-coverage.tools.ts`, dispatched in `mcp-coverage.executor.ts`)

| tool | scope / check | args | returns |
|---|---|---|---|
| `get_ai_tuneup` | `ai.read` / MANAGE_WORKFLOWS | `{ week?, refresh? }` | `getCurrent` payload incl. `guide`, `canAct`, `healthComputedAt`. Description: "Call this FIRST when asked to run the weekly AI Tune-up. Returns the health strip, this week's tasks with computed findings, the exact MCP tools each task allows (with costly/write flags), the one decision to ask the owner, and the guide." |
| `run_ai_tuneup_task` | `ai.write` + owner/admin | `{ taskKey }` | findings, `steps[]`, `ownerPart`, `mcpTools`, `spendCapHeadroom`. Description ends: "Owner/admin only; managers get a readable error." |
| `decide_ai_tuneup_task` | `ai.write` + owner/admin | `{ taskKey, choiceKey, note?, items? }` | stored decision. |
| `complete_ai_tuneup_task` | `ai.write` + owner/admin | `{ taskKey, summary }` | done; refuses when a decision is required and missing; `mcpCalls` filled from the server audit log. |
| `skip_ai_tuneup_task` | `ai.write` + owner/admin | `{ taskKey, reason }` | skipped. |
| `list_ai_tuneup_history` | `ai.read` | `{ weeks? }` | runs with done counts + health snapshots. |
| `get_ai_tuneup_settings` / `update_ai_tuneup_settings` | `settings.read` / `settings.write` + owner/admin | §1 fields | settings. |

`get_ai_tuneup` is added to `list_capabilities` under "AI quality". Tool descriptions state: never call a write tool outside the task's `mcpTools` without the owner's explicit yes in chat; never call a `costly` tool without quoting the expected cost and headroom first.

## 6. Orchestration-guide section (`AI_TUNEUP_GUIDE`)

Added to `ai-orchestration-guide.ts` as `OrchestrationSettingDoc` area "AI Tune-up" (`dashboardTab: 'Automation → AI Tune-up'`, read tools `get_ai_tuneup`, `list_ai_tuneup_history`, `get_ai_tuneup_settings`; write tools `run_ai_tuneup_task`, `decide_ai_tuneup_task`, `complete_ai_tuneup_task`, `skip_ai_tuneup_task`, `update_ai_tuneup_settings`) and embedded verbatim in every `get_ai_tuneup` response:

```
AI TUNE-UP — weekly care of the AI sales assistant. You are the agent running it.

1. Call get_ai_tuneup first. Read weekNo, the health strip and the tasks. Say in 3 lines what the strip shows (spend pace, cost per reply, mistakes/1,000) versus last week. Do not re-explain the page.
2. Work the tasks in order (3 always-on, then 3 for this week's theme). For each task with status pending or in_progress:
   a. Call run_ai_tuneup_task(taskKey). It returns findings computed from the database (never guess numbers), steps, the allowed mcpTools with costly/write flags, and spendCapHeadroom.
   b. Use ONLY the tools in mcpTools. Read tools marked neither costly nor write are free to call. A tool marked costly spends the org's AI budget: before calling it say what it will do and the expected cost against spendCapHeadroom, and wait for a yes. A tool marked write needs the owner's decision recorded first.
   c. If ownerPart is set, show the findings in at most 5 lines, ask the owner that ONE question with the choices (per item when perItem is true, never more than maxItems items), and wait. Record the answer with decide_ai_tuneup_task (choiceKey, items). Then make one write call per approved item. Then call complete_ai_tuneup_task with a one-line summary; the server records which tools you called, you do not list them.
   d. If ownerPart is null: do the read-only steps, report in 3 lines, complete the task. If the owner says skip, call skip_ai_tuneup_task with their reason.
   e. Tasks already nothing_to_do or done: one line each, do not redo.
   f. label_mistakes: show each item as "customer said … / AI replied …" and take Confirmed / Not a mistake / Unsure; stop at 15 or when the owner stops; partial progress is fine.
3. Always: never change models, API keys, caps, rules, stage rules, follow-up settings or customer types without an explicit yes in this chat; one question at a time; if a tool fails, say so and move on; the app's text is English, your chat with the owner may be Hinglish. If run_ai_tuneup_task returns a permission error, tell the owner that only an owner or admin can run the Tune-up.
4. End with at most 10 lines: what changed (tool + object), what the owner still has to decide, the next Tune-up date. Then call get_ai_tuneup once more and confirm every task is done, skipped or nothing_to_do.
Themes: 1 Money & cache · 2 Mistakes & judge · 3 Conversations · 4 Segments, pipeline, calls. Every week: label 15 mistakes, decide rule proposals, clear provider errors.
```

`AI_ORCHESTRATION_SETUP_ORDER` gets the line "Every week: run the AI Tune-up (get_ai_tuneup)."

## 7. Copy-prompt text (`GET /ai/tuneup/prompt`, shown on the card)

```
Run this week's VentaIQ AI Tune-up for {orgName} (week {N} of 4: {weekLabel}).
Start by calling the VentaIQ MCP tool get_ai_tuneup and follow the guide it returns. For every pending task call run_ai_tuneup_task, use only the MCP tools it lists, tell me before any tool it marks costly, and where it asks for my decision ask me one question here and wait. Do not change any AI setting, rule, model, cap or customer type without my yes. Record my answers with decide_ai_tuneup_task, then complete_ai_tuneup_task. Finish with a short summary of what changed and what I still need to decide.
```

If the org has no MCP key with `lastUsedAt` in 30 days (`mcp-admin.controller.ts` `connected` logic), the card shows "Connect Claude or ChatGPT first" linking to Settings → Live Connect / MCP.

## 8. Web page, card + i18n

- Route `frontend/src/app/dashboard/ai-tuneup/page.tsx`; `/dashboard/ai-tuneup` added to `AUTOMATION_PREFIXES` in `nav-sections.ts`. Managers see read-only cards (`canAct=false` hides decision controls, Done/Skip, settings card; shows "Ask an owner or admin to decide").
- Components `frontend/src/components/ai-tuneup/`: `TuneupHeader` (week N of 4, dates, progress ring, preview other weeks, Refresh, "health computed {n}h ago"), `HealthStrip` (7 tiles with deltas and definitions), `CopyPromptCard`, `TuneupTaskCard` (always-on / theme chip, `estimatedMinutes`, severity, summary bullets, items table max 15 with open links, `progress` bar for label_mistakes and gold transcripts, decision control from `ownerPart.choices` by `choiceKey` — radio, or per-row segmented when `perItem` — PATCHing `/decision`, Done / Skip, result line "Done by agent · 3 tool calls (from audit log)"), `TuneupSettingsCard`, `TuneupHistory`.
- `label_mistakes` card rows: customer line + AI reply, verdict segmented control, "open 6 messages" expands via `/ai/mistakes/:id/context` (existing messages endpoint). Saves one `PATCH /ai/mistakes/:id { reviewVerdict }` per row.
- `AiTuneupBanner.tsx` on the AI Orchestration page above the tabs; link from the ai-mistakes tab header ("Label this week's 15 in AI Tune-up").
- i18n `frontend/src/i18n/app/webTuneup.ts` (`m({...})`, registered in `index.ts`), `{english, hinglish, hindi}`: page title/intro, 4 week labels, 7×2 tiles, 15×2 task title/why, 15 questions, every `choice.<key>`, status labels, buttons, settings labels (8) + toasts, banner, history, "computed n hours ago", "owner/admin only". **[R2-fix]** `ai-tuneup.catalogue.spec.ts` imports `webTuneup` and asserts that every catalogue key has `title`, `why`, `question` (when ownerPart) and `choice.<k>` for every choice key, and that no `webTuneup.task.*` key is orphaned. Run `node scripts/export-te-messages.mjs`.
- Mobile: not in scope; notification deep-links to the web page.

## 9. Notifications + settings (recap)

In-app `ai_tuneup_due` (enum value added by migration) to owners/admins or configured ids at `weekday/hour`; optional WhatsApp; optional reminder at +3 days when < 50% done; all off when `enabled=false`. Every field on the web settings card, on `get/update_ai_tuneup_settings`, i18n'd.

## 10. Permissions **[R2-fix]**

- Read (page, `GET /ai/tuneup*`, `get_ai_tuneup`, `list_ai_tuneup_history`): `Permission.MANAGE_WORKFLOWS` — held by admin **and manager** (`permissions.ts` lines 37 and 54), so managers can see the week.
- Act (`refresh`, `decision`, `complete`, `skip`, `run/decide/complete/skip_ai_tuneup_task`, settings): `MANAGE_WORKFLOWS` **and** `assertCanAct` = membership role owner/admin, super-admin "View tenant" falls back to owner. A manager gets `ForbiddenException('Only an owner or admin can run the AI Tune-up')`, surfaced readable on web and relayed by the agent. The downstream write tools the agent would call (spend cap, rule approval, resume waiting, follow-up settings) keep their own permission checks; the Tune-up never widens them.
- Checks use org-wide data (org-level care routine).

## 11. Tests

- `ai-tuneup.rotation.util.spec.ts`: week start in Asia/Kolkata around Sunday/Monday midnight; `weekNoFor` across a year boundary.
- `ai-tuneup.catalogue.spec.ts`: every `check()` returns `TuneupFindings` with a stubbed db; boundaries (cache 60%, pace 85%, revert 25%, judge 40% / n≥5, noise 20%); **every `mcpTools[].name` exists in the MCP catalogue AND is declared in the module the task claims** (`mcp-coverage.tools.ts` / `mcp-orchestration.tools.ts` / upload tools — import the tool arrays and assert membership per expected module) **[R2-fix]**; every task's `estimatedMinutes` sum per week ≤ 30; i18n completeness (§8); no check function references `metadata` on `ai_usage_logs` (static assertion on the SQL strings).
- `resolve-reply-language.util.spec.ts` **[R2-fix]**: 20 fixture replies through the JS regex and the Postgres pattern (run via the local DB in the pg spec with `LC_ALL=C`) give identical hit sets.
- `ai-tuneup.service.spec.ts`: `ensureCurrentRun` idempotent under two concurrent calls (one run, 6 tasks); auto `nothing_to_do`; `complete` refuses without decision when `ownerPart` set; `complete` fills `mcpCalls` from a stubbed audit query, ignores agent-supplied lists; manager forbidden on act, allowed on read; super-admin fallback; `updateSettings` keeps unset fields.
- `ai-mistakes.service.spec.ts` addition: `review()` sets `review_verdict`/`reviewed_at`/`reviewed_by`, `confirmed` moves `needs_review`→`open`, status otherwise untouched; `wont_fix` rows never counted as labels.
- `ai-tuneup-scheduler.service.spec.ts`: notify once per org per week; reminder only when < 50% done; nightly compute runs once per org per night and writes `health_computed_at`; skipped under `DISABLE_BACKGROUND_WORKERS`.
- MCP: executor dispatch spec for the 8 tools; `python3 scripts/mcp-coverage-audit.py` green.
- Frontend: `webTuneup.*` key completeness; page renders with fixture payload for `canAct` true/false.
- Local run per CLAUDE.md (free memory first): `tsc --noEmit`, one compile, `DISABLE_BACKGROUND_WORKERS=true` backend, apply 0251 by hand on the local DB (including `ALTER TYPE`), owner + agent tokens from `scripts/dev/local-login.mjs`, open `/dashboard/ai-tuneup` as owner and as manager, `get_ai_tuneup` + `run_ai_tuneup_task` through the MCP route.

## 12. Cost **[R2-fix reworded]**

No model calls on page open, in `get_ai_tuneup`, in `run_ai_tuneup_task` or in the scheduler. Database cost: page open = one transaction (run + 6 task upserts) + cheap indexed counts under `swrCache`; the only `ai_usage_logs` aggregation outside `getMonitoringStats` runs once a night per org over scalar columns with the R2 composite index, never jsonb. Agent-driven tools marked `costly` (`run_rule_replay`, `check_rule_conflicts`, `create_ai_rule_review` drafting) spend the org's normal AI budget and count against its spend cap; the guide makes the agent quote the cost and `spendCapHeadroom` before calling them, so a $5-cap org cannot be surprised mid-week. The agent's own chat costs only the owner's Claude/ChatGPT subscription.

## 13. Build order (3–3.5 days)

Day 1: migration (tables, ai_mistakes label columns, enum value) + schema, `review()` on ai-mistakes service + DTO/MCP field, rotation util, service (ensure/getCurrent/decide/complete-with-audit/skip/settings, role check), catalogue always-on + week 1–2 checks, controller, MCP tools + guide + prompt, unit tests. Day 2: weeks 3–4 checks, `HINGLISH_MARKER_WORDS` export + parity spec, `lead_type_change` source tag, health service + nightly compute, scheduler + notifications, web page + components + banner + i18n + completeness spec, audit script, local check as owner and manager. Half day 3: polish, walkthrough on Stone eXpert (week 1), merge straight to master after tests pass (`[skip apk]`), after R2 is on master.

## Task catalogue

- W0 `label_mistakes` **Label 15 AI mistakes (every week)** — auto: 15 ai_mistakes with review_verdict IS NULL from the last 14d, priority: promise/identity regex clusters (R6 clusters later), biggest spiking cluster (recent >= 5 and >= 2x previous), needs_review takeovers, validate_block; max 3 per cluster. Each item = customer line + AI reply (two messages rows), description, cluster; 6-message context on demand. progress = reviewed_at this week / 15. numbers.judgePrecision per cluster from all labels to date (false_positive / reviewed). nothing_to_do only when 0 unlabelled rows. | owner: Per item (max 15, ~10 min): Confirmed / Not a mistake / Unsure -> ai_mistakes.review_verdict + reviewed_at + reviewed_by (never wont_fix). Partial progress accepted; done at 15 or when the owner stops. | tools: list_ai_mistakes, get_messages, update_ai_mistake
- W0 `pending_rule_reviews` **Rule proposals & watches (every week)** — auto: Pending ai_learning_reviews count + oldest age; latest replay per review (fail_fixed/fail_total, guard_regressed/guard_total), stuck running > 1h, replayCalibrated=false until R7; ai_rule_watches with verdict not_working / regressed last 28d plus watching rows past check_7d_at. nothing_to_do if 0 pending and 0 flagged watches. | owner: Per item (max 5): proposals Approve / Reject / Leave; regressed watches Undo / Keep and watch 14 more days. run_rule_replay is costly: agent quotes cost + spendCapHeadroom and waits for yes. | tools: list_ai_rule_reviews, get_rule_replay, list_rule_watches, check_rule_watch, run_rule_replay, approve_ai_rule_review, reject_ai_rule_review, rollback_ai_rule_review
- W0 `provider_errors` **Provider failures & chats waiting on AI (every week)** — auto: listAiProviderWaiting count + oldest age; provider error counts from getMonitoringStats (cached, no new usage-log scan); spend-cap paused flag via getSpendCapRedisKey + aiSettings. nothing_to_do if 0 waiting, 0 errors, not paused. | owner: Resume the N waiting chats now? (agent confirms the last hour had successful calls first). | tools: list_ai_provider_waiting, get_ai_monitoring, resume_ai_provider_waiting, update_ai_orchestration_settings
- W1 `money_and_cache` **Spend, pace, cache & cost per reply** — auto: Nightly snapshot only (never on page open; scalar columns only, R2 composite index): 7d spend vs previous (SUM(cost_estimate::numeric)), month projection vs dailySpendCapUsd x days (monthlySpendCapUsd after R4), spike day > 2x median with top operation_type; cache hit SUM(cached_tokens)/SUM(prompt_tokens) on general_chat 7d vs prior; cost per AI reply by model (COUNT(DISTINCT turn_id) after R2, approx before); after R2 distinct tools_hash per day and cache-write share from cache_created_tokens. act if no cap or projection > cap; watch if cache down > 10 pts or cost/reply > +25%; nothing_to_do if cap set, pace <= 85%, cache >= 60% and stable, cost/reply within +/-15%. | owner: Only when no cap / over pace: set the daily cap to X? (one number, 1.2 x 7d average). Cache drop or cost rise is reported as an engineering signal (R1/R3), no owner decision. | tools: get_ai_monitoring, get_ai_spend_cap, get_ai_model_settings, list_ai_models, update_ai_orchestration_settings
- W1 `offers_and_models` **Housekeeping: offers, models, setup issues** — auto: Active template offers with validUntil past or within 7d; serviceModels in MODEL_SUNSET or missing from list_ai_models; high-severity orchestration status items. nothing_to_do if none. | owner: Per offer: Extend / Switch off. Models and setup issues are information only. | tools: list_template_offers, update_template_offer, get_ai_model_settings, get_ai_orchestration_status
- W1 `catalogue_gaps` **Catalogue & knowledge gaps the bot hit** — auto: Missing-demand report 28d; products asked >= 3 times with no price; products missing media; categories asked about with no price range. nothing_to_do if all zero. | owner: Which one gap do we fill this week? (single pick; agent edits with the owner's numbers). | tools: get_missing_demand_report, list_products_missing_media, search_products, update_product, update_category, ignore_missing_demand
- W2 `judge_precision` **Validator false blocks per rule** — auto: validate_block mistakes grouped by cluster_key over all reviewed rows (reviewed_at not null, labels accumulate weekly): false-block rate = COUNT(review_verdict='false_positive') / COUNT(reviewed); flag >= 5 reviewed and >= 40% false (R5 judge:false_block clusters slot in). nothing_to_do if none flagged; watch with 'not enough labels yet (n/5)'. | owner: Per flagged rule (max 3): Keep / Soften wording (agent drafts one line) / Switch off. check_rule_conflicts is costly: quote first. | tools: get_ai_mistake_clusters, get_ai_rule, check_rule_conflicts, update_ai_behavior_rule
- W2 `new_mistake_cluster` **Biggest new mistake cluster** — auto: Clusters last 7d with recent >= 5, recent >= 2x previous, no linked review and >= 3 confirmed labels inside. nothing_to_do if none. | owner: Draft a rule proposal for this cluster? (lands in pending reviews, not live). | tools: get_ai_mistake_clusters, list_ai_mistakes, get_messages, check_rule_conflicts, create_ai_rule_review
- W2 `prompt_hygiene` **Rule set size & conflicting rules** — auto: Count and total characters of always-on rules vs maxCoreRules; conflict pairs from check_rule_conflicts. No 'unused rules' list (rulesApplied is not recorded today; when it lands, show 'not triggered in 28d' as information with trigger text, never as a switch-off list). nothing_to_do if under the cap and 0 conflicts. | owner: Per conflict pair (max 2): Merge these two / Keep both. | tools: list_ai_behavior_rules, check_rule_conflicts, update_ai_behavior_rule
- W3 `handoff_health` **Escalations, paused chats & noise** — auto: Escalation summary 7d (opened, no human reply, first-reply p50, AI-takeover share); chats paused > 48h with no human outbound (LIMIT 50); folded in: paused-chat reply tasks 7d and share closed < 10 min without action, top 10 trigger tokens not already ignore words and not product names. nothing_to_do if 0 stale chats, no-reply share < 20%, noise < 20%. | owner: One typed checklist (max 15 rows): stale chats Resume AI / Assign; suggested words Add as ignore word. | tools: get_escalation_summary, list_escalations, get_task_facets, get_paused_reply_ignore_words, assign_escalation, renotify_escalation_agent, resume_ai, update_paused_reply_ignore_words
- W3 `language_register` **Reply language & script** — auto: Nightly: AI replies 7d by language (R2 scalar column, or decisionTrace only in the nightly job): script mismatch (Devanagari in hinglish/english, none in hindi) and register defection (hinglish with >= 6 Latin words and zero marker hits) using HINGLISH_MARKER_WORDS exported from resolve-reply-language.util.ts, JS regex and Postgres ~* \m..\M pattern built from the same array with a parity spec. nothing_to_do if mismatch < 1% and defection < 10%. | owner: Approve this one scrubbed example exchange for {language}? (1 per language per week, max 3; writes replyExamples after R8, else a tagged behavior rule). | tools: search_conversations, get_messages, update_ai_orchestration_settings, create_ai_behavior_rule
- W3 `followup_effect` **Follow-ups: effect & don't-disturb** — auto: Follow-up monitor summary plus reply within 48h per attempt number, STOP/opt-outs, sends outside scheduleHours or inside agentContactPauseHours, DoubleTick fallbacks sent. nothing_to_do if attempt-3+ reply rate >= 3% and 0 breaches. | owner: Only when attempt-3+ reply rate < 3%: Cut maxAttempts to N / Lengthen the ladder to X hours / Keep. | tools: get_followup_monitor, get_followup_campaign_settings, list_followup_fallbacks, update_followup_campaign_settings
- W4 `segment_accuracy` **Customer types vs staff corrections** — auto: lead_type_change activities 28d keyed on metadata.source: AI sets = source='ai_classifier' only (leads.service writes source ai_classifier|user|import|routing|mcp; rows without source excluded), human change within 14d = correction; rate per from->to pair, top 2 pairs with 3 lead ids; unsegmented active leads. nothing_to_do if correction rate < 10% and unsegmented < 5%. | owner: Approve the drafted distinguishing line / example quotes for the top confusable pair? | tools: list_nurture_segments, search_leads, get_lead, get_messages, update_customer_type
- W4 `stage_rule_reverts` **Auto stage moves that got reverted** — auto: Progression stats plus auto_progression stage changes followed by a manual move back within 7d -> revert % per rule; flag > 25% with n >= 10. nothing_to_do if none flagged. | owner: Per flagged rule (max 3): Require exit criteria / Raise min confidence / Switch off. | tools: get_stage_progression_stats, list_stage_progression_rules, update_stage_progression_rule, disable_stage_progression_rule
- W4 `call_transcripts_check` **Call transcript spot check** — auto: Recordings report 7d: transcribed count, STT cost, Devanagari share > 20%, no speaker labels, recordings < 12 s transcribed; picks 1 call >= 60 s from a hot stage not human-corrected. nothing_to_do when 0 recordings in 28d or transcription off; otherwise progress counter = human-corrected transcripts / 30 (gold set), task closes weekly after the one correction. | owner: Correct this one transcript (agent shows it, owner replies with fixes, saved as human transcript). | tools: get_call_recordings_report, list_call_recordings, get_call_recording, save_call_transcript

## Files

- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/core/database/schema/ai_tuneup.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/core/database/schema/ai_training.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/core/database/schema/notifications.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/core/database/schema/index.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/core/database/migrations/0251_ai_tuneup.sql
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/tuneup/ai-tuneup.service.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/tuneup/ai-tuneup-health.service.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/tuneup/ai-tuneup.catalogue.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/tuneup/ai-tuneup.rotation.util.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/tuneup/ai-tuneup-scheduler.service.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/tuneup/ai-tuneup.controller.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/tuneup/ai-tuneup.dto.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/tuneup/ai-tuneup.rotation.util.spec.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/tuneup/ai-tuneup.catalogue.spec.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/tuneup/ai-tuneup.service.spec.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/tuneup/ai-tuneup-scheduler.service.spec.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/ai.module.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/services/ai-mistakes.service.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/services/ai-mistakes.service.spec.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/utils/resolve-reply-language.util.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/ai/utils/resolve-reply-language.util.spec.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/leads/leads.service.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/notifications/notifications.service.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/mcp/mcp-keys.service.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/mcp/ai-orchestration-guide.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/mcp/mcp-coverage.tools.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/mcp/mcp-coverage.executor.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/backend/src/modules/mcp/mcp-tools.catalog.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/frontend/src/app/dashboard/ai-tuneup/page.tsx
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/frontend/src/components/ai-tuneup/TuneupHeader.tsx
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/frontend/src/components/ai-tuneup/HealthStrip.tsx
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/frontend/src/components/ai-tuneup/CopyPromptCard.tsx
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/frontend/src/components/ai-tuneup/TuneupTaskCard.tsx
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/frontend/src/components/ai-tuneup/TuneupSettingsCard.tsx
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/frontend/src/components/ai-tuneup/TuneupHistory.tsx
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/frontend/src/components/ai-tuneup/AiTuneupBanner.tsx
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/frontend/src/app/dashboard/ai-orchestration/page.tsx
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/frontend/src/services/ai-tuneup.service.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/frontend/src/utils/nav-sections.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/frontend/src/i18n/app/webTuneup.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/frontend/src/i18n/app/index.ts
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/mobile/assets/i18n/app.json
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/scripts/mcp-coverage-audit.py
- /Users/harshitchoudhary/Desktop/wt-claude-haiku/docs/ai-harness-roadmap-2026-11.md

Effort: 3.5 days

## Owner decisions

- Confirm the name 'AI Tune-up', 6 cards a week (3 always-on: label 15 mistakes, rule proposals & watches, provider errors; 3 rotating by theme: 1 Money & cache, 2 Mistakes & judge, 3 Conversations, 4 Segments/pipeline/calls), first week always week 1, and the owner-time budget of about 30 minutes a week printed per card.
- Labelling every week: 15 AI mistakes with Confirmed / Not a mistake / Unsure (about 10 minutes, shown as customer line + AI reply, partial progress allowed). This is what makes validator precision per rule measurable before any rule is touched.
- Who may act: owner and admin only run the Tune-up and its decisions (super-admin View tenant counts as owner); managers can open the page read-only. Say if managers should be fully excluded instead.
- Ship order: roadmap R2 (usage-log scalar columns + composite index) lands on master before the Tune-up; money and language numbers are computed once a night, not on page open, so the live bot is never slowed. Accept 'computed n hours ago' on those tiles.
- Default schedule: Monday 09:00 org time, in-app notification to owners + admins, WhatsApp off by default, one reminder after 3 days if less than half is done.
- Thresholds to accept or change: cache-hit floor 60%, spend pace 85% of cap, cost-per-reply +/-15% ok and +25% flag, follow-up attempt-3+ reply floor 3%, stage-rule revert flag 25% (n >= 10), judge false-block flag 40% with >= 5 labelled blocks, segment correction flag 10%, paused-chat noise 20%.
- Cost policy for the connected agent: tools that spend the org's AI budget (rule replay, rule-conflict check, drafting a rule proposal) are flagged 'costly'; the agent must quote the expected cost and remaining daily cap and get a yes first. Confirm this is strict enough for the $5-cap VentaIQ workspace.
- Until R5/R6/R7/R8/R9 land: promise/identity hits via regex inside the weekly labelling, replay numbers shown as 'not yet trustworthy', one language example per week via a tagged rule, segment lines in the type description. Accept shipping now and sharpening per roadmap item.
- Web only (page + banner on AI Orchestration); the app gets the in-app notification deep link, no new screen. Merge straight to master after tests pass with [skip apk], then run week 1 together on Stone eXpert.
