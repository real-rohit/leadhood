# Custom Morning Brief + AI Employees (spec)

Owner ask, 2026-11-10: "there is no way to configure the morning brief; my user wants it dynamic and
customizable, according to him, different for every agent" and "a feature of creating and
summoning AI employees: the user configures what they do and whom they report to; they do tasks,
can monitor any agent and report back to the owner what they talked about with the agent, what they
found, what is going on — a complete AI employee; several per organization, on the agent screen,
with their own chat and thread, separate from the main agent".

Both follow the repo rules: English app text with i18n (web + app), every setting in the web UI
and on MCP with the same permissions, MCP hints for new pages, off by default, gemini-3.1-flash-lite
for model work with a daily spend cap, no alert sounds.

---

## Part A — Custom Morning Brief (per member)

### Today
`assistant-edition.service.ts` `build()` makes ~18 sections in a fixed order (`orderEdition`), at
the org's `startHour`, the same recipe for everyone; owners/managers additionally get team, week
review and pulse. Nothing is per member.

### What changes
A **Brief setup** per member, stored in the member's app config as `aiAgentBrief` (so member
templates carry it: set once for "Calling agent", every caller follows; keys changed by hand stay):

| Field | Meaning | Default |
|---|---|---|
| `sections` | ordered list of `{ id, on, size? }` from the catalogue below; order = order on screen | today's order, all on |
| `custom` | up to 5 owner-written sections (below) | none |
| `time` | the member's own ready time `HH:MM` (overrides org `startHour` for this member) | org start hour |
| `days` | weekdays it is written (`mon…sun`) | Mon–Sat |
| `length` | `short` (top 3 per list, no recap/coach) · `standard` · `full` | standard |
| `note` | a pinned line from the owner at the top ("Focus on Gujarat builders this week") | empty |
| `memberCanEdit` | the member may reorder / hide built-in sections for themself (not owner sections) | false |

**Built-in section catalogue** (ids = today's sections): top3, handoff, instructions, directives,
autopilot, plan, waiting, dontLose, pulse, target, team, week, recap, coach, chips. Owner/manager-
only ones (team, week) stay hidden for members whatever the setup says.

**Custom sections** (the "dynamic" part), each `{ id, title, kind, … }`:
- `leads` — a saved lead filter (Leads → saved filters, `filterPresets` service / `list_lead_filter_presets`) + "assigned to this member" →
  count + the first N leads as cards ("Gujarat builders not called in 3 days"). No AI cost.
- `tasks` — a task filter (kind / category / overdue / due today) → list. No AI cost.
- `ask` — an owner prompt the agent answers each morning from the member's data
  ("Which 3 customers are most likely to order this week and why?"). One flash-lite call per member
  per edition, counted in the member's daily budget; skipped (with a line saying so) when the
  budget is used up.
- `text` — a fixed note/checklist the owner writes (no AI).

### Where it is set
- **Web, owner/admin:** Team → member → AI Agent → **Morning Brief** card: drag to reorder,
  switches per section, custom sections editor, time/days/length, note, **Preview** (builds the
  brief for that member now without saving or sending), **Copy to…** other members / template.
- **Web + app, member:** "Customize" on their own edition (only when `memberCanEdit`): reorder /
  hide built-in sections; the owner's custom sections and note are locked.
- **MCP:** `get_member_brief`, `update_member_brief` (list args merge by id, `listRemove` /
  `listReplace` like other settings), `preview_member_brief`. Same permissions as the web.
- **API:** `GET/PATCH /assistant/brief/:userId`, `POST /assistant/brief/:userId/preview`.

### Engine changes
- `build()` takes the member's setup: computes only enabled sections (skips the queries of hidden
  ones), applies `length` caps, appends custom sections, then orders by the setup instead of the
  fixed `orderEdition` list (unknown / new built-ins go at their default place).
- `morningRun` writes each member's edition at **their** `time` on **their** `days`.
- Edition cache key includes a hash of the setup, so a change shows on "Refresh edition".

---

## Part B — AI Employees

