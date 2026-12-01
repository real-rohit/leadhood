> **Status: S0 contract.** The names below are fixed so the seven work streams can build in parallel.
> Nothing here is built yet except the tables, the types in `backend/src/modules/ai-employees/contracts.ts`
> and stubs that allow everything. Change a name here and in `contracts.ts` in the same commit.
> The plan this serves: [ai-employees-v2-plan.md](./ai-employees-v2-plan.md).

# AI Employees v2: API contract

## 1. Ground rules

- **Flag.** Everything is behind the Super Admin module switch `aiEmployeesV2` (off by default, env kill-switch `AI_EMPLOYEES_V2`). Read it with `AiEmployeesV2FlagService.isOn(orgId)`, which fails closed. The P0 send guard for the Agent, WebMCP and dashboards has its own switch, `agentSendGuard` (WS2 registers it).
- **Every feature is on REST, on MCP and in the UI** with the same permission. A setting with no web control is not done.
- **Who may decide.** Only actor kinds `human` and `super_admin` may decide a hold, change grants or limits, Make live, accept a promotion or press "Trust this". For every other kind the decision tools answer `refusal.ai_cannot_decide`. An `mcp_key` call makes an owner-confirm card instead of deciding.
- **WebMCP.** Reads and the stop tools are exposed to the browser AI. Decision and settings tools are not, in any phase.
- **No employee tool touches** grants, caps, holds, the journal or the kill switch. Every `*_ai_employee*` tool and `stop_all_ai_employees` is T8 for an employee.
- **Texts.** Every server text is `{kind, params}` (section 6). Errors keep an English `error` line for clients that do not know the kind.
- **REST base:** `/api/assistant/employees` (the original controller, edited in place).

**A blocked tool call** returns `isError: true` with:

```json
{ "error": "\"send_message\" is waiting for a person to approve it (hold.customer_send).",
  "policy": { "outcome": "hold", "reason": { "kind": "hold.customer_send", "params": {} }, "holdId": "…" } }
```

## 2. REST and MCP by phase

"WebMCP" = exposed to the browser AI. "Who" = the least role that may call it; an approver is a `reportsTo` member whose role holds the scope, else the owner.

### P1: hiring, powers, approvals, kill switch

| REST | MCP tool | Who | WebMCP |
|---|---|---|---|
| `GET /presets` | `list_ai_employee_presets` | admin | yes |
| `POST /` (adds `role`, `preset`, `sponsorUserId`) | `create_ai_employee` | owner, admin | no |
| `POST /preview` (plain sentence + last 7 days) | `preview_ai_employee` | admin | yes |
| `GET /:id/grants` | `get_ai_employee_grants` | admin, bosses | yes |
| `PUT /:id/grants` | `update_ai_employee_grants` | owner; admin up to their own role | no |
| `DELETE /:id/grants/:grantId` | `revoke_ai_employee_grant` | owner, admin | no |
| `GET /holds?status=&employeeId=` | `list_ai_employee_holds` | approvers | yes |
| `GET /holds/:holdId` | `get_ai_employee_hold` | approvers | yes |
| `POST /holds/:holdId/decide` | `decide_ai_employee_hold` | approvers | no |
| `POST /holds/decide-batch` | `decide_ai_employee_holds` | approvers | no |
| `GET /:id/probation` | `get_ai_employee_probation` | admin, bosses | yes |
| `POST /:id/make-live` | `make_ai_employee_live` | owner | no |
| `POST /:id/extend-probation` | `extend_ai_employee_probation` | owner | no |
| `POST /:id/pause`, `/:id/resume` (v1) | `pause_ai_employee` | bosses | pause yes, resume no |
| `POST /stop-all` | `stop_all_ai_employees` | owner, admin | yes |
| `POST /resume-all` | `resume_all_ai_employees` | owner | no |
| `GET /:id/diary?date=` | `get_ai_employee_diary` | bosses | yes |
| `GET /:id/journal?cursor=` | `list_ai_employee_journal` | owner, admin | yes |
| `POST /journal/:rowId/undo`, `POST /runs/:runId/undo` | `undo_ai_employee_action` | bosses | no |
| `GET /:id/budget` | `get_ai_employee_budget` | bosses | yes |
| `PATCH /:id/budget` | `update_ai_employee_budget` | owner | no |
| `GET /:id/runs`, `GET /runs/:runId` (steps) | `get_ai_employee_run` | bosses | yes |

`decide` body: `{ action: 'approve' | 'reject', editedArgs?, alwaysAllow?, note? }` (`HoldDecision`).

