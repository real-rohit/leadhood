# Task Engine — Worker sawaal / chat (Questions) plan

Owner: Ranveer · Written: 23 Oct 2026 · Builds on [task-engine-phase2-plan.md](task-engine-phase2-plan.md) (Help Slip S4) and [task-engine-groups-management-plan.md](task-engine-groups-management-plan.md) (settings ladder, access areas).

## 1. Why

Today a worker has only two ways to speak: a **Help Slip** (only when a task is stuck, with "problem + solutions") and a **WhatsApp reply** that closes work. There is no way to ask a plain question about a task ("yeh kis size ka hai?", "photo dubara bheju?"), and no way for the PC or owner to answer back in one place. Workers use a private WhatsApp chat instead, and the answer never reaches the task.

**Goal:** a small, owner-controlled **question thread** on a task (and an optional general inquiry to the owner or PC). It is not a chat app.

**Rule 1 (same as Phase 2): nothing is hard-coded.** On / off, who answers, how fast, who is told, WhatsApp or bell: all org settings with a default, overridable per group and chain through the existing ladder, and editable over MCP.

## 2. What exists (verified 23 Oct 2026)

| Fact | Where | Effect |
|---|---|---|
| Help Slip is a `tasks` row (`taskType = help_slip`) with routing, digest and a fallback chain | [task-engine-help-slip.service.ts](../backend/src/modules/task-engine/task-engine-help-slip.service.ts) | It stays as is. A question is **not** a help slip: it never makes the task "atka" and never touches the score |
| One notifier for bell + WhatsApp, per-user daily WhatsApp cap, each person reads in their own language | [task-engine-notifier.service.ts](../backend/src/modules/task-engine/task-engine-notifier.service.ts) | Reuse. A question alert is one more `EngineMessage` kind |
| `task_events` is the task history (event name, note, data, actor) | [schema/task_engine.ts](../backend/src/core/database/schema/task_engine.ts) | Add two event names: `question_asked`, `question_answered`. The drawer history shows them |
| Settings ladder (org → group → chain) with "inherited from" | G4a/G4b | The new `questions` settings block uses it |
| Access areas, owner-set (G1) | [access.util.ts](../backend/src/modules/task-engine/utils/access.util.ts) | New area `questions` (who may answer / see all) |
| `canActOnTask`: worker acts only on own tasks, manager on any | access.util.ts | Same rule for who may open a thread |
| MCP is the main USP | memory | Owner can list and answer questions from their own Claude |

## 3. Design

### 3.1 Data (migration 0192, additive)

- `task_threads`: id, organization_id, `task_id` (nullable: null = general inquiry), `opened_by_id`, `routed_to_user_id`, `status` (`open` / `answered` / `closed`), `kind` (`question` / `inquiry`), `last_message_at`, `answered_at`, `escalation_level`, created_at.
- `task_thread_messages`: id, thread_id, organization_id, `author_id`, `body` (max 1000), `attachment_url` (nullable, photo or voice), `read_by` (jsonb of user ids), created_at.
- Indexes: (organization_id, status, last_message_at), (task_id), (routed_to_user_id, status).
- No change to `tasks`. The thread hangs off the task by id and works for every kind (FMS step, checklist, delegation, missing-info).

### 3.2 Rules (pure util, unit tested)

- **Who can open:** the task's doer (or candidate), or any manager. A general inquiry: any member.
- **Who answers:** decided by `askModes`. Route: the first reachable person in `routeOrder`. Pick: the person the worker chose, checked against `pickFrom`. A general inquiry follows `inquiryTargets` and `inquiryDelivery`. All resolved through the ladder, so a plant can have its own PC.
- **Status:** a new thread is `open`. When someone other than the opener replies it becomes `answered`. If the opener writes again it goes back to `open`. Either side or a manager can `close` it. A closed task closes its thread after N days (setting).
- **Escalation:** if `open` for more than `answerWithinHours`, the routed person is reminded once, then it moves to the next person in the fallback list (same idea as Help Slip, no digest).
- **Not scored:** a question never affects "nahi hua", "late" or the weekly score. A late task stays late while a question is open (owner's atka rule stays with Help Slip only).
- **Visibility:** a worker sees only threads they opened. The routed person and managers see the threads in their scope (team for a manager, as Phase 1 §8).

### 3.3 Settings block `questions` (Rules setup) — fully owner-set (Ranveer, 23 Oct)

Ranveer's rule: **every option exists, the owner switches on one or several together.** Nothing below is fixed in code; the defaults only pre-fill the screen.

| Setting | Owner can choose (one or many together) | Default |
|---|---|---|
| `enabled` | on / off | on |
| **`askModes`** — how the worker picks the receiver | **Route**: goes to the route automatically · **Pick**: worker chooses a person · both on = worker sees "Route par bhejo" (pre-selected) and "Kisi ko chuno" | route only |
| `pickFrom` (when Pick is on) | anyone in the org · only these roles (owner / admin / manager / PC) · only these named people · | owner, admin, manager, PC |
| `routeOrder` (when Route is on) | any ordered mix of: task's assigner · PC (of the task's chain / group, via the ladder) · owner · named people | assigner → PC → owner |
| `allowGeneralInquiry` | on / off | on |
| **`inquiryTargets`** — who a general inquiry (no task) goes to | any mix of: owner · PC · named people (one or several) | owner |
| `inquiryDelivery` (when several targets) | **All at once** · **Worker picks one** · **First, then next if unanswered** | all at once |
| **`askChannels`** — where the worker may ask | **App** · **Web** · **WhatsApp** (any one, two or all three) | all three |
| `answerChannels` — how the worker is told the answer | bell · WhatsApp (WhatsApp cap still applies) | both |
| `alertChannels` — how the answerer is told | bell · WhatsApp | both |
| `allowPhoto` / `allowVoice` | each on / off | both on |
| `answerWithinHours`, `fallbackChain` | hours · any ordered mix like routeOrder | 4 h · PC → owner |
| `remindPcWhenTaskLate` | on / off | off |
| `autoCloseAfterDays` | days after the task is done (0 = never) | 7 |

