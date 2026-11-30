# Teams + roles — analysis and plan (1 Nov 2026)

Goal: a team role decides **whose work a person sees and what they may do with it**,
set by the owner on screen or via MCP, for any business. No more making a PC an admin
just so they can see the factory's tasks.

## 1. What exists today (code + prod, Stone eXpert)

Seven separate places decide "who is this person and what may they do":

| # | Layer | Where | Owner-made? | What it controls | Prod use |
|---|---|---|---|---|---|
| 1 | Org role (owner / admin / manager / agent) | `organization_memberships.role` enum | ❌ fixed 4 | Everything: `RolePermissions`, `isTaskManager`, org-wide vs own scope | 2 owners, 3 admins, 0 managers, 27 agents |
| 2 | Granted permissions | `grantedPermissions` | partly (only products, marketing) | Upload access | 8 people have `manage_products` |
| 3 | Reports-to | `reportsToUserId` + `resolveTeamDataScope` | ✅ | A manager sees their reports' tasks | **Not used: all 32 are null** |
| 4 | Member template | `member_templates.config` | ✅ | Menus, landing page, Tasks kinds / tools / filters, `tasksScope` | 4 templates used (13 people), 2 empty leftovers |
| 5 | Task Engine access areas | `settings.access` (chains, groups, settings, forms, reassign, questions…) | ✅ by org role / "pc" / person | Who may change setup, reassign, delegate | defaults |
| 6 | PC list | `settings.roles.pcUserIds` | ✅ | Confirms "Not required", gets fallbacks | — |
| 7 | Team + team role | `work_teams.memberRoles`, `work_team_roles` (getsWork, toldWhenLate, canEditTeam) | ✅ | Who gets the step's work (sync), late digest, team edit | **1 team ("Test", 2 people), 30 people in no team** |

Also: groups (`work_groups`) only sort chains / checklists, and step people (`process_steps.assigneeUserIds`) decide who gets the work.

## 2. Problems

1. **A team role is a label with no power over work.** A supervisor or PC gets one late WhatsApp a day, but can't see the team's tasks, reassign, approve skip / not-required, or fill a form for a worker. Visibility only comes from layer 1 + 3.
2. **An agent is forced to "own" scope** (`member-app-config.ts:345`). Even a template can't let an agent-role supervisor see the team. That is why Saurabh is an admin, which gives him the whole CRM.
3. **Reports-to and teams overlap.** Two ways to say "X looks after Y". Prod uses neither.
4. **PC is defined twice**: the `pcUserIds` setting and the "pc" team role. They don't know about each other.
5. **Team sync silently overwrites step people** (`task-engine-teams.service.ts:332`). Step-level extras are lost, and the step screen doesn't show that the team owns it.
6. **Access areas can't target a team role**, only org role / "pc" / person.
7. **Owner can't tell layers apart on screen.** Template vs team vs group vs role: four words, no explanation of who decides what.
8. **No team filter on Tasks**, and form audience ignores teams.
9. **Leftovers:** "Test" team, 2 unused templates (Calling Team, Factory Foms only).

## 3. Target model (simple to explain)

- **Org role** = CRM access only (inbox, leads, billing, settings). Stays 4 fixed values.
- **Member template** = what the person's app *looks like* (menus, tabs, filters).
- **Team + team role** = whose work the person *sees and handles* in Operations / Tasks.
  This is the one place the owner sets supervisors, PCs and managers.
- **Group** = folder for chains / checklists. People never go here.

A person's visible work = own work ∪ work of every team where their team role has
"sees team work" ∪ reports-to (kept for sales managers) ∪ org-wide for owner / admin.

## 4. Slices (each `[skip apk]`, one final APK at the end)

**R1 — Role switches (schema + API + MCP).** Additive migration on `work_team_roles`:
`sees_team_work`, `can_reassign`, `can_decide` (skip / not-required / hold / questions),
`can_fill_for_team`. Built-in defaults: supervisor and manager = all on; pc = sees +
decide; worker = off. `save_team_role` in MCP takes them.

