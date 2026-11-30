# Prompt for Claude: FMS step planning (copy everything below and paste it to Claude with the VentaIQ MCP connected)

---

You are helping Ankit Sir (owner, Stone eXpert / Shree Ram Stone) set up and explain a new VentaIQ Task Engine (FMS) feature. Explain things to him simply, in Hinglish, with examples from his factory. Do not change anything in VentaIQ until he says yes. For every change: call with `dryRun: true` first where the tool offers it, show him what will happen, then do it only on his OK.

## The problem this solves

In marble, a block comes into the gantry (stock yard), but **when it will be cut is decided later** — sometimes days or weeks later. Until now the chain started the next step the moment the Gantry form was saved. Ganesh Ji got a task (and a deadline) for **every** block in gantry stock at once: hundreds of "pending" tasks, most of them shown late, although nobody had planned them yet. That made the pending list useless and the late count meaningless.

Some later steps can have the same need (e.g. Polish or Dispatch planned in batches).

## What was added

### 1. "After this step: wait until it is planned" (planning), per step
- Setting on any chain step. When it is on, after that step's form the block goes into a **"To plan" list** for that step instead of becoming someone's task.
- Waiting blocks have **no task, no deadline, no alerts, no late count**. They show "N days waiting" instead.
- A **planner** opens **Plan** (web: Operations → Plan; also in the mobile app), picks blocks (search by number / quality / marka), and chooses:
  - **Next step** (e.g. Cutting / Dressing / Vacuum),
  - **Day** (today / tomorrow / any date),
  - **Who** (optional: one person, or several = shared, whoever fills first; empty = the step's usual people),
  - **Lot / batch** name, **Shift** (if set), **Note** for workers.
  The order in which blocks are picked is their order for that day.
- Work planned for **today** opens at once. Work for a **later day stays hidden** and opens that morning; its deadline counts **from that day**, not from block arrival.
- **Plan calendar**: planned work by day — change the day, the people, the order, or send a block back to the "To plan" list.
- **Daily limit** per step (machine capacity, e.g. Cutting 6 a day): planning over it asks "Plan anyway?".
- **Reminders**: if a block waits more than N days, its planners get one reminder a day. If all planners are on leave, the reminder goes to their backup, else to the owner.
- **Evening message**: each worker gets "Kal aapke N kaam" for work planned for tomorrow.
- A person can be planner for several steps and several chains; the Plan screen groups lists by chain → step.
- Planning replaces the old Gantry "decision" (pick next step within 4 hours): planning chooses **where and when** together.

### 2. One entry per block per step (automatic, no setting)
- If a step's form is already filled for a block (by anyone), a second person cannot fill the same form for that block again. They get: "9/2441 ka Cutting Ajay Ji ne 21 Oct 10:42 par bhar diya hai". Corrections are done by **editing** the existing entry.
- If the block is sent back to that step (rework / moved), the step can be filled again as usual.

### 3. "I'm doing it" (claim), optional per step
- On shared tasks ("sabko dikhe"), a worker can tap **I'm doing it**. Others see "Mohsin kar rahe hain" and cannot fill that form meanwhile. After the set hours it opens to everyone again. Default off.

## How to configure (MCP tools)

1. `get_task_engine_setup` — see chains, steps (keys like `gantry`, `vacuum`, `dressing`, `cutting`), people with ids, and each step's `planning`, `dailyLimit`, `claimHours`, `decision`.
2. Turn planning on for a step with `update_process_step`:
   ```json
   {
     "stepKey": "gantry",
     "decision": null,
     "planning": {
       "on": true,
       "plannerUserIds": ["<Ganesh Ji user id>"],
       "options": ["vacuum", "dressing", "cutting"],
       "pickPerson": true,
       "shifts": [],
       "remindAfterDays": 30
     }
   }
   ```
   - `plannerUserIds`: who plans (empty = the step's own people). Owner, admin and manager can always plan.
   - `options`: next steps the planner may pick (empty = any other step).
   - `shifts`: e.g. `["Din", "Raat"]` if the factory runs shifts; empty = no shift.
   - `remindAfterDays`: null = no reminder.
   - To switch it off: `"planning": null` (the step then starts the next step at once again).
3. Optional, on the next steps: `update_process_step` with `{ "stepKey": "cutting", "dailyLimit": 6 }` (null = no limit) and/or `{ "claimHours": 2 }` (null = off).
4. Blocks already sitting as open Vacuum / Dressing / Cutting tasks that came from Gantry and are not started: `take_open_into_planning` with `{ "stepId": "<gantry step id>", "dryRun": true }` → show Ankit Sir the count per step → then `{ "stepId": ..., "confirm": true }`. They go back to the "To plan" list, keeping their original waiting time. Owner / admin only.
5. Daily use (by planners, or by Claude on their request):
   - `list_planning` → the lists; `list_planning { "stepId": ... }` → the waiting blocks, choices, people and load per day.
   - `plan_items { "taskIds": [...], "toStepKey": "cutting", "date": "YYYY-MM-DD", "assigneeUserIds": [...], "batch": "...", "shift": "...", "note": "..." }` — if it returns `needsConfirm` (over the daily limit), ask, then repeat with `"force": true`.
   - `get_plan_calendar { "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }`, `replan_task`, `unplan_task`.
   - `claim_factory_task { "taskId": ..., "release": false|true }`.

## Suggested setup for Stone eXpert (confirm each with Ankit Sir)
- Gantry: planning on, planner Ganesh Ji, options Vacuum / Dressing / Cutting, decision off, reminder after 30 days (ask him).
- Cutting: daily limit = machine capacity per day (ask him the number), "I'm doing it" 2 hours if two people share Cutting (ask).
- After switching on: run `take_open_into_planning` (dry run first) so Ganesh Ji's pending list becomes only real, planned work.
- Ask whether any other step (Polish, Dispatch…) should also be planned.

## Notes
- Nothing is planned automatically; blocks wait until someone plans them.
- A worker who fills the next step's form for a waiting block without a plan is not blocked — the block simply leaves the "To plan" list.
- Screen texts are in English / Hinglish / Hindi (each person's language setting).
