import type { ReactNode } from 'react';

/** One row of a menu. `divider: true` draws a line instead. */
export interface MenuBarItem {
  id: string;
  label?: string;
  icon?: ReactNode;
  /** Shown on the right, e.g. "Ctrl+K". */
  shortcut?: string;
  disabled?: boolean;
  divider?: boolean;
  /** A small grey heading row (not selectable), like macOS section titles. */
  section?: boolean;
  /** Ticked row (radio / check). */
  checked?: boolean;
  /** Rows of a submenu: the row shows ▸ and opens it on hover or →. */
  submenu?: MenuBarItem[];
  onSelect?: () => void;
}

/** One top menu (File / View / Help style). */
export interface MenuBarMenu {
  id: string;
  label: string;
  items: MenuBarItem[];
}

/** An app the default "Go" menu lists. */
export interface MenuBarApp {
  id: string;
  label: string;
  icon?: ReactNode;
}
