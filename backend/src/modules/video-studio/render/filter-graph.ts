import { buildAss, clipWindow } from './ass-subtitles.js';
import {
  CURSOR_PNG_BASE64,
  CURSOR_PX,
  CURSOR_TIP,
  RING_PNG_BASE64,
  RING_PX,
} from './pointer-art.js';
import {
  backgroundSegmentChains,
  type BgMediaInfo,
  type BgRenderInput,
} from '../background/studio-background.util.js';
import { LUT_SIZE, lutCube, resolveLook, type LookPreset } from './looks.js';
import {
  even,
  renderSize,
  smartCrop,
  type RenderQuality,
} from './smart-crop.js';
import {
  atempoChain,
  cutTransitionFor,
  effectLook,
  effectLutName,
  effectsFilters,
  speedOf,
  transitionGraph,
  voiceEnhanceFilters,
  zoomFilter,
} from './effects.js';
import {
  MAX_TIMELINE_MS,
  arollOutMs,
  isSafeStorageKey,
  type CutTransitionType,
  type Aspect,
  type BrollItem,
  type BrollMotion,
  type TimelineOverlay,
  type TimelineV1,
} from './timeline.types.js';

/**
 * Timeline v1 → one ffmpeg command (inputs + a single -filter_complex graph). Pure: no files,
 * no ffmpeg, so it is unit-tested directly. The service writes `assets` into the work dir and
 * runs ffmpeg with that dir as cwd (assets are referenced by bare file name, no escaping).
 *
 * Video:  A-roll clips (input-seeked, face-aware crop) + black fillers → concat
 *         → B-roll overlays (full / PiP, Ken Burns, cut/fade/slide/zoom)
 *         → look (lut3d + eq + colorbalance, blended by intensity)
 *         → logos → CTA dim → ASS (captions + text overlays) → yuv420p
 * Audio:  A-roll voice (+ silence fillers) → denoise → [B-roll clips' own sound, when asked]
 *         → [music, ducked by sidechaincompress]
 *         → loudnorm to target LUFS
 */

export const FPS = 30;
export const SAMPLE_RATE = 48000;
const AUDIO_FMT = `aformat=sample_fmts=fltp:sample_rates=${SAMPLE_RATE}:channel_layouts=stereo`;
/** Shortest A-roll piece we keep; smaller slivers are dropped. */
const MIN_CLIP_MS = 40;
/** B-roll transition length (capped at a third of the item). */
const TRANSITION_MS = 400;
/** Ken Burns travel: zoom 1.0 → 1.15. */
const KB_ZOOM = 0.15;

export interface MediaInfo {
  /** Local file path (absolute, or relative to the ffmpeg cwd). */
  path: string;
  width: number;
  height: number;
  /** Null for still images. */
  durationMs: number | null;
  isImage: boolean;
  hasVideo: boolean;
  hasAudio: boolean;
}

export interface RenderPlanOptions {
  /** arnndn model file name (in the work dir). Without it denoise uses afftdn. */
  denoiseModel?: string;
  font?: string;
  fontsDir?: string;
  x264Preset?: string;
  threads?: number;
  /**
   * The A-roll already joined into one file (buildArollPieces + concat). The main command then
   * reads one A-roll input instead of one input per clip. Without it, a long cut with many clips
   * opens every clip at once and ffmpeg buffers their frames until concat reaches them
   * (a 55-clip cut took ~7 GB and took prod down on 2026-11-12).
   */
  prebuiltAroll?: string;
  /** Emoji sticker pictures the engine made, by overlay index (file names in the work dir). */
  stickerFiles?: Record<number, string>;
}

export interface RenderPlanInput {
  timeline: TimelineV1;
  quality: RenderQuality;
  /** Probed local media by storage key. */
  media: Record<string, MediaInfo>;
  output: string;
  options?: RenderPlanOptions;
}

export interface RenderAsset {
  name: string;
  content: string | Buffer;
}

/** A small ffmpeg run before the main one (its output is an input of the main graph). */
export interface RenderPreStep {
  args: string[];
  output: string;
  durationMs: number;
}

export interface RenderPlan {
  /** Run these first, in order, in the same work dir. */
  preRenders: RenderPreStep[];
  args: string[];
  filterComplex: string;
  assets: RenderAsset[];
  durationMs: number;
  width: number;
  height: number;
  warnings: string[];
}

/** Seconds with at most 3 decimals ("1.5", "0.033"). */
export const sec = (ms: number) => String(Math.round(ms) / 1000);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

class Inputs {
  readonly args: string[] = [];
  private readonly list: { opts: string[]; path: string }[] = [];
  add(opts: string[], path: string): number {
    this.args.push(...opts, '-i', path);
    this.list.push({ opts, path });
    return this.list.length - 1;
  }
  /** A copy with the same input indexes, to add more inputs to without changing this one. */
  fork(): Inputs {
    const copy = new Inputs();
    for (const i of this.list) copy.add(i.opts, i.path);
    return copy;
  }
  /**
   * Only the inputs a filter graph reads (`[3:a]`), renumbered from 0, with the graph rewritten
   * to match. ffmpeg 5.1.9 (Debian, prod) never exits when an audio-only command also opens
   * unused picture inputs (a looped logo), so the render hung until its timeout.
   */
  only(graph: string): { args: string[]; graph: string } {
    const used = [
      ...new Set(
        [...graph.matchAll(/\[(\d+):[av]\]/g)].map((m) => Number(m[1])),
      ),
    ].sort((a, b) => a - b);
    const index = new Map(used.map((old, i) => [old, i]));
    return {
      args: used.flatMap((i) => [
        ...this.list[i].opts,
        '-i',
        this.list[i].path,
      ]),
      graph: graph.replace(
        /\[(\d+):([av])\]/g,
        (all, n: string, kind: string) =>
          index.has(Number(n)) ? `[${index.get(Number(n))}:${kind}]` : all,
      ),
    };
  }
}

export interface Segment {
  kind: 'clip' | 'filler' | 'transition';
  atMs: number;
  durMs: number;
  clipIndex?: number;
  /** Source time in the take where this piece starts (clip / transition: clip A). */
  srcMs?: number;
  /** Where this piece starts inside its clip, on the output timeline (zoom keyframes). */
  offsetMs?: number;
  /** Transition pieces: the incoming clip, its source start (may be < 0: frozen first frame). */
  toClipIndex?: number;
  toSrcMs?: number;
  toOffsetMs?: number;
  /** Transition pieces: where the cut is inside the piece (= half its length). */
  cutMs?: number;
  transition?: { type: Exclude<CutTransitionType, 'cut'>; durMs: number };
}

/** Sorted, non-overlapping A-roll pieces with black fillers in the gaps and at the tail. */
export function layoutAroll(
  timeline: TimelineV1,
  media: Record<string, MediaInfo>,
  totalMs: number,
  warnings: string[],
): Segment[] {
  const clips = timeline.aroll
    .map((c, i) => ({ c, i }))
    .sort((a, b) => a.c.atMs - b.c.atMs || a.i - b.i);
  const segments: Segment[] = [];
  let cursor = 0;
  clips.forEach(({ c, i }, k) => {
    const info = media[c.takeKey];
    if (!info) throw new Error(`Take not found for clip ${c.id}`);
    const srcOut = info.durationMs
      ? Math.min(c.srcOutMs, info.durationMs)
      : c.srcOutMs;
    let dur = Math.round((srcOut - c.srcInMs) / speedOf(c.speed));
    const start = Math.max(c.atMs, cursor);
    const next = clips[k + 1]?.c;
    if (next && start + dur > next.atMs) {
      dur = next.atMs - start;
      warnings.push(
        `Clip ${c.id} overlaps the next clip; trimmed to ${dur} ms`,
      );
    }
    if (start + dur > totalMs) dur = totalMs - start;
    if (dur < MIN_CLIP_MS) {
      warnings.push(`Clip ${c.id} is too short after trimming; skipped`);
      return;
    }
    if (start > cursor)
      segments.push({ kind: 'filler', atMs: cursor, durMs: start - cursor });
    segments.push({
      kind: 'clip',
      atMs: start,
      durMs: dur,
      clipIndex: i,
      srcMs: c.srcInMs,
      offsetMs: 0,
    });
    cursor = start + dur;
  });
  if (totalMs > cursor)
    segments.push({ kind: 'filler', atMs: cursor, durMs: totalMs - cursor });
  return withCutTransitions(timeline, segments, warnings);
}

/**
 * Cut transitions: where two clips meet back to back and a transition applies, the last half of
 * the first and the first half of the second become one transition piece (xfade), so every
 * clip keeps its place on the timeline (captions and B-roll stay in sync). The outgoing clip
 * runs on past its cut (or holds its last frame), the incoming one starts early (or holds its
 * first frame). The sound still cuts at the cut.
 */
function withCutTransitions(
  t: TimelineV1,
  segments: Segment[],
  warnings: string[],
): Segment[] {
  const out: Segment[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const prev = out[out.length - 1];
    if (
      seg.kind === 'clip' &&
      prev?.kind === 'clip' &&
      prev.atMs + prev.durMs === seg.atMs
    ) {
      const a = t.aroll[prev.clipIndex!];
      const b = t.aroll[seg.clipIndex!];
      const tr = cutTransitionFor(t, b.transitionIn);
      if (tr) {
        // Each side keeps at least MIN_CLIP_MS of its own; whole frames.
        const room = Math.min(prev.durMs, seg.durMs) - MIN_CLIP_MS;
        const halfF = Math.floor((Math.min(tr.durMs / 2, room) * FPS) / 1000);
        if (halfF >= 2) {
          const h = Math.round((halfF * 1000) / FPS);
          const sa = speedOf(a.speed);
          const sb = speedOf(b.speed);
          const cut = seg.atMs;
          prev.durMs -= h;
          const fromOut = cut - h;
          out.push({
            kind: 'transition',
            atMs: fromOut,
            durMs: 2 * h,
            clipIndex: prev.clipIndex,
            srcMs: Math.round(prev.srcMs! + (fromOut - prev.atMs) * sa),
            offsetMs: prev.offsetMs! + (fromOut - prev.atMs),
            toClipIndex: seg.clipIndex,
            toSrcMs: Math.round(seg.srcMs! - h * sb),
            toOffsetMs: seg.offsetMs! - h,
            cutMs: h,
            transition: { type: tr.type, durMs: 2 * h },
          });
          out.push({
            ...seg,
            atMs: seg.atMs + h,
            durMs: seg.durMs - h,
            srcMs: Math.round(seg.srcMs! + h * sb),
            offsetMs: seg.offsetMs! + h,
          });
          continue;
        }
        warnings.push(
          `Clip ${b.id} is too short for its transition; hard cut used`,
        );
      }
    }
    out.push({ ...seg });
  }
  return out;
}