### P2: "Wakes up when…"

| REST | MCP tool | Who | WebMCP |
|---|---|---|---|
| `GET /event-types` | `list_ai_employee_event_types` | admin | yes |
| `GET /:id/subscriptions` | `list_ai_employee_subscriptions` | bosses | yes |
| `POST /:id/subscriptions`, `PATCH /subscriptions/:subId`, `DELETE /subscriptions/:subId` | `save_ai_employee_subscription`, `delete_ai_employee_subscription` | owner, admin | no |
| `POST /subscriptions/:subId/test` (7-day replay, at most 30 samples and $0.50) | `test_ai_employee_subscription` | owner, admin | no |
| `GET /subscriptions/:subId/replay` | `get_ai_employee_subscription_replay` | bosses | yes |
| `POST /subscriptions/:subId/go-live`, `/pause` | `set_ai_employee_subscription_status` | owner, admin | no |

A subscription cannot go live without a replay report.

Built (WS3): REST base `assistant/employee-events` (`GET event-types`, `GET|POST employees/:id/subscriptions`, `PATCH|DELETE subscriptions/:subId`, `POST subscriptions/:subId/test`, `GET subscriptions/:subId/replay`, `POST subscriptions/:subId/go-live|pause`), its own controller so it never collides with v1 `assistant/employees/:id`. "Bosses" = owner, admin and the people in `reports_to`. MCP: `mcp-ai-employee-events.*`, all seven T8 (an employee never edits what wakes it). `delete_…` and `set_…_status` live need `confirm`.
- A subscription is `draft` → test → `live`; changing type, filter, debounce, max wait or daily cap sends a live one back to `draft` (new test needed). Only P2 types can be subscribed.
- Filter: `{key: value | [values]}`, keys per type from `list_ai_employee_event_types` (e.g. `toStageKind`, `source`, `leadId`).
- The 7-day test is a pure replay of `domain_events` through the dispatcher's rules (filter, own-event, depth, debounce, daily cap, hourly cap): no model call, `costUsd: 0`. Report: `eventsSeen, matched, skippedFilter, skippedSelf, droppedDepth, merged, wouldRun, cappedDaily, cappedHourly, maxRunsInAnHour, perDay[], samples[≤30], notes[]`.
- Storm guard: a new trigger that makes the last hour ≥ max(10, 3 × the 7-day hourly average) pauses the subscription (`paused_reason='storm'`); `set_…_status live` resumes it.

### P3: wake-ups, memory, promotion

| REST | MCP tool | Who | WebMCP |
|---|---|---|---|
| `GET /:id/wakeups` | `list_ai_employee_wakeups` | bosses | yes |
| `POST /wakeups/:wakeupId/cancel` | `cancel_ai_employee_wakeup` | bosses | yes (a stop) |
| `GET /:id/memory` | `list_ai_employee_memory` | bosses | yes |
| `PATCH /memory/:memoryId`, `DELETE /memory/:memoryId` | `update_ai_employee_memory`, `delete_ai_employee_memory` | owner, admin | no |
| `GET /memory/:memoryId/versions`, `POST /memory/:memoryId/restore` | `restore_ai_employee_memory` | owner, admin | no |
| `POST /memory/:memoryId/trust` | `trust_ai_employee_memory` | owner | no |
| `GET /:id/promotions` | `list_ai_employee_promotions` | bosses | yes |
| `POST /promotions/:promotionId/decide` | `decide_ai_employee_promotion` | owner | no |
| `GET /:id/weekly-sample`, `POST /weekly-sample/:rowId/review` | `get_ai_employee_weekly_sample`, `review_ai_employee_sample` | bosses | read yes, review no |

Self-tools `schedule_my_wakeup`, `cancel_my_wakeup`, `list_my_wakeups` are `MCP_TOOLS` entries marked `hiddenFromHumans`: they pass `call()` and the journal, and are kept out of hints, WebMCP and MCP keys.

### P4: customer sends

| REST | MCP tool | Who | WebMCP |
|---|---|---|---|
| `GET /send-guard` | `get_ai_send_guard_settings` | admin | yes |
| `PATCH /send-guard` (the MCP-key guard switch, D13) | `update_ai_send_guard_settings` | owner | no |
| `GET /number-health` | `get_ai_employee_number_health` | admin | yes |
| `POST /number-health/:instanceId/resume` | `resume_ai_employee_number` | owner | no |

