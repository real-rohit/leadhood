# Task Engine — safe chain changes while work is running

Owner: Ranveer · Written: 19 Oct 2026 · Builds on [task-engine-chains-groups-plan.md](task-engine-chains-groups-plan.md) and [task-engine-phase2-plan.md](task-engine-phase2-plan.md).

**Ask (Ranveer, 19 Oct):** Ankit sir changed the live Production chain: he renamed steps, removed the second form from several steps, and deleted the "Tenex" and "Fiber Alaska" steps. After that, 25 open tasks could not be opened ("This task's step no longer exists"). Nothing warned him first. **Every chain change that touches running work must show its effect before saving, let the owner choose what happens, and leave a record.** This must work for any owner and any chain, and everything must also work through MCP.

---

## 1. What the code does today (verified 19 Oct)

| Owner change | What happens to open work | Where |
|---|---|---|
| Rename a step | Safe. The id is kept. Open task titles keep the old name until the `fix/task-engine-step-delete` branch ships. | `updateStep` |
| Change a step key | Safe. Rules and SLA anchors are renamed too. | `renameStepKeyRefs` |
| Change a step's people | Waiting tasks move to the new people. | `resyncStepPeople` |
| Change the deadline (days, or what it counts from) | **Only new tasks.** Open tasks keep their old `due_at`. The owner is not told. | `createOpenTask` computes `due_at` once |
| Remove a form from a step | Open tasks now show only the remaining forms. **If the worker still fills the removed form, the entry matches no step and the task stays open.** | `template.steps.find(s => s.formIds.includes(sub.formId))` |
| Switch a step off | New items skip it. **Open tasks already on it stay there.** No warning. | `openStep` (`!step.active`) |
| Delete a step | Was allowed with open tasks, which left orphans (the 19 Oct bug). Fixed on `fix/task-engine-step-delete`: the delete needs a "move tasks to" step. A banner and the `move_orphan_tasks` tool handle steps that are already gone. | `deleteStep` |
| Change proof, Not-required mode or kitting | Read live from the step. Open tasks follow at once. | `taskDetail` |
| Any change | **No record** of who changed what. `audit_logs` exists but the task engine never writes to it. | — |

## 2. The five gaps, and what closes each one

| # | Gap | Fix | Slice |
|---|---|---|---|
| 1 | No preview of the effect before saving | **Impact check** on every step save or delete. The owner chooses per effect. | S2 |
| 2 | A deadline change silently skips open tasks | An impact choice: "apply the new deadline to the N open tasks too / only to new tasks". | S2 |
| 3 | A removed form strands open tasks | An impact count, a choice to keep the old form valid for tasks already open, and a Health check for entries of removed forms. | S2 + S1 |
| 4 | No single place that lists problems | **Chain Health** panel and MCP tool, with a fix button on each item. | S1 |
| 5 | No change history, no undo | A `process_template_changes` log, a History tab and MCP, then undo for configuration. | S3, S4 |

Principles (from the FMS decisions in [task-engine-plan.md](task-engine-plan.md)):
- The owner decides. Nothing changes open work silently.
- Every check and fix exists on the web and in MCP.
- No AI tokens. Every check is plain SQL or code.
- Done tasks and scores already earned are never rewritten.

---

## 3. Design

### 3.1 Chain Health (gap 4, part of gap 3) — S1, no migration

`GET /task-engine/templates/:id/health` returns a list of checks:

```ts
{ id: string; severity: 'blocker' | 'warning' | 'info';
  title: string;              // in the org's task-engine language
  count: number;              // tasks / steps / entries affected
  sample: { taskId?: string; stepKey?: string; block?: string }[];  // up to 10
  fix?: { kind: FixKind; options?: { value: string; label: string }[] } }
```

| Check | Severity | Fix offered |
|---|---|---|
| Open tasks on a deleted step (by old key) | blocker | Move to step… (exists: `moveDeletedStepTasks`) |
| Open tasks on a step that is off | warning | Move to step… / Keep (owner lets them finish) |
| Open tasks held by someone no longer in the step's people, or suspended or removed from the org | warning | Hand to the step's people (`resyncStepPeople` for those tasks) |
| Active step with no people / no form | blocker | Open the step |
| A step no rule leads to (and not the first step) | info | Open the step |
| A rule that leads to a step that is off | info | — (it passes through by default; shown so the owner knows) |
| A form on a step that is archived or deleted | blocker | Open the step |
| A step form with no lookup into the start form (`unlinkedForms`, exists) | warning | Open the form |
| Entries in the last 7 days of a form that **was** on a step in this chain (from the history log, S3) for an item with an open task | warning | Count that entry for the open task (closes the task with that submission) |
| The same start form in two chains that are on (exists in MCP) | info | — |

