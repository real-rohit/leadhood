'use client';

/**
 * Live record changes for dashboards and Desktop widgets (docs/dashboards/bridge-sdk.md §2–3).
 *
 * One listener on the app socket's `record:changed`. While the tab is hidden events are held; when
 * it is visible again subscribers get them (or one `resync` when many piled up). After a reconnect
 * every subscriber gets `resync`, because events sent while offline are lost.
 */
import { useEffect, useRef } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import type { Socket } from 'socket.io-client';
import { getSocket, onSocketReconnect } from '@/utils/socket';

export const RECORD_ENTITIES = [
  'lead',
  'note',
  'task',
  'followup',
  'conversation',
  'message',
  'customer',
  'product',
  'ops_entry',
  'ops_form',
  'notification',
  'escalation',
  'enquiry',
  'proforma',
  'broadcast',
  'dashboard_data',
] as const;
export type RecordEntity = (typeof RECORD_ENTITIES)[number];
export type LiveEntity = RecordEntity | '*';

export interface ChangeEvent {
  entity: RecordEntity | '*';
  id: string | null;
  action: 'created' | 'updated' | 'deleted' | 'resync';
  at: string;
  by?: string | null;
  data?: Record<string, string | number | boolean | null>;
}
export type ChangeHandler = (e: ChangeEvent) => void;
export type ConnectionState = 'live' | 'offline';

const SOCKET_EVENT = 'record:changed';
/** More held events than this while hidden → one resync instead. */
const HELD_MAX = 30;

type Sub = { entity: LiveEntity; id?: string; fn: ChangeHandler };
const subs = new Set<Sub>();
const connListeners = new Set<(s: ConnectionState) => void>();
let bound: Socket | null = null;
let held: ChangeEvent[] = [];
let overflow = false;
let state: ConnectionState = 'offline';
let wasOffline = false;
let started = false;

const isEntity = (v: unknown): v is RecordEntity =>
  typeof v === 'string' && (RECORD_ENTITIES as readonly string[]).includes(v);

function hidden() {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function deliver(e: ChangeEvent) {
  subs.forEach((s) => {
    if (e.action !== 'resync') {
      if (s.entity !== '*' && s.entity !== e.entity) return;
      if (s.id && e.id && s.id !== e.id) return;
    }
    try {
      s.fn(s.entity === '*' || e.action !== 'resync' ? e : { ...e, entity: s.entity });
    } catch {
      // A bad handler never breaks the others.
    }
  });
}

function resyncAll() {
  deliver({ entity: '*', id: null, action: 'resync', at: new Date().toISOString() });
}

function onChange(raw: unknown) {
  const e = raw as ChangeEvent;
  if (!e || !isEntity(e.entity) || !e.action) return;
  if (hidden()) {
    if (held.length >= HELD_MAX) overflow = true;
    else held.push(e);
    return;
  }
  deliver(e);
}

function setState(next: ConnectionState) {
  if (next === state) return;
  state = next;
  connListeners.forEach((fn) => {
    try {
      fn(state);
    } catch {
      // ignore
    }
  });
}

/** (Re)binds to the current app socket: a new one comes after an org switch or sign-in. */
function bind() {
  if (typeof window === 'undefined') return;
  const s = getSocket();
  if (s === bound) {
    setState(s.connected ? 'live' : 'offline');
    return;
  }
  const replaced = !!bound;
  bound?.off(SOCKET_EVENT, onChange);
  bound = s;
  // A new socket (org switch, sign-in again): whatever was shown may be stale.
  if (replaced) wasOffline = true;
  s.on(SOCKET_EVENT, onChange);
  s.on('connect', () => {
    setState('live');
    if (wasOffline) resyncAll();
    wasOffline = false;
  });
  s.on('disconnect', () => {
    wasOffline = true;
    setState('offline');
  });
  setState(s.connected ? 'live' : 'offline');
  if (replaced && s.connected) {
    wasOffline = false;
    resyncAll();
  }
}

function start() {
  if (started || typeof window === 'undefined') return;
  started = true;
  // The socket's own `connect` after a drop sends the resync (wasOffline); this only re-binds.
  onSocketReconnect(() => bind());
  document.addEventListener('visibilitychange', () => {
    if (hidden()) return;
    bind();
    const out = held;
    held = [];
    if (overflow) {
      overflow = false;
      resyncAll();
    } else out.forEach(deliver);
  });
  // The app may replace its socket (org switch): check now and then while someone listens.
  setInterval(() => {
    if (subs.size || connListeners.size) bind();
  }, 10_000);
}

export const vq = {
  subscribe(entity: LiveEntity, fn: ChangeHandler, opts?: { id?: string }): () => void {
    start();
    bind();
    const sub: Sub = { entity, fn, id: opts?.id };
    subs.add(sub);
    return () => {
      subs.delete(sub);
    };
  },
  unsubscribe(entity: LiveEntity, fn?: ChangeHandler) {
    subs.forEach((s) => {
      if (s.entity === entity && (!fn || s.fn === fn)) subs.delete(s);
    });
  },
  connection(): ConnectionState {
    start();
    bind();
    return state;
  },
  onConnection(fn: (s: ConnectionState) => void): () => void {
    start();
    bind();
    connListeners.add(fn);
    return () => {
      connListeners.delete(fn);
    };
  },
};

/** Test hook: push an event as if the socket sent it. */
export function __emitForTest(e: ChangeEvent) {
  onChange(e);
}

// Playwright mock specs (socket mocked away) push events here; never in production builds.
if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  (window as unknown as { __vqLiveEmit?: (e: ChangeEvent) => void }).__vqLiveEmit = (e) => {
    start();
    onChange(e);
  };
}

/**
 * Refetch these react-query keys when one of the entities changes (debounced), and on resync.
 * Widgets keep a slow poll only as a safety net.
 */
export function useLiveInvalidate(entities: LiveEntity[], keys: QueryKey[], delayMs = 400) {
  const qc = useQueryClient();
  const ref = useRef({ entities, keys });
  useEffect(() => {
    ref.current = { entities, keys };
  });
  const sig = entities.join(',');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const kick = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        ref.current.keys.forEach((queryKey) => void qc.invalidateQueries({ queryKey }));
      }, delayMs);
    };
    const offs = ref.current.entities.map((e) => vq.subscribe(e, kick));
    return () => {
      offs.forEach((off) => off());
      if (timer) clearTimeout(timer);
    };
  }, [qc, sig, delayMs]);
}