**R2 — Visibility.** One helper, `visibleWorkUserIds(org, user)`: team scope ∪ reports-to
scope. Used by the Tasks list, facets, board counts, scoreboard, `get_team_work` and the
mobile tasks API. A team role can lift an agent's `own` scope for FMS / checklist /
delegation / help-slip kinds only (sales lead tasks stay own).

**R3 — Actions.** `canActOnTask` and the reassign / skip / not-required / hold / question
checks also allow a person whose team role has that switch, for a task whose step or
assignee is in that team. `pcUserIds` stays as a fallback; "pc" in access areas = the
setting ∪ team-role pc.

**R4 — Access areas by team role.** In Settings → Permissions, "who" can also be a team
role key (e.g. "Supervisor of any team"). MCP `update_task_engine_settings` takes it.

**R5 — Step people from the team, no silent overwrite.** A step the team handles shows
"People: from team Cutting (4) + extra: Ramesh". Sync keeps the extras. Removing a step
from a team leaves its people as they are. Warn before sync if people would be dropped.

**R6 — Teams screen.**
- Role matrix (roles × switches, owner edits).
- "People in no team" card with quick-add.
- Per member: their role chip, and what they can see / do in plain words.
- One help line on each of Teams / Groups / Templates saying what it decides.

**R7 — Tasks page.** Team filter chip row (next to Group / Step). A supervisor lands on
their team's view. Form audience can pick a team.

**R8 — Clean-up + check.**
- Prod clean-up after showing the owner exactly what changes: the Test team and the 2 unused templates.
- `tsc` per slice; access spec tests extended (`task-engine-access.spec.ts`).
- Local smoke test: owner sets agent2 as supervisor of a team with agent, then agent2 sees and reassigns agent's FMS task.

Order: R1 → R2 → R3 (the core), then R5, R4, R6, R7, R8.

## 5. Questions for the owner

1. Should a supervisor also see the team's **sales** (lead) tasks, or Operations work only? Plan assumes Operations only.
2. Can a supervisor **reassign outside the team** (e.g. to another team's worker)? Plan: no, within the team only.
3. Should Saurabh move from admin to agent + "PC" in the teams once R3 is live?
4. Keep reports-to at all, or move sales managers to teams too (one system)? Plan keeps it for now.

## Progress log

- 1 Nov: analysis + plan written.
- 1 Nov: R1–R3 built (migration 0239_team_role_powers; defaults: supervisor + manager all on,
  pc = sees + decides). R2: Tasks list / facets / board / summary add the Operations work of
  members a team role sees; "My work / My team (n)" switch for non-owners with that power
  (`GET /tasks/team-powers`, `team=true` lifts an "own" page scope for non-sales tabs).
  R3: skip / not required / hold / next step (lockActionTask + NR confirm) allow `canDecide`;
  reassign allows `canReassign` within the team; task drawer opens for `seesTeamWork` /
  `canFillForTeam`. Not done: mobile app, help-slip answer, sales-task actions. tsc + jest
  only; not clicked through; migration not applied on the local DB.
- 1 Nov: R4–R7 built. R5: team sync keeps a step's extra people (anyone not a member
  before the change); people removed from the team leave its steps; step editor says
  "From team X". R4: `HoldWho.teamRoles` (Settings → Permissions and hold rules) = anyone
  holding that role in any team; applied in `settings.can` / `accessOf` / `holdAllowed`
  (delegation / checklist / follow-up checks that call `canAccess` directly still go by
  org role). R6: role powers in words under each member's role; Teams subtitle explains
  team vs group vs template (no-team card already existed). R7: Team filter on Tasks
  (owner/admin/manager and "My team" view) narrows the assignee filter to the team.
  tsc + 182 task-engine tests; not clicked through.
