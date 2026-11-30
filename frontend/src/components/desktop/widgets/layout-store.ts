'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LayoutItem } from 'react-grid-layout';
import { SIZE_CELLS, type PlacedWidget, type WidgetKind, type WidgetSize } from './types';
import { setPrefs, usePrefsStore } from '../prefs/sync';
import type { StoredWidgets } from '../prefs/types';

import { BPS, COLS, SIDE_ROWS, agentSlotFor, firstFit, footprint, pack, type Bp } from './grid';

export { BREAKPOINTS, COLS, type Bp } from './grid';

export type Layouts = Record<Bp, LayoutItem[]>;

interface Saved {
  v: 1;
  items: PlacedWidget[];
  layouts: Layouts;
}

/**
 * Saved per member + org with the Desktop preferences on the server (prefs/sync.ts, section
 * `widgets`; MCP update_desktop_prefs), one layout per screen size (lg / md / sm).
 */
/** The agent cell counts as taken when looking for a free spot. */
function withAgent(bp: Bp, l: LayoutItem[]): LayoutItem[] {
  return [agentSlotFor(bp, l), ...l];
}

export function storageKey(userId: string | undefined, orgId: string | undefined) {
  return `vq.desktop.widgets.v2:${orgId || 'none'}:${userId || 'anon'}`;
}

/**
 * One instance per widget type (critique #24: two "Today" widgets on one screen read as a mistake).
 * Notes are the exception: each note holds its own text.
 */
export const MULTI_INSTANCE: ReadonlySet<WidgetKind> = new Set<WidgetKind>(['note']);