### Idea
Named AI staff the owner hires inside VentaIQ ("Riya — Sales Supervisor", "Kabir — Follow-up
Desk"). Each has a job, a boss, people it looks after, a schedule, and its **own thread** with each
person it talks to, separate from the member's main AI Agent thread.

### An AI employee has
| Field | Meaning |
|---|---|
| `name`, `title`, `avatar` (icon + token colour) | how it shows up |
| `job` | free-text job description / instructions (its system prompt) |
| `reportsTo` | user ids it reports to (default: the creator) |
| `watches` | members / teams it looks after (for monitoring) |
| `duties` | scheduled routines, each `{ kind, at (HH:MM), days, on }` (below) |
| `tools` | what it may do: `read` (always) · `suggest` (drafts, held for approval) · `act` (low-risk writes on its own: notes, tasks, follow-ups, reminders) |
| `customerContact` | always **off** in v1: it never messages customers itself |
| `dailyBudgetUsd` | own cap (default $0.20), counted in the org's agent budget |
| `status` | active / paused |

**Duties (v1):**
- `check_in` — opens (or continues) its thread with each watched member: what is overdue, which
  customers are waiting, what was promised; asks what is blocking; records the member's answers.
- `audit` — reviews each watched member's day from data (calls made / missed, replies late,
  follow-ups skipped, promises not kept, stage moves) and writes findings with lead links.
- `report` — sends its boss a report: what it asked whom, what they answered, what it found,
  what it did, what needs the boss (with Approve / Reply buttons for held suggestions).
- `task` — a free-text recurring job run with its tools ("every evening, set tomorrow's follow-up
  for interested leads with none", "sweep handoffs older than 2 h") — `suggest` or `act` per `tools`.

### Where it lives
- **Owner/admin, web:** Settings → **AI Employees** (new page + MCP hints entry): list, hire
  (create from a template: Sales Supervisor, Follow-up Desk, Quality Auditor, or blank), edit,
  pause, delete, spend this week, last report.
- **Agent screen (web + app):** an **AI team** strip at the top showing the employees that talk
  to this person (watched by / reporting to them). Tap → that employee's own thread (chat with it,
  answer its check-in questions, see its reports). The main agent thread is untouched.
- **Notifications:** a check-in or report = one silent push / in-app badge on the employee's avatar.
- **MCP:** `list_ai_employees`, `create_ai_employee`, `update_ai_employee`, `pause_ai_employee`,
  `delete_ai_employee`, `run_ai_employee_duty` (now), `get_ai_employee_thread`,
  `message_ai_employee`, `list_ai_employee_reports`.

### How it runs
- Tables: `ai_employees` (setup above), `ai_employee_messages` (thread rows keyed by
  `employee_id` + `user_id`, same block format as `assistant_messages`), `ai_employee_runs`
  (duty runs: started/finished, cost, outcome, for the report + audit trail).
- A duty run = the existing brain loop (`assistant-agent.service` tool loop on flash-lite) with the
  employee's persona prompt, the watched members' context (same context services the edition and
  pulse use), and an MCP actor scoped to `read` (+ `suggest`/`act` tools from an allowlist).
  `suggest` writes are held exactly like the agent's confirm holds and shown to `reportsTo`.
- Check-in turns: the employee's message lands in the member's thread with it; the member's reply
  runs one employee turn (counted in the employee's budget, not the member's).
- Scheduler: the existing assistant schedules registry (one cron tick), per employee duty `at`
  in the org time zone, skipping paused employees, members on leave/blocked, and days not listed.
- Privacy: an employee only sees the members in `watches`; reports go only to `reportsTo`.

---

## Build order
1. **A1** brief setup storage + engine (backend, tests) → **A2** web owner editor + preview →
   **A3** member Customize (web + app) + MCP.
2. **B1** tables + CRUD + MCP + Settings → AI Employees page → **B2** duty runner (check_in,
   audit, report) + threads API → **B3** agent-screen AI team strip + employee thread (web + app)
   → **B4** `task` duty with suggest/act + approvals.

Each step ships on its own (A before B). Owner decisions taken as defaults (change any time):
employees never message customers in v1; members can't edit their brief unless the owner allows;
a custom `ask` section costs one flash-lite call per member per day.
