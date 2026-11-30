# Tasks: History (a worker's own done work) — plan

6 Nov 2026. Plan only, nothing built.

## Owner's asks (6 Nov)

1. Remove the 3 icons at the end of the Tasks kind row (sort, filters, new personal task):
   they look odd there. Put **one History icon** in their place.
2. History shows **this worker's own work, each kind separately**, clean: the stage forms that
   reach them through the chain, other forms, checklists, delegations — with **date filters,
   sorting and search**.
3. A worker can edit their own entry **any time** (no time limit, no approval). Every edit stays
   logged — it already is: `ops_form_submission_versions` + History on the slip.

## Analysis (prod, Shree Ram Stone)

- Kind row today (`tasks_screen.dart` `toolButtons`): Sort (owner can hide: filter `sort`),
  Filters (always shown), New personal task (tool `personal`). ⋮ menu already holds
  Follow-up, Kaam do, language.
- Done card on Tasks = **today only**. Tapping a done task opens the task overview: no slip
  answers, no way to open the slip (`tasks.form_submission_id` unused in the app).
- **Most stage slips are not tied to a task.** Mohsin: Cutting 21/10 73 slips, 20 via a task;
  Dressing 33/5. Ganesh ji: Cutting Main 26/8, Vacuum 21/9. Ajay ji: Fyber 40/10. Stage work
  before the chain went live (14 Oct) and slips filled from Forms have no task. So History
  must be built from **slips the person submitted**, not from done tasks.
- A form is a "stage form" when a chain step uses it (`process_steps.form_ids`). The stage
  name comes from the task when the slip has one, else from that step.
- Kinds with no slip (checklist 59, delegation 98, help slip 9 done in 60 days) come from
  done tasks (`tasks.status = done`, `proof`, `checklist_id`).
- Other forms the worker fills (Sonu: BLOCK FORM 154, BLOCK ARRIVAL 55; Ganesh ji: Chemical
  Stock 16, Thin wire 8) belong in a separate **Forms** tab.

## Design

**Tasks kind row:** `All · Delegation · FMS · Checklist …` then one **History** icon
(clock). Sort, Filters and New personal task move into the ⋮ menu (same owner switches as
today). When filters are on, a small "Filters (2) · Clear" chip shows under the row so it is
never hidden.

**History screen** (opens from the icon):

- Tabs, only the ones this person has: **Stages** · **Forms** · **Checklist** ·
  **Delegation** · **Help slips**, each with its count for the chosen dates.
- Date chips: Today · Yesterday · 7 days · This month · Pick dates.
- Sort: Newest · Oldest · Late first (Stages, Delegation) · Item no.
- Search: item / block no. or any answer text.
- Filters per tab: Stages → stage chips with counts; Forms → form chips; Checklist → checklist;
  Delegation → given by, on time / late.
- List grouped by day ("Today · 6 Nov · 12"). Cards:
  - Stage: `Block 10/2493 · Cutting Stage` · time · on time / late · 2–3 key answers ·
    "Edited" mark. Tap → slip (Edit any time, History of edits).
  - Form: form name · time · key answers · "Edited". Tap → slip.
  - Checklist: item · time · photo. Delegation: title · given by · done at · note / photo.
    Help slip: problem · answer. Tap → task overview.
- Manager / owner: same screen with a person picker (their team, as the Tasks board allows).

Also: the task overview of a done FMS task shows its slip's answers and **Open slip**.

**Owner / manager:**

- **Same History, for everyone:** a "Who" picker at the top: Everyone (default for the owner) ·
  a team · one person. Cards show the person's name; a strip shows today's count per person
  ("Mohsin 12 · Ganesh ji 8 · Ajay ji 5"). A manager sees only their team (Tasks board rule).
- **Edits tab** (owner / manager only): every change to a slip after it was submitted — who,
  which slip (block no. · stage / form), when, how long after submit ("3 days later"), and
  old → new per answer. Filters: person, form / stage, dates; search by block no. Tap → the
  slip's full History. Built from `ops_form_submission_versions`; nothing new is stored.
