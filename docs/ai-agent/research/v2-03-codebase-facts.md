# Codebase facts for AI Employees v2

Paths are under `backend/src/`. Facts come from three read-only reports (tools/events, infra, permissions) at `merge` HEAD. Where the reports disagree, the line numbers are marked **⚠**.

---

## 1) Tools by risk tier (1041 unique)

| Tier | Count | Notable tools |
|---|---|---|
| read | 466 | `ai_filter_leads`, `get_followup_buckets`, `get_cold_leads`, `list_members`, `get_member_config`, `get_conversation_notes` |
| internal_write | 225 | `set_lead_field_values`, `update_lead_ai_facts`, `create_lead_enquiry`, `update_followup`, `transcribe_call_recording`, `run_rule_replay`, `log_ai_mistake`, `run_ai_tuneup_task`, `restore_product` |
| settings_team | 158 | `change_member_role`, `block_member`, `suspend_user`, `update_member`, `set_member_whatsapp_instances`, `update_ai_model_settings`, `update_webmcp_settings`, `approve_ai_rule_review`, `rollback_ai_rule_review`, `create/update_followup_rule`, `update_org_phone_numbers` |
| destructive | 78 | `remove_member`, `delete_ai_employee`, `delete_chain`, `delete_routing_rule`, `clear_agent_memory`, `disconnect_connected_app`, `undo_setup_change`, `undo_chain_change`, `undo_agent_action` |
| money_pricing | 40 | `create/update/delete_pricing_rule`, `update_negotiation_authority`, `create/approve/update_proforma`, `add_proforma_payment`, `approve_ops_purchase_order`, `reserve/record_buylead_purchase`, `approve_request`, `reject_request`, plus VentaIQ billing: `update_billing_plans`, `cancel_billing_subscription`, `approve_refund_request`, `set_razorpay_topup_account` |
| bulk | 37 | `import_leads`, `broadcast_template`, `create_broadcast`, `start_broadcast`, `kickoff_followup_campaign`, `bulk_nudge_cold_leads`, `bulk_reassign_leads`, `replay_chain_slips`, `fix_chain_health`, `describe_all_products`, `generate_product_media` |
| external_publish | 19 | `publish_blog_post`, `social_boost_post`, `social_submit_post`, `pause_meta_ad`, `sync_meta_audiences`, `send_meta_capi_events`, `schedule_status_post`, `remove_site_domain` |
| customer_message | 18 | `send_message`, `send_whatsapp_template`, `send_proforma`, `send_email`, `send_mailbox_email`, `reply_social_comment`, `send_product_message`, `force_followup`, `create_followup`, `pause_ai`, `resume_ai`, `set_lead_ai_status`, `run_agent_autopilot_item` |

The counts add up to 1041. The tier lists for read, internal_write, settings_team, destructive and money_pricing show only the first 40 entries, so a missing name (for example `delete_lead`, `submit_ops_form`) does not tell you its tier.

**Tools whose tier is uncertain**

