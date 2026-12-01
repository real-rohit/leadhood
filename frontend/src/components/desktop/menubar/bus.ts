'use client';

/**
 * Link to the Desktop OS shell. The core session publishes `desktopBus` in
 * `components/desktop/types.ts`; until that lands (and as the fallback the shell can listen to)
 * the menu bar sends window events named `vq-desktop`:
 *   { type: 'openApp', id } | { type: 'openAgent', prompt? } | { type: 'closeApp' }
 *   | { type: 'spotlight' } | { type: 'lock' } | { type: 'prefs', key, value }
 * and listens for `{ type: 'agentState', working }` from the agent.
 */
import { useEffect, useState } from 'react';

export const DESKTOP_EVENT = 'vq-desktop';

export type DesktopEvent =
  | { type: 'openApp'; id: string }
  | { type: 'openAgent'; prompt?: string }
  | { type: 'closeApp' }
  | { type: 'spotlight' }
  | { type: 'lock' }
  | { type: 'prefs'; key: string; value: unknown }
  | { type: 'agentState'; working: boolean };

/** The shell's bus as the core session will publish it (only what the menu bar uses). */
export interface DesktopBusLike {
  openApp: (id: string) => void;
  openAgent: (prompt?: string) => void;
  closeApp: () => void;
}

export function emitDesktop(event: DesktopEvent) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<DesktopEvent>(DESKTOP_EVENT, { detail: event }));
}

/** Menu bar → shell. Pass the core `desktopBus` as `bus` once it exists; events are always sent. */
export function makeBus(bus?: Partial<DesktopBusLike>): DesktopBusLike {
  return {
    openApp: (id) => {
      bus?.openApp?.(id);
      emitDesktop({ type: 'openApp', id });
    },
    openAgent: (prompt) => {
      bus?.openAgent?.(prompt);
      emitDesktop({ type: 'openAgent', prompt });
    },
    closeApp: () => {
      bus?.closeApp?.();
      emitDesktop({ type: 'closeApp' });
    },
  };
}

/** True while the agent says it is working (`agentState` events). */
export function useAgentWorking(): boolean {
  const [working, setWorking] = useState(false);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<DesktopEvent>).detail;
      if (d?.type === 'agentState') setWorking(Boolean(d.working));
    };
    window.addEventListener(DESKTOP_EVENT, on);
    return () => window.removeEventListener(DESKTOP_EVENT, on);
  }, []);
  return working;
}
