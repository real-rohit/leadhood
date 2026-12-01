# VentaIQ Desktop mode (beta) — "agent-first business operating system"

Branch: `claude/desktop-os` (experimental; not on master, not deployed, not on the landing page).

## What was built (prototype)

Built in five parallel sessions and merged here: the core (this branch: registry, shell, dock,
Launchpad, windows, agent chat, Desktop switch, coach marks, `types.ts` / `desktopBus`) plus four
modules — `menubar/` (`claude/desktop-os-menubar`), `widgets/` (`claude/desktop-os-widgets`),
`employees/` (`claude/desktop-os-employees`) and `agent-cursor/` (`claude/desktop-os-cursor`).
Each module has its own README. Modules reach the shell through `desktopBus`
(`frontend/src/components/desktop/types.ts`: `openApp(id)`, `openAgent(prompt?)`, `closeApp()`) or
their window events, which the shell also listens to.

Switch: **My Preferences → "Desktop mode (beta)"** (per member, default **off**; the old sidebar stays the
default). The header's My Preferences button now shows for everyone so the switch can be found.
"Leave Desktop mode" is in the menu bar's name menu.

| Area | What works | Code |
| --- | --- | --- |
| App registry | The sidebar's whole nav list + permission checks moved into one hook; the sidebar, dock and Launchpad all read it, so an agent sees only apps they may open. Sidebar unchanged. | `frontend/src/components/desktop/useAppRegistry.tsx`, `app/dashboard/layout.tsx` |
| Desktop | Stone wallpaper made in code (5: Dusk navy marble with gold veins (default), Makrana, Jade, Sandstone, Galaxy granite), light / dark appearance, accent follows the wallpaper; the agent in the centre (polished-stone orb that breathes / listens / thinks, greeting, chat, suggestion chips), widgets around it on a strict 12 × 8 grid, first-run 3-step coach mark (Dock / Agent / Launchpad). Design plan: [`design-polish.md`](design-polish.md). | `DesktopShell.tsx`, `Wallpaper.tsx`, `look.ts`, `DesktopOrb.tsx`, `DesktopAgent.tsx`, `CoachMarks.tsx` |
| Menu bar (module) | 28 px macOS bar: logo menu (preferences → the modal with the Desktop switch, switch business, lock, log out), app name, Go / Help menus, agent status dot (pulses while the AI cursor works), AI credits meter, notifications, WhatsApp numbers, language, search (= Launchpad), clock → Control Center. | `menubar/` |
| Widgets (module) | Clock, Today, Funnel, Target, Tasks, Waiting, AI use, Note… around the agent (static centre cell); right-click → size / Edit widgets (jiggle, drag) → Add widget gallery with live previews. Counts only. | `widgets/` |
| Dock | Always visible, magnification (`motion` springs, cosine falloff, 48→80 px, 140 px reach), tooltips, open-app dots, badges (tasks / escalations / approvals), drag to reorder (`@dnd-kit`), drag up >80 px → removed with a "poof", right-click → Open / Remove from Dock, roving tab-index + focus magnification. **Agent (first), Launchpad and Settings can never be removed**: a drag shakes the icon with "Settings always stays in the Dock", the right-click Remove is disabled. Settings = org Settings for owner/admin, Team for managers, **Profile settings** (My Preferences) for agents. | `Dock.tsx` |
| Agent in the dock | Hover the Agent → glass chat popover (same conversation as the centre agent); click pins it open; Esc / click outside closes. | `Dock.tsx`, `DesktopAgent.tsx` |
| Launchpad | Every app (grouped like the sidebar), search (Enter opens the first hit), Ctrl/⌘ + K or F4, blur veil + grid scale 1.1→1 + 15 ms icon stagger (capped 150 ms). Right-click → Keep in / Remove from Dock; drag an icon onto the dock to pin it. | `Launchpad.tsx` |
| Mission Control | F3, Ctrl + ↑ or a three-finger swipe up: the open window steps back live (window-fx). | `window-fx/MissionControl.tsx` |
| App windows | Today's pages open inside a window that zooms out of the icon that was clicked and back into its dock icon on close. Traffic lights: close, **minimise into the dock with the Genie** (window-fx: WebGL2 mesh, `modern-screenshot` photo warmed while the pointer reaches the lights; Shift + click = slow motion) or the **Scale** effect (My Preferences → Desktop; also the fallback on low-end devices, slow photos and reduced motion), full size (double-click the title bar too). Clicking the dock icon restores it (genie backwards). An app that is not kept in the dock shows there while it runs. Ctrl/⌘ + W closes. Links/URLs open in the window too. A page that crashes shows an error card inside its window instead of taking the desktop down. | `AppWindow.tsx`, `WindowErrorBoundary.tsx` |
| Agent takes control (module) | AI cursor that glides, clicks (ripple) and types on the real page, big narration line, **Pause · Take over · Stop**; real mouse/key/scroll pauses it, Esc stops. The dock/desktop agent turns "Find leads from <city>" / "Open <app>" into a run (`agentIntents.ts`); everything else goes to the real agent. `toolCallAdapter.ts` is the seam for server tool calls. | `agent-cursor/`, `agentIntents.ts` |
| AI employees (module) | Left side dock (magnifies, status dots, waiting badges, + hire), each employee's own desktop (Waiting for you with Approve/Reject, Today's work, Money used today, Report card, Diary, Last actions, chat), Spaces: slide between desktops by click, two-finger swipe, Ctrl+←/→ or the dots. Owner/admin only. | `employees/` |
| Phone (<768 px) | No magnification; bottom tab bar: 2 pins, the Agent in the centre, Apps (Launchpad), Settings. Windows open full-screen from the bottom; widgets stack. | `MobileTabBar.tsx` |
| Motion | All durations/springs/curves in `design/tokens.json → motion.desktop` (`npm run tokens:gen` → `desktopMotion` + `--motion-desktop-*`); `components/desktop` is now in the motion lint. `MotionConfig reducedMotion="user"`; the member's Animations switch / OS reduced motion zero the CSS durations. | `design/tokens.json`, `scripts/gen-design-tokens.mjs`, `scripts/check-motion-literals.mjs` |
| Text | Everything in English + `webDesktop.*` (Hinglish, Hindi) + all 9 other languages. | `frontend/src/i18n/app/webDesktop.ts`, `frontend/public/i18n/*.json` |

