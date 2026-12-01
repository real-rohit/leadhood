/**
 * Review loop, pure part (docs/video-studio/skills-references-review.md §4): comments become typed
 * edit operations on Timeline v1 that point at STABLE ids (never array indexes), the whole batch is
 * checked against the timeline and the picked skills' rules, and applied all-or-nothing.
 * No I/O here, so every rule is spec'd (studio-revision.util.spec.ts).
 */
import { arollOutMs } from '../render/timeline.types.js';
import {
  TIMELINE_LOOK_PRESETS,
  PRODUCT_SCENES,
  type StudioProductScene,
  type TimelineAroll,
  type TimelineBroll,
  type TimelineBrollKind,
  type TimelineCaptionWord,
  type TimelineLookPreset,
  type TimelineOverlay,
  type TimelineV1,
} from '../studio.types.js';
import {
  TIMELINE_MIN_AROLL_MS,
  TIMELINE_MIN_BROLL_MS,
  timelineDurationMs,
  validateTimelineV1,
} from '../studio-timeline.util.js';
import { parseProductMentions } from '../studio-guidance.util.js';

// ---------------------------------------------------------------- ops

export const REVISION_OP_TYPES = [
  'trim_clip',
  'split_clip',
  'remove_clip',
  'move_clip',
  'reorder_scene',
  'speed',
  'regenerate_scene',
  'replace_scene',
  'caption_text',
  'caption_style',
  'move_overlay',
  'remove_overlay',
  'music',
  'look',
  'note',
] as const;
export type StudioRevisionOpType = (typeof REVISION_OP_TYPES)[number];

/** Fields every op may carry: the comment it answers and a short reason shown in the plan. */
interface OpBase {
  commentId?: string | null;
  reason?: string | null;
}

export type StudioRevisionOp = OpBase &
  (
    | { type: 'trim_clip'; clipId: string; cutStartMs?: number; cutEndMs?: number }
    | { type: 'split_clip'; clipId: string; atMs: number }
    | { type: 'remove_clip'; clipId: string }
    | { type: 'move_clip'; clipId: string; toMs: number }
    | { type: 'reorder_scene'; clipId: string; withClipId: string }
    /** Timeline v1 has no playback rate: always a note for a manual fix. */
    | { type: 'speed'; clipId?: string | null; factor: number }
    | { type: 'regenerate_scene'; brollId: string; prompt: string; tool?: string | null }
    | {
        type: 'replace_scene';
        brollId: string;
        productId?: string | null;
        productScene?: StudioProductScene | null;
        /** An org file to put on the scene as it is (no AI). */
        mediaKey?: string | null;
        prompt?: string | null;
        tool?: string | null;
      }
    | { type: 'caption_text'; fromMs: number; toMs: number; text: string }
    | { type: 'caption_style'; styleId?: string | null; position?: 'bottom' | 'middle' | 'top' | null }
    | { type: 'move_overlay'; overlayId: string; atMs?: number | null; durMs?: number | null; position?: string | null }
    | { type: 'remove_overlay'; overlayId: string }
    | { type: 'music'; trackKey?: string | null; volume?: number | null; remove?: boolean | null }
    | { type: 'look'; preset?: TimelineLookPreset | null; intensity?: number | null }
    | { type: 'note'; text: string }
  );

/** Rules from the picked skills that an op batch must not break. */
export interface StudioRevisionRules {
  /** The logo overlay stays. */
  keepLogo?: boolean;
  /** The CTA end card stays. */
  keepCta?: boolean;
  /** Only these looks (empty / absent: any). */
  allowedLooks?: TimelineLookPreset[];
  /** Only these caption styles (empty / absent: any). */
  allowedCaptionStyles?: string[];
  /** The video stays music-free. */
  noMusic?: boolean;
  /** Longest finished video (ms). */
  maxDurationMs?: number;
  /** Where each rule came from, by key (shown in the rejection). */
  sources?: Partial<Record<'keepLogo' | 'keepCta' | 'allowedLooks' | 'allowedCaptionStyles' | 'noMusic' | 'maxDurationMs', string>>;
}

/** Where a B-roll entry came from (studio_projects.timelineMeta.brollAssets): its script slot. */
export interface StudioRevisionContext {
  brollSlots?: Record<string, string | null | undefined>;
}

export interface StudioRevisionProblem {
  index: number;
  type: string;
  reason: string;
}

export interface StudioRevisionRegenerate {
  brollId: string;
  slotId: string;
  prompt: string;
  tool: string | null;
  productId: string | null;
  productScene: StudioProductScene | null;
  commentId: string | null;
}

export interface StudioRevisionResult {
  timeline: TimelineV1;
  regenerate: StudioRevisionRegenerate[];
  /** Ops shown, not applied (speed, note). */
  notes: Array<{ index: number; text: string; commentId: string | null }>;
  /** New B-roll ids made by a split, with the entry they came from (copy its asset link). */
  splits: Array<{ from: string; to: string }>;
  /** Things the apply had to adjust (a B-roll trimmed to make room, ...). */
  warnings: string[];
}

