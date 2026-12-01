# Desktop mode: preferences, tour and the agent's Desktop superpowers

Branch `claude/customize-onboard` (2026-11-17).

## 1. Preferences in the database

- Stored per member + org in `organization_memberships.settings.desktopPrefs` (no migration:
  the jsonb column already exists). Org default: `organizations.settings.desktopDefaults`.
- Shape and sanitising: `backend/src/modules/desktop-prefs/desktop-prefs.util.ts` (mirror:
  `frontend/src/components/desktop/prefs/types.ts`). Sections: `enabled, look, display, dock,
  apps, menubar, widgets, quick, notifications, shortcuts, windows, desks, onboarding`.
- What the member sees = org default, then their own sections on top (object sections merge one
  level, lists replace). `null` in a patch puts a section back to the default.
- API (any member, own desktop): `GET /desktop-prefs`, `PATCH /desktop-prefs { patch }`,
  `DELETE /desktop-prefs { sections? }`. Owner / admin: `GET|PUT /desktop-prefs/org-default
  { patch, apply: 'new' | 'everyone' }`, `GET|PUT /desktop-prefs/members/:userId`.
- Writes are section-level and atomic in SQL, so two tabs changing different sections never undo
  each other. Every write emits `desktop:prefs` to the member's sockets → open tabs refetch.
- Frontend `prefs/sync.ts`: localStorage is only the fast cache (paint before the network);
  changes apply at once, save after 700 ms, a failed save is kept and retried (focus, online, next
  change, 8 s). First load with nothing on the server sends the old per-browser keys up once
  (`prefs/legacy.ts`). The old stores (`desktopStore`, `look`, menubar prefs, window-fx profile,
  widget layout, window zoom, coach marks) now read and write through it.
