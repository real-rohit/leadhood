# AI calendar — spec (2026-11-18)

One calendar for everything scheduled in an organization. Research and product choices:
[research.md](research.md).

Code: `backend/src/modules/calendar/` (service, `calendar-visibility.util.ts`,
`calendar-schedule.util.ts`, types), web `frontend/src/components/calendar/`, page
`/dashboard/calendar`, desktop widget `components/desktop/widgets/kinds/Calendar.tsx`.

## API

| Call | What |
|---|---|
| `GET /calendar/view?from&to[&types]` | Items, people, warnings, work hours for the range (max 62 days). |
| `GET /calendar/day?date[&personId][&minutes]` | One person's day: items, counts by type, open, overdue, next, warnings, free slots. |
| `POST /calendar/items/:key/move {startAt}` | Move an item (see "Actions"). |
| `POST /calendar/items/:key/done` | Mark an item done. |
| `GET /calendar/events?from&to` | Old read (open follow-ups + tasks), kept for older clients. |

Item: `key` (`<type>:<id>`, `<type>:<id>:<day>` for one day of a repeating item), `type`, `subtype`,
`title`, `detail`, `startAt`, `endAt`, `allDay`, `owner {kind: member|ai|veda|none, id, name}`,
`leadId`, `leadName`, `link`, `status`, `done`, `overdue`, `canMove`, `canComplete`, `recurring`,
`dueAt` (= startAt, for old readers).

## Merge rules (what goes on the calendar)

| Type | Source | Time | Owner | Shown statuses | Done | Move / done |
|---|---|---|---|---|---|---|
| `followup` | `lead_followups` | `dueAt` | the lead's owner (`leads.assigned_user_id`) | scheduled, snoozed, completed | completed | yes / yes |
| `visit` | a follow-up whose subject has visit, site, showroom, factory, meeting or demo | `dueAt`, 60 min | same | same | same | yes / yes |
| `task` | `tasks` (not a delegation) with `dueAt` | `dueAt` | `assigned_to_id` | todo, in_progress, blocked, done | done | managers+ / yes |
| `delegation` | `tasks.work_kind = 'delegation'` | `dueAt` | the doer; the giver also sees it | same | done | giver / chain PC (service rule) / yes |
| `reminder` | `personal_task_reminders` | `dueAt` | its member | not deleted | — | own only / clear |
| `plan` | `plan_entries` (not cancelled), repeats expanded like the Plan board | date + `payload.time`, else all day | first assigned member you can see | planned, done | done | no |
| `ai_wakeup` | `ai_employee_wakeups` | `fireAt` | the AI employee | open, fired | fired | no |
| `ai_duty` | `ai_employees.duties` (`at` HH:MM on weekdays, org time) of active, not stopped employees | each day | the AI employee | — | time passed | no |
| `veda` | Veda schedules of the viewer: Morning Edition, wrap-up, nightly prep (`AssistantBrainService.schedules`, only rows that are on) | daily at their hour | Veda | — | time passed | no |
| `status_post` | `whatsapp_status_posts` (not cancelled) | `scheduledAt` | AI employee that made it, else the member | all but cancelled | posted | no |
| `email_campaign` | `email_campaigns` | `scheduledAt` | AI employee, else creator | scheduled, sending, sent | sent | no |
| `social_post` | `social_posts` | `scheduledAt` | creator | pending_approval, scheduled, publishing, published | published | no |

Not on the calendar: WhatsApp broadcasts (they have no scheduled time column, only a status),
event triggers of AI employees (not time based). Meetings and site visits have no table of their
own; they are follow-ups (see `visit`).

Each source is read separately (max 2000 rows each); a source that fails is logged and left out,
the rest still shows.

## Visibility

`calendarVisibility()` (pure, specced):

- **Owner / admin / super_admin**: every member and every AI employee (also items with no owner).
- **Manager**: themself + agents whose `reportsToUserId` is them (the same team rule as leads and
  tasks, `buildTeamDataScope`), and AI employees linked to any of those people.
- **Agent** (and any other role): themself, and the AI employees linked to them.
- An AI employee is **linked** to a person when it reports to them (`reportsTo`), acts as them
  (`sponsorUserId`) or looks after them (`watches.userIds`, `watches.teamIds` expanded through
  `work_teams`). "My AI employees" = the ones linked to the viewer.
