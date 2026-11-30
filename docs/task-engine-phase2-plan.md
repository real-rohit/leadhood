# Task Engine — Phase 2 plan (Ankit sir's 12-screen UI)

Owner: Ranveer · Written: 14 Oct 2026 · Source: "VentaIQ Task App — UI.pdf" (12 screens, shared 14 Oct) · Builds on [task-engine-plan.md](task-engine-plan.md) (Phase 1, done).

Phase 1 covers **one kind of work**: FMS steps of the Production chain. Phase 2 makes VentaIQ the place where **all** of a person's work lives and is measured:

- **FMS steps.** Already built.
- **Checklists.** Repeating work: roz, weekly, 15 din, monthly, quarterly, yearly.
- **Delegations.** One-off work the owner or PC gives.
- **Material dhundo.** Find material that looks like a photo.

On top of the work itself, Phase 2 adds:

- Help slips in the "problem + 3 solutions" format.
- WhatsApp replies that close work.
- A weekly scoreboard with a signed commitment.
- One inbox ("Kaam pakdo") that catches work from WhatsApp groups and voice.

**Status (15 Oct):** S1–S6 built and committed on the local branch `wip/task-engine-s1` (not pushed, not on prod). S7 is plan only. The real WhatsApp test waits for the live deploy (§7c). Prod migrations 0158–0160 wait for the prod row count (§4b).

**Rule 1 — nothing is hard-coded (Ranveer, 14 Oct).** VentaIQ customers are not only in marble. Every business rule is an **org setting** with a default, edited in **Rules setup** (§3.3) and over MCP. Marble words in the design (block, Tenex, Resin, Gang-saw, cutting) are **sample data only**. They may appear in seeds and examples, never in code, labels or rules. What a chain tracks is named by the template's `subject_label` (e.g. "Block" for Stone eXpert, "Order" for someone else).

**Defaults vs decisions.** The §3.3 defaults come from the design review and Ranveer (14 Oct). They are **pending sir confirm**. Changing one later is a settings change, not code.

---

## 1. Screens → what they need

| # | Screen | Who | Today | Slice |
|---|---|---|---|---|
| 1 | Doer home: Aaj / Overdue / Aane wale, type cards, weekly % | Doer (phone) | FMS only, in `/dashboard/my-work` | S1 |
| 2 | FMS step detail: block card, Block ka safar, form, camera proof | Doer | Built (TaskDrawer + journey) | S1 (camera-only check) |
| 3 | Help Slip: problem, voice, **3 solutions required**, kisko jaaye, past slips | Doer | Different model (reason dropdown) | S4 |
| 4 | Mera scoreboard: % nahi hua, % late, by type, 4 weeks, Monday commitment | Doer | Not built | S6 |
| 5 | PC board: overdue to call, FMS stage counts, delegation sheet, "nayi commitment date" | PC | Partly (`/dashboard/operations/board`) | S3 + S6 |
| 6 | Ek nazar: team scoreboard, help slip digest with tick | Owner | Not built | S4 + S6 |
| 7 | Checklist Master: list, filters by frequency, add form | Owner / PC | Not built | S2 |
| 8 | Kaam do: voice → AI splits into delegations → check → send | Owner | Not built | S3 |
| 9 | Material dhundo: group photo, AI matches (stock + vendors), WhatsApp vendors, reply in group | Purchase | Not built (pieces exist) | S7 |
| 10 | WhatsApp: morning list, "1 DONE" + photo, late question, "HELP …" | Doer | Morning list only | S5 |
| 11 | Kaam pakdo: all sources → OK queue, "aaj kuch chhuta?" counts | Owner / PC | Not built | S7 |
| 12 | WhatsApp group setup: what the bot does per group, auto vs ask, rules | Owner | Partly (group actions) | S7 |

---

## 2. Verified facts from the code (14 Oct 2026)

