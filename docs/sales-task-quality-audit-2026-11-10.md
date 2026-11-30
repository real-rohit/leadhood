# Sales task quality: audit and fix plan (2026-11-10)

Org: **Stone eXpert**. Owner asked: "are the tasks being created correctly?" On 10 Nov the board showed
192 open today, **1203 overdue**, 52% of done tasks closed late, average close time ~76 h.

The audit went through 34 of today's sales tasks one by one. For 6 leads it read the full chat, the
call recordings and the internal notes. It also looked at the AI rules (69) and the AI mistake
clusters (last 14 days).

## The main finding

The rules the owner wrote already exist and are on. Examples: "Greeting Image — no reply, no task",
"Read old chat, calls and notes before replying", "Real name only". But they reach only the **chat
reply** prompt. Tasks are made by separate code paths that never read those rules:

| Path | Source value | Code |
|---|---|---|
| Silent lead | `silent_lead`, `silent_first_contact` | `followups/silent-lead-scanner.service.ts` → `EscalationTaskService.onLeadSilent` |
| Next follow-up date reached | `scheduled_nfd` | `escalation-task.service.ts` (~L2700–2770) |
| Passive activity (human-owned chat) | `passive_activity` | `EscalationTaskService.onHumanOwnedActivity` |
| Reply while AI paused | `customer_reply_while_paused` | `escalation-task.service.ts` (~L3140–3330) |
| Missed-task fallback / session keeper template | (follow-up rows) | `followups/utils/missed-task-fallback.util.ts`, `followups/followup-lifecycle.service.ts`, `followups/workers/followups.worker.ts` |
| Task brief (customerSaid / agentShould) | — | `tasks/task-agent-brief.service.ts` |

So every task-side rule has to be in code. Adding more AI rules will not fix it. The always-on rules
are already 24/25 and their text is 54.5k chars against a 40k soft cap.

On the AI-rule side the owner's two existing rules were extended on 10 Nov, with no new rules added:
"Purani chat, call aur notes padh ke hi reply" (+ TASK BRIEF) and
"Follow-up template colour aur category match" (+ BUTTON REPLY).

## Real cases (use them as test leads)

| Lead | Conversation | What went wrong |
|---|---|---|
| Dholpur Vrandaven | `acc763be-258f-412b-80c5-e31c269b7acf` | Forwarded Diwali card (image + long Sanskrit/Hindi caption) → AI answered with stock photos, then a "Silent — no reply 25h" task |
| Kamlesh Kumar Goyal | `48fd236d-b7ff-4770-887f-d8ea4b0c6c4e` | `passive_activity` task from 5 Nov still **urgent** on 10 Nov, brief still says "video call today 5 PM"; AI called him "Dinesh ji" |
| Kulbir Singh | `aaa10096-6e7d-47bd-bebf-0cd93cc2cf6a` | Brief: "customer only said hello sir". Calls on 17 + 23 Oct: 2–3 designs shortlisted, personal use, visiting Kishangarh after Diwali |
| Lella Srinivasarao | `e7948772-391d-4faf-bbe6-8bdda45b6edd` | Two open tasks with conflicting jobs (owner task "check Makrana source" + silent task "confirm Venatino ₹185"); AI quoted a ₹95–150 range, then ₹185 |
| Lavanya Kanwar | `ea76f454-37bd-43d4-8a47-36a9df776acb` | Answered "Flooring" + "Black" on 8 Nov; on 9 Nov `fu_requirement_check_img` asked "what is it for?" again; brief read the button reply "Kitchen ya Stairs" as her question |
| SASI DHARAN | `ab52f3a4-51e9-4d64-90cb-6a3537987906` | Same template `fu_requirement_check_img` sent on 7 and 9 Nov (window-blocked retry) |

These cases are also logged as AI mistakes with `kind = code` (Galti Zero), one cluster each:
`code:task-on-greeting-or-forward`, `code:duplicate-open-task-per-lead`,
`code:task-brief-ignores-calls-and-stale`, `code:template-repeat-and-button-reply`,
`code:task-card-empty-description-and-name`, `code:validate-flags-but-still-sends`.

