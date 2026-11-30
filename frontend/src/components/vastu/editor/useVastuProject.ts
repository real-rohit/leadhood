'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  VastuService,
  VASTU_PROJECTS_KEY,
  vastuProjectKey,
  type VastuProject,
  type VastuSummary,
} from '@/services/vastu.service';
import { computeResults, defaultState, renderFloor, type VastuState } from '../lib';

export type SaveStatus = 'saved' | 'saving' | 'pending' | 'offline' | 'conflict';

const SAVE_DELAY_MS = 1500;
const RETRY_MS = 5000;

/** Fields that never go to the server: image bytes (kept in storage) and per-session view data. */
function persistable(s: VastuState): Record<string, unknown> {
  const img = s.img ? { key: s.img.key ?? null, w: s.img.w, h: s.img.h } : null;
  return { ...s, img };
}

/** Saved state on top of today's defaults, so drafts saved by an older version still load. */
export function hydrate(p: Pick<VastuProject, 'state' | 'flow'>): VastuState {
  const base = defaultState();
  const saved = (p.state || {}) as Partial<VastuState>;
  return { ...base, ...saved, house: { ...base.house, ...(saved.house || {}) }, flow: saved.flow ?? p.flow };
}

/** List-card numbers, recomputed on every save. */
export function summarize(s: VastuState): VastuSummary {
  const r = computeResults(s);
  return {
    facing: r ? Math.round(r.face * 10) / 10 : null,
    zone: r?.z16 ?? null,
    score: r?.score ?? null,
    issues: r ? r.issues.length : null,
    sqft: s.shape?.sqft ?? null,
    bhk: s.generated?.bhk ?? null,
    report: r
      ? {
          facing: r.d8,
          front: r.side,
          door: r.door
            ? { bearing: Math.round(r.door.b * 10) / 10, zone: r.door.z16, pada: `${r.door.pada.code} ${r.door.pada.name}`, effect: r.door.pada.fx, note: r.door.pada.note }
            : null,
          rooms: r.rooms.map(x => ({ name: x.name || x.label, type: x.type, zone: x.z, verdict: x.verdict, effect: x.fx, ideal: x.ideal, tip: x.tip })),
          issues: r.issues.map(i => ({ title: i.title, fix: i.fix, severe: !!i.severe })),
        }
      : null,
  };
}

/**
 * One Vastu project in the editor: loads it, keeps the editor state, autosaves 1.5 s after the last change with
 * the version it started from, and stops on a 409 so the user can pick their copy or the newer one.
 */
