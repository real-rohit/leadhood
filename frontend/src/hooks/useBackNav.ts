'use client';

import { useCallback, useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';

/**
 * A page's own "← Back" returns to the screen the user came from (a dashboard,
 * Tasks, the Leads list…) instead of a fixed one.
 *
 * Each history entry carries how many in-app pages are under it (__viqDepth):
 * a push adds one, a replace (redirects, filter changes) keeps it. The browser
 * keeps it with the entry, so its own Back/Forward and a reload stay right.
 * Depth 0 = opened directly (a link, a new tab): Back goes to the fallback.
 */
const KEY = '__viqDepth';

type Patched = History['pushState'] & { __viqBack?: true };

function depthOf(state: unknown): number {
  const d = state && typeof state === 'object' ? (state as Record<string, unknown>)[KEY] : undefined;
  return typeof d === 'number' && d > 0 ? d : 0;
}

function withDepth(data: unknown, depth: number) {
  return { ...(data && typeof data === 'object' ? data : {}), [KEY]: depth };
}

/** Next.js navigates through window.history, so stamping its calls covers every page change. */
function install() {
  const h = window.history;
  if ((h.pushState as Patched).__viqBack) return;
  const push = h.pushState.bind(h);
  const replace = h.replaceState.bind(h);
  const patchedPush: Patched = (data, unused, url) => push(withDepth(data, depthOf(h.state) + 1), unused, url);
  const patchedReplace: Patched = (data, unused, url) =>
    replace(withDepth(data, depthOf(data) || depthOf(h.state)), unused, url);
  patchedPush.__viqBack = true;
  patchedReplace.__viqBack = true;
  h.pushState = patchedPush;
  h.replaceState = patchedReplace;
}

// As soon as the layout's code loads — before the router's first replace on a
// reload, which would otherwise drop the depth the entry had.
if (typeof window !== 'undefined') install();

/** Mounted once in the dashboard layout. Re-checked on each page change in case
 *  the router restored the plain functions (it does on remount / hot reload). */
export function useTrackBackNav() {
  const pathname = usePathname();
  useEffect(() => {
    install();
  }, [pathname]);
}

/** Whether Back will return to a previous in-app page (for its label). */
export function hasBackNav() {
  return typeof window !== 'undefined' && depthOf(window.history.state) > 0;
}

/** Back to the previous in-app page; with none (opened directly), [fallback]. */
export function useBackNav(fallback: string) {
  const router = useRouter();
  return useCallback(() => {
    if (hasBackNav()) router.back();
    else router.push(fallback);
  }, [router, fallback]);
}