## Fixed in this PR

1. **Festival-wish text is a greeting.** New `isFestivalGreetingText()` in `tasks/utils/paused-reply-gate.util.ts`.
   It catches English, Hinglish and Hindi wishes (Happy Diwali, Diwali ki hardik shubhkamnaye,
   शुभकामनाएं, सुप्रभात, Eid Mubarak…), including long shloka cards signed by a shop.
   A question mark or an ask word (rate, price, sqft, order, chahiye, रेट, भाव…) keeps it a real
   message. Stone words alone don't count, because cards are signed "Sharma Marble House".
2. **The AI-active greeting check sees the card.** `greetingBurstItem()` no longer treats a
   festival caption as a real message. The photo goes to the vision check, so the AI stays silent
   and doesn't send stock photos.
3. **No silent or stale task after a wish or greeting card.** `lowSignalReason()` now returns
   `festival_greeting`, plus `greeting_image` when the vision verdict saved on the message
   (`greetingImage` / `pausedReplyImageCheck = greeting_or_forward`) says it's a card.
   A shared `NO_TASK_LOW_SIGNAL` set is used by both the stale reminder and the silent-lead scanner.
   Acknowledgements ("ok") are deliberately **not** in it: after our question, "ok" is a yes.
4. **One open job per lead.** `onLeadSilent` skips when the lead already has an open
   `owner_created` task (`findOpenTasksAcrossTypes` leaves those out on purpose for other callers).
5. **The brief reads recent calls and notes.** `task-agent-brief.service.ts` passes
   `keepRecentMs = 45 days` (`BRIEF_KEEP_INTERNAL_MS`) to `collectInternalItems`. Calls, notes and
   internal messages from the last 45 days now reach the brief even when the AI memory was
   summarised after them. Row caps are unchanged (8 internal, 6 calls, 5 notes).

Tests: `tasks/utils/festival-greeting.util.spec.ts` (real Dholpur caption and the not-a-wish
cases). `jest src/modules/tasks src/modules/followups`: 517 passed. `tsc --noEmit` is clean.

## Second batch (R1–R5, same day)

- **R4 — templates.** `pickTemplateFollowup` no longer sends a template that went to this customer in
  the last 7 days (`TEMPLATE_REPEAT_DAYS`), or one whose question the customer already answered: a
  reply to that template (customer `parentMessageId` = template `messageId`), or any of its quick-reply
  button texts typed / tapped before (so `fu_requirement_check` and `_img` count as one question).
  When a purpose is blocked it moves to the next purpose, else waits for the customer. The task brief
  now marks a button tap as `[tapped a button on our template …]` so it is read as an answer.
  Not done: writing the button text into a lead field (no template → field mapping exists yet).
- **R2 — stale briefs.** `refreshStaleAgentBriefs()` (task worker, every 5 min, 10 tasks): open task,
  brief older than 30 min, and after it a customer message, a logged call, or the task fell due in the
  last day. Prod dry run: 132 of 1,223 briefed open tasks match (Kamlesh included).
- **R3 — quiet urgent tasks.** `relaxQuietUrgentTasks()` (every 30 min): `passive_activity` /
  `customer_reply_while_paused`, older than 48 h, no customer message in 48 h → urgent → high
  (`metadata.priorityRelaxedAt`). Closing after the agent replied was already done by `sweepWorkedTasks`.
- **R1 — scheduled follow-up text.** Title without a subject = name + material + sqft from the lead's
  facts (subject "Next follow-up date reached" counts as none). Once the AI brief is written, its
  `agentShould` replaces the generic description and is kept current on brief refreshes
  (`metadata.descriptionFromBrief`).
- **R5 — no name.** Silent and scheduled follow-up titles use the phone's last 4 digits and the lead
  source ("…5206 · IndiaMART") when the lead has no usable name.