New packages (exact, ≥2 weeks old): `motion@14.7.1`, `@dnd-kit/core@6.3.1`, `@dnd-kit/sortable@10.0.0`,
`@dnd-kit/utilities@3.2.2`, `react-grid-layout@2.3.0`.

## What is mocked / prototype-only

- **Storage**: the Desktop switch, dock pins, coach-mark "seen", widget layout and menu-bar quick settings live in
  `localStorage` (`vq.desktop.*`). One browser only.
- **Menu bar quick settings** "AI replies in my chats", "Do not disturb" and "Sounds" are only saved and
  sent as events (no per-member endpoint yet).
- **Agent driving**: the cursor runs come from a local phrase matcher (`agentIntents.ts`), not from the
  server agent. The engine (`agent-cursor/`) is real and drives the real DOM.
- **Demo media**: recorded against `next dev` with every `/api/**` call answered by
  `frontend/tests/desktop-os/fixtures.mjs` (owner "Ankit Sharma", org "Stone Expert", 12 leads, 3 AI
  employees, runs/holds/diary/budget). No backend or DB in the cloud box.
- **Desktop look** (wallpaper, appearance, minimise effect) lives in `localStorage` (`vq.desktop.look.<userId>`).
- Not built yet: multiple windows at once (Mission Control shows the one window), Stage Manager, free resize of widgets (size menu
  only, by design), drag from Launchpad on touch.

## Open decisions for the owner

1. Should Desktop mode be the default for new members one day, or stay opt-in?
2. Default dock pins per role (owner vs agent vs factory worker)?
3. Agent "take control" permissions: which screens/actions may the AI click without asking (sending,
   deleting and money actions must always ask first)?
4. AI employee desktops for managers/agents (today owner/admin only)?
5. Phone: is this the PWA/web only, or should the Flutter app get the same desktop?

## Phases to make it real

1. **Storage + MCP** — move `desktopMode`, `dockPins`, `widgets` into the member's app config (same place as
   `aiAgent`, `aiAgentMotion`), add `get_member_config` / `save_member_config` fields + MCP hints, so the AI
   can set up someone's desktop ("pin Proformas for Rohit"). Migrate localStorage once on first load.
2. **Real agent driving** — let `/assistant/chat` return `ui_actions` blocks (open_app, click, type,
   select, scroll, wait_for) built on WebMCP page tools (`components/webmcp/WebMcpBridge.tsx`); map them to
   `AgentStep[]`; keep the pause-on-input / Esc / Take over contract; log every run to the agent journal.
   Evaluate `@page-agent/page-controller` for robust element finding.
3. **Widgets data** — a small `/desktop/widgets` endpoint (or reuse `/analytics/command-center`) per widget
   type; custom-dashboard tiles as widgets; per-role widget presets; widget store.
4. **Windows** — several windows, minimise to dock with the genie, window snapping, remember last open apps.
5. **Mobile app** — Flutter: agent home + tab bar mirroring this layout (`mobile/**`, needs an APK build).
6. **Landing page** — only after the owner says it is no longer experimental.

## Media (docs/desktop-os/media)

Polish pass ("Kishangarh Dusk", see `design-polish.md`). Screenshots 1440×900 @2x (PNG, palette-quantised to keep
the folder small): `01-desktop-agent-widgets`, `01-desktop-agent-widgets-edited`, `02-dock-magnification`,
`03-dock-settings-stays`, `04-launchpad`, `05-app-open-leads`, `05b-genie-minimize`, `06-dock-agent-chat`,
`07-agent-cursor-narrating`, `08-widget-size-menu`, `08a-widgets-edit`, `08b-widget-gallery`,
`09-ai-employee-strip`, `10-ai-employee-desktop`, `10b-ai-employee-waiting`, `13-menubar-control-center`,
`13b-menubar-go-menu`, `14-wallpaper-makrana`, `14b-wallpaper-galaxy`, `14c-wallpaper-jade`, `00-coach-mark-*`,
`11-mobile-tab-bar`, `12-mobile-apps` (iPhone 15 Pro). `05b-genie-minimize` is 1× (headless Chromium does not
present the genie canvas in a 2× screenshot; real browsers do). Before / after: `before-desktop` / `compare-desktop`,
`before-launchpad` / `compare-launchpad`.
Videos (H.264, 1440×900, 30 fps): `video-1-dock`, `video-2-launchpad` (open → genie → restore),
`video-3-agent`, `video-4-widgets`, `video-5-employees`, `video-6-hero` (the best moments cut together).

Re-record: `cd frontend && npx next build && npx next start -p 3001` (smoother than dev), then
`WEB_URL=http://localhost:3001 node tests/desktop-os/record-demo.mjs shots` and `node tests/desktop-os/record-demo.mjs video all`
(raw `.webm` in `/tmp/desktop-os-raw`), then per file:
`ffmpeg -ss $(cat N.trim) -i N.webm -vf "fps=30,format=yuv420p" -c:v libx264 -crf 22 -movflags +faststart -an video-N.mp4`.