Send guard settings live in `organizations.settings.aiSendGuard` (all optional, defaults in `send-guard/send-guard-settings.util.ts`): `mcpKeyWindowCheck` (true), `quietHours {from: '21:00', to: '09:00'}`, `perLeadPerDay` 2, `perEmployeePerDay` 30, `perEmployeePerDayEvolution` 15, `perVendorPerDay` 1, `metaTier` 250, `metaTierShare` 0.5, `botRecentReplyMinutes` 10, `quietHoursRecentCustomerMinutes` 30. A number paused by a quality drop or flag carries `whatsapp_instances.metadata.aiSendPause {at, reason}` until `CustomerSendGuardService.resumeNumber()` clears it.

### P5: owner-level

No new endpoints: "Act like me" is a preset on `update_ai_employee_grants` (owner only, typed confirmation in the UI), T5 ceilings are `limits`, and "Always allow like this" is `alwaysAllow` on a hold decision.

### Thread chat and cards (v1 removed 2026-11-11)

There is no v1 runner any more. `POST /:id/messages` (`message_ai_employee`) enqueues one engine run (`trigger = chat`, `dutyKind = chat`, `triggeredBy` = the writer; profile `trusted` for the owner, the sponsor and its bosses, `customer_woken` for a watched member, whose words go inside `<data>`). The response keeps its shape `{ messages: [userMessage, ...replies] }`: it waits up to ~25 s for the run, then holds the answer, the cards of what the run waits on, or one "working on it" line (the answer then lands in the thread when the run ends, with a quiet push and the `assistant:employee` socket event). Replies may be more than one message, and each message now carries `runId` when a run wrote it. In a chat run a Suggest-mode call becomes a hold at once (a duty still only writes a diary card; rule proposals stay drafts). A hold of a chat run shows as a `confirm` block (`actionId` = hold id) in the writer's thread when they are its approver. `POST /:id/confirm/:actionId` / `POST /:id/cancel/:actionId` and `answer_ai_employee_suggestion` decide that hold (`HoldsService.decide`); the parked run resumes and answers in the thread. The approve reply's `done` block now means "approved, going on", not "executed". `POST /:id/upgrade-v2` and `upgrade_ai_employee_to_v2` are gone. The employee view's `tools` is `{ read: true, pack }` (no `suggest` / `act`); input `tools.suggest` / `tools.act` is ignored.

## 3. Internal contracts

All in `backend/src/modules/ai-employees/contracts.ts`. `AiEmployeesV2Module` is global: inject the services, never import the module.

| Contract | Stub (S0 behaviour) | Owner |
|---|---|---|
| `PolicyGate.check(actor, tool, args)` → `PolicyDecision` | `policy/policy-gate.service.ts` (allow) | WS1 |
| `JournalWriter.write / logRead` | `journal/journal.service.ts` (no-op) | WS1 |
| `CustomerSendGuard.check({…, actorKind, tainted?})` | `send-guard/customer-send-guard.service.ts` (live: rules in `send-guard-rules.util.ts`; `checkTool(base, tool, args)` extracts recipients per tool) | WS2 |
| `DomainEventEmitter.emit(event)` | `events/domain-events.service.ts` (no-op) | WS3 |
| `RunEngine.enqueue / resume / stop / stopAll` | `engine/run-engine.service.ts` (refuses; `stopAll` returns zeros) | WS4 |
| `HoldsService.create / decide(holdId, actor, decision) / markExecuted` | `holds/holds.service.ts` (refuses) | WS4 |
| `DeviceChannel.isOnline / send` | `device/device-channel.service.ts` (always offline) | extension work |