/** Timeline length: the end of the last A-roll clip, B-roll item or overlay. */
export function timelineDurationMs(t: TimelineV1): number {
  let end = 0;
  const sorted = [...t.aroll].sort((a, b) => a.atMs - b.atMs);
  let cursor = 0;
  for (const c of sorted) {
    cursor = Math.max(cursor, c.atMs) + arollOutMs(c);
    end = Math.max(end, cursor);
  }
  for (const b of t.broll) end = Math.max(end, b.atMs + b.durMs);
  for (const o of t.overlays) end = Math.max(end, o.atMs + o.durMs);
  return Math.min(end, MAX_TIMELINE_MS);
}

function defaultMotion(b: BrollItem, isImage: boolean): BrollMotion {
  if (b.motion) return b.motion;
  return isImage && b.kind === 'product_photo' ? 'kenburns_in' : 'none';
}

/** zoompan z/x/y expressions for a still (n = frame count) or a video (per frame, d=1). */
export function zoompanExprs(
  motion: BrollMotion,
  frames: number,
  zoomInFrames: number,
): { z: string; x: string; y: string } {
  const n = Math.max(1, frames - 1);
  let z = '1';
  let x = 'iw/2-(iw/zoom/2)';
  const y = 'ih/2-(ih/zoom/2)';
  if (motion === 'kenburns_in') z = `1+${KB_ZOOM}*on/${n}`;
  else if (motion === 'kenburns_out') z = `${1 + KB_ZOOM}-${KB_ZOOM}*on/${n}`;
  else if (motion === 'pan_left' || motion === 'pan_right') {
    z = String(1 + KB_ZOOM * 0.8);
    x =
      motion === 'pan_left'
        ? `(iw-iw/zoom)*(1-on/${n})`
        : `(iw-iw/zoom)*on/${n}`;
  }
  if (zoomInFrames > 0) {
    // Zoom transition: start 15% closer and settle in, multiplied onto the motion.
    z = `(${z})*if(lt(on,${zoomInFrames}),${1 + KB_ZOOM}-${KB_ZOOM}*on/${zoomInFrames},1)`;
  }
  return { z, x, y };
}

interface Box {
  w: number;
  h: number;
  x: number;
  y: number;
  border: number;
}

function brollBox(
  layout: BrollItem['layout'],
  aspect: Aspect,
  W: number,
  H: number,
  pip?: BrollItem['pip'],
): Box {
  if (layout === 'full') return { w: W, h: H, x: 0, y: 0, border: 0 };
  const short = Math.min(W, H);
  const border = even(short * 0.008);
  if (pip) {
    // Own PiP box: the item's width share, the frame's shape (9:16 → 4:5 card like the default).
    const w = even(Math.max(W * 0.1, Math.min(W - 2 * border, W * pip.w)));
    const h = even(
      Math.min(
        H - 2 * border,
        aspect === '9:16' ? (w * 5) / 4 : aspect === '1:1' ? w : (w * 9) / 16,
      ),
    );
    const x = Math.round(Math.max(0, Math.min(W - w - 2 * border, W * pip.x)));
    const y = Math.round(Math.max(0, Math.min(H - h - 2 * border, H * pip.y)));
    return { w, h, x, y, border };
  }
  const w = even(
    W * (aspect === '16:9' ? 0.34 : aspect === '1:1' ? 0.4 : 0.46),
  );
  const h = even(
    aspect === '9:16' ? (w * 5) / 4 : aspect === '1:1' ? w : (w * 9) / 16,
  );
  const margin = even(short * 0.045);
  const top = aspect === '9:16' ? even(H * 0.1) : margin;
  return { w, h, x: W - w - 2 * border - margin, y: top, border };
}

/** Overlay x expression for the slide transition (in from the right, out to the left). */
export function slideX(
  x0: number,
  boxW: number,
  atMs: number,
  endMs: number,
  tMs: number,
): string {
  const a = sec(atMs);
  const e = sec(endMs);
  const t = sec(tMs);
  return (
    `'if(lt(t,${a}+${t}),${x0}+(W-${x0})*(1-(t-${a})/${t}),` +
    `if(gt(t,${e}-${t}),${x0}-(${x0}+${boxW})*((t-(${e}-${t}))/${t}),${x0}))'`
  );
}

function lookFilters(look: LookPreset): string {
  const parts = [`lut3d=file=look.cube:interp=tetrahedral`];
  if (look.eq) {
    const eq = Object.entries(look.eq)
      .map(([k, v]) => `${k}=${v}`)
      .join(':');
    if (eq) parts.push(`eq=${eq}`);
  }
  if (look.colorbalance) {
    const cb = Object.entries(look.colorbalance)
      .map(([k, v]) => `${k}=${v}`)
      .join(':');
    if (cb) parts.push(`colorbalance=${cb}`);
  }
  parts.push('format=yuv420p');
  return parts.join(',');
}

const POSITIONS = [
  'top_left',
  'top_right',
  'bottom_left',
  'bottom_right',
] as const;

function logoPlacement(props: Record<string, unknown>, W: number, H: number) {
  const pos = POSITIONS.includes(props.position as (typeof POSITIONS)[number])
    ? (props.position as (typeof POSITIONS)[number])
    : 'top_right';
  const share =
    typeof props.widthPct === 'number' &&
    props.widthPct > 0 &&
    props.widthPct <= 1
      ? props.widthPct
      : 0.18;
  const opacity =
    typeof props.opacity === 'number' &&
    props.opacity >= 0 &&
    props.opacity <= 1
      ? props.opacity
      : 0.92;
  const m = even(Math.min(W, H) * 0.045);
  const x = pos.endsWith('left') ? String(m) : `W-w-${m}`;
  const y = pos.startsWith('top') ? String(m) : `H-h-${m}`;
  return { width: even(W * share), opacity, x, y };
}

const SAFE_FILE = /^[\w./-]+$/;

/**
 * Where and how a sticker sits: centre at props.x / props.y (shares), width props.size (share
 * of the frame width), rotation props.rotation (degrees), animation props.animation.
 * x / y are overlay expressions (`w` / `h` = the sticker's size, `t` = video time; T0 = start).
 */
export function stickerPlacement(
  props: Record<string, unknown>,
  W: number,
  H: number,
  durMs: number,
) {
  const n = (v: unknown, d: number, lo: number, hi: number) =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.max(lo, Math.min(hi, v))
      : d;
  const cx = n(props.x, 0.5, 0, 1);
  const cy = n(props.y, 0.3, 0, 1);
  const width = even(W * n(props.size, 0.22, 0.04, 0.9));
  const rotation = n(props.rotation, 0, -180, 180);
  const anim = typeof props.animation === 'string' ? props.animation : 'pop';
  const d = durMs / 1000;
  const fadeIn = round3(Math.min(anim === 'none' ? 0.001 : 0.18, d / 4));
  const fadeOut = round3(Math.min(0.2, d / 4));
  const fadeOutAt = round3(Math.max(0, d - fadeOut));
  const x = `${Math.round(W * cx)}-w/2`;
  let y = `${Math.round(H * cy)}-h/2`;
  const drop = Math.round(H * 0.04);
  if (anim === 'pop') {
    // Drops in from a little below with a small overshoot, then rests.
    const p = `clip((t-T0)/0.35,0,1)`;
    y = `${y}+${drop}*(1-${p})*cos(${p}*4.7)`;
  } else if (anim === 'bounce') {
    y = `${y}-${Math.round(H * 0.025)}*abs(sin((t-T0)*3.6))`;
  }
  const rotate =
    anim === 'spin'
      ? `rotate=a='(t)*2*PI/3':c=none:ow='hypot(iw,ih)':oh='hypot(iw,ih)'`
      : Math.abs(rotation) > 0.5
        ? `rotate=a=${round3((rotation * Math.PI) / 180)}:c=none:ow='hypot(iw,ih)':oh='hypot(iw,ih)'`
        : '';
  return { width, x, y, rotate, fadeIn, fadeOut, fadeOutAt };
}

/** How an own picture / clip with a focus box is laid out in its box (all in pixels). */
export interface FocusLayout {
  /** Pre-crop of the source: the largest window with the focus's shape that holds the focus. */
  pre: { x: number; y: number; w: number; h: number };
  /** Pre-crop scaled to this before the zoom (sharper zoom). */
  preScaled: { w: number; h: number };
  /** The focus inside the scaled pre-crop (where the zoom ends). */
  end: { x: number; y: number; w: number; h: number };
  /** Zoom at the end (scaled pre-crop width / focus width). */
  zoom: number;
  /** The shown picture: size and place in the box. */
  fg: { w: number; h: number; x: number; y: number };
  /** Click point in the box (px), or null. */
  point: { x: number; y: number } | null;
  /** Times (s, from the item start): zoom start / end, cursor in, click. */
  t: { zoomFrom: number; zoomTo: number; cursorIn: number; click: number };
}

/** Even and never above x (a crop must fit inside its picture). */
const evenDown = (x: number) => Math.max(2, Math.floor(x / 2) * 2);

/** Breathing room around the focus box (share of its size, each side). */
const FOCUS_PAD = 0.06;

/**
 * Layout of a focused own picture / clip: start on the whole screen, zoom smoothly into the focus,
 * then a cursor glides in and clicks. The picture is shown whole (never cut) at up to 92% of the
 * box width and 74% of its height, a little above the middle (captions sit low).
 */
