/**
 * The organization this browser tab works in.
 *
 * `sessionStorage` is per tab, so two tabs can sit in two different orgs.
 * `localStorage` only remembers the last org used: a new tab copies it on
 * its first read, and every switch updates it.
 */
const STORAGE_KEY = 'organizationId';

function readSession(): string | null {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function readLocal(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

let seeded = false;

export function getActiveOrgId(): string | null {
  if (typeof window === 'undefined') return null;
  const current = readSession();
  if (current) return current;
  if (seeded) return null;
  // First read in this tab: start from the org last used in any tab.
  seeded = true;
  const last = readLocal();
  if (last) {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, last);
    } catch {
      // Storage blocked: fall through and use the remembered org this time.
    }
  }
  return last;
}

/** Set (or clear with null) this tab's org. A set also becomes the "last used" org for new tabs. */
export function setActiveOrgId(id: string | null): void {
  if (typeof window === 'undefined') return;
  // A set or a clear is a deliberate choice: do not re-seed from localStorage afterwards.
  seeded = true;
  try {
    if (id) window.sessionStorage.setItem(STORAGE_KEY, id);
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  try {
    if (id) window.localStorage.setItem(STORAGE_KEY, id);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

/** True when the server rejected the request because the user is not a member of the org it named. */
export function isNotMemberError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    status?: number;
    message?: string;
    response?: { status?: number; data?: { message?: unknown } };
  };
  const status = e.status ?? e.response?.status;
  if (status !== 403) return false;
  const raw = e.response?.data?.message ?? e.message ?? '';
  const message = Array.isArray(raw) ? raw.join(' ') : String(raw);
  return /not a member/i.test(message);
}