- Personal reminders are private: only their owner sees them, whatever the role.
- Veda rows are always the viewer's own.
- Posts and campaigns follow their maker: an agent sees the ones they or their AI employees made.
- Moves and "done" go through each item's own service, so their own permission checks still apply
  (`FollowupsService.updateFollowup` with scope, `EscalationTaskService.updateTask` = managers,
  `TaskEngineDelegationService.changeDue` = giver / chain PC, reminders only by their owner).

## Warnings

- **Overload**: a member's open work items (follow-up, visit, task, delegation) on one day are more
  than their daily cap in Task load settings (member cap, else org cap). No cap = no warning.
- **Clash**: two visits of the same member overlap.

## Free slots

Inside the member's work hours (Task load `workStart`/`workEnd`, default 10:00–19:00), around
visits (60 min), timed plan entries (30 min), follow-ups / tasks / delegations (15 min), from the
next quarter hour; for "find a free slot" and "plan my day".

## MCP

| Tool | Tier | What |
|---|---|---|
| `list_calendar_events` | 0 | Range view (types, person = me / my_ai / id). Output changed from an array to `{items, people, warnings, …}`. |
| `get_calendar_day` | 0 | One person's day (core tool of Veda). |
| `find_free_slot` | 0 | Free slots over 1–7 days (core tool of Veda). |
| `reschedule_calendar_item` | 1 | Show first: without `confirm=true` returns a preview (item, old/new time, the new day's load); with it, moves (`requireConfirm`: an AI caller needs a person's approval). |

## Web

Day / Week / Month / Agenda; week = 3 days on a phone. Now line, off-hours shading, all-day row.
Colour by person or type (`--color-series-1..8`). Filters: Everyone / Me / My AI, per person
(and "only this one"), per type, saved in the browser. Mini month. Click → popover (open lead /
item, mark done, reschedule). Drag in the time grid (15 min steps, across days) or between month
cells to move; a toast offers Undo. Keys: `t`, `d`, `w`, `m`, `a`, arrows / `j` `k`, `?`.
Top line: the viewer's day from `/calendar/day` (open, top types, overdue, next, first free slot,
AI employee runs) and the warnings. "Ask Veda": plan my day / find a free slot / what's on tomorrow
(opens `/dashboard/agent?ask=calendar.*`, fixed prompts only).

## Mobile (Flutter) — to do

The app has no calendar screen today (personal reminders live in the task screens; plan board in
`features/task_engine/plan_screen.dart`). A calendar screen needs: `GET /calendar/view` for an
agenda list grouped by day (default) and a day time line, the same people / type filters, item
sheet with open / done / reschedule (`POST /calendar/items/:key/move|done`), the day line from
`GET /calendar/day`, and the "Ask Veda" prompts. Not built here (Flutter cannot be compiled on
this PC).

## Dense days (added 2026-11-18, after the prod check)

Prod has ~500 items a day (334 follow-ups, 68 tasks, 55 status posts on 18 Nov), mostly two people.
Drawn one by one they made Week view unreadable. Now:

- **Count chips.** Follow-ups, tasks, delegations, AI duties/wake-ups and marketing posts are collapsed
  per person, per hour, per kind into one chip ("29 follow-ups · Priyanka · 4 overdue"). A lone item
  stays a normal block. Visits, plans, reminders and Veda runs always stay full blocks.
  Clicking a chip opens a list; a row opens the item card (open / done / reschedule).
- **Lane cap.** A time column shows at most 3 side by side (4 in Day view, or with 3 or fewer days); the
  rest is one "+N" chip in the last lane that opens the same list.
- **Date-only due.** A follow-up/task/delegation due exactly at 00:00, 23:59 or the work-day end
  (Task load `workEnd`, default 19:00, what task tools set when no time is picked) is `allDay` and goes
  in the all-day lane as "N due · name" (cap 3, then "+N more").
- **Month.** Each day groups by kind across people ("334 follow-ups · 12 people"), cap 3.
- **Default people filter.** "Me + my AI" (own items, Veda, and AI employees linked to me);
  Everyone is one click away. Prefs key bumped to `vq.calendar.prefs.v2` so the new default applies.

Measured on the 18 Nov prod payload: Everyone went from 501 drawn blocks to 48 blocks (24 chips) plus 15
"+N" chips; Me + my AI is 29 items.

Known limits: each source query is capped at 2000 rows, so a busy org's week of follow-ups (~2,300) is cut
short; counts on later days can be low. Agenda still lists every item.
