'use client';

/**
 * Versioned localStorage cache for the AI Agent (spec §4.3, no new dependency): briefing, the last 30
 * messages, nudges and the last panel per lead (≤ 20 leads). Used as react-query `placeholderData` so
 * the pane paints at once and shows "Updated {ago}" while it refreshes or when offline. Every read and
 * write is wrapped: a private window or full storage just means no cache.
 */
import { useEffect, useState } from 'react';
import getSocket from '@/utils/socket';

const KEY = 'vq.agent.cache.v1';
const MAX_LEADS = 20;
const MAX_MESSAGES = 30;

export type CacheKind = 'briefing' | 'messages' | 'nudges' | 'panel' | 'draft';
export type CacheEntry<T> = { at: string; data: T };

type Store = { v: 1; items: Record<string, CacheEntry<unknown>> };

function load(): Store {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(KEY) : null;
    if (!raw) return { v: 1, items: {} };
    const parsed = JSON.parse(raw) as Store;
    return parsed && parsed.v === 1 && parsed.items ? parsed : { v: 1, items: {} };
  } catch {
    return { v: 1, items: {} };
  }
}

function save(store: Store) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* quota / private mode: no cache */
  }
}

function slot(kind: CacheKind, id?: string | null) {
  return id ? `${kind}:${id}` : kind;
}

/** Keep the newest MAX_LEADS entries of a per-lead kind. */
export function prune(items: Record<string, CacheEntry<unknown>>, kind: CacheKind, max = MAX_LEADS) {
  const prefix = `${kind}:`;
  const keys = Object.keys(items)
    .filter((k) => k.startsWith(prefix))
    .sort((a, b) => (items[b].at > items[a].at ? 1 : -1));
  for (const k of keys.slice(max)) delete items[k];
  return items;
}

export function cacheGet<T>(kind: CacheKind, id?: string | null): CacheEntry<T> | null {
  const entry = load().items[slot(kind, id)];
  return entry ? (entry as CacheEntry<T>) : null;
}

export function cacheSet<T>(kind: CacheKind, id: string | null | undefined, data: T) {
  const store = load();
  let value: unknown = data;
  if (kind === 'messages' && Array.isArray(data)) value = (data as unknown[]).slice(-MAX_MESSAGES);
  store.items[slot(kind, id)] = { at: new Date().toISOString(), data: value };
  if (id) prune(store.items, kind);
  save(store);
}

export function cacheClear() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/** "5 min ago" style label for the stale chip. */
export function agoLabel(iso: string | null | undefined, locale: string, now = Date.now()): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const diff = Math.max(0, (now - t) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (diff < 60) return rtf.format(0, 'second');
  if (diff < 3600) return rtf.format(-Math.round(diff / 60), 'minute');
  if (diff < 86400) return rtf.format(-Math.round(diff / 3600), 'hour');
  return rtf.format(-Math.round(diff / 86400), 'day');
}

/**
 * One offline rule on both platforms: socket disconnected or `navigator.onLine === false` for more
 * than 5 s → offline.
 */
export function useAgentOffline(delayMs = 5000): boolean {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const socket = (() => {
      try {
        return getSocket();
      } catch {
        return null;
      }
    })();
    // A socket that never connected (page without realtime) does not count as offline.
    let socketSeen = Boolean(socket?.connected);
    const check = () => {
      if (socket?.connected) socketSeen = true;
      const down = (typeof navigator !== 'undefined' && navigator.onLine === false) || (socketSeen && socket ? !socket.connected : false);
      if (!down) {
        if (timer) clearTimeout(timer);
        timer = null;
        setOffline(false);
        return;
      }
      if (!timer) timer = setTimeout(() => setOffline(true), delayMs);
    };
    check();
    window.addEventListener('online', check);
    window.addEventListener('offline', check);
    socket?.on('connect', check);
    socket?.on('disconnect', check);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('online', check);
      window.removeEventListener('offline', check);
      socket?.off('connect', check);
      socket?.off('disconnect', check);
    };
  }, [delayMs]);
  return offline;
}
