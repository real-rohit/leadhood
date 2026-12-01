# Task Engine — capacity, the line, and backlog (plan, 18 Oct 2026)

Status: **capacity / line (Q1–Q6) plan only. Q7 Hold & Release built 18 Oct (below).** Part A is for the owner (Ankit sir) and the
team; Part B is how we build it.

---

## Part A — for the owner

### The problem
Today every block gets its deadline from the moment it reaches a step
("Gantry within 1 day"). A step can only finish so many blocks a day. When 171
blocks wait at Gantry and Ganesh can do about 10 a day, by the next day ~160 show
**late** — not because Ganesh is slow, but because the line is long.

What that causes:
- The worker's screen holds every block at once: long lists, a heavy phone.
- Everyone's score turns red, so the score stops meaning anything.
- The owner can't see the real problem: **which step is the bottleneck**.

### How factories handle it (what we take from each)
| Method | Idea | We take |
|---|---|---|
| Cut-off / opening stock (sheet FMS) | Work from before go-live is "backlog", not late | Backlog label, left out of the score |
| Capacity planning (MRP / APS) | Each step has a daily capacity; the plan follows it | **Daily capacity per step** |
| Kanban (pull, WIP limit) | Only a few jobs are "active"; the rest wait in a queue | **Today's work vs. the line** |
| Expedite lane | Urgent jobs jump the queue | **Pin to top** |
| Theory of Constraints | Watch the bottleneck; release work at its pace | **Line length per step on the board** |

### How it will work
1. **Daily capacity — a setting on each step**, set by the owner (e.g. Gantry 10
   a day, Cutting 6). Empty = exactly today's behaviour. Nothing is fixed in code;
   every owner sets their own steps.
2. **The line.** A block that reaches a step with a capacity waits **in the line**.
   It has no deadline yet, is not late and is not in anyone's score.
