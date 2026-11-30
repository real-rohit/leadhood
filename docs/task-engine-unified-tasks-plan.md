# Task Engine — one Tasks page (18 Oct 2026)

Senior's ask: every task lives under the **Tasks** menu; the separate "My Work"
(Mera kaam) page goes. Each kind of task shows and is managed on its own tab.
Setup / management pages (FMS chains, forms, checklist master…) stay under
**Operations**. English by default (Task Engine language setting still works).
Ranveer tests on production himself — no test runs in this change.

## What the data already gives us

All work is in one `tasks` table. `work_kind` (generated, migration 0158) says
what it is: `lead`, `fms`, `checklist`, `delegation`, `help_slip`.
The Tasks board (`/tasks/board`, `/tasks`, `/tasks/facets`) only had two tabs:

- `agent` — escalation + human lead follow-ups (sales)
- `office` — `human_owned_follow_up` + `source=owner_created` ("New Office task")

FMS steps (`task_type=fms`), checklists, Kaam-do delegations
(`task_type=delegation`) and help slips were in neither tab — only on My Work.

## Changes

### 1. Backend — new board tabs (no migration)
`BOARD_TABS` gains `delegation`, `fms`, `checklist`, `help_slip`.

| Tab | Rows |
|---|---|
| `agent` | unchanged |
| `office` | unchanged (old APKs still send it) |
| `delegation` | old Office tasks **+** `task_type=delegation` (+ MCP no-lead) |
| `fms` | `task_type=fms` |
| `checklist` | `task_type=checklist` |
| `help_slip` | `task_type=help_slip` |

Lead / chat filters apply to `agent` only; the category filter to
`office` / `delegation` only. `tabs` in the board response carries a count for
every tab. Mine / team / assignee / priority / segments work the same for all.

WhatsApp links (`task-engine-wa-reply.service.ts`) go to
`/dashboard/tasks?view=my&…` instead of `/dashboard/my-work?…`.

### 2. Web Tasks page
Type switch at the top:
**My work · Sales · Delegation · FMS · Checklist · Help slip**

- **My work** = the old My Work page body, moved to
  `components/task-engine/MyWorkView.tsx` (cards, step form, Not required,
  Help slip, Score). Shown when the Task Engine is on and the person may see
  it. `?view=my`, `?task=`, `?help=` open it.
- **Sales / Delegation** = the existing lists (Agent / Office renamed).
  "New Office task" → "Assign task".
- **FMS / Checklist / Help slip** = the same Today / Overdue / Done cards,
  priority chips, assignee filter and list; a row opens the task drawer
  (`TaskPeekDrawer`: reassign, new date, remind, history). No generic
  Mark done / Edit / Force complete on these rows — the engine closes them.
- Task Engine tabs only show when the org runs a chain or checklist.
- A factory worker (nav = `my-work` only) sees just **My work**, no switch.

### 3. Sidebar + permissions
- "My Work" item removed; **Tasks** shows for `tasks` **or** `my-work`
  permission (no DB change: the `my-work` permission now means "Tasks, own
  work only"). Label is always "Tasks".
- `/dashboard/my-work` redirects to `/dashboard/tasks?view=my` (keeps `?task=` /
  `?help=` so old WhatsApp links work).
- Operations: **Forms · FMS · Checklists · Assign work · PC follow-up ·
  At a glance**. FMS = chain settings (many chains, groups) + board + block
  journeys.

### 4. Mobile
- Drawer "Mera kaam" item removed.
- Tasks screen gets **My work** (opens the Mera kaam screen) and the
  FMS / Checklist / Help slip / Delegation tabs from the same API; a row opens
  the Task Engine task screen.
- Worker mode unchanged in behaviour (lands on their work), titled "Tasks".

## Order
1 backend → 2 web Tasks page → 3 sidebar / redirect → 4 mobile.
Type-check after each; no tests (Ranveer tests on prod).

## Progress
- [x] 1 backend — tabs in `task-board.util.ts` + `escalation-task.service.ts`; WA links → Tasks. `tsc` clean.
- [x] 2 web Tasks page — type switch, My work tab (`MyWorkView`), engine rows open `TaskPeekDrawer`. `tsc` + eslint clean.
- [x] 3 sidebar / redirect — one Tasks item, Operations → FMS link, `my-work` permission opens Tasks.
- [x] 4 mobile — chips (My work · Sales · Delegation · FMS · Checklist · Help slip), engine rows open
  the task screen (doer) / overview (owner), drawer item gone, worker title "Tasks". `flutter analyze`: no new issues.
- Not done: no tests run (Ranveer tests on prod); not committed; APK not built.

## 18 Oct follow-ups
- Assign work (Kaam do) is a live page: form ready on open + last 30 days of given work (open / overdue / on time / late, per person, recent).
- The Stone eXpert Production sample is no longer offered to other orgs: removed from the FMS settings UI, the
  `POST /task-engine/templates/seed-production` endpoint and the `seed_production_chain` MCP tool.
  `seedProduction()` stays in the service only as the smoke-test fixture. Every org makes its own chains (New chain).
- The app fills **subforms** (another form embedded as repeating entries): manual "+ Add" or count-field entries,
  pushed parent answers, required checks; the server saves each entry as its own slip as on web. Only an unknown
  field type still shows "Browser mein kholo". App 1.0.0+41.