All of it sits on the settings ladder (org → group → chain), so one plant can ask only by app while another also allows WhatsApp. The same settings read and write over MCP (`get_resolved_settings` / `update_task_engine_settings`) and appear in setup history with undo.

### 3.4 Where it shows

- **Web:** a "Sawaal" section in the task drawer (thread, reply box, close). A "Sawaal" tab in Tasks for the answerer (open first, oldest first, filters: group, chain, person). Bell badge count.
- **Mobile (Flutter):** "Poochho" button on the task step screen, thread screen, "Mere sawaal" and "Mujhse poochhe gaye" lists in My Work. Push through the existing notifier.
- **WhatsApp (only if `askChannels` has it on):** the worker replies `Q <text>` to a task message, or sends `Q` plus a task number; the answer comes back on WhatsApp. If Pick is on and Route is also on, the bot asks "1 Route par · 2 Kisi ko chuno" once. Reuses the staff-message hook from Phase 2 S5. App and web only show the button when their own channel is on.
- **MCP:** `list_open_questions`, `get_question_thread`, `answer_question`, `close_question`.

### 3.5 Not in this plan

- No AI reading or auto-answering (any AI use needs Ranveer's yes first, see memory). Reading threads via MCP is the owner's own Claude.
- No group chat, no typing indicators, no edit / delete of messages (a mistaken message is answered, not erased, so the history stays true).
- No change to Help Slip.

## 4. Slices

Each slice: tsc clean, existing smoke suites once, backend boots, one commit. No new smoke scripts (Ranveer tests on prod); check on a **test org / test chain**, not the live Production chain. Migration is additive and gets a `when` later than the newest on master; apply the `IF NOT EXISTS` SQL by hand on the local DB.

| Slice | What | Notes |
|---|---|---|
| Q1 | Migration 0192, tables, `questions` settings block with all options above and defaults, pure rules util + unit spec (route, status flip, escalation due) | Backend only |
| Q2 | Service + endpoints: open thread, reply, close, mine / for-me / all lists, events `question_asked` / `question_answered`, notifier message, access area `questions` | Worker can only touch own threads |
| Q3 | Scheduler: reminder and fallback move when unanswered; auto-close | Inside the existing 15-min tick |
| Q4 | Web: drawer section, Sawaal tab, badge, Rules setup panel (with ladder and history/undo like other settings) | |
| Q5 | Mobile: Poochho button, thread screen, lists, push | `flutter analyze --no-pub`; bump build number only when an APK is wanted (`[skip apk]` otherwise) |
| Q6 | MCP tools; WhatsApp `Q <text>` and answer-back (works only when the owner has WhatsApp in `askChannels`) | Last, can wait |

## 5. Decisions and open questions

Settled 23 Oct (Ranveer): who the worker asks (route / pick / both), where a general inquiry goes (one or many, with a delivery mode) and the asking channels (app / web / WhatsApp, any mix) are **all owner settings with every option available**. Late-task reminder and photo / voice became settings too.

Still open (only defaults, not blockers):
1. Should WhatsApp asking be included in the first release (Q6) or follow after app and web? Default plan: it is built, but off until the owner switches it on.
2. Does "named people" in `routeOrder` / `pickFrom` need to survive when that person leaves the org (plan: skipped, next in order used, owner warned in setup)?

## 6. Progress

| Slice | Status | Commit |
|---|---|---|
| Q1 | Built: migration 0192 (`task_threads`, `task_thread_messages`; applied to LOCAL DB by hand), `questions` settings block with every option (on the org / group / chain ladder), access area `questions`, events `question_asked` / `question_answered` / `question_closed`, pure rules `utils/questions.util.ts` + 17 unit tests. tsc clean, task-engine unit suites 149/149. Changed from plan: "people of the task's group" dropped (no group membership exists); group PC and chain PC are one `pc` receiver, resolved by the ladder. | see git log |
| Q2 | Built: `TaskEngineQuestionsService` + routes under `/task-engine/questions` (options, badge, list scope mine / forMe / all, get, ask, reply, close). One running thread per person per task (a 2nd question joins it). Leave + backup respected. Checked on the LOCAL DB (Demo org) against a running backend: ask / answer / read / badge / close, other worker refused (403/404), pick and inquiry delivery follow the owner's settings, web asking refused when only `app` is on; test data removed, settings restored. Bell alert sent via notifier; WhatsApp alert follows `alertChannels` (not tried). Not yet: reminders (Q3), screens (Q4–Q5), MCP / WhatsApp asking (Q6). | see git log |
| Q3 | Built: `tick()` in the questions service, called from the 15-min Task Engine tick (orgs with a live question are now included even with no chain). Open past `answerWithinHours` → same people reminded once; each next window → one level up the fallback chain (earlier people can still answer), event `escalated` (kind question); `remindPcWhenTaskLate` tells the PC once per thread; auto-close after `autoCloseAfterDays` (task done that long ago; an answered general inquiry closes the same days after its last message). Uses the settings of the question's own task (chain / group ladder). Checked on the LOCAL DB by running the tick with back-dated threads (remind, move up, no double move, auto-close); the late-task PC reminder and WhatsApp alerts were not tried. The two old smoke scripts got the new constructor argument only (not run). | see git log |
| Q4 | Built (web): `Questions.tsx` — ask modal (route / pick / inquiry as the owner's options allow, photo upload), thread modal (messages, reply with photo, close, refreshes every 20 s), "Questions on this task" box in the doer's task drawer and the PC / owner peek drawer, Tasks-page "Sawaal" button with badge and inbox (Asked to me / My questions / All when permitted, plus "ask the office"); Settings → Questions tab (`QuestionsSettings.tsx`) with every option, the org / group / chain scope picker, receiver lists you can reorder; permission row for `questions`. Text in English / Hinglish / Hindi. tsc and eslint clean; both pages compile in `next dev`. NOT clicked through in a browser (no browser tool here). Web has no voice note recording (photo only); voice comes with the phone app. | see git log |
| Q5 | Built (phone app, build 1.0.0+45): `question_screens.dart` — ask on a task or the office (route / pick / inquiry choice as the owner's options allow, photo, voice note), thread screen (bubbles, photo / voice playback, reply, close), lists (Asked to me / Mine / All if permitted), "Questions" strip on Tasks with a count, "Ask" button on the task step screen. `flutter analyze` shows no new issue; 412 existing tests pass. NOT run on a phone. Pushed to master (74e657cd) so CI builds the APK; backend / web are NOT deployed and migration 0192 is not on prod, so the screens stay hidden until then. | 74e657cd |
| Q6 | Built (backend): MCP `list_questions`, `get_question`, `answer_question`, `close_question`; `update_task_engine_settings` now takes `questions` (also per group / chain). WhatsApp: `Q <task no.> <text>` asks on a task from today's list, `Q <text>` asks the office; follows the owner's `askChannels` and routing, needs "Doer WhatsApp replies" on for the person. Changed from plan: on WhatsApp the bot does not ask "route or pick" — it always uses the route; if the owner allows only picking (or inquiry delivery is "worker picks") it tells the worker to use the app. Checked on the LOCAL DB: both WhatsApp commands, channel-off and pick-only replies, and all four MCP tools. Answers reach the worker on WhatsApp through `answerChannels` (no sending tried). Not pushed. | see git log |

## 7. Final pass (23 Oct)

- Bell / push tap on a question opens the Questions list (phone: `task_engine_questions|` payload; web: bell page button → `/dashboard/tasks?questions=1`, which opens the inbox). Works for office questions too (no task).
- Late-task PC reminder checked on the local DB (one reminder per thread, repeat ticks add none).
- Found while testing: the bell alert needs `organization_memberships.settings` (migration 0179, already on master and prod); the local DB lacked it, so the column was added by hand locally. A failed alert only logs a warning and never fails the question.
- Known limits: web has photo but no voice recording (voice is in the phone app); WhatsApp asking never picks a person (always the route).
- Shipped together as phone build 1.0.0+46; pushed to master for production. Testing is Ranveer's, on production.
