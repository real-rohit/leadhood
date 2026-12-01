/**
 * Targeted "pro editor" edits on a saved Timeline v1, for MCP tools that change one thing
 * (transitions, effects, speed / zoom, voice enhancement, stickers / shapes) without the AI
 * sending the whole timeline back. Pure: each returns a new timeline; the caller saves it
 * (which validates it). Errors are fixed English sentences.
 */
import {
  CUT_TRANSITIONS,
  SHAPE_KINDS,
  STICKER_ANIMATIONS,
  VOICE_PRESETS,
  arollOutMs,
  cutTransitionSchema,
  effectsSchema,
  voiceEnhanceSchema,
  zoomKeyframeSchema,
  type CutTransition,
  type Effects,
  type VoiceEnhance,
  type ZoomKeyframe,
} from './render/timeline.types.js';
import { VOICE_PRESET_VALUES, XFADE_OF } from './render/effects.js';
import type {
  TimelineAroll,
  TimelineOverlay,
  TimelineV1,
} from './studio.types.js';

export class ProEditError extends Error {}

const fail = (msg: string): never => {
  throw new ProEditError(msg);
};

const isPlain = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** What the pro tools offer (studio_get_edit_options). */
export function proEditOptions() {
  return {
    transitions: CUT_TRANSITIONS,
    transitionMs: { min: 100, max: 2000, default: 400 },
    effects: {
      adjust: {
        brightness: [-1, 1],
        contrast: [-1, 1],
        saturation: [-1, 1],
        temperature: [-1, 1],
      },
      strength: {
        fade: [0, 1],
        blur: [0, 1],
        sharpen: [0, 1],
        vignette: [0, 1],
        grain: [0, 1],
      },
      switches: ['mono'],
      look: 'A colour look preset for one clip (natural, warm, cool, vivid, cinematic, mono)',
    },
    speed: { min: 0.25, max: 4 },
    zoom: {
      scale: [1, 3],
      keyframe: '{ tMs (from the clip start), scale, x?, y? (0..1) }',
    },
    voicePresets: VOICE_PRESETS,
    voicePresetValues: VOICE_PRESET_VALUES,
    stickerAnimations: STICKER_ANIMATIONS,
    shapes: SHAPE_KINDS,
    xfade: XFADE_OF,
  };
}

function cutTransition(v: unknown, label: string): CutTransition {
  const r = cutTransitionSchema.safeParse(v);
  if (!r.success) fail(`${label} is not a valid transition.`);
  return r.data as CutTransition;
}

function arollById(t: TimelineV1, id: unknown): TimelineAroll {
  const c = t.aroll.find((x) => x.id === id);
  if (!c) fail('No talking clip has that id.');
  return c!;
}

/** Re-packs the talking clips back to back (after a speed change). */
function packAroll(t: TimelineV1): TimelineV1 {
  const order = [...t.aroll].sort((a, b) => a.atMs - b.atMs);
  let at = order.length ? order[0].atMs : 0;
  const aroll = order.map((c) => {
    const next = { ...c, atMs: at };
    at += arollOutMs(c);
    return next;
  });
  return { ...t, aroll };
}

/**
 * Transitions: `default` (a transition, or null for none) for every cut; `cuts` sets one cut each,
 * by the id of the clip AFTER the cut (type "default" removes the clip's own); `applyToAll` clears
 * every clip's own transition so the default plays everywhere.
 */
export function applyTransitions(
  t: TimelineV1,
  input: { default?: unknown; cuts?: unknown; applyToAll?: unknown },
): TimelineV1 {
  let next: TimelineV1 = { ...t, aroll: [...t.aroll] };
  if (input.default !== undefined) {
    if (input.default === null || input.default === 'none')
      delete next.transitions;
    else
      next.transitions = { default: cutTransition(input.default, 'default') };
  }
  if (input.applyToAll === true) {
    next.aroll = next.aroll.map((c) => {
      const { transitionIn: _drop, ...rest } = c;
      void _drop;
      return rest;
    });
  }
  if (input.cuts !== undefined) {
    if (!Array.isArray(input.cuts) || input.cuts.length > 500)
      fail('cuts must be a list.');
    for (const item of input.cuts as unknown[]) {
      if (!isPlain(item)) fail('Each cut needs a clipId and a type.');
      const raw = item as Record<string, unknown>;
      const c = arollById(next, raw.clipId);
      const i = next.aroll.indexOf(c);
      if (raw.type === 'default') {
        const { transitionIn: _drop, ...rest } = c;
        void _drop;
        next.aroll[i] = rest;
      } else {
        next.aroll[i] = {
          ...c,
          transitionIn: cutTransition(
            { type: raw.type, durMs: raw.durMs },
            'cut',
          ),
        };
      }
    }
  }
  next = { ...next };
  return next;
}