Moving the existing MCP setup warnings into this one service means the web and MCP always agree.

**Web:** a "Chain Health" card at the top of Operations → FMS, with a red or amber count badge on the FMS menu item. The 19 Oct orphan banner becomes the first item of this card.
**MCP:** `get_chain_health {templateId?}` and `fix_chain_health {checkId, option}`. `get_task_engine_setup` keeps a one-line summary ("3 blockers — call get_chain_health").
**Alert (optional, owner setting):** add blocker count to the owner's morning digest. Off by default.

### 3.2 Impact check before saving (gaps 1, 2, 3) — S2, no migration

`POST /task-engine/templates/:id/steps/:stepId/impact` takes the same body as `updateStep` and changes nothing. A delete uses `?delete=true`. It returns:

```ts
{ openTasks: number;               // on this step now
  effects: {
    kind: 'deadline' | 'form_removed' | 'people_removed' | 'step_off' | 'step_delete';
    count: number;                 // open tasks affected
    detail: string;                // "Deadline 2 days → 4 days"
    choices: { value: string; label: string; default?: true }[];
  }[] }
```

| Effect | When | Choices (default in **bold**) |
|---|---|---|
| `deadline` | `slaHours`, `slaFrom` or anchors change and open tasks exist | **Only new tasks** · Also the N open tasks (recompute `due_at` from each task's own start, log `due_changed` with `byStepEdit`) |
| `form_removed` | a form id is dropped and open tasks exist | **Old form still closes the N open tasks** (kept in a new `retiredFormIds` on the step until those tasks close) · Only the remaining forms |
| `people_removed` | a person is removed who holds open tasks | **Hand their N tasks to the step's people** · Leave with them |
| `step_off` | `active` → false with open tasks | **Let the N tasks finish here** · Move them to step… |
| `step_delete` | delete with open tasks | Move them to step… (required; exists on the branch) |

`updateStep` and `deleteStep` take `apply: Record<kind, value>`. A missing choice uses the default, so old clients keep working. The save and its effects run in **one transaction**.

`retiredFormIds` lives in the step's existing JSON config if one fits, otherwise in a new `jsonb` column (S3 migration). The engine's step lookup becomes `formIds ∪ retiredFormIds (only for an instance whose open task started before the removal)`. An id drops out of `retiredFormIds` when the last such task closes.

**Web:** Save on a step calls `impact` first. No effects → save as today. Effects → a modal with one row per effect, showing the count, the detail and the choice, then **Save**.
**MCP:** `update_process_step` and `delete_process_step` take `dryRun: true` (returns the impact) and `apply: {...}`. The tool description tells Claude to dry-run first when the step has open tasks and to ask the owner.

### 3.3 Change history (gap 5) — S3, one migration

New table `process_template_changes`:

| column | type | note |
|---|---|---|
| id | uuid | |
| organization_id | uuid | cascade |
| template_id | uuid | |
| step_id | uuid null | null for chain-level changes |
| step_key | varchar(64) null | kept so deleted steps stay readable |
| actor_id | uuid null | null for system or MCP without a user |
| via | varchar(16) | `web` / `mcp` |
| action | varchar(32) | `step_created`, `step_updated`, `step_deleted`, `steps_reordered`, `chain_updated`, `tasks_moved`, `deadlines_applied`, … |
| before / after | jsonb | only the changed fields |
| effects | jsonb | e.g. `{ movedTaskIds: [...], toStepKey }`, `{ deadlineTaskIds: [...] }` |
| created_at | timestamptz | |

Every mutation in `task-engine-templates.service.ts` writes one row in the same transaction.

**Web:** a History tab per chain ("Ankit Singhal · 19 Oct 15:40 · Deleted step Fiber Alaska · 23 tasks moved to Fiber Stage").
**MCP:** `list_chain_changes {templateId?, since?, stepKey?}`.

Migration number: the next free one after master's last. `wip/ops-costing` already holds 0177 locally, so check both before numbering. Set `when` = the previous `when` + 1 ms (see the Phase 2 premigrate notes).

### 3.4 Undo — S4

`undo_chain_change {changeId}` and a button on the History row. It is allowed only for the latest change to that step, and only for configuration:
- `step_updated` → write `before` back (runs the impact check again; the owner chooses again).
- `step_deleted` → recreate the step with the same key, then offer to move back the tasks listed in `effects.movedTaskIds` that are still open.
- Task moves and deadline changes are not undone automatically. The History row lists the tasks, and the owner can move or edit them.

### 3.5 Decision points and moving a block by hand — S5, S6

**Ask (Ranveer, 19 Oct):** the owner turns on a decision at any step they choose (for example Gantry). A chosen person then sees the next steps as buttons and sends the block to one of them. Separately, the owner can send a block to any step directly.

**Today:**
- A step form can carry a dropdown question, and rules route on the answer. Gantry already does this with `next_action` (Vaccum / Dressing / Cutting). But the owner has to build the question and one rule per option, and whoever fills the form decides.
- Filling a later step's form jumps the block forward (`stepPathAhead`). Backward moves or moves to another branch are only logged (`form_logged`).
- Nobody can move a block from the board. `reassign_factory_task` changes the person, not the step.

**How other systems do this, and what we take from them:**
- BPMN engines (Camunda, Flowable) separate a gateway decided by data (our rules) from a *user task* where a person decides. The person's decision is a task of its own, with an assignee, a due time and escalation.
- Workflow tools for operations (Kissflow, Pipefy, Zoho Creator) use approval or decision steps with a named approver, an SLA, reminders, then escalation to a manager. Moving the item automatically on a timeout exists, but it is rarely the default: in production a block moving with no person deciding causes more harm than a late decision.
- MES and job-shop software lets a supervisor reroute a job from the board. A reason is always required, and the move is logged.

So: a decision is **its own short task** with a person, deadline and late ladder. On a timeout we **escalate, never decide automatically** (an automatic default stays possible but is off). A direct move is for **owner, admin and PC** only, always needs a reason, and is always logged.

#### S5 — Decision at a step

Step setting (new `decision jsonb null` on `process_steps`):

```ts
decision: {
  on: boolean;
  mode: 'after_form' | 'instead_of_form';   // default after_form
  deciderUserIds: string[];                  // empty → the step's own people
  options: string[];                         // step keys + '@end' / '@stop'; default = every active step
  slaHours: number;                          // default 4 working hours
  autoAfterHours: number | null;             // default null = never decide automatically
  allowBackward: boolean;                    // rework to an earlier step; default true
}
```

| Mode | Flow |
|---|---|
| `after_form` (default) | The worker fills the step form as today. Instead of running the rules, the engine opens a **decision task** ("5/2130 — choose the next step") for the deciders. The form's answers are shown on it, and the step the rules would pick is marked **Suggested**. |
| `instead_of_form` | No form. The step's task is the decision itself, as at a QC gate or an owner's call. Proof `none`. |
| (off) | Rules on form answers, as at Gantry today. Nothing changes for existing chains. |

Engine:
- A decision task is an FMS task on the same step with `metadata.decision = true`. The rule "one open task per item" stays true, so the board, Health and score keep working.
- The decider picks a step → the decision task closes `done` with `{ toStepKey, note }` → `openStep(target)`. The next step's deadline counts from the decision (`prev_done`).
- A backward pick opens a fresh task on the earlier step. Done history stays as it was. `visited` already prevents loops within one run.
- `@stop` closes the item as today. A **Hold** button on the decision task reuses the existing hold reasons.
- When `autoAfterHours` is set and runs out: the engine takes the Suggested step, logs `auto_decided`, and tells the deciders and the owner.
- Once the decision is made, editing the form later does not reroute the block (`rerouteEditedSubmission` skips decision steps).

Late and score: the decision task has its own `slaHours` and uses the org's late ladder like any task. It counts in the decider's score under a new `score.kinds.decision` (on by default; the owner can turn it off).

Screens:
- **Step editor:** a "Decision here" switch, deciders, mode, allowed steps (checkboxes, all ticked by default), time to decide, and an "Auto after" field that is off by default.
- **Mobile and web Work:** a "Decide" card with one big button per allowed step (Suggested first), an optional note, and Hold. A notification goes to the deciders. A WhatsApp "reply 1/2/3" can come later, behind the existing `whatsappReplies` switch.
- **Chain Health:** a decision step with no deciders and no step people is a blocker. An allowed step that is off or deleted is a warning.

MCP: `decide_next_step {taskId, toStepKey, note?}`; `list_factory_tasks filter=decisions`; the decision fields on `update_process_step` / `add_process_step`; `get_task_engine_setup` shows them per step.

#### S6 — Move a block to any step (owner, admin, PC)

- A "Send to step…" action on a block in the production board, the PC screens and the task drawer. It needs a step and a reason (`moveBlock.reasons`, owner-defined like hold reasons). Who may do it is set in `moveBlock.byRoles` / `userIds`; the default is owner, admin and PC.
- The engine closes the open task as `skipped` with reason `moved_by`, opens the target step's task, and logs `block_moved {from, to, reason, by}`. This reuses `moveStepTasks` logic for a single item.
- MCP: `move_block_to_step {instanceId | blockNumber, toStepKey, reason}`.

---

## 4. Slices

| Slice | Contents | Migration | Depends on |
|---|---|---|---|
| **S0** | Ship `fix/task-engine-step-delete` (delete needs a move target, orphan banner, `move_orphan_tasks`, retitle on rename, rule clean-up when a form is removed). Move the 25 prod tasks: Fiber Alaska → Fiber Stage, Tenex → Vacuum / Tenex Stage. | none | deploy approval |
| **S1** | Chain Health service, web card + badge, `get_chain_health` / `fix_chain_health`. MCP setup warnings move into it. | none | S0 |
| **S2** | Impact check + choices for deadline, form removed, people removed, step off. `dryRun` / `apply` in MCP. | none if `retiredFormIds` fits existing JSON, else folds into S3 | S1 |
| **S3** | `process_template_changes` + writes from every mutation, History tab, `list_chain_changes`, the "removed form entries" Health check. | 1 | S2 |
| **S4** | Undo for configuration changes. | none | S3 |
| **S5** | Decision at a step: step setting, decision task, Decide card (web + mobile), score kind, Health checks, MCP. | 1 (`process_steps.decision`; can share S3's migration if built together) | S1 |
| **S6** | Send a block to any step, with owner-defined reasons and roles, from the board, PC screens and MCP. | none (settings JSON) | S0 |

S5 and S6 do not depend on S2–S4, so they can be built first if Ankit sir needs them sooner.

Each slice ships its MCP tools with it, because owners run VentaIQ from their own Claude.

## 5. Tests

- Unit: each Health check on a fixture chain (deleted step with tasks, off step with tasks, removed person, archived form, unreachable step).
- Unit: the impact for each effect kind, and that `apply` with no choices equals today's behaviour.
- Integration (local DB): change the deadline with "also open" → `due_at` recomputed only on open tasks, done tasks untouched, a `due_changed` event per task. Remove a form with "old form still closes" → a submission of the old form closes the open task. A new task after that needs a remaining form.
- Integration: delete a step with a move target → tasks keep `due_at` and get the new step's people. A History row lists the moved ids.
- Integration: decision `after_form` → the form closes the step task and a decision task opens for the deciders. A pick opens the target step with its deadline counted from the decision. A backward pick opens the earlier step again. `instead_of_form` needs no form. With `autoAfterHours` set, the timeout takes the Suggested step and logs `auto_decided`. With it off, the timeout only escalates.
- Integration: a decision step without deciders falls back to the step's people. A chain with decisions off behaves exactly as today (Gantry's `next_action` rules unchanged).
- Integration: send a block to a step → the old task is `skipped` (`moved_by`), the target task opens, and `block_moved` is logged. A user outside the allowed roles is refused.
- MCP catalog spec: new tools have the right scope and annotations.
- Browser click-through on prod with Ankit sir's chain before closing each slice.

## 6. Open questions for Ankit sir

1. **Deadline change**: should "also the open tasks" be the default? Moving a deadline changes who shows as late on the scoreboard.
2. **Removed form**: is "old form still closes open tasks" right, or should the worker always switch to the new form at once?
3. **Who sees Chain Health**: owner only, or the PC too? Blockers on WhatsApp in the morning digest?
4. **Undo (S4)**: needed, or is the History log enough?
5. **Decision defaults (S5)**: is 4 working hours to decide right, and escalate (not auto-decide) on a timeout? Should Gantry move from its `next_action` question to a decision (and who decides there)?

## 7. Progress (19 Oct 2026, branch `fix/task-engine-step-delete`, local only)

| Slice | Status | Commit |
|---|---|---|
| S0 | Built. Not deployed; the 25 prod tasks are not moved yet | a57b859e |
| S1–S6 backend | Built. Migration `0177_task_engine_chain_safety` applied to the local DB only | 6a8f5b1a |
| S1–S6 web + app | Built | b21d4f4d |

Checks run: backend tsc, eslint (no new errors), 212 unit tests, smoke `smoke-task-engine.ts` 289/289, `smoke-task-engine-chains.ts` 42/42, `smoke-task-engine-safety.ts` 61/61, backend boots with every new route. Web tsc + eslint clean. `flutter analyze` clean. **Not clicked through in a browser or on a phone yet.**

Defaults chosen while sir's answers (§6) are open: deadline change → "only new tasks"; removed form → old form still closes old tasks; decision → 4 working hours, escalate on a timeout, no auto-decision; Chain Health → owner/admin (`manage_operations`), no WhatsApp; undo → built.

**Renumbered on merge to master (20 Oct):** origin/master already used 0178–0180, so ours became `0181_task_engine_chain_safety`, `0182_task_engine_group_filters`, `0183_task_engine_settings_ladder` (when …061–063; the docs above still say 0177/0178/0179). The costing branch must now take 0184+.

Before the prod deploy: `wip/ops-costing` also holds a local `0177` with the same `when` (…058). Whichever merges second must be renumbered to 0178 with `when` …059.
