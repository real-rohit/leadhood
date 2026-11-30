# AI Agent — owner guide

The AI Agent is a co-pilot inside VentaIQ for each member (web + Android app). It greets the member
with a ready-made **Morning Edition**, works their leads one by one, calls, messages, shares products,
reads paper slips into forms, and nudges them until the important work is done. Owners and admins give
it instructions for the team.

## Switch it on (off by default)

Settings → Team & Roles → open a member → **App** tab → **AI Agent** switch. Only owner/admin can change it.
When it is on, the phone app opens on the AI Agent screen and the web sidebar shows **AI Agent** at the top.
Until at least one member has it on, nobody (owner included) sees the module. After that, owner/admin can open
**AI Agent instructions** (web sidebar / Settings, phone side menu) even with their own agent off.

## What a member sees

1. **Morning Edition** — written the first time they open the thread each day (no AI cost):
   the boss's instructions (with a play button if the owner recorded a voice note), today's plan as a
   timeline, customers waiting for a reply, their day's pulse, and yesterday's recap. Owners also get
   the business pulse and a **Team yesterday** board.
2. **One continuous chat** below it. Earlier days stay above under date dividers. The agent remembers
   facts across days (memory summary + saved facts) without the cost growing.
3. **Focus strip** — Agent Watch items (instructions not done, tasks due/overdue, hot replies,
   follow-ups due), coloured by urgency.

Things to say (text or voice; English / Hinglish / Hindi):
- "Start my leads one by one" / "next" — boss leads first, then overdue and today's work, then smart
  picks (follow-up date passed, new uncalled leads, important leads gone quiet), each with a "why now".
- "Call him" — opens the call popup with a pre-call card. Tap an outcome after the call: it is saved
  at once; no answer / busy / call back also set a follow-up for tomorrow 11:00.
- "Tell him on WhatsApp to come to the showroom tomorrow at 11" — the agent writes and sends it.
- "Send white marble designs" — product picker opens with the best matches preselected.
- "Fill packing entry from a slip" — camera opens; the photo is read into the form (rows included);
  the member checks and submits.
- **Power Hour** — a 60-minute focused calling mode with a countdown, streak and summary.

## What the owner can do

- In chat: "Give the UAE leads to Ankit and tell him I said to call them today" → the agent finds the
  leads, moves them to Ankit and sends him the instruction.
- **Give instructions** screen: text, optional voice note, everyone / members / teams / roles, leads
  (with "also give these leads to him"), expiry. See who saw it and who finished.
- **Agent Watch settings** (instructions page): working hours, minutes before a hot reply counts,
  minutes before escalating to the team lead / owner, notify managers on/off.
- All of this is also on MCP: list/create/update/archive_agent_directive, get/update_agent_watch_settings,
  get_agent_nudges, get_business_pulse.

## Added on 2 Nov (afternoon)

- **Autopilot** — "sab kaam kar do" or the Autopilot button: the agent drafts the day's work (replies to waiting
  customers in their own language, follow-up messages, a call list, reminders) in one card. Tick / edit, then
  **Approve all** runs it live. The Morning Edition already carries today's plan, drafted before the member opens the app.
- **Live thinking** — while the agent works you see each step ("Finding leads… ✓ 2 found → Writing…").
- **Instructions are missions** — each instruction tracks its leads ("4 of 12 done"); handled leads drop out of the
  one-by-one queue; when every lead is done it completes itself and the owner is told.
- **Ask the boss** — a member says "boss se pucho, Sharma ji 5% discount maang rahe hain"; the owner (or the member's
  manager) gets a question card with Approve / Decline / Reply (or answers in chat: "bol do 5% chalega"), and the
  answer lands in the member's chat.
- **Live companion** — on the agent screen, when a customer replies or a task falls due, the agent speaks up in the
  chat with Draft reply / Call / Open chat.
- **Smart reply drafts**, **"Ask AI Agent" buttons** on chats / leads / tasks, **Hot / At risk / Cold** tags,
  **best time to reach** ("Usually replies around 7–9 PM"), **call outcomes saved in one tap**.
- **Owner extras** — Monday week review in the Morning Edition, evening wrap-up push for members,
  **AI Agent impact** page (adoption, actions, cost, before vs after), AI Agent model choice in Settings → AI.

## Cost

Runs on **gemini-3.1-flash-lite**: ~$0.002–0.004 per chat turn (prompt cached). Morning Edition,
briefing, Agent Watch, team board, pulse and button actions use no AI at all. Max 150 chat turns per
member per day. An org can set `aiSettings.assistantModel` to use another model.

## Voice

Free and on-device: Chrome's speech recognition + speech synthesis on web; Android's speech recognizer
and TTS in the app (Hindi works best when the phone's Google speech/TTS Hindi pack is installed).

## Settings (one place)

- **Org:** Settings → AI → **AI Agent settings** (`/dashboard/settings/organization/ai-agent`, owner/admin). Every
  field lives in one object, `organizations.settings.assistantWatch`: AI Watch hours and timings, interjections per
  day (1–5, default 3), per-kind nudges, coach while a chat is open, call summaries, quote mode (default "draft and
  send after confirm"), nightly prep (default two hours before the start hour), budget per member per day ($0.40),
  customer memories as lead notes (off), members may edit their memory (on), owner/managers read member memory (on),
  instruction reports / restatement / segment refresh (on), and **Rules for every member's AI** (≤10 × 240 chars).
  Saves change only the fields sent; each change records who made it (`assistantWatchMeta`, shown as "Set by …")
  and a History row in AI Brain. MCP: `get_agent_watch_settings` / `update_agent_watch_settings`.
- **Health card** on the same page (`GET /assistant/health`, MCP `get_agent_health_report`): status with reasons,
  members on, model route (saved or the Gemini default), today's spend against the org cap, turns today, 24 h calls /
  failures / timeouts / latency / cost per kind, AI Watch last run, chats open right now.
- **Per member:** Team → member → App → AI Agent switches: AI tab, call help, suggested reply, send without preview
  (off), nudges per day, weekly coaching (off), voice, animations, sounds, quiet nudges ("Fewer like this", 7 days),
  skip prep, and schedule overrides (Morning Edition, wrap-up, nightly prep, coach, each nudge). Managers may change
  only the schedule overrides and quiet nudges of their own team. Members change their own sounds / animations /
  voice in the app (Settings → My AI) or `PATCH /organizations/members/me`; MCP `update_my_agent_settings`.
  Templates copy the switches and schedules, never the quiet map or skip-prep.

## Index for the AI Agent usage reads (hand-build on prod first)

Migration `0264_assistant_usage_user_index.sql` (the spec's "0253") adds a partial index on
`ai_usage_logs (organization_id, user_id, created_at) WHERE operation_type LIKE 'staff_assistant%'`. Migrations run
inside the boot transaction, so on prod build it by hand **before** the push, after the owner's go-ahead:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ai_usage_logs_assistant_user_idx"
  ON "ai_usage_logs" ("organization_id", "user_id", "created_at")
  WHERE "operation_type" LIKE 'staff_assistant%';
```

The migration file then is a no-op on prod and builds locally. Nothing on a request path depends on it (spend lives
in Redis); the Impact page, the health card and AI Brain → Health read through it.