## Still to do (not in this PR)

| # | Fix | Where to start | Test lead |
|---|---|---|---|
| R1 | `scheduled_nfd` task description is the generic "Next follow-up date reached — complete from Tasks…" (13 of 34 tasks). Fill it from the brief; title = name + material + sqft | `escalation-task.service.ts` ~L2761 | any `scheduled_nfd` |
| R2 | Brief goes stale: regenerate when the task falls due and when a customer message or call lands after `agentBrief.generatedAt` | `task-agent-brief.service.ts` + the due/scan path | Kamlesh, Kulbir |
| R3 | `passive_activity` / AI-paused task: no new customer message for 48 h → drop urgent to high; auto-close when the agent has replied since | `onHumanOwnedActivity` ~L5925 | Kamlesh |
| R4 | Window-blocked retry resends the same template. Allow one template per customer per 7 days. Skip `fu_requirement_check*` when the use/area field is already filled. Store template button text as the answer for that field | `followups/workers/followups.worker.ts` ~L2002, `followups/utils/missed-task-fallback.util.ts`, `followup-lifecycle.service.ts` | SASI, Lavanya |
| R5 | Lead with no name shows as "Lead" on the task. Fall back to phone + source label | task title builders in `escalation-task.service.ts` | "Silent: Lead — no reply 14h" |
| R6 | Validate flags a wrong customer name and two different rates in one chat, but the message still goes out (customer-name cluster: 45 hits, 44 open). Block or hand off instead of sending | AI validate step (orchestration-v2) | Kamlesh ("Dinesh ji"), Lella |
| R7 | Bot-extracted fields overwrite form values silently (sqft 10,000 vs form 3000–5000; colour Red vs Beige). Keep the form value and flag the conflict | lead-state extraction / `update_lead_info` | Kulbir |
| R8 | Load: one agent had 46 tasks today and 18 had no assignee. Add a per-agent daily cap with round-robin overflow. Unassigned tasks need a routing fallback | `escalation-routing.service.ts`, lead routing rules | — |

Order of value: R4 → R2 → R3 → R1 → R6 → R5 → R7 → R8.

## Third batch (R6–R8, 2026-11-11)