| Fact | Where | Effect on the plan |
|---|---|---|
| `tasks` already has `status` (todo / in_progress / done / blocked / skipped), `dueAt`, `completedAt`, `taskType`, `source`, `metadata`, `recurrenceRule`, `recurrenceParentId`, `candidateUserIds`, `escalationLevel` | [schema/tasks.ts](../backend/src/core/database/schema/tasks.ts) | All four work kinds fit in `tasks`. No new task table |
| Existing recurrence creates the **next occurrence only when the current one is completed** (`taskType = WORKPLACE`) | [escalation-task.service.ts](../backend/src/modules/tasks/escalation-task.service.ts) (`nextDueAt` after complete) | **Unusable for checklists.** A missed day would never produce the next one and would never count as "nahi hua". S2 adds a calendar-driven generator |
| Help slip = a task with `taskType = 'help_slip'`, assigned to the route person, linked by `metadata.parentTaskId`. It escalates after `helpSlip.escalateAfterHours`. Settings: `reasons`, `routeToUserIds`, `escalateToUserIds` | [task-engine.service.ts](../backend/src/modules/task-engine/task-engine.service.ts) `blockTask` / `resolveHelpSlip`; settings service | S4 extends this: same task row, richer metadata. No new table |
| **WhatsApp messages from a staff member to the notifier number are dropped today** (`resolveAndSaveMessage` returns `null` when the sender's number matches a member) | [conversation.resolver.ts:116-155](../backend/src/modules/evolution/services/conversation.resolver.ts#L116-L155) | This is the hook for S5: hand the message to the engine instead of dropping it |
| WhatsApp groups are read and answered through the same default notifier number | [whatsapp-groups.service.ts:60](../backend/src/modules/evolution/services/whatsapp-groups.service.ts#L60) | S5 and S7 depend on that one number being connected |
| Group actions exist: `create_product` and `fill_form`, modes `confirm` / `auto`, allowed-sender check, 30-min draft timeout, undo, voice notes | [group-action.service.ts](../backend/src/modules/block-bot/group-action.service.ts) | S7 adds two action types. Screen 12 is mostly this config with new options |
| Speech-to-text exists (`POST /ai/stt/transcribe`, providers service) | [stt.controller.ts](../backend/src/modules/ai/stt.controller.ts) | Voice in S3 / S4 reuses it |
| Product image embeddings exist (Gemini image vectors, 3072-d), plus hybrid vendor matching by name (`find_suppliers_for_product`) | `product_embeddings`, product-embedding.service.ts | S7 photo match = image vector search on stock + caption → vendor name match |
| `agent_work_targets` (user, metric, periodType, periodStart, target / committed / assigned values, setBy) | [schema/agent_work_targets.ts](../backend/src/core/database/schema/agent_work_targets.ts) | Candidate store for the Monday commitment (S6), but it needs a `signedAt`. Verify before reusing |
| Scheduler runs every 15 min per org with advisory locks, digest at owner times, a daily per-user WhatsApp cap | task-engine-scheduler.service.ts | Checklist generator, help digest and weekly snapshot run inside it |
| A `manager` sees only their team; the PC must be `admin` or have the workers reporting to them | Phase 1 §8 | Same rule for the PC board and delegation sheet |

---

## 3. Design

### 3.1 One task model

Every unit of work is a `tasks` row. A new column says what kind it is:

| `work_kind` | Created by | Closed by | Counted in score |
|---|---|---|---|
| `fms` | Engine (Phase 1) | Step form submit / skip | Yes |
| `checklist` | Checklist generator (S2) | Done (+ proof) | Yes |
| `delegation` | Kaam do / Tasks page / Kaam pakdo / MCP (S3, S7) | Done (+ proof if asked) | Yes |
| `material` | Kaam pakdo / group action (S7) | "Mil gaya / Nahi mila" | Yes |
| `help_slip` | Doer (S4) | Solver ticks a solution | No (it is the solver's job, not a plan item) |
| `lead` | Sales follow-ups (tasks with a lead) | As today | Yes, if they have a due time (`score.kinds.lead`) |
| `null` | Personal reminders, AI-scheduled, sourcing | As today | No |

Phase 1 rows are backfilled: `source = 'operations'` and not a help slip → `fms`.

### 3.2 Schema changes (one migration per slice, additive only)

**`tasks`, new columns:**

| Column | Type | Slice | Note |
|---|---|---|---|
| `work_kind` | varchar(16), **generated, stored** | S1 | Derived from `task_type` / `source` / `lead_id`, so every existing insert path gets it right without code changes. Values: `fms`, `help_slip`, `checklist`, `delegation`, `material`, `lead`, or null (personal reminders, AI-scheduled…). Index `(organization_id, work_kind, due_at)` |
| `proof_type` | varchar(16) | S1 | `none` / `photo` / `number`. Null = none |
| `proof` | jsonb | S1 | `{ files: [{storageKey, mimeType, fileName}], number?, via: 'app' / 'whatsapp' / 'mcp', at }` |
| `original_due_at` | timestamptz | S3 | Set the first time a due date is changed (null = never changed) |
| `due_change_count` | smallint, default 0 | S3 | Drives delegation colour. Each change is also a `taskEvents` row |
| `checklist_id` | uuid | S2 | → `checklist_templates` |
| `planned_for` | date | S2 | Occurrence date. **Unique `(checklist_id, planned_for)`** stops double creation |

**`process_steps.skip_mode`** (S1): `allowed` (default) / `confirm_first` (PC must approve before the chain moves) / `off` (no "Not required" on this step, e.g. a step that must never be bypassed). Set per step in the chain editor.

**`process_templates.subject_label`** (S1): what one item of the chain is called on screens. Null shows only the item's number.

New `taskEvents.event` values: `due_changed`, `not_required`, `proof_added`, `help_answered`, `via_whatsapp`.

**New tables:**

- **`checklist_templates`** (S2): org, title, department, `doer_user_ids` (jsonb), `frequency` (jsonb: `{ kind: daily | weekly | fortnightly | monthly | quarterly | yearly, weekdays?, monthDays?, months?, time: 'HH:MM' }`), `proof_type`, `holiday_rule` (`next_working_day` / `previous_working_day` / `skip`), `starts_on`, `active`, `created_by`, `locked_at` (set at the first generated occurrence), timestamps, `deleted_at`.
- **`work_week_scores`** (S6): org, user, `week_start` (Monday, org timezone), `work_kind`, planned, done, late, not_required, `computed_at`. **Unique `(org, user, week_start, work_kind)`**. Frozen snapshot of past weeks. The current week is computed live.
- **`work_commitments`** (S6, unless `agent_work_targets` fits): org, user, `week_start`, metric (`late_pct` / `not_done_pct`), value, `signed_at`, `signed_by`. One per `(user, week_start, metric)`.
- **`work_captures`** (S7): org, source (`group` / `voice` / `neosapien` / `app`), `source_ref` (group JID + message id), sender, raw text, media, AI parse (jsonb), status (`pending` / `accepted` / `edited` / `rejected` / `auto`), `task_ids`, `decided_by` / `decided_at`, `pc_alerted_at`. **Unique `(org, source, source_ref)`** so a re-delivered webhook never makes a second task.

**Help slip v2** (S4) stays a `tasks` row (`work_kind = help_slip`) with `metadata.helpSlip = { problem, solutions: [s1, s2, s3], routeToUserId, chosen?: 1–3, answerNote?, answeredAt?, answeredById?, digestSentAt? }`.

### 3.3 Settings → **Rules setup** screen (owner / admin)

Everything lives in `organizations.settings.taskEngine`. It is edited on the **Rules setup** tab of the Task Engine settings page and over MCP (`update_task_engine_settings`). Every default below is **pending sir confirm**.

| Rule | Setting | Default | Used from |
|---|---|---|---|
| Who counts in the score | `score.kinds` | fms, checklist, delegation, material, lead: all **on** | S1 (live %), S6 |
| Sales follow-ups | `score.kinds.lead` | on. Like every kind, only tasks with a due time in the week are in the plan, so follow-ups without a due time never count. The type table gets a **Lead** row | S1, S6 |
| Week | `score.weekStartsOn` | 1 = Monday | S1, S6 |
| Colours | `score.thresholds` | Green ≥ −10%, Yellow ≥ −20%, Red below | S1, S6 |
| Grace | `score.graceMinutes` (org) + per-checklist override (S2) | 0. Late = `completed_at > due_at + grace` | S1, S6 |
| PC | `roles.pcUserIds` | empty → fallback to owner / admin | S1 |
| Not required | `notRequired.needsConfirm` | on | S1 |
| | `notRequired.confirmUserIds` | empty = the PC list | S1 |
| | `notRequired.whilePending` | `open_next`: the next step opens at once. Per step `skip_mode = confirm_first` overrides it (the chain waits) | S1 |
| | `notRequired.noReplyAfterHours`, `notRequired.noReplyAction` | 24 h, `escalate` to the owner (other choice: `auto_approve`) | S1 |
| | Reject | The skipped step becomes an open task again for the same doer; the step already running does **not** stop | S1 |
| Camera proof | `proof.cameraOnly` | on: photo proof opens the camera, not the gallery (phone browsers) | S1 |
| Delegation colour | `delegation.yellowAfterChanges`, `redAfterChanges`, `overdueIsRed`, `freezeOnDone` | 1, 2, on, on (the colour is frozen when the task is done, even if done late) | S3 |
| Missed checklist | `checklist.expireDaily` | on: daily items expire at day end and count "nahi hua"; weekly and longer stay open until done. Done later = done-late **in the week it was done**; the closed week never changes | S2 |
| Commitment | `commitment.lockOnSign`, `commitment.editorUserIds`, `commitment.reasonRequired` | on; owner + PC; on (change is logged) | S6 |
| Help-slip routing | `helpSlip.categories[]` = `{ label, solverUserIds, answerWithinHours, fallbackUserIds }` | Empty table; each org fills its own. If a category has no fallback: PC, then owner | S4 |
| Help-slip digest | `helpSlip.digestTimes` | 12:00, 17:00 | S4 |
| Solutions | `helpSlip.requireSolutions` | 3 | S4 |
| WhatsApp replies | `whatsappReplies.enabled`, `testUserIds`, `undoMinutes`, `photoWindowMinutes`, `failReplyCooldownMinutes` | off; empty (= everyone once on); 10; 5; 10 | S5 |
| Capture | `capture.pcAfterMinutes`, `capture.missedReportAt` | 30, 19:00 | S7 |

Rules whose slice is not built yet are shown on the Rules setup screen as "baad mein lagu hoga" (saved, not used yet). That way the owner sees the whole rule book in one place.

**Not built, on purpose:** "Delegation 15/20" marks. The design has no formula for them (they appear once, on the scoreboard). Question for the designer: *"20 aur 80 marks kin cheezon se bante hain, aur Green/Yellow/Red aur weekly % se kaise nikalte hain?"*

### 3.4 Business rules

**Week.** Monday 00:00 to Sunday 23:59 in the org timezone (screen 4: "6–12 Oct" is Monday to Sunday).

**Plan.** A task counts in a person's plan for a week if all of these hold:
- Its `due_at` falls in that week.
- Its `work_kind` is a counted kind.
- It is not deleted.
- It was not marked `not_required` **with PC confirmation**. An NR still pending stays in the plan, so the button can't be used to game the score.

It counts for whoever holds it when the week closes. In "sabko dikhe" mode it counts for the person who submitted it; if nobody submitted, it counts for every candidate (Phase 1 open question 1).

**Done.** Completed by the snapshot time (Monday 00:05). Work done after that does not change a frozen week.

**% kaam nahi hua** = −(plan − done) / plan × 100, shown negative, as in the design ("42 mein se 38 hue" → −10%).

**% late** = −(done after `due_at` + `score.graceMinutes`) / done × 100 ("38 mein se 5 late" → −13%). An "atka" task is still late (Phase 1 decision).

The design review (14 Oct) checked both formulas against every row of screens 4 and 6. Ramesh: 4/42 and 5/38. Sunita: 6/30 and 6/24. Both formulas reproduce them. Things that follow from this:
- **Late counts only finished work.** A task still open past its due date is not "late". It shows in the doer's **Overdue** tab and on the PC's call list during the week, and becomes "nahi hua" when the week closes. Counting open-overdue tasks as late would need a different denominator and screen changes. That is not planned unless sir asks for it.
- Screen 6's header "−13% nahi hua" is a typo in the design. Its own table gives 22/186 = −12%. The built screen computes the number, so it will show −12%.
- Doer home (screen 1) shows the **current** week. The scoreboard (screen 4) shows the **last closed** week. That is why Ramesh is −8% on one and −10% on the other.

**Checklist misses.** See `checklist.expireDaily` (§3.3). Daily items expire at day end and count as "nahi hua". Weekly and longer stay open until done. Something done after its week closed counts as done-late in the week it was done; a closed week never changes.

**Due changes.** These count a change:
- The assigner, PC or owner editing `due_at`.
- The PC's "nayi commitment date" after a call.

The first due date set at creation does not count. A doer's WhatsApp time reply ("5 baje") is **only recorded** (a note on the task and a bell to the PC). It moves nothing and is not counted; the PC confirms with "Nayi date" (Ranveer, 15 Oct).

### 3.5 Security

- Every new endpoint uses the existing permissions:
  - `VIEW_OPERATIONS` for reading own work.
  - `SUBMIT_OPERATIONS` for doer actions, checked against the task's assignee or candidates.
  - `ASSIGN_OPERATIONS` for delegation and due changes on others' work.
  - `MANAGE_OPERATIONS` for the Checklist Master, settings and group setup.
- The team scoreboard and Ek nazar are owner / admin / manager (team only).
- **WhatsApp replies (S5):**
  - The sender is identified only by `users.profile.whatsappNumber` within the org. A sender can only act on tasks they hold.
  - Unknown numbers are dropped, exactly as today.
  - Every action writes a `taskEvents` row with `data.via = 'whatsapp'` and the message id.
  - The owner can switch the feature off.
  - FMS steps with a form **cannot be closed by text**. The bot replies with the task link, and the form must be filled.
- **Group capture (S7):**
  - Only senders allowed by the group's config, using the existing `isAllowedGroupSender`.
  - Customer / export groups stay "Kuch nahi".
  - Vendor phone numbers never go into a customer-facing group.
- No new public routes. Media goes through the existing upload / media URL path.

### 3.6 Performance

- The scoreboard reads frozen weekly rows plus one indexed query for the current week, `(org, work_kind, due_at)`.
- The checklist generator runs once per org per day, idempotent through the unique index. The worst case is daily items × people (about 50 rows/day for Stone eXpert).
- WhatsApp inbound is one indexed lookup by phone. It does not touch the lead pipeline because the message is consumed before conversation creation.
- **Group capture is the only real cost.** Runs only on configured groups and allowed senders. A cheap keyword / AI prefilter before the full parse. A daily AI cap per org.

### 3.7 MCP (main USP — every slice ships its tools)

Each slice adds MCP tools beside the web feature, with the same scope + permission rules as Phase 1 §8b, for example:
- `list_checklists`, `create_checklist`, `update_checklist`
- `create_delegation` (accepts free text → AI split, `confirm` to send), `change_task_due`
- `list_help_slips`, `answer_help_slip`
- `get_scoreboard` (person or team, week), `get_work_captures`, `decide_work_capture`

The owner should be able to run the Monday meeting from Claude.

---

## 4. Slices (build in this order, one at a time, each merged before the next)

Order reasoning:
- S1 is the base for everything.
- S2 and S3 create the work that S6 measures, so the scoreboard is only meaningful after them.
- S4 and S5 cut daily friction.
- S7 is the biggest and riskiest piece (AI reading many groups), so it comes last, when the rest is stable.

### S1 — One work model + new doer home + Rules setup (screens 1, 2)
- Migration `0158_work_rules`:
  - `tasks.work_kind` (generated), `proof_type`, `proof`, index.
  - `process_steps.skip_mode`, `process_templates.subject_label`.
- Settings: every rule in §3.3 (normalised, defaults, deep-merge on update). **Rules setup** tab. MCP `update_task_engine_settings` takes the new keys.
- Pure utils (unit-tested):
  - `score.util`: week start, `isLate` with grace, week score, colour.
  - `not-required.util`: what pressing "Not required" does, given `skip_mode` and settings.
- Completion with proof: `POST /tasks/:id/complete` (the one completion path the Tasks page, MCP and my-work all use) refuses a task whose `proof_type` needs a photo or number it didn't get, and stores the proof.
- Not required (FMS):
  - Skip records `metadata.notRequired = { status: pending | approved | rejected | escalated, reason, by, at, decidedBy?, decidedAt? }`.
  - `skip_mode = off` → refused. `confirm_first` (or `whilePending = wait`) → the task stays open and the chain waits for the PC. Otherwise → the task closes as skipped and the next step opens.
  - `POST /task-engine/tasks/:id/not-required/decide { approve, note }`, for the PC list (or owner / admin / manager if it's empty).
  - Reject after the chain moved on → the same task row is reopened as a **side task** (`metadata.sideTask = true`). The chain's "one open task per item" logic ignores side tasks, and a slip for that step closes the side task without moving the chain.
  - No reply within `noReplyAfterHours` → auto-approve or escalate (scheduler, once).
- `GET /task-engine/my-work`:
  - Every work kind assigned to me.
  - Tab buckets Aaj / Overdue / Aane wale.
  - Counters: done today / due today, overdue, help slips open.
  - This week's live score (due so far this week). Kinds follow `score.kinds`.
  - For the PC: NR pending.
  - The item label comes from `subject_label` and the start form's info fields. No hard-coded field names (the old `block_quality` read goes).
- Web `/dashboard/my-work` (screen 1):
  - Header with week %.
  - 3 counters.
  - Tabs.
  - A card per kind (FMS opens the drawer; others get Done with photo / number proof, lead opens the lead).
  - An NR pending section for the PC.
  - The step chip filter is kept.
  - Bottom bar comes with S4 / S6 (no empty tabs now).
- Task drawer: the item label comes from the template. The "Not required" button follows `skip_mode` and shows "PC ke OK ka intezaar" when pending. Photo fields use the camera when `proof.cameraOnly`.
- Chain editor: `skip_mode` per step, `subject_label` on the chain.
- MCP: `decide_not_required`. `complete_task` accepts proof. New settings keys are documented in `update_task_engine_settings`.
- **Accepted when:**
  - Unit tests pass for the score maths (screen 4/6 fixtures: 42/38/5 → −10% / −13%) and the NR decision table.
  - Smoke:
    - A photo-proof task without a photo is refused, and accepted with one.
    - NR pending → approve.
    - NR pending → reject reopens a side task while the next step stays open, and the side task closes on its form.
    - `confirm_first` keeps the chain waiting until approval.
    - `off` is refused.
    - No-reply escalates once.
    - Phase 1 smoke still green.
  - An FMS-only worker sees the same tasks as before.
  - Type-check + lint clean.
  - Browser check on a phone viewport.

### S2 — Checklist Master (screen 7)
- `checklist_templates` + CRUD (`MANAGE_OPERATIONS`), and a lock after first generation (only owner / PC edit, per settings).
- Generator in the scheduler:
  - Creates the occurrences due today (and "Aane wale" up to N days ahead **[PROPOSED 7]**).
  - Applies holidays and leave with the template's holiday rule.
  - Closes missed occurrences (§3.4).
- Pure util `checklistOccurrences(template, from, to, calendar)`, unit-tested for:
  - Every frequency.
  - Month-end (31st in a 30-day month → last day).
  - Leap years.
  - Holidays (each rule).
  - Timezone around midnight.
- Web `/dashboard/operations/checklists`:
  - Frequency filter chips with counts.
  - Table with "pichle 4 hafte" % per row (after S6, "—" before).
  - Side form as on screen 7, "Save — <start date> se shuru".
- MCP tools.
- **Accepted when:**
  - Running the generator twice on the same day creates no duplicates.
  - A missed daily item is closed as missed the next day.
  - Holiday shift works.
  - A worker cannot edit a template after it starts.

### S3 — Delegation + Kaam do + delegation sheet (screens 8, 5 right side)
- `POST /task-engine/delegations/parse`:
  - Input: text or audio. Audio goes through STT.
  - AI returns tasks `{ title, assignee (matched member), due, proof }`.
  - **Nothing is created**; the owner reviews.
- `POST /task-engine/delegations`: creates them and optionally WhatsApps the doer.
- `PATCH /task-engine/tasks/:id/due` (assigner / PC / owner): increments `due_change_count` and logs a `due_changed` event with a reason.
- Delegation colour util (pure, tested) from §3.3.
- Web:
  - "Kaam do" phone page (screen 8): voice button, editable cards, WhatsApp checkbox, "N kaam bhejo".
  - Delegation sheet on the PC board: Red first.
  - PC overdue list with **Call** (`tel:` link) and **Nayi commitment date**.
- MCP tools.
- **Accepted when:**
  - "Saurabh ko … aur Mohsin ko … shaam tak" yields 2 tasks for the right people, with nothing saved before confirm.
  - An unknown name is left blank, never guessed.
  - Two date changes turn the task Red.
  - A worker cannot change someone else's due date (403).

### S4 — Help Slip v2 + digest (screens 3, 6 bottom)
- The "Atka hai" / Help Slip form:
  - Problem (text or voice).
  - **3 solutions required** (configurable count; empty or duplicate solutions refused).
  - A category (the screen 10 bot already tags one, e.g. "Maal (chemical) khatam") pre-fills "Kisko jaaye" from `helpSlip.categories`. The doer can change the person. If the solver doesn't answer within that category's time, the slip goes to its `escalateToUserIds`.
  - **The digest goes to the slip's solver, not to everyone.** In the design, Ramesh's slip is addressed to the Plant head but appears in Ankit sir's digest. We treat that as a design slip, so sir sees a slip only if he is its solver or it was escalated to him. The PC board's "Help Slips" tab shows all open slips read-only.
- Digest at `helpSlip.digestTimes`:
  - One WhatsApp per solver listing the slips raised since the last digest, each with numbered solutions.
  - Web "Help slips" list with radio per slip + **Jawab bhejo**.
- On answer:
  - The doer gets a WhatsApp with the chosen solution.
  - The parent task is unblocked.
  - The slip is closed.
- The existing escalation-after-hours keeps working.
- Doer's "Meri pichli slips" (answered → "Jawab: Sol. 2", pending → "12 baje digest mein").
- Old slips (reason-only) still display. The `reasons` setting stays as quick-fill text.
- **Accepted when:**
  - A slip with fewer than 3 solutions is refused.
  - A digest goes once per time slot (advisory lock, like the morning digest).
  - The answer reaches the doer and unblocks the task.
  - The help slip still counts the parent as late.

### S5 — WhatsApp reply loop (screen 10) — approved 15 Oct with Ranveer's changes; building

**Goal.** A doer who never opens the app can still close work and start a help slip by replying to the org's WhatsApp notifier number.

**Facts this rests on (checked in code, 15 Oct):**
- Inbound 1:1 messages go `message-processing.processor` → `ConversationResolver.resolveAndSaveMessage`. Before that, `claimForProcessing(message.id)` already drops a re-delivered message id.
- In the resolver, a message on the default-notifier instance from a number **exactly** equal to a member's `profile.whatsappNumber` is dropped today (`return null`). This is the only place S5 plugs in.
- Groups don't use this path: `@g.us` is excluded in `normalize()`, and groups go through `normalizeGroups()` → Groups ingest / group actions. S5 doesn't touch that code.
- Photos arrive as `rawPayload`. The bytes are fetched through the evolution media ingest (`getBase64FromMediaMessage`).

**How it plugs in (no new module dependency):**
- The resolver keeps its drop exactly as today. Just before `return null` for a matched member, it emits `task-engine.wa-reply` with the message and a `storeMedia(key)` callback, which uses the evolution media download.
- The Task Engine listens. task-engine never imports the evolution module.
- The listener runs in try/catch. A failure can't change the drop, create a lead, or break the inbox.

**Q-S5c — decided: the old drop check is not changed.** When the notifier gets a message whose number matches a member only by the last 10 digits (a format mismatch), it's **logged** (warn with org + member id) and handled exactly as today. S5 acts only on exact matches, the same set the drop already uses.

**1. Switch (Rules setup + MCP), off by default:**
- `whatsappReplies.enabled` (false).
- `testUserIds` (when not empty, only these members are handled; first real test: **only Ranveer's number, only when he says go**).
- `undoMinutes` (10), `photoWindowMinutes` (5), `failReplyCooldownMinutes` (10).
- With the switch off (or for people not in the test list), the morning list and everything else stay exactly as today.

**2. State in the DB, with expiry (Ranveer, 15 Oct).** One table `task_engine_wa_state` `(org, user, kind, key) unique, data jsonb, expires_at`:
- `list` / date: that day's numbering.
- `msg` / message id: processed messages, so a duplicate does nothing.
- `photo` / last: a photo waiting for its "N DONE" (photo window).
- `undo` / task id: what WhatsApp just closed (undo window).
- `cooldown` / fail: last "samajh nahi aaya".

The scheduler tick deletes expired rows. Nothing is kept in memory.

**3. Numbering — stable all day (Ranveer, 15 Oct):**
- The morning list numbers the person's open work due today or late (chain steps, checklists, delegations, material; not sales leads).
- A task that appears later in the day gets the **next** number; existing numbers never change.
- Done items keep their number (a reply to them says "pehle hi ho chuka").
- `LIST` re-sends the open items **with the same numbers**.
- A new day starts a new list.

Morning list:
```
Ramesh ji, aaj ke 4 kaam
1. Tenex — 8/2332 (aaj tak)
2. Blade tension check (photo chahiye) · 10:00
3. Diesel stock count (number chahiye) · 17:00
4. Resin — 7/2310 · 1 din late
Ho jaaye to number + DONE likho (photo saath bhejo). Galti ho to GALAT + number.
```

**4. What the bot understands** (case-insensitive, extra spaces OK):

| Doer writes | What happens | Bot answers |
|---|---|---|
| `2 DONE`, `done 2`, `2 ho gaya`, `2 dn` | Checklist / delegation closes through the normal Done (proof rules apply) | `2. Blade tension check — ho gaya ✔` |
| photo with caption `2 DONE`, **or** a photo and then `2 DONE` within `photoWindowMinutes` | The photo is saved as proof (ops storage, this org only), then Done | same |
| photo alone | Kept for the photo window | `Photo mil gayi — ab number + DONE bhejo` |
| `3 DONE 450` | Number proof 450, then Done | `3. Diesel stock count — 450, ho gaya ✔` |
| `1 3 DONE` / `1,3 done` | Each in turn; one combined answer | each result |
| `1 DONE` on a **chain step (FMS)** | Not closed (needs its form). A photo with it is kept on the task | `1. Tenex — form bharna hai: <link>` |
| `UNDO` / `GALAT 2` | Within `undoMinutes`, reopens what WhatsApp closed for this person (proof cleared, logged) | `2. Blade tension check — wapas khula` |
| `HELP 4 resin khatam` | Help-slip draft saved (DB, expiry). **Category: the bot picks it** from the Rules setup categories by matching words, else the category named "Other" if it exists, else the default route. **Solutions come through the app link** (the Help Slip form opens with the problem and category filled in). No one-by-one WhatsApp messages in this version | `Solution yahan likho: <link>` |
| `5 baje`, `kal 11` (a time) | **Recorded only** (Q-S5a): a note on the person's late item and a bell to the PC. Nothing moves | `Note kar liya — PC confirm karenge` |
| `LIST` / `KAAM` | Re-send the open items, same numbers | the list |

**5. When it can't be read:**
- If it looks like a command (DONE / HELP / LIST / UNDO / GALAT / a number + done word): send the format hint, at most once per `failReplyCooldownMinutes`.
- Specific answers: number not in the list → `List mein 7 nahi hai — LIST bhejo`; already done; proof missing; not theirs; undo window passed.
- **Anything else ("ok", "thik hai") gets no reply**, same as today. Staff also get lead alerts from this number.

**6. Duplicate delivery:**
- (a) Same message id → dropped by `claimForProcessing`.
- (b) The `msg` state row is claimed first (unique key), so a second delivery does nothing.
- (c) Done on a done task is never a second completion.
- Bot replies are `fromMe` and never processed.

**7. Risk to existing handling:**
- Groups: none (separate path).
- Inbox / leads: none (the drop and its match are unchanged; mismatches are only logged).
- WhatsApp number health: one reply per handled message, silence on chit-chat, the fail-reply cooldown, and only to members.

**7b. Keeping test WhatsApp in (Ranveer, 15 Oct):**
- **Test list gates outgoing too.** While `whatsappReplies.testUserIds` isn't empty, **every** Task Engine WhatsApp goes only to those people. That covers the S4 digest and answers, the S5 numbered list and replies, the old morning list, late-ladder alerts, delegation and "Nayi date" messages, and NR / help escalations. Everyone else gets the in-app bell and a `notify_skipped` log (`reason: test_mode`). There are no checklist WhatsApp alerts today (the late ladder is FMS-only).
  - It covers only the Task Engine notifier. Other modules' WhatsApp (lead alerts to agents, AI replies to customers, broadcasts) isn't affected by this list. On a dev machine the guard below covers them.
- **Local dev guard (`WHATSAPP_SEND_DISABLED=true`, now in the local `backend/.env`):**
  - It blocks every outbound send at the client level: Evolution `sendText` / `sendMedia` / `editText`, DoubleTick text / media / template / batch, and Messenger and Instagram Graph.
  - Only numbers in `WHATSAPP_SEND_ALLOWLIST` go through. A blocked send fails with `OutboundBlockedError`; it never fakes a "sent".
  - Never set in production. Documented in `.env.example`.
  - Proved on 15 Oct with the real `.env`: a reply was blocked 3 times (attempt + retries), with 0 network calls.
- **Real test:**
  - Done in a separate test org, with `testUserIds = [Ranveer]` and the allowlist set to his number only.
  - After the test, the switch goes off and the allowlist is emptied again.

**7c. Real WhatsApp test — on live (Ranveer chose this, 15 Oct). Not started.** Runs only after §4b (backup, migrations 0158–0162) and the deploy, and only when Ranveer says "go":
1. On live, create a **separate test org** with Ranveer as a member, WhatsApp number **+91 96643 07379** in his profile.
2. That org needs **its own bot number**: a spare WhatsApp connected as the org's default notifier (QR scan). Never a customer's number. Ranveer's own number can't be the bot, because the doer and the bot must be different.
3. Rules setup in the test org: WhatsApp replies **on**, test list = **Ranveer only**. Give him a delegation, a photo checklist and a number checklist due today.
4. Ranveer sends from his phone to the bot number: `LIST`, `1 DONE`, a photo + `2 DONE`, `3 DONE 450`, `GALAT 3`, `HELP 1 …`, `5 baje`, `ok`. He checks each answer; I check the tasks / events / state in the DB.
5. After the test: switch **off**, test list emptied, test org left inactive (or deleted with his OK).

On live, `WHATSAPP_SEND_DISABLED` is unset. Safety there comes from the test org being separate and the test list being Ranveer only.

**8. Testing:**
- Unit: parser, numbering, category guess.
- Smoke: the table above, plus duplicate id / stranger / not-mine / silent chit-chat / undo window / photo window / switch off / test list.
- **Real WhatsApp only on Ranveer's number when he says go**; never a staff number.

### S6 — Scoreboard, PC board, Ek nazar, Monday commitment (screens 4, 5, 6)
- Pure util `weekScore(tasks, week, rules)` (tested on the screen 4 / 6 numbers as fixtures).
- Monday 00:05 snapshot into `work_week_scores` (idempotent upsert).
- Endpoints:
  - `GET /task-engine/scoreboard/me?week=`: cards, by type, 4-week trend, last commitment vs actual.
  - `GET …/scoreboard/team?week=`: worst first.
  - `POST …/commitments`: sign. One per week per metric, editable until the week starts, then locked.
- Web:
  - Doer "Score" tab (screen 4).
  - Owner **Ek nazar** (screen 6: 4 KPIs, team table with G/Y/R pills, "Abhi baaki" for unsigned commitments, help-slip digest panel from S4).
  - **PC board** (screen 5: KPIs, FMS stage strip from the existing board API, overdue-to-call list, delegation sheet).
- MCP `get_scoreboard`.
- **Accepted when:**
  - The fixtures reproduce −10% / −13% exactly.
  - A frozen week does not change when an old task is completed later.
  - A doer sees only their own score.
  - A manager sees only their team.

### S7 — Kaam pakdo, group setup, Material dhundo (screens 9, 11, 12)
- Group actions gain `create_task` (delegation) and `material_search`.
  - **`create_task` built (17 Oct, branch `feat/group-create-task`)**, auto only: text / voice note → one delegation per job (named person, else the group's `defaultAssigneeUserId`, else the sender), office category (new ones join `taskCategoryCatalog`), due date only when said, WhatsApp to the doer, one group reply, `undo` 10 min; "stuck / approval chahiye" on an open task from the group → Help Slip to the giver. Dedupe: `group_action_runs.message_ids` + Redis claim. Kaam pakdo queue (ask mode) is still to do.
- Group setup page (screen 12):
  - Per group: action, mode Khud / Pehle poochho, allowed senders.
  - The 4 "kuch na chhoote" rules as settings toggles.
- Every caught item becomes a `work_captures` row. Auto mode creates the task; ask mode waits in **Kaam pakdo** (screen 11):
  - Source counters and "aaj kuch chhuta?" counts.
  - Task banao / Badlo / Kaam nahi hai.
- Unanswered after `capture.pcAfterMinutes` → WhatsApp to the PC. At `capture.missedReportAt`, the "aaj kya chhuta" list goes to the owner.
- Material dhundo task (screen 9):
  - Photo → image vector search on our stock → caption → vendor match.
  - "N vendor ko photo WhatsApp karo" (from the notifier, logged).
  - Answer: Mil gaya / Nahi mila, where, how much, photo.
  - Done → reply to the original group message.
- Voice note in the EA group → same parse as S3.
- NeoSapien: no public API or webhook is known (design review, 14 Oct: only a daily summary email, calendar sync, and links to ChatGPT/Gemini/Claude). **Don't build a NeoSapien connector.** The fallback needs no NeoSapien feature: Ankit sir forwards or shares the note to the EA WhatsApp group, which S7 already reads. Revisit only if NeoSapien support confirms an API or webhook (Q5).
- **Accepted when:**
  - A re-delivered group message makes one capture.
  - A message from a non-allowed sender is ignored.
  - "Kaam nahi hai" leaves no task.
  - The 30-min PC alert fires once.
  - The reply lands as a quote of the original message.
  - The daily AI cap is respected.

---

## 4b. Prod migration runbook — 0158, 0159, 0160 (+ 0161, 0162) (one window)

Not run on prod. Waiting for the prod `tasks` row count.

**Numbers (merge, 15 Oct):** master took 0154–0157 (lead routing and lead stage), so ours were renumbered to **0158–0162**. The file contents are unchanged and the migrator matches by content hash, so a DB that already ran our old numbers sees them as done. If master's 0154–0157 are not yet on prod, the same migrator run applies them first.

**How prod migrates (checked 15 Oct):** the API runs `drizzle migrate()` itself at boot ([database.service.ts](../backend/src/core/database/database.service.ts)): one transaction, `statement_timeout` 10 min, **no `lock_timeout`**. Drizzle doesn't match by hash; it runs every journal entry whose `when` is later than the newest `created_at` in `drizzle.__drizzle_migrations`. Ours are master's last `when` + 1…5 ms, so they run after master's 0157, and master's next migration (its dates step a day at a time) still runs after ours. Before the deploy, check on prod: `SELECT max(created_at) FROM drizzle.__drizzle_migrations;` must be **below 1791122400039** (2026-10-04 14:00:00.039Z). If it's higher (someone ran `migrate-lf`, which stamps `Date.now()`), the boot would silently skip ours. Then stop and fix it first. Because the boot has no `lock_timeout`, the pre-migration file (step 2) must run **before** the deploy, so the boot finds everything in place and only records the rows. Every Phase 2 migration only adds things, so the old code keeps working after them.

**0161_wa_state (S5)** and **0162_scoreboard (S6)** are new, empty tables with their own indexes. They take no lock on existing tables, so the normal migrator runs them at deploy (step 3) and the pre-migration file doesn't need them. The expected log then also shows `0161_wa_state OK` and `0162_scoreboard OK`.

The migrator (`scripts/migrate-lf.mjs`) runs each file inside `BEGIN … COMMIT`, so `CREATE INDEX CONCURRENTLY` can't go through it. The pre-migration file [task-engine-phase2-premigrate.sql](task-engine-phase2-premigrate.sql) applies the same statements outside a transaction, with the two indexes `CONCURRENTLY`. Every statement uses `IF NOT EXISTS`, so at deploy the migrator finds everything in place and only records the three migrations.

1. **Backup**: provider snapshot or `pg_dump -Fc` of prod, and confirm it finished.
2. **Window** (low traffic). `psql "$PROD_URL" -v ON_ERROR_STOP=1 -f docs/task-engine-phase2-premigrate.sql`. It sets `lock_timeout = 5s` (never queues behind a long query; on timeout just re-run, everything is IF NOT EXISTS). The only long lock is the `work_kind` table rewrite: about 1 s per 100k rows, measured; allow 2–3× on prod disk. The last query must return **0 invalid indexes**.
3. **Deploy** the code, with the migrator connection carrying `lock_timeout` (`PGOPTIONS='-c lock_timeout=5s'`, or `?options=-c%20lock_timeout%3D5s` on the URL; both checked with node-pg). Expected log: `0158_work_rules OK`, `0159_checklists OK`, `0160_delegation_due OK`, `0161_wa_state OK`, `0162_scoreboard OK`.
4. **Check**: `SELECT work_kind, count(*) FROM tasks GROUP BY 1;` and that the app boots.

**Rehearsed 15 Oct on a local copy:**
- Copy of the local DB rewound to before 0158.
- Pre-migrate run, then the migrator with `lock_timeout` → 3 × OK; a second run said "up to date".
- The resulting schema was compared with the normally migrated DB: **108 lines identical** (columns, the generated expression, indexes, FKs).
- The copy was then dropped.

## 4c. Language: English by default, Hindi / Hinglish on switch (Ranveer, 15 Oct)

Everything we built (Phase 1 + 2) had Hinglish hard-coded. Ranveer: default **professional English**, switchable to **Hindi** (Devanagari) or **Hinglish**.

- **Values** match master's task-brief setting: `english | hindi | hinglish`.
- **Org default**: `settings.taskEngine.language`, default `english`. Set in Rules setup or over MCP (`update_task_engine_settings`, `set_task_engine_language`).
- **Per person**: `users.profile.taskEngineLanguage` (no migration; `null` = org default). Anyone can change their own from the switch on My Work; owner / admin can set anyone's over MCP.
- **Resolved** as person → org → English, on the server too, so errors, WhatsApp lists / replies, digests and alerts go out in the reader's language.
- **What is not translated**: names and text people type (task titles, problems, solutions), form and chain names, sample data (marble words).
- **WhatsApp commands** are understood in every language (`2 DONE`, `2 ho gaya`, `2 हो गया`, `HELP`, `मदद`); only the replies change.
- **Screen names** (English / Hinglish / Hindi): My Work / Mera kaam / मेरा काम · Assign work / Kaam do / काम दो · At a glance / Ek nazar / एक नज़र · PC follow-up · Checklist Master · Scoreboard · Help Slip.
- **Code**: frontend dictionary `frontend/src/i18n/task-engine.ts` (English is the full set; missing Hindi / Hinglish keys fall back to English), backend catalog `backend/src/modules/task-engine/i18n/`.
- **MCP gaps closed in the same change**: `get_my_work`, `list_help_slips`, `set_task_engine_language` (the coverage audit listed `status`, `my-work`, `help-slips/mine` as uncovered).

## 5. Verification (every slice)

1. **Unit tests (jest)** for every pure util:
   - Occurrences, week score, delegation colour, WhatsApp parser, AI parse post-processing (member matching).
   - Edge cases listed in the slice.
2. **Smoke script** — extend `scripts/smoke-task-engine.ts` (local DB, own throwaway org):
   - Each slice adds its story.
   - Phase 1's 146 checks must stay green.
3. `nest build` / type-check and lint for backend and frontend.
4. **Browser check** on a phone viewport (doer screens) and desktop (owner / PC), local stack, temporary demo user removed after.
5. **MCP catalog spec** plus smoke calls as owner and as agent (allowed and refused).
6. Anything that cannot be tested locally (real WhatsApp delivery, live groups) is listed as **not verified** in the progress log. It is then checked on the live account with Ankit sir's go-ahead, behind its switch.

Nothing goes to master without 1–3 green. Live switches stay **off** until the owner turns them on.

---

## 6. Risks

| Risk | Mitigation |
|---|---|
| Scoreboard numbers disagree with what people feel → loss of trust | Rules in §3.4 signed off first. Each % links to the list of tasks behind it |
| Checklist flood (many daily items × people) on day 1 | Templates start on a chosen date. Go-live preview like Phase 1 |
| WhatsApp number banned or rate-limited by many replies | Existing daily cap. Replies only to members. One message per digest |
| AI mis-assigns a delegation | Nothing is created without review (S3). Auto mode in S7 is per group and off by default |
| The single notifier number is down → S5 / S7 silent | Board shows notifier status. Morning list failure is logged per user (existing `notify_skipped`) |
| Phase 1 behaviour regresses | S1 keeps FMS paths unchanged. The Phase 1 smoke is the gate |

---

## 7. Out of scope (Phase 2)

- Flutter / native app (web, phone-first, add-to-home-screen).
- Sales FMS and the export chain.
- Payroll or incentives tied to the score.
- Automatic vendor ordering.

---

## 8. Progress log

**S1 — built 14 Oct 2026, committed `ed75aeb1` on `wip/task-engine-s1` (15 Oct).**
- Migration `0158_work_rules`: generated `tasks.work_kind`, `proof_type`, `proof`, an index, `process_steps.skip_mode`, `process_templates.subject_label`.
- All §3.3 rules are in settings (defaults + clean-up + per-section merge), with a **Rules setup** tab.
- "Not required" flow: pending / approve / reject → side task / confirm_first / off / withdrawn / no-reply escalate or auto-approve.
- Proof on `POST /tasks/:id/complete`.
- `my-work` covers every kind of work, with the weekly score, NR pending for the PC, and the item label from the chain (the hard-coded `block_quality` read is gone).
- Web: new Mera kaam with WorkCard; drawer NR state, camera capture and item label; chain editor gets skip mode and item name.
- MCP: `decide_not_required`, proof on `complete_task`, new rules keys, `skipMode` / `subjectLabel`.
- Checked:
  - Jest: 164/164 in the task-engine, tasks and mcp suites (score fixtures −10% / −13%, −20% / −25%).
  - Smoke: **179/179** (Phase 1's 146 + 33 S1).
  - Type-check clean.
  - Lint clean on touched files.
  - Browser at 390 px as doer and PC: list, tabs, chips, cards, drawer. The FMS card buttons were fixed after the first look.
- Not verified:
  - The skip modal opened from a card, and the Rules setup tab on desktop. Screenshots ran but weren't reviewed before the local disk filled up.
  - The final label tweak ("OK").
  - A rerun of smoke after the lint-only edits.
- **15 Oct follow-up (the list above is kept as written):**
  - Smoke rerun 179/179.
  - Screenshots reviewed and fine: Rules setup (desktop, full page), the skip modal opened from a card, and the PC "OK" button.
  - Local demo org deleted (all counts 0).
  - 0158 lock measured on a copy of the `tasks` table with fake rows: about 1.6 s at 200k rows, about 10.3 s at 1M. Prod row count still unknown; not applied to prod.
- Remaining "Block" wording in Phase 1 screens (block journey, board, go-live, alerts text) still needs moving to `subject_label`.


**S2 — built 15 Oct 2026 (night, `wip/task-engine-s1`).** Checklist Master.
- Migration `0159_checklists`: `checklist_templates` table, `tasks.checklist_id` + `planned_for`, partial unique index (one live occurrence per checklist per day).
- Generator in the 15-minute tick:
  - Today's occurrences plus the next one; the scheduler now also runs for orgs that only have checklists.
  - Holiday rule (next / previous working day / skip), month-end (31st = last day), leave → backup.
  - Daily items left undone expire as `missed`, which counts as "nahi hua" (rule `checklist.expireDaily`); weekly and longer stay open.
  - Per-checklist grace goes into the score.
- Lock: when the first occurrence falls due, the checklist locks. After that only owner / admin / PC edit; a manager can edit before then.
- Edit or delete remakes or removes only open occurrences not yet due; history stays.
- Tasks page: checklist (and later delegation / material) tasks are in the **Office** area, not Sales.
- Web: `/dashboard/operations/checklists` (screen 7: chips, table with "Pichle 4 hafte", add / edit / stop form); Mera kaam cards show frequency · department. Entry button on Operations Forms.
- MCP: `list_checklists`, `save_checklist`, `delete_checklist` (confirm).
- Checked:
  - Jest 178/178 (checklist dates 12 + score missed / grace).
  - Smoke **199/199** (+20 S2: create / first day / re-run / lock / photo + number proof / missed / weekly stays / holiday shift + skip / leave backup / edit remakes / remove / MCP).
  - Type-check and lint clean.
  - Browser: Checklist Master (desktop, edit form) and Mera kaam Aaj + Aane wale (phone) reviewed.
- Not done / known:
  - The Tasks page "Complete" has no proof upload, so a photo/number checklist must be done from Mera kaam (the server refuses otherwise).
  - No late-ladder alerts for checklists yet (the ladder is FMS-only).
  - The local demo org `s2-browser-…` was deleted on 15 Oct with Ranveer's OK (all counts 0; the S1 demo org was already gone).


**S3 — built 15 Oct 2026 (night, `wip/task-engine-s1`).** Delegation, Kaam do, PC follow-up.
- Migration `0160_delegation_due`: `tasks.original_due_at`, `due_change_count` (constant default, no table rewrite).
- Kaam do (`/dashboard/operations/kaam-do`, screen 8):
  - The owner types or speaks (mic → existing `/ai/stt/transcribe`), and `POST /task-engine/delegations/parse` asks the org's AI to split it into tasks.
  - A name the AI heard but couldn't match to exactly one member is left blank with "samajh nahi aaya — chuno"; it's never guessed.
  - Bad deadlines are dropped. "Kal tak" uses the new rule `delegation.defaultTime` (Rules setup, 18:00).
  - **Nothing is created until "N kaam bhejo"** (`POST /task-engine/delegations`, bell + optional WhatsApp).
  - If the AI is down, the user gets a clear "Khud jodo" message, not a 500. "Khud jodo" works without AI.
- Date moves: `PATCH /task-engine/tasks/:id/due` (who gave it / PC / manager). Each move is counted and logged (`due_changed`), the first date is kept, and the late ladder restarts.
- Colour (pure util, Rules setup thresholds): 1 move Yellow, 2 Red, overdue Red, frozen when done.
- PC follow-up (`/dashboard/operations/follow-up`, screen 5): counts, "Overdue — phone karo" (Call `tel:` or "Number not available", **Nayi date** modal), delegation sheet Red first. The FMS stage strip stays on the Production board (linked).
- Mera kaam delegation cards show the colour + "N baar date badli". Delegations are in the Tasks page Office area.
- Sidebar (non-agents): Kaam do, PC follow-up, Checklist Master. Delegation and checklist sections in Rules setup are now live (badge removed).
- MCP: `create_delegation` (text → read, then tasks + confirm → create), `change_task_due`, `get_follow_up`.
- Checked:
  - Jest 185/185 (colour, member matching, due sanity).
  - Smoke **216/216** (+17 S3, AI replaced by a fake).
  - The app boots with the new AiModule import (no circular-dependency error).
  - Type-check and lint clean on touched files.
  - Browser: Kaam do (phone) via "Khud jodo" → sent; follow-up board overdue → Nayi date → Red / Yellow; doer card colour.
- **Not verified:** the real AI reading. This machine has a dummy OpenAI key, so only the fake-AI smoke and the "AI down" path were tested. Check "AI se banao" once on live with a real key (read-only: it creates nothing until Send).

**S3 change — 15 Oct 2026: no VentaIQ AI in Kaam do.** Ranveer: VentaIQ's own model tokens are not spent on a feature unless he approves it first; splitting the owner's words is for MCP (the owner's own Claude).
- Removed: "AI se banao", the "Aapne bola" box and the mic on Kaam do; `POST /task-engine/delegations/parse` and the service `parse()` (Gemini `task_engine_delegation_parse`); the task-engine `AiModule` import.
- Kaam do is now "Khud jodo" → check → "N kaam bhejo".
- MCP `create_delegation` is create-only: the owner's Claude reads the words, gets ids from `list_members`, shows the owner, then sends tasks with confirm=true.
- Smoke 289/289, Jest (task-engine + MCP) 182/182, front and back type-check clean.
- Help Slip form mic also removed (it used `/ai/stt/transcribe`), with `useVoiceNote`. Task Engine screens now make no VentaIQ AI calls.


**S4 — built 15 Oct 2026 (night, `wip/task-engine-s1`).** Help Slip v2.
- `POST /task-engine/tasks/:id/help-slip` on **any** open task (chain step, checklist, delegation):
  - Problem + the doer's own solutions (`helpSlip.requireSolutions`, default 3, distinct) + optional category / person.
  - The task becomes atka (still counts late).
  - The slip stays a task row with `metadata.helpSlip`.
- Routing (pure util, Rules setup values):
  - Solver: the person picked, else the category's solvers, else the old route list, else the PC, else the owners.
  - Fallback: the category's list, else **PC, then owner**, one level per answer window. Each level is added to the slip's people and told.
  - The old global escalate list is no longer used for v2 slips; old reason-only slips keep their old path.
- Digest at `helpSlip.digestTimes`: one WhatsApp per solver listing every slip waiting on them, numbered solutions; once per slot (claim-first, same as the morning list).
- Answer: `POST /task-engine/help-slips/:id/answer` — tick 1..n, or 0 with own words. The slip closes, the task opens again, and the doer gets a WhatsApp "Jawab: Sol. 2 — …". "Meri pichli slips": `GET /task-engine/help-slips/mine`.
- A task finished another way closes its open slip (both completion paths).
- The old reason-only "Atka hai" (`/tasks/:id/block`, MCP `block_factory_task`) is refused while solutions are required. The engine method stays only for old tests.
- Web:
  - Help Slip form (screen 3: problem + voice, category, numbered solutions, Kisko jaaye, my last slips, digest-time note) from every card and the drawer; the old Atka modal was removed.
  - Solvers answer in Mera kaam with the solutions as buttons.
- MCP: `raise_help_slip`, `answer_help_slip`.
- Checked:
  - Jest 191/191.
  - Smoke **233/233** (+16 S4: refusals, routing, bell, digest once per slot and not early, PC then owner escalation, answer, own answer, done closes slip, MCP).
  - Type-check and lint clean.
  - Browser (phone): doer raised a slip from a checklist card, owner-solver ticked Sol. 2, the doer's task opened again.
- **15 Oct (Ranveer's review):**
  - The required count stays a Rules setup value (`helpSlip.requireSolutions`, default 3).
  - New rule `helpSlip.allowNoIdea` (default on): the doer can tick "Mujhe koi solution nahi pata". The slip goes with no solutions, the digest says so, and the solver must write the answer; when the rule is off, that's refused.
  - Phase 1 reason-only slips are confirmed to stay on the old path: the old escalate list, no v2 chain, not in the digest, and still closed with "Hal ho gaya".
  - Smoke 241/241.
- Not covered: digest WhatsApp delivery on a real number (smoke uses a fake queue). The Ek nazar digest panel (owner desk view) comes with S6.


**S5 — built 15 Oct 2026 (`wip/task-engine-s1`).** WhatsApp replies, with Ranveer's changes.
- Migration `0161_wa_state`: new table `task_engine_wa_state` (org, user, kind, key unique, data, `expires_at`). Holds the day's numbering, processed messages, the waiting photo, undo marks, the fail cooldown and HELP drafts. Expired rows are deleted every tick. Nothing in memory.
- Hook:
  - `ConversationResolver` keeps its exact-match drop unchanged. Just before dropping a member's notifier message it emits `task-engine.wa-reply` (`src/shared/events/task-engine-wa.event.ts`) with a `storeMedia` callback (new `MediaIngestService.storeInboundMediaAt`).
  - Format mismatches (last-10 match only) are logged as warnings with no behaviour change (Q-S5c).
- `TaskEngineWaReplyService` (switch `whatsappReplies.enabled` + `testUserIds`):
  - Stable daily numbering (new work gets the next number; LIST never renumbers).
  - `N DONE` / `done N` / `N ho gaya` / `1 3 DONE` / `N DONE 450`, through the normal completion path with proof (`via: whatsapp`).
  - A photo with the caption, or a photo then `N DONE` within the photo window.
  - Chain steps are never closed by text (form link; the photo is kept on the task).
  - `UNDO` / `GALAT N` within `undoMinutes`.
  - `HELP N …` → DB draft with the auto-picked category (label words, else "Other"), link to the app form.
  - A time reply is recorded only (`promised` event + bell to the PC; the date doesn't move).
  - `LIST`. A format hint once per cooldown for broken commands; silence for chit-chat.
  - Replies go only to the sender, outside the daily alert cap.
- Morning list: people with replies on get the numbered list; everyone else gets the old list unchanged.
- Web:
  - Links `?task=` (opens the step's form) and `?help=` (Help Slip form pre-filled from the WhatsApp draft) on Mera kaam.
  - A "WhatsApp se jawab" section in Rules setup.
- MCP: `whatsappReplies` in `update_task_engine_settings`.
- Checked:
  - Unit (parser 15 cases, numbering, category).
  - Smoke **264/264** (+23 S5: switch off, test list, LIST, done, duplicate, photo window incl. expiry, number, FMS link, GALAT, undo window, stable numbering, HELP draft + "Other", time recorded only, chit-chat silent, hint cooldown, morning list, state cleanup).
  - **End to end through the real webhook → queue → normalizer → resolver → event path** on the local backend with `EVOLUTION_API_URL` pointed at `127.0.0.1:9`, so nothing could leave (6/6, its own org created and deleted). Outbound attempts went only to the fake test number and were refused locally.
  - Jest 287/287 (incl. evolution). Type-check clean. Lint: 0 new errors (files that already had errors in master keep the same count).
  - Browser: the `?help=` link opens the form pre-filled; the Rules section was reviewed.
- **Not done:**
  - Real WhatsApp. Only on Ranveer's number, when he says go: switch on with `testUserIds = [Ranveer]` on the chosen org.
  - The WhatsApp photo kept on a chain step is not yet pre-filled into the step's form.
  - Local demo org `s5-browser-…` (users `s5-*@demo.local`) is waiting for Ranveer's OK to delete.


**S6 — built 15 Oct 2026 (`wip/task-engine-s1`).** Scoreboard, Ek nazar, Monday commitment.
- Migration `0162_scoreboard`: two new empty tables, so no lock on existing ones.
  - `work_week_scores` (person × week × kind: planned, done, `done_in_plan`, late; unique), frozen.
  - `work_commitments` (person × week: % nahi hua / % late promise, signed at / by, `changes` log).
- `TaskEngineScoreboardService`:
  - Live score per person and kind from `score.util`. An unclaimed "sabko dikhe" task counts for every candidate.
  - The **Monday snapshot** runs once per week from the tick (claim-first). Frozen weeks are read as they were; a closed week never changes.
  - `me` (last closed week, by kind with a Lead row, 4-week trend, last week's promise kept or not, this week's promise).
  - `team` (owner / admin / PC see everyone, a manager sees their team, a worker is refused; worst first; counts: team %, chain items finished, help slips waiting on me).
  - `sign`: doer signs once; then locked; editors (Rules list, else owner / admin / PC) change it **with a reason**, and every change is logged.
- Routes `GET /task-engine/scoreboard/me`, `GET …/team`, `POST …/commitment`. MCP `get_scoreboard` (team or one person), `sign_commitment`.
- Web:
  - Mera kaam **bottom bar Kaam / Help Slip / Score**. Score = screen 4. Help Slip = "Meri help slips".
  - **Ek nazar** (`/dashboard/operations/ek-nazar`, screen 6): KPIs; team table with G/Y/R pills, "Abhi baaki" / signed; owner / PC "Likho / Badlo" with a reason; the help-slip digest panel to tick answers.
  - PC follow-up gets the chain **stage strip** (screen 5, from the Production board).
- Checked:
  - Smoke **281/281** (+16 S6). **The design's own week reproduced**: 42 / 38 / 5 → −10% Green / −13% Yellow, by kind 30/28/3 · 8/7/2 · 4/3/0. Also: frozen week unchanged after a late finish; sign / lock / reason / log; worker can't sign for others; team worst first; manager team-only; worker refused; snapshot once per week; MCP incl. refusal.
  - Jest 381/381. Type-check and lint clean.
  - Browser: Score tab (phone) and Ek nazar (desktop) reviewed against screens 4 and 6. Two fixes made (button label; empty kinds hidden, Lead row always shown).
- **Not done:**
  - "Delegation 15/20" marks (waiting for the designer).
  - The WhatsApp side of the Monday meeting (no score message on WhatsApp yet).
  - Local demo org `s6-browser-…` waiting for Ranveer's OK to delete.

**MCP for the owner — built 15 Oct 2026 (`wip/task-engine-s1`).** Four tools, no migration, no VentaIQ AI.
- `list_delegations`: delegation register, done and open, any period. Filters: doer, giver, status, colour, given / done / due date from–to (org time zone), title words. Tally over every match (done on time / late, G/Y/R). Owner / manager / PC see all; others only work given by or to them.
- `remind_overdue`: one bell + WhatsApp per late doer, listing their overdue work in their language. Preview first: who gets what and whether WhatsApp reaches them (`ready | no_phone | no_notifier | daily_cap | test_mode`). Sends only with `send=true`. Counts toward the daily cap. Shared tasks are left out.
- `update_delegation` (title, description, doer, proof; the new doer gets "New task", the old one is told) and `cancel_delegation` (soft delete, out of the score, `confirm=true`). Both allowed for who gave it, the PC or a manager. New `task_events` types `edited` and `cancelled`.
- Notifier: `notify()` now returns the WhatsApp outcome per person; `whatsAppReadiness()` gives the same check without sending.
- **Loophole closed:** `update_task` used to move a delegation's date without counting it. It now counts it like `change_task_due` (`due_change_count`, `original_due_at`, a `due_changed` event).
- Checked: Jest (task-engine + mcp) 184/184 incl. new `delegationTally` / `overdueByDoer` tests; type-check clean. **Not yet run against a DB** (local stack was down).

---

## 9. Questions

All §3.3 defaults are **pending sir confirm**. Sir can change any of them later in Rules setup without code.

**Design mistakes (the screens calculate, so no decision needed):**
- Screen 6 header says −13% nahi hua. Its own table gives 22/186 = −12%. The built screen shows the calculated value.
- Ramesh's resin slip is addressed to the Plant head but appears in Ankit sir's 12 baje digest. The digest goes only to the slip's solver (or whoever it was escalated to).
- Screen 10 closes an FMS step with "1 DONE". FMS steps never close by reply (S5).

**Open:**
1. **Designer:** "Delegation 15/20" marks. *"20 aur 80 marks kin cheezon se bante hain, aur Green/Yellow/Red aur weekly % se kaise nikalte hain?"* Not built until answered.
2. **Each org (not code):** help-slip category → solver → time → fallback table, filled in Rules setup.
3. **Sir:** NeoSapien. How does he share notes today? Only needed if the WhatsApp forward isn't enough.

---

## 10. Interactive operations (owner ask, 16 Oct 2026)

Owner: "cheezein clickable honi chahiye, interactive UI". Language stays as it is: English by default, Hindi / Hinglish on switch. Every new label goes in `frontend/src/i18n/task-engine/messages.ts` (and backend `i18n/messages.ts` for server text) in all three.

**Audit (what is read-only today):**

| Screen | Clickable now | Read-only today |
|---|---|---|
| PC follow-up | Production board button, Call, New date | 4 count tiles, stage strip, task title, doer name, every delegation row; "New date" button is cut off on desktop |
| Production board | Block chips, block numbers in Stuck, Find / Settings | Count tiles, column headers, Stuck row (only the block number), Team rows |
| Ek nazar | Target Write / Edit, help-slip ticks | Count tiles, person rows (no drill-down to the person's week / work) |
| Block journey | Back, parent block | Holder names (fine as is) |
| Checklist Master, Kaam do, Forms | Already interactive (edit, send, fill) | — |

**Build (in order):**
- **I1 Backend routes** (service code from 15 Oct reused):
  - `GET task-engine/tasks/:id/overview`: any kind, for the PC drawer. Detail, who gave it, dates and every move, history (task_events with names), open help slip, block link.
  - `GET delegations`, `PATCH delegations/:id`, `POST delegations/:id/cancel`, `POST follow-up/remind`.
  - `followUp` also returns the open help slips and the Not-required list (for the tiles).
  - `my-work` and `scoreboard/me` take `?userId=` (owner / manager / PC only), with the same check as MCP.
- **I2 Task drawer (PC view)**, one component. Opens from a row. Actions by kind:
  - New date, Give to someone else, Cancel (delegation)
  - Remind on WhatsApp
  - Not required OK / No
  - Answer help slip
- **I3 PC follow-up:**
  - Tiles filter the page.
  - Rows open the drawer.
  - Doer name opens the person's work.
  - "Remind everyone" (preview → send).
  - Delegation sheet filters (colour, person) + link to the register.
  - Stage → board filtered to that step.
  - Fix the cut-off button.
- **I4 Delegation register page** `/dashboard/operations/delegations`: filters + tally; rows open the drawer.
- **I5 Production board:**
  - `?step=` highlights and scrolls to the step.
  - Tiles filter Stuck.
  - Stuck rows open the drawer.
  - Team rows open the person's work.
- **I6 Ek nazar:** person row opens their week (score by kind, trend) and open work; tiles jump to their section.
- Check each with type-check, lint, jest, and the browser in all three languages (desktop + phone width).


**§10 progress — built 16 Oct 2026 (`wip/task-engine-s1`, not committed).** I1–I6 done; no migration.
- Backend:
  - `TaskEngineOverviewService` (`GET tasks/:id/overview`, `personInScope`).
  - Routes: `GET delegations` (+ `timing=on_time|late`), `PATCH delegations/:id`, `POST delegations/:id/cancel`, `POST follow-up/remind`.
  - `followUp` returns `helpSlips`, `notRequired` and `doerUserId`.
  - `my-work` / `scoreboard/me` take `?userId=`. `myWork` labels follow the viewer's language.
- Frontend:
  - `TaskPeekDrawer`, `PersonDrawer`, `RemindModal`, `useOpsDrawers`.
  - PC follow-up rebuilt (tiles filter, rows / names open drawers, stage → `board?step=`, sheet filters, Remind everyone; the cut-off New date button fixed).
  - New `/dashboard/operations/delegations`.
  - Board: `?step=`, header picks a step, Late / Blocked tiles filter Stuck, rows / people open drawers.
  - Ek nazar: tiles jump, rows open the person.
  - Kaam do links to the register. 120 new labels in English / Hinglish / Hindi.
- Checked on the local stack (demo org `s6-browser-…`, workers off, members have no WhatsApp number, so nothing was sent):
  - Every new route as owner and as worker: worker refused on the board, remind and others' work; worker sees only their own register.
  - Edit, give to someone else, new date, remind, cancel and history.
  - Overview in all 3 languages; server errors and late labels come in Hindi.
  - The old Tasks-page date edit is now counted.
  - Bug found and fixed: date-move history was read as user ids (500).
  - Type-check, lint, Jest 184/184; all 5 pages compile.
  - **Not done: clicking through in a real browser.** No browser tool was available in this session.
- Test data left on the demo org: "delegation 3" edited, then cancelled; "Overview test (temp)" created, then cancelled.
