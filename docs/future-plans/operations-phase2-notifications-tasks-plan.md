# Operations Phase 2+ Plan — Notifications, Tasks & Role-Based Work (Web + App)

**Status:** Ready for implementation after Phase 1  
**Depends on:** Ops assignment queues (`83c86b31`) — assignee/owner, departments, claim/assign, My work / Unassigned / Department  
**Also depends on (landed separately):** Ops form layout blocks + nested stage graph / conditional transitions / per-stage assignment modes (JSON on template). Phase 2 should consume `slaHours` + assignment already stored on stages — do not re-model those fields.  
**Do not confuse with:** AI Sales Process Library (`/dashboard/processes`)  
**Platforms:** Web (Next.js) + Mobile (Flutter) — same org, same roles, same queues  
**Last updated:** Aug 2026  

---

## 1. What Phase 1 already delivered

| Capability | Behavior |
|------------|----------|
| **Roles** | Admin/owner: manage flows · Manager: assign + queues · Agent: view + submit (floor worker) |
| **Queues** | My work, Unassigned, Department, All active |
| **Assignment** | Supervisor assigns; worker claims; advance clears assignee into next dept pool |
| **Departments** | Stage `department` → member map on `/dashboard/operations/departments` |

Phase 2 makes this **live and unavoidable**: people get notified, work shows up as tasks, and app/web share one mental model.

---

## 2. North-star operating day (both surfaces)

```text
Supervisor (web or app)
  → registers block / accepts CRM handoff
  → assigns Cutting jobs (or leaves in pool)
  → gets alert when Cutting is overdue

Worker (app-first, web optional)
  → login as agent with ops permissions
  → My Work list + push: “BLK-123 ready for Cutting”
  → opens stage form → submit
  → next department pool notified

Owner (web Control Tower)
  → bottleneck + SLA dashboards
  → optional WhatsApp to customer on Dispatch
```

**Principle:** One job = one ops record. Notifications and tasks are **projections** of that record’s assignment/stage — not a second source of truth.

---

## 3. Role matrix (web + app)

| Capability | Owner/Admin | Manager (supervisor) | Agent (worker) |
|------------|-------------|----------------------|----------------|
| Design / publish flows | ✅ | ❌ | ❌ |
| Register jobs | ✅ | ✅ | ❌ |
| Assign / reassign | ✅ | ✅ | ❌ |
| Claim unassigned | ✅ | ✅ | ✅ |
| Submit assigned stage | ✅ | ✅ | ✅ (own only) |
| Department membership | ✅ | ✅ | ❌ |
| Control Tower | ✅ | ✅ | Read-only summary optional |
| Push / in-app ops alerts | ✅ | ✅ | ✅ (their jobs) |
| Auto-created ops tasks | Sees team | Sees team / dept | Sees **mine** |

Mobile nav (proposed):

- Worker: **Ops → My Work** (default), optional Unassigned for their departments  
- Supervisor: **Ops → Queues**, Assign, Control Tower  
- Hide Flow Builder on mobile (web-only admin tool) unless explicitly needed later  

---

## 4. Workstream A — Notification rules engine

### 4.1 Event catalog (emit from ops service)

| Event | When | Default audience |
|-------|------|------------------|
| `ops.record.created` | Job registered | Owner + first-stage department members |
| `ops.record.assigned` | Assignee set/changed | New assignee (+ optional previous) |
| `ops.record.claimed` | Worker claims | Owner / supervisor |
| `ops.stage.submitted` | Stage completed | Next department members / owner |
| `ops.stage.overdue` | SLA breached | Assignee + owner + manager |
| `ops.record.completed` | Last stage done | Owner + linked sales assignee (CRM) |
| `ops.record.unassigned_aging` | Unassigned in dept > N hours | Department members + manager |

Reuse existing notification / FCM / socket paths where possible (`notifications` module + mobile FCM).

### 4.2 Rule configuration (org-level)

Store as `ops_notification_rules` (or under template `settings.notifications`):

```json
{
  "event": "ops.record.assigned",
  "channels": ["in_app", "push"],
  "to": ["assignee"],
  "enabled": true
}
```

Audiences: `assignee` | `owner` | `department_members` | `managers` | `lead_assignee` (CRM) | `custom_user_ids`.

Channels: `in_app` | `push` | `whatsapp_customer` (Dispatch / milestone only, template-gated).

**Web UI:** Operations → Notification rules (simple table: event, who, channels, on/off).  
**App:** no rule editor — only receives.

### 4.3 Delivery behavior

1. Ops service writes `ops_record_events` (already) **and** enqueues `OpsNotifyJob`.  
2. Worker resolves audience from rule + department map + assignee.  
3. Deduplicate: same user + same record + same event within 2 minutes → one notification.  
4. Deep link:  
   - Web: `/dashboard/operations/records/:id`  
   - App: `ventaiq://ops/records/:id` (or existing router path)

---

## 5. Workstream B — Tasks creation & sync

### 5.1 Why tasks?

Managers already live in **Tasks**. Ops queues alone are not enough for “what should I do today” across CRM + factory. Mirror critical ops work into tasks **without** duplicating completion state.

### 5.2 Sync rules

| Ops state | Task behavior |
|-----------|---------------|
| Assigned to user | Upsert task: title `[Ops] {label} — {stageLabel}`, assignee = ops assignee, due = stage SLA |
| Claimed | Same as assigned |
| Stage advanced | Close/complete previous stage task; create next if assigned (or dept pool task for managers) |
| Completed | Complete all open ops-linked tasks for record |
| Reassigned | Retarget open task assignee |