export const MAX_REVISION_OPS = 50;
const MAX_PROMPT_CHARS = 1500;
const MAX_CAPTION_TEXT_CHARS = 300;
const STYLE_ID = /^[a-z0-9_]{1,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_KEY = /\.(jpe?g|png|webp|gif|avif|heic)$/i;
const CAPTION_POSITIONS = ['bottom', 'middle', 'top'] as const;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const dur = (c: TimelineAroll) => arollOutMs(c);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// ---------------------------------------------------------------- overlay ids

/** Gives every overlay a stable id (`ov_<n>`) when it has none. Returns a new timeline. */
export function withOverlayIds(t: TimelineV1): TimelineV1 {
  const overlays = t.overlays ?? [];
  const has = (o: TimelineOverlay) => typeof o.id === 'string' && o.id !== '';
  if (overlays.every(has) && new Set(overlays.map((o) => o.id)).size === overlays.length) return t;
  // Ids already there stay (first one wins on a duplicate); the rest get the next free ov_<n>.
  const taken = new Set(overlays.filter(has).map((o) => o.id as string));
  const kept = new Set<string>();
  let n = 1;
  const next = overlays.map((o) => {
    if (has(o) && !kept.has(o.id as string)) {
      kept.add(o.id as string);
      return o;
    }
    while (taken.has(`ov_${n}`)) n++;
    const id = `ov_${n}`;
    taken.add(id);
    return { ...o, id };
  });
  return { ...t, overlays: next };
}

/** Two timelines are the same edit (key order does not matter). */
export function sameTimeline(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(',')}}`;
}

// ---------------------------------------------------------------- skill rules

/**
 * Machine-checkable rules read from the picked skills' brand rules and QA checklist (plain
 * English lines). Only clear wording is read; anything else stays a QA item for the AI.
 */
export function revisionRulesFromSkills(
  skills: Array<{ name?: string; brandRules?: string[]; qaChecklist?: string[] }>,
): StudioRevisionRules {
  const rules: StudioRevisionRules = { sources: {} };
  const looks = new Set<TimelineLookPreset>();
  for (const s of skills ?? []) {
    const from = `skill "${s.name ?? 'skill'}"`;
    for (const raw of [...(s.brandRules ?? []), ...(s.qaChecklist ?? [])]) {
      const line = String(raw ?? '').toLowerCase();
      if (/\blogo\b/.test(line) && /(always|must|keep|every|show)/.test(line) && !/\b(no|never|without)\b.*\blogo\b/.test(line)) {
        rules.keepLogo = true;
        rules.sources!.keepLogo ??= from;
      }
      if (/(cta|call to action|end card)/.test(line) && /(always|must|keep|end with|every)/.test(line)) {
        rules.keepCta = true;
        rules.sources!.keepCta ??= from;
      }
      if (/\b(no|never|without)\b[^.]*\bmusic\b/.test(line)) {
        rules.noMusic = true;
        rules.sources!.noMusic ??= from;
      }
      const max = line.match(/(?:under|at most|max(?:imum)?|no longer than|shorter than)\s*(\d{1,3})\s*(?:s|sec|secs|seconds)\b/);
      if (max) {
        const ms = Number(max[1]) * 1000;
        if (ms >= 5000 && (!rules.maxDurationMs || ms < rules.maxDurationMs)) {
          rules.maxDurationMs = ms;
          rules.sources!.maxDurationMs = from;
        }
      }
      const look = line.match(/\b(?:look|grade|colou?r grade)\b[^.]*\b(natural|warm|cool|vivid|cinematic|mono)\b/);
      if (look && /(always|must|only|keep)/.test(line)) {
        looks.add(look[1] as TimelineLookPreset);
        rules.sources!.allowedLooks ??= from;
      }
    }
  }
  if (looks.size) rules.allowedLooks = [...looks];
  return rules;
}

// ---------------------------------------------------------------- shaping (AI / API input)

/** Turns loose input (AI JSON, API body) into typed ops; unknown types and broken fields are dropped. */
export function normalizeRevisionOps(raw: unknown): StudioRevisionOp[] {
  if (!Array.isArray(raw)) return [];
  const out: StudioRevisionOp[] = [];
  for (const r of raw.slice(0, MAX_REVISION_OPS)) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const base: OpBase = {
      ...(typeof o.commentId === 'string' && o.commentId ? { commentId: o.commentId.slice(0, 60) } : {}),
      ...(typeof o.reason === 'string' && o.reason.trim() ? { reason: o.reason.trim().slice(0, 300) } : {}),
    };
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined);
    const id = (v: unknown) => str(v, 60);
    switch (o.type) {
      case 'trim_clip':
        out.push({ ...base, type: 'trim_clip', clipId: id(o.clipId), cutStartMs: num(o.cutStartMs) ?? 0, cutEndMs: num(o.cutEndMs) ?? 0 });
        break;
      case 'split_clip':
        out.push({ ...base, type: 'split_clip', clipId: id(o.clipId), atMs: num(o.atMs) ?? -1 });
        break;
      case 'remove_clip':
        out.push({ ...base, type: 'remove_clip', clipId: id(o.clipId) });
        break;
      case 'move_clip':
        out.push({ ...base, type: 'move_clip', clipId: id(o.clipId), toMs: num(o.toMs) ?? -1 });
        break;
      case 'reorder_scene':
        out.push({ ...base, type: 'reorder_scene', clipId: id(o.clipId), withClipId: id(o.withClipId) });
        break;
      case 'speed':
        out.push({ ...base, type: 'speed', clipId: id(o.clipId) || null, factor: typeof o.factor === 'number' ? o.factor : 1 });
        break;
      case 'regenerate_scene':
        out.push({ ...base, type: 'regenerate_scene', brollId: id(o.brollId), prompt: str(o.prompt, MAX_PROMPT_CHARS), tool: str(o.tool, 120) || null });
        break;
      case 'replace_scene':
        out.push({
          ...base,
          type: 'replace_scene',
          brollId: id(o.brollId),
          productId: str(o.productId, 60) || null,
          productScene: PRODUCT_SCENES.includes(o.productScene as StudioProductScene) ? (o.productScene as StudioProductScene) : null,
          mediaKey: str(o.mediaKey, 1024) || null,
          prompt: str(o.prompt, MAX_PROMPT_CHARS) || null,
          tool: str(o.tool, 120) || null,
        });
        break;
      case 'caption_text':
        out.push({ ...base, type: 'caption_text', fromMs: num(o.fromMs) ?? -1, toMs: num(o.toMs) ?? -1, text: str(o.text, MAX_CAPTION_TEXT_CHARS) });
        break;
      case 'caption_style':
        out.push({
          ...base,
          type: 'caption_style',
          styleId: str(o.styleId, 40) || null,
          position: CAPTION_POSITIONS.includes(o.position as 'top') ? (o.position as 'top') : null,
        });
        break;
      case 'move_overlay':
        out.push({ ...base, type: 'move_overlay', overlayId: id(o.overlayId), atMs: num(o.atMs) ?? null, durMs: num(o.durMs) ?? null, position: str(o.position, 30) || null });
        break;
      case 'remove_overlay':
        out.push({ ...base, type: 'remove_overlay', overlayId: id(o.overlayId) });
        break;
      case 'music':
        out.push({
          ...base,
          type: 'music',
          trackKey: str(o.trackKey, 1024) || null,
          volume: typeof o.volume === 'number' && Number.isFinite(o.volume) ? o.volume : null,
          remove: o.remove === true,
        });
        break;
      case 'look':
        out.push({
          ...base,
          type: 'look',
          preset: TIMELINE_LOOK_PRESETS.includes(o.preset as TimelineLookPreset) ? (o.preset as TimelineLookPreset) : null,
          intensity: typeof o.intensity === 'number' && Number.isFinite(o.intensity) ? o.intensity : null,
        });
        break;
      case 'note': {
        const text = str(o.text, 500);
        if (text) out.push({ ...base, type: 'note', text });
        break;
      }
      default:
        break;
    }
  }
  return out;
}

// ---------------------------------------------------------------- validate + apply

/**
 * Checks the whole batch against the timeline and the skill rules. All-or-nothing: an empty list
 * means every op can be applied; otherwise nothing should be applied and the list says why.
 */
export function validateRevisionOps(
  timeline: TimelineV1,
  ops: StudioRevisionOp[],
  skillRules: StudioRevisionRules = {},
  ctx: StudioRevisionContext = {},
): StudioRevisionProblem[] {
  return run(timeline, ops, skillRules, ctx).problems;
}

/** The ops applied to a copy of the timeline. Throws (with every reason) when the batch is not valid. */
export function applyRevisionOps(
  timeline: TimelineV1,
  ops: StudioRevisionOp[],
  ctx: StudioRevisionContext = {},
  skillRules: StudioRevisionRules = {},
): StudioRevisionResult {
  const { problems, result } = run(timeline, ops, skillRules, ctx);
  if (problems.length) throw new StudioRevisionBatchError(problems);
  return result;
}

export class StudioRevisionBatchError extends Error {
  constructor(readonly problems: StudioRevisionProblem[]) {
    super(`The changes were not applied: ${problems.map((p) => `change ${p.index + 1}: ${p.reason}`).join(' ')}`);
  }
}

function run(
  input: TimelineV1,
  ops: StudioRevisionOp[],
  rules: StudioRevisionRules,
  ctx: StudioRevisionContext,
): { problems: StudioRevisionProblem[]; result: StudioRevisionResult } {
  const problems: StudioRevisionProblem[] = [];
  const t = withOverlayIds(clone(input));
  const before = clone(t);
  const result: StudioRevisionResult = { timeline: t, regenerate: [], notes: [], splits: [], warnings: [] };
  if (!Array.isArray(ops) || ops.length === 0) {
    problems.push({ index: 0, type: 'none', reason: 'There are no changes to apply.' });
    return { problems, result };
  }
  if (ops.length > MAX_REVISION_OPS) {
    problems.push({ index: MAX_REVISION_OPS, type: 'too_many', reason: `At most ${MAX_REVISION_OPS} changes at once.` });
    return { problems, result };
  }
  const slots = ctx.brollSlots ?? {};
  let arollChanged = false;
  const regenerated = new Set<string>();

  const usedIds = () =>
    new Set<string>([
      ...t.aroll.map((c) => c.id),
      ...t.broll.map((b) => b.id),
      ...t.overlays.map((o) => o.id ?? ''),
    ]);
  const freshId = (base: string) => {
    const used = usedIds();
    let n = 2;
    while (used.has(`${base}_${n}`)) n++;
    return `${base}_${n}`;
  };
  const rule = (key: keyof NonNullable<StudioRevisionRules['sources']>) =>
    rules.sources?.[key] ? ` (rule of ${rules.sources[key]})` : '';

  ops.forEach((op, index) => {
    const fail = (reason: string) => problems.push({ index, type: String((op as { type?: unknown })?.type ?? 'unknown'), reason });
    if (!op || typeof op !== 'object' || !REVISION_OP_TYPES.includes(op.type)) {
      fail('Unknown kind of change.');
      return;
    }
    const commentId = typeof op.commentId === 'string' ? op.commentId : null;
    const aroll = (id: string) => t.aroll.find((c) => c.id === id);
    const broll = (id: string) => t.broll.find((b) => b.id === id);
    const overlay = (id: string) => t.overlays.find((o) => o.id === id);
    const missing = (id: string) => fail(`No clip with id "${id}" in this timeline.`);

    switch (op.type) {
      case 'trim_clip': {
        const cs = op.cutStartMs ?? 0;
        const ce = op.cutEndMs ?? 0;
        if (!isInt(cs) || !isInt(ce) || cs < 0 || ce < 0 || cs + ce === 0) {
          fail('Say how much to cut from the start or the end (whole milliseconds).');
          return;
        }
        const a = aroll(op.clipId);
        const b = broll(op.clipId);
        if (a) {
          if (dur(a) - cs - ce < TIMELINE_MIN_AROLL_MS) {
            fail(`Talking clip "${a.id}" would be too short.`);
            return;
          }
          a.srcInMs += cs;
          a.srcOutMs -= ce;
          arollChanged = true;
        } else if (b) {
          if (b.durMs - cs - ce < TIMELINE_MIN_BROLL_MS) {
            fail(`Scene "${b.id}" would be shorter than ${TIMELINE_MIN_BROLL_MS / 1000} s.`);
            return;
          }
          b.atMs += cs;
          b.durMs -= cs + ce;
        } else missing(op.clipId);
        return;
      }
      case 'split_clip': {
        const a = aroll(op.clipId);
        const b = broll(op.clipId);
        if (!isInt(op.atMs) || op.atMs < 0) {
          fail('The split point is not valid.');
          return;
        }
        if (a) {
          const off = op.atMs - a.atMs;
          if (off < TIMELINE_MIN_AROLL_MS || dur(a) - off < TIMELINE_MIN_AROLL_MS) {
            fail(`The split point is not inside talking clip "${a.id}".`);
            return;
          }
          const second: TimelineAroll = { ...a, id: freshId(a.id), srcInMs: a.srcInMs + off, atMs: op.atMs };
          a.srcOutMs = a.srcInMs + off;
          t.aroll.splice(t.aroll.indexOf(a) + 1, 0, second);
          arollChanged = true;
        } else if (b) {
          const off = op.atMs - b.atMs;
          if (off < TIMELINE_MIN_BROLL_MS || b.durMs - off < TIMELINE_MIN_BROLL_MS) {
            fail(`The split point is not inside scene "${b.id}" (both parts need ${TIMELINE_MIN_BROLL_MS / 1000} s).`);
            return;
          }
          const second: TimelineBroll = { ...b, id: freshId(b.id), atMs: op.atMs, durMs: b.durMs - off };
          b.durMs = off;
          t.broll.splice(t.broll.indexOf(b) + 1, 0, second);
          result.splits.push({ from: b.id, to: second.id });
        } else missing(op.clipId);
        return;
      }
      case 'remove_clip': {
        const a = aroll(op.clipId);
        const b = broll(op.clipId);
        if (a) {
          if (t.aroll.length <= 1) {
            fail('The last talking clip cannot be removed.');
            return;
          }
          t.aroll.splice(t.aroll.indexOf(a), 1);
          arollChanged = true;
        } else if (b) {
          t.broll.splice(t.broll.indexOf(b), 1);
        } else if (overlay(op.clipId)) {
          removeOverlay(op.clipId);
        } else missing(op.clipId);
        return;
      }
      case 'move_clip': {
        const b = broll(op.clipId);
        if (!b) {
          if (aroll(op.clipId)) fail('Talking clips stay in speaking order; split or remove them instead.');
          else missing(op.clipId);
          return;
        }
        if (!isInt(op.toMs) || op.toMs < 0) {
          fail('The new start time is not valid.');
          return;
        }
        b.atMs = op.toMs;
        return;
      }
      case 'reorder_scene': {
        const a = broll(op.clipId);
        const b = broll(op.withClipId);
        if (!a) return missing(op.clipId);
        if (!b) return missing(op.withClipId);
        if (a === b) {
          fail('Pick two different scenes to swap.');
          return;
        }
        const at = a.atMs;
        const d = a.durMs;
        a.atMs = b.atMs;
        a.durMs = b.durMs;
        b.atMs = at;
        b.durMs = d;
        return;
      }
      case 'speed':
        result.notes.push({
          index,
          commentId,
          text: `Speed change${op.clipId ? ` on "${op.clipId}"` : ''} (x${Number(op.factor) || 1}) is not in the editor yet: trim the clip instead.`,
        });
        return;
      case 'note':
        if (!str(op.text, 500)) fail('The note is empty.');
        else result.notes.push({ index, commentId, text: str(op.text, 500) });
        return;
      case 'regenerate_scene':
      case 'replace_scene': {
        const b = broll(op.brollId);
        if (!b) return missing(op.brollId);
        if (regenerated.has(b.id)) {
          fail(`Scene "${b.id}" is already changed by another change in this batch.`);
          return;
        }
        if (op.type === 'replace_scene' && op.mediaKey) {
          if (!str(op.mediaKey, 1024) || op.mediaKey.includes('..') || /^[a-z][a-z0-9+.-]*:/i.test(op.mediaKey) || op.mediaKey.startsWith('/')) {
            fail('The file to put on the scene is not valid.');
            return;
          }
          const image = IMAGE_KEY.test(op.mediaKey);
          const kind: TimelineBrollKind = op.productId ? (image ? 'product_photo' : 'product_video') : 'stock';
          b.mediaKey = op.mediaKey;
          b.kind = kind;
          if (image && (!b.motion || b.motion === 'none')) b.motion = 'kenburns_in';
          regenerated.add(b.id);
          return;
        }
        const slotId = slots[b.id];
        if (!slotId) {
          fail(`Scene "${b.id}" is not linked to a script scene, so it cannot be made again. Put a file on it instead.`);
          return;
        }
        // Split parts share their script scene (and its clip): one remake per scene per batch.
        if (result.regenerate.some((r) => r.slotId === slotId)) {
          fail(`Scene "${b.id}" shares its script scene with another changed scene in this batch.`);
          return;
        }
        const productId = op.type === 'replace_scene' ? (op.productId ?? null) : null;
        if (productId && !UUID.test(productId)) {
          fail('The product is not valid.');
          return;
        }
        const productScene = op.type === 'replace_scene' ? (op.productScene ?? (productId ? 'room' : null)) : null;
        let prompt = str(op.prompt, MAX_PROMPT_CHARS);
        if (op.type === 'regenerate_scene' && !prompt) {
          fail('Say what the new scene should show.');
          return;
        }
        if (op.type === 'replace_scene' && !productId && !prompt) {
          fail('Pick a product, a file or say what the new scene should show.');
          return;
        }
        if (!prompt) prompt = productScenePrompt(productScene, null);
        const tool = str(op.tool, 120) || (productScene === 'texture' ? 'own_media' : null);
        b.prompt = prompt;
        regenerated.add(b.id);
        result.regenerate.push({ brollId: b.id, slotId, prompt, tool, productId, productScene, commentId });
        return;
      }
      case 'caption_text': {
        if (!t.captions) {
          fail('This video has no captions.');
          return;
        }
        const text = str(op.text, MAX_CAPTION_TEXT_CHARS);
        if (!text) {
          fail('The new caption words are empty.');
          return;
        }
        if (!isInt(op.fromMs) || !isInt(op.toMs) || op.fromMs < 0 || op.toMs <= op.fromMs) {
          fail('The caption time range is not valid.');
          return;
        }
        t.captions = { ...t.captions, words: replaceCaptionWords(t.captions.words, op.fromMs, op.toMs, text) };
        return;
      }
      case 'caption_style': {
        if (!t.captions) {
          fail('This video has no captions.');
          return;
        }
        if (!op.styleId && !op.position) {
          fail('Say the caption style or position.');
          return;
        }
        if (op.styleId) {
          if (!STYLE_ID.test(op.styleId)) {
            fail('Unknown caption style.');
            return;
          }
          if (rules.allowedCaptionStyles?.length && !rules.allowedCaptionStyles.includes(op.styleId)) {
            fail(`Caption style "${op.styleId}" is not allowed${rule('allowedCaptionStyles')}.`);
            return;
          }
          t.captions.styleId = op.styleId;
        }
        if (op.position) {
          if (!CAPTION_POSITIONS.includes(op.position)) {
            fail('Caption position must be top, middle or bottom.');
            return;
          }
          t.captions.options = { ...(t.captions.options ?? {}), position: op.position };
        }
        return;
      }
      case 'move_overlay': {
        const o = overlay(op.overlayId);
        if (!o) return missing(op.overlayId);
        if (op.atMs == null && op.durMs == null && !op.position) {
          fail('Say where or when the overlay should go.');
          return;
        }
        if (op.atMs != null) {
          if (!isInt(op.atMs) || op.atMs < 0) return void fail('The overlay start is not valid.');
          o.atMs = op.atMs;
        }
        if (op.durMs != null) {
          if (!isInt(op.durMs) || op.durMs <= 0) return void fail('The overlay length is not valid.');
          o.durMs = op.durMs;
        }
        if (op.position) o.props = { ...(o.props ?? {}), position: str(op.position, 30) };
        return;
      }
      case 'remove_overlay': {
        if (!overlay(op.overlayId)) return missing(op.overlayId);
        removeOverlay(op.overlayId);
        return;
      }
      case 'music': {
        if (op.remove) {
          if (op.trackKey) return void fail('Either remove the music or pick a track, not both.');
          delete t.audio.music;
          return;
        }
        if (!op.trackKey && op.volume == null) return void fail('Say the music track or volume.');
        if (op.trackKey && rules.noMusic) return void fail(`This video stays without music${rule('noMusic')}.`);
        if (op.volume != null && !(op.volume >= 0 && op.volume <= 1)) return void fail('Music volume must be between 0 and 1.');
        if (!op.trackKey && !t.audio.music) return void fail('This video has no music yet: pick a track first.');
        const cur = t.audio.music;
        t.audio.music = {
          trackKey: op.trackKey || cur!.trackKey,
          volume: op.volume != null ? Math.round(op.volume * 100) / 100 : (cur?.volume ?? 0.18),
          duck: cur?.duck ?? true,
        };
        return;
      }
      case 'look': {
        if (!op.preset && op.intensity == null) return void fail('Say the look or its strength.');
        if (op.preset) {
          if (!TIMELINE_LOOK_PRESETS.includes(op.preset)) return void fail('Unknown look.');
          if (rules.allowedLooks?.length && !rules.allowedLooks.includes(op.preset) && op.preset !== 'auto') {
            return void fail(`Look "${op.preset}" is not allowed${rule('allowedLooks')}.`);
          }
          t.look.preset = op.preset;
        }
        if (op.intensity != null) {
          if (!(op.intensity >= 0 && op.intensity <= 1)) return void fail('Look strength must be between 0 and 1.');
          t.look.intensity = Math.round(op.intensity * 100) / 100;
        }
        return;
      }
    }

    function removeOverlay(id: string) {
      const o = t.overlays.find((x) => x.id === id)!;
      if (o.kind === 'logo' && rules.keepLogo) return void fail(`The logo must stay${rule('keepLogo')}.`);
      if (o.kind === 'cta' && rules.keepCta) return void fail(`The call-to-action card must stay${rule('keepCta')}.`);
      t.overlays.splice(t.overlays.indexOf(o), 1);
    }
  });

  if (problems.length) return { problems, result };

  if (arollChanged) relayoutAfterAroll(before, t, result.warnings);
  // Without the end card the video is shorter: overlays that ran to the old end stop at the new one.
  const totalMs = timelineDurationMs(t);
  for (const o of t.overlays) {
    if (o.atMs < totalMs && o.atMs + o.durMs > totalMs && o.atMs + o.durMs <= timelineDurationMs(before) + 33) {
      o.durMs = totalMs - o.atMs;
    }
  }

  // The edited timeline must still be a valid Timeline v1 and keep the skill limits.
  const invalid = validateTimelineV1(t);
  for (const reason of invalid) problems.push({ index: ops.length - 1, type: 'timeline', reason });
  if (rules.maxDurationMs && timelineDurationMs(t) > rules.maxDurationMs + 33 && timelineDurationMs(t) > timelineDurationMs(before)) {
    problems.push({
      index: ops.length - 1,
      type: 'timeline',
      reason: `The video would be longer than ${Math.round(rules.maxDurationMs / 1000)} s${rule('maxDurationMs')}.`,
    });
  }
  if (rules.keepLogo && before.overlays.some((o) => o.kind === 'logo') && !t.overlays.some((o) => o.kind === 'logo')) {
    problems.push({ index: ops.length - 1, type: 'timeline', reason: `The logo must stay${rule('keepLogo')}.` });
  }
  return { problems, result };
}

/** Caption words in [fromMs, toMs) replaced by `text`, spread evenly over the same time. */
function replaceCaptionWords(words: TimelineCaptionWord[], fromMs: number, toMs: number, text: string): TimelineCaptionWord[] {
  const hit = words.filter((w) => w.endMs > fromMs && w.startMs < toMs);
  const start = hit.length ? Math.min(...hit.map((w) => w.startMs)) : fromMs;
  const end = hit.length ? Math.max(...hit.map((w) => w.endMs)) : toMs;
  const parts = parseProductMentions(text).plain.split(/\s+/).filter(Boolean).slice(0, 60);
  const step = Math.max(1, Math.floor((end - start) / Math.max(1, parts.length)));
  const fresh = parts.map((p, i) => ({
    text: p,
    startMs: start + i * step,
    endMs: i === parts.length - 1 ? end : start + (i + 1) * step,
  }));
  return [...words.filter((w) => !hit.includes(w)), ...fresh].sort((a, b) => a.startMs - b.startMs);
}

/**
 * After talking clips were trimmed / split / removed: pack them back to back, then move captions
 * and B-roll with the words they sat on (through the take's own times). B-roll whose words were cut
 * keeps its place; overlaps are trimmed, and anything past the end is cut.
 */
function relayoutAfterAroll(before: TimelineV1, t: TimelineV1, warnings: string[]) {
  let atMs = 0;
  for (const c of [...t.aroll].sort((a, b) => a.atMs - b.atMs)) {
    c.atMs = atMs;
    atMs += dur(c);
  }
  t.aroll.sort((a, b) => a.atMs - b.atMs);
  const talkMs = atMs;

  // Output ms on the old timeline → output ms on the new one (null when that moment was cut).
  const remap = (outMs: number): number | null => {
    const old = before.aroll.find((c) => outMs >= c.atMs && outMs < c.atMs + dur(c));
    if (!old) return null;
    const src = old.srcInMs + (outMs - old.atMs);
    const now = t.aroll.find((c) => c.takeKey === old.takeKey && src >= c.srcInMs && src < c.srcOutMs);
    return now ? now.atMs + (src - now.srcInMs) : null;
  };

  if (t.captions) {
    const words: TimelineCaptionWord[] = [];
    for (const w of t.captions.words) {
      const s = remap(w.startMs);
      if (s == null) continue;
      words.push({ ...w, startMs: s, endMs: Math.min(talkMs, s + (w.endMs - w.startMs)) });
    }
    t.captions = { ...t.captions, words };
  }

  const placed: TimelineBroll[] = [];
  for (const b of [...t.broll].map((x) => ({ ...x, atMs: remap(x.atMs) ?? Math.min(x.atMs, Math.max(0, talkMs - x.durMs)) })).sort((a, b) => a.atMs - b.atMs)) {
    const prev = placed[placed.length - 1];
    if (prev && prev.atMs + prev.durMs > b.atMs) {
      prev.durMs = b.atMs - prev.atMs;
      if (prev.durMs < TIMELINE_MIN_BROLL_MS) {
        placed.pop();
        warnings.push(`Scene "${prev.id}" was dropped: there was no room left after the cut.`);
      } else {
        warnings.push(`Scene "${prev.id}" was shortened to make room.`);
      }
    }
    if (b.atMs + b.durMs > talkMs) b.durMs = talkMs - b.atMs;
    if (b.durMs < TIMELINE_MIN_BROLL_MS) {
      warnings.push(`Scene "${b.id}" was dropped: it fell past the end.`);
      continue;
    }
    placed.push(b);
  }
  t.broll = placed;

  // Overlays: the end card follows the new end; whole-video overlays get the new length.
  const oldTalk = before.aroll.reduce((m, c) => Math.max(m, c.atMs + dur(c)), 0);
  const oldTotal = timelineDurationMs(before);
  const endCards = t.overlays.filter((o) => o.kind === 'cta' && o.atMs >= oldTalk - 33);
  const endMs = endCards.reduce((m, o) => Math.max(m, o.durMs), 0);
  const totalMs = talkMs + endMs;
  const overlays: TimelineOverlay[] = [];
  for (const o of t.overlays) {
    if (endCards.includes(o)) {
      overlays.push({ ...o, atMs: talkMs });
      continue;
    }
    const whole = o.atMs <= 0 && o.atMs + o.durMs >= oldTotal - 33;
    const d = whole ? totalMs : Math.min(o.durMs, Math.max(0, totalMs - o.atMs));
    if (d > 0) overlays.push({ ...o, atMs: whole ? 0 : o.atMs, durMs: d });
    else warnings.push(`Overlay "${o.id}" was dropped: it fell past the end.`);
  }
  t.overlays = overlays;
}

/** A plain prompt for a product scene (the product photo goes in as the reference image). */
export function productScenePrompt(scene: StudioProductScene | null, productName: string | null): string {
  const what = productName ? `the ${productName}` : 'the product';
  switch (scene) {
    case 'texture':
      return `Slow push-in close-up on ${what}, showing its real colour, pattern and finish.`;
    case 'before_after':
      return `The same room twice: first with a plain surface, then with ${what} installed. Keep the product's real colour and pattern.`;
    case 'showroom':
      return `A slow walk past ${what} on display in a bright showroom. Keep the product's real colour and pattern.`;
    case 'room':
    default:
      return `${what[0].toUpperCase()}${what.slice(1)} installed in a modern, well-lit home (kitchen counter, floor or wall). The surface must keep the product's real colour and pattern.`;
  }
}

