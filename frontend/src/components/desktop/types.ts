'use client';

/**
 * Desktop mode (beta): the shared contract between the core shell and its modules
 * (menubar/, widgets/, employees/, agent-cursor/).
 *
 * - `DesktopApp`: an app as modules see it (built from `useAppRegistry`).
 * - `DockItem`: one dock slot; `locked` items (Agent, Launchpad, Settings) can never be removed.
 * - `desktopBus`: openApp(id) / openAgent(prompt?) / closeApp(). The shell installs the handlers;
 *   modules call it (or fire their window events, which the shell also listens to).
 */
import type { ReactNode } from 'react';

export type DesktopApp = {
  id: string;
  label: string;
  href: string;
  icon: ReactNode;
  /** Mantine theme colour name of the icon tile (never a literal). */
  color: string;
  group: string;
};

export type DockItem = { appId: string; locked?: boolean };

export type DesktopBusHandlers = {
  /** Open an app by id (registry id or a module alias such as `chats`, `whatsapp`, `ai-credits`). */
  openApp: (id: string, extra?: Record<string, string>) => void | Promise<void>;
  /** Open the agent chat; with a prompt, also send it. */
  openAgent: (prompt?: string) => void;
  /** Close the open app window (back to the desktop). */
  closeApp: () => void;
};

let handlers: Partial<DesktopBusHandlers> = {};

export const desktopBus: DesktopBusHandlers & { install: (h: DesktopBusHandlers) => () => void } = {
  openApp: (id, extra) => handlers.openApp?.(id, extra),
  openAgent: (prompt) => handlers.openAgent?.(prompt),
  closeApp: () => handlers.closeApp?.(),
  /** The shell installs its handlers once; returns the uninstall. */
  install: (h) => {
    handlers = h;
    return () => {
      if (handlers === h) handlers = {};
    };
  },
};
