# Task Engine — Entry points ("Shuru karo" buttons) + form ownership plan

Owner: Ranveer · Written: 24 Oct 2026 · Builds on [task-engine-chains-groups-plan.md](task-engine-chains-groups-plan.md) (chains, start form) and [task-engine-groups-management-plan.md](task-engine-groups-management-plan.md) (owner groups, access areas, settings ladder).

## 1. Why

Marble example. The owner has a **Block Arrival** form with the **Block form** as a subform inside it. When a truck comes, Sonu fills Arrival; each block row becomes a Block-form entry, and that entry starts the block's chain (gantry, cutting, polish…). Sonu is also answerable for the blocks and Arrivals: he fixes them.

Today:
- **Nothing in Tasks starts work.** Arrival is not a step, so no task exists for it. The only way in is Operations → Forms, or a custom dashboard the owner built by hand.
- **An agent sees and opens only their own entries** (`forms.service.ts` list filter on `submittedBy`, and "You can only open your own submission" on open). Only owner / admin / manager / super_admin see all. So Sonu cannot fix a block that was made through "+ new" in another form, or by someone else.
- **The worker sees only Block-form data** on a task (`infoFields` come from the start form entry). Arrival data (supplier, truck, date) never reaches the task. This is a separate gap (section 3.5).

**Goal:** the owner sets, per chain and with no code, (a) which forms are a **button on the Tasks page**, (b) who sees it, and (c) which forms' **entries** a person is answerable for, from any user. Marble is only one example: a clothes owner sets "Naya order", a dispatch owner sets "Gaadi nikli".

**Rule 1 (same as before): nothing is hard-coded.** Every name, form, person and right below is owner-set, with a default that changes nothing.

## 2. How others do it (general industry pattern, not looked up one by one)

| Pattern | Seen in | We copy |
|---|---|---|
| A "New request" / "Start process" button opens a fixed form and the process begins from the entry | Kissflow, Zoho Creator, Monday, Process Street | Entry point button on Tasks |
| "Who can start" = role or group | the same tools | Audience: people, roles |
| Record owner, plus "view all / edit all" as a separate right | Odoo, Zoho, Salesforce | `entriesScope`: own / all |
| Goods receipt document creates the lot / batch that later documents refer to | ERP warehouse modules | Arrival → Block already works this way |
| Who changed what, shown on the record | audit log in all of them | Edit by another person is logged (section 3.4) |

Two things we do on purpose differently: the **owner configures all of it in the chain editor**, and "edit all" is **off by default**.

## 3. Design

### 3.1 Data (additive migration, next free number; apply `IF NOT EXISTS` SQL by hand on the local DB, see CLAUDE.md)

New jsonb column on `process_templates`: `entry_points`, a list. One item:

| Key | Meaning | Default |
|---|---|---|
| `formId` | Which form opens | required |
| `label` | Button name; empty = the form's name | empty |
| `canStart` | Show a "new entry" button | `true` |
| `audience` | `{ mode: 'all' \| 'roles' \| 'users' }` who sees the button and may fill | the form's own audience |
| `entriesScope` | `own` or `all`: whose entries these people may list, open and edit | `own` |
| `showMine` | Show "my entries today" list under the button | `true` |

- Same form may be in two chains; the rights **add up** (any entry point that allows wins), never subtract.
- Not on the form itself, because the same form can mean different things in different chains (Block form is a start form in one chain, a lookup in another).
- Settings ladder stays as is; entry points are chain data, not a rules setting.

### 3.2 Backend

- **Access check** (`forms.service.ts`): a new helper `entryScopeFor(orgId, userId, formId)` returns `own` or `all` from the chain entry points (plus the existing admin roles). It replaces the `canManageAllSlips`-only checks at the list filter and the open check, and the save/edit path. All reads and writes go through the same helper, so the screen can never allow what the API refuses.
- **Endpoint** `GET /task-engine/entry-points`: the caller's buttons (form id, label, canStart, showMine, scope). Resolved on the server, one call for web and mobile.
- **Mine list:** `GET /task-engine/entry-points/:formId/entries?mine=1&day=today` reuses the form submissions listing; with scope `all` it also takes `?all=1`.
- **Edit by another person:** saves as today (versions already exist: migration 0191). The version row and the `task_events` "form_logged" note carry the editor's name. If the editor is not the original submitter the history says "edited by X".
- **Re-route:** untouched. `rerouteEditedSubmission` already redoes the route if nobody started the next task, else keeps it and logs.
- **MCP:** `get_task_engine_setup` shows entry points; `update_chain` can set them. Owner does it from their own Claude.

### 3.3 Where it shows

- **Web and mobile Tasks page:** a row of buttons at the top ("+ Gaadi aayi"). Tap opens that form's fill screen (the same screen that opens today). Hidden for people the audience does not cover.
- **"My entries" list:** below the buttons, today's entries of that form for this person (or all, if scope is `all`). Tap opens it for edit.
- **Chain editor → new "Entry points" section:** form picker, button name, who (people or roles picker already used elsewhere), `canStart` toggle, own / all choice.

### 3.6 MCP and custom dashboards

- **MCP tools (new, same style as the existing chain tools):**
  - `list_entry_points` (a chain or all chains): form, label, audience, scope, active or not, with the reason when not active.
  - `set_entry_points` (a chain): replaces the list. If a person with scope `all` is not in the form audience it returns that as a question (`needsAudience: [{formId, userId}]`) and only adds them when called again with `addToAudience: true`. Goes through the same setup-history and undo as other chain changes.
  - `get_task_engine_setup` shows them too.
