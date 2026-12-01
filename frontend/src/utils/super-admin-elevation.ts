/**
 * Super Admin gate (plan 9.3): the elevation token of this browser tab.
 *
 * Kept in `sessionStorage` only, so it belongs to this one tab and ends when the tab closes.
 * The server checks it on every request (user + browser + gate org + expiry); this file just
 * carries it.
 */
const STORAGE_KEY = 'superAdminElevation';
export const ELEVATION_HEADER = 'x-super-admin-elevation';

export interface StoredElevation {
  token: string;
  expiresAt: string;
}

export function getElevation(): StoredElevation | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredElevation;
    if (!parsed?.token || !parsed.expiresAt) return null;
    if (new Date(parsed.expiresAt).getTime() <= Date.now()) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getElevationToken(): string | null {
  return getElevation()?.token ?? null;
}

export function setElevation(value: StoredElevation | null) {
  if (typeof window === 'undefined') return;
  try {
    if (value) window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: the session simply does not survive a reload.
  }
}
