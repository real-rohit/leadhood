# Task Engine — Phase 1 plan (web only)

Owner: Ranveer · Started: 13 Oct 2026 · Source spec: "VentaIQ Task Engine — Developer Spec" (Ankit sir), plus his 5 mobile mockups.

Phase 1 delivers the **Production FMS on the web**. A block's chain runs from BLOCK FORM to Dispatch. Each step is a task. When a worker submits that step's Ops Form, the task closes and the next step's task is created for the right people with a due date. Late tasks climb an escalation ladder. Workers use ventaiq.in in their phone browser. Ankit sir and Saurabh use it on desktop.

**Phase 2** (Ankit sir's 12-screen UI: checklists, delegation, help slip v2, WhatsApp replies, scoreboard, Kaam pakdo) is planned in [task-engine-phase2-plan.md](task-engine-phase2-plan.md).

**Out of scope for Phase 1:** Flutter app, Sales FMS, voice tasks, WhatsApp "Office Kaam" group tasks, MIS / Monday 1-on-1, checklist templates, export chain. The schema below is built so these slot in later without migrations to existing columns.

---

## 1. Owner decisions (13 Oct 2026)

| Topic | Decision |
|---|---|
| Platform | Web only for now. No Flutter work |
| Configurability | **Everything owner-set from a settings page**: steps, forms, routing, who does each step, SLA, alert ladder, reasons, WhatsApp number, holidays. Nothing hardcoded |
| Who does a step | One person or many. Default for many: **"sabko dikhe, jo pehle bhare"** (everyone sees it, first submitter gets it) |
| Atka hai (blocked) | **Still counts as late**. The clock does not stop |
| Tenex / Vacuum | Two separate forms (TENEX `935ec10b`, Vacuum `059e7dc6`) |
| Working days | No weekly off by default. Owner can add holidays |
| Staff phone numbers | Correct in VentaIQ (`users.profile.whatsappNumber`). Where missing, show **"Number not available"** and skip the WhatsApp alert |
| Task title | `Step · Block number` (e.g. `Tenex · 10/2472-A`). Never `[Ops] … — …` |

---

## 2. What already exists and gets reused

| Need | Existing piece | Note |
|---|---|---|
| Task storage, Open / Pending / Done-on-time / Done-delayed | `tasks` table, `classifySegment()` in [task-recurrence.util.ts](../backend/src/modules/tasks/task-recurrence.util.ts) | Extend, don't replace. Ops tasks use `source = 'operations'` (bucket already exists in `taskBucketCondition`) |
| Block refs inside a submission (lookup ids, block numbers, repeat slots) | `collectBlockRefs()` in [forms.service.ts:187](../backend/src/modules/operations/forms/forms.service.ts#L187) | Export it and reuse in the engine |
| Form submit | `FormsService.submitForm()` [forms.service.ts:524](../backend/src/modules/operations/forms/forms.service.ts#L524) | Emits **no event today**. Add one after commit |
| Event bus | `EventEmitterModule` in `core/events/events.module.ts` | Event name `operations:form:submitted` per `docs/event_naming_conventions.md` |
| Repeating jobs | BullMQ repeatable jobs (pattern in `followups.worker.ts`) | New `task-engine` queue |
| Staff WhatsApp alerts | `sendAgentWhatsAppNotification()` in inbox.service.ts (default notifier instance `isDefaultAgentNotifier`, outbound queue) | Move into a shared helper. Engine settings can override the instance |
| In-app notifications | `NotificationsService` | Bell + realtime |
| Old ops-task upsert | `upsertOpsStageTask()` in escalation-task.service.ts (no callers) | Delete once the engine lands. It makes the `[Ops]` titles the owner dislikes |
| Block stage view | `blockWorkProgress()` (guesses steps by form-name regex) | Replace with engine data in slice 7 |
| Worker-only menu | `allowedNavSections` + redirect in [dashboard/layout.tsx](../frontend/src/app/dashboard/layout.tsx) | Add a `my_work` nav section |
| Form renderer | [OpsDynamicForm.tsx](../frontend/src/components/operations/OpsDynamicForm.tsx) | Needs an initial-values prop for block prefill (verify in slice 5) |

**History:** a stage-based Ops Flows FMS was retired on 15 Sep 2026 (commit `957fd91d`, migration `0099`). Forms lived inside flow stages. This engine is different: forms stay standalone, and the engine only **listens** to submissions. Nothing about filling a form changes for workers.

---

## 3. Data model (migration `0153_task_engine.sql`)

### 3.1 New tables

**`process_templates`**: one chain (Production now; Sales / Export later)

| Column | Type | Note |
|---|---|---|
| id, organization_id | uuid | |
| name | varchar | "Production" |
| kind | varchar | `fms` \| `checklist` |
| subject_type | varchar | `block` \| `lead` \| `order` \| `none` |
| start_form_id | uuid → ops_forms | BLOCK FORM. A submission here starts an instance |
| subject_key_field | varchar | Payload key holding the subject id (`block_number`) |
| info_fields | jsonb string[] | Start-form fields shown on the task card (Marka, Mines no., Weight…) |
| active | bool | |
| created_at, updated_at, deleted_at | timestamptz | |

**`process_steps`**

| Column | Type | Note |
|---|---|---|
| id, organization_id, template_id | uuid | |
| key | varchar | Stable slug used by rules (`tenex`, `fiber_alaska`) |
| name | varchar | Shown in the task title |
| seq | int | Display / "Step 2 / 10" order |
| form_ids | jsonb uuid[] | One or more forms that complete this step (Cutting has two) |
| assignee_mode | varchar | `anyone` (default) \| `load` \| `fixed` |
| assignee_user_ids | jsonb uuid[] | One or many |
| sla_hours | int, nullable | null = no deadline (Dispatch) |
| sla_from | varchar | `chain_start` \| `prev_done` \| `step_done` |
| sla_anchor_step_keys | jsonb string[] | For `step_done`: latest done/skip among these steps (Cutting = Tenex/Vacuum + 10 din, even when Dressing sits between). Falls back to `prev_done` when none of them ran |
| proof | varchar | `form` \| `photo` \| `none`. `form` blocks manual Complete |
| kitting_items | jsonb string[] | Manual tick list before Ho gaya |
| next_rules | jsonb | See 3.3 |
| active | bool | Inactive steps are skipped automatically |

**`process_instances`**: one per block (or piece after Dressing)

| Column | Type | Note |
|---|---|---|
| id, organization_id, template_id | uuid | |
| subject_key | varchar | Normalised block number |
| subject_submission_id | uuid → ops_form_submissions | The BLOCK FORM slip |
| parent_instance_id | uuid, nullable | Set for Dressing pieces |
| current_step_id | uuid, nullable | |
| status | varchar | `running` \| `done` \| `split` \| `stopped` |
| started_at, ended_at | timestamptz | `ended_at − started_at` = buy-to-sale days |
| metadata | jsonb | |

Unique index: `(organization_id, template_id, subject_submission_id)`.

**`task_events`**: append-only log

`id, organization_id, task_id, instance_id, actor_id (nullable = system), event, note, data jsonb, created_at`

Events: `created`, `done`, `skipped`, `auto_skipped`, `blocked`, `unblocked`, `reassigned`, `escalated`, `reminded`, `notify_skipped_no_phone`, `reopened`.

### 3.2 Changes to `tasks`

- Add `'skipped'` to the `task_status` enum.
- New nullable columns: `process_instance_id`, `process_step_id`, `form_submission_id`, `escalation_level smallint default 0`, `candidate_user_ids jsonb` (GIN index).
- Skip reason, block reason, help-slip link and kitting ticks go in `metadata`.
- Ops tasks: `task_type = 'fms'`, `source = 'operations'`. Help slips: `task_type = 'help_slip'`, `source = 'operations'`, `metadata.parentTaskId`.
- **`anyone` mode:** `assigned_to_id = null` and `candidate_user_ids = [...]`. "My tasks" matches either column. On done, `assigned_to_id` = the submitter.
- Every existing lead-task query must keep excluding these. Add `task_type <> 'fms' AND task_type <> 'help_slip'` wherever the agent / escalation buckets are built, and add a test.

### 3.3 Routing rules (`next_rules`)

Evaluated top to bottom against the submitted payload. The first match wins. `when: null` is the default.

```json
[
  { "when": { "formId": "106f01d0-…", "field": null }, "go": "fiber_italian" },
  { "when": { "field": "next_action", "op": "in", "value": ["Tenex"] }, "go": "tenex" },
  { "when": { "field": "next_action", "op": "eq", "value": "Vaccum" }, "go": "vacuum" },
  { "when": { "field": "destination", "op": "eq", "value": "Dusri factory" }, "go": "@stop" },
  { "when": null, "go": "dressing" }
]
```

- `formId` match handles two-form steps (Cutting: 21/14 Blade → Alaska, Thin wire → Imported).
- `op` reuses the Ops `showIf` operators (`eq`, `neq`, `in`, `truthy`, `falsy`). Legacy option "10 Blade" is handled with `in`.
- Special targets: `@end` (chain done) and `@stop` (chain stops, e.g. transfer to another factory).
- The settings UI builds rules from the chosen form's select fields, with no typing of keys.

### 3.4 Org settings (`organizations.settings.taskEngine`)

```jsonc
{
  "escalationLadder": [
    { "afterHours": 0,  "notify": ["assignee"], "channels": ["inapp"] },
    { "afterHours": 24, "notify": ["assignee"], "channels": ["inapp", "whatsapp"] },
    { "afterHours": 48, "notify": ["users"], "userIds": ["<saurabh>"], "channels": ["inapp", "whatsapp"] },
    { "afterHours": 72, "notify": ["users"], "userIds": ["<ankit>"],  "channels": ["whatsapp"] }
  ],
  "helpSlip": {
    "reasons": ["Maal (chemical) khatam", "Machine kharab", "Bijli / labour nahi", "Block nahi mil raha", "Kuch aur"],
    "routeToUserIds": ["<saurabh>"],
    "escalateAfterHours": 2,
    "escalateToUserIds": ["<ankit>"]
  },
  "skipReasons": ["Is maal mein nahi lagta", "Pehle ho chuka", "Kuch aur"],
  "notifierInstanceId": null,          // null = org default agent notifier
  "alerts": { "morningDigestAt": "08:00", "eveningSummaryAt": "19:00", "maxPerUserPerDay": 10,
              "newTask": true, "late": true, "helpSlip": true },
  "workingDays": [0, 1, 2, 3, 4, 5, 6], // no weekly off by default
  "holidays": [{ "date": "2026-11-08", "label": "Diwali" }],
  "leaves": [{ "userId": "…", "from": "2026-10-20", "to": "2026-10-22", "backupUserId": "…" }]
}
```

The ladder, reasons, people and times are all edited from the settings page (section 5.1).

---

## 4. Engine behaviour

New module `backend/src/modules/task-engine/`: `TaskEngineService`, `TaskEngineSettingsService`, `TaskEngineScheduler` (BullMQ), `rules.util.ts`, `sla.util.ts`, controller.

### 4.1 Form submitted → next task

`submitForm()` emits `operations:form:submitted { orgId, formId, submissionId, submittedBy, createdAt, payload, spawnedSubmissionIds }` **after** its transaction commits. The engine handles it asynchronously and never blocks or fails the submit.

1. **Idempotency.** Skip if a `task_events` row already references this submission.
2. **Start form?** If `formId` is a template's `start_form_id`, create the instance, mark the virtual "Block aaya" step done, and route to the next step.
3. **Find blocks.** `collectBlockRefs(payload)` gives block slip ids or numbers. Map them to running instances. One Thin-wire trolley submit can carry several blocks, so loop over each one.
4. **Find the step.** That is the active step whose `form_ids` contains `formId`.
5. **Close the task.**
   - Open task for (instance, step) → `done`: `completed_at` = submission time, `form_submission_id`, `assigned_to_id` = submitter.
   - No open task, and the step is **ahead** of the current step → mark the open task and any steps between as `skipped`, reason `auto: aage ka form bhara`. Log `auto_skipped`.
   - The step is **behind** the current step (old step re-filled) → log only, change nothing.
6. **Route.** Evaluate `next_rules`. Create the next task with assignees from the step (leave/backup applied) and `due_at` from `sla.util` (see 4.4).
7. **End.** `@end` → instance `done`, `ended_at` set. `@stop` → instance `stopped`.
8. **Dressing split.** If the submission spawned piece slips (`lookupSpawnPieces`), create one child instance per piece (`parent_instance_id` = original). Each child starts at the routed step (Cutting). The parent becomes `split`.
9. Realtime `tasks:updated` + "naya kaam" notification to the new assignees.

**Submission deleted** (`operations:form:submission_deleted`): reopen the task it closed. Delete the next task only if it is still untouched. Log `reopened`. This is the PC "undo".
**Submission edited:** if the edit changes where the step's rules send the block (e.g. Challan Warehouse → Customer) and nobody has started the next task, the slip's run is undone and routed again with the new answers (deadlines still count from the original submit; `reopened` note "Entry badli — rasta dobara tay hua"). Once the next task is under way, or the slip started a block / Dressing pieces, the route stays and the edit is logged (`form_logged`, `reroute: kept`).

### 4.2 Teen button

| Button | API | Effect |
|---|---|---|
| Ho gaya | (form submit) | Task drawer opens the step form with the block prefilled. Submit runs 4.1. Manual `POST /tasks/:id/complete` is **rejected** when `proof = 'form'` |
| Zarurat nahi | `POST /task-engine/tasks/:id/skip { reason }` | Task `skipped`, then route with the default rule (no payload). The next step's SLA counts from now |
| Atka hai | `POST /task-engine/tasks/:id/block { reason, need, etaDays }` | Task `blocked` (**still late-counted**), plus a `help_slip` task for `helpSlip.routeToUserIds`, plus an instant alert. `POST …/unblock` when sorted |

### 4.3 Scheduler (`task-engine` queue)

| Job | Every | Does |
|---|---|---|
| `escalate` | 15 min | For open `fms` tasks past due: compute the ladder level from hours late. If it is above `escalation_level`, notify that level and bump it. Log `escalated` |
| `help-slip-escalate` | 15 min | Help slip open longer than `escalateAfterHours` → notify `escalateToUserIds` once |
| `morning-digest` | org TZ, `morningDigestAt` | "Aaj 7 kaam, 2 late. Pehle: Tenex 8/2370-A" to each person with open tasks |
| `evening-summary` | org TZ, `eveningSummaryAt` | Done / late / busiest stage to the owner |

A per-user daily cap (`maxPerUserPerDay`) folds extra alerts into the next digest.

### 4.4 SLA calculation (`sla.util.ts`, pure, unit-tested)

- Base = instance `started_at` (`chain_start`) or the previous step's done/skip time (`prev_done`).
- Add `sla_hours`, skipping dates that are holidays or not in `workingDays`, in the org timezone.
- Late hours = `now − due_at`. Blocked tasks are included.

### 4.5 WhatsApp sending

- Shared helper `sendStaffWhatsApp(orgId, userId, text)`. It uses `taskEngine.notifierInstanceId` or the default agent notifier instance, through the existing outbound queue.
- No `profile.whatsappNumber` → skip, log `notify_skipped_no_phone`, and the UI shows "Number not available".

---

## 5. Web screens

### 5.1 Settings → Task Engine (`/dashboard/settings/task-engine`, owner/admin)
- **Chain:** ordered step list. Per step: name, form(s) picker, people (one or many) + mode, days + "kab se gine", proof, kitting items, active toggle, routing rule builder. A Production template is seeded from the spec but every value is editable.
- **Alerts:** ladder rows (hours → who → channels), WhatsApp number picker, digest times, daily cap, alert toggles.
- **Reasons:** help-slip reasons, help-slip route + escalation, skip reasons.
- **Holidays & leave:** date list, per-person leave with backup.
- **Missing numbers:** members with no WhatsApp number, with a link to edit.

### 5.2 Mera kaam (`/dashboard/my-work`), phone-first (mockup 1)
- Counts: Late · Aaj · Time par %.
- Sections: "Late — pehle yeh" (oldest first), "Aaj karna hai", "Aage".
- Card: `Step · Block`, quality · route, "Block aaya 1 Oct · 11 Oct tak tha", late badge.
- New nav section `my_work`. Workers get `allowedNavSections = ['my_work']`, so they land here and see nothing else.

### 5.3 Task drawer (mockups 2 & 3)
- Header: title, "Step n / N", due bar (red when late).
- Block info from the start form (`info_fields`), with a link to Block ka safar.
- Kitting ticks. Unticked items disable Ho gaya.
- Embedded `OpsDynamicForm` with the block lookup prefilled. For two-form steps, show a switch between the forms.
- Buttons: **Ho gaya — form bhejo**, Zarurat nahi (reason sheet), Atka hai (help-slip sheet).
- Footer: "Done ke baad apne aap: Fiber Italian → Sukhdev, 2 din mein".
- Form drafts saved to `localStorage` (try/catch) so a dropped network does not lose input.

### 5.4 Tasks page category switch (`/dashboard/tasks`)
- Top switch: **Sab · Sales · Operations · Office**. Counts come per category, so factory tasks are not buried under ~2000 lead escalations.
- Operations view: ops card (title, block, step, late, three buttons → drawer), filters for Stage / Banda / Block. The assignee list shows only people on active steps.
- Remove the old "Open ops job" button and the `opsRecordId` branch.
- Rename "Lead Action Tasks" to "Tasks".
- Defaults by person: workers → Operations, Palak → Sales, Saurabh / owner → Sab.

### 5.5 Block ka safar (`/dashboard/operations/blocks/[instanceId]`, mockup 4)
Counts (Ho gaye / Late / Baaki), then the timeline. Each step shows who did it, when, its due date, skipped steps struck through with the reason, the current step highlighted, and future steps greyed with their planned person and time.

### 5.6 Production board (`/dashboard/operations/board`, owner + PC)
One column per step with its block count. A column turns red when any block in it is over time. Below: the "Atke hue" list and per-person late counts. Clicking a column lists its blocks.

---

## 6. Build slices

Each slice is one commit on `ranveer`, tested before the next one starts. Go live only after slice 4, starting with 2–3 workers.

| # | Slice | Contents | Done when |
|---|---|---|---|
| 1 | Schema + settings API | Migration 0153, Drizzle schema, `TaskEngineSettingsService`, CRUD for templates/steps/settings, Production seed (dry-run listing the forms it maps). Exclude `fms` / `help_slip` from lead buckets | Migration runs locally. Lead tasks page counts unchanged. Seed shows every spec form id resolved. Each step form confirmed to carry a block lookup |
| 2 | Engine core | Submit event, 4.1 steps 1–9, `rules.util`, `sla.util`, delete → reopen, block Complete for form-proof steps | Unit tests for rules and SLA. Local runs of spec acceptance items 1, 2, 4, 5, 7, 8, 9, 10 pass |
| 3 | Skip / Atka / ladder / alerts | Skip and block APIs, help slips, scheduler jobs, shared WhatsApp helper, no-phone handling | Fake-clock test: day 11 red, +48 h PC alert, +72 h owner alert. Help slip escalates after 2 h. Missing number logs instead of failing |
| 4 | Go-live migration | Script: for each BLOCK FORM slip, the furthest configured step with a submission is the current step. Create the next task with `due_at` = today + SLA (no backlog). `--dry-run` prints a table, `--apply` writes | Prod dry-run reviewed by Ankit sir ("haan, sahi stage"). No false red on day 1 |
| 5 | Mera kaam + task drawer | 5.2, 5.3, `my_work` nav section, form prefill | Run on a phone browser: open task → submit → card disappears → next person sees it |
| 6 | Tasks page categories | 5.4 | Sales/lead view identical to today. Operations view lists engine tasks |
| 7 | Settings UI + Block ka safar + board | 5.1, 5.5, 5.6. Retire `blockWorkProgress` and `upsertOpsStageTask` | Owner changes a step's person and SLA without a developer. The next task uses the new values |

The settings **API** lands in slice 1 so slices 2–6 can be driven by seed data. The settings **UI** is slice 7. If the owner needs to change people before then, Claude can edit the settings through MCP.

Rough effort: slices 1–3 ≈ 4–5 days, slice 4 ≈ 1 day, slices 5–7 ≈ 4–5 days.

---

## 7. Spec acceptance list (Phase 1) → where it is covered

| Check | Slice |
|---|---|
| New block via BLOCK ARRIVAL / BLOCK FORM → Gantry task, 2 days | 2 |
| Gantry Stock "Tenex" → Tenex task, due = arrival + 10 days | 2 |
| Tenex day 11 red, day 13 PC alert | 3 |
| Cutting 21/14 Blade → Fyber Alaska task | 2 |
| Thin wire, 3 blocks in a trolley → 3 Fiber Italian tasks | 2 |
| Vacuum "Zarurat nahi" → Dressing now, journey shows Vacuum grey | 3, 7 |
| Dressing into 2 pieces → 2 Cutting tasks | 2 |
| Polish form filled without opening the task → middle steps auto-skip, chain at Challan | 2 |
| Challan destination "Customer" → Dispatch, Warehouse skipped | 2 |
| After Dispatch, journey shows buy-to-sale days | 2, 7 |
| Go-live: old blocks at the right stage, no false red | 4 |
| No rupee on any screen | 5–7 |

---

## 8. Progress log

**Slice 1 — done (13 Oct 2026).** Migration `0153_task_engine`, schema in `core/database/schema/task_engine.ts`, module `modules/task-engine/` (settings + templates services, controller under `/task-engine`), Production seed with dry-run report, `rules.util` with tests. Seed applies the template **inactive** so the owner checks people and forms first.

Endpoints: `GET/PUT /task-engine/settings` · `GET /task-engine/templates` · `POST /task-engine/templates/seed-production[?apply=true]` · `GET/PATCH /task-engine/templates/:id` · `POST /task-engine/templates/:id/steps` · `PUT …/steps/order` · `PATCH/DELETE …/steps/:stepId`. Reads need `view_operations`, writes `manage_operations`.

Lead task buckets needed no change: `agent` / `ai_escalation` / `human_escalation` / `office` all filter on `task_type` = `escalation_follow_up` / `human_owned_follow_up`, so `fms` and `help_slip` never enter them. They show under **Operations** and **All**.

**Slice 2 — done (13 Oct 2026).** `TaskEngineService` listens to `operations.form.submitted` / `operations.form.submission_deleted` (emitted by `OpsFormsService` after commit; restore re-emits submitted). Behaviour as in §4.1, plus:
- Block refs come only from fields that look up the start form (and their repeat slots `key_1…`) or a field named like `subject_key_field` — photo keys and other lookups are ignored (`subjects.util`).
- A later form filled directly skips steps along the **shortest rule route** from the open step (`stepPathAhead`). Skipped and directly-done steps get closed task rows so the block's history is complete.
- Inactive steps are passed through by their default rule. No matching rule leaves the block with no open task and logs it (the weekly "anaath" check will surface it).
- Dressing pieces start at the routed step, keep the parent's arrival time (`chain_start`, buy-to-sale) and inherit its Tenex/Vacuum time for `step_done`.
- Each slip and each block is processed under an advisory lock; a slip with engine events (and no later `reopened`) is never processed twice.
- Undo reverses only what the latest processing of that slip did: next task removed if untouched, closed task reopened with its old people, split/ended block reopened, chains it started stopped.
- `POST /tasks/:id/complete` rejects `fms` tasks unless the step's proof is `none`.

Checked with `scripts/smoke-task-engine.ts` (local DB only; builds and deletes its own org): 29/29, covering acceptance items 1, 2, 4, 5, 7, 8, 9, 10 plus undo/restore, duplicate events, BLOCK ARRIVAL subform rows, pre-go-live blocks, inactive steps and holidays.

**Slice 3 — done (13 Oct 2026).**
- `POST /task-engine/tasks/:id/skip { reason, note? }` → step `skipped`, chain moves on by the default rule, next SLA counts from now.
- `POST /task-engine/tasks/:id/block { reason, need?, etaDays? }` → task `blocked` (still late-counted), plus a `help_slip` task for `helpSlip.routeToUserIds` (org owners if none set), bell + WhatsApp. Slips carry `metadata.parentTaskId` and never a `process_instance_id`.
- `POST /task-engine/help-slips/:id/resolve { note? }` → slip done, blocked task back to open, its people told. A form submitted or skip while blocked closes the slip itself.
- Only the task's people (assignee / candidates) or owner/admin/manager may act. The generic `/tasks/:id/complete` refuses `help_slip` and form-proof `fms` tasks.
- Scheduler: BullMQ queue `task-engine`, job `tick` every 15 min, only for orgs with an active chain. Late ladder alerts **only the highest rung newly reached** (no burst after downtime) and groups lines per person. Help slips chase `escalateToUserIds` once after `escalateAfterHours`. Morning list / evening summary are claimed once per day and sent only within 2 h of the set time (a late deploy skips that day, it does not send at 3 pm).
- Alerts go out after commit through `TaskEngineNotifierService`: bell (+FCM) as `task_due`, WhatsApp via the `outbound-messages` queue (`isAgentNotification`) from `notifierInstanceId` or the org's default agent notifier. No number → `notify_skipped_no_phone`; daily cap or no notifier → `notify_skipped`. Each WhatsApp send is logged as `reminded` (that log drives the cap).

Smoke test now 55/55: adds acceptance 3 and 6, permissions, help slip route/escalate/resolve/auto-close, "number not available", repeat-alert guard, morning window, evening summary, daily cap.

**Slice 4 — done (13 Oct 2026).** `POST /task-engine/templates/:id/go-live[?apply=true] { staleDays?, excludeBlockIds? }` (owner/admin).
- Planner (`utils/golive.util.ts`, pure): per BLOCK FORM slip, the **furthest configured step** with a slip about that block (by lookup link, else a unique block number) is where it stands; that slip's own answers route the next step (Gantry → Cutting, Challan → Customer…). Dispatched → `done`, other factory → `stopped`, cut into pieces → `split` (pieces carry on; a piece with no slip of its own stands right after Dressing). `staleDays` marks long-quiet blocks `stale` (left out); blocks already followed are `has_chain`.
- Dry-run returns a summary (by status, tasks to open per step, steps with no people / no form) and one row per block: number, quality, last step, next step, its people, due date. Nothing is written.
- Apply writes every block's chain in one transaction (parents before pieces), opens the next task due **from today**, and records `metadata.goLiveAt`. For those blocks every later deadline counts from no earlier than go-live, so "block aane se 10 din" never turns them red on day 2. No "Naya kaam" bells at go-live; the next morning list covers it. Re-running apply only adds blocks that are new since.

### Go-live runbook (prod)
1. Deploy. Migration `0153` runs; nothing changes while no chain is active.
2. `POST /task-engine/templates/seed-production` → read the report; then `?apply=true`. The chain is saved **inactive**.
3. Fill people and forms the report flagged (Settings, or `PATCH …/steps/:id`): Fiber Italian / Sample Polish forms, Warehouse people, help-slip route, ladder 48 h / 72 h people, WhatsApp number.
4. `POST …/go-live` (dry-run, try `staleDays: 60`) → share the rows with Ankit sir; collect blocks to leave out.
5. `POST …/go-live?apply=true` with the agreed `staleDays` / `excludeBlockIds`.
6. `PATCH /task-engine/templates/:id { active: true }`.
7. Run step 5 once more (catches blocks that arrived between 5 and 6).

Smoke test now 73/73: adds the go-live story (just-arrived, mid-chain, challan to customer, sold, other factory, split + pieces, stale, excluded, already-followed), no late task on day 1, no bell flood, idempotent re-apply, and a migrated block's next "block aane se" deadline counting from go-live.

**Slice 5 — done (13 Oct 2026).** Worker web screens, phone-first.
- Backend (`TaskEngineWorkService`): `GET /task-engine/status` (is a chain active — gates the sidebar), `GET /task-engine/my-work` (my open FMS tasks incl. "sabko dikhe", help slips I hold, counts: late / today / this week's on-time %), `GET /task-engine/tasks/:id` (block info from the start form's `info_fields`, kitting, each step form with the block **prefilled** — start-form lookups get the block slip id, a repeat count field gets 1, a text field named like the subject key gets the number — and "done ke baad" preview per form), `PUT /task-engine/tasks/:id/kitting`. Access: the task's people or owner/admin/manager.
- "Step n / N" counts the block's own route (start → this step, then default rules to the end), not both branches.
- Frontend: `/dashboard/my-work` (counts, help slips with "Hal ho gaya", Late → Aaj → Aage, live refresh on `task:updated`), `TaskDrawer` (deadline bar, block info, taiyari checklist that gates "Ho gaya", `OpsDynamicForm` with prefill and a localStorage draft, form switch for two-form steps, Zarurat nahi / Atka hai modals). "Ho gaya" is the normal form submit; the engine closes the task.
- New nav section `my-work` (backend + frontend lists). Sidebar shows **Mera kaam** only when the org has an active chain; a worker restricted to `['my-work']` lands there.
- Checked in a real browser (local backend + frontend, phone viewport, temporary demo user in the local demo org, removed afterwards): list, drawer, Atka modal, and an end-to-end Vacuum submit that removed the card and opened Dressing. Dark-theme contrast fixed on the taiyari box and deadline bar.

**Slice 6 — done (13 Oct 2026).** Tasks page areas.
- `GET /tasks` and `/tasks/summary` take `area=sales|operations|office` (mutually exclusive: operations = `source='operations'`; office = owner-created Workplace, not MCP; sales = the rest). Summary adds `byArea` {open, pending, mine}.
- "Mine", team scope and the Assignee filter now also match `candidate_user_ids`, so "sabko dikhe" factory tasks reach everyone listed (they used to be invisible to agents because `assigned_to_id` is null).
- List items add `blockNumber`, `stepKey`, `processInstanceId`, `sharedCount`, `helpParentTaskId` (old `opsRecordId` fields kept for MCP callers).
- Frontend: area switch **Sab · Sales · Operations · Office** with counts (remembered per browser, read after mount), title "Tasks", Type / Phone-country filters hidden on Operations, factory rows (`FactoryTaskRow`: Kholo → task drawer; help slip → "Hal ho gaya"), no Complete on factory rows. The dead "Open ops job" button is gone; leftover `[Ops]` tasks from the retired flows can now be Completed.
- **Visibility note:** a `manager` sees only their team on the Tasks page. For the PC (Saurabh) to see all factory work, either make him `admin` or set the workers to report to him.
- Checked in a browser as an admin (desktop): switch counts, Operations list, drawer from the Tasks page, Sales with no factory rows.

**Slice 7 — done (13 Oct 2026). Phase 1 complete.**
- Backend `TaskEngineBoardService`: `GET /task-engine/board` (owner/admin/manager: blocks per stage with late/blocked, stuck list worst-first, per-person open/late/blocked + this week's done, % done late, skips; totals), `GET /task-engine/blocks?q=` (search by block number), `GET /task-engine/blocks/:instanceId` (journey: Block aaya → steps with who/when/due/late/skip reason, a piece shows its parent block's steps, go-live note, then the default route ahead with people and how each deadline counts), `GET /task-engine/notifier-options` (owner: org WhatsApp numbers).
- Web: `/dashboard/operations/task-engine` (tabs: **Chain** — start form, info fields, on/off with a go-live reminder, per-step forms / people / mode / days / "kab se gine" / proof / taiyari / dropdown rule builder, add / delete / reorder, Production seed with report; **Alerts aur WhatsApp** — ladder rows, number picker, digest times, daily cap, toggles, help-slip route + escalation, members with "Number not available"; **Reasons aur chhutti** — skip / help reasons, working days, holidays, leave with backup; **Go-live** — report, untick blocks to leave out, confirm + apply). `/dashboard/operations/board`, `/dashboard/operations/blocks` (search) and `/dashboard/operations/blocks/[id]` (journey, phone-first). Entry buttons on the Operations Forms page; "Is block ka poora safar dekho" in the task drawer. Users restricted to `my-work` can open block journeys.
- Removed the dead `upsertOpsStageTask` (source of the `[Ops] …` titles). `blockWorkProgress` stays: the Forms page still uses it and it works without the engine.
- Checked in a browser as an admin: board, settings chain (Cutting rules), alerts, go-live report (mid-chain old block → Dressing for Ganesh, 120-day-quiet block left out, followed blocks untouched), journey, and an edit → Save → reload round trip.

### Go-live runbook (with the UI)
1. Deploy (`ranveer` → master). Migration `0153` runs; nothing changes while no chain is on.
2. Operations → **Factory kaam settings** → Chain: "Pehle report dekho" → "Chain banao" (saved **off**).
3. Fix what the report flagged: link Fiber Italian / Sample Polish forms once they exist, people on every step (Warehouse), Alerts tab (ladder 48 h / 72 h people, help-slip PC, WhatsApp number), holidays if any. Make Saurabh `admin` or set workers to report to him.
4. Go-live tab: "Report banao" (try 60 days), share the table with Ankit sir, untick blocks to leave out.
5. Apply → Chain tab: switch **Chalu** → Go-live Apply once more.
6. Give factory workers nav access `my-work` only; add the page to their phone home screen.

Smoke test 107/107.

Found while building slice 1 (live account, 13 Oct):
- **Fyber Italian (`414290e3`) and Sample Polish (`d26d0a39`) do not exist** in the live forms list. Those two steps seed with no form and need a form linked in Settings before the Imported route can close them.
- "Cutting 21/14 Blade" is now named "Cutting 21/10 Blade" (same id `98d8003e`). Its machine field `new_field_5` has options 21 Blade / 14 Blade.
- Every step form links the block through a lookup to BLOCK FORM, except Dispatch, where `block_number` is a **text** field. The engine must match Dispatch by normalised block number.
- BLOCK ARRIVAL FORM creates BLOCK FORM rows through a subform. Those child ids come back as `nested.ids` inside `submitForm()`; the submit event must carry them so each block starts its chain.
- Dressing pieces are inserted with `linked_submission_ids = [parent, dressingSubmission]`, so the engine can find them without changing the split code.
- Members are matched by first name ("Ganesh"). Zero or several matches are left blank for the owner.

## 8b. MCP tools (Claude / ChatGPT Live Connect) — done (13 Oct 2026)

Ankit sir runs most of the CRM from Claude/ChatGPT over MCP. The Task Engine gets its own tool set so he can read the factory and change the chain by talking.

**Files** — `modules/mcp/mcp-task-engine.tools.ts` (`MCP_TASK_ENGINE_TOOLS`, spread into `MCP_TOOLS`) and `modules/mcp/mcp-task-engine.executor.ts` (`McpTaskEngineExecutor.handles / dispatch`, called from the executor's default branch before coverage). `McpModule` imports `TaskEngineModule`. The catalog spec reads the new executor too.

**Access** — every tool keeps the web's rules: MCP scope (`operations.read` / `operations.write`) **and** the CRM permission (`view_operations`, `manage_operations` for chain/settings/go-live, `submit_operations` for worker actions, whose task-level check stays in the engine). Board stays owner/admin/manager. `go_live_apply` needs `confirm: true`.

| Tool | Scope | Permission | Wraps |
|---|---|---|---|
| `get_task_engine_setup` | read | view | templates + steps (people / forms named), settings, missing numbers, warnings |
| `get_production_board` | read | view (manager+) | `TaskEngineBoardService.board` |
| `search_blocks` | read | view | `searchBlocks` |
| `get_block_journey` | read | view | `journey` (by instance id or block number) |
| `list_factory_tasks` | read | view | `listTasks(area=operations)` + filter late / blocked / help slips / step |
| `go_live_report` | read | manage | `goLive(apply=false)` |
| `seed_production_chain` | write | manage | `seedProduction` |
| `set_chain_active` | write | manage | `updateTemplate({active})` |
| `update_process_step` | write | manage | `updateStep` (by step key; add / remove people; days instead of hours) |
| `add_process_step` | write | manage | `createStep` |
| `update_task_engine_settings` | write | manage | `settings.update` (partial) |
| `go_live_apply` | write | manage | `goLive(apply=true)`, confirm required |
| `skip_factory_task` / `block_factory_task` / `resolve_help_slip` | write | submit | engine actions (task-level access checked there) |

Also: `list_tasks` and `get_tasks_summary` accept `area` (sales / operations / office).

**Built** — 15 tools as in the table, plus `area` on `list_tasks` / `get_tasks_summary`. `update_process_step` takes the step key and add / remove people lists so "Cutting mein Sukhdev ko jodo" is one call; `get_block_journey` also takes a block number. Checked: catalog spec (scopes, read-only hints, `go_live_apply` requires `confirm`), smoke test 127/127 (20 MCP checks as owner and as agent), app boots with `McpModule` + `TaskEngineModule`.

**Gap fill (same day)** — an audit against the web found what MCP could not yet do; added: `update_chain` (name, start form, info fields, on/off), `reorder_process_steps`, `delete_process_step` (confirm), `newKey` on `update_process_step`, WhatsApp numbers in `get_task_engine_setup`, `get_factory_task` (the drawer view incl. form prefill, so Claude can `submit_ops_form` for a worker), `set_task_kitting`, and **reassign** — missing on web too, though the 72-hour alert asks "Reassign karein?": `TaskEngineService.reassignTask` (owner / admin / manager, one person, deadline unchanged, bell to them), `POST /task-engine/tasks/:id/reassign` (`assign_operations`), "Kisi aur ko do" in the task drawer for managers, and `reassign_factory_task`. 21 Task Engine tools in all; smoke 140/140.

Owner setup that already works through existing tools: `update_member` (allowedNavSections `my-work`, WhatsApp number, reports-to), `change_member_role` (Saurabh → admin), `create_ops_form` (Fiber Italian, Sample Polish), `submit_ops_form` / `delete_ops_form_submission` / `restore_ops_form_submission` (go through the forms service, so the engine moves or undoes the block).

**Done when** — catalog spec passes (unique names, every tool dispatched, scopes), smoke test drives the executor as owner and as agent (reads, a step edit, settings, go-live dry-run + apply, skip/block/resolve, permission refusals), type-check and lint clean.

## 9. Open questions

1. **Late attribution in `anyone` mode.** Before anyone submits, whose name does a late task count against: every candidate, or none until claimed? Proposal: every candidate, so it shows in each person's list, and on done it is credited to the submitter only.
2. **Step forms without a block lookup.** If any step form stores the block as free text instead of a lookup, matching falls back to the normalised block number. Slice 1 lists any form where neither is present.
3. ~~**Edited submissions that change routing**~~ — done 13 Oct: re-routes while the next task is untouched (see §4.1). Smoke 146/146.
4. **BLOCK ARRIVAL vs BLOCK FORM.** The chain starts on BLOCK FORM (one slip per block). Confirm BLOCK ARRIVAL needs no task of its own.
