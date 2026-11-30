# Desktop widgets (experimental Desktop OS)

macOS-style widgets on the desktop wallpaper, around the AI agent in the middle. Experimental:
not on the landing page.

```tsx
import { DesktopWidgets } from '@/components/desktop/widgets';

<DesktopWidgets center={<AgentOrb />} />
```

## `<DesktopWidgets />` props

| Prop | Default | What it does |
| --- | --- | --- |
| `center` | – | Rendered in the static centre cell (the agent). Leave empty and draw the agent on top yourself; the cell stays free. |
| `reserveCenter` | `true` | `false` drops the centre cell. lg: x4 w4 h6 (centre column), md: band across the top (w8 h4), sm: top, full width, h5. |
| `editing` / `onEditingChange` | own state | Edit mode: jiggle, "−" badge (removes with a poof), drag to move, toolbar (Add widget / Arrange / Reset / Done). Escape leaves it. |
| `galleryOpen` / `onGalleryOpenChange` | own state | The "Add widget" sheet (e.g. from the menu bar). |
| `surface` | `'desktop'` | `'page'`: a section of a normal page (the Classic home, `classic/ClassicHome.tsx`): no centre cell, solid cards, the unit follows the width only (max 128 px), inline edit toolbar. Same saved list as the desktop (items, sizes, notes, order); positions are packed for the page because the desktop keeps x4–7 for the agent, and a drag on the page saves a new order (`reorder()`), which the desktop re-packs around the agent. |
| `rowHeight` | auto | Fixed square unit in px. Leave out: the unit follows the space (see Grid). |
| `userId`, `orgId` | from `useAuthStore` | Storage scope override (stories / tests). |

Also exported: `WidgetGallery`, `WIDGETS` / `WIDGET_BY_KIND` (registry), `widgetBus`, `storageKey`.

## Behaviour

- Grid (`grid.ts`, shared with the shell): `react-grid-layout` 2.x `GridLayout`, 12 / 8 / 4 columns
  (container 1100 / 700 / 0 px). One **square unit** `u` and one **gutter** (16 px). `u` fits 12
  columns across and, at lg, the agent's 6 rows down (64–104 px); the grid is centred when narrower
  than the space, and centred vertically between the menu bar and the dock. Phones: one column,
  every widget full width, 80 px rows.
- Footprints are fixed (like macOS / iOS): small 2×2 (square), medium 4×2, large 4×4, extra large
  8×4 (Today, Tasks, Funnel, Calendar, Dashboard). Change with right-click (mouse), long-press
  (touch) or the context-menu key; hovering a size previews it live on the desktop (not saved until
  picked). No free resize.
- Big screens (owner 2026-11-17): the unit grows up to 168 px (UNIT_MAX), so a 65-inch TV or a
  4K screen shows bigger widgets with more rows in them. More widgets than fit: the side columns keep
  growing down both sides, the page scrolls, and the agent floats in the middle (its column runs as
  deep as the sides, `agentSlotFor()`; the agent itself is sticky, `.agentFloat`). Extra large
  widgets go below in full rows. Checked by `tests/desktop-os/widgets.bigscreen.spec.ts` (1440×900,
  2560×1440, 3840×2160, phone 390×844).
- Layout at lg: left column x0–3, the agent x4–7 (static, rows 0–5), right column x8–11. The default
  desktop and **Arrange** pack both side columns to the same 6 rows (`pack()`), so tops and bottoms
  line up; Arrange puts the biggest first, so a leftover gap can only sit in a bottom corner.
  Extra large and overflow go below in full rows.
- Safe areas: CSS vars on the root, `--widgets-safe-left` (24 px, clears the AI-employee strip),
  `--widgets-safe-right` / `-top` / `-bottom`. The root also exposes `--widgets-unit`,
  `--widgets-gutter`, `--widgets-grid-width` for the shell.