- **Custom dashboards:** a dashboard block can show the same buttons and "my entries" list by reading `list_entry_points` / the E3 endpoint, so the owner's dashboard and the Tasks page never disagree. Exact dashboard block and how the custom dashboard talks to the endpoint is **not yet checked** in the code; it is read in slice E6 before anything is built, and I will say what I find.

### 3.4 Safety

- `entriesScope = all` is the strongest right here. Default `own`. Only the owner sets it (access area `setup`), and the chain editor says in plain words what it allows.
- Edit by another person is always in history with their name.
- No change to who may delete: delete stays admin-only.
- A removed form, or a person who left, makes that entry point inactive, not an error.

### 3.5 Not in this plan (listed so they are not forgotten)

- **Arrival data on the task card.** Needs the parent Arrival entry saved against the block's chain, plus an info-field picker for it. Not verified yet: whether the nested row already stores its parent's id. Separate small plan once this one is built.
- Blocks made through "+ new" in a lookup start their chain since `53fb2610`; the 18–24 Oct blocks that missed it need a backfill (not part of this plan).
- Making an entry point appear as a standing task. Rejected: it never closes and floods the list.

## 4. Slices (each is one commit, `[skip apk]` until the last)

| # | Slice | Done when |
|---|---|---|
| E1 | Migration + schema + chain DTO for `entry_points` | Saved and read back for a chain; old chains read `[]` |
| E2 | `entryScopeFor` and wiring into list / open / edit | Agent with scope `all` can open and fix a Block entry made by someone else; agent without cannot (unit test on the helper only) |
| E3 | `GET /task-engine/entry-points` and the mine list | Returns the caller's buttons only |
| E4 | Web Tasks page buttons + my entries | Sonu's Arrival button opens the form |
| E5 | Chain editor "Entry points" section | Owner sets everything without code |
| E6 | MCP `list_entry_points` / `set_entry_points` (with the add-to-audience question) + same buttons usable in custom dashboards | Owner changes it from Claude and sees the buttons on their dashboard |
| E7 | Mobile (Flutter) buttons + list; one final APK | Same on the phone |

Testing is lean (see memory): cheap existing checks and one unit test on the pure helper. Ranveer tests on prod.

## 5. Decisions and open questions

**Decided by Ranveer, 24 Oct:**

1. **Scope of "all"** = every submission of the selected form, whoever made it (not only this chain's blocks).
2. **Someone with scope `all` who is not in the form's audience:** the engine does not quietly let them in. Saving the entry point asks the owner "X is not in this form's audience, add them?" (chain editor and MCP both). Owner says yes, X is added to the form audience, so audience stays the one place that says who touches a form. Until then the entry point for X is shown as "not active: not in audience".
3. **MCP tools are part of the plan** (slice E6): the owner reads and sets entry points from their own Claude, and can use them in custom dashboards (section 3.6).

**Still open:**

4. **Audience by group: dropped (24 Oct).** `work_groups` group chains and forms, not people, so there is nothing to resolve to users. Audience is `all`, `roles` or `users`, same as the form's own.
5. **Button on mobile for workers without the app update:** shows only after the final APK.
6. **Do other workers (Purchase, Dispatch) need entry points too?** The design allows it with no extra work.

## 6. Progress

Not started. Ranveer answered 1–3 of section 5 on 24 Oct; 4 dropped (no people groups), 5–6 settled (new APK at the end; entry points are for any form). Go given.

- **E1 done (24 Oct):** migration 0194 `entry_points`, `ProcessEntryPoint` type, `cleanEntryPoints` util + 4 unit tests, create/update chain save and validate them (forms and people must belong to the org), change log records them. Local DB was down, so the 0194 SQL was not applied locally yet.
- **E2 done (24 Oct):** `seesAllEntries` in forms.service. List, open and edit use it; admin roles still see all; others only when an entry point of an **active** chain says `all` and both the form audience and the entry point audience cover them. Delete stays admin-only.
- **E3 done:** `GET /task-engine/entry-points` (`TaskEngineEntryPointsService`, pure `buildEntryPointViews`, 11 unit tests). "Mine today" reuses the existing submissions list with today's date, so no new endpoint; with scope `all` that list shows everyone's entries.
- **E4 done:** buttons + today's entries on the web Tasks page (`EntryPoints.tsx`).
- **E5 done:** "Buttons on the Tasks page" card in the chain editor, with the "add them to the form's audience" button when the form audience is `users` or `roles`.
- Not run in a live app yet (local DB was down). Checked: backend and frontend type-check, 11 unit tests. E6 (MCP) and E7 (mobile) are next.
- **E6 done (24 Oct):** MCP `list_entry_points` (default = the caller's own buttons, so a custom dashboard draws them for whoever views it; `setup=true` = owner view with why an entry point is not active) and `set_entry_points` (saves, then returns `needsAudience`; `addToAudience=true` adds them to the form audience when it is a list of people or roles). `get_task_engine_setup` shows them. Undo is `undo_chain_change` (entry points are part of the chain edit). Dashboards: `window.ventaiq.open("form", { formId, fill: true })` opens the form for a new entry on web; on the phone `form` already opens the fill screen. Guide text in the dashboard tools updated.
- **E7 done (code only):** mobile Tasks page shows the buttons ("+ label" opens the fill screen, "Entries" opens the entries screen) in the shortcut row on the All and FMS tabs. Words come from the shared `messages.json`. `flutter analyze`: no errors or warnings in the new code. **Not built or pushed; build number not bumped** — the final APK is a separate step (push a commit without `[skip apk]`, bump the build number first).