export function focusLayout(
  srcW: number,
  srcH: number,
  focus: { x: number; y: number; w: number; h: number },
  pointer: { x: number; y: number } | null | undefined,
  boxW: number,
  boxH: number,
  durMs: number,
): FocusLayout {
  const clampN = (v: number, lo: number, hi: number) =>
    Math.max(lo, Math.min(hi, v));
  // Focus in source px, padded, inside the picture.
  let fw = focus.w * srcW;
  let fh = focus.h * srcH;
  let fx = focus.x * srcW - fw * FOCUS_PAD;
  let fy = focus.y * srcH - fh * FOCUS_PAD;
  fw *= 1 + 2 * FOCUS_PAD;
  fh *= 1 + 2 * FOCUS_PAD;
  fw = Math.min(fw, srcW);
  fh = Math.min(fh, srcH);
  // A very wide strip (a whole-width row) would be a thin unreadable band: grow it upwards and
  // downwards (around its middle) until it fills at least about a third of the box height.
  const maxAspect = (boxW * 0.92) / (boxH * 0.34);
  if (fw / fh > maxAspect && fh < srcH) {
    const grown = Math.min(srcH, fw / maxAspect);
    fy -= (grown - fh) / 2;
    fh = grown;
  }
  fx = clampN(fx, 0, srcW - fw);
  fy = clampN(fy, 0, srcH - fh);
  const aspect = fw / fh;
  // Shown size in the box.
  const maxW = boxW * 0.92;
  const maxH = boxH * 0.74;
  const scale = Math.min(maxW / fw, maxH / fh);
  const fgW = even(fw * scale);
  const fgH = even(fh * scale);
  const fgX = Math.round((boxW - fgW) / 2);
  const fgY = Math.round(
    clampN(boxH * 0.44 - fgH / 2, boxH * 0.04, boxH - fgH - boxH * 0.04),
  );
  // Pre-crop: largest window of the focus's shape inside the picture, centred on the focus.
  let pw = Math.min(srcW, srcH * aspect);
  let ph = pw / aspect;
  if (ph > srcH) {
    ph = srcH;
    pw = ph * aspect;
  }
  // Even sizes rounded DOWN and never past the picture: an odd-sized picture (825 px wide)
  // rounded up to 826 made ffmpeg's crop fail and the whole render with it.
  const preW = Math.min(evenDown(pw), evenDown(srcW));
  const preH = Math.min(evenDown(ph), evenDown(srcH));
  const px = clampN(Math.round(fx + fw / 2 - preW / 2), 0, srcW - preW);
  const py = clampN(Math.round(fy + fh / 2 - preH / 2), 0, srcH - preH);
  const pre = { x: px, y: py, w: preW, h: preH };
  // Scale the pre-crop so the focus ends at about twice the shown size (at most 4x up).
  // Scaled so the focus ends at up to 1.6x its shown size (sharp enough), and never more than
  // 2600 px on the long side (memory: one RGB frame of that is ~13 MB).
  const k = clampN(
    Math.min((1.6 * fgW) / fw, 2600 / Math.max(pre.w, pre.h)),
    0.25,
    2.5,
  );
  const preScaled = { w: evenDown(pre.w * k), h: evenDown(pre.h * k) };
  const zoom = Math.max(1, pre.w / fw);
  const endW = Math.min(evenDown(fw * k), preScaled.w);
  const endH = Math.min(evenDown(endW * (fgH / fgW)), preScaled.h);
  const end = {
    x: clampN(Math.round((fx - pre.x) * k), 0, preScaled.w - endW),
    y: clampN(Math.round((fy - pre.y) * k), 0, preScaled.h - endH),
    w: endW,
    h: endH,
  };
  // Times, squeezed for a short item.
  const d = durMs / 1000;
  const f = Math.min(1, d / 3.2);
  const t = {
    zoomFrom: Math.round(0.3 * f * 1000) / 1000,
    zoomTo: Math.round(1.15 * f * 1000) / 1000,
    cursorIn: Math.round(1.25 * f * 1000) / 1000,
    click: Math.round(1.95 * f * 1000) / 1000,
  };
  const point =
    pointer &&
    pointer.x * srcW >= fx &&
    pointer.x * srcW <= fx + fw &&
    pointer.y * srcH >= fy &&
    pointer.y * srcH <= fy + fh
      ? {
          x: Math.round(fgX + ((pointer.x * srcW - fx) / fw) * fgW),
          y: Math.round(fgY + ((pointer.y * srcH - fy) / fh) * fgH),
        }
      : null;
  return {
    pre,
    preScaled,
    end,
    zoom,
    fg: { w: fgW, h: fgH, x: fgX, y: fgY },
    point,
    t,
  };
}

/**
 * One focused own picture / clip as its own small ffmpeg run: a blurred, darkened full frame
 * behind, the focus shown whole on top (a picture starts on the whole screen and zooms in), then
 * a cursor glides in from the lower right and clicks (gold ring). Box sized, no sound, 2 threads.
 */
export function focusClipArgs(
  info: MediaInfo,
  L: FocusLayout,
  boxW: number,
  boxH: number,
  durMs: number,
  shortSide: number,
  output: string,
  x264Preset?: string,
): string[] {
  const d = sec(durMs);
  const frames = Math.max(1, Math.round((durMs * FPS) / 1000));
  const args: string[] = [
    '-y',
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-threads',
    '2',
    '-filter_threads',
    '1',
  ];
  if (info.isImage) args.push('-i', info.path);
  else args.push('-stream_loop', '-1', '-t', d, '-i', info.path);
  const g: string[] = [];
  const head = info.isImage
    ? 'setsar=1'
    : `setpts=PTS-STARTPTS,fps=${FPS},tpad=stop_mode=clone:stop_duration=${d},trim=duration=${d},setsar=1`;
  g.push(`[0:v]${head},split=2[a][b]`);
  // Backdrop: blurred once (a picture: one frame, then repeated).
  g.push(
    `[a]scale=${boxW}:${boxH}:force_original_aspect_ratio=increase,crop=${boxW}:${boxH},` +
      `gblur=sigma=${Math.max(8, Math.round(boxW / 40))},eq=brightness=-0.16:saturation=0.75,setsar=1` +
      (info.isImage
        ? `,loop=loop=${frames}:size=1,fps=${FPS},trim=end_frame=${frames}`
        : '') +
      `,format=yuv420p[bg]`,
  );
  if (info.isImage) {
    const e = easeExpr(L.t.zoomFrom, L.t.zoomTo);
    g.push(
      `[b]crop=${L.pre.w}:${L.pre.h}:${L.pre.x}:${L.pre.y},scale=${L.preScaled.w}:${L.preScaled.h}:flags=lanczos,setsar=1,` +
        `zoompan=z='1+${round3(L.zoom - 1)}*${e}':x='${L.end.x}*${e}':y='${L.end.y}*${e}':d=${frames}:s=${L.fg.w}x${L.fg.h}:fps=${FPS}[fg]`,
    );
  } else {
    g.push(
      `[b]crop=${L.pre.w}:${L.pre.h}:${L.pre.x}:${L.pre.y},scale=${L.preScaled.w}:${L.preScaled.h}:flags=lanczos,` +
        `crop=${L.end.w}:${L.end.h}:${L.end.x}:${L.end.y},scale=${L.fg.w}:${L.fg.h}:flags=lanczos,setsar=1[fg]`,
    );
  }
  g.push(`[bg][fg]overlay=x=${L.fg.x}:y=${L.fg.y}:shortest=1[c]`);
  let last = 'c';
  if (L.point && durMs >= 1500) {
    const scaleK = shortSide / 1080;
    const cw = even(CURSOR_PX * scaleK);
    const rw = even(RING_PX * scaleK);
    const tipX = (CURSOR_TIP.x / CURSOR_PX) * cw;
    const tipY = (CURSOR_TIP.y / CURSOR_PX) * cw;
    const tin = L.t.cursorIn;
    const tclick = L.t.click;
    const sx = boxW * 0.9;
    const sy = boxH * 0.88;
    const p = `clip((t-${round3(tin)})/${round3(Math.max(0.2, tclick - tin))},0,1)`;
    const e = `(${p}*${p}*(3-2*${p}))`;
    args.push(
      '-loop',
      '1',
      '-framerate',
      String(FPS),
      '-t',
      d,
      '-i',
      'cursor.png',
    );
    args.push(
      '-loop',
      '1',
      '-framerate',
      String(FPS),
      '-t',
      d,
      '-i',
      'ring.png',
    );
    g.push(
      `[1:v]format=rgba,scale=${cw}:-1[cur]`,
      `[2:v]format=rgba,scale=${rw}:-1,fade=t=in:st=${round3(tclick)}:d=0.08:alpha=1,` +
        `fade=t=out:st=${round3(tclick + 0.35)}:d=0.3:alpha=1[ring]`,
      `[c][ring]overlay=x=${Math.round(L.point.x - rw / 2)}:y=${Math.round(L.point.y - rw / 2)}:enable='gte(t,${round3(tclick)})'[cr]`,
      `[cr][cur]overlay=x='${round3(sx)}+(${round3(L.point.x - tipX)}-${round3(sx)})*${e}':` +
        `y='${round3(sy)}+(${round3(L.point.y - tipY)}-${round3(sy)})*${e}':enable='gte(t,${round3(tin)})'[cp]`,
    );
    last = 'cp';
  }
  g.push(`[${last}]format=yuv420p,trim=end_frame=${frames}[v]`);
  args.push(
    '-filter_complex',
    g.join(';'),
    '-map',
    '[v]',
    '-an',
    '-r',
    String(FPS),
    '-c:v',
    'libx264',
    '-preset',
    x264Preset || 'veryfast',
    '-crf',
    '16',
    '-pix_fmt',
    'yuv420p',
    '-t',
    d,
    output,
  );
  return args;
}

