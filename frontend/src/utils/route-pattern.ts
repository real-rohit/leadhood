/**
 * Pathname → route pattern for App usage: `/dashboard/leads/3f2b…` → `/dashboard/leads/[id]`.
 * Never keeps ids, query strings or hashes. Same rules as the backend (screen-views.util.ts).
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEGMENT_RE = /^(\[id\]|[a-z0-9][a-z0-9_-]{0,59})$/i;

function looksLikeId(segment: string): boolean {
  if (UUID_RE.test(segment)) return true;
  if (/^\d+$/.test(segment)) return true;
  if (/^[0-9a-f]{16,}$/i.test(segment)) return true;
  return segment.length >= 20 && /\d/.test(segment) && /[a-z]/i.test(segment) && !segment.includes('-');
}

export function toRoutePattern(pathname: string | null | undefined): string | null {
  if (!pathname) return null;
  const path = pathname.split(/[?#]/)[0];
  const segments = path.split('/').filter(Boolean);
  if (segments[0] !== 'dashboard' || segments.length > 8) return null;
  const out: string[] = [];
  for (const raw of segments) {
    let seg: string;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (looksLikeId(seg)) seg = '[id]';
    // A segment with other text (a name, a search) is not a route we can keep.
    if (!SEGMENT_RE.test(seg)) seg = '[id]';
    out.push(seg);
  }
  const pattern = `/${out.join('/')}`;
  return pattern.length <= 200 ? pattern : null;
}