- **`create_followup`: ⚠ contradiction.** It is tiered as customer_message, but v1 auto-runs it as an "act" tool (`assistant-employees.util.ts:204-209`) and the AI Agent auto-writes it (`AUTO_WRITE_TOOLS`, `assistant-tools.ts:160-168`). That conflicts with v1's own rule that `EMPLOYEE_NEVER_TOOLS` blocks every customer-contact tool (`:220-233`). It is guarded customer contact, because the follow-up worker applies the don't-disturb and banned-word checks.
- **`pause_ai`, `resume_ai`, `set_lead_ai_status`, `set_instagram_ai_mode`, `set_messenger_ai_mode`.** They send nothing directly but turn the bot on or off for a customer. That is closer to a switch than a message.
- **Bulk tools that message customers** (`broadcast_template`, `start_broadcast`, `kickoff_followup_campaign`, `bulk_nudge_cold_leads`, `resume_broadcast`, `retry_broadcast_failed`). They need both the bulk and customer_message rules.
- **Tools that spend real money but sit outside money_pricing:** `social_boost_post` (ad spend), `reserve/record_buylead_purchase` (IndiaMART), and the tools that use AI budget (`generate_product_media`, `describe_all_products`, `start_transcription_backfill`).
- **`create_product`, `update_product`.** Tiered money_pricing, but often plain catalogue edits.
- **Approval tools in money_pricing** (`approve_request`, `reject_request`, `approve_proforma`, `approve_refund_request`, `approve_buylead_picks`). They are separation-of-duty risks: an employee could approve its own work.
- **`approve_ai_rule_review`, `rollback_ai_rule_review`, `retag_general_rules`.** Tiered settings_team, but they change how the customer bot behaves.
- **Undo tools tiered destructive** (`undo_*`, `restore_*` sits in internal_write). v2 undo needs these, but a model should not have them.
- **`get_call_recording`.** Tiered read, yet it is in the agent's `NEVER_TOOLS` (`assistant-tools.ts:174`) for privacy.
- **`checklist_action`.** Tiered destructive. Its real effect is unclear.

---

## 2) Events: available now vs missing

**How events are wired.** Events use EventEmitter2 with `wildcard: true` and `.` as the delimiter (`core/events/events.module.ts:10`). They are **in-process only**: an event is lost if the process dies (`event-bus.service.ts:14-22`). The v1 runner listens to no business event. Its only listener is `ai.usage.logged` (`assistant-employee-runner.service.ts:153`).

**Available now**

| Event | Where emitted | Caveat |
|---|---|---|
| `lead.created` | `leads.service.ts:627,1933`; `indiamart-ingest.service.ts:332`; `conversation.resolver.ts:1314` | Also fires when the AI creates a lead through MCP `create_lead`. Payload has no `actorKind` |
| `messages.aggregated` | `message-aggregation.processor.ts:121,215` and others | Retry and resume flags mean it is not always a real customer reply |
| `inbound_text.saved` / `inbound_media.settled` | `message-processing.processor.ts:154`; `media-ingest.service.ts:267` | Highest volume. No leadId |
| `assistant.customer_wrote` | `escalation-task.service.ts:3367` | Paused (human-owned) chats only |
| `assistant.lead_handoff` / `assistant.handoff_remind` | `inbox.service.ts:8297,11331,10527` | Also fires for bot handoffs |
| `assistant.quote_sent` | `proforma.service.ts:1336` | Proforma sent |
| `assistant.call_transcribed` | `call-transcribed.util.ts:52` | Only recordings under 24 h old |
| `call.connected_with_lead` / `call.changed` | `phone-call-events.service.ts:325,298` | `call.changed` has no direction and no lead |
| `team.outbound_message` | `inbox.service.ts:7648`; `conversation.resolver.ts:1975` | **Loop risk**: an employee calling `send_message` with a user UUID fires it |
| `operations.form.submitted` / `.submission_edited` / `.submission_deleted`, `operations.stock.low` | `forms.service.ts:392`; `stock.service.ts:242` | MCP `submit_ops_form` fires it too |
| `vendor.*`, `social.comment.received`, `billing.activated`, `rule.proposed` | various | `vendor.detected` can be AI-classified |
| `ai.usage.logged` | `ai-core.service.ts:798` (sync) | Fires on every model call, including the employee's own |

- **Unusable as triggers:** `task:updated` (socket only, payload `{timestamp}`); `lead.context.changed` and `assistant.pack.invalidate` (cache signals).
- **Socket only:** `lead:lead:assigned` (`leads.service.ts:984,4644`, `lead-routing.service.ts:459`) and `instance.status.changed`.
- **Declared in the typed contract but never emitted:** `message.received`, `lead.updated`, `conversation.assigned`, `escalation.triggered`, `workflow.started`.
  - ⚠ The events report puts the contract at `event-contracts.ts:74`; the infra report puts it at `:76-83` and does not list `workflow.started`.