- Drag to move only in edit mode. Moves, Arrange and size changes snap with the bouncy spring token
  (`desktopMotion.spring.bouncy`, turned into a CSS `linear()` easing by `springEasing()` in
  `motion.ts`, duration `--motion-spatial-slow`); new widgets grow in with it; a landed widget
  settles with a small scale spring (no remount, so charts don't replay).
- Charts (recharts): no axes or grid lines, rounded bars, and the entrance plays once per page load
  (`useFirstEntrance`), not on every refetch. Numerals use Inter tabular figures (`tnum`, `cv11`).
- Gallery: list on the left, live previews of every size on the right (real data, same hooks).
  Click a preview to add it at the first free spot, or drag it onto the desktop (the sheet steps
  aside while you drag; drop position is used).
- Layout saved in `localStorage` under `vq.desktop.widgets.v2:<orgId>:<userId>` (v2 = the square-unit grid; old v1 layouts are left alone and the member gets the new default).
  **TODO:** move to the member config (`save_member_config`) and add MCP tools to list / add /
  remove desktop widgets.
- Taps call `widgetBus.openApp(id)` (`bridge.ts`), which fires `vq-desktop:open-app` /
  `vq-desktop:open-agent` window events until the core `desktopBus` (`../types.ts`) lands.
  App ids: `inbox`, `tasks`, `escalations`, `leads`, `agent-reports`, `calendar`, `ai-credits`,
  `custom-dashboards` (with `{ dashboardId }`), `followups`, or a path (`/dashboard/team?tab=calls`,
  `/dashboard/operations`, `/dashboard/inbox?conversationId=…`; the shell matches the path without
  the query). AI employee rows fire `vq-desktop:employee-open` `{ employeeId }`, which the shell
  turns into that employee's desk.
- Motion: durations from the motion tokens (`--motion-*`, `motionMs`), so OS reduced motion and the
  member's Animations switch turn the count-up, chart entrance, jiggle and springs off.
- Colours only from design tokens; the glass is `color-mix()` of `--color-bg-card` +
  `backdrop-filter: blur(20px) saturate(180%)` and a 1px inner highlight.

## Widgets, data sources, permissions

All data goes through existing services / endpoints with react-query (refetch every 60 s); the
server scopes it to the member (an agent sees their own numbers).

| Widget | Endpoint | Who sees it |
| --- | --- | --- |
| Clock (analog + digital, 2nd city in large) | – | everyone |
| Today (new leads, open chats, tasks due + late, visits) | `GET /analytics/command-center?period=day` | `read_inbox` |
| Funnel (leads per stage, lost hidden) | same snapshot, `pipeline` | `read_analytics` (owner / admin / manager) |
| Target (ring of today's work target + Won today) | `GET /work-targets/progress?periodType=day` + snapshot | everyone |
| Tasks (today + late, mine) | `GET /tasks?tab=agent&segment=today&mine=true` | everyone |
| Waiting (escalations: need a person / being handled) | `GET /admin/escalations/counts` | `read_inbox` |
| AI use (credits today / month / left, never money) | `GET /ai/credits/summary` | owner / admin (server-guarded) |
| Calendar (today's follow-ups and tasks) | `GET /calendar/events?from&to` | everyone |
| Note (sticky note) | localStorage with the layout | everyone |
| Dashboard (chosen / pinned custom dashboard) | `GET /custom-dashboards` | everyone (server filters by visibility) |
| Unread chats (count + 3 newest, name and last line; a row opens Inbox on that chat) | `GET /inbox/conversations?status=unread&sort=last_message&limit=3` | `read_inbox` (agent: own chats) |
| Follow-ups (due today / late; large: first 5 leads) | `GET /v1/followups/monitor/summary` + `GET /v1/followups?view=today` | `manage_leads` (team-scoped) |
| Needs you (escalations + discount approvals, oldest first; a row opens its queue) | `GET /admin/escalations?status=needs_agent&sort=paused_longest&limit=5` + `GET /v1/approvals` | `read_inbox`; approvals only with `manage_workflows` |
| Factory today (FMS slips due / late / blocked, low stock; large: blocked steps) | `GET /operations/factory-today` (read only, added for this widget) | `view_operations`; worker: own slips; low stock owner / admin |
| Calls today (calls, connected %, talk time; large: per agent) | `GET /agent-reports/calls/summary?from&to` | everyone (agent: own row) |
| AI employees (working / waiting / asleep, holds; a row opens that desk) | `useEmployeeRoster()` (`/assistant/employees`, v2 summaries, runs) | owner / admin (same as the side dock) |

Default desktop per role (`defaultWanted()` in `layout-store.ts`, both side columns full to row 6,
mediums first and smalls last so nothing leaves a hole): owner / admin = Today, Unread chats,
AI employees, Factory today, Calls today, Needs you, Clock; manager = Today, Unread chats,
Follow-ups, Calls today, Funnel, Needs you, Clock; agent = Tasks (large), Unread chats,
Follow-ups, Today, Clock, Target. A widget the member can't see is replaced from a fill list.
Saved desktops are kept; **Reset** gives the new default.

Notes:
- "Visits" = leads in stages whose name contains "visit"; an org without such a stage gets
  "Calls" (today's calls) in that tile.
- Custom dashboards are HTML pages, so the Dashboard widget shows the dashboard (icon, name,
  update time, description) and opens it; it does not extract one metric from the page.

## Story / screenshots (what is mocked)

- Dev page: `/dev/desktop-widgets?role=owner|manager|agent[&edit=1][&gallery=1]` (404 on prod
  unless `NEXT_PUBLIC_DESKTOP_WIDGETS_STORY=1`). It fakes the signed-in member in memory only.
- Mocks: `tests/desktop-os/widgets.mocks.ts` → `mockWidgetApis(page, { empty?, fail? })` answers
  every `/api/**` call from `tests/desktop-os/fixtures/widgets/*.json` (command-center, AI credits
  summary, escalation counts, tasks, calendar events, work targets, custom dashboards,
  app-language); other `/api` calls get `{}`.
- Spec: `tests/desktop-os/widgets.story.spec.ts` (owner, agent permissions, empty states, edit mode +
  size menu, gallery, balanced columns / square smalls / nothing over the agent, live size preview,
  poof + Arrange). Before / after shots of the polish: `docs/desktop-os/media/widgets-polish/`. Screenshots in `test-results/desktop-os/`.
  `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test tests/desktop-os --trace off`
  in a cloud session.
