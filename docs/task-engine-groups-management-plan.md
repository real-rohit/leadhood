# Task Engine — owner-run groups and a setup that fits any industry (G1–G6)

Owner: Ranveer · Written: 19 Oct 2026 · Builds on [task-engine-chains-groups-plan.md](task-engine-chains-groups-plan.md) (many chains + owner groups, 17 Oct) and [task-engine-chain-safety-plan.md](task-engine-chain-safety-plan.md) (S0–S6: health, impact, history, decisions).

**Decisions (19 Oct):** Ankit sir: only the owner changes the setup, and everything must be dynamic for any industry. Ranveer: wherever a permission is needed, there is a setting and the owner grants it — so a "group head" is just someone the owner allows.

**What groups are for, then:** a way for the owner to **see** the business in their own slices (plant, department, branch, customer…), to **run** each slice with its own rules, and to **act on a whole slice at once**. Groups give nobody extra rights.

---

## 1. Ground rules (every slice)

1. No industry words in code. Item names ("Block", "Order"), group names and level names all come from the owner.
2. Anything can sit in any number of groups: chains, checklists, delegations, forms.
3. Every change shows its effect on open work first, is written to the history, and can be undone. This reuses S2–S4.
4. Every feature ships with its MCP tools, because the owner runs VentaIQ from their own Claude.
5. No AI tokens. Everything here is plain SQL or code.
6. Nothing changes for an org that has no groups: one chain and org settings work exactly as today.

## 2. What the code does today (verified 19 Oct)

| Fact | Where | Effect on this plan |
|---|---|---|
| `manage_operations` is held by owner **and** admin. All setup routes and MCP setup tools check it. The Forms builder uses the same permission | `core/auth/rbac/permissions.ts`, `task-engine.controller.ts`, `mcp-task-engine.executor.ts`, `operations/forms/forms.controller.ts` | G1 needs a Task Engine rule on top of the permission |
| Checklist Master edit is "owner / admin / PC", checked in the service | `task-engine-checklist.service.ts` | G1 covers it |
| `work_groups` (nested, coloured, any name). `group_ids` on `process_templates` and `checklist_templates` | `schema/task_engine.ts` | G2/G3 build on it |
| Group filter only on web Mera kaam and the Checklists page. The chain picker is sorted by group | `MyWorkView.tsx`, `checklists/page.tsx`, `ChainEditor.tsx` | G3 adds the rest |
| Delegations are `tasks` rows (`work_kind = 'delegation'`). Forms have no groups | `schema/tasks.ts`, `schema/operations.ts` | G3: `metadata.groupIds` on delegations, `group_ids` on forms |
| Settings: one object per org in `organizations.settings.taskEngine`. ~34 reads in 14 services, all by `orgId` | `task-engine-settings.service.ts` and callers | G4 is the largest change |
| Change log `process_template_changes` is chain-only (`template_id` NOT NULL) | migration 0177 | G4 widens it, G6 uses it everywhere |

## 3. Slices

### G1 — The owner decides who may do what (permission settings)

**Decision (Ranveer, 19 Oct):** wherever a permission is needed there is a setting, and the owner grants it. **Defaults = exactly who can do it today**, so nobody loses access on the day G1 ships; the owner narrows it from there.

**Setting:** `access: Record<AccessArea, { roles, userIds }>` in Task Engine settings. It uses the same "roles + named people" picker as Hold & Release. The owner always may. Only the owner can change `access`.

