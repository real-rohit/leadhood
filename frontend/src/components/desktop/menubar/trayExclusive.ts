'use client';

import { useEffect } from 'react';

/** Fired with the id of a tray / menu-bar popover that just opened (critique #18: one at a time). */
const TRAY_POPOVER_EVENT = 'vq:tray-popover';

export function announcePopover(id: string) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(TRAY_POPOVER_EVENT, { detail: id }));
}

/** Closes this popover when another one opens. */
export function useCloseOnOtherPopover(id: string, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const on = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== id) close();
    };
    window.addEventListener(TRAY_POPOVER_EVENT, on);
    return () => window.removeEventListener(TRAY_POPOVER_EVENT, on);
  }, [id, open, close]);
}