// ---------------------------------------------------------------- comments

export interface StudioRevisionComment {
  id: string;
  body: string;
  startMs: number;
  endMs: number;
  track?: string | null;
  clipId?: string | null;
}

const overlapMs = (aS: number, aE: number, bS: number, bE: number) => Math.max(0, Math.min(aE, bE) - Math.max(aS, bS));

/** The B-roll scene a comment points at: its clip id, else the scene most under the comment's time. */
function brollFor(c: StudioRevisionComment, t: TimelineV1): TimelineBroll | null {
  if (c.clipId) return t.broll.find((b) => b.id === c.clipId) ?? null;
  const s = c.startMs;
  const e = Math.max(c.endMs, c.startMs + 1);
  let best: TimelineBroll | null = null;
  let bestMs = 0;
  for (const b of t.broll) {
    const ov = overlapMs(s, e, b.atMs, b.atMs + b.durMs);
    if (ov > bestMs) {
      best = b;
      bestMs = ov;
    }
  }
  return best;
}

function arollFor(c: StudioRevisionComment, t: TimelineV1): TimelineAroll | null {
  if (c.clipId) return t.aroll.find((a) => a.id === c.clipId) ?? null;
  const mid = c.endMs > c.startMs ? (c.startMs + c.endMs) / 2 : c.startMs;
  return t.aroll.find((a) => mid >= a.atMs && mid < a.atMs + dur(a)) ?? null;
}

