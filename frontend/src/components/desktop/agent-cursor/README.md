# Agent cursor — "the AI takes control" (Desktop OS, experimental)

The AI agent drives the real screen with its own visible cursor, so a businessman who barely
reads can *watch* the work happen: the cursor glides to Leads, types "Jaipur", opens the lead.
A big, short narration line follows the cursor ("Searching Jaipur…") and a control bar sits at
the top: **Pause · Take over · Stop**.

Experimental: not on the landing page, not mounted anywhere yet. The Desktop OS shell
(branch `claude/desktop-os`) mounts it.

## Use

```tsx
// once, at the app root (inside the React Query provider: the layer uses useT())
import { AgentCursorLayer } from '@/components/desktop/agent-cursor';
<AgentCursorLayer />

// the shell links its bus once, so `openApp` steps open desktop windows
import { connectDesktop } from '@/components/desktop/agent-cursor';
useEffect(() => connectDesktop(desktopBus), []);

// anywhere
import { agentCursor } from '@/components/desktop/agent-cursor';
const result = await agentCursor.run([
  { kind: 'openApp', text: 'leads', say: 'webDesktopAgentCursor.say.openLeads' },
  { kind: 'type', target: { role: 'textbox', name: t('webSales.leads.searchLeads') }, text: 'Jaipur',
    say: 'webDesktopAgentCursor.say.searchCity', params: { city: 'Jaipur' } },
  { kind: 'click', target: { text: 'Jaipur' } },
]);
// result: { status: 'done' | 'stopped' | 'error', completed, total, error? }
```

Without the shell, `openApp` falls back to the dashboard route (`leads` → `/dashboard/leads`).

### Steps

| kind      | does                                                                      |
|-----------|---------------------------------------------------------------------------|
| `move`    | glide to the target and ring it                                           |
| `click`   | glide, 250 ms dwell, ripple 0→28 px in 300 ms, real pointer/mouse events + `click()` |
| `type`    | click the field, then 30–45 ms per character; `append`, `enter` options   |
| `scroll`  | scroll the target into view, or scroll the box under the cursor by `amount` |
| `wait`    | `ms`, or until `target` appears                                           |
| `say`     | narration only (reading time scales with length)                          |
| `openApp` | `text` = app id → `desktopBus.openApp(id)`                                |

Any step can carry `say` (text or an i18n key) and `params`. Targets: a CSS selector,
`'role=button[name="Today"]'`, `{ role, name, exact?, nth? }` (like Playwright `getByRole`,
name is a case-insensitive substring), `{ text }` (deepest element with that text) or
`{ selector }`. Every target-based step waits up to `ms` (default 4 s) for the element.

Typing uses the native value setter + `InputEvent`, so React / Mantine controlled inputs update
exactly as if a person typed.

### Controller

`agentCursor.run(steps)`, `pause()`, `resume()`, `takeOver()`, `stop()`, `state`, and
`on(event, fn)` → unsubscribe. Events: `state`, `start`, `step`, `stepDone`, `say`, `pause`,
`resume`, `takeover`, `stop`, `done`, `error`.

- Any **real** pointer down, wheel, key press or pointer travel over 30 px pauses the run with
  "You took control — Resume?" (synthetic events from the cursor itself are ignored —
  `isTrusted`).
- **Esc** stops. Stopping keeps what was done; nothing is rolled back.
- Pause freezes the cursor mid-flight (every wait is a gsap tween); Resume continues from there.

### Motion

Spec timings live in `TIMING` (`engine.ts`): travel 350–600 ms scaled by distance, `power2.inOut`,
a slight arc (quadratic curve, bend ≤ 90 px); fades and settles use the motion tokens. The glow
border breathes on `--motion-loop-breathe`. Reduced motion (OS setting or the member's
Animations switch = off): the cursor jumps, the ring still shows, fades are 150 ms, no ripple,
no breathing (the `--motion-*` variables are 0 ms).

Colours are design tokens only (`var(--color-*)` in `styles.ts`).

Look (agent polish): a Siri-style edge glow (a turning conic gradient of the theme hues, masked
to the screen edge, plus a blurred bloom; only `--ac-angle` animates), a vector arrow with a soft
shadow and an AI spark, a six-dot comet trail while it travels, an I-beam that blinks while it
types, a double click ripple with a press of the cursor, a glass narration pill that eases after
the cursor (`gsap.quickTo`, `TIMING.pillFollow`) and picks the side that keeps the target clear
(it keeps its side until that side collides or leaves the screen), and a glass control bar with
icons, a live dot and a shimmering progress line (completed / total steps). Reduced motion: no
trail, no ripple, the glow and shimmer stand still (their durations are `--motion-*` multiples).

## Text

