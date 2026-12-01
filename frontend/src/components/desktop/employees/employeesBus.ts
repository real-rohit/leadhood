'use client';

/**
 * Tiny event channel for the employees module until the core shell's `desktopBus`
 * (components/desktop/types.ts) lands; the events ride on window so the shell can listen today.
 *   - `vq-desktop:employee-open`  detail { employeeId }   a dock icon was clicked
 *   - `vq-desktop:space`          detail { spaceId }      the visible desktop changed ('main' or an employee id)
 */
export const EMPLOYEE_OPEN_EVENT = 'vq-desktop:employee-open';
export const SPACE_EVENT = 'vq-desktop:space';

export function emitDesktop(name: typeof EMPLOYEE_OPEN_EVENT | typeof SPACE_EVENT, detail: Record<string, string>) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(name, { detail }));
}
