# AI Tune-up — backend module

Weekly care routine for the AI sales assistant (spec: `docs/ai-tuneup-spec.md`, revision 2).
One run per org per week (`ai_tuneup_runs`), six task rows per run (`ai_tuneup_tasks`): three
always-on tasks plus three from a four-week rotation. Every finding comes from SQL over scalar
columns or an already-cached service — never an LLM call, never `ai_usage_logs.metadata`.

Files

| file | what |
|---|---|
| `ai-tuneup.types.ts` | `TuneupActor`, `AiTuneupSettings`, `TuneupTaskDef`, `TuneupCheckContext`, `TuneupToolRef` |
| `ai-tuneup.rotation.util.ts` | `weekStartKeyFor`, `weekStartFor`, `weekNoFor`, `AI_TUNEUP_WEEKS`, `notifyInstantFor` |
| `ai-tuneup.settings.util.ts` | `resolveTuneupSettings`, defaults (Monday 09:00, owners+admins, WhatsApp off, reminder on) |
| `ai-tuneup.catalogue.ts` | `AI_TUNEUP_CATALOGUE` (15 tasks), `tasksForWeek`, `THRESHOLDS`, `AVAILABLE_AFTER_R2`, `R2_USAGE_COLUMNS` |
| `ai-tuneup.language.util.ts` | `HINGLISH_MARKER_WORDS` → JS regex + Postgres pattern, `classifyReplyRegister` |
| `ai-tuneup.guide.ts` | `AI_TUNEUP_GUIDE` (verbatim agent guide, the only copy; the MCP module re-exports it), `AI_TUNEUP_LOG_TOOLS`, `AI_TUNEUP_SETUP_ORDER_LINE`, `buildTuneupPrompt` |
| `ai-tuneup-health.service.ts` | nightly usage snapshot (`computeNightly`), cheap live counts, the 7 tiles |
| `ai-tuneup.service.ts` | the public API below |
| `ai-tuneup-scheduler.service.ts` | 10-min tick: nightly compute 03:00 org time, Monday notification, +3-day reminder |
| `ai-tuneup.controller.ts` | REST under `/ai/tuneup` |

Schema: `core/database/schema/ai_tuneup.ts`; `ai_training.ts` gained `reviewVerdict` /
`reviewedAt` / `reviewedBy` on `ai_mistakes`; `notifications.ts` enum gained `ai_tuneup_due`;
migration `0259_ai_tuneup.sql` (apply by hand on the local DB, including the `ALTER TYPE`).

## Service methods the MCP chunk calls

Import `AiTuneupService` from `modules/ai-tuneup/ai-tuneup.service.ts` (`AiTuneupModule` exports
it; add `AiTuneupModule` to `McpModule.imports`, `forwardRef` if needed). Every REST route calls
exactly one of these, so dispatching the MCP tool to the same method keeps
`scripts/mcp-coverage-audit.py` green.

```ts
type TuneupActor = { userId: string | null; role: string; via: 'web' | 'mcp'; apiKeyId?: string | null };
// MCP: { userId: key.createdByUserId ?? null, role: <requester membership role, super admin → 'owner'>, via: 'mcp', apiKeyId: key.id }

getCurrent(orgId, actor, { refresh?: boolean; week?: 1|2|3|4 })      // get_ai_tuneup
  → { run, weekNo, weekLabel, weekStart, weekEnd, timezone, health: tiles[], healthComputedAt,
      tasks: TuneupTaskView[], carryOver[], guide, prompt, mcpConnected, canAct, settings }
  // week given → preview(orgId, week) (catalogue shape, nothing persisted)
refreshTask(orgId, taskKey, actor)                                     // run_ai_tuneup_task (owner/admin)
  → { task, findings, steps[], ownerPart, mcpTools[{name,costly?,write?}], estimatedMinutes, spendCapHeadroom }
decide(orgId, taskKey, { choiceKey, note?, items?: [{id, choiceKey}] }, actor)   // decide_ai_tuneup_task
complete(orgId, taskKey, { summary }, actor)                           // complete_ai_tuneup_task
  // BadRequest "Record the owner's decision first (decide_ai_tuneup_task)" when ownerPart set and no decision
  // result.mcpCalls is server-filled from mcp_audit_logs (api_key_id = actor.apiKeyId, created_at >= run_started_at)
skip(orgId, taskKey, reason, actor)                                    // skip_ai_tuneup_task
history(orgId, weeks = 8)                                              // list_ai_tuneup_history
getSettings(orgId) / updateSettings(orgId, actor, patch)               // get/update_ai_tuneup_settings (definedOnly; recipients list replaces)
prompt(orgId)                                                          // GET /ai/tuneup/prompt
assertCanAct(actor) / canAct(actor)                                    // owner | admin | super_admin
```

`ForbiddenException('Only an owner or admin can run the AI Tune-up')` on every act method for
other roles; reads need `Permission.MANAGE_WORKFLOWS` (admin + manager) at the controller.

Guide text for `ai-orchestration-guide.ts`: `AI_TUNEUP_GUIDE`, `AI_TUNEUP_SETUP_ORDER_LINE` from
`ai-tuneup.guide.ts`. `update_ai_mistake` gets the field `reviewVerdict`
(`AiMistakesService.update(org, id, { reviewVerdict, reviewedBy })` or `review(org, id, verdict, userId)`).

## Findings shape

```ts
{ computedAt, severity: 'ok'|'watch'|'act', nothingToDo, summary: string[], numbers: Record<string, number|null>,
  items: object[] (each carries `choices` when per-item), progress?: {done, target},
  unavailable?: string[]  // number keys that read "available after R2" until the column exists
  nightly?: true }        // money_and_cache, language_register: only the scheduler computes these
```

## Dependencies on other chunks / roadmap items

- R2 scalar columns (`lead_id`, `turn_id`, `tools_hash`, `cache_created_tokens`, `language`) are
  detected at runtime through `information_schema`; dependent numbers are `null` with the key
  listed in `unavailable` until they exist. The nightly job never reads `ai_usage_logs.metadata`.
- `segment_accuracy` reads `lead_activities.metadata.source` on `lead_type_change` rows:
  `leads.service.ts` writes `'user'` for a person (web / app / MCP actor) and `'ai_classifier'`
  otherwise (both the `update()` and the `updateNurtureFields()` path).
- `call_transcripts_check` treats `messages.metadata.transcriptionSource = 'human'` as a human
  correction; `saveRecordingTranscript(…, { source: 'human' })` sets it (plus `correctedAt`) from
  the web PATCH and the MCP `save_call_transcript` tool; the STT worker keeps `'server'`.
- AI replies are `sender_type = 'user'` with `metadata.sentBy = 'system_agent'` (never `'ai'`):
  the nightly job uses `AI_REPLY_WHERE` and the checks use `HUMAN_AGENT_WHERE` (a person: not
  `system` / `system_agent` / `mcp`), both exported from `ai/services/ai-log-inspect.service.ts`.
- `stage_rule_reverts`: auto moves carry `fromSlug`/`toSlug`, staff moves `toStageId`; the check
  resolves the from-slug to the org's stage id and compares both keys.
- `HINGLISH_MARKER_WORDS` is exported by `ai/utils/resolve-reply-language.util.ts`; this module
  builds the Postgres pattern from the same array (parity spec in `ai-tuneup.language.util.spec.ts`).
- Every finding item carries a stable `id` and an English `label`; `findings.decisionNeeded =
  false` tells the web and `complete()` that the owner question does not apply this week.