- **Optional alert** (off by default; not a limit): notify the owner when someone changes a
  slip older than N days.
- **From the owner's own AI (MCP):** "what did Mohsin do today", "who changed old entries this
  week", "show slips of block 10/2493".

## Who gets what (owner decides, by role)

Owner's ask (6 Nov): the owner sees and does **everything in the app** (not only on web), and
gives History to whoever they want — by role — or to nobody. App first, web the same.

Three levels, all set by the owner; each one can go to an **org role** (admin / manager /
agent), a **team role** (supervisor, pc, owner-made…), a **member template** (FMS worker,
Calling agent…) or a **person** — the same "who" picker as Settings → Permissions
(`TaskEngineHoldWho`: roles + teamRoles + userIds; template added here).

| Level | What it opens | Default |
|---|---|---|
| **My history** | History icon on Tasks; own work; edit own slips any time | owner, admin, manager on; everyone else **off** until the owner gives it |
| **Team history** | "Who" picker limited to the people this person may see (team role `seesTeamWork`, reports-to) | follows the team role switch that already exists |
| **All history + Edits** | "Who" = Everyone, the **Edits** tab, the old-edit alert | owner + admin |

Stored as a new access area `history` (and `historyAll`) in `settings.taskEngine.access`, so it
uses the existing who-checks on server, web and app. A person who has no level sees no icon.

**Owner in the app** (all of this on the phone, same as web):

- History with Who = Everyone, per-person counts, Edits tab, open and edit any slip.
- **History settings** (⚙ inside History, owner / admin only): who gets each level (pick
  roles, team roles, templates, people), which tabs, which 2–3 answers each form shows on a
  card, the old-edit alert. One screen, no web needed.
- Web: the same settings on the Tasks page and in Settings → Permissions; Team → template /
  member shows the person's level.

## Slices

| # | Slice | Change |
|---|---|---|
| H1 | **Clean kind row + access** | App: sort / filters / new personal task → ⋮ menu; active-filters chip; History icon shown only to people with a level. Server: access areas `history` / `historyAll` (who = roles, team roles, templates, people) with the defaults above; `GET task-engine/history/access`. |
| H2 | **History API** | `GET task-engine/history?kind&from&to&q&sort&step&formId&userId&page` + `…/history/counts`. Stages + Forms from `ops_form_submissions.submitted_by` (stage = step form; stage name from task or step; late from task), Checklist / Delegation / Help slip from done tasks. Key answers from the owner's card fields, else the form's first answers. `editedLater` from versions. Same visibility rules as Tasks + forms. No migration. |
| H3 | **App History screen** | Tabs, date chips, sort, filters, search, day groups, cards; tap → slip edit (existing `OpsFormFillScreen` edit + history) or task overview. |
| H4 | **Slip on task overview** | Overview API returns `formId` / `submissionId` / answers; app + web show answers and Open slip. |
| H5 | **Owner view (app first)** | "Who" picker + per-person counts; **Edits** tab (API `GET task-engine/history/edits`); optional old-slip edit alert (`settings.taskEngine.editAlertDays`, off); **History settings** screen in the app (levels by role / team role / template / person, tabs, card answers, alert). Same on web. |
| H6 | **Web** | Same History on the web Tasks page; form page filter "edited after submit". |
| H7 | **MCP + hints + i18n + check** | MCP `get_work_history` (self, a person or everyone, same filters) and `list_slip_edits`. Tasks page hints; texts in `frontend/src/i18n/app/*.ts` → export. Local check with Test Factory One / Local Admin. One APK at the end, `[skip apk]` until then. |

Order: H1 → H2 → H3 (worker can use it) → H5 (owner, app) → H4 → H6 (web) → H7.
App is the main focus; every slice that adds an app screen adds the same on web in H6
before the push.

## Rules

- A worker sees and edits only their own entries (today's server rule); delete stays with
  managers. No edit time limit.
- An edit does not move a chain back; stock / cost re-run as on any edit today.
- Phone loads 30 days at a time (Pick dates for older); web has no limit.
