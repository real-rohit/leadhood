# Desktop OS menu bar (experimental)

`<DesktopMenuBar appName? menus? apps? bus? onSpotlight? initialPrefs? tone? />`: the macOS-style top bar
of the Desktop OS redesign. Token colours and token motion only. Experimental: not on the landing page.

Proportions follow the macOS Sequoia / Tahoe bar: 28 px bar (24 px on a phone), 13 px medium text in
the system font, 22 px hit targets, 16 px glyphs (stroke 1.75), status items at least 28 px wide with
4 px between them. The bar is clear glass (`blur(30px) saturate(180%)`) and its text turns **light or
dark with the wallpaper under it** (`useWallpaperTone`: a `data-wallpaper-tone="light|dark"` hint on
any element wins, else it reads the painted colours just under the bar, else the colour scheme;
re-checked on resize, colour-scheme change and every `vq-desktop*` event). `tone` forces one.

![closed](../../../../../docs/desktop-os/media/menubar/menubar-closed.png)
![control center](../../../../../docs/desktop-os/media/menubar/control-center-open.png)
![notification center](../../../../../docs/desktop-os/media/menubar/notification-center-open.png)

## What is on it

Left, all in one `role="menubar"`:

| Menu | Items |
| --- | --- |
| Logo (`BrandMark`, white-label aware) | About Leadhood · My preferences (`/dashboard/settings`) · Switch business (`useSwitchOrganization` from `layout/OrgSwitcher`) · Lock screen (overlay + `lock` event) · Log out |
| **App name** (bold, `appName`, default "Desktop") | Ask the AI agent · Close {app} (`bus.closeApp`) |
| `menus` prop, else defaults | **Go**: Ask the AI agent + `apps` (default: Chats, Leads, Tasks, Products, Team, Settings) → `bus.openApp(id)`. **Help**: the MCP prompts of the current route (`hintsForPath`); picking one copies the prompt in the same format as `McpHintsButton`. |

Menus behave like macOS: open on mouse press with no animation, hover switches between menus while
one is open, ←/→ across menus, ↑/↓/Home/End inside, Enter/Space picks, Esc closes and gives focus
back, click outside closes; closing fades out (`--motion-effects`) with the picked row still lit.
Look: 6 px radius, 5 px padding, 22 px rows with an inset 4 px accent selection, a check column
(`checked`), icons, right-aligned shortcuts, separators, grey `section` titles and **submenus**
(`submenu: MenuBarItem[]`, ▸; hover or → opens, ← closes). Help puts this screen's MCP prompts in
a submenu. The language menu (Mantine) wears the same material.

Right, status items (left to right):

- **AI agent**: dot grey = off (`/assistant/status`), green = ready, blue breathing pulse = working
  (send `{ type: 'agentState', working }` on the `vq-desktop` event). Click → `bus.openAgent()`.
- **AI credits** mini meter (`/ai/credits`, same `['ai-credits']` key as `AiCreditsBanner`):
  part left, caution at the warning level, danger when used up. Click → billing.
- **Notifications**: the real `layout/NotificationBell`, sized to the bar (dimmed while Do not disturb is on).
- **WhatsApp** `on/all` connected (owner/admin, `/organizations/:id/whatsapp-instances`, `CONNECTED`
  or `open`). Click → `bus.openApp('whatsapp')`.
- **Language** (all 12, `PUT /app-language`, updates the `TE_LANGUAGE_QUERY` cache).
- **Search** → `onSpotlight` or a `spotlight` event (the shell owns ⌘K).
- **Control Center** (toggles glyph) → the Control Center.
- **Clock + date** → the Notification Center.

Below 768 px it is a slim 24 px status bar: time (→ Notification Center), app name centred, bell,
Control Center.

## Control Center

Drops from its status icon (spring `desktopMotion.spring.snappy`, scale 0.96 → 1 from the top
right; no movement when Animations is Less/Off). Esc or a click outside closes it. A macOS module
grid (4 columns, 10 px gutters, 16 px module radius inside a 22 px panel):

- tall module: round toggles **AI replies in my chats** and **Sounds** (accent fill when on, On/Off
  under the label); wide modules: **Do not disturb** and **Animations** (tap cycles Full → Less → Off,
  `applyMotionSetting`);
- full-width **Text size** slider (90–140 %, sets the root font size): a thick rounded track whose
  fill follows a spring, the knob ticks on every step (`spring.press`), dragging or pressing past
  either end stretches the track a little and it springs back (`spring.bouncy`). `role="slider"`,
  ←/→/↑/↓, PageUp/Down, Home/End.

Quick settings are kept on this device in `localStorage` `vq.desktop.menubar.prefs`, each change is
also sent as `{ type: 'prefs', key, value }`. AI replies, Do not disturb and Sounds are **only saved +
sent as events** (no per-member endpoint yet; pause is per conversation).

## Notification Center

The clock slides a sheet in from the right edge (same spring): the big date, a **Today** widget
(Leads, Won, AI replied %, Reply time from `/analytics/summary`, counts only), the agent's line for
today (`/assistant/today-line`) and the unread **notifications** (the bell's own `['notifications']`
query, so both stay in step), or "No new notifications".

## Shell link (`bus.ts`)

The core session's `desktopBus` (in `components/desktop/types.ts` on `claude/desktop-os`) is not
published yet, so the bar takes it as the `bus` prop and **always** also dispatches window events
named `vq-desktop`: `openApp`, `openAgent`, `closeApp`, `spotlight`, `lock`, `prefs`. When merging,
pass `bus={desktopBus}` (or have `desktopBus` listen to `vq-desktop`).

## Text

English in code; all words in `src/i18n/app/webDesktopMenubar.ts` (+ the 9 other languages in
`public/i18n/*.json` via `node scripts/export-te-messages.mjs`).

## Test

Fixture page `/dev/desktop-os-menubar` (404 on prod unless `NEXT_PUBLIC_DESKTOP_OS_DEMO=1`;
`?working=1` makes the agent busy). `tests/desktop-os/menubar.spec.ts` mocks every `/api/**` call
from `tests/desktop-os/fixtures/menubar/` and writes the three screenshots above.

Use `localhost` (not `127.0.0.1`) as the web URL: the mocked API is on `localhost:4000`.

```sh
cd frontend && npx next dev --webpack &
E2E_WEB_URL=http://localhost:3000 npx playwright test tests/desktop-os/menubar.spec.ts --trace off
# cloud session (preinstalled Chromium):
E2E_WEB_URL=http://localhost:3000 npx playwright test -c playwright.local-chromium.config.ts tests/desktop-os/menubar.spec.ts --trace off
```