**Missing, and where to add the emit**

| Moment | Where to add it |
|---|---|
| Task created / done | 17 inserts in `escalation-task.service.ts` (`:1582,3293,6148,6257`), 5 in `task-engine.service.ts`, and several elsewhere. Done: `completeTaskById` `:6322`, `tasks.controller.ts:327`, `sweepWorkedTasks` `:3959`. Replace `emitTaskUpdated` (`:7088`) with a typed `task.changed` |
| Task overdue | `sendDueTaskReminders` (`escalation-task.service.ts:4080`), called by the 60 s `task-due-reminders.worker.ts:20` |
| Stage changed | Only activity rows today. Emit through one helper at `leads.service.ts:3941`/`:4315`, `:5449/5488`, `conversation.resolver.ts:1209`, `followup-lifecycle.service.ts:1163`, `inbox.service.ts:11704`, `stage-undo.util.ts:56` |
| Lead assigned | Mirror the socket emits above onto the bus |
| Call ended / missed | `phone-call-events.service.ts:300` upsert: emit `{direction, durationSec, leadId}` |
| Customer replied (with lead) | `message-processing.processor.ts:154` |
| Proforma accepted / rejected / paid | `proforma.service.ts:1401,1554,1616`; approval reject `:938` |
| Follow-up done / cancelled | `followups.worker.ts:361,393,448` |
| WhatsApp number disconnected | `evolution-webhooks.processor.ts:184`, `instance-health.processor.ts:77`, `evolution-status-reconcile.service.ts:135` |
| AI budget alert | `ai-budget-watch.service.ts:220` `deliver()` |
| Member idle | New scanner on `organization_memberships.lastActiveAt` |
| Vendor replied to outreach | `vendor-outreach.service.ts` |

The Razorpay webhook (`billing.service.ts:728`) is VentaIQ's own subscription billing, not customer payments.

---

## 3) Run and schedule infrastructure: reuse vs build

**Reuse**

- **BullMQ.** Defaults are 3 attempts, exponential backoff, failed jobs kept 7 days (`core/queue/queue.module.ts:7-27`). Four registered queues have no processor (`ai-processing`, `workflow-execution`, `notifications`, `message-dispatch`; `:29-49`).
- **Delayed one-off jobs by `jobId`:** `escalation-reminder.service.ts:94-101` removes the job and re-adds it with a delay.
- **Repeatable jobs with a fixed `jobId`:** `task-engine-scheduler.service.ts:104-112`.
- **Debounce:** `schedule-aggregation-job.util.ts:60-95` rotates three jobIds per key.
- **Redis NX locks and claims:** `RedisService.setIfNotExists` (`redis.service.ts:82-89`); alert-once-per-window at `ai-budget-watch.service.ts:141`; autopilot `doneKey` claim at `assistant-autopilot.service.ts:637`.
- **`DISABLE_BACKGROUND_WORKERS` gating**, either at module level or in `onModuleInit` (`assistant-employee-runner.service.ts:134`).
- **Cost attribution:** AsyncLocalStorage plus a synchronous `ai.usage.logged` listener (`runner:118,153-169`).
- **Agent tool loop:** `find_tools` / `run_tool` (`assistant-agent.service.ts:969-973,1341-1344`), a 150 s abort per turn (`:104`), dedupe by `clientTurnId` (`:604-618`).
- **"Approve then continue":** `continueAfter` (`assistant-agent.service.ts:1811-1822`). It starts a new turn rather than resuming the parked one.

**Build**