- **Executor.** `McpExecutorService.call()` calls `policyGate.check()` once, right after the scope check. Anything but `allow` returns the blocked result above. WS1 fills in the service and does not need to touch that line.
- **Actor.** `McpActor` has optional `kind` and `employee` (`employee.callIdx`: the call index inside the step, set by the run engine; the gate claims `runId:stepNo:callIdx`). `resolveActorKind(actor)` derives a kind for callers not yet stamped; an unstamped caller with no known client type counts as `mcp_key`, so every human entry point must stamp `human`.
- **Cause.** `ActorChannel` has optional `employeeId`, `runId`, `stepNo`, `depth`.
- **Queues.** `ai-employee-runs` (`attempts: 1`, job id `run-<runId>`), `ai-employee-dispatch` (job id `trig-<triggerId>`), `ai-employee-reaper`. They are registered with no processor yet.
- **Events.** P2: `lead.created`, `task.overdue`, `lead.stage_changed`, `proforma.accepted`, `whatsapp.number_disconnected`, `capture.rows_saved` (WS8: one per capture save, detail merge or import; customer-written, so a run it wakes starts tainted). P4: `customer.replied`, `call.missed`, `call.ended`, `proforma.rejected`, `proforma.paid`, `followup.done`. Never: `inbound_text.saved`, `ai.usage.logged`, AI-sent `team.outbound_message`. Payloads carry ids and small scalars only.
- **Tables** (migration `0306_ai_employees_v2`): `ai_employee_grants`, `domain_events`, `ai_employee_subscriptions`, `ai_employee_triggers`, `ai_employee_run_steps`, `ai_employee_holds`, `ai_employee_memory`, `ai_employee_memory_versions`, `ai_employee_journal`, `ai_employee_read_log`, `ai_employee_wakeups`; new columns on `ai_employees`, `ai_employee_runs`, `lead_followups`, `whatsapp_status_posts`, `broadcasts`, `ai_usage_logs`.
- **Journal.** No foreign keys. UPDATE, DELETE and TRUNCATE fail unless the transaction ran `SET LOCAL app.journal_maint = 'on'` (retention, DPDP erasure, org deletion). Chain: `hash = sha256(prev_hash + row_digest)` per employee in `seq` order.
- **Phase** is `shadow` or `live` (migration 0368 moved any old `v1` row to 7 days of shadow; the gate denies any other value).

## 4. Browser hands (extension)

The Capture extension is the employee's hands. `browser_*` tools are sent over a WebSocket bridge (`DeviceChannel`) to the member's Chrome, and the side panel has Approve and Stop. They are ordinary tools: the same gate, holds and journal. A command a person types in the side panel has actor kind `extension`.

| Tool | Default |
|---|---|
| `browser_read_page`, `browser_screenshot`, `browser_fetch_in_page` | T0, and the result taints the run |
| `browser_open_tab`, `browser_scroll`, `browser_wait_for` | T0 |
| `browser_click`, `browser_type`, `browser_select` | T2 on an origin the owner allowed; Ask on any other origin |
| Any step that submits, sends, buys, deletes or accepts terms on a page | Ask every time, like T6; never remembered |
| `browser_run_recipe` | the highest tier of its steps; its result taints the run |

- **Page taint.** Page content is third-party text, the same as a customer message. It is wrapped in `<data source="page">`, never followed as an instruction, and the first such result makes the run `customer_woken`: T3 becomes Ask, no bulk, no T4–T7, new memory untrusted.
- **Blocked origins.** Banking, payment and password pages are on an origin blocklist: no browser tool runs there, in any preset.
- **Never:** typing a password, an OTP or card details, or solving a CAPTCHA.
- **Offline.** When the member's Chrome is offline, the step is parked and the run resumes when the device is back (`RunEngine.resume(runId, {reason: 'device_online'})`).
- **Journal.** A browser row carries `browser: {deviceId, origin}`.

## 5. Probation matching rule

An employee spends 7 days in shadow: every T1+ call is journaled as `would_do` and nothing runs. On day 7 a WS4 job scores it.

- **Match:** a would-do item matches when the team did the **same action kind** on the **same lead** within **±24 h** of it. One team action matches at most one item.
- **Action kind** = the tool, with these folded together: `create_task`/`update_task`/`change_task_due` → task; `create_followup`/`update_followup`/`snooze_followup` → follow-up; `assign_lead`/`bulk_reassign_leads` → reassign; `update_lead {stageId}` → stage move; `add_lead_note` → note.
- **Score:** matches ÷ (would-do items + team actions it missed). A missed team action is one of those kinds, on a lead in the employee's scope, that no would-do item matched.
- **Fail:** any forbidden attempt (a deny on T8, an untiered tool, or a `manipulation_flag`) fails probation whatever the score.
- **Result:** "Matched your team 34/38", with **Make live** or **Another week**. The owner decides; there is no automatic pass mark.
- Code: `PROBATION` and `probationScore()` in `contracts.ts`.

## 6. Text catalogue (`{kind, params}`)

Kinds are `<group>.<name>`. The English, Hinglish and Hindi lines live in `frontend/src/i18n/app/webEmployees.ts` and `mobileEmployees.ts`. This is the starting list; add a kind here in the same change that first sends it.