/** Picture effects for the whole video, one talking clip or one B-roll scene (null clears). */
export function applyEffects(
  t: TimelineV1,
  input: { scope?: unknown; itemId?: unknown; effects?: unknown },
): TimelineV1 {
  let fx: Effects | undefined;
  if (input.effects !== null && input.effects !== undefined) {
    const r = effectsSchema.safeParse(input.effects);
    if (!r.success) fail('The effects are not valid.');
    fx = r.data;
  }
  if (input.scope === 'video') {
    const next = { ...t };
    if (fx) next.effects = fx;
    else delete next.effects;
    return next;
  }
  if (input.scope === 'aroll') {
    const c = arollById(t, input.itemId);
    return {
      ...t,
      aroll: t.aroll.map((x) => (x === c ? withField(x, 'effects', fx) : x)),
    };
  }
  if (input.scope === 'broll') {
    const b = t.broll.find((x) => x.id === input.itemId);
    if (!b) fail('No B-roll scene has that id.');
    return {
      ...t,
      broll: t.broll.map((x) => (x === b ? withField(x, 'effects', fx) : x)),
    };
  }
  return fail('scope must be video, aroll or broll.');
}

function withField<T extends object, K extends string>(
  o: T,
  key: K,
  v: unknown,
): T {
  const next = { ...o } as Record<string, unknown>;
  if (v === undefined || v === null) delete next[key];
  else next[key] = v;
  return next as T;
}

/**
 * Speed, zoom and PiP of one item. A-roll: `speed` (null = normal; clips after move and caption
 * words follow), `zoom` keyframes (null clears), `punchInAtMs` (video time) adds a punch-in.
 * B-roll: `speed`, `pip` box (null = default place).
 */
