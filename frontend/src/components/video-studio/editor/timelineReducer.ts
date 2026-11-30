/**
 * Pure edits on a Timeline v1. Every action returns a new timeline, or the same object when
 * the action does not apply (so callers can skip a no-op undo step).
 *
 * The A-roll track is "magnetic": its clips always sit back to back from where the first one
 * starts. Moving an A-roll clip reorders it, trimming or deleting one shifts the clips after it.
 * B-roll, overlays and caption words are free: they keep the time they are given.
 */
import {
  arollDurMs,
  clipSpeed,
  type Aspect,
  type ArollClip,
  type BrollClip,
  type CaptionWord,
  type Music,
  type Overlay,
  type Timeline,
} from './timeline.types';

/** Shortest clip the editor makes by trimming or splitting. */
export const MIN_CLIP_MS = 200;
/** Shortest caption word. */
export const MIN_WORD_MS = 40;

export type TrackKind = 'aroll' | 'broll' | 'captions' | 'music' | 'overlays';

/** One item on a track. A-roll and B-roll clips have ids; overlays and caption words are by index. */
export type ClipRef =
  | { track: 'aroll'; id: string }
  | { track: 'broll'; id: string }
  | { track: 'overlays'; index: number }
  | { track: 'captions'; index: number };

export type TimelineAction =
  | { type: 'replace'; timeline: Timeline }
  | { type: 'move'; ref: ClipRef; atMs: number }
  | {
      type: 'trim';
      ref: ClipRef;
      edge: 'start' | 'end';
      atMs: number;
      maxSrcOutMs?: number;
    }
  | { type: 'split'; ref: ClipRef; atMs: number; newId: string }
  | { type: 'delete'; ref: ClipRef }
  | { type: 'reorderAroll'; id: string; toIndex: number }
  | { type: 'updateAroll'; id: string; patch: Partial<Omit<ArollClip, 'id'>> }
  | { type: 'addBroll'; clip: BrollClip }
  | { type: 'updateBroll'; id: string; patch: Partial<Omit<BrollClip, 'id'>> }
  | { type: 'addOverlay'; overlay: Overlay }
  | { type: 'updateOverlay'; index: number; patch: Partial<Overlay> }
  | {
      type: 'setVideo';
      patch: Partial<Pick<Timeline, 'effects' | 'transitions'>>;
    }
  /** Same transition on every cut (clears the clips' own ones). */
  | { type: 'transitionAll'; transition: Timeline['aroll'][number]['transitionIn'] }
  | { type: 'setAspect'; aspect: Aspect }
  | { type: 'setLook'; patch: Partial<Timeline['look']> }
  | { type: 'setAudio'; patch: Partial<Omit<Timeline['audio'], 'music'>> }
  | { type: 'setMusic'; music: Partial<Music> | null }
  | { type: 'setCaptionStyle'; styleId: string }
  | { type: 'setCaptionWords'; words: CaptionWord[] }
  | { type: 'updateWord'; index: number; patch: Partial<CaptionWord> };

const r = (n: number) => Math.round(n);
const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));

/** Clips back to back from `startMs`, in array order. */
export function packAroll(clips: ArollClip[], startMs: number): ArollClip[] {
  let at = Math.max(0, r(startMs));
  return clips.map((c) => {
    const next = c.atMs === at ? c : { ...c, atMs: at };
    at += arollDurMs(c);
    return next;
  });
}

/** A-roll in play order (by start time). */
export function sortedAroll(t: Timeline): ArollClip[] {
  return [...t.aroll].sort((a, b) => a.atMs - b.atMs);
}

function arollStart(t: Timeline): number {
  return t.aroll.length ? Math.min(...t.aroll.map((c) => c.atMs)) : 0;
}

function withAroll(t: Timeline, clips: ArollClip[]): Timeline {
  return { ...t, aroll: packAroll(clips, arollStart(t)) };
}

/** Timed item (B-roll / overlay) edits shared by both tracks. */
type Timed = { atMs: number; durMs: number };

function moveTimed<T extends Timed>(c: T, atMs: number): T {
  const at = Math.max(0, r(atMs));
  return at === c.atMs ? c : { ...c, atMs: at };
}

function trimTimed<T extends Timed>(
  c: T,
  edge: 'start' | 'end',
  atMs: number,
): T {
  const end = c.atMs + c.durMs;
  if (edge === 'start') {
    const at = clamp(r(atMs), 0, end - MIN_CLIP_MS);
    return { ...c, atMs: at, durMs: end - at };
  }
  return { ...c, durMs: Math.max(MIN_CLIP_MS, r(atMs) - c.atMs) };
}