/** A window on a picture, in pixels of its canvas. */
export interface CamWindow {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How a focused own picture is filmed in a landscape frame (screen-recording style). */
export interface CameraLayout {
  /** The picture padded (only when it is wider than the frame) so every window fits. */
  canvas: { w: number; h: number; padY: number; padX: number };
  from: CamWindow;
  to: CamWindow;
  /** Click point in the frame (px) at the end of the move, or null. */
  point: { x: number; y: number } | null;
  t: { moveFrom: number; moveTo: number; cursorIn: number; click: number };
}

/** Most the camera zooms in on a screen, so the viewer always sees where on the screen it is. */
const CAMERA_MAX_ZOOM = 2.2;

/**
 * Landscape frame (16:9 or 1:1) and a picture of a screen: the picture fills the frame (no blurred
 * copy behind); the camera starts on the whole screen (or where the previous scene of the same
 * picture ended) and glides to the focus, zooming at most 2.2x; then a cursor clicks. Consecutive
 * scenes of one picture pan from part to part instead of zooming out and in again.
 */
export function cameraLayout(
  srcW: number,
  srcH: number,
  focus: { x: number; y: number; w: number; h: number },
  pointer: { x: number; y: number } | null | undefined,
  boxW: number,
  boxH: number,
  durMs: number,
  from?: CamWindow | null,
): CameraLayout {
  const clampN = (v: number, lo: number, hi: number) =>
    Math.max(lo, Math.min(hi, v));
  const A = boxW / boxH;
  // Canvas: a picture wider than the frame gets plain margins above and below.
  const cw = srcW;
  const ch = Math.max(srcH, Math.round(srcW / A));
  const padY = Math.round((ch - srcH) / 2);
  // Overview: the largest frame-shaped window, around the focus.
  const fx0 = focus.x * srcW;
  const fy0 = focus.y * srcH + padY;
  const fw0 = focus.w * srcW;
  const fh0 = focus.h * srcH;
  const ow = Math.min(cw, ch * A);
  const oh = ow / A;
  const fit = (cx: number, cy: number, w: number): CamWindow => {
    const h = w / A;
    return {
      x: Math.round(clampN(cx - w / 2, 0, cw - w)),
      y: Math.round(clampN(cy - h / 2, 0, ch - h)),
      w: Math.round(w),
      h: Math.round(h),
    };
  };
  const cx = fx0 + fw0 / 2;
  const cy = fy0 + fh0 / 2;
  const overview = fit(cx, cy, ow);
  // Focus window: the focus plus 10% each side, frame-shaped, never more than 2.2x in.
  let w = Math.max(fw0 * 1.2, fh0 * 1.2 * A, ow / CAMERA_MAX_ZOOM);
  w = Math.min(w, ow);
  const to = fit(cx, cy, w);
  // `from` comes from a previous layout of the same picture, in canvas pixels (side margin included).
  const sidePad = Math.round((Math.max(cw, Math.round(ch * A)) - cw) / 2);
  const start =
    from && from.w > 0 ? { ...from, x: from.x - sidePad } : overview;
  const d = durMs / 1000;
  const f = Math.min(1, d / 3.2);
  const t = {
    moveFrom: Math.round(0.15 * f * 1000) / 1000,
    moveTo: Math.round(1.1 * f * 1000) / 1000,
    cursorIn: Math.round(1.2 * f * 1000) / 1000,
    click: Math.round(1.9 * f * 1000) / 1000,
  };
  const px = pointer ? pointer.x * srcW : NaN;
  const py = pointer ? pointer.y * srcH + padY : NaN;
  const point =
    pointer &&
    px >= to.x &&
    px <= to.x + to.w &&
    py >= to.y &&
    py <= to.y + to.h
      ? {
          x: Math.round(((px - to.x) / to.w) * boxW),
          y: Math.round(((py - to.y) / to.h) * boxH),
        }
      : null;
  void oh;
  // zoompan cuts a window shaped like its input; a canvas of the frame's shape keeps every window
  // undistorted. A picture taller than the frame gets side margins (the windows stay on the picture).
  const fullW = Math.max(cw, Math.round(ch * A));
  const padX = sidePad;
  const shift = (c: CamWindow): CamWindow => ({ ...c, x: c.x + padX });
  return {
    canvas: { w: fullW, h: ch, padY, padX },
    from: shift(start),
    to: shift(to),
    point,
    t,
  };
}

/** The camera move of cameraLayout as its own small ffmpeg run (box sized, cursor included). */
export function cameraClipArgs(
  info: MediaInfo,
  L: CameraLayout,
  boxW: number,
  boxH: number,
  durMs: number,
  shortSide: number,
  output: string,
  x264Preset?: string,
): string[] {
  const d = sec(durMs);
  const frames = Math.max(1, Math.round((durMs * FPS) / 1000));
  const args: string[] = [
    '-y',
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-threads',
    '2',
    '-filter_threads',
    '1',
    '-i',
    info.path,
  ];
  // Scale the canvas so the closest window is at least the frame width (sharp), at most 3200 px.
  const k = Math.max(
    0.5,
    Math.min(3200 / L.canvas.w, Math.max(1, boxW / Math.min(L.to.w, L.from.w))),
  );
  const CW = evenDown(L.canvas.w * k);
  const CH = evenDown(L.canvas.h * k);
  const s = (n: number) => round3(n * k);
  const e = easeExpr(L.t.moveFrom, L.t.moveTo);
  // Window width eases from the start to the end; zoompan's zoom = canvas width / window width.
  const wExpr = `(${s(L.from.w)}+(${s(L.to.w - L.from.w)})*${e})`;
  const g: string[] = [
    `[0:v]setsar=1,pad=${L.canvas.w}:${L.canvas.h}:${L.canvas.padX}:${L.canvas.padY}:color=0xF1EEE7,` +
      `scale=${CW}:${CH}:flags=lanczos,setsar=1,` +
      `zoompan=z='${CW}/${wExpr}':x='${s(L.from.x)}+(${s(L.to.x - L.from.x)})*${e}':` +
      `y='${s(L.from.y)}+(${s(L.to.y - L.from.y)})*${e}':d=${frames}:s=${boxW}x${boxH}:fps=${FPS}[c]`,
  ];
  let last = 'c';
  if (L.point && durMs >= 1500) {
    const scaleK = shortSide / 1080;
    const cw = even(CURSOR_PX * scaleK);
    const rw = even(RING_PX * scaleK);
    const tipX = (CURSOR_TIP.x / CURSOR_PX) * cw;
    const tipY = (CURSOR_TIP.y / CURSOR_PX) * cw;
    const tin = L.t.cursorIn;
    const tclick = L.t.click;
    const sx = boxW * 0.9;
    const sy = boxH * 0.88;
    const p = `clip((t-${round3(tin)})/${round3(Math.max(0.2, tclick - tin))},0,1)`;
    const pe = `(${p}*${p}*(3-2*${p}))`;
    args.push(
      '-loop',
      '1',
      '-framerate',
      String(FPS),
      '-t',
      d,
      '-i',
      'cursor.png',
    );
    args.push(
      '-loop',
      '1',
      '-framerate',
      String(FPS),
      '-t',
      d,
      '-i',
      'ring.png',
    );
    g.push(
      `[1:v]format=rgba,scale=${cw}:-1[cur]`,
      `[2:v]format=rgba,scale=${rw}:-1,fade=t=in:st=${round3(tclick)}:d=0.08:alpha=1,` +
        `fade=t=out:st=${round3(tclick + 0.35)}:d=0.3:alpha=1[ring]`,
      `[c][ring]overlay=x=${Math.round(L.point.x - rw / 2)}:y=${Math.round(L.point.y - rw / 2)}:enable='gte(t,${round3(tclick)})'[cr]`,
      `[cr][cur]overlay=x='${round3(sx)}+(${round3(L.point.x - tipX)}-${round3(sx)})*${pe}':` +
        `y='${round3(sy)}+(${round3(L.point.y - tipY)}-${round3(sy)})*${pe}':enable='gte(t,${round3(tin)})'[cp]`,
    );
    last = 'cp';
  }
  g.push(`[${last}]format=yuv420p,trim=end_frame=${frames}[v]`);
  args.push(
    '-filter_complex',
    g.join(';'),
    '-map',
    '[v]',
    '-an',
    '-r',
    String(FPS),
    '-c:v',
    'libx264',
    '-preset',
    x264Preset || 'veryfast',
    '-crf',
    '16',
    '-pix_fmt',
    'yuv420p',
    '-t',
    d,
    output,
  );
  return args;
}

/** Smoothstep 0..1 of the zoom, from frame `on` (zoompan) at FPS. */
function easeExpr(fromS: number, toS: number): string {
  const a = Math.round(fromS * FPS);
  const b = Math.max(a + 1, Math.round(toS * FPS));
  const p = `clip((on-${a})/${b - a},0,1)`;
  return `(${p}*${p}*(3-2*${p}))`;
}

/** The clip's face box as shares of the cropped output frame (null without one). */
function faceInCrop(
  face: { x: number; y: number; w: number; h: number } | undefined,
  srcW: number,
  srcH: number,
  crop: { x: number; y: number; w: number; h: number },
): { x: number; y: number; w: number; h: number } | null {
  if (!face || !(srcW > 0) || !(srcH > 0)) return null;
  const px = Math.max(face.x, face.y, face.w, face.h) > 1;
  const fx = px ? face.x : face.x * srcW;
  const fy = px ? face.y : face.y * srcH;
  const fw = px ? face.w : face.w * srcW;
  const fh = px ? face.h : face.h * srcH;
  return {
    x: (fx - crop.x) / crop.w,
    y: (fy - crop.y) / crop.h,
    w: fw / crop.w,
    h: fh / crop.h,
  };
}

/** The probed files the background reads (matte / picture / clip). */
function backgroundMedia(
  bg: BgRenderInput,
  media: Record<string, MediaInfo>,
): Record<string, BgMediaInfo> {
  const out: Record<string, BgMediaInfo> = {};
  const keys = [
    ...(bg.mattes ?? []).map((m) => m.matteKey),
    bg.fill?.mediaKey,
  ].filter((k): k is string => !!k);
  for (const k of keys) {
    const m = media[k];
    if (m && m.hasVideo)
      out[k] = {
        path: m.path,
        width: m.width,
        height: m.height,
        durationMs: m.durationMs,
        isImage: m.isImage,
      };
  }
  return out;
}

/** Source length (ms of the take) an A-roll piece reads from `fromSrcMs` for `outMs` of output. */
function srcSpan(outMs: number, speed: number): number {
  return Math.max(1, Math.round(outMs * speed));
}

/** ffmpeg inputs of one A-roll piece: none (filler), the clip's take, or both takes (transition). */
export function segmentInputs(
  t: TimelineV1,
  media: Record<string, MediaInfo>,
  seg: Segment,
): Array<{ opts: string[]; path: string }> {
  if (seg.kind === 'filler') return [];
  const a = t.aroll[seg.clipIndex!];
  const ins = [
    {
      opts: [
        '-ss',
        sec(Math.max(0, seg.srcMs!)),
        '-t',
        sec(srcSpan(seg.durMs, speedOf(a.speed))),
      ],
      path: media[a.takeKey].path,
    },
  ];
  if (seg.kind === 'transition') {
    const b = t.aroll[seg.toClipIndex!];
    ins.push({
      opts: [
        '-ss',
        sec(Math.max(0, seg.toSrcMs!)),
        '-t',
        sec(srcSpan(seg.durMs, speedOf(b.speed))),
      ],
      path: media[b.takeKey].path,
    });
  }
  return ins;
}

/** Per-clip looks the A-roll uses (their LUT files must sit in the work dir). */
export function arollLookAssets(t: TimelineV1): RenderAsset[] {
  const looks = new Set<string>();
  for (const c of t.aroll) {
    const l = effectLook(c.effects);
    if (l) looks.add(l);
  }
  for (const b of t.broll) {
    const l = effectLook(b.effects);
    if (l) looks.add(l);
  }
  const out: RenderAsset[] = [];
  for (const l of looks) {
    const preset = resolveLook(l);
    if (preset)
      out.push({ name: effectLutName(l), content: lutCube(preset, LUT_SIZE) });
  }
  return out;
}

/**
 * Video chain of one clip (crop to the frame, speed, keyframed zoom, effects), exactly `outMs`
 * long. `startPadMs` holds the first frame that long first (an incoming clip with no source
 * before its in point).
 */
function clipVideo(p: {
  t: TimelineV1;
  info: MediaInfo;
  clip: TimelineV1['aroll'][number];
  input: string;
  W: number;
  H: number;
  outMs: number;
  offsetMs: number;
  startPadMs?: number;
  label: string;
  /** Background replacement: chains from the person picture (W×H) to a composited one. */
  background?: (
    personLabel: string,
    outLabel: string,
    crop: { x: number; y: number; w: number; h: number },
  ) => string[];
}): string[] {
  const { t, info, clip, W, H } = p;
  const d = sec(p.outMs);
  const crop = smartCrop(info.width, info.height, t.aspect, clip.faceBox);
  const speed = speedOf(clip.speed);
  const zoom = zoomFilter(clip.zoom, W, H, p.offsetMs);
  const fx = effectsFilters(
    clip.effects,
    W,
    H,
    !!resolveLook(effectLook(clip.effects) ?? ''),
  );
  const head = [
    Math.abs(speed - 1) > 0.001
      ? `setpts=(PTS-STARTPTS)/${round3(speed)}`
      : 'setpts=PTS-STARTPTS',
    `fps=${FPS}`,
    `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`,
  ];
  if (p.background) {
    // The person is cut out on the plain frame (the matte matches it); zoom and effects after.
    const person = `${p.label}_p`;
    const keyed = `${p.label}_k`;
    const tail = [
      ...(zoom ? [`${zoom},setsar=1`] : []),
      'format=yuv420p',
      ...(fx ? [fx] : []),
      ...(p.startPadMs && p.startPadMs > 0
        ? [`tpad=start_mode=clone:start_duration=${sec(p.startPadMs)}`]
        : []),
      `tpad=stop_mode=clone:stop_duration=${d}`,
      `trim=duration=${d}`,
      'setpts=PTS-STARTPTS',
    ];
    return [
      `[${p.input}]${[...head, `scale=${W}:${H}:flags=lanczos,setsar=1,format=yuv420p`, `tpad=stop_mode=clone:stop_duration=${d}`, `trim=duration=${d}`].join(',')}[${person}]`,
      ...p.background(person, keyed, crop),
      `[${keyed}]${tail.join(',')}[${p.label}]`,
    ];
  }
  const parts = [
    ...head,
    zoom ? `${zoom},setsar=1` : `scale=${W}:${H}:flags=lanczos,setsar=1`,
    'format=yuv420p',
    ...(fx ? [fx] : []),
    ...(p.startPadMs && p.startPadMs > 0
      ? [`tpad=start_mode=clone:start_duration=${sec(p.startPadMs)}`]
      : []),
    `tpad=stop_mode=clone:stop_duration=${d}`,
    `trim=duration=${d}`,
    'setpts=PTS-STARTPTS',
  ];
  return [`[${p.input}]${parts.join(',')}[${p.label}]`];
}

/** Audio chain of one clip's take, `outMs` long, speed applied. */
function clipAudio(
  input: string,
  clip: TimelineV1['aroll'][number],
  outMs: number,
  startMs: number,
  label: string,
): string {
  const d = sec(outMs);
  const tempo = atempoChain(speedOf(clip.speed));
  const fadeOut = Math.max(0, outMs - 15);
  return (
    `[${input}]asetpts=PTS-STARTPTS,aresample=${SAMPLE_RATE},${AUDIO_FMT},` +
    (startMs > 0 ? `atrim=start=${sec(startMs)},asetpts=PTS-STARTPTS,` : '') +
    (tempo ? `${tempo},` : '') +
    `apad,atrim=duration=${d},afade=t=in:d=0.015,afade=t=out:st=${sec(fadeOut)}:d=0.015[${label}]`
  );
}

/**
 * The video + audio filter chains of one A-roll piece: a clip (input idx[0]), a filler, or a
 * transition (outgoing take idx[0], incoming take idx[1]).
 */
function segmentChains(p: {
  t: TimelineV1;
  media: Record<string, MediaInfo>;
  seg: Segment;
  /** ffmpeg input indexes from segmentInputs; empty for a filler. */
  idx: number[];
  W: number;
  H: number;
  v: string;
  a: string;
  warnings: string[];
  /** Adds an extra ffmpeg input (background matte / picture / clip); its index. */
  addInput?: (opts: string[], path: string) => number;
}): string[] {
  const { t, media, seg, idx, W, H, v, a } = p;
  const bg = t.background as BgRenderInput | undefined;
  /** Background replacement for one side of the piece (source start srcInMs, at atMs). */
  const backgroundFor = (
    c: TimelineV1['aroll'][number],
    inf: MediaInfo,
    srcInMs: number,
    atMs: number,
  ) =>
    bg && p.addInput
      ? (
          personLabel: string,
          outLabel: string,
          crop: { x: number; y: number; w: number; h: number },
        ) => {
          const made = backgroundSegmentChains({
            bg,
            personLabel,
            outLabel,
            W,
            H,
            fps: FPS,
            durMs: seg.durMs,
            atMs,
            takeKey: c.takeKey,
            srcInMs,
            crop: {
              x: crop.x / inf.width,
              y: crop.y / inf.height,
              w: crop.w / inf.width,
              h: crop.h / inf.height,
            },
            face: faceInCrop(c.faceBox, inf.width, inf.height, crop),
            media: backgroundMedia(bg, media),
            addInput: p.addInput!,
          });
          for (const w of made.warnings)
            if (!p.warnings.includes(w)) p.warnings.push(w);
          return made.chains;
        }
      : undefined;
  const d = sec(seg.durMs);
  const blackOf = (label: string, ms: number) =>
    `color=c=black:s=${W}x${H}:r=${FPS}:d=${sec(ms)},format=yuv420p,setsar=1[${label}]`;
  const silenceOf = (label: string, ms: number) =>
    `anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=duration=${sec(ms)},${AUDIO_FMT}[${label}]`;
  if (seg.kind === 'filler')
    return [blackOf(v, seg.durMs), silenceOf(a, seg.durMs)];
  const clip = t.aroll[seg.clipIndex!];
  const info = media[clip.takeKey];
  const out: string[] = [];

  if (seg.kind === 'transition') {
    const next = t.aroll[seg.toClipIndex!];
    const nextInfo = media[next.takeKey];
    const cut = seg.cutMs!;
    const sb = speedOf(next.speed);
    // Incoming clip before its in point: hold its first frame for the missing time.
    const padB = seg.toSrcMs! < 0 ? Math.round(-seg.toSrcMs! / sb) : 0;
    if (info.hasVideo)
      out.push(
        ...clipVideo({
          t,
          info,
          clip,
          input: `${idx[0]}:v`,
          W,
          H,
          outMs: seg.durMs,
          offsetMs: seg.offsetMs!,
          label: `${v}_a`,
          background: backgroundFor(
            clip,
            info,
            Math.max(0, seg.srcMs!),
            seg.atMs,
          ),
        }),
      );
    else out.push(blackOf(`${v}_a`, seg.durMs));
    if (nextInfo.hasVideo)
      out.push(
        ...clipVideo({
          t,
          info: nextInfo,
          clip: next,
          input: `${idx[1]}:v`,
          W,
          H,
          outMs: seg.durMs,
          offsetMs: Math.max(0, seg.toOffsetMs!),
          startPadMs: padB,
          label: `${v}_b`,
          background: backgroundFor(
            next,
            nextInfo,
            Math.max(0, seg.toSrcMs!),
            seg.atMs,
          ),
        }),
      );
    else out.push(blackOf(`${v}_b`, seg.durMs));
    out.push(
      transitionGraph(
        seg.transition!.type,
        seg.durMs,
        W,
        H,
        `${v}_a`,
        `${v}_b`,
        v,
      ),
    );
    // Sound: the outgoing clip up to the cut, then the incoming one from its in point.
    const aA = info.hasAudio
      ? clipAudio(`${idx[0]}:a`, clip, cut, 0, `${a}_a`)
      : silenceOf(`${a}_a`, cut);
    // The incoming input starts at max(0, toSrc); its sound starts at its in point (toSrc + cut).
    const skipB = Math.max(
      0,
      Math.round(seg.toSrcMs! + cut * sb - Math.max(0, seg.toSrcMs!)),
    );
    const aB = nextInfo.hasAudio
      ? clipAudio(`${idx[1]}:a`, next, seg.durMs - cut, skipB, `${a}_b`)
      : silenceOf(`${a}_b`, seg.durMs - cut);
    out.push(
      aA,
      aB,
      `[${a}_a][${a}_b]concat=n=2:v=0:a=1,atrim=duration=${d}[${a}]`,
    );
    return out;
  }

  if (info.hasVideo) {
    out.push(
      ...clipVideo({
        t,
        info,
        clip,
        input: `${idx[0]}:v`,
        W,
        H,
        outMs: seg.durMs,
        offsetMs: seg.offsetMs ?? 0,
        label: v,
        background: backgroundFor(
          clip,
          info,
          seg.srcMs ?? clip.srcInMs,
          seg.atMs,
        ),
      }),
    );
  } else {
    p.warnings.push(`Take for clip ${clip.id} has no video; black frames used`);
    out.push(blackOf(v, seg.durMs));
  }
  if (info.hasAudio) out.push(clipAudio(`${idx[0]}:a`, clip, seg.durMs, 0, a));
  else out.push(silenceOf(a, seg.durMs));
  return out;
}

export interface ArollPiece {
  /** File name in the work dir. */
  output: string;
  durMs: number;
  args: string[];
}

export interface ArollPiecesPlan {
  /** Files the pieces read (per-clip look LUTs): write them into the work dir first. */
  assets: RenderAsset[];
  /** One small ffmpeg command per clip / filler, run one after another. */
  pieces: ArollPiece[];
  /** concat-demuxer list of the pieces (write it into the work dir as `listName`). */
  listName: string;
  list: string;
  /** Joins the pieces without re-encoding into `output`. */
  concatArgs: string[];
  output: string;
  warnings: string[];
}

/**
 * The A-roll as separate pieces, each encoded on its own, then joined by the concat demuxer.
 * Memory stays at one clip's worth however long the cut is; the main command then gets the
 * joined file as `prebuiltAroll`. Pieces use a near-lossless intermediate (the main command
 * encodes the final video).
 */
export function buildArollPieces(input: RenderPlanInput): ArollPiecesPlan {
  const { timeline: t, quality, media } = input;
  const opts = input.options ?? {};
  const warnings: string[] = [];
  const { width: W, height: H } = renderSize(t.aspect, quality);
  const totalMs = timelineDurationMs(t);
  if (totalMs <= 0) throw new Error('Timeline is empty');
  const threads = opts.threads ? ['-threads', String(opts.threads)] : [];
  const segments = layoutAroll(t, media, totalMs, warnings);
  const pieces = segments.map((seg, k): ArollPiece => {
    const output = `aroll-${String(k).padStart(4, '0')}.mkv`;
    const local = new Inputs();
    const idx = segmentInputs(t, media, seg).map((i) =>
      local.add(i.opts, i.path),
    );
    const chains = segmentChains({
      t,
      media,
      seg,
      idx,
      W,
      H,
      v: 'v',
      a: 'a',
      warnings,
      addInput: (o, path) => local.add(o, path),
    });
    const ins = local.args;
    return {
      output,
      durMs: seg.durMs,
      args: [
        '-y',
        '-hide_banner',
        '-nostdin',
        '-loglevel',
        'error',
        '-progress',
        'pipe:1',
        '-nostats',
        ...ins,
        '-filter_complex',
        chains.join(';'),
        '-map',
        '[v]',
        '-map',
        '[a]',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        quality === 'final' ? '12' : '20',
        '-pix_fmt',
        'yuv420p',
        '-r',
        String(FPS),
        '-c:a',
        'pcm_s16le',
        '-ar',
        String(SAMPLE_RATE),
        '-ac',
        '2',
        ...threads,
        '-t',
        sec(seg.durMs),
        output,
      ],
    };
  });
  const listName = 'aroll.txt';
  const output = 'aroll.mkv';
  return {
    assets: arollLookAssets(t),
    pieces,
    listName,
    list: pieces.map((p) => `file '${p.output}'\n`).join(''),
    concatArgs: [
      '-y',
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'error',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      listName,
      '-c',
      'copy',
      output,
    ],
    output,
    warnings,
  };
}

export function buildRenderPlan(input: RenderPlanInput): RenderPlan {
  const { timeline: t, quality, media, output } = input;
  const opts = input.options ?? {};
  const warnings: string[] = [];
  const { width: W, height: H } = renderSize(t.aspect, quality);
  const totalMs = timelineDurationMs(t);
  if (totalMs <= 0) throw new Error('Timeline is empty');

  const inputs = new Inputs();
  const graph: string[] = [];
  /** Cursor / ring pictures, written next to the other assets when a pointer is used. */
  const pointerAssets: RenderAsset[] = [];
  const assetNames = new Set<string>();
  /** Focused own pictures / clips, each made first by its own ffmpeg run (see focusClipArgs). */
  const preRenders: RenderPreStep[] = [];
  /** Where the camera ended on the previous scene (consecutive scenes of one picture pan on). */
  let lastCamera: { mediaKey: string; endMs: number; to: CamWindow } | null =
    null;
  /**
   * Full-frame pre-rendered scenes are joined into ONE B-roll track (broll-track.mp4) by a small
   * ffmpeg of their own, so the main graph opens one B-roll input instead of one per scene (19
   * scenes as 19 inputs used ~1.8 GB). Its transparency (gaps, fades) is a tiny mask made in the
   * graph from the scene times.
   */
  const track: Array<{
    file: string;
    startF: number;
    endF: number;
    fadeIn: number;
    fadeOut: number;
  }> = [];
  let trackSlot = -1;
  let trackIdx = -1;
  /**
   * With a pre-built A-roll the sound is mixed by its own ffmpeg first (audio-mix.m4a): loudnorm
   * holds ~3 s of audio, and in one run with the video ~100 full-size frames waited for it.
   */
  const splitAudio = !!opts.prebuiltAroll;
  const agraph: string[] = splitAudio ? [] : graph;

  // ── A-roll + fillers → concat ───────────────────────────────────────────────
  if (opts.prebuiltAroll) {
    const d = sec(totalMs);
    const idx = inputs.add([], opts.prebuiltAroll);
    graph.push(
      `[${idx}:v]setpts=PTS-STARTPTS,fps=${FPS},setsar=1,format=yuv420p,` +
        `tpad=stop_mode=clone:stop_duration=${d},trim=duration=${d}[base]`,
    );
    agraph.push(
      `[${idx}:a]asetpts=PTS-STARTPTS,aresample=${SAMPLE_RATE},${AUDIO_FMT},apad,` +
        `atrim=duration=${d}[voice]`,
    );
  } else {
    const segments = layoutAroll(t, media, totalMs, warnings);
    const pairs: string[] = [];
    segments.forEach((seg, k) => {
      const v = `av${k}`;
      const a = `aa${k}`;
      const idx = segmentInputs(t, media, seg).map((i) =>
        inputs.add(i.opts, i.path),
      );
      graph.push(
        ...segmentChains({
          t,
          media,
          seg,
          idx,
          W,
          H,
          v,
          a,
          warnings,
          addInput: (o, path) => inputs.add(o, path),
        }),
      );
      pairs.push(`[${v}][${a}]`);
    });
    graph.push(
      `${pairs.join('')}concat=n=${segments.length}:v=1:a=1[base][voice]`,
    );
  }
  let vLabel = 'base';

  // ── B-roll ──────────────────────────────────────────────────────────────────
  /** Clips that keep their own sound (Veo native audio), mixed under the voice below. */
  const clipSounds: string[] = [];
  const broll = t.broll
    .map((b, i) => ({ b, i }))
    .sort((x, y) => x.b.atMs - y.b.atMs || x.i - y.i);
  broll.forEach(({ b }, k) => {
    const info = media[b.mediaKey];
    const win = clipWindow(b.atMs, b.durMs, totalMs);
    if (!info || !info.hasVideo) {
      warnings.push(`B-roll ${b.id} has no usable media; skipped`);
      return;
    }
    if (!win) {
      warnings.push(`B-roll ${b.id} is outside the timeline; skipped`);
      return;
    }
    const durMs = win.end - win.start;
    const d = sec(durMs);
    const frames = Math.max(1, Math.round((durMs * FPS) / 1000));
    const box = brollBox(b.layout, t.aspect, W, H, b.pip);
    const bSpeed = info.isImage ? 1 : speedOf(b.speed);
    const bFx = effectsFilters(
      b.effects,
      box.w,
      box.h,
      !!resolveLook(effectLook(b.effects) ?? ''),
    );
    const trMs =
      b.transition === 'cut'
        ? 0
        : Math.min(TRANSITION_MS, Math.floor(durMs / 3));
    const zoomFrames =
      b.transition === 'zoom'
        ? Math.max(1, Math.round((trMs * FPS) / 1000))
        : 0;
    const motion = defaultMotion(b, info.isImage);
    const chain: string[] = [];
    let idx: number;
    // A landscape frame and a picture: film it like a screen recording (camera moves on the
    // picture itself), continuing from the previous scene when it shows the same picture.
    const camera =
      b.focus &&
      info.isImage &&
      info.width > 0 &&
      info.height > 0 &&
      box.w >= box.h
        ? cameraLayout(
            info.width,
            info.height,
            b.focus,
            b.pointer,
            box.w,
            box.h,
            durMs,
            lastCamera &&
              lastCamera.mediaKey === b.mediaKey &&
              Math.abs(win.start - lastCamera.endMs) < 150
              ? lastCamera.to
              : null,
          )
        : null;
    const continues =
      !!camera &&
      camera.from !== null &&
      !!lastCamera &&
      lastCamera.mediaKey === b.mediaKey &&
      Math.abs(win.start - lastCamera.endMs) < 150;
    if (camera)
      lastCamera = { mediaKey: b.mediaKey, endMs: win.end, to: camera.to };
    else lastCamera = null;
    const focus =
      !camera && b.focus && info.width > 0 && info.height > 0
        ? focusLayout(
            info.width,
            info.height,
            b.focus,
            b.pointer,
            box.w,
            box.h,
            durMs,
          )
        : null;
    // The camera going on over the same picture: no fade between those two scenes.
    const nextB = broll[k + 1]?.b;
    const nextContinues =
      !!camera &&
      !!nextB?.focus &&
      nextB.mediaKey === b.mediaKey &&
      Math.abs(nextB.atMs - (b.atMs + b.durMs)) < 150;
    const fading = b.transition === 'fade' || b.transition === 'zoom';
    // A full-frame pre-rendered scene goes on the shared B-roll track (frame-exact times).
    const startF = Math.round((win.start * FPS) / 1000);
    const endF = Math.round((win.end * FPS) / 1000);
    const prev = track[track.length - 1];
    if (
      (camera || focus) &&
      box.x === 0 &&
      box.y === 0 &&
      box.w === W &&
      box.h === H &&
      !box.border &&
      b.transition !== 'slide' &&
      endF > startF &&
      (!prev || startF >= prev.endF)
    ) {
      const name = `focus-${k}.mp4`;
      const point = camera ? camera.point : focus!.point;
      if (point && !assetNames.has('cursor.png')) {
        assetNames.add('cursor.png');
        pointerAssets.push(
          {
            name: 'cursor.png',
            content: Buffer.from(CURSOR_PNG_BASE64, 'base64'),
          },
          { name: 'ring.png', content: Buffer.from(RING_PNG_BASE64, 'base64') },
        );
      }
      // Exactly endF - startF frames, so scenes join on the track without drift.
      const exactMs = ((endF - startF) * 1000) / FPS;
      preRenders.push({
        args: camera
          ? cameraClipArgs(
              info,
              camera,
              box.w,
              box.h,
              exactMs,
              Math.min(W, H),
              name,
              opts.x264Preset,
            )
          : focusClipArgs(
              info,
              focus!,
              box.w,
              box.h,
              exactMs,
              Math.min(W, H),
              name,
              opts.x264Preset,
            ),
        output: name,
        durationMs: exactMs,
      });
      const tr = fading ? trMs / 1000 : 0;
      track.push({
        file: name,
        startF,
        endF,
        fadeIn: continues ? 0 : tr,
        fadeOut: nextContinues ? 0 : tr,
      });
      if (trackSlot < 0) {
        // The track sits in the stacking order of its first scene; filled in after the loop.
        trackIdx = inputs.add(['-threads', '1'], 'broll-track.mp4');
        trackSlot = graph.length;
        graph.push(vLabel);
        vLabel = 'vtrack';
      }
      return;
    }
    if (camera) {
      const name = `focus-${k}.mp4`;
      if (camera.point && !assetNames.has('cursor.png')) {
        assetNames.add('cursor.png');
        pointerAssets.push(
          {
            name: 'cursor.png',
            content: Buffer.from(CURSOR_PNG_BASE64, 'base64'),
          },
          { name: 'ring.png', content: Buffer.from(RING_PNG_BASE64, 'base64') },
        );
      }
      preRenders.push({
        args: cameraClipArgs(
          info,
          camera,
          box.w,
          box.h,
          durMs,
          Math.min(W, H),
          name,
          opts.x264Preset,
        ),
        output: name,
        durationMs: durMs,
      });
      idx = inputs.add(
        ['-threads', '1', '-itsoffset', sec(win.start), '-t', d],
        name,
      );
      chain.push(
        'setpts=PTS-STARTPTS',
        `fps=${FPS}`,
        `tpad=stop_mode=clone:stop_duration=${d}`,
        `trim=duration=${d}`,
      );
    } else if (focus) {
      // Own picture / clip with a focus: made first by its own small ffmpeg (focus-<k>.mp4, box
      // sized, cursor included), then placed like any clip. One big graph holding every scene's
      // large pictures used ~2.8 GB for a 70 s reel and was killed (OOM) on the server.
      const name = `focus-${k}.mp4`;
      if (focus.point && !assetNames.has('cursor.png')) {
        assetNames.add('cursor.png');
        pointerAssets.push(
          {
            name: 'cursor.png',
            content: Buffer.from(CURSOR_PNG_BASE64, 'base64'),
          },
          { name: 'ring.png', content: Buffer.from(RING_PNG_BASE64, 'base64') },
        );
      }
      preRenders.push({
        args: focusClipArgs(
          info,
          focus,
          box.w,
          box.h,
          durMs,
          Math.min(W, H),
          name,
          opts.x264Preset,
        ),
        output: name,
        durationMs: durMs,
      });
      idx = inputs.add(
        ['-threads', '1', '-itsoffset', sec(win.start), '-t', d],
        name,
      );
      chain.push(
        'setpts=PTS-STARTPTS',
        `fps=${FPS}`,
        `tpad=stop_mode=clone:stop_duration=${d}`,
        `trim=duration=${d}`,
      );
    } else if (info.isImage) {
      idx = inputs.add([], info.path);
      const zp = zoompanExprs(motion, frames, zoomFrames);
      chain.push(
        `scale=${box.w * 2}:${box.h * 2}:force_original_aspect_ratio=increase:flags=lanczos`,
        `crop=${box.w * 2}:${box.h * 2}`,
        'setsar=1',
        `zoompan=z='${zp.z}':x='${zp.x}':y='${zp.y}':d=${frames}:s=${box.w}x${box.h}:fps=${FPS}`,
      );
    } else {
      // One decoder thread per clip and its place on the timeline as an input offset: a reel with
      // many clips stays well under the memory the server can give (measured: 18 clips ~1.6 GB).
      idx = inputs.add(
        [
          '-threads',
          '1',
          '-itsoffset',
          sec(win.start),
          '-stream_loop',
          '-1',
          '-t',
          sec(Math.ceil(durMs * bSpeed)),
        ],
        info.path,
      );
      chain.push(
        Math.abs(bSpeed - 1) > 0.001
          ? `setpts=(PTS-STARTPTS)/${round3(bSpeed)}`
          : 'setpts=PTS-STARTPTS',
        `fps=${FPS}`,
        `scale=${box.w}:${box.h}:force_original_aspect_ratio=increase`,
        `crop=${box.w}:${box.h}`,
        'setsar=1',
      );
      if (zoomFrames) {
        const zp = zoompanExprs('none', frames, zoomFrames);
        chain.push(
          `zoompan=z='${zp.z}':x='${zp.x}':y='${zp.y}':d=1:s=${box.w}x${box.h}:fps=${FPS}`,
        );
      }
      chain.push(
        `tpad=stop_mode=clone:stop_duration=${d}`,
        `trim=duration=${d}`,
      );
    }
    chain.push('setsar=1');
    if (bFx) chain.push(bFx);
    if (box.border)
      chain.push(
        `pad=${box.w + 2 * box.border}:${box.h + 2 * box.border}:${box.border}:${box.border}:color=white`,
      );
    if (fading) {
      const tr = sec(trMs);
      const fades = [
        ...(continues ? [] : [`fade=t=in:st=0:d=${tr}:alpha=1`]),
        ...(nextContinues
          ? []
          : [`fade=t=out:st=${sec(durMs - trMs)}:d=${tr}:alpha=1`]),
      ];
      if (fades.length) chain.push('format=yuva420p', ...fades);
    }
    chain.push(`setpts=PTS-STARTPTS+${sec(win.start)}/TB`);
    const vol = typeof b.audio === 'number' ? b.audio : 0;
    // A pre-rendered focus clip has no sound (made with -an), so only a plain clip adds its own.
    if (vol > 0 && !info.isImage && info.hasAudio && !camera && !focus) {
      const delay = Math.max(0, Math.round(win.start));
      const fade = sec(Math.min(200, durMs / 4));
      const label = `bra${k}`;
      agraph.push(
        `[${idx}:a]asetpts=PTS-STARTPTS,aresample=${SAMPLE_RATE},${AUDIO_FMT},` +
          (atempoChain(bSpeed) ? `${atempoChain(bSpeed)},` : '') +
          `apad,atrim=duration=${d},` +
          `afade=t=in:d=${fade},afade=t=out:st=${sec(Math.max(0, durMs - Math.min(200, durMs / 4)))}:d=${fade},` +
          `volume=${Math.round(vol * 1000) / 1000},adelay=${delay}|${delay}[${label}]`,
      );
      clipSounds.push(label);
    }
    const bl = `br${k}`;
    graph.push(`[${idx}:v]${chain.join(',')}[${bl}]`);
    const boxW = box.w + 2 * box.border;
    const x =
      b.transition === 'slide'
        ? slideX(box.x, boxW, win.start, win.end, trMs)
        : String(box.x);
    const next = `vb${k}`;
    graph.push(
      `[${vLabel}][${bl}]overlay=x=${x}:y=${box.y}:enable='between(t,${sec(win.start)},${sec(win.end)})':eof_action=pass[${next}]`,
    );
    vLabel = next;
  });

  // ── The shared B-roll track (see `track`) ───────────────────────────────────
  const trackAssets: RenderAsset[] = [];
  if (track.length) {
    const t0 = track[0].startF;
    const totalF = track[track.length - 1].endF - t0;
    const gapF = Math.max(
      0,
      ...track.map((it, i) => it.startF - (i ? track[i - 1].endF : t0)),
    );
    const frameSec = (f: number) => String(round3(f / FPS));
    // Scenes and black gaps one after another (the concat demuxer opens one file at a time).
    const list = ['ffconcat version 1.0'];
    track.forEach((it, i) => {
      const gap = it.startF - (i ? track[i - 1].endF : t0);
      if (gap > 0)
        list.push(`file 'track-gap.mp4'`, `outpoint ${frameSec(gap)}`);
      list.push(
        `file '${it.file}'`,
        `outpoint ${frameSec(it.endF - it.startF)}`,
      );
    });
    trackAssets.push({
      name: 'broll-track.txt',
      content: list.join('\n') + '\n',
    });
    if (gapF > 0) {
      preRenders.push({
        args: [
          '-y',
          '-hide_banner',
          '-nostdin',
          '-loglevel',
          'error',
          '-threads',
          '1',
          '-f',
          'lavfi',
          '-i',
          `color=c=black:s=${W}x${H}:r=${FPS}:d=${frameSec(gapF + 1)}`,
          '-frames:v',
          String(gapF + 1),
          '-an',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-pix_fmt',
          'yuv420p',
          'track-gap.mp4',
        ],
        output: 'track-gap.mp4',
        durationMs: ((gapF + 1) * 1000) / FPS,
      });
    }
    preRenders.push({
      args: [
        '-y',
        '-hide_banner',
        '-nostdin',
        '-loglevel',
        'error',
        '-threads',
        '2',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        'broll-track.txt',
        '-vf',
        `fps=${FPS},setsar=1,format=yuv420p`,
        '-frames:v',
        String(totalF),
        '-an',
        '-c:v',
        'libx264',
        '-preset',
        opts.x264Preset || 'veryfast',
        '-crf',
        '16',
        '-pix_fmt',
        'yuv420p',
        'broll-track.mp4',
      ],
      output: 'broll-track.mp4',
      durationMs: (totalF * 1000) / FPS,
    });
    // Opacity over time (track-local seconds): 1 inside a scene, ramps for its fades, 0 in gaps.
    const terms = track.map((it) => {
      const s = round3((it.startF - t0) / FPS);
      const e = round3((it.endF - t0) / FPS);
      const ramps = [
        ...(it.fadeIn > 0 ? [`(T-${s})/${round3(it.fadeIn)}`] : []),
        ...(it.fadeOut > 0 ? [`(${e}-T)/${round3(it.fadeOut)}`] : []),
      ];
      const ramp = ramps.reduce((acc, r) => `min(${acc},${r})`, '1');
      return `gte(T,${s})*lt(T,${e})*${ramp}`;
    });
    const startS = round3(t0 / FPS);
    const endS = round3((t0 + totalF) / FPS);
    // The mask is made from the track's own frames (shrunk to 16x16) so both stay in step: a
    // separate source would run ahead and queue full-size frames in alphamerge.
    graph[trackSlot] = [
      `[${trackIdx}:v]setpts=PTS-STARTPTS,fps=${FPS},setsar=1,format=yuv420p,trim=end_frame=${totalF},split=2[trk_v][trk_s]`,
      `[trk_s]scale=16:16,format=gray,geq=lum='255*clip(${terms.join('+')},0,1)',scale=${W}:${H},setsar=1[trk_m]`,
      `[trk_v][trk_m]alphamerge,setpts=PTS-STARTPTS+${startS}/TB[trk]`,
      `[${graph[trackSlot]}][trk]overlay=x=0:y=0:enable='between(t,${startS},${endS})':eof_action=pass[vtrack]`,
    ].join(';');
  }

  // ── Look ────────────────────────────────────────────────────────────────────
  const assets: RenderAsset[] = [...pointerAssets, ...trackAssets];
  const look = resolveLook(t.look.preset);
  const intensity = t.look.intensity;
  if (!look && !/^(none|off|)$/i.test(t.look.preset.trim()))
    warnings.push(`Unknown look "${t.look.preset}"; no colour grade`);
  if (look && intensity > 0.001) {
    assets.push({ name: 'look.cube', content: lutCube(look, LUT_SIZE) });
    const graded = lookFilters(look);
    if (intensity >= 0.999) {
      graph.push(`[${vLabel}]${graded}[graded]`);
    } else {
      graph.push(
        `[${vLabel}]split=2[lk_o][lk_p]`,
        `[lk_p]${graded}[lk_g]`,
        `[lk_g][lk_o]blend=all_mode=normal:all_opacity=${Math.round(intensity * 1000) / 1000},format=yuv420p[graded]`,
      );
    }
    vLabel = 'graded';
  }
  assets.push(...arollLookAssets(t));

  // ── Whole-video effects (after the look) ────────────────────────────────────
  const globalFx = effectsFilters(
    t.effects ? { ...t.effects, look: undefined } : undefined,
    W,
    H,
  );
  if (globalFx) {
    graph.push(`[${vLabel}]${globalFx}[gfx]`);
    vLabel = 'gfx';
  }

  // ── Stickers (emoji pictures made by the engine, or an own image) ───────────
  t.overlays.forEach((o, k) => {
    if (o.kind !== 'sticker') return;
    const win = clipWindow(o.atMs, o.durMs, totalMs);
    if (!win) return;
    const key = o.props?.mediaKey;
    const file =
      opts.stickerFiles?.[k] ??
      (isSafeStorageKey(key) && media[key]?.hasVideo
        ? media[key].path
        : undefined);
    if (!file) {
      warnings.push('Sticker has no picture; skipped');
      return;
    }
    const s = stickerPlacement(o.props ?? {}, W, H, win.end - win.start);
    const idx = inputs.add(
      ['-loop', '1', '-framerate', String(FPS), '-t', sec(win.end - win.start)],
      file,
    );
    graph.push(
      `[${idx}:v]format=rgba,scale=${s.width}:-2,${s.rotate ? `${s.rotate},` : ''}` +
        `fade=t=in:st=0:d=${s.fadeIn}:alpha=1,fade=t=out:st=${s.fadeOutAt}:d=${s.fadeOut}:alpha=1,` +
        `setpts=PTS-STARTPTS+${sec(win.start)}/TB[st${k}]`,
      `[${vLabel}][st${k}]overlay=x='${s.x}':y='${s.y.replace(/T0/g, sec(win.start))}':` +
        `enable='between(t,${sec(win.start)},${sec(win.end)})':eof_action=pass[vs${k}]`,
    );
    vLabel = `vs${k}`;
  });

  // ── Logos ───────────────────────────────────────────────────────────────────
  t.overlays
    .filter((o) => o.kind === 'logo')
    .forEach((o, k) => {
      const key = o.props?.mediaKey;
      const info = isSafeStorageKey(key) ? media[key] : undefined;
      const win = clipWindow(o.atMs, o.durMs, totalMs);
      if (!info || !info.hasVideo || !win) {
        warnings.push('Logo overlay has no usable image; skipped');
        return;
      }
      const durMs = win.end - win.start;
      const fade = sec(Math.min(300, durMs / 4));
      const place = logoPlacement(o.props ?? {}, W, H);
      const idx = inputs.add(
        info.isImage
          ? ['-loop', '1', '-framerate', String(FPS), '-t', sec(durMs)]
          : ['-t', sec(durMs)],
        info.path,
      );
      graph.push(
        `[${idx}:v]format=rgba,scale=${place.width}:-2,colorchannelmixer=aa=${place.opacity},` +
          `fade=t=in:st=0:d=${fade}:alpha=1,fade=t=out:st=${sec(durMs - Math.min(300, durMs / 4))}:d=${fade}:alpha=1,` +
          `setpts=PTS-STARTPTS+${sec(win.start)}/TB[lg${k}]`,
        `[${vLabel}][lg${k}]overlay=x=${place.x}:y=${place.y}:enable='between(t,${sec(win.start)},${sec(win.end)})':eof_action=pass[vl${k}]`,
      );
      vLabel = `vl${k}`;
    });

  // ── CTA end card background + text overlays (ASS) ───────────────────────────
  const post: string[] = [];
  for (const o of t.overlays.filter((x) => x.kind === 'cta')) {
    const win = clipWindow(o.atMs, o.durMs, totalMs);
    if (!win) continue;
    post.push(ctaBox(o, win));
  }
  const ass = buildAss({
    aspect: t.aspect,
    totalMs,
    captions: t.captions,
    overlays: t.overlays,
    font: opts.font,
  });
  if (ass) {
    assets.push({ name: 'captions.ass', content: ass });
    const fontsDir =
      opts.fontsDir && SAFE_FILE.test(opts.fontsDir)
        ? `:fontsdir=${opts.fontsDir}`
        : '';
    if (opts.fontsDir && !fontsDir)
      warnings.push('Fonts folder path ignored (unsafe characters)');
    post.push(`ass=filename=captions.ass${fontsDir}`);
  }
  post.push('format=yuv420p');
  graph.push(`[${vLabel}]${post.join(',')}[vout]`);

  // ── Audio ───────────────────────────────────────────────────────────────────
  // The sound's own inputs (music) go on a copy when it is mixed by its own ffmpeg.
  const ain = splitAudio ? inputs.fork() : inputs;
  let aLabel = 'voice';
  if (t.audio.denoise) {
    const model =
      opts.denoiseModel && SAFE_FILE.test(opts.denoiseModel)
        ? opts.denoiseModel
        : '';
    agraph.push(
      `[voice]highpass=f=80,${model ? `arnndn=m=${model}` : 'afftdn=nr=12:nf=-35:tn=1'},${AUDIO_FMT}[voice_dn]`,
    );
    aLabel = 'voice_dn';
  }
  // Noise removed once: with "Remove background noise" on, the enhancement skips its own pass
  // (two passes in a row made the voice sound robotic / under water).
  const enhance = voiceEnhanceFilters(
    t.audio.denoise && t.audio.enhance ? { ...t.audio.enhance, denoise: 0 } : t.audio.enhance,
  );
  if (enhance) {
    agraph.push(`[${aLabel}]${enhance},${AUDIO_FMT}[voice_fx]`);
    aLabel = 'voice_fx';
  }
  if (clipSounds.length) {
    agraph.push(
      `[${aLabel}]${clipSounds.map((l) => `[${l}]`).join('')}amix=inputs=${clipSounds.length + 1}:duration=first:dropout_transition=0:normalize=0[voice_clips]`,
    );
    aLabel = 'voice_clips';
  }
  const music = t.audio.music;
  const musicInfo = music ? media[music.trackKey] : undefined;
  if (music && (!musicInfo || !musicInfo.hasAudio))
    warnings.push('Music track has no audio; skipped');
  if (music && musicInfo?.hasAudio && music.volume > 0) {
    const d = sec(totalMs);
    const idx = ain.add(['-stream_loop', '-1', '-t', d], musicInfo.path);
    const fadeOutMs = Math.min(1500, totalMs / 3);
    agraph.push(
      `[${idx}:a]asetpts=PTS-STARTPTS,aresample=${SAMPLE_RATE},${AUDIO_FMT},apad,atrim=duration=${d},` +
        `volume=${music.volume},afade=t=in:d=${sec(Math.min(500, totalMs / 4))},` +
        `afade=t=out:st=${sec(totalMs - fadeOutMs)}:d=${sec(fadeOutMs)}[music]`,
    );
    if (music.duck) {
      agraph.push(
        `[${aLabel}]asplit=2[voice_mix][voice_sc]`,
        `[music][voice_sc]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400:makeup=1[music_duck]`,
        `[voice_mix][music_duck]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[mix]`,
      );
    } else {
      agraph.push(
        `[${aLabel}][music]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[mix]`,
      );
    }
    aLabel = 'mix';
  }
  agraph.push(
    `[${aLabel}]loudnorm=I=${t.audio.targetLufs}:TP=-1.5:LRA=11,aresample=${SAMPLE_RATE},${AUDIO_FMT}[aout]`,
  );

  const final = quality === 'final';
  const audioCodec = [
    '-c:a',
    'aac',
    '-b:a',
    final ? '192k' : '96k',
    '-ar',
    String(SAMPLE_RATE),
    '-ac',
    '2',
  ];
  let audioMap = '[aout]';
  let audioOut = audioCodec;
  if (splitAudio) {
    // Last pre-step: every file it reads (the B-roll track too) exists by then.
    const audio = ain.only(agraph.join(';\n'));
    preRenders.push({
      args: [
        '-y',
        '-hide_banner',
        '-nostdin',
        '-loglevel',
        'error',
        ...audio.args,
        '-filter_complex',
        audio.graph,
        '-map',
        '[aout]',
        '-vn',
        ...audioCodec,
        '-t',
        sec(totalMs),
        'audio-mix.m4a',
      ],
      output: 'audio-mix.m4a',
      durationMs: totalMs,
    });
    audioMap = `${inputs.add([], 'audio-mix.m4a')}:a:0`;
    audioOut = ['-c:a', 'copy'];
  }
  const filterComplex = graph.join(';\n');
  const args = [
    '-y',
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-progress',
    'pipe:1',
    '-nostats',
    ...inputs.args,
    '-filter_complex',
    filterComplex,
    '-map',
    '[vout]',
    '-map',
    audioMap,
    '-c:v',
    'libx264',
    '-preset',
    final ? opts.x264Preset || 'medium' : 'veryfast',
    '-crf',
    final ? '20' : '28',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(FPS),
    ...audioOut,
    ...(opts.threads ? ['-threads', String(opts.threads)] : []),
    '-t',
    sec(totalMs),
    '-movflags',
    '+faststart',
    output,
  ];
  return {
    preRenders,
    args,
    filterComplex,
    assets,
    durationMs: totalMs,
    width: W,
    height: H,
    warnings,
  };
}

function ctaBox(
  o: TimelineOverlay,
  win: { start: number; end: number },
): string {
  const p = o.props ?? {};
  const color =
    typeof p.background === 'string' && /^#?[0-9a-f]{6}$/i.test(p.background)
      ? `0x${p.background.replace('#', '')}`
      : 'black';
  const dim =
    typeof p.dim === 'number' && p.dim >= 0 && p.dim <= 1
      ? p.dim
      : color === 'black'
        ? 0.6
        : 0.92;
  return `drawbox=x=0:y=0:w=iw:h=ih:color=${color}@${dim}:t=fill:enable='between(t,${sec(win.start)},${sec(win.end)})'`;
}