function overlayFor(c: StudioRevisionComment, t: TimelineV1, text: string): TimelineOverlay | null {
  if (c.clipId) {
    const byId = t.overlays.find((o) => o.id === c.clipId);
    if (byId) return byId;
  }
  const kind = /\blogo\b/.test(text) ? 'logo' : /(lower third|name card|title card)/.test(text) ? 'lower_third' : /(\bcta\b|end card|call to action|button)/.test(text) ? 'cta' : null;
  const hits = t.overlays.filter((o) => (!kind || o.kind === kind) && (c.startMs < o.atMs + o.durMs && Math.max(c.endMs, c.startMs + 1) > o.atMs));
  return hits[0] ?? (kind ? (t.overlays.find((o) => o.kind === kind) ?? null) : null);
}

function sceneOf(text: string): StudioProductScene {
  if (/(close[- ]?up|texture|zoom in|push[- ]in|pattern)/.test(text)) return 'texture';
  if (/before.{0,10}after/.test(text)) return 'before_after';
  if (/showroom|display|slab/.test(text)) return 'showroom';
  return 'room';
}

/**
 * Dry-run planner (no AI, never spends): keyword rules for the common asks. Every open top-level
 * comment gives at least one op; what it cannot do safely becomes a `note`.
 */
export function heuristicRevisionOps(comments: StudioRevisionComment[], input: TimelineV1): StudioRevisionOp[] {
  const t = withOverlayIds(input);
  const ops: StudioRevisionOp[] = [];
  for (const c of comments ?? []) {
    const { productIds, plain } = parseProductMentions(c.body);
    const text = plain.toLowerCase();
    const commentId = c.id;
    const reason = plain.slice(0, 300);
    const before = ops.length;
    const track = (c.track ?? '').toLowerCase();
    const b = track === 'aroll' ? null : brollFor(c, t);
    const quoted = plain.match(/["“']([^"”']{1,300})["”']/)?.[1]?.trim();

    // @product → put that product on the scene.
    if (productIds.length) {
      if (b) {
        const scene = sceneOf(text);
        ops.push({ type: 'replace_scene', brollId: b.id, productId: productIds[0], productScene: scene, prompt: productScenePrompt(scene, mentionName(c.body)), commentId, reason });
      } else {
        ops.push({ type: 'note', text: `No scene at this time to show the product on: ${reason}`, commentId, reason });
      }
      continue;
    }

    const overlayWords = /\b(logo|overlay|lower third|name card|title card|end card|cta|call to action|button|sticker|text box)\b/.test(text);
    const captionWords = /\b(caption|captions|subtitle|subtitles)\b/.test(text);
    const musicWords = /\b(music|song|track|bgm|background sound)\b/.test(text);

    // Music.
    if (musicWords) {
      const cur = t.audio.music?.volume ?? 0.18;
      if (/\b(no|remove|without|stop|turn off|mute)\b/.test(text)) ops.push({ type: 'music', remove: true, commentId, reason });
      else if (/\b(louder|higher|more|up|increase|raise|boost)\b/.test(text)) ops.push({ type: 'music', volume: Math.min(1, round2(cur + 0.1)), commentId, reason });
      else if (/\b(quieter|softer|lower|less|down|decrease|reduce|too loud)\b/.test(text)) ops.push({ type: 'music', volume: Math.max(0.02, round2(cur - 0.08)), commentId, reason });
    }

    // Look.
    const look: TimelineLookPreset | null = /\bwarm(er)?\b/.test(text)
      ? 'warm'
      : /\b(cool|cooler|colder|blue)\b/.test(text)
        ? 'cool'
        : /\b(black and white|b&w|mono|monochrome|grayscale|greyscale)\b/.test(text)
          ? 'mono'
          : /\bcinematic|filmic|moody\b/.test(text)
            ? 'cinematic'
            : /\b(vivid|more colou?r|brighter colou?rs|punchy|saturated)\b/.test(text)
              ? 'vivid'
              : /\b(natural|less filter|no filter)\b/.test(text)
                ? 'natural'
                : null;
    if (look) ops.push({ type: 'look', preset: look, commentId, reason });

    // Captions.
    if (captionWords && quoted) {
      ops.push({ type: 'caption_text', fromMs: c.startMs, toMs: Math.max(c.endMs, c.startMs + 1000), text: quoted, commentId, reason });
    } else if (captionWords) {
      const pos = /\btop\b/.test(text) ? 'top' : /\b(middle|centre|center)\b/.test(text) ? 'middle' : /\bbottom|lower\b/.test(text) ? 'bottom' : null;
      if (pos) ops.push({ type: 'caption_style', position: pos, commentId, reason });
    } else if (quoted && /\b(say|says|should read|spelling|typo|wrong word)\b/.test(text)) {
      ops.push({ type: 'caption_text', fromMs: c.startMs, toMs: Math.max(c.endMs, c.startMs + 1000), text: quoted, commentId, reason });
    }

    // Speed: not in Timeline v1.
    if (/\b(speed up|slow down|slow motion|slow-mo|faster|slower)\b/.test(text)) {
      ops.push({ type: 'speed', clipId: b?.id ?? arollFor(c, t)?.id ?? null, factor: /\b(slow|slower)\b/.test(text) ? 0.75 : 1.25, commentId, reason });
    }

    const removeAsk = /\b(remove|delete|drop|get rid of|take out|cut this|cut it|don't need|do not need)\b/.test(text) && !musicWords;
    if (removeAsk && overlayWords) {
      const o = overlayFor(c, t, text);
      ops.push(o ? { type: 'remove_overlay', overlayId: o.id!, commentId, reason } : { type: 'note', text: `No overlay found at this time: ${reason}`, commentId, reason });
    } else if (removeAsk) {
      const a = b ? null : arollFor(c, t);
      if (b) ops.push({ type: 'remove_clip', clipId: b.id, commentId, reason });
      else if (a) ops.push({ type: 'remove_clip', clipId: a.id, commentId, reason });
    } else if (/\b(shorter|trim|too long|cut down|tighten)\b/.test(text)) {
      if (b) {
        const cut = Math.min(Math.round(b.durMs * 0.3), b.durMs - TIMELINE_MIN_BROLL_MS);
        if (cut > 0) ops.push({ type: 'trim_clip', clipId: b.id, cutEndMs: cut, commentId, reason });
      } else {
        const a = arollFor(c, t);
        const cut = a ? Math.min(Math.round(dur(a) * 0.25), dur(a) - TIMELINE_MIN_AROLL_MS) : 0;
        if (a && cut > 0) ops.push({ type: 'trim_clip', clipId: a.id, cutEndMs: cut, commentId, reason });
      }
    } else if (/\b(move|later|earlier|start at)\b/.test(text) && overlayWords) {
      const o = overlayFor(c, t, text);
      const pos = /\btop[- ]?left\b/.test(text) ? 'top-left' : /\btop[- ]?right\b/.test(text) ? 'top-right' : /\bbottom[- ]?left\b/.test(text) ? 'bottom-left' : /\bbottom[- ]?right\b/.test(text) ? 'bottom-right' : null;
      if (o && pos) ops.push({ type: 'move_overlay', overlayId: o.id!, position: pos, commentId, reason });
    } else if (/\b(regenerate|redo|re-?make|new (clip|scene|shot|visual)|different (clip|scene|shot|visual)|replace|change (this|the) (clip|scene|shot|visual)|make (this|it)|show)\b/.test(text)) {
      if (b) ops.push({ type: 'regenerate_scene', brollId: b.id, prompt: plain.slice(0, MAX_PROMPT_CHARS), commentId, reason });
    }

    if (ops.length === before) ops.push({ type: 'note', text: plain.slice(0, 500) || 'Comment', commentId, reason });
  }
  return ops;
}

function mentionName(body: string): string | null {
  return body.match(/@\[([^\]\n]{1,120})\]\(product:/)?.[1] ?? null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- AI planner (Claude)

/** Short text picture of the timeline with every stable id (for the AI planner, QA and critic). */
export function summarizeTimeline(input: TimelineV1): string {
  const t = withOverlayIds(input);
  const s = (ms: number) => (ms / 1000).toFixed(1);
  const lines: string[] = [];
  lines.push(`Aspect ${t.aspect}, length ${s(timelineDurationMs(t))} s, look ${t.look.preset} (${t.look.intensity}).`);
  lines.push(t.audio.music ? `Music: ${t.audio.music.trackKey.split('/').pop()} at volume ${t.audio.music.volume}.` : 'Music: none.');
  for (const a of t.aroll) lines.push(`Talking clip ${a.id}: ${s(a.atMs)}–${s(a.atMs + dur(a))} s.`);
  for (const b of t.broll) {
    lines.push(`Scene ${b.id} (${b.kind}, ${b.layout}): ${s(b.atMs)}–${s(b.atMs + b.durMs)} s${b.prompt ? `, shows: ${b.prompt.slice(0, 160)}` : ''}.`);
  }
  for (const o of t.overlays) {
    const p = o.props ?? {};
    const label = String(p.title ?? p.text ?? p.position ?? '').slice(0, 60);
    lines.push(`Overlay ${o.id} (${o.kind}): ${s(o.atMs)}–${s(o.atMs + o.durMs)} s${label ? `, "${label}"` : ''}.`);
  }
  if (t.captions) {
    const words = t.captions.words;
    lines.push(`Captions: style ${t.captions.styleId}, position ${t.captions.options?.position ?? 'bottom'}, ${words.length} words.`);
    // Caption words in ~4 s chunks with times, so the AI can quote and time a fix.
    let chunk: TimelineCaptionWord[] = [];
    const flush = () => {
      if (chunk.length) lines.push(`  ${s(chunk[0].startMs)}–${s(chunk[chunk.length - 1].endMs)} s: ${chunk.map((w) => w.text).join(' ')}`);
      chunk = [];
    };
    for (const w of words.slice(0, 600)) {
      if (chunk.length && w.startMs - chunk[0].startMs > 4000) flush();
      chunk.push(w);
    }
    flush();
  } else lines.push('Captions: none.');
  return lines.join('\n');
}

/** JSON schema of the AI planner's answer (STUDIO_OPS.revisionPlan). */
export const REVISION_PLAN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    ops: {
      type: 'array',
      maxItems: MAX_REVISION_OPS,
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: [...REVISION_OP_TYPES] },
          commentId: { type: 'string' },
          reason: { type: 'string', description: 'One short sentence: what this change does for the comment.' },
          clipId: { type: 'string' },
          withClipId: { type: 'string' },
          brollId: { type: 'string' },
          overlayId: { type: 'string' },
          cutStartMs: { type: 'integer', minimum: 0 },
          cutEndMs: { type: 'integer', minimum: 0 },
          atMs: { type: 'integer', minimum: 0 },
          toMs: { type: 'integer', minimum: 0 },
          durMs: { type: 'integer', minimum: 1 },
          fromMs: { type: 'integer', minimum: 0 },
          factor: { type: 'number' },
          prompt: { type: 'string' },
          tool: { type: 'string' },
          productId: { type: 'string' },
          productScene: { type: 'string', enum: [...PRODUCT_SCENES] },
          text: { type: 'string' },
          styleId: { type: 'string' },
          position: { type: 'string' },
          trackKey: { type: 'string' },
          volume: { type: 'number', minimum: 0, maximum: 1 },
          remove: { type: 'boolean' },
          preset: { type: 'string', enum: [...TIMELINE_LOOK_PRESETS] },
          intensity: { type: 'number', minimum: 0, maximum: 1 },
        },
        required: ['type', 'commentId', 'reason'],
      },
    },
  },
  required: ['ops'],
};