1. **Durable runs.** `ai_employee_runs` (`schema/ai_employees.ts:106-129`) has `trigger` set to only `schedule|manual`, no cause or parent column, no step table and no reaper, so a crashed run stays `running` forever. Needed: an `ai_employee_run_steps` table and an `ai-employee-runs` queue keyed by `runId`.
2. **Per-step idempotency.** Today only `remind_boss` sends `aiemp-<runId>-<n>` (`runner:799`). A BullMQ retry would duplicate tasks, notes and follow-ups. Needed: a unique key `runId:stepNo` claimed before `executor.call`.
3. **Self-scheduled wake-ups.** v1 has only daily `HH:MM` duties inside a 60-minute window (`assistant-employees.util.ts:190-201`), one run per duty per day (`dutyOnceKey`, 36 h TTL), and a serial tick under one lock of tick − 10 s, about 290 s (`runner:187-211`). An outage longer than an hour skips that day's duty. Needed: an `ai_employee_wakeups` table, caps and catch-up.
4. **Event subscriptions** that turn an event into a debounced job (`trig:<employeeId>:<entity>`), with an hourly cap.
5. **Loop guard.** `ActorChannel` is only `{via, client}` (`shared/utils/actor-context.ts:10-15`), and nothing carries `causedBy` or depth. Needed: `{employeeId, runId, depth}`, stamped on events and on `ai_usage_logs`.

There is no `@Cron`/`@Interval` anywhere; about 34 services use `setInterval` plus a Redis lock. There are no Postgres advisory locks and no lock renewal.

---

## 4) Permission and safety model: reuse vs build

**Reuse**

- **Actor and scope checks.** `McpActor` is at `mcp-tool.util.ts:4-21`. `assertMcpScope` (`:23`) uses `*` matching; `.delete` covers `.write`, which covers `.read` (`mcp.constants.ts:80-95`).
- **Module switch and scope check in `call()`** (`mcp-executor.service.ts:297-362`). Audit rows carry `_via`/`_userId` (`:365-374`).
- **Role scopes:** `webMcpScopesForRole` (`webmcp.util.ts:49-58`). `webMcpToolDefs` never exposes delete or destructive tools (`:60-78`).
- **Agent policy:** `actionPolicy` returns `ui/read/auto/draft/confirm/deny` (`assistant-tools.ts:187-207`). Policy is checked again at confirm time (`assistant-agent.service.ts:1754,1791`). Holds are one-shot via GETDEL.
- **Business guards:** negotiation authority and pricing floors (`assistant-price.util.ts:129-148`), `runSalesGuards` (`sales-guards.util.ts:21-40`), don't-disturb (`followup-contact-guard.util.ts:29-51`), the 24-hour window and template fallback (`followup-lifecycle.service.ts:198-255`), banned words (`followup-rule-guard.util.ts`).
- **Budgets:** org $2.50/day, member $0.40/day (`assistant-budget.service.ts:18-21`), employee $0.20 default, $5 max (`assistant-employees.util.ts:18-19`).
- **v1 scope limits:** watched members only (`runner:695-708,781`), no past due dates (`:710-716`).

**Build**

- **Employee identity on the actor.** Today a v1 auto-write runs as `bossIds[0]` with hard-coded `leads/tasks/followups.write` scopes (`actorFor`).
  - ⚠ The infra report puts `actorFor` at `runner:835-845`, the permissions report at `833-843`.
- **A grants model.** Per-employee tool or scope grants with read/auto/confirm per tool, capped at the granter's own power. Per member, only 2 RBAC permissions can be granted today (`permissions.ts:82-85`).
- **A server-held approval token.** `requireConfirm` only checks `args.confirm === true`, so a model can satisfy it (`mcp-tool.util.ts:31-37`).
- **Durable holds** with named approvers, owner-set expiry, args re-checked at approval, and execution under the employee's grant rather than the approver's `*`.
  - Today a v1 hold runs with the approver's full scopes through `mcpActorFor(viewer)`, limited only by the allowlist. Any current `reportsTo` member can approve, and the captured `approverIds` are not checked.
  - ⚠ The infra report puts the confirm/GETDEL lines at `runner:580,593-616`; the permissions report puts them at `:548-550,577-581`. Both reports agree on what the code does.
