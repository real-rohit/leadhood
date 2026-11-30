'use client';

/** Window events that open Customize desktop and the Desktop tour from anywhere (menu, agent, MCP). */
export const OPEN_CUSTOMIZE_EVENT = 'vq-desktop:customize';
export const START_TOUR_EVENT = 'vq-desktop:tour';

export type CustomizeTab = 'look' | 'dock' | 'apps' | 'menubar' | 'widgets' | 'desks' | 'shortcuts' | 'notifications' | 'team';

export function openCustomize(tab?: CustomizeTab) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_CUSTOMIZE_EVENT, { detail: { tab } }));
}

/** `fromStart`: begin again at the welcome step (Help → Take the tour); else resume where it was left. */
export function startTour(fromStart = true) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(START_TOUR_EVENT, { detail: { fromStart } }));
}