- **R6 — wrong name / two rates.** New code checks in Validate (`orchestration-v2/reply-consistency.util.ts`), run on
  every draft and on any rewrite:
  - *Wrong name*: the reply addresses the customer ("Dinesh ji, …", "Hi Dinesh,") with a name that is not a word of
    `leads.name` and that the customer never typed (whole chat checked in SQL; a team member's name also passes).
    The extracted `contact_name` is **not** trusted: Kamlesh's lead state carried `contact_name = Dinesh` from a second
    lead on the same chat, which is why the rule judge passed "Dinesh ji".
  - *Rate conflict*: a ₹ rate for a product that falls outside a range we gave for a broader phrase ("white ₹95–150"
    → "Venatino White ₹185"), a changed rate for the same product and block, or two rates for one product in one reply.
    Different blocks / products, and a figure the customer named (negotiation), pass.
  - Either one blocks the draft. Owner change (2026-11-11): it gets ONE retry on the reply model, told the mistake and
    the right fact ("Your draft called the customer 'Dinesh', but the lead's name is Kamlesh Kumar Goyal" / "keep to
    the rate this chat already gave"). Validate's code checks run on the retry; a clean retry is sent; the same or any
    other blocking flag hands off: AI paused, "Flagged reply" task with both drafts and the reasons, hold tags
    `wrong_name` / `rate_conflict`. Never more than one retry (`correctOrHold`). Count "fixed on retry" vs "handed
    off" from `ai_mistakes` clusters `rule:wrong-customer-name` / `rule:rate-conflict` by `metadata.outcome`
    (`corrected` / `blocked`); the evidence holds both drafts. Lesser flags keep the rewrite-then-hold path. When the lead already has an open
    task, the held draft and reason are added to that task instead of being dropped (before, nothing reached the person).
  - Not changed: the rule judge's own name rule (titles like "Sarpanch ji") still gets one rewrite — those are not a
    wrong person. Not fixed (prod data, needs the owner's OK): Kamlesh's `lead_states.extracted_data.contact_name = Dinesh`.
- **R7 — form values.** `leads/utils/field-provenance.util.ts`. A form (Meta lead form; `_form_facts`) or a person
  (`human_confirmed_facts`) locks a field. Every AI write path goes through one guard: `update_lead_info`, the old
  extraction (`parseAndPersistExtraction`) and the turn's whole `extracted_data` save (`saveLeadState`). A different AI
  value is not saved; it is kept in `facts._field_conflicts` and shown on the lead (web Lead details card, app lead
  screen) as "Form says X / Chat says Y" with one-tap "Use this" (saved agent-confirmed) or Dismiss.
  MCP `resolve_lead_field_conflict` (tier 1); conflicts come back in `get_lead` → `fieldConflicts`. A chat number inside
  the form range ("4000" vs "3000–5000") is not a conflict. AI vs AI: the newer value still updates. A Meta form that
  arrives after the AI saved a value now wins over it (the AI value becomes the conflict); a person's value still wins.
  Old leads (Kulbir) have no `_form_facts` mark yet: a backfill from `meta_ad_attributions` needs the owner's OK.
- **R8 — task load.** `organizations/task-load.util.ts` + `task-load.service.ts`, used by
  `resolveFollowupTaskAssignee` (every automatic sales task). Settings → Lead routing → "Task load" (org default daily
  limit + working hours, per-member limit + hours, today's counts), Tasks page strip (overflow / at limit / fallback /
  unassigned), Morning Brief leader section `taskLoad`, MCP `get_task_load` (T0) / `update_task_load_settings` (T7).
  - Counts: tasks of type `escalation_follow_up` / `human_owned_follow_up` given to the agent since the org day start,
    except tasks a person assigned (owner-created, reassign). Hand-made tasks never move.
  - Overflow pool: escalation pool, anyone who called today, anyone in an enabled routing rule (never the owner).
    Skipped: blocked, on leave (Task Engine leaves), outside their hours, at their own limit.
  - Order (change from the brief, on purpose): **active in the last 2 h first**, then fewest open today, then round robin.
    "Fewest open" first would hand tasks to an agent who has an empty list because they are not working, and the lead
    would wait.
  - Nobody can take it → the task stays with the full agent (a lead never waits). The lead keeps its owner; its
    timeline says "Task handled by X — Y's daily task limit was full".
  - Unassigned: routing rule's agent → overflow agent → default-notifier number's owner → org owner. Also used for
    status-reply and AI-scheduled tasks, which could be created with no one.
  - The limit is **off** until set (no default cap). Turning it on for Stone eXpert is a prod settings change.
  - Not covered: FMS step tasks with no assignee (16 of 27 on prod in 3 days) — those are claim tasks by design.
  - Fix (2026-11-11, "81 of 40" on the Morning Brief): silent-lead, status-reply and startup-backfill tasks are
    counted but skipped the cap check, so they never overflowed — they now go through `applyTaskLoad` too. The brief
    passed `now − 24 h` as "now", so it counted from yesterday's midnight with no end; its header showed overflow /
    unassigned counts, not tasks. Now every number (cap check, card, brief header and lines, MCP) uses one window:
    today in the org time zone, from midnight or from `capSince` (when the cap was switched on later that day), to
    now. The brief is "Task load today" with a "Today since HH:MM: n tasks, d done, o open" line.

## How to check after deploy

On the six leads above:
- No task after a wish or card.
- One open task per lead.
- The brief mentions what was said on the calls.
- No repeat template within 7 days.

Weekly counts (Monday):
- overdue tasks
- % done late
- average close time
- leads with 2+ open tasks (target 0)
- tasks whose last customer message is a wish or card (target 0)
- open counts of the top 3 AI mistake clusters