3. **Each working morning** (the org's calendar, holidays skipped) the system moves
   up to *capacity* blocks from the line into **Today's work**. From that moment the
   step's normal timing applies (e.g. 1 day). Late now means really late.
4. **Order of the line:** pinned blocks first, then first come, first served (the
   date the block arrived).
5. **Worker's screen:** *Today's work* as cards, and **"In line (n)"** closed below
   with a count. Finished early? **"Take the next one"** pulls the next block from
   the line.
6. **Owner / PC:** **Pin to top** (urgent customer), **Move to today** for one
   block, and the board shows per step: *in line · today · late*. A long line =
   the bottleneck → add a person or a shift.
7. **Go-live backlog:** blocks already in the factory on go-live day enter the line
   marked **Backlog**, and come out at the step's capacity. Whether backlog counts
   in the score after it comes out is the owner's choice (below).
8. **Fewer alerts:** "new task" WhatsApp / push goes out when a block moves to
   *today*, not when it joins the line (no flood of 171 messages).

### Decisions needed from the owner
| # | Question | Our default |
|---|---|---|
| D1 | Capacity of each step (blocks per day) | Owner fills; empty = no line |
| D2 | **Daily target** (move N each morning) or **WIP limit** (keep N open at any time, the next comes as one finishes)? | Daily target |
| D3 | Order of the line | Pinned, then oldest first |
| D4 | Does backlog work count in the score once it moves to today? | No — backlog stays out of the score |
| D5 | May the worker pull more than the capacity ("Take the next one")? | Yes |
| D6 | Who may pin / move to today? | Owner, admin, PC |
| D7 | The ~160 Gantry tasks that are late **now** at Stone eXpert: move them into the line? | Yes, after the owner sees the list |

---

## Part B — how we build it

### Data (one migration, additive)
- `process_steps.daily_capacity integer NULL` — null = no line (today's behaviour).
- `process_steps.capacity_mode varchar(16) NOT NULL DEFAULT 'daily'` — `daily` | `wip` (D2).
- `task_status` enum gains **`queued`** (`ALTER TYPE … ADD VALUE`; not used in the
  same migration). Every open-task query uses `OPEN_STATUSES` (todo / in_progress /
  blocked), so queued work is left out of lists, counts, overdue and the score
  automatically.
- On a queued task: `due_at = NULL`; `metadata.queuedAt`, `metadata.pinned`,
  `metadata.backlog`, `metadata.releasedAt` (no new columns).
- Index `(organization_id, process_step_id, status, created_at)` for the release query.

**Audit before shipping `queued`:** places that test `status <> 'done'` or parse
statuses — backend (2 queries found by grep), web status chips / filters, Flutter
`CRMTask` status parsing, MCP task tools. Each must treat `queued` as "waiting,
not open".

### Engine
- `createOpenTask` (task-engine.service.ts): if the step has a capacity → insert
  `status = 'queued'`, `due_at = NULL`, no new-task alert, event `queued`.
  Otherwise unchanged.
- **Release** — `releaseLine(orgId, stepId)`:
  - `daily`: room = capacity − tasks of this step released today; `wip`: room =
    capacity − open (todo / in_progress / blocked) tasks of this step.
  - Takes `room` queued tasks ordered `pinned DESC, instance started ASC`.
  - Sets `status = 'todo'`, `due_at = computeDueAt(now, slaHours, calendar)`,
    `metadata.releasedAt`, event `released`, the new-task alert, `task:updated`.
  - One transaction with an advisory lock per step (two releases can't both fill
    the same room).
- **When it runs:** the scheduler at the org's day start on working days (`daily`);
  after each task of the step closes (`wip`); after a capacity change; after
  go-live.
- **Pull:** `POST /task-engine/steps/:stepId/take-next` — the doer (a person of the
  step) gets the next queued task released and assigned to them (D5).
- **Owner actions:** `POST /task-engine/tasks/:id/pin` `{ pinned }`,
  `POST /task-engine/tasks/:id/release` (move to today now). Owner / admin / PC (D6).
- **Go-live:** `goLive` creates tasks the same way → steps with a capacity get a
  line; mark `metadata.backlog = true`.
- **Re-queue existing late work (D7):** `POST /task-engine/steps/:stepId/requeue`
  `{ olderThan?, onlyLate?, dryRun }` → dry-run lists the tasks; apply sets them
  `queued`, clears `due_at`, logs `requeued`. Prod: the dry-run list goes to the
  owner first.
- **Score (D4):** `score.util.ts` leaves out `metadata.backlog` tasks when the
  setting says so; queued work is never in the plan (no due date).

### Screens
- **Chain editor (web):** step → "Daily capacity" + "Daily target / Keep N open".
- **Tasks → FMS tab / My work (web + app):** *Today's work*; **"In line (n)"**
  closed by default — opens the first 20 with "Load more"; **Take the next one**.
- **Task drawer / overview:** Pin to top · Move to today (owner / PC); the line
  position ("12th in line at Gantry").
- **FMS board:** per step *in line · today · late*; the longest line marked as the
  bottleneck.
- **Kaam do / checklists:** unchanged (no line).

### MCP (owner's own Claude)
- `update_process_step` takes `dailyCapacity`, `capacityMode`.
- New: `get_step_line` (line per step: count, oldest, pinned), `pin_factory_task`,
  `release_factory_task`, `requeue_step_tasks` (dry-run first, `confirm` to apply).
- `get_task_engine_setup` / `get_production_board` show capacity and line length.

### Slices (in order)
| Slice | What | Ships alone? |
|---|---|---|
| Q1 | Migration + `queued` audit + engine queue on create + daily release + scheduler | Yes — capacity empty everywhere = no change |
| Q2 | Chain editor capacity setting + MCP `update_process_step` | Yes |
| Q3 | Web: In line section, Take next, Pin / Move to today, board line counts | Yes |
| Q4 | App: same on My work, Tasks FMS tab, task overview | Needs an APK |
| Q5 | Go-live backlog flag + requeue (dry-run → owner → apply) + score rule | Yes |
| Q6 | `wip` mode | After D2 |

Q1–Q3 + Q5 make the web whole; Q4 brings it to phones. Q5 apply on Stone eXpert
prod only after the owner has seen the dry-run list.

### Risks
- **`queued` in the enum** touches every status reader — the audit above is the
  main work of Q1.
- **Release at day start** needs the scheduler running; if it is down, the line
  doesn't move → "Take the next one" and "Move to today" are the manual fallback.
- **Two people on one step** (anyone mode): capacity is per step, not per person.
  Per-person capacity is later, if asked.

---

## Q7 — Hold & Release (built 18 Oct 2026, not yet on prod)

Owner / PC parks a block at its step with a reason from the owner's own list
(Settings → Rules → Hold reasons, or MCP `update_task_engine_settings.hold`).

- **Data:** migration `0176_task_on_hold` — `task_status` gains `on_hold`
  (enum value only). The hold lives in `tasks.metadata.hold`; past holds in
  `metadata.holdHistory`. Every open-work query uses todo / in_progress / blocked,
  so held work leaves worker lists, counts, late alerts and WhatsApp lists by itself.
- **Clock (industry "SLA pause"):** a reason with `pausesClock` stops the deadline
  (`due_at` cleared, time left kept) — only if the work is not late yet; late work
  keeps its deadline. Reasons without it (machine, material) keep the deadline, so
  they still count. Release → deadline = now + time left (or the old deadline).
- **Who:** per reason `holdBy` / `releaseBy` (roles owner / admin / manager / pc +
  named people); the owner always may.
- **Reminder:** the scheduler nudges whoever held it once a day after the "until"
  date or the reason's `remindAfterDays`.
- **A form submit for a held block still closes its step** (`openTask` sees
  `on_hold`).
- **Screens:** task drawer (web) / task screen (app): Hold (reason, note, until) and
  Release; "On hold" list on Tasks → FMS and on PC follow-up; reason editor in Rules.
- **API / MCP:** `POST /task-engine/tasks/:id/hold`, `POST …/release-hold`,
  `GET /task-engine/holds`; tools `hold_factory_task`, `release_held_task`,
  `list_held_tasks`.
- **Defaults:** 8 reasons (order, customer asked, payment, quality check, material,
  machine, owner's decision, other) — every org edits them.
- Chain steps only (not delegations / checklists). Worker "request a hold" is later.