English in code, every word in `src/i18n/app/webDesktopAgentCursor.ts` (+ Hinglish/Hindi) and the
9 other languages in `public/i18n/<language>.json`. Narration keys are passed as `say`; the layer
translates them. Demo targets use the screens' own `t()` words, so demos work in every language.

## Demo scripts (recordings)

`demoScripts.ts`: `leadsSearch` (open Leads → type a city → open the first lead in that city),
`tasksToday` (open Tasks → click the Today card → scroll), `tour` (both). With the layer mounted,
from DevTools:

```js
ventaiqAgentCursor.demo('leadsSearch', { city: 'Jaipur' })
ventaiqAgentCursor.demo('tasksToday')
```

## Seam to the real agent (`toolCallAdapter.ts`)

Today the agent does its work through tools on the server (`POST /assistant/chat/stream` sends a
`step` frame per tool — `{ id, tool, label, status }`, `components/assistant/stream.ts`) and the
browser's own AI calls the same tools through WebMCP (`components/webmcp/WebMcpBridge.tsx` →
`POST webmcp/tools/:name`). Neither touches the screen.

The cursor is the **visible replay** of that work, not a second way to change data:

- `toolCallToSteps({ tool, args, label })` → screen steps for that tool (`search_leads`,
  `get_lead`, `list_tasks`, `get_task_board`, `list_followups`, `get_recent_conversations`,
  `search_products`); unknown tools → `[]` (run silently, as today).
- `followAgentStream(agentCursor, handlers)` wraps `chatStream` handlers: each `running` step is
  queued on the cursor in order; the original handlers still run.

Phase 2 (later, needs backend): put the tool `args` on the `step` frame (today only `tool` and
`label`), add `data-agent-target="…"` hooks on the shell's apps (the recipes already look for
`leads-search` and `tasks-<segment>`), and for WebMCP wrap `runTool()` so `execute()` first runs
`agentCursor.run(toolCallToSteps({ tool: name, args: input }))`. The data change still goes
through the tool: same permissions, one source of truth.

## `@page-agent/page-controller` (alibaba/page-agent, MIT) — adopt later?

Checked v1.12.4 (one dependency, `ai-motion`; ~270 KB unpacked). It is the DOM half of an
in-page LLM agent: it flattens the page into an indexed tree of interactive elements
(`updateTree()` → text the model reads, browser-use style), acts by index (`clickElement(i)`,
`inputText(i, text)`, `selectOption`, scroll), and has a `SimulatorMask` cursor overlay.

**Recommendation: not now; revisit in phase 3 if we let the model plan clicks itself.**

- Our agent does not pick elements from the page: it calls typed MCP tools on the server
  (same permissions as the app). The cursor only needs to *show* known recipes, which this
  module does with semantic targets (role + translated name) that are stable across languages.
- Its index-based actions only make sense with a fresh DOM snapshot sent to an LLM each turn —
  more tokens and AI spend, and a second, weaker path to change data.
- Its mask has its own look and motion; ours follows the design and motion tokens, the big-text
  narration, the Pause / Take over / Stop bar and the reduced-motion contract.
- Worth taking if we add "do it on any screen" (no tool exists): use its `getFlatTree` /
  `flatTreeToString` for the model's view of the page, and keep this module as the visible hand
  (map its index → element → our `run([{ kind: 'click', target: element }])`; a target that is an
  element would be a small addition to `findTarget`).

## Test

`frontend/tests/desktop-os/agent-cursor.spec.ts` serves the engine (transpiled on the fly) and
gsap to a plain fixture page — no app server — and checks: the Leads demo end to end (one input
event per character, list filtered, lead opened, narration), user input pauses + Resume, Esc
stops and keeps the work, the Pause / Stop buttons, reduced motion.

```bash
cd frontend && npx playwright test tests/desktop-os/agent-cursor.spec.ts --trace off
```

In a cloud session whose Playwright browser build differs from the pinned one, point it at the
pre-installed Chromium with a throwaway config:
`{ ...base, use: { ...base.use, launchOptions: { executablePath: '/opt/pw-browsers/chromium' } } }`.

## Files

| file | what |
|---|---|
| `engine.ts` | `AgentCursorController` + `agentCursor`: run loop, pause/stop, overlay, gsap motion |
| `findTarget.ts` | selector / role+name / text → element |
| `dom-input.ts` | React-safe typing, pointer + mouse + click events |
| `styles.ts` | overlay CSS (tokens only) |
| `AgentCursorLayer.tsx` | React mount: i18n, reduced motion, openApp, `window.ventaiqAgentCursor` |
| `desktopBridge.ts` | `connectDesktop(desktopBus)` link to the shell |
| `toolCallAdapter.ts` | agent tool call → steps; stream wrapper |
| `demoScripts.ts` | recording demos on Leads / Tasks |
| `types.ts` | steps, events, labels, config |
