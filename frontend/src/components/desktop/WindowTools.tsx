'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** The slot in a desktop window's title bar (AppWindow.tsx) that a page can put its toolbar into. */
export const WINDOW_TOOLS_ID = 'vq-window-tools';

/**
 * The title-bar slot of the desktop window this page is shown in, or null (classic mode, phone,
 * no window). A page renders its toolbar into the slot when there is one, so the window has one
 * header instead of a title bar plus a toolbar row.
 */
export function useWindowToolsSlot(): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const find = () => setSlot(document.getElementById(WINDOW_TOOLS_ID));
    find();
    // The window mounts its bar in the same commit as the page; check once more after paint.
    const raf = requestAnimationFrame(find);
    return () => cancelAnimationFrame(raf);
  }, []);
  return slot;
}

/** Puts `children` into the window's title bar when there is one; otherwise renders nothing. */
export function WindowTools({ slot, children }: { slot: HTMLElement | null; children: ReactNode }) {
  return slot ? createPortal(children, slot) : null;
}