/** Drops a second copy of a single-instance widget (older saved layouts could hold two). */
function dedupe(saved: Saved): Saved {
  const seen = new Set<string>();
  const items = saved.items.filter((it) => {
    if (MULTI_INSTANCE.has(it.kind)) return true;
    // Custom widgets: one of each widget (several different ones are fine).
    const key = it.kind === 'custom' ? `custom:${it.settings?.widgetId ?? it.i}` : it.kind;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (items.length === saved.items.length) return saved;
  const keep = new Set(items.map((it) => it.i));
  const layouts = { ...saved.layouts };
  for (const bp of BPS) layouts[bp] = (saved.layouts[bp] ?? []).filter((l) => keep.has(l.i));
  return { ...saved, items, layouts };
}

function fromPrefs(raw: unknown): Saved | null {
  const parsed = raw as Saved | undefined;
  if (parsed?.v !== 1 || !Array.isArray(parsed.items)) return null;
  const layouts = { lg: parsed.layouts?.lg ?? [], md: parsed.layouts?.md ?? [], sm: parsed.layouts?.sm ?? [] } as Layouts;
  return dedupe({ v: 1, items: parsed.items, layouts });
}

/** What is kept: items + positions only (the grid's own flags are not saved). */
function toPrefs(value: Saved): StoredWidgets {
  const cells = (l: LayoutItem[]) => l.map(({ i, x, y, w, h }) => ({ i, x, y, w, h }));
  return {
    v: 1,
    items: value.items.map((it) => ({ i: it.i, kind: it.kind, size: it.size, ...(it.settings ? { settings: it.settings } : {}) })),
    layouts: { lg: cells(value.layouts.lg ?? []), md: cells(value.layouts.md ?? []), sm: cells(value.layouts.sm ?? []) },
  };
}

function write(value: Saved) {
  setPrefs({ widgets: toPrefs(value) });
}

const sameLayout = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

let seq = 0;
const newId = (kind: WidgetKind) => `${kind}-${Date.now().toString(36)}${(seq++).toString(36)}`;

function cell(i: string, size: WidgetSize, bp: Bp, at?: { x: number; y: number }): LayoutItem {
  const { w, h } = footprint(size, bp);
  const cols = COLS[bp];
  return { i, x: at ? Math.max(0, Math.min(at.x, cols - w)) : 0, y: at?.y ?? 0, w, h, isResizable: false };
}

/** A small widget in a side column whose row partner cell is empty (only at lg, inside the 6 rows). */
function loneSmall(lg: LayoutItem[]): string | null {
  for (const l of lg) {
    if (l.w !== 2 || l.h !== 2 || l.y + l.h > SIDE_ROWS) continue;
    const side = l.x < 4 ? 0 : 8;
    const partnerX = l.x === side ? side + 2 : side;
    const taken = lg.some((o) => o.i !== l.i && o.x < partnerX + 2 && o.x + o.w > partnerX && o.y < l.y + 2 && o.y + o.h > l.y);
    if (!taken) return l.i;
  }
  return null;
}

/** Lays every breakpoint out from scratch with the packer (default desktop and "Arrange"). */
function arranged(items: PlacedWidget[]): Layouts {
  const input = items.map((it) => ({ i: it.i, size: it.size }));
  return { lg: pack(input, 'lg'), md: pack(input, 'md'), sm: pack(input, 'sm') };
}

type Wanted = { kind: WidgetKind; size: WidgetSize }[];

/**
 * Starting desktop per role: the agent in the middle, two balanced columns that both end on row 6
 * (4×6 cells each). Mediums first, then the smalls close the last row, so the packer leaves no hole.
 * Daily work comes first: who needs you, unread chats, follow-ups, calls, the factory floor and
 * the AI employees. A widget this member can't see is skipped and the FILL list takes its room.
 */
const OWNER_WANTED: Wanted = [
  { kind: 'today', size: 'medium' },
  { kind: 'unreadChats', size: 'medium' },
  { kind: 'aiEmployees', size: 'medium' },
  { kind: 'factory', size: 'medium' },
  { kind: 'calls', size: 'medium' },
  { kind: 'needsYou', size: 'small' },
  { kind: 'clock', size: 'small' },
];
const MANAGER_WANTED: Wanted = [
  { kind: 'today', size: 'medium' },
  { kind: 'unreadChats', size: 'medium' },
  { kind: 'followups', size: 'medium' },
  { kind: 'calls', size: 'medium' },
  { kind: 'funnel', size: 'medium' },
  { kind: 'needsYou', size: 'small' },
  { kind: 'clock', size: 'small' },
];
/** An agent sees their own numbers: their tasks, chats, follow-ups and day. */
const AGENT_WANTED: Wanted = [
  { kind: 'tasks', size: 'large' },
  { kind: 'unreadChats', size: 'medium' },
  { kind: 'followups', size: 'medium' },
  { kind: 'today', size: 'medium' },
  { kind: 'clock', size: 'small' },
  { kind: 'target', size: 'small' },
];
/** The Leadhood Super Admin in their own org: the platform first (tenants, sign-ups, AI spend, errors). */
const SUPER_ADMIN_WANTED: Wanted = [
  { kind: 'platformTenants', size: 'medium' },
  { kind: 'platformSignups', size: 'medium' },
  { kind: 'platformAiSpend', size: 'medium' },
  { kind: 'platformErrors', size: 'medium' },
  { kind: 'needsYou', size: 'small' },
  { kind: 'clock', size: 'small' },
];
/** Fills whatever a role's own list left free (a widget it can't see). */
const FILL: Wanted = [
  { kind: 'followups', size: 'medium' },
  { kind: 'calendar', size: 'medium' },
  { kind: 'funnel', size: 'medium' },
  { kind: 'aiSpend', size: 'medium' },
  { kind: 'dashboard', size: 'medium' },
  { kind: 'needsYou', size: 'small' },
  { kind: 'clock', size: 'small' },
  { kind: 'target', size: 'small' },
  { kind: 'note', size: 'small' },
];

export function defaultWanted(role: string | undefined): Wanted {
  const own =
    role === 'super_admin' ? SUPER_ADMIN_WANTED : role === 'agent' ? AGENT_WANTED : role === 'manager' ? MANAGER_WANTED : OWNER_WANTED;
  return [...own, ...FILL.filter((f) => !own.some((o) => o.kind === f.kind))];
}
const SIDE_CELLS = 2 * 4 * SIDE_ROWS;

export function defaultDesktop(visible: (k: WidgetKind) => boolean, role?: string): Saved {
  const items: PlacedWidget[] = [];
  let used = 0;
  for (const w of defaultWanted(role)) {
    if (!visible(w.kind)) continue;
    const { w: cw, h } = SIZE_CELLS[w.size];
    if (used + cw * h > SIDE_CELLS) continue;
    // Only keep a widget the side columns really have room for (no overflow on a fresh desktop).
    const trial = pack([...items, { i: `${w.kind}-default`, kind: w.kind, size: w.size }].map((it) => ({ i: it.i, size: it.size })), 'lg');
    if (trial.some((c) => c.y + c.h > SIDE_ROWS)) continue;
    items.push({ i: `${w.kind}-default`, kind: w.kind, size: w.size });
    used += cw * h;
  }
  return { v: 1, items, layouts: arranged(items) };
}

/** Desktop widgets + their grid positions, saved for this member and org (every device). */
export function useWidgetLayout(
  userId: string | undefined,
  orgId: string | undefined,
  visible: (k: WidgetKind) => boolean,
  role?: string,
) {
  const key = storageKey(userId, orgId);
  const visibleRef = useRef(visible);
  const roleRef = useRef(role);
  useEffect(() => {
    visibleRef.current = visible;
    roleRef.current = role;
  });
  const [state, setState] = useState<Saved>(() => defaultDesktop(visible, role));
  const [loadedKey, setLoadedKey] = useState<string | null>(null);

  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });
  const savedWidgets = usePrefsStore((s) => s.effective.widgets);
  const prefsScope = usePrefsStore((s) => s.scope);
  const synced = usePrefsStore((s) => s.synced);
  const lastWritten = useRef<unknown>(null);

  // Read after mount and whenever the member / org changes (the local copy first, then the server's).
  useEffect(() => {
    if (!prefsScope) return;
    setState(fromPrefs(usePrefsStore.getState().effective.widgets) ?? defaultDesktop(visibleRef.current, roleRef.current));
    setLoadedKey(key);
  }, [key, prefsScope]);

  // Another device / the AI changed the layout: take it (our own write comes back unchanged).
  useEffect(() => {
    if (loadedKey !== key || !savedWidgets || sameLayout(savedWidgets, lastWritten.current)) return;
    const next = fromPrefs(savedWidgets);
    if (next && !sameLayout(toPrefs(next), toPrefs(stateRef.current))) setState(next);
  }, [savedWidgets, loadedKey, key]);

  useEffect(() => {
    // Nothing is kept before the member is known (the anon default would shadow theirs), and the
    // default is not saved until the server has answered (it may hold the member's own layout).
    if (loadedKey !== key || !userId || !prefsScope) return;
    if (!synced && !usePrefsStore.getState().effective.widgets) return;
    const value = toPrefs(state);
    if (sameLayout(value, usePrefsStore.getState().effective.widgets)) return;
    lastWritten.current = value;
    write(state);
  }, [key, loadedKey, state, userId, prefsScope, synced]);

  /**
   * Adds a widget. A single-instance type that is already on the desktop is not doubled: the
   * existing one takes the new size (and the drop spot, when dragged) and keeps its id and settings.
   */
  const add = useCallback((kind: WidgetKind, size: WidgetSize, at?: { x: number; y: number; bp: Bp }, settings?: Record<string, string>) => {
    // A custom widget is single-instance per widget (settings.widgetId), not per kind.
    const same = (it: PlacedWidget) => it.kind === kind && (kind !== 'custom' || it.settings?.widgetId === settings?.widgetId);
    const existing = MULTI_INSTANCE.has(kind) ? undefined : stateRef.current.items.find(same);
    const i = existing?.i ?? newId(kind);
    setState((s) => {
      const layouts = { ...s.layouts };
      for (const bp of BPS) {
        const others = (s.layouts[bp] ?? []).filter((l) => l.i !== i);
        const { w, h } = footprint(size, bp);
        const pos = at && at.bp === bp ? { x: at.x, y: at.y } : firstFit(withAgent(bp, others), w, h, COLS[bp]);
        layouts[bp] = [...others, cell(i, size, bp, pos ?? undefined)];
      }
      const had = s.items.some((it) => it.i === i);
      const items = had ? s.items.map((it) => (it.i === i ? { ...it, size } : it)) : [...s.items, settings ? { i, kind, size, settings } : { i, kind, size }];
      return { ...s, items, layouts };
    });
    return i;
  }, []);

  const remove = useCallback((i: string) => {
    setState((s) => ({
      ...s,
      items: s.items.filter((it) => it.i !== i),
      layouts: { lg: s.layouts.lg.filter((l) => l.i !== i), md: s.layouts.md.filter((l) => l.i !== i), sm: s.layouts.sm.filter((l) => l.i !== i) },
    }));
  }, []);

  const setSize = useCallback((i: string, size: WidgetSize, shownBp?: Bp) => {
    setState((s) => {
      const items = s.items.map((it) => (it.i === i ? { ...it, size } : it));
      const layouts = { ...s.layouts };
      if (shownBp) {
        // The breakpoint on screen reflows like the live preview (reading order kept).
        const order = [...(s.layouts[shownBp] ?? [])].sort((a, b) => a.y - b.y || a.x - b.x);
        const sizeOf = (id: string) => items.find((it) => it.i === id)?.size ?? 'small';
        layouts[shownBp] = pack(order.map((l) => ({ i: l.i, size: sizeOf(l.i) })), shownBp);
      }
      for (const bp of BPS) {
        if (bp === shownBp) continue;
        const { w, h } = footprint(size, bp);
        layouts[bp] = (s.layouts[bp] ?? []).map((l) => (l.i === i ? { ...l, w, h, x: Math.min(l.x, COLS[bp] - w) } : l));
      }
      return { ...s, items, layouts };
    });
  }, []);

  const setSettings = useCallback((i: string, settings: Record<string, string>) => {
    setState((s) => ({ ...s, items: s.items.map((it) => (it.i === i ? { ...it, settings } : it)) }));
  }, []);

  /** Grid moved something on one breakpoint: keep the positions, never the sizes (sizes are fixed). */
  const onLayoutChange = useCallback((bp: Bp, layout: readonly LayoutItem[]) => {
    setState((s) => {
      const prev = s.layouts[bp] ?? [];
      const next = layout
        .filter((l) => s.items.some((it) => it.i === l.i))
        .map((l) => {
          const old = prev.find((p) => p.i === l.i);
          return { i: l.i, x: l.x, y: l.y, w: old?.w ?? l.w, h: old?.h ?? l.h, isResizable: false };
        });
      const same = next.length === prev.length && next.every((n) => prev.some((p) => p.i === n.i && p.x === n.x && p.y === n.y && p.w === n.w && p.h === n.h));
      return same ? s : { ...s, layouts: { ...s.layouts, [bp]: next } };
    });
  }, []);

  /**
   * New reading order (the Classic home's drag). The desktop re-packs around the agent in that
   * order, so both modes keep the same order; hidden widgets keep their place at the end.
   */
  const reorder = useCallback((ids: string[]) => {
    setState((s) => {
      const rank = new Map(ids.map((id, n) => [id, n]));
      const lg = s.layouts.lg ?? [];
      const before = [...lg].sort((a, b) => a.y - b.y || a.x - b.x).map((l) => l.i).filter((i) => rank.has(i));
      if (before.join() === ids.filter((i) => lg.some((l) => l.i === i)).join()) return s;
      const items = [...s.items].sort((a, b) => (rank.get(a.i) ?? ids.length) - (rank.get(b.i) ?? ids.length));
      return { ...s, items, layouts: arranged(items) };
    });
  }, []);

  const reset = useCallback(() => setState(defaultDesktop(visibleRef.current, roleRef.current)), []);

  /** "Arrange": pack every visible widget around the agent, no holes, columns of equal height. */
  const arrange = useCallback(() => {
    setState((s) => {
      const shown = s.items.filter((it) => visibleRef.current(it.kind));
      // Biggest first (stable on the current reading order): the columns close up and any
      // leftover gap ends up in a bottom corner, never in the middle of a column.
      const area = (it: PlacedWidget) => SIZE_CELLS[it.size].w * SIZE_CELLS[it.size].h;
      const order = [...shown].sort((a, b) => {
        const la = s.layouts.lg.find((l) => l.i === a.i);
        const lb = s.layouts.lg.find((l) => l.i === b.i);
        return area(b) - area(a) || (la?.y ?? 0) - (lb?.y ?? 0) || (la?.x ?? 0) - (lb?.x ?? 0);
      });
      const hidden = s.items.filter((it) => !visibleRef.current(it.kind));
      // A small widget left alone in its row (an odd number of smalls) grows to medium, so a
      // side column never ends on a half-empty row.
      let packedItems = order;
      let next = arranged(packedItems);
      for (let n = 0; n < 4; n++) {
        const lone = loneSmall(next.lg);
        if (!lone) break;
        packedItems = packedItems.map((it) => (it.i === lone ? { ...it, size: 'medium' as WidgetSize } : it));
        next = arranged(packedItems);
      }
      for (const bp of BPS) next[bp] = [...next[bp], ...(s.layouts[bp] ?? []).filter((l) => hidden.some((h) => h.i === l.i))];
      const sizes = new Map(packedItems.map((it) => [it.i, it.size]));
      return { ...s, items: s.items.map((it) => (sizes.has(it.i) ? { ...it, size: sizes.get(it.i)! } : it)), layouts: next };
    });
  }, []);

  // Widgets this member may no longer see (role changed) are hidden, not deleted.
  const items = useMemo(() => state.items.filter((it) => visible(it.kind)), [state.items, visible]);

  return { items, layouts: state.layouts, add, remove, setSize, setSettings, onLayoutChange, reorder, reset, arrange, ready: loadedKey === key };
}
