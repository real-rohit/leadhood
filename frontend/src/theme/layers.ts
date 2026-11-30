/**
 * The one stacking scale for the whole web app (desktop mode and the classic pages).
 *
 * Every z-index lives here. CSS reads them as `var(--vq-z-<name>)` (emitted on :root by the
 * MantineProvider's cssVariablesResolver in providers/index.tsx); TS reads `Z.<name>`.
 * Mantine's own layers (Modal, Drawer, Popover, Menu, Combobox/Select, Tooltip, date pickers,
 * notifications) take their defaults from this scale in the theme, so a component never needs
 * its own zIndex prop: drop it and let the default hold.
 *
 * Order, bottom to top (docs: side-session note layering.md):
 *   desktop chrome (wallpaper … agent actions, all < 100)
 *   < desktop panels (menu-bar panels, widget sheets and menus, window effects; 300–499)
 *   < modals (1000) < floating UI: menus, popovers, selects, date pickers, tooltips (1100)
 *   < toasts (1200) < coach marks (1300) < lock screen (1400) < the AI cursor (top).
 *
 * Floating sits ABOVE modals on purpose: a Select inside a modal must open over that modal.
 * Desktop windows are a stacking context at `windows` and never go higher, so anything a page
 * portals out of a window (to <body>) is always over every window, the Launchpad and the dock.
 * Rule for new code: never type a number. Pick a layer; for "just above my sibling" inside
 * one component use calc(var(--vq-z-x) + 1).
 */
export const Z = {
  /** Desktop surface: wallpaper and the widget grid. */
  desktop: 0,
  widgets: 10,
  /** The top drawer of desks. Closes whenever a window, the Launchpad or Mission Control shows. */
  deskDrawer: 28,
  /** The app window (one stacking context; focus never lifts it above the chrome below). */
  windows: 30,
  /** Mission Control lifts the window into 35–38. */
  missionControl: 35,
  /** Bottom-left tray (status items). Its panels live inside it, so it lifts to trayOpen while one is open. */
  tray: 40,
  deskKnob: 45,
  launchpad: 50,
  /** AI-employee strip on the left edge. */
  sideDock: 55,
  dock: 60,
  /** Minimise "genie" overlay. */
  genie: 65,
  /** Small chrome popovers (phone agent chat) and phone windows. */
  chromePopover: 70,
  phoneTabBar: 80,
  /** The agent's floating action cards. */
  agentActs: 90,
  /** Poof / short effects above all chrome. */
  effects: 200,
  /** The tray while one of its panels (Control / Notification Center, a menu) is open. */
  trayOpen: 300,
  /** Desktop panels: menu bar, its dropdowns and Control / Notification Center, widget sheets. */
  desktopPanel: 300,
  /** Widget context menus (and their scrim one below). */
  desktopMenu: 400,
  /** Window open / close effect canvas. */
  windowFx: 420,
  /** Mantine Modal, Drawer, Overlay (and every page's own full-screen sheet). */
  modal: 1000,
  /** Menus, popovers, Select / Combobox, date pickers, hover cards, tooltips. */
  floating: 1100,
  /** Mantine notifications (toasts). */
  toast: 1200,
  /** First-run coach marks: above everything they point at. */
  coach: 1300,
  /** Menu-bar lock screen. */
  lock: 1400,
  /** The AI's on-screen cursor: always the top. */
  agentCursor: 2147483000,
} as const;

export type Layer = keyof typeof Z;

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** `--vq-z-<layer>` for every layer, plus Mantine's own z-index variables pointed at the scale. */
export function layerCssVariables(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(Z)) out[`--vq-z-${kebab(k)}`] = String(v);
  out['--mantine-z-index-modal'] = String(Z.modal);
  out['--mantine-z-index-popover'] = String(Z.floating);
  return out;
}