export const REVISION_PLAN_SYSTEM =
  'You are a senior short-form video editor. You turn review comments into exact timeline edit operations. ' +
  'You point at clips only by the ids given, never by position. You change only what the comments ask. Strict JSON.';

/** The AI planner's prompt: the timeline with ids, the comments, the skill rules and the op list. */
export function revisionPlanPrompt(input: {
  timeline: TimelineV1;
  comments: StudioRevisionComment[];
  rules?: string[];
  products?: Array<{ id: string; name: string }>;
}): string {
  const s = (ms: number) => (ms / 1000).toFixed(1);
  const comments = input.comments
    .map((c) => {
      const where = [c.track ? `track ${c.track}` : '', c.clipId ? `clip ${c.clipId}` : ''].filter(Boolean).join(', ');
      return `- [${c.id}] ${s(c.startMs)}–${s(Math.max(c.endMs, c.startMs))} s${where ? ` (${where})` : ''}: ${c.body.slice(0, 800)}`;
    })
    .join('\n');
  return [
    'TIMELINE (times in seconds; ids in quotes are the only ids you may use):',
    summarizeTimeline(input.timeline),
    '',
    'COMMENTS TO ANSWER:',
    comments || '(none)',
    '',
    input.rules?.length ? `SKILL AND BRAND RULES (never break them):\n${input.rules.map((r) => `- ${r}`).join('\n')}\n` : '',
    input.products?.length ? `PRODUCTS MENTIONED (@product):\n${input.products.map((p) => `- ${p.id}: ${p.name}`).join('\n')}\n` : '',
    'OPERATIONS (all times in whole milliseconds):',
    '- trim_clip {clipId, cutStartMs?, cutEndMs?}: cut that much from the start / end of a talking clip or scene.',
    '- split_clip {clipId, atMs}: split at an output time.',
    '- remove_clip {clipId}: remove a scene, talking clip or overlay.',
    '- move_clip {clipId, toMs}: move a scene to start at toMs.',
    '- reorder_scene {clipId, withClipId}: swap two scenes.',
    '- speed {clipId, factor}: not possible yet; it is shown as a note.',
    '- regenerate_scene {brollId, prompt, tool?}: make a scene again; the prompt says what to show (plain words, no brand names of others).',
    '- replace_scene {brollId, productId, productScene (room | texture | before_after | showroom), prompt?}: put a catalog product on the scene; the product photo is the reference.',
    '- caption_text {fromMs, toMs, text}: replace the caption words in that range.',
    '- caption_style {styleId?, position? (top | middle | bottom)}.',
    '- move_overlay {overlayId, atMs?, durMs?, position?} / remove_overlay {overlayId}.',
    '- music {trackKey?, volume? 0..1, remove?}.',
    '- look {preset? (natural | warm | cool | vivid | cinematic | mono), intensity? 0..1}.',
    '- note {text}: anything you cannot do safely with the operations above.',
    '',
    'Answer every comment with at least one operation and its commentId. Keep cuts small and exact. Never copy people, logos or words from reference videos.',
  ]
    .filter((x) => x !== '')
    .join('\n');
}

