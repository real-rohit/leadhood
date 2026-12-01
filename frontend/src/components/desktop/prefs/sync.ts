'use client';

/**
 * Desktop preferences: the server (GET/PATCH /desktop-prefs) is the source of truth; this browser
 * keeps a copy in localStorage so the Desktop paints with the member's choices before the network
 * answers. Changes apply at once, are merged per section and saved after a short pause; a failed
 * save stays queued and is retried (next change, focus, back online). Another device or the AI
 * changing them (MCP update_desktop_prefs) arrives as the socket event `desktop:prefs` → refetch.
 *
 * First load on a member with nothing saved on the server: the old per-browser values
 * (legacy.ts) are sent up once, so nobody loses the desktop they already set up.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { api } from '@/utils/api';
import getSocket from '@/utils/socket';
import { useAuthStore } from '@/store/auth.store';
import { collectLegacyPrefs } from './legacy';
import { effectiveOf, mergePatch, type DesktopPrefs, type PrefsPatch, type PrefsResponse, type Section } from './types';

export const PREFS_SOCKET_EVENT = 'desktop:prefs';
const SAVE_DELAY_MS = 700;
const REFETCH_MIN_MS = 20_000;

type Status = 'idle' | 'loading' | 'ready' | 'saving' | 'error';

interface PrefsState {
  scope: string | null;
  userId: string | null;
  orgId: string | null;
  /** The member's own choices (what is saved for them). */
  mine: DesktopPrefs;
  orgDefault: DesktopPrefs;
  /** What the Desktop shows: org default + mine. */
  effective: DesktopPrefs;
  canManageOrg: boolean;
  status: Status;
  /** The server answered at least once in this tab (the copy is not only the local cache). */
  synced: boolean;
  /** Sections changed here and not saved yet. */
  pending: PrefsPatch;
  lastError: string | null;
}

const cacheKey = (orgId: string, userId: string) => `vq.desktop.prefs.v1.${orgId}.${userId}`;
const migratedKey = (orgId: string, userId: string) => `vq.desktop.prefs.migrated.${orgId}.${userId}`;

function readCache(orgId: string, userId: string): { mine: DesktopPrefs; orgDefault: DesktopPrefs } | null {
  try {
    const raw = window.localStorage.getItem(cacheKey(orgId, userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { mine?: DesktopPrefs; orgDefault?: DesktopPrefs };
    return { mine: parsed.mine ?? {}, orgDefault: parsed.orgDefault ?? {} };
  } catch {
    return null;
  }
}

function writeCache(s: Pick<PrefsState, 'orgId' | 'userId' | 'mine' | 'orgDefault'>) {
  if (!s.orgId || !s.userId) return;
  try {
    window.localStorage.setItem(cacheKey(s.orgId, s.userId), JSON.stringify({ mine: s.mine, orgDefault: s.orgDefault }));
  } catch {
    /* storage full / private window: the server copy is enough */
  }
}

export const usePrefsStore = create<PrefsState>(() => ({
  scope: null,
  userId: null,
  orgId: null,
  mine: {},
  orgDefault: {},
  effective: {},
  canManageOrg: false,
  status: 'idle',
  synced: false,
  pending: {},
  lastError: null,
}));

const get = usePrefsStore.getState;
const set = usePrefsStore.setState;

/** Only a real answer counts (a proxy page, an empty list from a mock, must never wipe the desktop). */
const isPrefsResponse = (r: unknown): r is PrefsResponse => !!r && typeof r === 'object' && !Array.isArray(r) && 'prefs' in r && typeof (r as PrefsResponse).prefs === 'object';

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<void> | null = null;
let lastFetch = 0;

/** Apply a server answer, keeping sections still waiting to be saved from this tab. */
function applyServer(res: PrefsResponse) {
  const { pending } = get();
  const mine = mergePatch(res.prefs ?? {}, pending);
  const orgDefault = res.orgDefault ?? {};
  set({ mine, orgDefault, effective: effectiveOf(orgDefault, mine), canManageOrg: !!res.canManageOrg, synced: true });
  writeCache(get());
}

/**
 * Change preferences: e.g. setPrefs({ dock: { position: 'left' } }). Object sections merge into
 * what is there; null puts the section back to the team default.
 */
export function setPrefs(patch: PrefsPatch) {
  const s = get();
  const mine = mergePatch(s.mine, patch);
  // Queue: a later change of the same section replaces the earlier one (merged the same way).
  const pending: PrefsPatch = { ...s.pending };
  for (const [k, v] of Object.entries(patch) as Array<[Section, unknown]>) {
    if (v === undefined) continue;
    (pending as Record<string, unknown>)[k] = v === null ? null : (mine as Record<string, unknown>)[k];
  }
  set({ mine, pending, effective: effectiveOf(s.orgDefault, mine) });
  writeCache(get());
  scheduleSave();
}

function scheduleSave(delay = SAVE_DELAY_MS) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flushPrefs(), delay);
}

/** Save what is queued now (also on page hide). */
export async function flushPrefs(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (inflight) {
    await inflight;
    if (!Object.keys(get().pending).length) return;
  }
  const { pending, scope } = get();
  if (!scope || !Object.keys(pending).length) return;
  set({ pending: {}, status: 'saving' });
  inflight = (async () => {
    try {
      const res = await api.patch<PrefsResponse>('/desktop-prefs', { patch: pending });
      // The member switched org meanwhile: drop the answer.
      if (get().scope !== scope) return;
      set({ status: 'ready', lastError: null });
      if (isPrefsResponse(res)) applyServer(res);
    } catch (err) {
      // Put the patch back (newer changes of the same section win) and retry later.
      set((s) => ({ pending: { ...pending, ...s.pending }, status: 'error', lastError: err instanceof Error ? err.message : String(err) }));
      scheduleSave(8000);
    } finally {
      inflight = null;
    }
  })();
  await inflight;
}

