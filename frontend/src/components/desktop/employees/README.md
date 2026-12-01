# Desktop OS · AI employees module (experimental)

Branch `claude/desktop-os-employees`, merged by the core shell (`claude/desktop-os`). Not on the
landing page. All code lives in this folder, except one small reuse refactor:
`components/assistant/employees/EmployeeThread.tsx` now exports `EmployeeThreadPanel` (the thread
without its drawer; the drawer uses it, behaviour unchanged).

## Components (`import { … } from '@/components/desktop/employees'`)

| Component | Props | What it does |
|---|---|---|
| `EmployeeSideDock` | `onOpen(id)`, `side?: 'left' \| 'right'` (default left), `activeId?` | The bottom dock turned on its side: the shell's `.vq-glass` slab, the **same magnification physics** (cosine falloff over `desktopMotion.dock.influence` 140 px, `desktopMotion.spring.magnify`), keyboard focus magnifies too. Icons 42 → 58 px sit on a fixed baseline at the screen edge and grow away from it; the glass slab grows with the biggest icon (8 px each side), so even fully magnified it ends at the content edge (**84 px**, `SIDE_SAFE`; 16 px clear at rest). Each face has a **status ring** (Working = a turning arc, Waiting = an amber ring that breathes, Ready = a thin green ring, Asleep = no ring and a grey face), the red holds **badge on its upper-right shoulder**, a **macOS dock label** beside it (name + status · what it is doing), and an open-space dot on the edge side. `+` links to the hire flow (Settings → AI Employees). |
| `EmployeeFace` | `avatar`, `status`, `style?` | The face + status ring used by the dock, the employee desktop and the Spaces indicator; fills its box. |
| `EmployeeDesktop` | `employeeId`, `onBack()`, `active?` (default true; data loads only while active) | That employee's own desktop, built like the main one: **its own wallpaper** (the main desktop's mesh in its avatar colour family), the employee **in the centre with the same presence as the main agent** (96 px face with its ring, big name, role + status pill, what it is doing, its chat in a glass panel via `EmployeeThreadPanel`), a glass "‹ Back to my desktop" pill, widgets in the main widget style (22 px radius, icon tile + small-caps title): left **Work today** (Done / Waiting / Problems counts from the diary, its latest run in words, and customer messages sent today against the daily send limit as a thin meter — no money anywhere) and **Waiting for you** (Approve / Reject); right **Report card**, **Diary**, **Last actions** (Undo). Spacing on the 8 pt scale: 28 px under the menu bar, 28 px from the side dock and the right edge, the dock zone at the bottom; 24 px between columns, 16 px between cards and inside them (asserted in employees.spec). |
| `EmployeeSpaces` | `main: ReactNode`, `employeeId: string \| null`, `onChange(id \| null)` | macOS Spaces: main desktop + one per employee side by side. A two-finger trackpad swipe (horizontal wheel) or a touch drag moves the strip **1 : 1 with the fingers**, past the first / last desktop it **rubber-bands** (iOS formula, 140 px give); on release it springs (`desktopMotion.spring.spaces`) to the next desktop if the swipe went 18 % of the width, else back. Ctrl+← / Ctrl+→ (not while typing) move too; at an edge they bump. While moving, a **Spaces indicator** (Mission Control style: a tile per desktop, the current one ringed, click to go) shows under the menu bar; page dots stay bottom-right. Mounts only the visible desktop and its neighbours. |

Typical shell use:

```tsx
const [emp, setEmp] = useState<string | null>(null);
<EmployeeSpaces main={<MainDesktop />} employeeId={emp} onChange={setEmp} />
<EmployeeSideDock onOpen={setEmp} activeId={emp} />
```

Status words (one word, big): **Working** (a run is running/queued) · **Waiting** (holds pending or a
run waiting for approval) · **Ready** (on, idle) · **Asleep** (paused or stopped).

## Who sees it

`useCanSeeEmployees()` = owner / admin / super admin, the same rule as
`app/dashboard/settings/organization/ai-employees/page.tsx`. Everyone else: the dock and desktops render nothing.
v2 widgets (holds, Work today, diary, report card, actions) say "Not switched on" when
`GET /assistant/employees/v2/status` is off; the chat works on v1.

## Data sources (real services, no new API)

| Need | Call |
|---|---|
| Roster | `AiEmployeesService.list()` → `GET /assistant/employees` |
| Hold counts, phase | `AiEmployeesV2Service.summaries()` → `GET /assistant/employees/v2/summaries` |
| Live run / Today's work | `AiEmployeesService.runs(id)` → `GET /assistant/employees/:id/runs` |
| Chat | `AiEmployeesService.thread/send` (via `EmployeeThreadPanel`) |
| Waiting for you | `holds('pending', id)` + `decide(holdId, { action })` |
| Diary / Work today / Report card / Last actions | `diary(id)` (counts), `budget(id)` (`sentToday`, `perEmployeePerDay`), `probation(id)`, `journal(id, { kind: 'write' })` + `undoRow(rowId)` |

Live refresh: React Query polling (30–60 s); keys are the existing `EMPLOYEE_KEYS` / `V2_KEYS`, so
the socket invalidations elsewhere in the app also refresh it.

## Events (until the core `desktopBus` lands)

`employeesBus.ts` dispatches window `CustomEvent`s: `vq-desktop:employee-open` `{ employeeId }`
(dock click) and `vq-desktop:space` `{ spaceId }` (`'main'` or an employee id). Swap to
`desktopBus` from `components/desktop/types.ts` when the core publishes it.

## Motion

All physics come from `design/tokens.json → motion.desktop` (`springs.ts`): `magnify` (dock),
`spaces` (Spaces), `press` (tap), and the dock's `influence` / `gap`. CSS uses `--motion-*` only.

Springs live in `springs.ts` (springs have no duration, so they are not duration tokens). When
`useMotionOk()` is false (OS reduced motion or the member's Animations switch) the dock does not
magnify and spaces switch instantly. CSS uses `--motion-*` tokens only; colours only `--color-*`
tokens and Mantine theme variables.

## Mocked for recordings

`frontend/tests/desktop-os/fixtures/employees/` holds the real response shapes for 3 employees:
**Riya** (Working), **Arjun** (Waiting, 2 holds, on trial), **Meera** (Asleep). `node build.mjs`
rewrites them with times relative to now. In Playwright:

```ts
import { mockEmployees } from './fixtures/employees/routes';
await mockEmployees(page); // before page.goto; Approve/Reject drop the hold and the badge count
```

The page still needs an owner/admin `userProfile` (log in as the local owner, or set
`useAuthStore.setState({ userProfile: { role: 'owner', … } })`).

## Test + screenshots

`tests/desktop-os/employees.spec.ts` runs on the real `/dashboard` with the demo mock API
(`tests/desktop-os/fixtures.mjs`): dock rings / badge / label / safe area / edge baseline, the
employee desktop (Work today counts, Approve sends the decision, no money), Spaces keys + indicator.
`tests/desktop-os/chrome-polish-shots.mjs` writes the before / after screenshots in
`docs/desktop-os/media/chrome-polish/` (1440×900 @2x + iPhone 15 Pro).

```sh
cd frontend && npx next dev --webpack &
E2E_WEB_URL=http://localhost:3000 npx playwright test -c playwright.local-chromium.config.ts tests/desktop-os/employees.spec.ts --trace off
node tests/desktop-os/chrome-polish-shots.mjs
```