// ---------------------------------------------------------------- versions

export interface StudioTimelineChange {
  kind: 'added' | 'removed' | 'changed';
  part: 'talking' | 'scene' | 'overlay' | 'captions' | 'music' | 'look' | 'format';
  id?: string;
  what: string;
}

/** What changed from timeline `a` to timeline `b` (for the version compare view). */
export function compareTimelines(aIn: TimelineV1, bIn: TimelineV1): StudioTimelineChange[] {
  const a = withOverlayIds(aIn);
  const b = withOverlayIds(bIn);
  const out: StudioTimelineChange[] = [];
  const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  if (a.aspect !== b.aspect) out.push({ kind: 'changed', part: 'format', what: `Shape ${a.aspect} → ${b.aspect}` });
  const lenA = timelineDurationMs(a);
  const lenB = timelineDurationMs(b);
  if (Math.abs(lenA - lenB) > 33) out.push({ kind: 'changed', part: 'format', what: `Length ${s(lenA)} → ${s(lenB)}` });

  const byId = <T extends { id?: string }>(list: T[]) => new Map(list.map((x) => [x.id ?? '', x]));
  const diff = <T extends { id?: string }>(
    part: StudioTimelineChange['part'],
    label: string,
    la: T[],
    lb: T[],
    describe: (x: T, y: T) => string | null,
  ) => {
    const ma = byId(la);
    const mb = byId(lb);
    for (const [id] of ma) if (!mb.has(id)) out.push({ kind: 'removed', part, id, what: `${label} ${id} removed` });
    for (const [id, y] of mb) {
      const x = ma.get(id);
      if (!x) out.push({ kind: 'added', part, id, what: `${label} ${id} added` });
      else {
        const d = describe(x, y);
        if (d) out.push({ kind: 'changed', part, id, what: `${label} ${id}: ${d}` });
      }
    }
  };
  diff('talking', 'Talking clip', a.aroll, b.aroll, (x, y) =>
    x.srcInMs !== y.srcInMs || x.srcOutMs !== y.srcOutMs ? `${s(dur(x))} → ${s(dur(y))}` : x.atMs !== y.atMs ? `moved to ${s(y.atMs)}` : null,
  );
  diff('scene', 'Scene', a.broll, b.broll, (x, y) => {
    const parts: string[] = [];
    if (x.mediaKey !== y.mediaKey) parts.push('new picture / clip');
    if ((x.prompt ?? '') !== (y.prompt ?? '')) parts.push('new prompt');
    if (x.atMs !== y.atMs || x.durMs !== y.durMs) parts.push(`${s(x.atMs)}–${s(x.atMs + x.durMs)} → ${s(y.atMs)}–${s(y.atMs + y.durMs)}`);
    if (x.layout !== y.layout) parts.push(`layout ${y.layout}`);
    return parts.length ? parts.join(', ') : null;
  });
  diff('overlay', 'Overlay', a.overlays, b.overlays, (x, y) =>
    x.atMs !== y.atMs || x.durMs !== y.durMs ? 'new time' : !sameTimeline(x.props, y.props) ? 'new details' : null,
  );
  if (!a.captions !== !b.captions) out.push({ kind: b.captions ? 'added' : 'removed', part: 'captions', what: b.captions ? 'Captions added' : 'Captions removed' });
  else if (a.captions && b.captions) {
    if (a.captions.styleId !== b.captions.styleId) out.push({ kind: 'changed', part: 'captions', what: `Caption style ${a.captions.styleId} → ${b.captions.styleId}` });
    if ((a.captions.options?.position ?? 'bottom') !== (b.captions.options?.position ?? 'bottom')) {
      out.push({ kind: 'changed', part: 'captions', what: `Caption position → ${b.captions.options?.position ?? 'bottom'}` });
    }
    const ta = a.captions.words.map((w) => w.text).join(' ');
    const tb = b.captions.words.map((w) => w.text).join(' ');
    if (ta !== tb) out.push({ kind: 'changed', part: 'captions', what: 'Caption words changed' });
  }
  const ma = a.audio.music;
  const mb = b.audio.music;
  if (!ma !== !mb) out.push({ kind: mb ? 'added' : 'removed', part: 'music', what: mb ? 'Music added' : 'Music removed' });
  else if (ma && mb) {
    if (ma.trackKey !== mb.trackKey) out.push({ kind: 'changed', part: 'music', what: 'New music track' });
    if (ma.volume !== mb.volume) out.push({ kind: 'changed', part: 'music', what: `Music volume ${ma.volume} → ${mb.volume}` });
  }
  if (a.look.preset !== b.look.preset || a.look.intensity !== b.look.intensity) {
    out.push({ kind: 'changed', part: 'look', what: `Look ${a.look.preset} (${a.look.intensity}) → ${b.look.preset} (${b.look.intensity})` });
  }
  return out;
}