- MCP: `get_desktop_prefs`, `update_desktop_prefs`, `reset_desktop_prefs`,
  `get_desktop_team_default`, `set_desktop_team_default`, `control_desktop` (live: emits
  `desktop:action` to the member's own tabs only).

## 2. Customize desktop

Tray menu → Customize desktop…, Ctrl/⌘ + `,`, or the agent ("customize my desktop").
Look (wallpaper, appearance, accent, window effect, spacing, text size, animations), Dock
(position bottom/left/right, size, auto-hide while a window is open, magnify, pinned apps in
order), Apps (hide from Launchpad, own order), Menu bar (bell, WhatsApp, clock), Widgets (add,
edit, arrange, reset, size per widget), Desks (own order, open on start), Shortcuts (record new
keys, clash check), Notifications (dock badges, DND, sounds, notification-sheet cards), Reset &
team (tour, reset to default; owner/admin: use my desktop as the team default for new members or
everyone). All attribute-driven CSS lives in `customize/customize.css`.

## 3. Tour

`CoachMarks.tsx` (TOUR_VERSION 2): welcome → dock → agent → Launchpad → desks knob → widgets →
AI employees → Customize → finish. Steps whose part of the screen is missing are left out;
role-aware lines for owner/admin. Progress (`onboarding.step`) is saved with the prefs, so a reload
or another device resumes; Skip keeps the step; tray menu → Take the tour restarts. Arrow keys
move, Esc skips.

## 4. The agent's Desktop superpowers

### What the others do (research notes)

- **Apple Intelligence / App Intents**: apps expose typed actions (intents with parameters) that
  Siri can chain; on-screen awareness gives the assistant the current app as context; personal
  context stays on device. Lesson: a typed action registry beats driving pixels.
- **Raycast AI (AI Commands, AI Extensions)**: each extension is a tool with a schema; the model
  composes several tools in one answer; tools that change things ask for confirmation first; the
  result shows which tools ran. Lesson: show the steps, confirm the risky ones only.
- **Microsoft Copilot (Windows, Copilot Actions / Vision)**: the agent works in a visible space,
  narrates each step, the user can pause or take over, and sensitive steps ask permission.
  Lesson: a visible progress line plus Stop, and the person stays in control.
- **Arc Max**: small, single-purpose powers inline where you are (Tidy Tabs, rename downloads,
  ask on the page, 5-second previews), each instantly reversible. Lesson: "tidy my desktop" as one
  phrase, instant, with undo.

### What VentaIQ does

- `agent/desktopPlan.ts`: typed actions (openApp, closeWindow, minimize, zoom, launchpad,
  missionControl, openDesk, closeDesks, customize, tour, prefs patch, widget command, createDesk,
  ask). The member's text is split into clauses ("a, b and then c", "aur", "phir"); each clause
  becomes an action; a clause the Desktop does not know becomes an **ask** step for the real agent
  (with its MCP tools and the member's permissions, e.g. "create a task for Riya").
- The answer shows the plan with a progress bar and a tick per step; **Stop** while it runs;
  **Undo** afterwards puts back every saved section it changed (and closes / reopens windows). A
  plan with a risky step (reset widgets, create desk) is shown first and runs on **Run**.
- A single "open X" still uses the visible AI cursor (agent-cursor/), the showcase path.
- The server agent can change the Desktop itself (`update_desktop_prefs`, `control_desktop`);
  the Desktop refetches after every answer and on the socket ping.

Examples: "pin tasks, dark mode and move the dock to the left" · "tidy my desktop" · "add the
calendar widget and make the tasks widget large" · "open the factory desk" · "open leads and pin
it" · "create a calling desk" (owner) · "show me around".

## 5. Open items

- Landing page: Desktop mode is still off the landing page (feature-map M2). Proposed skill line
  when the owner says yes: "Set up your desktop once, and it follows you to every device; tell the
  AI 'pin tasks, dark mode, open the factory desk' and watch it happen, with one-click undo."
- Vertical dock drag-out-to-remove keeps the bottom dock's gesture (drag up); right-click → Remove
  works everywhere.

## 6. The agent's character ("Veda") and the AI employees' faces

### What the others do (research notes)

- **Apple Intelligence / Siri**: the edge-of-screen glow says "listening / working" without a
  window; colour and motion carry state, the copy stays short. Lesson: state through light and a
  small motion vocabulary, not text.
- **ChatGPT voice orb**: one calm shape that breathes when idle and moves with the voice level.
  Lesson: tie motion to real signals (mic level, streamed tokens), keep it slow otherwise.
- **Raycast AI / Arc Max**: presence is a one-line status ("Searching…", "Tidying tabs") right where
  you work; results arrive as small reversible cards. Lesson: a presence line and action cards with
  undo.
- **Humane / Rabbit**: a named companion with a consistent voice. Lesson: one name everywhere, first
  person, short sentences; but avoid gimmicks (no mascot behaviour, no constant animation).

### What VentaIQ does

- `desktop/face/AgentFace.tsx`: one SVG face (two soft glowing eyes, a quiet mouth line) used by the
  agent (over its WebGL orb) and every AI employee (on its disc). Moods: idle (looks around,
  blinks at random 2.5–6.5 s), listening (wide eyes, leans in), thinking (looks up-right, squint,
  slow sway), working (focused + progress ring of a plan), speaking (mouth moves), success
  (eye-smile), alert (concerned brows + calm amber glow), sleep (eyes closed, slow breath).
  Moments via `faceSignal`: glance (new nudge, overdue follow-up), nod (ask sent), perk up (you came
  back), yawn (late night, rarely). Follows the cursor (hero only) and looks at the field you type
  in. SVG only, gaze through one rAF transform; reduced motion = still expressions.
- Mood comes from real state (`agent/presence.ts`): mic, streaming, plan running (+progress), AI
  cursor, success after a run, needs you (urgent nudges + approvals), offline.
- Identity: one platform name and character (`platform_settings.agentIdentity`, default "Veda"),
  only a super admin changes it (System Console → AI agent identity, `/admin/agent-identity`, with
  a live preview of every mood; MCP `get_agent_identity` / `update_agent_identity`). It goes into the
  agent's system prompt ("Your name is …", persona, greeting style) and every UI string as {agent}.
- Presence: tray pill (face + "Keeping an eye on 5 late follow-ups"), a line above the composer
  during a conversation, "Welcome back" card from the agent's own history since you were last
  here (`/assistant/brain/:id/history`), one dismissable nudge with a "Stay quiet" switch
  (prefs `notifications.agentNudges`), greeting by time of day with today's numbers, chips from real
  data (late follow-ups, unread chats, approvals, today's dispatch) and "Continue where we left off".
- Voice: hold Space (outside text fields) to talk, live words in the field, release to send;
  spoken replies through the browser's speech synthesis (prefs `quick.speakReplies`).
- Live action cards (`agent/actionCards.ts`): each Desktop step and each action the server agent
  took during an ask (its history) shows a card (what, for whom, Undo); problems read as the agent
  explaining ("I couldn't do this one: … Want me to try another way?").
- AI employees: face + personality stored inside `ai_employees.avatar` (no migration), role defaults
  + stable seed (`agent-identity/employee-character.util.ts`, mirrored in `face/character.ts`).
  Faces in the side dock, Spaces strip, employee desktop, AI employees widget, team strip and chat
  (next to each message, reacting: win → smile, problem → concerned; thinking while a reply
  streams). Status line shows mood ("Focused: checking in"). Owner edits face + personality in the
  employee form (Character section); MCP `create_ai_employee` / `update_ai_employee` take `face` and
  `personality`. The personality goes into the employee's prompt for team chats; customer messages
  keep the business tone unless `forCustomers` is on.

Screens: `docs/design/screens/agent-character/` (made by `frontend/tests/desktop-os/agent-character.spec.ts`).