Link field: `tasks.metadata.opsRecordId` + `opsStageId` (or dedicated columns).

### 5.3 Task types / tags

- Tag: `operations`  
- Filter on Tasks page / app: “Ops only”  
- Opening task → opens ops record detail (web + app)

### 5.4 Pool tasks (optional Phase 2.1)

Unassigned department jobs → one shared task per department (“3 unassigned in Cutting”) for managers, refreshed periodically — avoid N tasks for N blocks if noisy. Prefer **queue badge + push** for workers; **rollup task** for supervisors.

---

## 6. Workstream C — SLAs & escalation

Per stage on template (builder fields):

- `slaHours` (e.g. Cutting = 24)  
- `escalateTo`: owner | managers | userId  

Cron / BullMQ: every 15 min scan active records where `updatedAt` / `stageEnteredAt` exceeds SLA → emit `ops.stage.overdue` + optional escalate assignment.

Need `stage_entered_at` on `ops_records` (set on create and on each advance) — small schema follow-up.

---

## 7. Workstream D — Mobile (Flutter) parity

### 7.1 Screens

| Screen | Role | API |
|--------|------|-----|
| **My Work** | Worker default | `GET /operations/records?queue=mine` |
| **Unassigned** | Worker (dept) / Supervisor | `queue=unassigned` (+ dept filter) |
| **Record detail + stage form** | Both | get record, claim, submit (reuse dynamic field renderer) |
| **Assign sheet** | Supervisor | team list + assign |
| **Control Tower lite** | Supervisor | summary counts |

### 7.2 Form rendering

Port web field model (`group`, `showIf`, types) to Flutter widgets — share JSON schema already on templates. Start with text/number/boolean/select/date; then groups + what-ifs.

### 7.3 Auth / nav

- Agents with `view_operations` + `submit_operations` see **Ops** tab.  
- Managers see Queues + Assign.  
- No Flow Builder on mobile in Phase 2.

### 7.4 Offline (Phase 2.2)

Draft stage payload locally; submit when online; conflict if stage already advanced.

---

## 8. Workstream E — CRM handoff (ties notifications to sales)

| Trigger | Action |
|---------|--------|
| Lead → Won / order confirmed | Create ops record linked to `leadId`; notify first department |
| Ops stage milestone (configurable) | WhatsApp template to customer |
| Dispatch complete | Task/follow-up for payment on lead assignee |

This is Phase 3 in product sequencing but **design notification rules now** so CRM audiences (`lead_assignee`) exist in the rule model from day one.

---

## 9. Suggested implementation slices

| Slice | Scope | Outcome |
|-------|--------|---------|
| **2A** | `stage_entered_at` + notification event emitter + in-app + FCM for assign/claim/advance | Workers feel push on My Work |
| **2B** | Org notification rules UI (web) | Supervisors control who gets what |
| **2C** | Task upsert on assign / advance / complete | Tasks page shows ops work |
| **2D** | Flutter My Work + record form + claim/submit | Floor runs on phone |
| **2E** | SLA cron + overdue notifications | Bottlenecks escalate |
| **3A** | CRM won → ops record + customer WhatsApp rules | Lifecycle closed loop |

---

## 10. Data / API additions (preview)

```text
ops_records.stage_entered_at
ops_notification_rules (org_id, event, channels[], audience[], enabled)
GET  /operations/notification-rules
PUT  /operations/notification-rules
# tasks: metadata.opsRecordId already via JSON or new columns
```

Deep links and FCM payload:

```json
{ "type": "ops_record", "recordId": "...", "event": "ops.record.assigned" }
```

---

## 11. Acceptance criteria (Phase 2 done)

1. Worker on app receives push when assigned; tap opens the correct job.  
2. Claim / submit on app updates web queues in realtime (socket or refetch).  
3. Supervisor assign on web creates/updates a task for the worker.  
4. Stage advance completes old task and notifies next department.  
5. Overdue stage notifies assignee + supervisor.  
6. Agents without assign permission cannot register jobs or open department editor.  
7. Notification rules can disable customer WhatsApp while keeping push.

---

## 12. Out of scope for Phase 2 (later)

- Full inventory / consumables / slab children  
- Parallel stages / branching paths  
- Worker productivity scorecards  
- Separate “factory-only” login product (keep single org login + RBAC)

---

## 13. Decision log (locked for Phase 2)

| Decision | Choice |
|----------|--------|
| Source of truth | Ops record (+ events) |
| Tasks | Projection / mirror, not independent workflow |
| Worker role | Existing `agent` + ops permissions |
| Supervisor role | Existing `manager` + `assign_operations` |
| Mobile | Same Flutter app, Ops section |
| Customer messaging | Rule-gated WhatsApp templates only |

---

**Next engineering step after this plan is approved:** implement slice **2A** (emit + push/in-app for assign/claim/advance) on web+backend, then **2D** Flutter My Work so the floor can run without waiting for the full rules UI.

**2A status (Aug 2026):** Landed — `stage_entered_at`, `createNotification` on create/assign/claim/advance/complete, FCM `ops_record` payload + web “Open job” deep link. Still deferred: rules UI (2B), tasks mirror (2C), Flutter My Work (2D), SLA cron (2E).

**2D status (Aug 2026):** Landed — Flutter drawer **Operations** → My Work / Unassigned queues, record detail with claim / submit / assign, dynamic stage form (core types + showIf), FCM + in-app notification deep link to `/ops/records/:id`.