/** What an approved version used, for the skills' variety memory. */
export function varietyPicksOf(t: TimelineV1): {
  theme: string | null;
  captionStyle: string | null;
  captionColours: string[];
  music: string | null;
  prompts: string[];
} {
  const colours = Object.values(t.captions?.options?.colors ?? {}).filter((c): c is string => typeof c === 'string' && !!c);
  return {
    theme: t.look?.preset ?? null,
    captionStyle: t.captions?.styleId ?? null,
    captionColours: [...new Set(colours)].slice(0, 6),
    music: t.audio?.music?.trackKey ?? null,
    prompts: (t.broll ?? [])
      .map((b) => b.prompt)
      .filter((p): p is string => typeof p === 'string' && !!p.trim())
      .map((p) => p.slice(0, 300))
      .slice(0, 12),
  };
}

// ---------------------------------------------------------------- QA

export interface StudioQaResult {
  item: string;
  /** null: not checked (AI off or no frames). */
  pass: boolean | null;
  note: string;
  /** 'checks' (deterministic), a skill / brand source, or 'product honesty'. */
  source: string;
  /** Ops that would fix a failed item ("Fix all"). */
  fix?: StudioRevisionOp[];
}

/** Checks that need no AI: they always run, also in a dry run. */
export function deterministicQa(t: TimelineV1, script: { hook?: string; cta?: string } | null): StudioQaResult[] {
  const out: StudioQaResult[] = [];
  const total = timelineDurationMs(t);
  const talk = t.aroll.reduce((m, c) => Math.max(m, c.atMs + dur(c)), 0);
  const tw = withOverlayIds(t);
  out.push({
    item: 'Captions are on',
    pass: !!t.captions && t.captions.words.length > 0,
    note: t.captions?.words.length ? `${t.captions.words.length} caption words.` : 'No captions: most people watch without sound.',
    source: 'checks',
  });
  const cta = tw.overlays.find((o) => o.kind === 'cta' && o.atMs >= talk - 33);
  out.push({
    item: 'Ends with a call to action',
    pass: !!cta || !!script?.cta,
    note: cta ? 'End card is there.' : script?.cta ? 'The script ends with a call to action (no end card).' : 'No end card and no call to action in the script.',
    source: 'checks',
  });
  out.push({
    item: 'Logo is shown',
    pass: tw.overlays.some((o) => o.kind === 'logo'),
    note: tw.overlays.some((o) => o.kind === 'logo') ? 'Logo overlay is there.' : 'No logo overlay.',
    source: 'checks',
  });
  out.push({
    item: 'Length fits a reel (at most 90 s)',
    pass: total <= 90_000,
    note: `${(total / 1000).toFixed(1)} s.`,
    source: 'checks',
  });
  const firstCut = t.broll.length ? Math.min(...t.broll.map((b) => b.atMs)) : null;
  out.push({
    item: 'Something changes in the first 3 seconds (hook)',
    pass: firstCut !== null ? firstCut <= 3000 || t.aroll.length > 1 : t.aroll.length > 1,
    note: firstCut !== null ? `First scene at ${(firstCut / 1000).toFixed(1)} s.` : 'No scenes; only the speaker.',
    source: 'checks',
  });
  const vol = t.audio.music?.volume;
  const loud = typeof vol === 'number' && vol > 0.35 && t.aroll.length > 0;
  out.push({
    item: 'Music sits under the voice',
    pass: !loud,
    note: typeof vol === 'number' ? `Music volume ${vol}.` : 'No music.',
    source: 'checks',
    ...(loud ? { fix: [{ type: 'music', volume: 0.18, reason: 'Music under the voice.' } as StudioRevisionOp] } : {}),
  });
  return out;
}

