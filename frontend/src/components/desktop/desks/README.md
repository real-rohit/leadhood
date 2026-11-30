# Desktop OS · Dashboard desks

A desk = a named set of custom dashboards (shown live, large) + desktop widgets for one job.
Presets: **Owner desk** (Today, Funnel, Waiting, Target, AI use + the owner's pinned / newest
dashboards), **Factory desk** (Block Arrival, Block Cost & Recovery, Cutting Main Forma, Chemical
Stock) and **Calling desk** (Calling Team, Senior Calling Desk, Follow-up & Bot), matched by name;
missing dashboards are skipped. They are offered until the org saves its own.

- Spaces: desks sit right after the main desktop in `EmployeeSpaces` (`desks` prop, space id
  `desk:<id>`), so the same swipe, Ctrl+← / →, Spaces indicator and dots move between them.
- `DeskDesktop`: the desk on the widget grid (`widgets/grid.ts` `pack`, no centre cell), a
  "My desktop" pill and the desk switcher (other desks, "Edit desks" for owner / admin).
- `DeskSwitcherMenu` (`DeskSwitcher.tsx`): the desk picker menu (tick on the open desk, "Edit desks" / "Create a desk"),
  shared by DeskDesktop's title pill and the Classic home.
- Classic mode: `classic/ClassicHome.tsx` on `/dashboard` shows "My widgets" + one tab per desk (more under
  "More desks") with `DeskDesktop surface="page"`; widget taps open pages (`widgets/app-href.ts`).
- `DeskEditor`: name, dashboards (max 8, in order), widgets + size, roles, members.
- Agent: "show me factory desk" / "factory desk dikhao" (`agentIntents.ts`) → `openApp('desk:factory')`
  → the shell finds the desk by name.

Server: `backend/src/modules/custom-dashboards/dashboard-desks.*`. Definitions on
`organizations.settings.dashboardDesks` (owner / admin edit); desks given to one member on their
membership settings `desktopDesks.ids` (member config; `get_member_config` shows
`dashboardDeskIds`). A member sees a desk for their role, by name or given to them; owner / admin
see all. Each desk lists only the dashboards the member can already open, and widgets follow
the widget registry's `canSee`. MCP: `list_dashboard_desks`, `save_dashboard_desk`,
`assign_dashboard_desk`, `delete_dashboard_desk`. Test: `tests/desktop-os/desks.spec.ts`.