function canSplit(start: number, end: number, at: number) {
  return at >= start + MIN_CLIP_MS && at <= end - MIN_CLIP_MS;
}

/** A patch value `undefined` removes that optional field (e.g. "no own transition"). */
function dropUndefined(target: object, patch: object): void {
  for (const [k, v] of Object.entries(patch))
    if (v === undefined) delete (target as Record<string, unknown>)[k];
}

function replaceAt<T>(list: T[], index: number, item: T): T[] {
  const next = list.slice();
  next[index] = item;
  return next;
}

export function timelineReducer(t: Timeline, a: TimelineAction): Timeline {
  switch (a.type) {
    case 'replace':
      return a.timeline;

    case 'move': {
      const ref = a.ref;
      if (ref.track === 'aroll') {
        const clips = sortedAroll(t);
        const clip = clips.find((c) => c.id === ref.id);
        if (!clip) return t;
        const others = clips.filter((c) => c.id !== ref.id);
        const center = a.atMs + arollDurMs(clip) / 2;
        // Compare against where the others sit once the dragged clip is out of the way.
        const packed = packAroll(others, arollStart(t));
        const at = packed.filter(
          (c) => c.atMs + arollDurMs(c) / 2 < center,
        ).length;
        const order = [...others.slice(0, at), clip, ...others.slice(at)];
        if (order.every((c, i) => c.id === clips[i].id)) return t;
        return withAroll(t, order);
      }
      if (ref.track === 'broll') {
        const i = t.broll.findIndex((c) => c.id === ref.id);
        if (i < 0) return t;
        const next = moveTimed(t.broll[i], a.atMs);
        return next === t.broll[i]
          ? t
          : { ...t, broll: replaceAt(t.broll, i, next) };
      }
      if (ref.track === 'overlays') {
        const o = t.overlays[ref.index];
        if (!o) return t;
        const next = moveTimed(o, a.atMs);
        return next === o
          ? t
          : { ...t, overlays: replaceAt(t.overlays, ref.index, next) };
      }
      const words = t.captions?.words ?? [];
      const w = words[ref.index];
      if (!w || !t.captions) return t;
      const at = Math.max(0, r(a.atMs));
      if (at === w.startMs) return t;
      const moved = { ...w, startMs: at, endMs: at + (w.endMs - w.startMs) };
      return {
        ...t,
        captions: { ...t.captions, words: replaceAt(words, ref.index, moved) },
      };
    }

    case 'trim': {
      const ref = a.ref;
      if (ref.track === 'aroll') {
        const clips = sortedAroll(t);
        const i = clips.findIndex((c) => c.id === ref.id);
        if (i < 0) return t;
        const c = clips[i];
        let next: ArollClip;
        if (a.edge === 'start') {
          const srcIn = clamp(
            c.srcInMs + r((r(a.atMs) - c.atMs) * clipSpeed(c)),
            0,
            c.srcOutMs - MIN_CLIP_MS,
          );
          next = { ...c, srcInMs: srcIn };
        } else {
          const max = a.maxSrcOutMs ?? Number.POSITIVE_INFINITY;
          const srcOut = clamp(
            c.srcInMs + r((r(a.atMs) - c.atMs) * clipSpeed(c)),
            c.srcInMs + MIN_CLIP_MS,
            Math.max(max, c.srcInMs + MIN_CLIP_MS),
          );
          next = { ...c, srcOutMs: srcOut };
        }
        if (next.srcInMs === c.srcInMs && next.srcOutMs === c.srcOutMs)
          return t;
        return withAroll(t, replaceAt(clips, i, next));
      }
      if (ref.track === 'broll') {
        const i = t.broll.findIndex((c) => c.id === ref.id);
        if (i < 0) return t;
        return {
          ...t,
          broll: replaceAt(t.broll, i, trimTimed(t.broll[i], a.edge, a.atMs)),
        };
      }
      if (ref.track === 'overlays') {
        const o = t.overlays[ref.index];
        if (!o) return t;
        return {
          ...t,
          overlays: replaceAt(
            t.overlays,
            ref.index,
            trimTimed(o, a.edge, a.atMs),
          ),
        };
      }
      const words = t.captions?.words ?? [];
      const w = words[ref.index];
      if (!w || !t.captions) return t;
      const next =
        a.edge === 'start'
          ? { ...w, startMs: clamp(r(a.atMs), 0, w.endMs - MIN_WORD_MS) }
          : { ...w, endMs: Math.max(w.startMs + MIN_WORD_MS, r(a.atMs)) };
      return {
        ...t,
        captions: { ...t.captions, words: replaceAt(words, ref.index, next) },
      };
    }

    case 'split': {
      const ref = a.ref;
      const at = r(a.atMs);
      if (ref.track === 'aroll') {
        const clips = sortedAroll(t);
        const i = clips.findIndex((c) => c.id === ref.id);
        if (i < 0) return t;
        const c = clips[i];
        if (!canSplit(c.atMs, c.atMs + arollDurMs(c), at)) return t;
        const cut = c.srcInMs + r((at - c.atMs) * clipSpeed(c));
        const local = at - c.atMs;
        const first: ArollClip = { ...c, srcOutMs: cut };
        const second: ArollClip = { ...c, id: a.newId, srcInMs: cut, atMs: at };
        // The second half keeps zooms after the split (re-timed) and has no transition of its own.
        delete second.transitionIn;
        if (c.zoom?.length) {
          first.zoom = c.zoom.filter((k) => k.tMs <= local);
          second.zoom = c.zoom
            .filter((k) => k.tMs >= local)
            .map((k) => ({ ...k, tMs: k.tMs - local }));
          if (!first.zoom.length) delete first.zoom;
          if (!second.zoom.length) delete second.zoom;
        }
        return withAroll(t, [
          ...clips.slice(0, i),
          first,
          second,
          ...clips.slice(i + 1),
        ]);
      }
      if (ref.track === 'broll') {
        const i = t.broll.findIndex((c) => c.id === ref.id);
        if (i < 0) return t;
        const c = t.broll[i];
        if (!canSplit(c.atMs, c.atMs + c.durMs, at)) return t;
        const first = { ...c, durMs: at - c.atMs };
        const second: BrollClip = {
          ...c,
          id: a.newId,
          atMs: at,
          durMs: c.atMs + c.durMs - at,
          transition: 'cut',
        };
        return {
          ...t,
          broll: [
            ...t.broll.slice(0, i),
            first,
            second,
            ...t.broll.slice(i + 1),
          ],
        };
      }
      if (ref.track === 'overlays') {
        const o = t.overlays[ref.index];
        if (!o || !canSplit(o.atMs, o.atMs + o.durMs, at)) return t;
        const first = { ...o, durMs: at - o.atMs };
        const second = { ...o, atMs: at, durMs: o.atMs + o.durMs - at };
        return {
          ...t,
          overlays: [
            ...t.overlays.slice(0, ref.index),
            first,
            second,
            ...t.overlays.slice(ref.index + 1),
          ],
        };
      }
      return t; // caption words are not split
    }

    case 'delete': {
      const ref = a.ref;
      if (ref.track === 'aroll') {
        if (!t.aroll.some((c) => c.id === ref.id)) return t;
        return withAroll(
          t,
          sortedAroll(t).filter((c) => c.id !== ref.id),
        );
      }
      if (ref.track === 'broll') {
        if (!t.broll.some((c) => c.id === ref.id)) return t;
        return { ...t, broll: t.broll.filter((c) => c.id !== ref.id) };
      }
      if (ref.track === 'overlays') {
        if (!t.overlays[ref.index]) return t;
        return { ...t, overlays: t.overlays.filter((_, i) => i !== ref.index) };
      }
      if (!t.captions?.words[ref.index]) return t;
      return {
        ...t,
        captions: {
          ...t.captions,
          words: t.captions.words.filter((_, i) => i !== ref.index),
        },
      };
    }

    case 'reorderAroll': {
      const clips = sortedAroll(t);
      const from = clips.findIndex((c) => c.id === a.id);
      if (from < 0) return t;
      const to = clamp(a.toIndex, 0, clips.length - 1);
      if (to === from) return t;
      const order = clips.slice();
      const [clip] = order.splice(from, 1);
      order.splice(to, 0, clip);
      return withAroll(t, order);
    }

    case 'updateAroll': {
      const clips = sortedAroll(t);
      const i = clips.findIndex((c) => c.id === a.id);
      if (i < 0) return t;
      const prev = clips[i];
      const next = { ...prev, ...a.patch, id: prev.id };
      dropUndefined(next, a.patch);
      if (next.srcOutMs <= next.srcInMs) return t;
      const packed = withAroll(t, replaceAt(clips, i, next));
      // A new speed stretches the clip: caption words inside follow it, later words shift.
      const oldEnd = prev.atMs + arollDurMs(prev);
      const delta = arollDurMs(next) - arollDurMs(prev);
      if (!delta || !packed.captions?.words.length) return packed;
      const k = arollDurMs(next) / arollDurMs(prev);
      const words = packed.captions.words.map((w) => {
        if (w.startMs >= oldEnd) return { ...w, startMs: w.startMs + delta, endMs: w.endMs + delta };
        if (w.endMs <= prev.atMs) return w;
        const s = prev.atMs + r((Math.max(w.startMs, prev.atMs) - prev.atMs) * k);
        const e = prev.atMs + r((Math.min(w.endMs, oldEnd) - prev.atMs) * k);
        return { ...w, startMs: s, endMs: Math.max(s, e) };
      });
      return { ...packed, captions: { ...packed.captions, words } };
    }

    case 'setVideo': {
      const next = { ...t, ...a.patch };
      dropUndefined(next, a.patch);
      return next;
    }

    case 'transitionAll': {
      const aroll = t.aroll.map((c) => {
        const { transitionIn: _drop, ...rest } = c;
        void _drop;
        return rest;
      });
      const transitions = a.transition ? { ...t.transitions, default: a.transition } : undefined;
      const next: Timeline = { ...t, aroll };
      if (transitions) next.transitions = transitions;
      else delete next.transitions;
      return next;
    }

    case 'addBroll':
      return { ...t, broll: [...t.broll, a.clip] };

    case 'updateBroll': {
      const i = t.broll.findIndex((c) => c.id === a.id);
      if (i < 0) return t;
      const next = { ...t.broll[i], ...a.patch, id: t.broll[i].id };
      dropUndefined(next, a.patch);
      return { ...t, broll: replaceAt(t.broll, i, next) };
    }

    case 'addOverlay':
      return { ...t, overlays: [...t.overlays, a.overlay] };

    case 'updateOverlay': {
      const o = t.overlays[a.index];
      if (!o) return t;
      const props = a.patch.props ? { ...o.props, ...a.patch.props } : o.props;
      return {
        ...t,
        overlays: replaceAt(t.overlays, a.index, { ...o, ...a.patch, props }),
      };
    }

    case 'setAspect':
      return t.aspect === a.aspect ? t : { ...t, aspect: a.aspect };

    case 'setLook':
      return {
        ...t,
        look: {
          ...t.look,
          ...a.patch,
          intensity: clamp(a.patch.intensity ?? t.look.intensity, 0, 1),
        },
      };

    case 'setAudio':
      return { ...t, audio: { ...t.audio, ...a.patch } };

    case 'setMusic': {
      if (a.music === null) {
        if (!t.audio.music) return t;
        const { music: _drop, ...rest } = t.audio;
        void _drop;
        return { ...t, audio: rest };
      }
      const base: Music = t.audio.music ?? {
        trackKey: '',
        volume: 0.25,
        duck: true,
      };
      const music = {
        ...base,
        ...a.music,
        volume: clamp(a.music.volume ?? base.volume, 0, 1),
      };
      if (!music.trackKey) return t;
      return { ...t, audio: { ...t.audio, music } };
    }

    case 'setCaptionStyle':
      return {
        ...t,
        // Other caption fields (animated options, keywords) stay.
        captions: { ...t.captions, words: t.captions?.words ?? [], styleId: a.styleId },
      };

    case 'setCaptionWords':
      return {
        ...t,
        captions: {
          ...t.captions,
          styleId: t.captions?.styleId ?? 'bold_pop',
          words: [...a.words].sort((x, y) => x.startMs - y.startMs),
        },
      };

    case 'updateWord': {
      const words = t.captions?.words ?? [];
      const w = words[a.index];
      if (!w || !t.captions) return t;
      const next = { ...w, ...a.patch };
      if (next.endMs < next.startMs) return t;
      return {
        ...t,
        captions: { ...t.captions, words: replaceAt(words, a.index, next) },
      };
    }
  }
}

/* ------------------------------------------------------------------ */
/* Undo / redo                                                          */
/* ------------------------------------------------------------------ */

export const HISTORY_LIMIT = 100;

export interface History {
  past: Timeline[];
  future: Timeline[];
}

export const emptyHistory = (): History => ({ past: [], future: [] });

/** Remember `prev` before a change; a new change clears redo. */
export function recordHistory(h: History, prev: Timeline): History {
  const past = [...h.past, prev];
  if (past.length > HISTORY_LIMIT) past.splice(0, past.length - HISTORY_LIMIT);
  return { past, future: [] };
}

export function undoHistory(
  h: History,
  present: Timeline,
): { history: History; present: Timeline } | null {
  if (!h.past.length) return null;
  const prev = h.past[h.past.length - 1];
  return {
    history: { past: h.past.slice(0, -1), future: [present, ...h.future] },
    present: prev,
  };
}

export function redoHistory(
  h: History,
  present: Timeline,
): { history: History; present: Timeline } | null {
  if (!h.future.length) return null;
  const [next, ...future] = h.future;
  return { history: { past: [...h.past, present], future }, present: next };
}