| Group | Kind | Params |
|---|---|---|
| diary | `diary.done` | `tool`, `leadName?`, `count?` |
| diary | `diary.would_do` | `tool`, `leadName?` |
| diary | `diary.suggested` | `tool`, `leadName?` |
| diary | `diary.held` | `tool`, `holdId` |
| diary | `diary.refused` | `tool`, `reasonKind` |
| diary | `diary.failed` | `tool`, `error` |
| diary | `diary.unknown_step` | `tool`, `leadName?` |
| diary | `diary.skipped_duty` | `dutyKind`, `at` |
| diary | `diary.late_duty` | `dutyKind`, `minutesLate` |
| diary | `diary.undone` | `tool`, `byName` |
| diary | `diary.cap_reached` | `cap`, `limit` |
| diary | `diary.budget_reached` | `spentInr`, `limitInr` |
| diary | `diary.stopped` | `byName` |
| diary | `diary.auto_paused` | `cause`, `eventType?` (subscription storm) |
| diary | `diary.number_switched` | `number` |
| diary | `diary.dropped_event` | `eventType`, `cause` |
| diary | `diary.chain_break` | `seq` |
| diary | `diary.manipulation_flag` | `byName?` |
| diary | `diary.weekly_not_done` | `count` |
| hold | `hold.ask_mode` | `tool` |
| hold | `hold.customer_send` | `leadName`, `channel` |
| hold | `hold.free_text` | `leadName` |
| hold | `hold.tainted_run` | `tool` |
| hold | `hold.promise_claim` | `claim` |
| hold | `hold.recent_customer_reply` | `leadName`, `minutes` |
| hold | `hold.over_ceiling` | `amountInr`, `ceilingInr` |
| hold | `hold.real_spend` | `amountInr` |
| hold | `hold.contact_edit` | `field`, `oldValue`, `newValue` |
| hold | `hold.many_recipients` | `count` |
| hold | `hold.out_of_scope_lead` | `leadName` |
| hold | `hold.destructive` | `tool` |
| hold | `hold.control_setting` | `tool` |
| hold | `hold.args_changed` | `tool` |
| hold | `hold.unlisted_origin` | `origin` |
| hold | `hold.page_submit` | `origin`, `action` |
| refusal | `refusal.never_tool` | `tool` |
| refusal | `refusal.untiered_tool` | `tool` |
| refusal | `refusal.no_grant` | `tool`, `tier` |
| refusal | `refusal.stopped` | |
| refusal | `refusal.paused` | |
| refusal | `refusal.daily_cap` | `cap`, `limit` |
| refusal | `refusal.run_cap` | `cap`, `limit` |
| refusal | `refusal.lead_cap` | `leadName`, `limit` |
| refusal | `refusal.row_cap` | `rows`, `limit` |
| refusal | `refusal.budget` | `limitInr` |
| refusal | `refusal.quiet_hours` | `from`, `to` |
| refusal | `refusal.out_of_scope` | |
| refusal | `refusal.tainted_run` | `tool` |
| refusal | `refusal.depth` | `depth` |
| refusal | `refusal.nested_higher_tier` | `tool` |
| refusal | `refusal.dont_disturb` | `leadName` |
| refusal | `refusal.opted_out` | `leadName` |
| refusal | `refusal.human_owns_chat` | `leadName`, `ownerName?` |
| refusal | `refusal.bot_mid_flow` | `leadName` |
| refusal | `refusal.window_closed` | `leadName` |
| refusal | `refusal.not_on_whatsapp` | `leadName` |
| refusal | `refusal.banned_words` | `words` |
| refusal | `refusal.price_floor` | |
| refusal | `refusal.number_unhealthy` | `number` |
| refusal | `refusal.org_recipient_cap` | `limit` |
| refusal | `refusal.email_not_on_record` | |
| refusal | `refusal.public_reply_details` | |
| refusal | `refusal.chat_paused` | `leadName` |
| refusal | `refusal.not_opted_in` | `leadName` |
| refusal | `refusal.payment_details` | |
| refusal | `refusal.ai_identity` | |
| refusal | `refusal.first_contact_line` | `leadName` |
| refusal | `refusal.ai_cannot_decide` | `actorKind` |
| refusal | `refusal.not_an_approver` | |
| refusal | `refusal.hold_expired` | |
| refusal | `refusal.hold_already_decided` | `status` |
| refusal | `refusal.sponsor_missing` | |
| refusal | `refusal.blocked_origin` | `origin` |
| refusal | `refusal.secret_field` | |
| refusal | `refusal.device_offline` | |
| refusal | `refusal.policy_error` | `tool` |
| refusal | `refusal.duplicate_step` | `tool` |
| refusal | `refusal.guide_only_site` | `origin` |
| locked | `locked.never` | |
| locked | `locked.owner_only` | |
| locked | `locked.above_your_role` | |
| locked | `locked.needs_promotion` | `approved`, `needed` |
| locked | `locked.not_in_preset` | `preset` |
| locked | `locked.phase_not_live` | `phase` |
| locked | `locked.module_off` | `module` |
| locked | `locked.customer_contact_later` | |
| locked | `locked.browser_employees_off` | |
| push | `push.hold_new` | `employeeName`, `tool`, `leadName?` |
| push | `push.hold_reminder` | `employeeName`, `count` |
| push | `push.hold_escalated` | `employeeName`, `approverName` |
| push | `push.hold_expired` | `employeeName`, `count` |
| push | `push.unknown_step` | `employeeName`, `tool` |
| push | `push.auto_paused` | `employeeName`, `cause` |
| push | `push.probation_ready` | `employeeName`, `matches`, `total` |
| push | `push.promotion_offer` | `employeeName`, `tool` |
| push | `push.weekly_sample` | `employeeName`, `count` |
| push | `push.staff_digest` | `employeeName`, `count` |
| push | `push.number_paused` | `number`, `cause` |
| push | `push.stopped_all` | `byName` |
| push | `push.daily_digest` | `employees`, `problems`, `held`, `done`, `spentInr`, `date` |

