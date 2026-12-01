# AI Agent (staff assistant) — build contract

Owner request (2 Nov 2026): an "AI Agent" screen for members. Owner/admin give it instructions
("directives") for everyone, some members, teams or roles ("give UAE leads to Ankit and tell him
I said to work on them"). When the member opens the app, the agent is the first screen: it tells
them what the boss said, shows the leads/tasks to work on, then works through them one by one by
priority. It can call (opens call popup), send WhatsApp messages itself, share products (picker
with preselection), open the camera to read a slip and fill an FMS/ops form, and run any MCP tool
the member is allowed to use. Text + voice (speak and listen) with free on-device speech.
Off by default, switched on per member. Web + mobile, magical UX with animations.

Names: user-facing name is **"AI Agent"**. Code name is **assistant** (the `ai-agent.service.ts`
already is the customer sales bot — don't touch it). API prefix `/api/assistant`.

## 1. Switch (off by default)

- Per member: `organization_memberships.settings.app.aiAgent` (boolean, default false).
  Added to `MemberAppSettings`, `APP_SETTING_KEYS`, `parseAppSettings`, `ResolvedAppConfig.aiAgent`
  (`backend/src/shared/policies/member-app-config.ts`). Reaches clients as `/auth/me` → `appConfig.aiAgent`.
- When `aiAgent` is true: the phone opens on `/home/agent` (overrides landingPage), the drawer
  shows "AI Agent" at the top; the web sidebar shows "AI Agent" at the top and `/dashboard` first
  load goes to `/dashboard/agent`.
- Owner/admin can always open `/dashboard/agent/directives` (web) to write directives, even when
  their own agent is off. Settings → member page (MemberConfigForm) gets an "AI Agent" switch.
- All `/api/assistant/*` member endpoints return 403 `{message:'AI Agent is off for you'}` when
  `aiAgent` is false — except the directives CRUD (owner/admin only) and `/assistant/status`.

## 2. Tables (migration 0246_assistant.sql, IF NOT EXISTS)

```
assistant_directives(id uuid pk default gen_random_uuid(), organization_id uuid not null,
  created_by uuid not null, text text not null,
  audience jsonb not null default '{}'   -- {all?:bool, userIds?:string[], teamIds?:string[], roles?:string[]}
  lead_ids jsonb not null default '[]',  -- leads to work on (strings)
  priority int not null default 0,       -- higher first
  starts_at timestamptz not null default now(), expires_at timestamptz,
  status text not null default 'active', -- active | archived
  created_at timestamptz default now(), updated_at timestamptz default now())
assistant_directive_reads(directive_id uuid, user_id uuid, seen_at timestamptz, done_at timestamptz,
  primary key(directive_id,user_id))
assistant_messages(id uuid pk, organization_id uuid, user_id uuid, role text, -- user|assistant
  text text, blocks jsonb default '[]', llm jsonb,  -- AIMessage[] produced in this turn (for replay)
  created_at timestamptz default now())  index (organization_id,user_id,created_at desc)
```
Pending confirmations live in Redis: `assistant:confirm:<id>` (TTL 1h) `{orgId,userId,tool,args,summary}`.
The one-by-one queue cursor lives in Redis: `assistant:queue:<org>:<user>` (TTL 18h).

## 3. HTTP API (JwtAuthGuard + OrganizationRoleGuard; body/response JSON)

| Method | Path | Who | Returns |
|---|---|---|---|
| GET | /assistant/status | anyone | `{enabled, canDirect, language:'english'|'hinglish'|'hindi', userName}` |
| GET | /assistant/briefing | enabled | `Briefing` (no LLM — instant) |
| GET | /assistant/messages?before=<iso>&limit=30 | enabled | `{messages: AssistantMessage[]}` oldest→newest |
| DELETE | /assistant/messages | enabled | `{ok:true}` (clears my chat + queue) |
| POST | /assistant/chat | enabled | body `ChatRequest` → `{messages: AssistantMessage[]}` (the user msg echo + new assistant msgs) |
| POST | /assistant/chat/stream | enabled | same body as /chat → `text/event-stream` (see below) |
| POST | /assistant/actions/:id/confirm | enabled | `{messages}` runs the held tool, then lets the agent continue |
| POST | /assistant/actions/:id/cancel | enabled | `{messages}` |
| POST | /assistant/events | enabled | body `{type:'call_ended'|'products_sent'|'form_submitted'|'message_sent', leadId?, conversationId?, detail?}` → `{messages}` (agent reacts: "How did the call go?" + next lead suggestion). Never calls the LLM for `products_sent`/`message_sent` (just stores a note). |
| POST | /assistant/directives/:id/seen | enabled | `{ok}` |
| POST | /assistant/directives/:id/done | enabled | `{ok}` |
| GET | /assistant/directives | owner/admin | `{directives: DirectiveAdmin[]}` |
| POST | /assistant/directives | owner/admin | body `DirectiveInput` → `DirectiveAdmin` |
| PATCH | /assistant/directives/:id | owner/admin | partial `DirectiveInput` (+ `status`) → `DirectiveAdmin` |
| DELETE | /assistant/directives/:id | owner/admin | `{ok}` (sets status archived) |
| POST | /assistant/autopilot/plan | enabled | `AutopilotPlan` (§11) |
| POST | /assistant/autopilot/run-item | enabled | body `{planId, itemId, text?}` → `{ok, error?, result}` (§11) |
| GET | /assistant/audience | owner/admin | `{members:[{id,name,role,aiAgent}], teams:[{id,name,memberIds}], roles:['owner','admin','manager','agent']}` |

`ChatRequest = { text: string; image?: { base64: string; mimeType: string }; context?: { leadId?: string; directiveId?: string } ; voice?: boolean }`
(`voice:true` = user spoke; the agent keeps replies short and speakable.)

**Live thinking steps — `POST /assistant/chat/stream`.** Same body, guards and turn as `/chat`,
answered as Server-Sent Events (`Cache-Control: no-cache`, `X-Accel-Buffering: no`, a `: ping`
comment every 10 s). Errors before the turn starts (agent off, bad body) are normal HTTP errors,
so clients fall back to `/chat` when the stream fails before its first event. Events:

- `event: step` data `AssistantStep = { id, tool, label, status: 'running'|'done'|'failed', detail? }`.
  The same `id` is sent again when the step finishes. `tool` is the tool name (inner name for
  `run_tool`) or `think` for an LLM round (first label "Thinking…", later rounds "Putting it
  together…"). `label` is in the member's language (backend i18n `assistant.step.<tool>`, fallback
  `assistant.step.working`); `detail` is a short result line ("2 found", "Waiting for your OK").
- `event: message` data `{ messages: AssistantMessage[] }` — exactly what `/chat` returns.
- `event: error` data `{ message }`.

Then the stream closes. If the client goes away mid-turn the turn still finishes and is saved.

Realtime: when a directive is created/updated, backend emits `assistant:directive` to every
targeted user (`RealtimeGateway.emitToUser(orgId,userId,'assistant:directive',{directiveId})`);
clients refetch the briefing.

## 4. Shared types (backend/src/modules/assistant/assistant.types.ts is the source of truth)

```ts
type LeadCard = { id: string; name: string; phone?: string|null; conversationId?: string|null;
  providerInstanceId?: string|null; stage?: string|null; stageColor?: string|null; city?: string|null;
  country?: string|null; lastMessage?: string|null; lastMessageAt?: string|null;
  nextFollowupAt?: string|null; reason?: string|null; productInterest?: string|null;
  assignedToName?: string|null };
type TaskCard = { id: string; title: string; kind?: string|null; leadId?: string|null; leadName?: string|null;
  phone?: string|null; conversationId?: string|null; dueAt?: string|null; overdue: boolean; priority?: string|null };
type ProductCard = { id: string; name: string; imageUrl?: string|null; price?: string|null; category?: string|null };
type FormField = { key: string; label: string; type: string; required?: boolean; options?: string[] };

type AssistantBlock =
 | { type:'directive'; directive: { id; text; fromName; createdAt; leadCount: number } }
 | { type:'leads'; title: string; leads: LeadCard[]; queue?: boolean }      // list; queue=true shows "Start one by one"
 | { type:'lead'; lead: LeadCard; index?: number; total?: number; brief?: string } // focus card with Call / WhatsApp / Products / Open chat / Done / Skip buttons
 | { type:'tasks'; title: string; tasks: TaskCard[] }
 | { type:'call'; lead: LeadCard }                     // client OPENS the call popup immediately (user taps to dial)
 | { type:'products'; lead: LeadCard; query?: string|null; products: ProductCard[]; preselectedIds: string[] } // client OPENS product picker with these preselected
 | { type:'camera'; purpose: 'form'|'photo'; formId?: string|null; formName?: string|null; hint: string } // client OPENS camera sheet; photo goes back as ChatRequest.image
 | { type:'form'; formId: string; formName: string; fields: FormField[]; values: Record<string, any>; missing: string[] } // review card: edit + Submit (client calls existing submit API, then POST /assistant/events form_submitted)
 | { type:'confirm'; actionId: string; summary: string; tool: string }    // Confirm / Cancel buttons
 | { type:'done'; ok: boolean; text: string }          // small result chip ("WhatsApp sent to Rahul ✓")
 | { type:'open'; target: 'chat'|'lead'|'task'|'form'; id: string; label: string } // button to navigate
 | { type:'chips'; items: string[] };                  // quick replies (tap = send as user text)

type AssistantMessage = { id: string; role: 'user'|'assistant'; text: string; blocks: AssistantBlock[];
  createdAt: string; imageUrl?: string|null };

type Briefing = { userName: string; language: 'english'|'hinglish'|'hindi'; canDirect: boolean;
  directives: Array<{ id; text; fromName; createdAt; leads: LeadCard[]; seen: boolean }>;
  counts: { tasksToday: number; overdue: number; directiveLeads: number; unreadChats: number };
  tasks: TaskCard[];                 // top 6 by urgency
  chips: string[];                   // suggested first asks, already in the member's language
};
type DirectiveInput = { text: string; audience: { all?: boolean; userIds?: string[]; teamIds?: string[]; roles?: string[] };
  leadIds?: string[]; priority?: number; expiresAt?: string|null };
type DirectiveAdmin = DirectiveInput & { id; status; createdAt; createdByName; reach: number;
  reads: Array<{ userId; name; seenAt?: string|null; doneAt?: string|null }> };
```

## 5. Agent brain (backend)

- LLM: `AiCoreService.generateText(org, 'staff_assistant', messages, system, false, 'low', tools)`
  (org's low-effort model; local tests use gemini-3.1-flash-lite only). Loop max 8 tool rounds.
  Gemini wraps user turns as `[CUSTOMER_MESSAGE]` — add `AIMessage.raw?: boolean` and skip the wrap when set.
- History: last 20 stored turns' `llm` arrays (trimmed tool results ≤ 2k chars each).
- Tools given to the model (only those the member may use):
  - UI tools (handled in-process, produce blocks): `show_leads{leadIds,title,queue?}`, `next_lead{}` (pops
    the queue: directive leads first, then overdue + today tasks' leads; returns LeadCard + brief),
    `show_lead{leadId}`, `open_call{leadId}`, `open_product_picker{leadId,productIds?,query?}`,
    `open_camera{purpose,formId?}`, `read_photo{formId?}` (vision on the photo of this turn; with formId
    returns values for that form's fields), `show_form{formId,values}`, `quick_replies{items}`,
    `open_screen{target,id,label}`, `my_briefing{}`, `mark_directive_done{directiveId}`.
  - Owner/admin only: `create_directive{text,audience{all,userNames[],teamNames[],roles[]},leadIds?,expiresInHours?}`
    (names resolved server-side) and `list_directives{}`.
  - Core MCP tools declared directly when visible to the member: search_leads, get_lead, get_my_work,
    list_tasks, get_messages, search_products, send_message, send_product_message, complete_task,
    create_followup, log_lead_call, add_lead_note, update_lead_stage, list_ops_forms, get_ops_form,
    ai_filter_leads, bulk_reassign_leads, assign_lead.
  - `find_tools{query}` → top 8 of the member's other MCP tools (name, description, inputSchema) and
    `run_tool{name,args}` → runs any of them. Same actor as WebMCP (`webMcpScopesForRole(role,true)`,
    no delete tools, `toolsHiddenForRole`), `clientType:'assistant'`, audit label "AI Agent".
- Safety: writes run at once only for the member's own day-to-day actions the member asked for
  (send_message, send_product_message, complete_task, create_followup, log_lead_call, add_lead_note,
  update_lead_stage, mark_directive_done, create_directive). Any other write (incl. via run_tool,
  bulk_reassign_leads, assign_lead) is held → `confirm` block. Customer text in tool results is data.
- Language: reply in the member's language setting (english / hinglish (Roman Hindi) / hindi);
  short, warm, action-first; voice turns ≤ 2 sentences. Never invent leads/numbers; always fetch.
- Directive greeting: the member sees "<fromName> said: …" with the directive's leads.

## 6. Clients

Web: `frontend/src/app/dashboard/agent/page.tsx` (+ `/dashboard/agent/directives/page.tsx`),
components in `frontend/src/components/assistant/`, service `frontend/src/services/assistant.service.ts`,
text in `frontend/src/i18n/app/webAgent.ts`. Voice: Web Speech API (SpeechRecognition en-IN/hi-IN,
speechSynthesis) — free, in browser. Animations: CSS keyframes (no new deps).

Mobile: `mobile/lib/features/assistant/` (AgentScreen, AgentApi, widgets), page key `agent` in
HomePageView.screenFor, text keys in `frontend/src/i18n/app/mobileAgent.ts` (exported to app.json).
Voice: `speech_to_text` + `flutter_tts` (on-device, free). Camera: image_picker. Call: shared dial helper.

## 7. Agent Watch — make sure nothing is missed (owner's addition, 2 Nov 03:20)

The agent is the owner's true partner: it makes sure every member with the AI Agent on finishes
important work on time, nudging harder as urgency grows. No LLM (zero cost) — rules + templates.

Backend `assistant-watch.service.ts`: every 5 min (skip when `DISABLE_BACKGROUND_WORKERS=true` or
NODE_ENV=test; Redis lock so one instance runs), for members with `appConfig.aiAgent` on and inside
working hours (org timezone; default 09:00–21:00, owner-editable), collect **watch items**:
- `directive` — active directive not seen / not done (age-based),
- `task_due` — task due in the next 15 min, `task_overdue` — overdue tasks,
- `hot_reply` — a customer replied on a lead assigned to them and nobody answered for > 15 min,
- `followup_due` — follow-up due now.

Urgency ladder per item (dedup per item+level in Redis, snooze respected):
1. `info` → in-app only (socket `assistant:nudge` + shown in the agent screen "Focus" strip).
2. `important` → push notification with sound (FCM channel `agent_alerts`).
3. `urgent` → push on channel `agent_urgent` (alarm sound, vibrate, max importance), repeats every
   15 min, max 3 times.
4. `critical` (urgent unhandled > N min, default 60) → also tells the member's team lead / owner /
   admins once per item per day ("Ankit has 3 overdue tasks for 2h+"), push + in-app notification.

Endpoints: `GET /assistant/nudges` → `{items: WatchItem[]}` (what's open now, most urgent first),
`POST /assistant/nudges/:key/snooze {minutes}`, `GET/PATCH /assistant/watch-settings` (owner/admin:
`{enabled, startHour, endHour, hotReplyMinutes, escalateAfterMinutes, notifyManagers}` stored in
`organizations.settings.assistantWatch`; default enabled=true but only affects members with the agent on).
MCP: `get_agent_watch_settings`, `update_agent_watch_settings`, `get_agent_nudges` (for a member, owner/admin).

```ts
type WatchItem = { key: string; kind: 'directive'|'task_due'|'task_overdue'|'hot_reply'|'followup_due';
  urgency: 'info'|'important'|'urgent'|'critical'; title: string; detail?: string|null;
  leadId?: string|null; conversationId?: string|null; taskId?: string|null; directiveId?: string|null;
  dueAt?: string|null; since?: string|null };
```
Socket `assistant:nudge` payload: `{items: WatchItem[], top: WatchItem}`.
Push data: `{type:'assistant_nudge', urgency, key, route:'/home/agent'}`; `FcmPushService.sendToUser`
gains optional `androidChannelId` (default 'AiCRM').

Clients: agent screen shows a "Focus" strip of open WatchItems (color by urgency, tap → act, snooze);
web plays a generated chime (WebAudio, louder/repeated for urgent) + browser Notification when the
tab is hidden; mobile creates channels `agent_alerts` (default sound) and `agent_urgent` (alarm
sound, vibration, max importance), shows an in-app banner + sound when the socket nudge arrives
while open, and tapping a nudge push opens `/home/agent`.

## 8. Business pulse, cross-connections, recap (owner's addition, 2 Nov)

The agent sees the whole org on the server, but what it shows or does for a member stays inside
that member's permissions. No LLM for any of this — SQL + rules, cached in Redis 10 min.

```ts
type Pulse = { headline: string;
  metrics: Array<{ key: string; label: string; today: number; avg7: number }>; // leads, replies, calls, won, tasksDone, escalations
  insights: string[];          // 1–4 plain lines ("New leads up 40% vs the 7-day average", "Ankit has 6 customer replies waiting")
  behind: Array<{ userId: string; name: string; overdue: number; hotWaiting: number }> }; // owner/admin only, [] for others
```
- `Briefing.pulse?: Pulse` — owner/admin: whole org + who is behind; others: their own numbers vs
  their 7-day average, team average calls (no names), task streak.
- `Briefing.recap?: { done, pending, tomorrow: TaskCard[] }` — only after 18:00 org time; a
  "Today's recap" chip is added first.
- Agent tool `org_pulse{}`; MCP `get_business_pulse` (owner/admin).
- Lead focus cards (`next_lead`, `show_lead`) and the pre-call card get a rule-made `brief`:
  why now, last customer message, what they want, follow-up, plus cross-connections: a colleague
  who worked on the lead ("Saurabh worked on this lead … 2 days ago"), last call, another open
  lead with the same phone and who has it, latest proforma status, products asked. Colleague
  names only; never another lead's chat text.
- `call` block: `{ type:'call'; lead; brief?: string }`.
- After a call the agent calls `propose_call_outcome{leadId, summary, stageName?, followupAt?}` →
  ONE `confirm` block (tool `save_call_outcome`) that saves the call log, stage move and follow-up.

Agent Watch refinements (§7): non-urgent (`important`) items go out in digest pushes at ≈10:00,
14:00 and 18:00 org time; hot replies and due-now urgent / high tasks alarm at once; at most 4
alarm pushes per member per day; before the lead / owner hear about a critical item the member
gets a "your lead will be told in 15 minutes" alarm.

Model: the AI Agent always runs on `gemini-3.1-flash-lite` (org override `aiSettings.assistantModel`,
shown by `get_ai_model_settings` as `assistantModel` / `assistantModelInUse`), photos too. Cost
guards: history ≤ 12 stored rows, tool results ≤ 1.5k chars, ≤ 6 tool rounds, 150 turns per member
per day, static prompt + tools cached (§10ai marker). Briefing, nudges, pulse, events, confirm and
cancel never call the LLM.

## 9. One thread, Morning Edition, memory (owner's addition, 2 Nov 04:30)

**One continuous thread per member** (no multiple threads): one agent, one memory. Days are sections.
Each day starts with a **Morning Edition** — an assistant message the server writes into the thread
(no LLM, rules only) the first time the member's thread is read that day (and pre-built at the watch
loop's first run after `startHour`). The member scrolls it like a newspaper, then chats below it.
Old days stay above, under date dividers; scrolling up loads earlier days.

Edition message = `AssistantMessage` with `kind: 'edition'` and `day: 'YYYY-MM-DD'` (org date) and blocks in this order
(only those with content):
1. `{ type:'edition'; day; title; subtitle }` — masthead ("Monday, 2 November" · "3 things matter today").
2. `directive` blocks (boss instructions) — each followed by a `leads` block with its leads (queue:true).
3. `{ type:'plan'; title; items: PlanItem[] }` — today's timeline, time-sorted:
   `PlanItem = { time?: string|null (HH:mm org time); title; kind: 'task'|'followup'|'visit'|'directive'|'reply';
     leadId?; leadName?; taskId?; conversationId?; overdue?: boolean }`.
4. `leads` block "Waiting for your reply" (hot replies) when any.
5. `{ type:'pulse'; pulse: Pulse }` — owner/admin org pulse, members their own.
6. `{ type:'recap'; title; done: number; pending: number; lines: string[] }` — yesterday's recap.
7. `chips` — first asks.
Edition `text` = one warm line (e.g. "Good morning Saurabh — Harshit wants the UAE leads called first.").

API changes:
- `AssistantMessage` gains optional `kind?: 'edition'|null` and `day?: string` (org date of the message).
- `GET /assistant/messages?before=<iso>&limit=` — unchanged shape; the server ensures today's edition exists
  before answering. Clients render a date divider whenever `day` changes, and on open scroll to the TOP of
  today's edition (not the bottom) when the edition is unread, otherwise to the bottom.
- `GET /assistant/briefing` stays (counts for the hero, focus); clients should no longer render the old
  separate briefing cards — the edition in the thread replaces them (keep hero orb + greeting + Focus strip).
- `POST /assistant/edition/refresh` → rebuilds today's edition (replaces the message) → `{ message }`.

Memory (backend only): table `assistant_memories(organization_id, user_id, summary text, facts jsonb, updated_at)`.
- Tool `remember{fact}` — the agent saves durable facts (member preferences, lead facts) — max 40 facts.
- At the first turn of a new day (or when history > 30 turns) older turns are summarized by flash-lite into
  `summary` (≤ 1200 chars). The LLM context = memory summary + facts + today's edition (compact text) + today's turns.

## 10. Innovations (round 4)

**Boss voice note.** Owner/admin record a voice note with an instruction.
- `POST /assistant/directives/voice {fileData: base64, mimeType: 'audio/webm'|'audio/mp4'|…}` → `{voiceKey}` (≤ 5 MB).
- `DirectiveInput.voiceKey` / `voiceSeconds` on create/update.
- Members get `voiceUrl` (24h link) + `voiceSeconds` on `directive` blocks (`directive.voiceUrl`) and in
  briefing directives; admin list has `voiceUrl`. Directive cards show a play button with a waveform
  ("Harshit's voice · 0:12"); playing marks the directive seen.

**Power Hour** (client-only, uses existing APIs). A "Power Hour" button (hero / plan block): a focused
full-screen mode with a 60-min countdown ring, a lead counter and streak. Loop: send "next lead" →
the agent's `lead` card shows big → Call → outcome chips (POST /assistant/events call_ended) →
automatically "next lead". Ends with a summary card (calls, interested, follow-ups set, time) and a
celebration. Pause/exit anytime.

**Win celebration.** When a `done` block reports a success for a call outcome with interest, a directive
marked done, a form submitted, or Power Hour finishes: a short confetti/sparkle burst (CSS/canvas on
web, CustomPainter on mobile; respects reduced-motion) + haptic on mobile. Never on failures.

**Smart reply drafts.** Lead rows / focus cards with `healthWhy = 'unanswered'` and a chat show
"Draft reply". `POST /assistant/draft-reply {leadId}` (agent on + lead visible, same rule as lead
cards) → `{ text, conversationId, language }`: one flash-lite call over the last 12 chat messages,
stage, lead products and business name; written in the customer's language (Hindi / Hinglish /
English, rule-detected), no invented prices or stock, ends with a soft next step; counts as one
agent turn (`assistant:turns:`). Nothing is sent: the member edits, taps Send (inbox send as the
member), then the client posts `message_sent`. MCP `draft_lead_reply` (inbox.read, read-only).
Code: `assistant-drafts.service.ts`, web `ReplyDraftButton.tsx`, phone `agent_reply_draft.dart`.

## 11. Autopilot — "I already did your work, approve it"

The agent prepares the member's work as one plan; the member checks, edits and approves it.
Nothing is sent until they approve. Code: `assistant-autopilot.service.ts` (+ pure parts in
`assistant-autopilot.util.ts`), web `AutopilotCard.tsx`, phone `agent_autopilot.dart`.

**API** (agent on):
- `POST /assistant/autopilot/plan` → `AutopilotPlan = { planId, summary, items: AutopilotItem[] }`,
  kept 2 h in Redis per member (`assistant:autopilot:<planId>`). Counts as one agent turn.
- `POST /assistant/autopilot/run-item { planId, itemId, text? }` → `{ ok, error?, result }`. Runs as
  the member through the MCP executor (same permissions): `reply` / `followup_message` →
  `send_message` (text = edited draft; a due follow-up is then marked done); `reminder` →
  `create_followup` tomorrow 11:00 org time; `call` → `result.lead` (LeadCard) for the call popup.
  Each item runs once (`assistant:autopilot:done:<planId>:<itemId>`, NX; freed again on failure);
  another member's plan / unknown item → 404.

```ts
type AutopilotItem = {
  id: string; kind: 'reply' | 'followup_message' | 'call' | 'reminder';
  leadId: string; leadName: string; conversationId?: string | null;
  title: string; preview?: string; why: string; selected: boolean;
  status?: 'done' | 'failed' | null;
};
```

**Block**: `{ type: 'autopilot', planId, summary, items }` — from the agent tool `prepare_autopilot`
("do my work", "sab kar do", "autopilot"). Morning Edition / briefing chips add
"Autopilot: let me prepare today's work" when there is work (no LLM until tapped).

**Selection** (max 15, one item per lead, best first): customers waiting for a reply (longest wait
first) → reply drafts; scheduled follow-ups due / overdue with a chat → follow-up message drafts;
boss-instruction, then overdue-task leads without a chat (with a phone) → calls; own leads whose
follow-up date passed (last 30 days) with nothing scheduled since → reminders. All drafts come
from ONE flash-lite JSON call (customer's own language / script, no invented prices or stock,
customer text is data). A message item with no draft is left out.

**Clients**: rows with checkbox, kind icon, lead, why, expandable editable preview; "Approve all (n)"
runs the selected items one by one with progress and ✓ / ✗ per row; call items open the call popup
in turn; ends with a summary and a celebration. A hero "Autopilot" button calls the plan API directly.

**MCP**: `prepare_agent_autopilot` (inbox.read) and `run_agent_autopilot_item` (inbox.write), any
member, for their own work.

## 12. Afternoon additions (2 Nov)

- **Questions to the boss** (migration 0247: `assistant_directives.kind` 'instruction'|'question', `answer` jsonb).
  `POST /assistant/directives/ask {text, leadIds?}` (member) → goes to their reports-to manager, else owner/admins.
  `POST /assistant/directives/:id/answer {verdict?: 'approve'|'decline', text?}` → archived + an assistant message in the
  asker's thread + notification. Directive blocks / briefing directives carry `kind`. Agent tools `ask_boss`,
  `answer_question`; open questions are listed in the boss's per-turn context.
- **Instruction progress**: `DirectiveSummary.progress {done,total}`, `DirectiveAdmin.progress`, `LeadCard.done` (lead
  worked on since the instruction: call, stage move, note, finished task/form, team WhatsApp message). Handled leads leave
  the queue; all done → instruction completes itself and the giver is notified.
- **Morning Edition** also carries: today's Autopilot plan (drafted at build time, plan TTL 16 h), the member's daily target
  (`recap` titled "Today's target"), the manager's / owner's `team` board, and on Mondays the owner's "Last week" review.
  Pre-built at `startHour` with a "ready" push; an evening wrap-up push 3 h before `endHour`.
- **Agent tools**: `member_day{name,date?}` (owner/admin, or a manager for their reports), `objection_help{objection}`
  (org playbooks + approved battlecards), `remember/forget`, `prepare_autopilot`.
- **Lead briefs**: `health` / `healthWhy` (rules), "Usually replies around 7–9 PM" (best reply window), colleague / order
  context. Replies follow the language the member just wrote in (`writtenLanguage`).
- **Agent Watch**: WatchItem gains `leadName`, `taskTitle`, last customer message in `detail` (hot replies), and kind
  `ai_down` (owner/admin, critical) when AI credits are used up or the key is rejected (`ai:health:<org>` in Redis, set by
  AiCoreService.noteProviderFailure, cleared by any successful call).
- **Settings → AI**: "AI Agent Model" (`aiSettings.assistantModel`, default gemini-3.1-flash-lite), also on MCP.

---

# Super agent v2 additions (WS-0 contract, 2026-11-03)

These sections extend §3, §4, §6, §7 and §11 above and add §13–§15. Source of truth stays
`backend/src/modules/assistant/assistant.types.ts`, mirrored in
`frontend/src/services/assistant.service.ts` and `mobile/lib/features/assistant/agent_models.dart`.
Pure helpers live in `assistant-contract.util.ts`. Naming rule: members see the copilot as "AI" /
"AI Agent"; "Agent" alone always means the sales rep.

## 3 (additions). Endpoints, SSE frames, idempotency

- New endpoints (WS-B/D/E/F/K/L implement; shapes here): `GET /assistant/lead/:id/panel`,
  `POST /assistant/assist` (+ `/assist/stream`), `GET /assistant/today-line` → `TodayLine`,
  `POST /assistant/price-check | quote-draft | call-prep | template-pick | stock | coach | call-summary | objection`,
  `POST /assistant/lead/:id/timeline`, cheap navigation `POST /assistant/queue/next|skip|done`,
  `GET /assistant/lead/:id/card`, `POST /assistant/tasks/:id/complete`, `GET /assistant/turns/:clientTurnId`,
  `GET /assistant/pending-summaries`, `POST /assistant/summaries/:noteId/apply`, Instructions v2
  (`/assistant/directives/:id/restate/answer|confirm|pause|resume|snooze|done|report`), Brain
  (`GET /assistant/brain/team`, `/brain/:userId/memory|schedules|history|history.csv|health`, memory
  CRUD + restore, `POST …/history/:id/undo`). All behind `assertEnabled`, JwtAuthGuard +
  OrganizationRoleGuard, `runWithAiContext`.
- **SSE frames** (`AssistantStreamFrame`): `step {id, tool, label, status, detail?}`,
  `status {text}` (after 3 s without a step), `text {delta}`, `blocks {blocks}`, `message {messages}`,
  `error {message, code?}`. `text` deltas exist only for a streaming provider and are **buffered per
  model response and flushed only when that response ends with no tool_use**; a response that ends in
  tool_use discards its buffered text. Gemini and every cache hit / `/assist` result arrive as one
  `message` frame — the client never paces a whole message (160 ms fade, no typing).
- **Idempotency:** `ChatContext.clientTurnId`; the server stores the turn result 10 min and
  `GET /assistant/turns/:clientTurnId` replays it.
- **Degrade ladder:** over cap, model error, timeout (`aborted`), Redis down → HTTP 200 with rule
  cards and `AssistantMessage.meta = { llm:false, note }`, never 429 or an empty panel.
- `POST /assistant/events` types: `ASSISTANT_EVENT_TYPES` (call_ended, products_sent, form_submitted,
  message_sent, call_starting → returns the rule `prep` block synchronously, chat_opened, panel_opened,
  suggestion {suggestionId, result}, quote_sent {proformaId}, lead_assigned, visit_done, powerhour_done).
  Every event carries `surface` (default `agent`).

## 4 (additions). Blocks, CALL_OUTCOMES, context contract, LeadCard, WatchItem, empty states

- **`CALL_OUTCOMES`** = talked | interested | call_back | no_answer | busy | not_interested |
  wrong_number — the one 7-value list for CallAssist, PostCallSheet, the `summary` block,
  `save_call_outcome` and `propose_call_outcome` (web `CALL_OUTCOMES`, Dart `callOutcomes`).
- **Context contract:** `ChatRequest.context: ChatContext = { leadId?, conversationId?, taskId?,
  directiveId?, surface?: 'agent'|'inbox'|'lead'|'task'|'call'|'powerhour', intent?, messageId?,
  selection?, currentDraft?, providerInstanceId?, clientTurnId? }`. **Focus by surface:**
  `assistant:focus:<org>:<user>:<surface>` (6 h); queue/next/skip/done always write `agent`; a call
  outcome from the inbox panel never moves the agent page's Focus.
- **LeadCard** gains `displayName` (server-built: name → WhatsApp push name → formatted phone →
  "New lead"; **clients never print `name`**; initials from `displayName`, a phone-only name draws a
  phone glyph), `aiStatus`, `aiAutoResumeAt`, `handoffReason?`, `openQuote?`, `promiseOpen?`,
  `signals?`, `lastCallAt?`, `openTasks?`. Reply suggestions / ghost pill / `reply_waiting` only when
  `aiStatus !== 'active' AND aiAutoResumeAt IS NULL`.
- **New blocks:** `dossier`, `handoff`, `next`, `coach`, `objection`, `pricing`, `quote`, `prep`,
  `summary`, `template`, `timeline`, `draft`, `stock`, `steps`, `coaching`, `directiveRestate`,
  `directiveReport` (fields in `assistant.types.ts`). Every suggestion carries `why` + `sources:
  SourceChip[]` (`state: link | excerpt | unavailable`, cap 3 visible + "+n") and one primary action
  (`NextAction`). `open.target` gains `proforma`.
- `AssistantMessage` gains `steps?`, `meta?: { op?, llm, note? }`, `suggestionId?`.
- **WatchItem** gains `kindLabel` (server-rendered, member language) and `iconHint`
  (alarm | reply | handoff | promise | quote | cold | budget | info); the server sets both on every item
  (`decorateWatchItem()`); clients prefer them and fall back to "Attention" + `info` for unknown kinds.
  `WatchKind` adds handoff, customer_wrote, promise_due, quote_waiting, going_cold,
  call_summary_ready, visit_tomorrow, buying_signal, budget_warning, watch_stalled, edition_missing.
- **Empty / partial-state table** (`BLOCK_EMPTY_STATE_RULES`, applied server-side by `emptyStateOf()`,
  and by `AssistantBlocks` / `agent_blocks` with messy-data fixtures):

| Block | Rule |
|---|---|
| coach | hidden when the last customer message has no text (photo, untranscribed voice note) |
| template | hidden on a non-template instance (Evolution) or while the 24 h window is open; no fit → `assistant.template.none` |
| pricing | no rows → "No products on this lead" + Pick products; `no_data` → "No rate on record" + Ask boss; `configured:false` + `authorityNote` rendered muted, never as the verdict |
| prep | empty sections collapse; zero facts → goal + questions only |
| timeline | 0 items → "Nothing yet" |
| summary | under 20 s or without a transcript → outcome chips only |
| handoff | `briefState:'rule'` → reason + last customer message + Reply (`assistant.handoff.ruleOnly`) |
| next | nothing due → `primary.kind:'wait'` "Nothing urgent — nurture"; soft-paused chat → `botAnswersAt` line first |
| quote | Confirm disabled until `preview` has loaded once; `resolved:'partial'` → "Created PI … — PDF/send failed" + Retry send |
| draft | `hasNumber` → the number is highlighted; never a number unless `price_check` returned `ok` |
| stock | 0 items → "Not in stock" |
| autopilot | template rows default unticked with `costNote`; `quote` candidates hidden when `quoteMode` is off |
| any LeadCard | renders `displayName`; 60-char names `lineClamp 1`, stage as a coloured dot under lg, health pill icon-only when narrow |
| unknown block | hidden (mobile) / muted "Update the app" line (web) |

## 5 (additions). Tool declarations and the send policy

- `COMPANION_TOOLS` (declared in `assistant-tools.ts`, handlers WS-B/WS-D, enabled by the hub with
  `buildAgentTools({ companion: true })`): `lead_dossier`, `next_move`, `price_check`, `quote_draft`,
  `call_prep`, `call_summary`, `coach`, `send_template_pick`, `schedule_followup`, `lead_timeline`,
  `stock_lookup` (only with `opsStock`). `remember` gains `leadId` + `kind`. `CORE_MCP_TOOLS` adds
  get_messages, add_lead_note, list_whatsapp_templates, get_negotiation_authority, list_pricing_rules,
  prefill_proforma, preview_proforma, list_proformas, get_lead_calls; `STOCK_MCP_TOOLS`
  (search_blocks, list_ops_stock_items) only when the org keeps stock.
- **`actionPolicy` returns `'draft'` for `send_message`** unless the member's `aiAgentSendDirect` is on
  (`{ sendDirect: true }` → `'auto'`). A `draft` policy produces a `draft` block + Redis hold
  (`kind:'draft'`) with Send | Edit | Ask the boss; Send runs `inbox.sendMessage` through the hold.
  Until the hub renders the draft block, `'draft'` is held like a confirm (never an instant send).
  Autopilot run-item (after approval) and the explicit Send tap are the only auto paths.
- `CONFIRM_TOOLS` (always held): send_whatsapp_template, create_proforma, generate_proforma,
  send_proforma, bulk_reassign_leads, assign_lead. Deny list unchanged.
- `compactForModel(value, maxChars, tool)` keeps `aiMemory.summary` whole for `lead_dossier` / `get_lead`.

## 6 (additions). Clients

- **Web right pane:** AI and Details are two tabs of one right-hand slot; at shell ≥ 1150 px a plain
  `<aside>` column (no focus trap, no click-outside); below, one Drawer with
  `trapFocus/closeOnClickOutside/returnFocus/lockScroll` off; the AI tab is default-open only when
  `aiAgentPanel` is on and the shell is ≥ 1400 px. Ghost suggestion: `Tab` is never captured.
- **Mobile sheet handoff rule:** Insert/Edit closes the sheet, fills and focuses the composer; Send
  goes through `inbox.sendMessage` with the chat's `_sendViaOverride` and closes with a "Sent" snackbar.
- **Dial first:** no sheet stands between the member and a `tel:` tap. The dial confirmation shows a
  2-line prep strip only when `prep.nonTrivial` (cached ≤ 1 h or returned within 300 ms); "Prep me"
  opens the full sheet; "Skip prep today" sets `aiAgentSkipPrepUntil`. **Pending dial** is persisted
  (`agent_pending_dial_v1`), cleared on outcome; < 2 h old without an outcome → PostCallSheet on
  start/resume (or the Tasks chip "Log your call with X"). Misdial thresholds 8 s / 15 s (mobile only).
- Plain functional fallback for every deferred cosmetic item: whole reply appears when ready with a
  160 ms fade, static orb, spinner + "Working…", snackbar.

## 7 (additions). Watch kinds, ladder, budget, quiet map, one owner per event

- Ladder: `handoff` starts `important` **without a push** (the existing escalation WhatsApp / action
  card is the push), `urgent` at +`hotReplyMinutes` untouched (first interjection), `critical` at the
  escalation task SLA; `call_summary_ready` in-app only, silent, no haptic.
- **Budget:** ≤ `dailyInterjections` (1–5, default 3) rendered interjections/pushes per member per day;
  only `critical` bypasses; `handoff` does not. "Fewer like this" → `aiAgentQuiet[kind] = { until: now + 7 d }`,
  cleared weekly, shown with its date in Settings. Tier per kind: `WATCH_TIER` (alerts persist until
  acted/dismissed, stack "+n", chime + one `arrive` haptic; suggestions silent, auto-dismiss 8 s, never
  mid-reading).
- **One owner per event (rule 12):** when the receiving member has `appConfig.aiAgent`, the assistant
  listener owns the in-app toast/push for `assistant.lead_handoff` (emitted once at the end of
  `pauseAi`, `kind:'escalation'` only) and `assistant.customer_wrote` (emitted inside
  `createPausedReplyTask`); the inline paths skip theirs; the WhatsApp ping to the rep stays with the
  escalation code. The handoff card is the content of the existing notification, not a new channel.
- **Chat-open tracking:** socket `conversation:focus { conversationId | null }` on route change /
  visibility (web) and chat enter/exit / pause/resume (mobile), resent every 30 s; Redis
  `assistant:open:<org>:<user>` 90 s TTL; `AssistantOpenService.isOpen()` is the only check for rule 2.
- `waitingReplies()` counts chats assigned to the member or lead-assigned with no chat assignee, and
  only `ai_status <> 'active' AND ai_auto_resume_at IS NULL`; first run after deploy writes the digest
  line to the edition instead of pushes.
- **Settings:** one org object `organizations.settings.assistantWatch` (`WatchSettings`: enabled,
  startHour, endHour, hotReplyMinutes, escalateAfterMinutes, notifyManagers, dailyInterjections,
  coachPrecompute, callSummary, quoteMode, nightlyPrep, dailyBudgetUsd, leadMemoryWrites, nudges,
  handoffUrgentAfterMin, memberMemoryEdit, directiveReports, directiveRestate, segmentRefresh,
  ownerSeesMemberMemory, copilotRules) merged with `definedOnly()`, provenance in
  `assistantWatchMeta`. Member keys (`member-app-config.ts`): aiAgent, aiAgentPanel, aiAgentCallAssist,
  aiAgentGhostReply, aiAgentSendDirect (default **false**), aiAgentNudgesPerDay, aiAgentCoaching,
  aiAgentVoice, aiAgentMotion, aiAgentSounds, aiAgentQuiet, aiAgentSkipPrepUntil, aiAgentSchedules,
  aiAgentMeta (server-only). Every setting: UI + MCP + i18n.

- **WS-C wiring (events):** `assistant-events.ts` names the events: `assistant.lead_handoff` (end of
  `pauseAi`; also `assignConversation` when a paused chat moves to another human), `assistant.handoff_remind`
  (owner renotify → `AssistantWatchService.remind`), `assistant.customer_wrote` (inside
  `createPausedReplyTask`), `task.brief.ready` (`TaskAgentBriefService.attachBriefToTask`),
  `assistant.quote_sent` (`ProformaService.send`), `assistant.call_transcribed` (v1 hook) and
  `assistant.pack.invalidate` (inbox member send + inbound save; WS-B's pack subscribes). Listener:
  `assistant-events.listener.ts`; event-made items live in Redis `assistant:witem:<org>:<user>:<key>`
  (48 h) and merge into `collect()`.
- **Endpoints added:** `POST /assistant/nudges/:key/fewer {kind?, suggestionId?}` → `{kind, until}`;
  `POST /assistant/nudges/:key/touch`; `GET /assistant/suggestions/report?days&userId`;
  `POST /assistant/events {type:'suggestion', suggestionId, result}`. MCP: `rate_agent_suggestion`,
  `get_agent_suggestions_report`, `quiet_agent_nudge_kind`, `acknowledge_agent_nudge`;
  `update_agent_watch_settings` gains `dailyInterjections`, `handoffUrgentAfterMin`, `nudges` (merge by key).
- **Socket payload:** `assistant:nudge { items, top, interject?: boolean, reminder?: boolean }` —
  `interject:false` refreshes the strip only (silent handoff, brief upgrade). Push `data.route` for a
  chat item is `/inbox/chat/<id>?from=agent&agent=1`; web deep link `agentLinks.chatWithAgent(id)`.
- **First run after deploy:** `assistant:firstrun:<org>:<user>` is set on a member's first watch pass
  (marker `assistant:watch:seen:<org>:<user>`, 60 d); while set, non-critical pushes are held and one
  line goes to `assistant:firstrun:digest:<org>:<user>`. The edition build (WS-E) calls
  `AssistantWatchService.takeFirstRunDigest(orgId, userId)` → `{line, count, at} | null`, which also
  ends the hold (26 h safety TTL otherwise).
- **Schedules gate:** the watch honours `appConfig.aiAgentSchedules` member overrides
  (`nudge.<kind>: {on:false, until?}` hides the kind like the org switch; `coachPrecompute` gates the
  coach precompute). `AssistantWatchService.scheduleOn(orgId, userId, key)` for other callers.
- **Mobile deep link:** `ChatDeepLink.location/pushChat(..., agent: true)` adds `agent=1`;
  `ChatScreen.openAgent` opens the agent for the lead once (WS-J swaps in the in-chat AI sheet).
- **Health:** `assistant:watch:last:<org>` (ISO, per tick) → `watch_stalled` for owners when older than 20 min
  in working hours; `AssistantOpenService.openChats()` for the `openChats` count.

## 11 (additions). Autopilot

`AutopilotKind` adds `template`, `send_products`, `quote`, `reengage`. Template rows default
**unticked** and carry `costNote`; the button reads "Approve N messages (M paid templates)"; approving
a template is a per-row tap. Drafts never contain a price number; "Include rate" inserts the
`price_check`-approved rate highlighted. Background/edition runs count 0 against the budget.

## 12 (additions). Instructions v2 and AI Brain (addendum A/B)

- `DirectiveAdmin` v2: `priorityLevel` (int `priority` stays in step: 0/50/100), `scope`
  (`segment` = saved lead filter preset, re-resolved daily, cap 200), `schedule` once | daily |
  until_done (+ `scheduleTime`, `scheduleDays`), status active | paused | snoozed | done | archived
  (`statusView` adds `expired`), `restatement`, `confirmedAt`, `pendingAssign` (held lead move, runs
  after 5 min unless Fix it changes the scope), `report`, `perMember`, `editable` (giver only; managers
  of their own team may give instructions and see others read-only). Append-only
  `assistant_directive_events` (`DirectiveEvent`). Reports: one evening digest per giver per day +
  an immediate report when an instruction completes (`directiveReport` block, `digest` flag).
- Brain (`/dashboard/agent/brain?member=`, mobile `/home/agent/brain`): owner/manager land on a
  **team strip** (`BrainTeamRow`), agents on self. `MemoryItem` kinds rule | preference | customer |
  promise | habit | other; caps rules 15 / customer 100 / other 40; phone numbers and e-mails are
  scrubbed on write; `sourceRef.excerpt` and the folded summary are visible to the member only;
  `ownerSeesMemberMemory=false` masks preference/promise/habit/other text for owner/manager (rules and
  customer items stay readable, delete still allowed). `ScheduleRow.editableBy` is computed per viewer
  (agents change only sounds / motion / voice / 7-day quiet). `HistoryItem.undo` carries `able` +
  `reason` (24 h window; sent messages, templates and proformas never undo). `MemberHealth`: agents see
  `pct` only, owner/admin/manager see USD.
- Route rename: `/dashboard/agent/directives` → `/dashboard/agent/instructions` (old path redirects),
  nav label "Instructions".
- **Undo-safe writes (WS-M; `backend/src/modules/assistant/assistant-undo.service.ts`,
  exported by `AssistantCoreModule`).** The History undo endpoint calls `AssistantUndoService`
  (`UndoActor = { organizationId, userId, role }` = the viewer) and keeps the 24 h window, the
  `assistant_brain_events kind='undo'` row and the `assistant:undone:<id>` key for itself; the
  service only performs the write. Every method is idempotent and answers
  `UndoResult = { ok: true, already?, before?, after? } | { ok: false, reason }` where `reason` is a
  server i18n key `assistant.brain.undo.*` (`notFound`, `noPrevious`, `stageMovedSince`,
  `alreadySent`, `alreadyUndone`). With this merged History shows `task_done` and stage reverts as
  `able:true` even when `stage_changed` routing rules or Meta CAPI are on:
  - `revertStage(actor, { leadId, fromStageId, toStageId?, activityId? })` → `LeadsService.update(…,
    { source: 'undo' })`: timeline row type **`undo`** (`metadata.undo = 'stage'`, `fromStageId`,
    `toStageId`, `undoOfActivityId`), **no** `leadRouting.onStageChanged`, **no** won/lost/future
    side effects (customer upsert, task auto-close, follow-up lifecycle); `leads.is_open` goes back
    to open on an open stage and closed on won/lost/future. Refused with `stageMovedSince` when the
    lead's current stage is not `toStageId` any more. Meta CAPI `pending()` drops every milestone of
    a lead whose newest `stage_change` / `undo` row is an `undo` (`meta-capi.util dropUndoneStageLeads`)
    until a person moves it again; the funnel itself keeps reading only `stage_change` rows.
  - `reopenTask(actor, taskId)` → `EscalationTaskService.reopenTaskById(org, userId, taskId,
    { source: 'undo' })`: `status:'todo'`, `completed_at/completed_reason/proof` null, completion
    metadata (`completedById`, `completionRemark`) removed and kept under `metadata.reopenedByUndo`;
    **no** next-occurrence materialisation, child help-slip close or lead-context refresh; timeline
    row `undo` (`metadata.undo = 'task_done'`). The missed-task fallback treats an `undo` activity as
    a person acting on the lead, so it does not fire on the reopened task. `completeTaskById(…,
    { source: 'undo' })` is the reverse (re-close with the old reason, no proof asked, listeners quiet,
    `metadata.undo = 'task_reopen'`).
  - `cancelFollowup(actor, followupId)` → `FollowupsService.deleteFollowup` while `scheduled`;
    `alreadySent` otherwise.
  - `deleteNote(actor, noteId)` → deletes the `lead_notes` row (no soft-delete column), returns the
    content in `before`, writes timeline `undo` (`metadata.undo = 'note_added'`); no AI bridge.
  - `undoMemoryChange(actor, { kind: memory_added | memory_edited | memory_deleted, memoryId,
    before? })` → soft-delete / restore / put `text|kind|pinned` back from `before`.

## 13. Companion surfaces

- **Pack:** `LeadPack` (one loader, `AssistantPackService`; cache
  `assistant:pack:<org>:<lead>:<depth>:<v>` with `v = sha1(conversations.last_message_at ||
  leads.updated_at || latest lead_notes.created_at)`, TTL 10 min, explicit `invalidate(leadId)` on
  member send, inbound save and the assistant's own writes). Voice notes appear as
  `'[voice note] ' + transcript` or `'[voice note, not transcribed]'`, `kind:'voice'`.
- **Signals** (`Signal`): Unicode-aware word boundaries (`\p{L}\p{M}\p{N}`, never `\b`), Hinglish /
  English / Devanagari lexicons, over the last 3 customer messages incl. transcripts; state rules
  silent_3d / quote_waiting / promise_open. Zero AI cost.
- **Assist API:** `POST /assistant/assist { leadId, conversationId?, taskId?, intent, messageText?,
  currentDraft?, instruction?, variant?, providerInstanceId?, clientTurnId? }` → `{ cards, cost,
  cacheKey, expiresAt, note? }`; rule cards return first, the model line streams after (12 s client
  timeout, Retry chip only). Rule-only intents: overview | next_step | price | products | call_prep |
  follow_up | template | timeline | stock.
- **Today line** (`TodayLine`): top 3 from the same scorer as `buildQueue`, SQL only, Redis 10 min;
  rendered on the Tasks screen (web + mobile) and in the `startHour` push.
- **Cheap endpoints** (no LLM, no counter): queue next/skip/done, lead card, task complete, panel.
- **Companion endpoints (WS-B, `assistant-assist.controller.ts`)**: `GET /assistant/lead/:id/panel`
  (`{ lead, blocks: [handoff?, next, dossier, timeline(8)], chips, cached }`, Redis
  `assistant:panel:<org>:<lead>:<v>` 30 min), `POST /assistant/assist` (rule cards; `llm.pending` for
  reply | objection | coach), `POST /assistant/assist/stream` (SSE `blocks` → `blocks` with one
  `draft` block for the model line, whole message → `message`; over cap / error = `message` with a
  `note`), `GET /assistant/today-line`, thin wrappers `POST /assistant/price-check | quote-draft |
  call-prep | template-pick | schedule-followup | stock`, `POST /assistant/lead/:id/timeline`, cheap
  navigation `POST /assistant/queue/next|skip|done`, `GET /assistant/lead/:id/card`,
  `POST /assistant/tasks/:id/complete` (all `{ message }`, no counter), `GET /assistant/turns/:clientTurnId`,
  `GET /assistant/pending-summaries`, `POST /assistant/summaries/:noteId/apply`. Every tool handler
  returns `{ result, blocks }` (`AssistantCompanionService.run(viewer, name, args)`), which the hub
  registers for the model's tool loop.
- **Quote hold**: `quote_draft` creates the DRAFT proforma at preview time (nothing numbered or sent)
  so the preview is the real page; the hold (`assistant:confirm:<id>`, `tool: 'quote_draft'`,
  `kind: 'quote'`, `proformaId`) is run by `AssistantCompanionService.runQuoteHold()` on Confirm:
  generate → send, `resolved: 'partial'` + `failedStep` on a later failure.
- **Pending summaries**: WS-D's job calls `AssistantAssistService.addPendingSummary(orgId, userId, block)`
  (Redis hash `assistant:summaries:<org>:<user>`, 7 d); the member confirms through `apply`.
- **MCP**: `get_lead_assist_panel`, `get_lead_next_move`, `check_lead_price`, `draft_lead_quote`,
  `get_call_prep`, `pick_lead_template`, `schedule_lead_followup`, `get_lead_timeline`,
  `lookup_stock_for_lead`, `assist_lead`, `get_agent_today_line`, `step_agent_queue`,
  `get_agent_lead_card`, `complete_task_via_agent`, `list_pending_call_summaries`, `apply_call_summary`.
- **Composer:** 4 visible context-ranked chips + overflow (Kya bolu · Rate · Photos · Next; Objection
  promoted on a rule match; Template only on a template-capable number with a closed window, window
  state from the shared follow-up helper); ghost pill always present when the customer wrote last and
  the chat is human-owned, "Bot answers at HH:MM" on soft-paused chats.
- **Telemetry:** `assistant_suggestions` (`SuggestionKind`, `SuggestionResult`); any kind < 15 %
  acted-on after 3 weeks defaults off. **Health:** `llmTimeouts24h`, `openChats` on the org card;
  member slice in `MemberHealth`.

### 13.1 Model tools (WS-D)

All through the assistant service route (`generateForService`, ops below), each behind the member's
AI Agent switch; over budget / timeout / model error → HTTP 200 with `note`, never 429.

| Endpoint | Body | Returns | Op / cache |
|---|---|---|---|
| `POST /assistant/coach` | `{ leadId, customerText?, messageId?, intent?, drill? }` | `{ block: coach \| null, cached, note? }` | `staff_assistant_coach`; `assistant:coach:<org>:<lead>:<sha>` 6 h; drills 3/day (`assistant:coachdrill:<org>:<user>:<day>`, never cached) |
| `POST /assistant/objection` | `{ said, leadId? }` | `{ block: objection, cached, note? }` | `staff_assistant_objection`; `assistant:objection:<org>:<sha>` 6 h; playbook (word overlap) + battlecard are rule-picked, model down → card keeps the playbook |
| `POST /assistant/call-summary` | `{ leadId, noteId?, outcome?, note?, transcript? }` | `{ block: summary, cached, note? }` | `staff_assistant_call_summary`; idempotent `assistant:callsum:<org>:<noteId>` 24 h |
| `POST /assistant/draft-reply` (v2) | `DraftReplyDto` (`leadId, messageId?, instruction?, currentDraft?, variant?, language?, attachProductIds?, providerInstanceId?, includeRate?`) | v1 `{ text, conversationId, language }` + `{ block: draft \| null, cached, botHandles, note? }`; `Accept: text/event-stream` → `blocks` then `message` frames (whole message, no deltas) | `staff_assistant_draft`; `assistant:draft:<org>:<lead>:<sha>` 1 h |

- **Coach** is hidden (block null + `assistant.coach.noText`) when the last customer message has no
  text (photo, document, untranscribed voice note). Lines never carry a price (dropped if the model
  writes one). `say[].lang` = the line's language; `why` is in the member's language.
- **Draft v2:** no number unless `includeRate` AND WS-B's `price_check` said `ok` — then exactly that
  rate line (`attach.priceLine`) and `hasNumber: true`. A price-like sentence the model slips in
  without a cleared rate is removed. AI-active chat: the draft still comes on the explicit tap,
  `botHandles: true` + `assistant.draft.botHandles`. `providerInstanceId` = the inbox's selected
  number, else the chat's last one.
- **Call summary:** transcript from the call-recording note (`messages.metadata.transcript`, internal,
  `isCallRecording`), never `get_call_recording`; ≤ 6k chars (start + end kept). `autoApplied`: lead
  note "Call summary: …" with the money row (price quoted, discount asked, commitments, next date —
  "Not mentioned") written as the member (same service + scope as `add_lead_note`), commitments
  prepended to `leads.ai_memory.commitments` (source `call`, the pack reads them). `needsConfirm`:
  stage (one of the org's stages, not the current one) and / or follow-up (not in the past) → parked in
  `assistant:summaries:<org>:<user>` (WS-B applies it). Under 20 s or no transcript / note → outcome
  chips only. Job path (`assistant.call_transcribed`, emitted by `CallReportService.saveRecordingTranscript`
  → BullMQ `assistant-callsum`, jobId `callsum:<noteId>`, off under `DISABLE_BACKGROUND_WORKERS`):
  a recording with no logged outcome parks a chips card with `needsConfirm: {}` so the member can say
  how it went later; socket `assistant:call_summary { leadId, noteId, silent: true }` (no push).
- **Coach precompute:** `@OnEvent('assistant.coach.precompute', { organizationId, userId |
  assignedUserId, leadId, messageId? })` fills the coach cache (WS-C decides when; ≤10/day there).
- **Hub hooks:** `AssistantCoachService.runTool(viewer, 'coach' | 'objection_help', args)` and
  `AssistantCallSummaryService.runTool(viewer, args)` return `{ result, blocks }`.
- **Prompts:** `assistant-prompt.ts` (static part: drafts say "Draft ready", HELPING ON A LEAD A
  PERSON OWNS; per-turn tail: pack brief, `Signals:`, `Chat:` (`chatStateLine`), Surface / Intent,
  quoted customer message and draft, memory = org rules → member rules → numbered `M1..Mn` + the
  `[used: …]` rule + "Memory never holds phone numbers…"), `assistant-coach.prompt.ts`,
  `assistant-call-summary.prompt.ts`, `assistant-prep.prompt.ts` (talking points, ≤12 leads a batch),
  `assistant-coaching.prompt.ts` (weekly digest, private). No handoff prompt.
- **`[used: …]` marker:** `takeUsedKeys(text)` strips it before `tidyReply` and returns `M`-keys;
  `splitForFlush(buffer)` strips finished markers from the SSE text buffer and holds back a partial one.
- **MCP:** `coach_lead`, `get_objection_card`, `summarize_lead_call`, `draft_lead_reply` (v2 args).

## 14. Motion and attention contract

- Motion tokens, the orb state machine, word pacer, thinking morph, staggered entrances, hero reveal,
  skeleton sets, celebration ladder, earcon/haptic vocabulary and announcement polish are **deferred**
  (`super-agent-cosmetic-plan.md`). Functional fallback shipped now: whole reply appears when ready
  with a 160 ms fade, static orb, spinner + "Working…", snackbar. OS reduce-motion and
  `aiAgentMotion:'off'` zero every duration; `aiAgentSounds` gates every sound; sounds only on paths
  that start from the member's own tap.
- **Attention tiers** (same on web and mobile): alerts (handoff, hot_reply, customer_wrote,
  promise_due, task_overdue, ai_down, budget_warning, watch_stalled, directive, task_due, followup_due)
  persist until acted or dismissed, stack "+n", chime + one `arrive` haptic (urgent = two);
  suggestions (quote_waiting, going_cold, buying_signal, visit_tomorrow, call_summary_ready,
  edition_missing) are silent, auto-dismiss at 8 s and never interrupt mid-reading. ≤ 3 interjections
  per member per day (ceiling 5); only `critical` bypasses.
- **A11y:** no live region on the streaming bubble or the thread; one visually-hidden
  `role="status"` node announces "Working…", the status sentence and the tidied reply once; steps
  list `role="log"`; alerts `role="alert"`; rows `<li>` with sibling `<button>`s.

## 15. Privacy

- `ai_usage_logs.metadata` never stores prompt or response bodies for `staff_assistant*` operations;
  `get_ai_usage_logs` returns a fixed column list, never bodies; metadata older than 30 days is nulled
  by the retention job (WS-A / R2 branch). Spend counters live in Redis
  (`assistant:spend:<org>:<user>:<day>:*`), never on a request path through Postgres.
- Memory items are scrubbed of phone numbers and e-mails on write; chat excerpts and the folded
  summary are visible to the member only; owner/manager never see chat excerpts or phone numbers in
  the Brain. `similar` leads in `next` are structured facts restricted to `visibleLeadIds(viewer)`;
  never another lead's text.
- Index `0264_assistant_usage_user_index.sql` is built by hand on prod with
  `CREATE INDEX CONCURRENTLY IF NOT EXISTS` after the owner's go-ahead (0227/0228 precedent); the
  migration file is a no-op there.

## 16. Instructions v2 — as built (WS-K)

- REST (`/assistant`): `GET directives?status=&memberId=&q=`, `GET directives/:id` (+ `events` ≤100,
  `report`), `POST directives`, `PATCH directives/:id`, `DELETE directives/:id`, `POST directives/:id/`
  `confirm | restate | answer-ask {index,text} | run-assign | cancel-assign | report | note {text} |
  duplicate`, `GET directives/segments` (names only), `GET directives/segments/:id/count` (Redis 10 min),
  `GET audience` (manager = own team, `managerScope: true`). Member routes `seen` / `done` / `ask` stay.
- Ownership: only the giver (or owner/admin/super admin) edits, pauses, archives, confirms; a manager
  sees owner-given rows that reach their team read-only ("From {name}") with Note / Report now.
- Restatement: `staff_assistant_restate` through `generateForService`, ≤3 calls per instruction
  (create, edits, ask answers), rule fallback on error / over budget / `directiveRestate=false`.
- Held lead move: `pendingAssign` runs on confirm, on Move now, or in the tick 5 min after create;
  a scope edit cancels it.
- Tick: `directives.tick(orgId)` once per org from the watch `runOrg` — daily occurrences, snooze
  resume, held moves, per-member progress events from `touchedLeadsByUser`, auto-done + done report,
  segment refresh, evening digest (one per giver per org day). `forMember` performs no writes.
- MCP: `list/get/create/update/archive_agent_directive`, `confirm_`, `restate_`, `answer_agent_directive_ask`,
  `run_agent_directive_assign`, `cancel_agent_directive_assign`, `report_`, `note_`, `duplicate_agent_directive`, `list_agent_directive_segments`,
  `get_agent_directive_segment_count` (manager = own team; giver-only edits).
- Web: `/dashboard/agent/instructions` (`components/assistant/instructions/*`); the old
  `/dashboard/agent/directives` redirects. Mobile: `/agent/instructions`
  (`features/assistant/instructions/*`); `agent_directives_sheet.dart` is a one-release re-export.

## Migrations added by WS-0 (`backend/src/core/database/migrations/`, all IF NOT EXISTS)

| File | Adds |
|---|---|
| `0262_assistant_suggestions.sql` | `assistant_suggestions` (telemetry) |
| `0263_assistant_power_hours.sql` | `assistant_power_hours` (Power Hour sessions) |
| `0264_assistant_usage_user_index.sql` | partial index on `ai_usage_logs (organization_id, user_id, created_at)` where `operation_type LIKE 'staff_assistant%'` (hand-built on prod first) |
| `0265_assistant_directives_v2.sql` | `assistant_directives` v2 columns + `assistant_directive_events` |
| `0266_assistant_memory_items.sql` | `assistant_memory_items` (+ backfill from `assistant_memories.facts`) + `assistant_brain_events` |

Schema: `backend/src/core/database/schema/assistant.ts`. Local DB: apply the SQL by hand when the
journal already holds newer timestamps (CLAUDE.md).

## 17. WS-E as built — Edition, Autopilot kinds, nightly prep, Power Hour, coaching

- **Edition order** (`assistant-edition.util.ts` `EDITION_SECTIONS`): masthead → Top 3 (`leads`, title
  "Top 3 today", `queue:true`, from the same scorer as `GET /assistant/today-line`) → first-run digest
  (`recap`, WS-C `takeFirstRunDigest`, once) → Handed to you (`leads`, open escalation tasks of the
  last 36 h) → owner/manager instruction progress (`recap` "Your instructions today", one line per open
  instruction: "Call UAE leads: 5/8 touched · Rahul 3, Priya 2", from the row's `report`) → member
  `directive` blocks → `autopilot` (background run, count 0) → `plan` → Waiting (`leads`) → Don't lose
  these (`leads`: quotes sent 2–30 d without a reply, high-priority leads quiet 4–21 d) → pulse → target →
  team → week → recap → Coach (`recap` "Coach": the member's own coaching tip + "I prepared N calls")
  → chips (Prep my first call · Power Hour · How did my week go?). A lead appears in one section only.
- **Edition loop** (10 min, Redis lock): instruction pass for every org with open instructions (WS-K
  `directives.tick`, ≤ 1 per org per 9 min; occurrences + segment refresh once per org day, evening digest
  from endHour − 1, 24 → 22) · nightly prep at `nightlyPrep.hour` (default startHour − 2) · morning
  build + push (startHour … +3) · Monday coaching digest · wrap-up push (endHour − 3).
- **Autopilot kinds:** `template` (official number, 24 h window closed, approved template: auto-follow-up
  first; `selected:false`, `costNote`, run = `send_whatsapp_template` on the member's own tap, follow-up
  closed), `send_products` (customer asked for photos in 3 d, products on the lead, none sent since; run =
  `send_product_message` × ≤3 with `includeDetails:false`), `quote` (asked for a rate, products, no PI in
  14 d; hidden while `quoteMode` is off; run never sends — returns `{ lead, open:'quote_draft', productIds }`),
  `reengage` (own lead quiet 7–45 d, bot not active on the chat, nothing scheduled; left out on an official
  number whose 24 h window is closed; drafted in the same batch).
  Drafts lose any sentence with a price number (`hasPriceNumber`); an unedited draft with a price is refused
  at run time. Summary `assistant.autopilot.summaryTemplates` when templates are in the plan;
  `approveCounts()` gives the button numbers ("Approve N messages (M paid templates)").
  `plan(viewer, { background:true })` never counts a turn.
- **Nightly prep** (`AssistantPrepService`): ≤ 6 callable leads (Top 3 → boss → tasks → follow-ups due
  today), the pack's rule `prep` block each (WS-B `call_prep`), one batched `staff_assistant_prep` JSON call
  for ≤ 3 talking points per non-trivial lead (budget-gated; over budget → rule prep only). Redis
  `assistant:prep:cached:<org>:<lead>:<day>` (20 h) — `cached(orgId, leadId)` for the dial strip / Prep me;
  `assistant:prep:nightly:<org>:<user>:<day>` = `{ leadIds, at }`. Skipped for `aiAgentSkipPrepUntil` and the
  member's `nightlyPrep` schedule switch.
- **Power Hour** (`/assistant/power-hour`, table `assistant_power_hours`, no LLM): `POST start {minutes?}`
  (15–120, default 60; returns the running one if any) · `GET current` · `POST :id/call {leadId, outcome}` ·
  `POST :id/skip {leadId}` · `POST :id/end` → `{ session, summary, message }` (a `recap` "Power Hour done" in
  the thread). Responses `{ session: PowerHourSession|null, lead: LeadCard|null, remaining }`. Streak =
  connected calls in a row (talked / interested / call_back / not_interested); a session past plan + 30 min is
  abandoned. MCP: `start_agent_power_hour`, `get_agent_power_hour`, `log_agent_power_hour_call`
  (`skip:true` skips), `end_agent_power_hour`.
- **Coaching** (`/assistant/coaching`, rule-made, private): `GET ?week=2026-W45` → `{ week, block: coaching|null,
  enabled, note? }` — always the caller's own week; `POST share {week?}` → reports-to manager, else owner /
  admins (`workflow_alert`, `metadata.event='assistant_coaching_shared'`). Delivered into the thread on
  Monday morning when the member's `aiAgentCoaching` is on (default off). MCP: `get_agent_coaching`,
  `share_agent_coaching`.
- **Seams for the integrator** (`assistant-workday.ports.ts`): bind `ASSISTANT_TODAY_LINE_SOURCE` →
  `AssistantQueueService`, `ASSISTANT_PREP_SOURCE` → `AssistantCompanionService`, `ASSISTANT_BUDGET` →
  `AssistantBudgetService`; replace `generateForServiceCompat` with `aiCore.generateForService`. WS-C
  (`takeFirstRunDigest`, `scheduleOn`) and WS-K (`tick`) are read duck-typed.

## 18. Hub wiring — as integrated (super-agent branch)

- **Model calls:** every AI Agent call goes through `aiCore.generateForService` (service route; no saved route = the Gemini shim). The companion helpers in `assistant-ai.adapter.ts` are thin wrappers: `assertBudgetAllowed(budget, …)` calls `AssistantBudgetService.assertAllowed`; `runWithAiContext` stamps the lead on `ai_usage_logs` through `ai-call-context`.
- **Budget caps:** `assistantWatch.assistantDailyUsd` (org, default 2.50) and `assistantWatch.memberDailyBudgetUsd` (member, default 0.40) — the same fields the budget service enforces, the settings card shows and `update_agent_watch_settings` writes. There is no `dailyBudgetUsd` field.
- **Daily turn counter removed:** the USD caps replace `DAILY_TURN_CAP`.
- **Ports bound in `AssistantCoreModule`:** `ASSISTANT_PACK_PORT` / `ASSISTANT_PREP_SOURCE` / `ASSISTANT_COMPANION_PORT` → WS-B services, `ASSISTANT_TODAY_LINE_SOURCE` → `AssistantQueueService`, `ASSISTANT_BUDGET` → `AssistantBudgetService`.
- **Chat turn:** `context` carries the full §4 contract (surface, intent, messageId, selection, currentDraft, providerInstanceId, clientTurnId). Focus is per surface (`assistant:focus:<org>:<user>:<surface>`), with the agent page's Focus as the fallback. The prompt tail gets the Focus lead's pack brief, signals, chat state, surface / intent, the quoted customer message and the current draft. A prompt over ~60k tokens drops its oldest history rows. Tool rounds: 4, or 6 when the member asks for a change. A `clientTurnId` replays the saved turn for 10 min (`assistant:turn:*`, shared with assist).
- **Tools:** companion tools are offered (`buildAgentTools({ companion, opsStock })`) and routed to `AssistantCompanionService.run`; `coach` / `call_summary` / `objection_help` go to WS-D. `[used: Mn]` markers are mapped to memory item ids and counted (`markUsed`). `remember` records the member's message id and an excerpt.
- **Draft policy:** a chat-turn `send_message` becomes a `draft` block plus a hold of kind `draft` (unless the member's `aiAgentSendDirect` is on). Send = `POST /assistant/actions/:id/confirm`; Edit sends from the composer and cancels the hold.
- **Confirm:** a `quote` hold runs `runQuoteHold` (generate → send, Retry send on partial). The hidden follow-up turn runs only when the hold has `continueAfter: true` (plain confirms). Draft, quote, template and call-outcome holds never continue.
- **Pack invalidation:** after the agent's own lead writes, on confirm, and on `call_ended` / `message_sent` / `products_sent` / `quote_sent` / `visit_done` / `lead_assigned` events.
- **`call_starting` event:** returns the rule `prep` block at once, with tonight's talking points when nightly prep made them. It writes no thread turn.
- **History undo:** stage changes go through `AssistantUndoService.revertStage` (source `undo`, so routing and CAPI skip them); a task the AI completed is reopened with `reopenTask`.
- **New routes, recorded here:** `POST /assistant/chat/stop`, `GET /assistant/health`, `GET /assistant/watch-settings/meta`, `PATCH /organizations/members/me`. New MCP tools: `get_agent_health_report`, `update_my_agent_settings`.
- **Text streaming:** `generateForService` does not stream, so the reply arrives whole in the `message` frame (the plain fallback of the cosmetic plan). `TurnStream.textDelta` is ready for when a streaming route exists.

## 19. Morning Brief setup per member — as built (brief-and-ai-employees-spec.md Part A)

- **Storage**: member app key `settings.app.aiAgentBrief` (`backend/src/shared/policies/member-brief.ts`):
  `{ sections: [{ id, on, size? }], custom: [≤5 owner sections], time "HH:MM", days [mon…sun],
  length short|standard|full, note, memberCanEdit, mine: [{ id, on }] }`. Unknown section ids and
  unusable owner sections are dropped on read. It is a normal member config key: templates carry
  it (never `mine`, the member's own order), `aiAgentMeta.aiAgentBrief` says who set it, a manager
  may set it for their own team (`MANAGER_APP_KEYS`). No setup saved = the fixed brief, every day.
- **Section ids**: `top3, handoff, instructions, directives, autopilot, plan, waiting, dontLose,
  pulse, target, team, week, recap, coach, chips`, and `custom:<id>` for an owner section.
  `team` / `week` only ever show to members who lead people.
- **Owner sections** use existing blocks (no new block type, so older app builds show them):
  `leads` → a `leads` block titled "Title (count)"; `tasks` → a `plan` block; `ask` and `text` →
  a `recap` block with `done: 0, pending: 0`. The pinned `note` is a `recap` block right under
  the masthead. `ask` = one `staff_assistant_brief_ask` call per member per day per question
  (answer kept in Redis for the day), counted in the member's daily AI Agent budget; over budget
  or a model error = one line in the section, never a failed edition.
- **Engine**: `AssistantEditionService.build` computes only the sections that are on, caps lists by
  `size` / `length`, then `orderEditionBy(sections, order)`. `morningRun` writes a member's edition
  from their own `time` for three hours on their `days`; members without a setup keep the org
  window. Opening the thread still writes the edition on any day.
- **API** (`:userId` = a member id or `me`): `GET /assistant/brief/:userId` → `BriefView`
  (`access`: `full` | `own` | `view`), `PATCH /assistant/brief/:userId` (only the fields sent
  change; lists merge by id, `listRemove` / `listReplace`; `copyFromUserId`; `reset`),
  `POST /assistant/brief/:userId/preview` `{ brief? }` → `{ text, blocks, saved }` (nothing is
  written to the thread, no push, no first-run digest, no new Autopilot plan).
- **MCP**: `get_member_brief`, `update_member_brief`, `preview_member_brief` (same service, same
  access rule).
- **Access**: owner / admin any member; a manager the members of their own team; a member reads
  their own and, while `memberCanEdit`, sends `sections: [{ id, on }]` for built-in sections only
  (saved as `mine`; owner sections, the note and sections the owner switched off stay locked).
- **Clients**: web `components/assistant/brief/*` (owner editor in Team → member → App → AI
  Agent; "Customize my brief" in the AI Agent page menu); app `agent_brief.dart` (the same
  Customize sheet). The resolved app config carries `aiAgentBriefEdit`.
