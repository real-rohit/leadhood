'use client';

/**
 * Screen-view tracking for App usage (owner page): which screen a member has open and for how
 * long it was visible. Kept: the route pattern (`/dashboard/leads/[id]`), the shell (classic or
 * Desktop mode), the start time and the visible seconds. Never ids, query strings or content.
 *
 * In Desktop mode the focused app window is the screen; with no window showing (closed or
 * minimised) the member is on the desktop itself, recorded as `/dashboard`.
 *
 * Rows wait in memory and go out every ~60 s, on a screen change and on pagehide / tab hidden
 * (fetch keepalive, so the last screen is not lost). Time pauses while the tab is hidden.
 */
import { useEffect } from 'react';
import { resolveBaseUrl } from '@/utils/api';
import { getActiveOrgId } from '@/utils/active-org';
import { toRoutePattern } from '@/utils/route-pattern';

type Shell = 'classic' | 'desktop';
type Row = { route: string; shell: Shell; startedAt: string; seconds: number };
type Current = {
  route: string;
  shell: Shell;
  orgId: string;
  startedAt: number;
  visibleMs: number;
  visibleSince: number | null;
};

const SEND_EVERY_MS = 60_000;
const MAX_ROWS = 50;
/** Under a second is a redirect, not a visit. */
const MIN_VISIBLE_MS = 1_000;

const queue = new Map<string, Row[]>();
let current: Current | null = null;

function visibleMsOf(c: Current, now: number) {
  return c.visibleMs + (c.visibleSince !== null ? now - c.visibleSince : 0);
}

function endCurrent(now = Date.now()) {
  const c = current;
  current = null;
  if (!c) return;
  const ms = visibleMsOf(c, now);
  if (ms < MIN_VISIBLE_MS) return;
  const rows = queue.get(c.orgId) ?? [];
  rows.push({
    route: c.route,
    shell: c.shell,
    startedAt: new Date(c.startedAt).toISOString(),
    seconds: Math.min(14_400, Math.round(ms / 1000)),
  });
  queue.set(c.orgId, rows);
}

function send() {
  if (typeof window === 'undefined' || !queue.size) return;
  let token: string | null = null;
  try {
    token = window.localStorage.getItem('accessToken');
  } catch {
    token = null;
  }
  if (!token) {
    queue.clear();
    return;
  }
  const base = resolveBaseUrl();
  for (const [orgId, rows] of queue) {
    for (let i = 0; i < rows.length; i += MAX_ROWS) {
      const views = rows.slice(i, i + MAX_ROWS);
      // keepalive survives the page closing; the body stays well under its 64 KB limit.
      void fetch(`${base}/screen-views`, {
        method: 'POST',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'x-organization-id': orgId,
          'ngrok-skip-browser-warning': 'true',
        },
        body: JSON.stringify({ views }),
      }).catch(() => undefined);
    }
  }
  queue.clear();
}

function start(route: string, shell: Shell, orgId: string) {
  const now = Date.now();
  const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
  current = { route, shell, orgId, startedAt: now, visibleMs: 0, visibleSince: visible ? now : null };
}

/**
 * Mount once (dashboard layout). `pathname` is the route on screen; `desktop` = Desktop mode on;
 * `desktopWindowShowing` = an app window is open and not minimised.
 */
export function useScreenViews({
  pathname,
  desktop,
  desktopWindowShowing,
  enabled,
}: {
  pathname: string | null;
  desktop: boolean;
  desktopWindowShowing: boolean;
  enabled: boolean;
}) {
  const route = desktop && !desktopWindowShowing ? '/dashboard' : toRoutePattern(pathname);
  const shell: Shell = desktop ? 'desktop' : 'classic';

  // A new screen: close the last one and send what is waiting.
  useEffect(() => {
    const orgId = getActiveOrgId();
    if (!enabled || !route || !orgId) return;
    if (current && current.route === route && current.shell === shell && current.orgId === orgId) return;
    endCurrent();
    send();
    start(route, shell, orgId);
  }, [enabled, route, shell]);

  // Signed out / layout gone: close the screen.
  useEffect(() => {
    if (enabled) return;
    endCurrent();
    send();
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const onVisibility = () => {
      const c = current;
      if (!c) return;
      const now = Date.now();
      if (document.visibilityState === 'hidden') {
        if (c.visibleSince !== null) {
          c.visibleMs += now - c.visibleSince;
          c.visibleSince = null;
        }
        // The tab may never come back: send what is waiting (the open screen is paused, so a
        // tab switch does not count as a new open).
        send();
      } else if (c.visibleSince === null) {
        c.visibleSince = now;
      }
    };
    const onPageHide = () => {
      endCurrent();
      send();
    };
    const timer = window.setInterval(send, SEND_EVERY_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [enabled]);
}