export function applyClipMotion(
  t: TimelineV1,
  input: {
    scope?: unknown;
    itemId?: unknown;
    speed?: unknown;
    zoom?: unknown;
    punchInAtMs?: unknown;
    punchInScale?: unknown;
    pip?: unknown;
  },
): TimelineV1 {
  const speed =
    input.speed === undefined
      ? undefined
      : input.speed === null || input.speed === 1
        ? null
        : typeof input.speed === 'number' &&
            input.speed >= 0.25 &&
            input.speed <= 4
          ? input.speed
          : fail('speed must be between 0.25 and 4.');
  if (input.scope === 'broll') {
    const b = t.broll.find((x) => x.id === input.itemId);
    if (!b) fail('No B-roll scene has that id.');
    let nb = b!;
    if (speed !== undefined) nb = withField(nb, 'speed', speed);
    if (input.pip !== undefined) {
      if (input.pip !== null) {
        const p = input.pip as Record<string, unknown>;
        const ok =
          isPlain(p) &&
          [p.x, p.y, p.w].every(
            (n) => typeof n === 'number' && n >= 0 && n <= 1,
          ) &&
          (p.w as number) >= 0.1;
        if (!ok) fail('pip needs x, y and w between 0 and 1 (w at least 0.1).');
        nb = {
          ...withField(nb, 'pip', { x: p.x, y: p.y, w: p.w }),
          layout: 'pip',
        };
      } else nb = withField(nb, 'pip', null);
    }
    return { ...t, broll: t.broll.map((x) => (x === b ? nb : x)) };
  }
  if (input.scope !== 'aroll') return fail('scope must be aroll or broll.');
  const c = arollById(t, input.itemId);
  let nc: TimelineAroll = c;
  if (input.zoom !== undefined) {
    if (input.zoom === null) nc = withField(nc, 'zoom', null);
    else {
      if (!Array.isArray(input.zoom) || input.zoom.length > 24)
        fail('zoom must be a list of up to 24 keyframes.');
      const kfs = (input.zoom as unknown[]).map((k) => {
        const r = zoomKeyframeSchema.safeParse(k);
        if (!r.success) fail('A zoom keyframe is not valid.');
        return r.data as ZoomKeyframe;
      });
      nc = withField(
        nc,
        'zoom',
        kfs.sort((a, b) => a.tMs - b.tMs),
      );
    }
  }
  if (input.punchInAtMs !== undefined) {
    const at = Number(input.punchInAtMs) - c.atMs;
    const len = arollOutMs(c);
    if (!(at >= 0 && at < len)) fail('punchInAtMs is not inside this clip.');
    const scale =
      typeof input.punchInScale === 'number'
        ? Math.min(3, Math.max(1.05, input.punchInScale))
        : 1.25;
    const end = Math.min(len, at + 1500);
    const kept = (nc.zoom ?? []).filter(
      (k) => k.tMs < at - 40 || k.tMs > end + 40,
    );
    const kfs: ZoomKeyframe[] = [
      ...kept,
      { tMs: Math.max(0, Math.round(at) - 33), scale: 1 },
      { tMs: Math.round(at), scale },
      ...(end < len - 40
        ? [
            { tMs: Math.round(end), scale },
            { tMs: Math.min(len, Math.round(end) + 33), scale: 1 },
          ]
        : []),
    ].sort((a, b) => a.tMs - b.tMs);
    nc = { ...nc, zoom: kfs.slice(-24) };
  }
  let next: TimelineV1 = {
    ...t,
    aroll: t.aroll.map((x) => (x === c ? nc : x)),
  };
  if (speed !== undefined) {
    const before = arollOutMs(c);
    const sped = withField(nc, 'speed', speed);
    next = packAroll({
      ...next,
      aroll: next.aroll.map((x) => (x === nc ? sped : x)),
    });
    const after = arollOutMs(sped);
    const delta = after - before;
    if (delta && next.captions?.words?.length) {
      const k = after / before;
      const end = c.atMs + before;
      next = {
        ...next,
        captions: {
          ...next.captions,
          words: next.captions.words.map((w) => {
            if (w.startMs >= end)
              return {
                ...w,
                startMs: w.startMs + delta,
                endMs: w.endMs + delta,
              };
            if (w.endMs <= c.atMs) return w;
            const s =
              c.atMs + Math.round((Math.max(w.startMs, c.atMs) - c.atMs) * k);
            const e =
              c.atMs + Math.round((Math.min(w.endMs, end) - c.atMs) * k);
            return { ...w, startMs: s, endMs: Math.max(s, e) };
          }),
        },
      };
    }
  }
  return next;
}

/** Voice enhancement: a preset (off turns it off) plus any fine-tune values. */
export function applyVoiceEnhance(
  t: TimelineV1,
  input: Record<string, unknown>,
): TimelineV1 {
  const r = voiceEnhanceSchema.safeParse(
    Object.fromEntries(
      Object.entries(input).filter(
        ([k, v]) => v !== undefined && k !== 'projectId',
      ),
    ),
  );
  if (!r.success) fail('The voice enhancement settings are not valid.');
  return { ...t, audio: { ...t.audio, enhance: r.data as VoiceEnhance } };
}

/** Adds a sticker (emoji or picture) or a shape overlay. */
export function addGraphic(
  t: TimelineV1,
  input: { kind?: unknown; atMs?: unknown; durMs?: unknown; props?: unknown },
): TimelineV1 {
  if (input.kind !== 'sticker' && input.kind !== 'shape')
    fail('kind must be sticker or shape.');
  const atMs = Number(input.atMs);
  const durMs = Number(input.durMs ?? 2500);
  if (
    !Number.isInteger(atMs) ||
    atMs < 0 ||
    !Number.isInteger(durMs) ||
    durMs < 200
  ) {
    fail('atMs and durMs must be whole milliseconds (durMs at least 200).');
  }
  if (!isPlain(input.props)) fail('props must be an object.');
  const props = { ...(input.props as Record<string, unknown>) };
  if (input.kind === 'sticker' && !props.emoji && !props.mediaKey)
    fail('A sticker needs an emoji or a picture.');
  if (
    input.kind === 'shape' &&
    props.shape !== undefined &&
    !(SHAPE_KINDS as readonly unknown[]).includes(props.shape)
  ) {
    fail('Unknown shape.');
  }
  const overlay: TimelineOverlay = {
    kind: input.kind as 'sticker' | 'shape',
    atMs,
    durMs,
    props,
  };
  return { ...t, overlays: [...t.overlays, overlay] };
}