export function useVastuProject(id: string) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: vastuProjectKey(id), queryFn: () => VastuService.get(id), staleTime: Infinity, refetchOnWindowFocus: false });

  const [state, setState] = useState<VastuState | null>(null);
  const [name, setNameState] = useState('');
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [conflict, setConflict] = useState<VastuProject | null>(null);
  const version = useRef(0);
  const dirty = useRef<{ state?: boolean; name?: boolean }>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<{ state: VastuState | null; name: string }>({ state: null, name: '' });
  const flushRef = useRef<() => void>(() => {});
  /** One save at a time: a second one would send the same version and get a 409. */
  const inFlight = useRef(false);
  /** Undo / redo of edits (map pans are not edits). */
  const past = useRef<VastuState[]>([]);
  const future = useRef<VastuState[]>([]);
  const [hist, setHist] = useState({ undo: 0, redo: 0 });
  const inConflict = useRef(false);
  useEffect(() => { latest.current = { state, name }; }, [state, name]);

  const load = useCallback((p: VastuProject) => {
    inConflict.current = false;
    version.current = p.version;
    dirty.current = {};
    setState(hydrate(p));
    setNameState(p.name);
    setStatus('saved');
    setConflict(null);
  }, []);

  useEffect(() => {
    if (query.data && version.current === 0) load(query.data);
  }, [query.data, load]);

  const flush = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (inFlight.current || inConflict.current) return; // the running save picks up newer changes when it ends
    const { state: s, name: n } = latest.current;
    if (!s || (!dirty.current.state && !dirty.current.name)) return;
    const sending = { ...dirty.current };
    dirty.current = {};
    inFlight.current = true;
    setStatus('saving');
    try {
      const row = await VastuService.update(id, {
        version: version.current,
        ...(sending.name ? { name: n } : {}),
        ...(sending.state ? { state: persistable(s), summary: summarize(s), lat: s.center?.lat ?? null, lng: s.center?.lng ?? null } : {}),
      });
      version.current = row.version;
      inFlight.current = false;
      qc.invalidateQueries({ queryKey: VASTU_PROJECTS_KEY });
      if (dirty.current.state || dirty.current.name) {
        setStatus('pending');
        timer.current = setTimeout(() => flushRef.current(), 300);
      } else setStatus('saved');
    } catch (e: any) {
      inFlight.current = false;
      if (e?.status === 409) {
        dirty.current = { ...sending, ...dirty.current };
        inConflict.current = true;
        setStatus('conflict');
        // The API's error body has no room for the row, so the newer copy is read separately.
        VastuService.get(id).then(setConflict).catch(() => setConflict(null));
        return;
      }
      dirty.current = { ...sending, ...dirty.current };
      setStatus('offline');
      timer.current = setTimeout(() => flushRef.current(), RETRY_MS);
    }
  }, [id, qc]);

  useEffect(() => { flushRef.current = () => { void flush(); }; }, [flush]);

  const schedule = useCallback(() => {
    if (inConflict.current) return;
    if (!inFlight.current) setStatus('pending');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => flushRef.current(), SAVE_DELAY_MS);
  }, []);

  /** Merge a change into the editor state and queue a save. `history: false` = not an undoable edit. */
  const patch = useCallback((p: Partial<VastuState> | ((s: VastuState) => Partial<VastuState> | null), opts?: { history?: boolean }) => {
    setState(prev => {
      if (!prev) return prev;
      const change = typeof p === 'function' ? p(prev) : p;
      if (!change) return prev;
      // React may run this twice in development: push the same previous state only once.
      if (opts?.history !== false && past.current[past.current.length - 1] !== prev) {
        past.current.push(prev);
        if (past.current.length > 60) past.current.shift();
        future.current = [];
      }
      return { ...prev, ...change };
    });
    if (opts?.history !== false) setHist({ undo: past.current.length + 1, redo: 0 });
    dirty.current.state = true;
    schedule();
  }, [schedule]);

  const stepHistory = useCallback((from: React.MutableRefObject<VastuState[]>, to: React.MutableRefObject<VastuState[]>) => {
    const cur = latest.current.state, prev = from.current.pop();
    if (!cur || !prev) return;
    to.current.push(cur);
    setState(prev);
    setHist({ undo: past.current.length, redo: future.current.length });
    dirty.current.state = true;
    schedule();
  }, [schedule]);
  const undo = useCallback(() => stepHistory(past, future), [stepHistory]);
  const redo = useCallback(() => stepHistory(future, past), [stepHistory]);

  const setName = useCallback((n: string) => {
    setNameState(n);
    dirty.current.name = true;
    schedule();
  }, [schedule]);

  /** 409: take the newer copy from the server, dropping local changes. */
  const takeTheirs = useCallback(() => { if (conflict) load(conflict); }, [conflict, load]);
  /** 409: keep local changes and save them over the newer copy. */
  const keepMine = useCallback(() => {
    if (!conflict) return;
    version.current = conflict.version;
    inConflict.current = false;
    setConflict(null);
    dirty.current = { state: true, name: true };
    void flush();
  }, [conflict, flush]);

  // Save before the tab closes or the page is left.
  useEffect(() => {
    const onHide = () => { if (dirty.current.state || dirty.current.name) void flush(); };
    window.addEventListener('pagehide', onHide);
    return () => { window.removeEventListener('pagehide', onHide); onHide(); };
  }, [flush]);

  const uploadImage = useCallback(
    (kind: 'plan' | 'floor' | 'thumb', imageBase64: string, index?: number) => VastuService.uploadImage(id, { kind, imageBase64, index }),
    [id],
  );

  return { query, state, name, status, conflict, patch, setName, flush, takeTheirs, keepMine, uploadImage, undo, redo, canUndo: hist.undo > 0, canRedo: hist.redo > 0 };
}

/**
 * The picture shown on the map: an uploaded plan (from storage or still in memory) or the current designed floor,
 * drawn on the fly from its rooms (designed floors are never stored as images).
 */
export function useFloorImage(state: VastuState | null, uploadedSrc: string | null): string | null {
  const floor = state?.generated && state.floorsData ? state.floorsData[state.curFloor || 0] : null;
  const ctx = state?.genCtx;
  const decl = state?.decl ?? 0;
  const house = state?.house;
  return useMemo(() => {
    if (floor && ctx && house) return renderFloor(floor, house, ctx.W, ctx.D, ctx.theta, decl)?.src ?? null;
    return uploadedSrc;
  }, [floor, ctx, house, decl, uploadedSrc]);
}