| Area | Covers | Default |
|---|---|---|
| `chains` | create / edit / delete chains and steps, decisions, go-live | owner / admin (today's `manage_operations`) |
| `groups` | create / edit / delete groups, bulk actions, copies (G5) | owner / admin |
| `settings` | Task Engine settings at org, group and chain level (G4) | owner / admin |
| `checklists` | Checklist Master | owner / admin / PC (today's rule) |
| `forms` | Forms builder: create / edit / publish / archive forms | owner / admin |
| `health` | run Chain Health fixes, undo setup changes | owner / admin |
| `delegate` | give delegations (Kaam do) | today's rule (owner / manager / PC) |
| `reassign` | give a chain task to someone else | today's rule (owner / admin / manager) |
| `followUp` | PC follow-up board, reminders, everyone's delegations | owner / admin / manager / PC |
| (own pickers) | confirm "Not required" (`notRequired.confirmUserIds`), hold / release (per reason), send a block (`moveBlock`) | unchanged |

Built 19 Oct: `viewAll` (who sees everyone's work, the board, Ek nazar) was left out of G1. Those read gates stay role-based (owner / admin / manager / PC) and move to the overview work in G2/G3, where "who sees which group" is decided.

The hold reasons and `moveBlock` keep their own pickers. The access screen links to them, so every permission is reachable from one place.

**Build**
- `TaskEngineSettingsService.can(orgId, userId, role, area)` and `assertCan(area)`. Every route and MCP tool that writes in an area calls it. One table maps route/tool → area, and a test fails when a new write route has no area.
- Forms builder routes (`operations/forms/forms.controller.ts`) check `forms` on top of `manage_operations`.
- `GET /task-engine/access/me` → the areas this person may act in. Every screen hides or disables what they may not do and shows "The owner has not given you this".
- **Settings → Permissions** screen: one row per area, a picker each, owner only.
- MCP: refusals name the area ("The owner has not allowed you to change chains"). `get_task_engine_setup` lists `access`.

**Tests:** with defaults, everyone who can act today still can (old smoke suites unchanged). For every area, removing a role refuses it and adding a named person allows them. Daily work is unchanged for workers. Only the owner can edit `access`.
**Migration:** none (settings JSON).

### G2 — Group Overview

**Page:** Operations → **Groups** (`/dashboard/operations/groups`), owner and anyone with `view_operations`.
- One card per group, shown as a tree (sub-groups under parents). Each card shows: chains (on/off), items running, open / late / blocked / held work, decisions waiting, Chain Health blockers and warnings, this week's not-done % and late %.
- A parent's numbers **include its sub-groups**. A task in two sub-groups counts once in the parent.
- An **"Not in any group"** card, so nothing is hidden.
- Click a card → `/dashboard/operations/groups/[id]` with tabs **Chains** (with health), **Work** (open tasks, the usual drawer), **People** (who holds how much, late), **Changes** (G6).

**Backend:** `TaskEngineGroupsService.overview(orgId)`. One query for open tasks with each task's groups. A task's groups = its chain's groups ∪ its checklist's groups ∪ `metadata.groupIds` (delegations, G3). Then roll up by the group path. Health counts come from `TaskEngineHealthService.summary`. Score comes from the scoreboard per person, averaged per group.
**MCP:** `get_group_overview {groupId?}`.
**Migration:** none.

### G3 — Group filter everywhere, the group board, groups on delegations and forms

- **One rule for "in group X":** X or any of its sub-groups. A shared SQL helper `taskInGroups(groupIds)` covers chain, checklist and delegation tasks.
- **Filters** (`?groupId=`) on: board, Ek nazar, Follow-up, Scoreboard (team), Chain Health summary, Delegations, Checklists (exists), Forms list, Mera kaam (exists on web). The last-used filter is kept per user (localStorage on web, prefs in the app).
- **Group board:** `GET /task-engine/board?groupId=` returns every chain of the group, one lane each, on one screen. The existing single-chain board stays.
- **Delegations:** "Kaam do" and the delegation edit take groups, stored in `tasks.metadata.groupIds`.
- **Forms:** a `group_ids` column on `ops_forms`, a picker in the form settings, and a filter on the Forms list.
- **App:** a group chip filter on Mera kaam and the board. The group name shows on cards.
- **MCP:** `groupId` on `list_factory_tasks`, `get_production_board`, `get_scoreboard`, `list_delegations`, `list_checklists`, `list_ops_forms`. `create_delegation` takes `groupIds`.

**Migration:** 1 (`ops_forms.group_ids`).

### G4 — Settings ladder: org → group → chain

**Storage**
- `work_groups.settings jsonb` — only the keys this group overrides.
- `process_templates.settings jsonb` — only the keys this chain overrides.
- `process_templates.primary_group_id uuid null` — the group whose settings a chain in several groups follows. It defaults to its first group.

**Keys that cascade** (an override replaces the whole key; nested objects merge by sub-key):

| Key | Example |
|---|---|
| `workingDays`, `holidays` | Plant 2 works Sundays; Diwali dates per branch |
| `escalationLadder` | Export group escalates after 4 h, not 24 h |
| `roles.pcUserIds` | Each plant has its own PC |
| `notifierInstanceId` | Each plant's own WhatsApp number |
| `hold.reasons`, `skipReasons`, `moveBlock` | Different reasons per department |
| `notRequired` | Confirm-first in one plant only |
| `helpSlip.routeToUserIds`, `helpSlip.categories` | Help slips go to that plant's maintenance |
| `alerts` (digest times, caps) | Night shift gets its digest at 06:00 |

These stay org-wide: `language` (per person anyway), `score` (one yardstick for everyone), `whatsappReplies`, `commitment`, `delegation` colours, `access`.

**Resolution:** `settingsFor(orgId, scope)`, where scope is a chain, a checklist, a delegation's groups, or none. The merge goes org → each group from the root down to the primary group (deeper wins) → chain. Results are cached for one engine run or tick.

**Engine change:** every read that concerns one chain or task uses the resolved settings:
- `RunCtx` is built per chain.
- The scheduler groups late tasks by chain before running the ladder.
- Checklists resolve by their groups; delegations by theirs.
- SLA calendars come from the resolved working days and holidays.

**"Where did this come from":**
- `GET /task-engine/settings/resolved?templateId=|groupId=` → each key with its value and source (`org` / group name / chain).
- Rules screen: a scope picker (Org / a group / a chain). Each section shows "Inherited from Plant 2" with an **Override** button and a **Back to inherited** button.
- The task drawer shows a line under the deadline when it was not the org default ("Deadline on Plant 2's calendar").

**Split:**
- **G4a:** calendar, late ladder, PC, notifier — they change who gets alerted and when.
- **G4b:** reasons, Not-required, help-slip routing, alerts.

**MCP:** `get_resolved_settings {templateId?|groupId?}`. `update_task_engine_settings` takes `groupId` or `templateId` to write an override, and `clear: [keys]` to go back to inherited.
**Migration:** 1 (the three columns, plus the change-log widening below).
**Risk:** this is the largest slice. The org-only path must give exactly today's results (existing smoke suites unchanged), and the new path gets its own smoke script.

### G5 — Act on a whole group

All bulk actions have a dry run that shows the impact first ("3 chains, 40 open tasks, 12 items running"), and each is written to the history.

- **Chains on/off for a group** (and its sub-groups). Switching off stops new items only; running work goes on. That is what turning a chain off does today.
- **Move chains between groups:** select chains → add to / remove from groups, or "move all chains of A to B".
- **Copy a chain:** `POST /task-engine/templates/:id/copy {name, groupIds, peopleMap}`. Steps, rules, decisions, deadlines and the chain's own settings are copied; the copy starts **off**. A people screen lists every person the chain uses, so the owner can map each to a new person or "choose later". Forms are reused by default (the same forms); the owner can swap them per step afterwards.
- **Copy a group ("make Plant 2 like Plant 1"):** copies the group with its sub-groups, its settings overrides, its chains (as above, off) and its checklists (off). One people map covers all of them.
- After a copy, Chain Health shows what is left to do (people "choose later", forms to swap).

**MCP:** `bulk_group_action {groupId, action: chains_on|chains_off, dryRun}`, `move_chains {templateIds, addGroupIds, removeGroupIds}`, `copy_chain`, `copy_group {groupId, name, parentId?, peopleMap, dryRun}`.
**Migration:** none.

### G6 — History and undo for the whole setup

**Data (part of the G4 migration):**
- `process_template_changes` gets `scope` (`chain` / `group` / `settings` / `checklist` / `bulk`), `target_id` and `target_name`.
- `template_id` becomes nullable. Existing rows get `scope = 'chain'`.

**Writers:** groups (create, rename, move, delete), settings at every level (per changed key, before → after), Checklist Master (create, edit, delete), bulk actions and copies (with the ids they touched), and `access`.

**Undo:** the latest change per target:
- group edit / delete → restore
- settings key → write `before` back
- checklist → restore
- bulk on/off → the reverse, with its impact shown first
- copy → delete the copies while they are still off and have nothing running

**Screens:** a **Setup history** tab (FMS settings) with filters by group (including its chains and checklists), chain, kind, person and date. The same list sits on the group page's **Changes** tab.

**MCP:** `list_setup_changes {groupId?, templateId?, scope?, since?}`. "What changed in Plant 2 yesterday?" maps to `groupId` + `since`, covering the group, its sub-groups, its chains and checklists. `undo_setup_change` replaces `undo_chain_change`; the old name is kept as an alias.
**Migration:** none beyond G4's.

## 4. Order

| # | Slice | Migration | Depends on | Ship check |
|---|---|---|---|---|
| 1 | G1 permission settings (owner grants every area) | — | — | defaults = today's access; removing / adding people works per area |
| 2 | G2 group overview | — | — | parent = sum of sub-groups, no double count |
| 3 | G3 filters, group board, delegation and form groups | 1 | G2 helper | each filter returns the same tasks as the overview |
| 4 | G4a settings ladder: calendar, ladder, PC, notifier | 1 (+ change-log widening) | — | old smoke suites unchanged; Plant 2 holiday moves only Plant 2 deadlines |
| 5 | G4b settings ladder: the rest | — | G4a | "where from" correct for every key |
| 6 | G5 bulk + copy | — | G4 (copies carry settings) | copy starts off, health lists what is left |
| 7 | G6 history + undo everywhere | — | G4 data | "what changed in Plant 2 yesterday" over MCP |

Each slice: backend + web + app + MCP, its own smoke script (`scripts/smoke-task-engine-groups-gN.ts`), a commit, and a line in §6 below. Migrations are numbered after master's last and after `0177`. Check `wip/ops-costing`'s local `0177` first; the `when` value must be later than any already applied on prod.

## 4b. How G4–G6 get built without breaking anything (19 Oct)

**Order:** G4a → G4b → G5 → G6. Each step is small enough to finish in one go.

| Step | Contents | Migration |
|---|---|---|
| G4a-1 | Data + resolver: `work_groups.settings`, `process_templates.settings`, `process_templates.primary_group_id`, widen `process_template_changes` (scope, target_id, target_name, template_id nullable) — all in one migration `0179`. `settingsFor(org, {templateId \| groupIds})` with a "where from" map. Nothing reads it yet. | 0179 |
| G4a-2 | The engine reads it for calendar (working days, holidays), late ladder, PC, notifier — per chain. | — |
| G4a-3 | Screens + MCP: scope picker on Rules / Calendar / Alerts, "inherited from" + Override / Back to inherited, primary group on the chain. | — |
| G4b | The remaining keys (reasons, Not required, help-slip routing, alerts) through the same resolver; the "where from" line in the task drawer. | — |
| G5 | Bulk on/off and move chains (dry run first), copy chain / group with a people map. Copies start off. | — |
| G6 | History writers for groups, settings, checklists, bulk; undo; Setup history tab; `list_setup_changes`, `undo_setup_change`. | — |

**Safety rules (every step):**
1. **No override = today's behaviour, exactly.** The resolver returns the org settings untouched when nothing is overridden. The old smoke suites (289 / 42 / 61 / 23 / 18 / 22) must pass unchanged after every step. Any difference is a bug, not a new baseline.
2. **One commit per step**, only after: `tsc` clean, lint no new errors, the existing smoke suites once (pass/fail line only) and a backend boot check. A step that is not green is not committed. Unfinished work never touches `master`. **No new smoke scripts for G4–G6 (Ranveer, 19 Oct: save tokens; he tests on prod)** — so test first on a test org or test chain, not the live Production chain.
3. **Progress is written down after each commit:** a row in §6 here, plus the memory note. Work can then resume exactly where it stopped, even in a new conversation.
4. **Engine changes are additive.** New code paths sit behind "has an override"; the org-only path is not rewritten.
5. **Migrations are additive only** (new columns with defaults, nullable). `0179` must get a later `when` than `0178`. Before prod, the costing branch's `0177` is renumbered last.
6. **No prod writes, no deploy** in this run. Deploy is a separate step with Ranveer's yes.

**Kept small on purpose (can come later):**
- Score thresholds stay org-wide (open question 3).
- A group copy reuses the same forms (open question 4).
- Undo covers config only. Task moves and deadline changes are listed, not reversed.
- Mobile gets the "where from" line and the group filter on follow-up only if time allows.

## 5. Open questions for Ankit sir

1. ~~Forms builder / Checklist Master permissions~~ — settled 19 Oct: every permission is an owner setting (G1).
2. ~~Defaults~~ — settled 19 Oct: pre-filled with today's access; the owner narrows it.
3. **Score:** one yardstick for the whole org (planned), or Green/Yellow limits per group?
4. **Copy a group:** reuse the same forms (planned), or also copy the forms so each plant can change them separately?

## 6. Progress

| Slice | Status | Commit |
|---|---|---|
| G1 | Built (backend 854b453d, web + app next commit). Defaults = today's access; smoke `smoke-task-engine-access.ts` 23/23, access spec, old smoke 289/42/61 unchanged, backend boots. MCP form tools now also check "forms" (before, any token with operations.write could edit forms). Not clicked through in a browser. | 854b453d |
| G2 | Built: Operations → Groups (tree of cards, "Not in any group"), group page with Work / Chains / People tabs (rows open the task and person drawers), MCP `get_group_overview`. Smoke `smoke-task-engine-groups-g2.ts` 18/18; old smoke 289/42/61/23 unchanged. App screen comes with G3 (filters). Not clicked through in a browser. | 257ef58c |
| G3 | Built: one group rule (group + sub-groups, or "none") for board (group board, one lane per chain), follow-up, delegations, Ek nazar (team score, counted live), Chain Health summary, checklists, forms (migration 0178 `ops_forms.group_ids`), Mera kaam (a parent includes its sub-groups); groups on delegations (Kaam do, edit) and forms (builder); filters remembered per page; app: group chips on Mera kaam + group on cards; MCP groupId / groupIds. Smoke `smoke-task-engine-groups-g3.ts` 22/22 (each filter = the overview); old smoke unchanged. App follow-up screen has no group filter yet. Not clicked through. | bdcd2a9e |
| G4a | Built: ladder data + resolver (0179), engine / late ladder per chain, alerts keep their chain's WhatsApp number; Settings: "Settings for" picker (org / group / chain), what is set here + back to inherited + inherited from; chain primary group; MCP get_resolved_settings, update_task_engine_settings groupId / templateId / clear. Old smoke unchanged. | 5c6357a6, 78b2f14b, G4a-3 |
| G4b | Built: hold reasons / PC (hold, release), "send a block" rule, Not-required, help-slip routing (by the task's chain / checklist / delegation groups) and the task drawer / peek options follow the ladder; drawer shows "Deadline counted on X's calendar" (web + app). Old smoke unchanged. | G4b |
| G5 | Built: group chains on / off with a dry-run effect (running items, open tasks), move chains between groups, copy chain / group (sub-groups + their settings, chains and checklists all off, one people map, same forms); group page + chain editor buttons; MCP bulk_group_action, move_chains, get_copy_people, copy_chain, copy_group. Old smoke unchanged. | G5 |
| G6 | Built: setup history for groups, org / group / chain settings, checklists, bulk and copies (plus chains); filter by group (with sub-groups, chains, checklists), chain, kind; undo of the latest change of each thing (settings, group, checklist, switch, move, copy while off and unused); web "Setup history" tab; MCP list_setup_changes / undo_setup_change. Checklists now follow their group's calendar. Old smoke 289/42/61/23/18/22 unchanged. Not clicked through. | G6 |