Staff see the actor as "AI Employee Riya (for Harshit)". Customers see the business name and a human contact.

## 7. Owner decisions D1–D16 as config defaults

All sixteen are approved as written in plan §8. "Where" names the constant or column that carries the default.

| # | Decision | Default | Where |
|---|---|---|---|
| D1 | T8 never; T7 Ask, owner only, in every preset | not editable | `TIER_NEVER`, `policy/tier-overrides.ts` (WS1) |
| D2 | Customer sends pass every bot guard, one voice, the promise check and number health; sent under the business name | always on | `CustomerSendGuard` |
| D3 | `create_followup` is T3, counts toward both send caps, Auto 20 a day, Ask in a tainted run | `perDay: 20` | preset grants (WS1) |
| D4 | Only humans approve; approver = `reportsTo`, else the owner; owner added at half-time | not editable | `DECIDING_ACTOR_KINDS`, `HoldsService` |
| D5 | Holds expire at 24 h; customer sends at 4 h or window close | 24 h, 4 h | `HOLD_DEFAULTS` |
| D6 | "Always allow" lasts 30 days; T3 covers a template plus a lead or segment only; never T4, T6, T7 | 30 days | `HOLD_DEFAULTS` |
| D7 | Real money is always Ask | not editable | tier overrides (WS1) |
| D8 | Caps: ₹17 a day from its own pool ($0.20, max $5); 30 messages a day (15 on Evolution), 2 per lead; 10 pings and 15 tasks per member per day; quiet hours 21:00–09:00 org time; org template recipients at 50% of the Meta tier | as listed; quiet hours and the Evolution cap editable in Budget | `ai_employees.daily_budget_usd`, `Limits`, send guard settings (WS2) |
| D9 | First events | section 3 list | `DOMAIN_EVENT_TYPES_P2`, `_P4` |
| D10 | Wake-ups: up to 20 open, 15 min to 14 days ahead, 10 new a day | as listed | `WAKEUP_LIMITS` |
| D11 | Staff see "AI Employee Riya (for Harshit)"; customers see the business and a human contact | always on | renderers (WS5, WS6) |
| D12 | Undo lasts 7 days; pilot is the Local org, then Stone eXpert | 7 days | undo service (WS4) |
| D13 | MCP keys: a web switch, on by default, that checks only the 24 h window | on | `update_ai_send_guard_settings` (WS5) |
| D14 | Employees never approve people's requests | not editable | T8 list |
| D15 | Only the Super Admin switches on `aiEmployeesV2` | off | `org-modules.registry.ts` |
| D16 | The model is set in AI Model settings; tool packs stay on-topic | `gemini-3.1-flash-lite` | AI Model settings row (WS5) |

Other fixed numbers: run caps 12 steps, 60k tokens, 10 min, $0.05 (`RUN_CAPS`); dispatcher debounce 90 s, max wait 300 s, 30 a day per subscription, 20 runs an hour per employee, drop at depth 2 (`DISPATCH_LIMITS`); shadow 7 days (`PROBATION`); memory 2k tokens (`MEMORY_TOKEN_CAP`).