- **Guards on MCP sends.** The MCP `send_message` path (`mcp-executor.service.ts:1113+`) runs **none** of the sales, banned-word, don't-disturb or 24-hour checks.
- **An append-only action journal** (hash chain, before/after state, grant id, approval id). `logAudit` is best-effort, wrapped in try/catch (`mcp-keys.service.ts:252-270`), stores no result, and is deleted with the org.
- **Generic undo.** Today undo covers only some assistant kinds within 24 h (`assistant-history.service.ts:348-447`) and FMS setup changes (latest change only, last 200 rows; `task-engine-setup-history.service.ts:191-215`).
- **Separation.** An employee must never manage employees, roles, members, AI or WebMCP settings, billing or MCP keys, and must never approve its own or another employee's holds.

---

## 5) Top risks specific to this codebase

1. **"Act as owner" means `*` with no guards.** Owner scopes are `*`, and MCP sends skip every customer guard. One wrong grant lets a model message customers with no don't-disturb, 24-hour window or banned-word checks.
2. **Self-triggering loops.** The employee's own actions fire `lead.created`, `team.outbound_message`, `operations.form.submitted`, `task.brief.ready`, `vendor.detected` and `ai.usage.logged`, and nothing marks which employee caused them.
3. **Duplicate side effects on retry.** BullMQ retries 3 times by default and writes are not idempotent. A resumed run could resend a message or proforma twice.
4. **Approval escalates privilege.** A v1 hold runs with the approver's full scopes and does not re-check the args against the watched members.
5. **Lost state.** Holds live in Redis with a TTL and events are in-process. A Redis flush or a deploy (Coolify auto-deploys on every push) drops pending approvals and in-flight triggers.
6. **Volume and cost.** `inbound_text.saved` fires on every customer text. Waking employees on it without debounce and caps would hit the 2-CPU prod DB and the AI budget. `ai_usage_logs` has no employee or run id for per-employee reporting.
7. **Model-satisfiable confirms.** Any tool guarded only by `requireConfirm` (`delete_lead`, `approve_ops_purchase_order`, `delete_ai_employee`) is effectively unguarded for an AI caller.
8. **Inconsistent tiering** of `create_followup` and the AI on/off switches. Different runtimes would treat the same power differently.
9. **Repo rules add work to every change:** every new setting needs a web control and i18n entries; every page needs an MCP hints entry (`frontend/src/components/mcp-hints/hints.ts`, `node scripts/check-mcp-hints.mjs`); all app text must be in English.

---

## 6) Open questions for the owner

1. What is the highest power an employee can ever be granted? Are deletes, billing, team/role changes and AI or WebMCP settings permanently off-limits, even at "owner level"?
2. Should employee customer messages go through the same guards as the bot (24-hour window, don't-disturb, banned words, price floor), and send from which number and under which name?
3. Does `create_followup` count as customer contact, so that it needs the customer-message grant?
4. Who can approve: any boss, a named approver, or two people for high tiers? What is the default hold expiry?
5. Should "always allow this" on an approval turn into a standing grant with limits?
6. May employees spend real money (IndiaMART buylead purchases, Meta boosts, AI-heavy bulk jobs), and up to what amount per day?
7. What are the default daily caps per employee (spend, messages, writes per tool)? Keep $0.20/day or raise it?
8. Which events matter first (new lead, customer reply, task overdue, stage change, proforma accepted, missed call, number disconnected)?
9. May an employee schedule its own wake-ups, and how many, how often?
10. Should team members and customers see actions labelled "AI Employee <name>", or as the boss they act for?
11. How long should the undo window be? Should actions that cannot be undone (sends, payments) always need approval?
12. Which org pilots v2, and does it start in shadow mode (propose only)?