/** Read the server copy (after a socket ping, on focus, after the agent changed something). */
export async function refetchPrefs(force = false): Promise<void> {
  const { scope } = get();
  if (!scope) return;
  if (!force && Date.now() - lastFetch < REFETCH_MIN_MS) return;
  lastFetch = Date.now();
  try {
    const res = await api.get<PrefsResponse>('/desktop-prefs');
    if (get().scope !== scope) return;
    if (!isPrefsResponse(res)) throw new Error('bad answer');
    // The first answer of this tab (the load failed before): the one-time migration runs now.
    const s = get();
    const legacy = !s.synced && s.userId && s.orgId ? legacyPatch(s.userId, s.orgId, res) : null;
    if (legacy) set({ pending: { ...legacy, ...s.pending } });
    applyServer(res);
    set({ status: Object.keys(get().pending).length ? get().status : 'ready' });
    if (legacy) scheduleSave(0);
  } catch {
    if (!get().synced) set({ status: 'error' });
  }
}

/** Switch to a member + org: local copy first, then the server, then the one-time migration. */
export async function hydratePrefs(userId: string, orgId: string) {
  const scope = `${orgId}:${userId}`;
  if (get().scope === scope) return;
  if (saveTimer) clearTimeout(saveTimer);
  const cached = readCache(orgId, userId);
  const mine = cached?.mine ?? {};
  const orgDefault = cached?.orgDefault ?? {};
  set({ scope, userId, orgId, mine, orgDefault, effective: effectiveOf(orgDefault, mine), status: 'loading', synced: false, pending: {}, lastError: null });
  lastFetch = Date.now();
  try {
    const res = await api.get<PrefsResponse>('/desktop-prefs');
    if (get().scope !== scope) return;
    if (!isPrefsResponse(res)) throw new Error('bad answer');
    // Old per-browser values go in before the answer is applied, so nothing flips back and forth.
    const legacy = legacyPatch(userId, orgId, res);
    if (legacy) set({ pending: legacy });
    applyServer(res);
    set({ status: 'ready' });
    if (legacy) scheduleSave(0);
  } catch {
    if (get().scope !== scope) return;
    set({ status: 'error' });
    // Keep the local copy and try again shortly (also on focus / back online).
    setTimeout(() => {
      if (get().scope === scope && !get().synced) void refetchPrefs(true);
    }, 10_000);
  }
}

function legacyPatch(userId: string, orgId: string, res: PrefsResponse): PrefsPatch | null {
  try {
    if (window.localStorage.getItem(migratedKey(orgId, userId))) return null;
    window.localStorage.setItem(migratedKey(orgId, userId), new Date().toISOString());
  } catch {
    return null;
  }
  const legacy = collectLegacyPrefs(userId, orgId);
  // Only sections the server does not have yet (another device may have saved them already).
  const patch: PrefsPatch = {};
  for (const [k, v] of Object.entries(legacy) as Array<[Section, unknown]>) {
    if (v !== undefined && (res.prefs as Record<string, unknown>)?.[k] === undefined) (patch as Record<string, unknown>)[k] = v;
  }
  return Object.keys(patch).length ? patch : null;
}

/** Mount once (dashboard layout): loads, listens for other devices / the AI, saves on page hide. */
export function useDesktopPrefsSync(enabled: boolean) {
  const userId = useAuthStore((s) => s.userProfile?.id);
  const orgId = useAuthStore((s) => s.userProfile?.organizationId);
  useEffect(() => {
    if (enabled && userId && orgId) void hydratePrefs(userId, orgId);
  }, [enabled, userId, orgId]);

  useEffect(() => {
    if (!enabled || !userId) return;
    const socket = getSocket();
    const onPing = () => void refetchPrefs(true);
    socket.on(PREFS_SOCKET_EVENT, onPing);
    const onFocus = () => {
      if (Object.keys(get().pending).length) void flushPrefs();
      void refetchPrefs();
    };
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flushPrefs();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onFocus);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      socket.off(PREFS_SOCKET_EVENT, onPing);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onFocus);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [enabled, userId]);
}

/** Read one part of what the Desktop shows, e.g. useEffectivePrefs((p) => p.dock?.position). */
export function useEffectivePrefs<T>(pick: (p: DesktopPrefs) => T): T {
  return usePrefsStore((s) => pick(s.effective));
}

/** Owner / admin: the team default. */
export async function saveTeamDefault(patch: PrefsPatch, apply: 'new' | 'everyone' = 'new') {
  const res = await api.put<{ orgDefault: DesktopPrefs; membersReset: number }>('/desktop-prefs/org-default', { patch, apply });
  const s = get();
  set({ orgDefault: res.orgDefault ?? {}, effective: effectiveOf(res.orgDefault ?? {}, s.mine) });
  writeCache(get());
  return res;
}

/** Back to the team default (all sections but the tour, or only `sections`). */
export async function resetPrefs(sections?: Section[]) {
  await flushPrefs();
  const res = await api.delete<PrefsResponse>('/desktop-prefs', { data: { sections } });
  if (isPrefsResponse(res)) applyServer(res);
  else await refetchPrefs(true);
}

/** Test seam: forget the loaded member (unit tests / sign-out). */
export function resetPrefsStore() {
  if (saveTimer) clearTimeout(saveTimer);
  set({ scope: null, userId: null, orgId: null, mine: {}, orgDefault: {}, effective: {}, status: 'idle', synced: false, pending: {}, lastError: null });
}