/** Every fix op of the failed QA items, in order ("Fix all"). */
export function qaFixOps(results: StudioQaResult[]): StudioRevisionOp[] {
  return results.filter((r) => r.pass === false).flatMap((r) => r.fix ?? []);
}

/** JSON schema of Claude's QA answer (STUDIO_OPS.qa). */
export const QA_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          item: { type: 'string' },
          pass: { type: 'boolean' },
          note: { type: 'string', description: 'One short sentence: what you saw.' },
          source: { type: 'string' },
          fix: { type: 'array', items: (REVISION_PLAN_SCHEMA.properties as Record<string, { items: unknown }>).ops.items },
        },
        required: ['item', 'pass', 'note', 'source'],
      },
    },
  },
  required: ['results'],
};

export const QA_SYSTEM =
  'You are a strict quality reviewer for short business social videos. You judge only what the script, the timeline and the frames show. ' +
  'You never pass a product scene whose stone, colour or pattern looks different from the real product photo. Strict JSON.';

export function qaPrompt(input: {
  timeline: TimelineV1;
  script: { title?: string; hook?: string; lines?: Array<{ text: string }>; cta?: string } | null;
  items: Array<{ item: string; source: string }>;
  frames: Array<{ atSec: number; label: string }>;
  productPhotos: Array<{ name: string; brollId: string }>;
}): string {
  const script = input.script
    ? [`Title: ${input.script.title ?? ''}`, `Hook: ${input.script.hook ?? ''}`, ...(input.script.lines ?? []).map((l) => `- ${l.text}`), `CTA: ${input.script.cta ?? ''}`].join('\n')
    : '(no script)';
  return [
    'SCRIPT:',
    script,
    '',
    'TIMELINE:',
    summarizeTimeline(input.timeline),
    '',
    input.frames.length ? `IMAGES (in order): ${input.frames.map((f) => `${f.label} at ${f.atSec} s`).join('; ')}.` : 'No frames: judge from the script and timeline only.',
    '',
    'CHECK EACH ITEM (answer every one, same wording, same source):',
    ...input.items.map((i) => `- ${i.item} [source: ${i.source}]`),
    ...(input.productPhotos.length
      ? [
          '',
          'PRODUCT HONESTY: for each product scene below, compare its frame with the real product photo. Add one result per scene with source "product honesty"; pass only when the stone looks the same (colour, pattern, finish).',
          ...input.productPhotos.map((p) => `- scene ${p.brollId}: ${p.name}`),
        ]
      : []),
    '',
    'For a failed item, add `fix` ops (same operation format as the editor: regenerate_scene, caption_text, music, look, trim_clip, …) when an edit can fix it; otherwise leave fix out.',
  ].join('\n');
}

// ---------------------------------------------------------------- critic

export interface StudioCriticVerdict {
  commentId: string;
  done: boolean;
  note: string;
}

export const CRITIC_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          commentId: { type: 'string' },
          done: { type: 'boolean' },
          note: { type: 'string' },
        },
        required: ['commentId', 'done', 'note'],
      },
    },
  },
  required: ['verdicts'],
};

export const CRITIC_WATCH_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    moments: {
      type: 'array',
      items: {
        type: 'object',
        properties: { atSec: { type: 'number' }, what: { type: 'string' } },
        required: ['atSec', 'what'],
      },
    },
    music: { type: 'string' },
    captions: { type: 'string' },
  },
  required: ['moments'],
};

export function criticPrompt(input: {
  timeline: TimelineV1;
  comments: StudioRevisionComment[];
  ops: StudioRevisionOp[];
  notes: unknown;
  frames: Array<{ atSec: number }>;
}): string {
  return [
    'A reviewer left these comments; an editor applied the changes below and rendered a new preview.',
    'For each comment, say if the new preview really does what it asked (done true / false) with one short sentence why.',
    '',
    'COMMENTS:',
    ...input.comments.map((c) => `- [${c.id}] ${(c.startMs / 1000).toFixed(1)} s: ${parseProductMentions(c.body).plain.slice(0, 500)}`),
    '',
    'CHANGES APPLIED:',
    ...input.ops.map((o) => `- ${o.type}${o.commentId ? ` for ${o.commentId}` : ''}${o.reason ? `: ${o.reason}` : ''}`),
    '',
    'NEW TIMELINE:',
    summarizeTimeline(input.timeline),
    '',
    `WHAT A VIEWER SAW (timed notes): ${JSON.stringify(input.notes ?? null).slice(0, 6000)}`,
    input.frames.length ? `IMAGES: frames at ${input.frames.map((f) => `${f.atSec} s`).join(', ')}.` : '',
  ].join('\n');
}
