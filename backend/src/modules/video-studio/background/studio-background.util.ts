/**
 * Video background for selfie / talking-head videos (pure: no files, no ffmpeg, no DB).
 *
 * The person is cut out of the A-roll one of three ways:
 *   - chroma:   green / blue screen keyed out by ffmpeg (chromakey + despill). Free.
 *   - portrait: an AI person matte (alpha video) made per take on the server (Robust Video
 *               Matting on Replicate), merged with alphamerge. Credits per second of video.
 *   - soft:     nothing is removed: everything outside a soft oval around the face is blurred
 *               (a cheap "portrait mode"). Free.
 * and put on a new background: blur, a solid / brand colour, an uploaded picture or clip, a
 * Studio backdrop (drawn by ffmpeg) or an AI picture from a prompt (credits). An optional AI
 * fine-tune reads one frame and sets the light / colour match and the edge softness (credits);
 * "fully AI" lets the AI pick the background from the video's brief and do the rest.
 *
 * The choice lives in the project's timelineMeta.background (server-owned, so editor saves and
 * a new AI edit keep it) and is put on the render's timeline as `background`.
 */

export const BG_REMOVALS = ['chroma', 'portrait', 'soft'] as const;
export type BgRemoval = (typeof BG_REMOVALS)[number];

export const BG_FILLS = [
  'blur',
  'color',
  'brand',
  'image',
  'video',
  'library',
  'ai',
] as const;
export type BgFillKind = (typeof BG_FILLS)[number];

/** Studio backdrops: soft two-colour gradients drawn by ffmpeg (no files to ship). */
export const BG_LIBRARY = [
  { id: 'studio_grey', label: 'Studio grey', from: '#4a4f57', to: '#16181c' },
  { id: 'warm_office', label: 'Warm office', from: '#c89f74', to: '#4a3424' },
  { id: 'ocean', label: 'Ocean blue', from: '#2f80c9', to: '#0b2545' },
  { id: 'mint', label: 'Fresh mint', from: '#a8e6cf', to: '#3d8b74' },
  { id: 'sunset', label: 'Sunset', from: '#f6a35c', to: '#8e3b6b' },
  { id: 'night', label: 'Night studio', from: '#2b2d5c', to: '#07070f' },
  { id: 'paper', label: 'Clean paper', from: '#ffffff', to: '#d9dce1' },
] as const;
export type BgLibraryId = (typeof BG_LIBRARY)[number]['id'];

/**
 * Prices (USD, turned into credits for the person). ESTIMATES: matting is Replicate's GPU time
 * for Robust Video Matting (about a cent per 2 s of 720p video); a System Console media price
 * row "replicate:arielreplicate/robust_video_matting" overrides it. The fine-tune and the AI
 * pick are one small Gemini call each.
 */
export const BG_PRICES = {
  mattingUsdPerSecond: 0.006,
  /** Smallest charge for one take's matte (GPU start-up). */
  mattingMinUsd: 0.02,
  polishUsd: 0.01,
  autoPickUsd: 0.005,
} as const;

/** The matting model (Replicate "owner/name"). */
export const BG_MATTING_MODEL = 'arielreplicate/robust_video_matting';

/** Longest A-roll the matte is made for in one go (the studio renders up to 10 minutes). */
export const BG_MAX_MATTE_SECONDS = 10 * 60;

export interface BgChroma {
  /** Key colour, #rrggbb. */
  color: string;
  /** How far from the key colour still counts as background, 0.01–0.6 (ffmpeg similarity). */
  similarity: number;
  /** Green / blue spill taken off the person's edges, 0–1. */
  spill: number;
}

export interface BgFill {
  kind: BgFillKind;
  /** color / brand: #rrggbb. */
  color?: string;
  /** image / video / ai: the picture or clip (a storage key of the org). */
  mediaKey?: string;
  /** library: a Studio backdrop id. */
  libraryId?: string;
  /** blur: strength 0–1. */
  blur?: number;
  /** ai: what the AI picture shows. */
  prompt?: string;
}

/** The light / colour / edge match the AI fine-tune picked. All small, neutral = 0 / 1. */
export interface BgPolish {
  brightness: number; // -0.2..0.2
  contrast: number; // 0.8..1.2
  saturation: number; // 0.7..1.3
  warmth: number; // -0.2..0.2 (+ = warmer)
  edge: number; // 0..1 (0 = crisp, 1 = soft edges)
}

/** One take's person matte: alpha video whose time 0 is offsetMs into the take. */
export interface BgMatte {
  takeKey: string;
  matteKey: string;
  offsetMs: number;
  durMs: number;
}

/** What the person chose (the web / app / MCP send this). */
export interface BgChoice {
  /** 'auto' = fully AI: the AI picks the fill (and the rest) from the brief. */
  removal: BgRemoval;
  chroma?: BgChroma;
  fill: BgFill;
  /** AI fine-tune after the cut-out. */
  polish?: boolean;
  auto?: boolean;
}

export type BgStatus = 'ready' | 'working' | 'failed';

/** timelineMeta.background: the choice plus what the server made for it. */
export interface StudioBackground extends BgChoice {
  status: BgStatus;
  error?: string | null;
  mattes?: BgMatte[];
  polishParams?: BgPolish | null;
  /** The fill the polish was made for (a new fill needs a new polish). */
  polishFor?: string | null;
  /** The AI picture's prompt, so the same prompt is not paid twice. */
  aiPromptFor?: string | null;
  /** What this background cost so far (USD, shown as credits). */
  costUsd?: number;
  /** The quote the person agreed to for the work in progress (never charged above it). */
  quotedUsd?: number;
  /** Work in progress (server only). */
  pending?: BgPending | null;
  updatedAt?: string;
}

export interface BgPending {
  /** Matting jobs at the provider, one per take. */
  mattes?: Array<{
    takeKey: string;
    offsetMs: number;
    durMs: number;
    jobId: string | null;
    quotedUsd: number;
  }>;
  startedAt?: string;
}

/** A take's used range in the A-roll (what the matte must cover). */
export interface BgTakeRange {
  takeKey: string;
  fromMs: number;
  toMs: number;
}

// ------------------------------------------------------------------ validation

const HEX = /^#[0-9a-f]{6}$/i;
const clampN = (v: unknown, lo: number, hi: number, d: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.min(hi, Math.max(lo, n));
};
const str = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';

export const BG_DEFAULT_CHROMA: BgChroma = {
  color: '#00ff00',
  similarity: 0.18,
  spill: 0.6,
};

/** A storage key that is safe to read (same rule as the timeline's). */
function safeKey(k: unknown): k is string {
  return (
    typeof k === 'string' &&
    k.length > 0 &&
    k.length <= 1024 &&
    !k.startsWith('/') &&
    !k.split('/').includes('..') &&
    !/^[a-z][a-z0-9+.-]*:/i.test(k)
  );
}

/**
 * Checks and cleans a choice from the web / app / MCP. Returns English errors (fixed sentences,
 * translated on the client) or the clean choice. Server fields (mattes, polish params) are never
 * taken from the input.
 */
export function cleanBackgroundChoice(
  input: unknown,
): { value: BgChoice | null; error: string | null } {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { value: null, error: 'Choose a background.' };
  const src = input as Record<string, unknown>;
  const auto = src.auto === true;
  const removal = (auto ? 'portrait' : src.removal) as BgRemoval;
  if (!BG_REMOVALS.includes(removal))
    return {
      value: null,
      error: 'Choose how the background is removed: green screen, portrait or soft blur.',
    };
  const rawFill = (src.fill ?? {}) as Record<string, unknown>;
  const kind = (auto ? 'ai' : rawFill.kind) as BgFillKind;
  if (!BG_FILLS.includes(kind))
    return { value: null, error: 'Choose a new background.' };
  if (removal === 'soft' && kind !== 'blur')
    return {
      value: null,
      error: 'Soft blur keeps your own background, so it can only be blurred.',
    };
  if (removal === 'chroma' && kind === 'blur')
    return {
      value: null,
      error: 'A green screen cannot be blurred. Pick a colour, a picture or a backdrop.',
    };
  const fill: BgFill = { kind };
  if (kind === 'blur') fill.blur = clampN(rawFill.blur, 0, 1, 0.6);
  if (kind === 'color' || kind === 'brand') {
    const c = str(rawFill.color, 7).toLowerCase();
    if (kind === 'color' && !HEX.test(c))
      return { value: null, error: 'Pick a colour like #1e293b.' };
    if (HEX.test(c)) fill.color = c;
  }
  if (kind === 'image' || kind === 'video') {
    if (!safeKey(rawFill.mediaKey))
      return { value: null, error: 'Upload a picture or a clip for the background first.' };
    fill.mediaKey = rawFill.mediaKey;
  }
  if (kind === 'library') {
    const id = str(rawFill.libraryId, 40);
    if (!BG_LIBRARY.some((l) => l.id === id))
      return { value: null, error: 'Pick one of the Studio backdrops.' };
    fill.libraryId = id;
  }
  if (kind === 'ai') {
    const prompt = str(rawFill.prompt, 500);
    if (!auto && prompt.length < 3)
      return { value: null, error: 'Describe the AI background in a few words.' };
    if (prompt) fill.prompt = prompt;
  }
  const value: BgChoice = { removal, fill };
  if (removal === 'chroma') {
    const c = (src.chroma ?? {}) as Record<string, unknown>;
    const color = str(c.color, 7).toLowerCase();
    value.chroma = {
      color: HEX.test(color) ? color : BG_DEFAULT_CHROMA.color,
      similarity: clampN(c.similarity, 0.01, 0.6, BG_DEFAULT_CHROMA.similarity),
      spill: clampN(c.spill, 0, 1, BG_DEFAULT_CHROMA.spill),
    };
  }
  if (removal !== 'soft' && (src.polish === true || auto)) value.polish = true;
  if (auto) value.auto = true;
  return { value, error: null };
}

/** The fill as one string (a new fill needs a new fine-tune). */
/**
 * True when an AI-background wish asks the AI to decide ("use a background that suits the
 * script", "read the script first") instead of describing a picture.
 */
export function isBackgroundInstruction(wish: string | null | undefined): boolean {
  const w = String(wish ?? '').toLowerCase();
  if (!w.trim()) return false;
  return /\b(script|scripts|according|accoring|acording|as per|based on|read|suit|suits|suitable|match(es|ing)? (the|my) (video|topic)|whatever|you (choose|decide|pick)|anything)\b|स्क्रिप्ट|हिसाब|अनुसार/.test(
    w,
  );
}

export function fillSignature(fill: BgFill): string {
  return [fill.kind, fill.color, fill.mediaKey, fill.libraryId, fill.prompt]
    .map((v) => v ?? '')
    .join('|');
}

/** A polish from the AI, clamped to safe, small changes. */
export function cleanPolish(raw: Record<string, unknown> | null | undefined): BgPolish {
  const n = (k: string, lo: number, hi: number, d: number) => {
    const v = Number(raw?.[k]);
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  };
  return {
    brightness: n('brightness', -0.2, 0.2, 0),
    contrast: n('contrast', 0.8, 1.2, 1),
    saturation: n('saturation', 0.7, 1.3, 1),
    warmth: n('warmth', -0.2, 0.2, 0),
    edge: n('edge', 0, 1, 0.35),
  };
}

// ------------------------------------------------------------------ cost

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

/**
 * The parts of the A-roll each take is used for, merged per take into one range (a matte covers
 * the whole span from the first to the last use, so a later trim stays covered).
 */
export function takeRanges(
  aroll: Array<{ takeKey: string; srcInMs: number; srcOutMs: number }>,
): BgTakeRange[] {
  const by = new Map<string, BgTakeRange>();
  for (const c of aroll ?? []) {
    if (!c?.takeKey || !(c.srcOutMs > c.srcInMs)) continue;
    const r = by.get(c.takeKey);
    if (!r) by.set(c.takeKey, { takeKey: c.takeKey, fromMs: c.srcInMs, toMs: c.srcOutMs });
    else {
      r.fromMs = Math.min(r.fromMs, c.srcInMs);
      r.toMs = Math.max(r.toMs, c.srcOutMs);
    }
  }
  return [...by.values()];
}

/** True when a saved matte covers the take range. */
export function matteCovers(m: BgMatte | undefined, r: BgTakeRange): boolean {
  return !!m && m.offsetMs <= r.fromMs + 1 && m.offsetMs + m.durMs >= r.toMs - 40;
}

/** Ranges still without a matte. */
export function rangesToMatte(
  ranges: BgTakeRange[],
  mattes: BgMatte[] | undefined,
): BgTakeRange[] {
  return ranges.filter(
    (r) => !matteCovers((mattes ?? []).find((m) => m.takeKey === r.takeKey), r),
  );
}

/** Price of one take's matte. */
export function matteUsd(durMs: number, usdPerSecond: number = BG_PRICES.mattingUsdPerSecond): number {
  const seconds = Math.min(BG_MAX_MATTE_SECONDS, Math.max(0, durMs) / 1000);
  // 0 per second = the cut-out made on our own server: free, no minimum.
  if (seconds <= 0 || !(usdPerSecond > 0)) return 0;
  return round4(Math.max(BG_PRICES.mattingMinUsd, seconds * usdPerSecond));
}

export interface BgQuoteLine {
  item: 'matting' | 'ai_background' | 'polish' | 'auto_pick';
  usd: number;
  seconds?: number;
}

export interface BgQuote {
  lines: BgQuoteLine[];
  totalUsd: number;
  dryRun: boolean;
}

export interface BgPriceContext {
  /** The A-roll's take ranges. */
  ranges: BgTakeRange[];
  /** What is already made (reused at no cost). */
  current: StudioBackground | null;
  /** Price of one AI picture. */
  imageUsd: number;
  mattingUsdPerSecond?: number;
  dryRun: boolean;
}

/**
 * What a choice costs before anything is made: the same numbers the person sees, the server
 * checks the confirmation against, and the most that is charged. Things already made for the
 * current background (mattes of the same takes, the same AI picture, the same fine-tune) are 0.
 */
export function quoteBackground(choice: BgChoice, ctx: BgPriceContext): BgQuote {
  const lines: BgQuoteLine[] = [];
  const cur = ctx.current;
  if (choice.auto) lines.push({ item: 'auto_pick', usd: BG_PRICES.autoPickUsd });
  if (choice.removal === 'portrait') {
    const todo = rangesToMatte(ctx.ranges, cur?.mattes);
    const ms = todo.reduce((s, r) => s + (r.toMs - r.fromMs), 0);
    const usd = todo.reduce(
      (s, r) => s + matteUsd(r.toMs - r.fromMs, ctx.mattingUsdPerSecond),
      0,
    );
    if (usd > 0) lines.push({ item: 'matting', usd: round4(usd), seconds: Math.round(ms / 100) / 10 });
  }
  if (choice.fill.kind === 'ai') {
    const same =
      !choice.auto &&
      !!cur?.fill?.mediaKey &&
      cur.fill.kind === 'ai' &&
      !!choice.fill.prompt &&
      cur.aiPromptFor === choice.fill.prompt;
    if (!same) lines.push({ item: 'ai_background', usd: ctx.imageUsd });
  }
  if (choice.polish && choice.removal !== 'soft') {
    const same =
      !choice.auto &&
      !!cur?.polishParams &&
      cur.polishFor === fillSignature(choice.fill) &&
      cur.removal === choice.removal;
    if (!same) lines.push({ item: 'polish', usd: BG_PRICES.polishUsd });
  }
  const priced = ctx.dryRun ? lines.map((l) => ({ ...l, usd: 0 })) : lines;
  return {
    lines: priced,
    totalUsd: round4(priced.reduce((s, l) => s + l.usd, 0)),
    dryRun: ctx.dryRun,
  };
}

/** Each option's own price, for the cards (the price of picking just that option). */
export function optionPrices(ctx: BgPriceContext): {
  removal: Record<BgRemoval, number>;
  fill: Record<BgFillKind, number>;
  polish: number;
  auto: number;
  mattingSeconds: number;
} {
  const z = (n: number) => (ctx.dryRun ? 0 : round4(n));
  const todo = rangesToMatte(ctx.ranges, ctx.current?.mattes);
  const matting = todo.reduce(
    (s, r) => s + matteUsd(r.toMs - r.fromMs, ctx.mattingUsdPerSecond),
    0,
  );
  const allMatting = ctx.ranges.reduce(
    (s, r) => s + matteUsd(r.toMs - r.fromMs, ctx.mattingUsdPerSecond),
    0,
  );
  return {
    removal: { chroma: 0, soft: 0, portrait: z(matting) },
    fill: {
      blur: 0,
      color: 0,
      brand: 0,
      image: 0,
      video: 0,
      library: 0,
      ai: z(ctx.imageUsd),
    },
    polish: z(BG_PRICES.polishUsd),
    auto: z(BG_PRICES.autoPickUsd + matting + ctx.imageUsd + BG_PRICES.polishUsd),
    mattingSeconds:
      Math.round(todo.reduce((s, r) => s + (r.toMs - r.fromMs), 0) / 100) / 10 ||
      (allMatting > 0 ? 0 : 0),
  };
}

/** True when the choice needs work on the server (a job) before it can be rendered. */
export function needsServerWork(choice: BgChoice, quote: BgQuote, current: StudioBackground | null, ranges: BgTakeRange[]): boolean {
  if (quote.lines.length) return true;
  if (choice.removal === 'portrait' && rangesToMatte(ranges, current?.mattes).length) return true;
  if (choice.fill.kind === 'ai' && !current?.fill?.mediaKey) return true;
  return false;
}

// ------------------------------------------------------------------ ffmpeg

export interface BgRenderInput {
  removal: BgRemoval;
  chroma?: BgChroma;
  fill: BgFill;
  polishParams?: BgPolish | null;
  mattes?: BgMatte[];
  /**
   * Where the cut-out person stands on the new background (shares of the frame: scale of the full
   * frame, x/y of its top-left). Absent = full frame, as filmed. Only used with a real cut-out.
   */
  presenter?: BgPresenter;
}

export interface BgPresenter {
  scale: number;
  x: number;
  y: number;
}

/**
 * The explainer layout (the "F4" reel recipe): the person at 75% size on the right half, lower
 * third of the frame (x = 270 px, y = 480 px on 1080×1920), pictures in a panel on the left.
 */
export const EXPLAINER_PRESENTER: BgPresenter = { scale: 0.75, x: 0.25, y: 0.25 };
/** The left panel the pictures fill in the explainer layout (x 26 px, y 330 px, 440 px wide). */
export const EXPLAINER_PANEL = { x: 0.024, y: 0.172, w: 0.407 } as const;
/** timelineMeta.presenterLayout value that turns the explainer layout on. */
export const PRESENTER_LAYOUT_EXPLAINER = 'explainer';

/** Probed media the background reads (matte / picture / clip), by storage key. */
export interface BgMediaInfo {
  path: string;
  width: number;
  height: number;
  durationMs: number | null;
  isImage: boolean;
}

export interface BgSegmentInput {
  bg: BgRenderInput;
  /** The person frame already cropped + scaled to W×H (a filter label, no brackets). */
  personLabel: string;
  outLabel: string;
  W: number;
  H: number;
  fps: number;
  /** Segment length. */
  durMs: number;
  /** Where the segment sits on the timeline (a background clip plays on from there). */
  atMs: number;
  /** The take + the clip's source in-point (for the matte). */
  takeKey: string;
  srcInMs: number;
  /** The crop applied to the take, as shares of its frame (applied to the matte the same way). */
  crop: { x: number; y: number; w: number; h: number };
  /** Face box in the output frame, 0–1 shares (soft blur centres on it). */
  face?: { x: number; y: number; w: number; h: number } | null;
  media: Record<string, BgMediaInfo>;
  /** Adds an ffmpeg input, returns its index. */
  addInput: (opts: string[], path: string) => number;
}

export interface BgSegmentChains {
  chains: string[];
  warnings: string[];
}

const secs = (ms: number) => String(Math.round(ms) / 1000);
const ffHex = (hex: string) => `0x${hex.replace('#', '').toLowerCase()}`;
const r3 = (n: number) => String(Math.round(n * 1000) / 1000);

function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

/** The despill type for a key colour: blue when blue is the strongest channel, else green. */
export function spillType(hex: string): 'green' | 'blue' {
  const [, g, b] = hexRgb(hex);
  return b > g ? 'blue' : 'green';
}

/** ffmpeg blur sigma for a 0–1 strength at this frame size. */
export function blurSigma(strength: number, W: number): number {
  const s = Math.min(1, Math.max(0, strength));
  return Math.round((4 + s * 26) * (W / 1080) * 10) / 10 || 1;
}

/**
 * The soft-blur oval: the head and shoulders stay sharp, the rest fades into blur. With a face
 * box the oval sits on the face and reaches down to the bottom; without one it covers the
 * centre-bottom where a selfie speaker usually is. Shares of the frame.
 */
export function softOval(face?: { x: number; y: number; w: number; h: number } | null): {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
} {
  if (!face || !(face.w > 0) || !(face.h > 0))
    return { cx: 0.5, cy: 0.62, rx: 0.44, ry: 0.52 };
  const cx = face.x + face.w / 2;
  const top = Math.max(0, face.y - face.h * 0.7);
  const cy = Math.min(1, (top + 1.1) / 2);
  return {
    cx: Math.min(0.85, Math.max(0.15, cx)),
    cy,
    rx: Math.min(0.6, Math.max(0.22, face.w * 1.9)),
    ry: Math.max(0.3, (1.1 - top) / 2),
  };
}

/**
 * The background chain of one A-roll clip: [person] → cut-out over the new background → [out].
 * Inputs for the matte / picture / clip are added through `addInput`. Pure, unit-tested.
 */
export function backgroundSegmentChains(p: BgSegmentInput): BgSegmentChains {
  const { bg, W, H, fps } = p;
  const warnings: string[] = [];
  const chains: string[] = [];
  const d = secs(p.durMs);
  const id = p.outLabel;
  const person = `${id}_p`;
  const bgl = `${id}_bg`;
  const fg = `${id}_fg`;
  const fitted = (src: string, out: string) =>
    `${src}scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=${fps},format=yuv420p,` +
    `tpad=stop_mode=clone:stop_duration=${d},trim=duration=${d},setpts=PTS-STARTPTS[${out}]`;

  // ── cut-out ───────────────────────────────────────────────────────────────
  let removal: BgRemoval = bg.removal;
  let matte: { idx: number; info: BgMediaInfo; m: BgMatte } | null = null;
  if (removal === 'portrait') {
    const m = (bg.mattes ?? []).find(
      (x) =>
        x.takeKey === p.takeKey &&
        x.offsetMs <= p.srcInMs + 1 &&
        x.offsetMs + x.durMs >= p.srcInMs + Math.min(p.durMs, 200),
    );
    const info = m ? p.media[m.matteKey] : undefined;
    if (!m || !info) {
      warnings.push('The person cut-out is not made for this clip yet; a soft blur is used');
      removal = 'soft';
    } else {
      const idx = p.addInput(
        ['-ss', secs(Math.max(0, p.srcInMs - m.offsetMs)), '-t', d],
        info.path,
      );
      matte = { idx, info, m };
    }
  }
  // A fill that does not fit the cut-out falls back to blur (never a broken graph).
  let fill = bg.fill;
  if (removal === 'soft' && fill.kind !== 'blur') fill = { kind: 'blur', blur: 0.6 };

  const pol = bg.polishParams ?? null;
  const tune = pol
    ? `,eq=brightness=${r3(pol.brightness)}:contrast=${r3(pol.contrast)}:saturation=${r3(pol.saturation)}` +
      (Math.abs(pol.warmth) > 0.005
        ? `,colorbalance=rm=${r3(pol.warmth * 0.5)}:bm=${r3(-pol.warmth * 0.5)}`
        : '')
    : '';
  const needsBlurCopy = fill.kind === 'blur';
  chains.push(
    needsBlurCopy
      ? `[${p.personLabel}]split=2[${person}][${id}_src]`
      : `[${p.personLabel}]null[${person}]`,
  );

  // ── new background ────────────────────────────────────────────────────────
  if (fill.kind === 'blur') {
    chains.push(`[${id}_src]gblur=sigma=${blurSigma(fill.blur ?? 0.6, W)}[${bgl}]`);
  } else if (fill.kind === 'color' || fill.kind === 'brand') {
    const c = fill.color && /^#[0-9a-f]{6}$/i.test(fill.color) ? fill.color : '#1e293b';
    chains.push(`color=c=${ffHex(c)}:s=${W}x${H}:r=${fps}:d=${d},format=yuv420p,setsar=1[${bgl}]`);
  } else if (fill.kind === 'library') {
    const lib = BG_LIBRARY.find((l) => l.id === fill.libraryId) ?? BG_LIBRARY[0];
    chains.push(
      `gradients=s=${W}x${H}:r=${fps}:d=${d}:c0=${ffHex(lib.from)}:c1=${ffHex(lib.to)}:` +
        `x0=${Math.round(W / 2)}:y0=0:x1=${Math.round(W / 2)}:y1=${H}:nb_colors=2:speed=0.00001,` +
        `format=yuv420p,setsar=1[${bgl}]`,
    );
  } else {
    // image / video / ai: a stored file.
    const info = fill.mediaKey ? p.media[fill.mediaKey] : undefined;
    if (!info) {
      warnings.push('The background picture or clip is missing; a dark backdrop is used');
      chains.push(`color=c=0x1e293b:s=${W}x${H}:r=${fps}:d=${d},format=yuv420p,setsar=1[${bgl}]`);
    } else if (info.isImage || fill.kind !== 'video') {
      const idx = p.addInput(['-loop', '1', '-framerate', String(fps), '-t', d], info.path);
      chains.push(fitted(`[${idx}:v]`, bgl));
    } else {
      const len = info.durationMs && info.durationMs > 0 ? info.durationMs : 0;
      const start = len ? p.atMs % len : 0;
      const idx = p.addInput(['-stream_loop', '-1', '-ss', secs(start), '-t', d], info.path);
      chains.push(fitted(`[${idx}:v]`, bgl));
    }
  }

  // ── person with transparency ──────────────────────────────────────────────
  if (removal === 'chroma') {
    const ck = bg.chroma ?? BG_DEFAULT_CHROMA;
    const edge = pol ? pol.edge : 0.35;
    const blend = Math.round((0.02 + edge * 0.1) * 1000) / 1000;
    const spill = Math.min(1, Math.max(0, ck.spill));
    chains.push(
      `[${person}]format=yuva420p,chromakey=color=${ffHex(ck.color)}:similarity=${r3(ck.similarity)}:blend=${blend}` +
        (spill > 0.001
          ? `,format=gbrap,despill=type=${spillType(ck.color)}:mix=${r3(spill)}:expand=${r3(spill * 0.3)}`
          : '') +
        `${tune},format=yuva420p[${fg}]`,
    );
  } else if (removal === 'portrait' && matte) {
    const c = p.crop;
    const edge = pol ? pol.edge : 0.35;
    const choke = Math.round(edge * 40);
    const sigma = Math.round((0.6 + edge * 2.4) * (W / 1080) * 10) / 10 || 0.5;
    chains.push(
      `[${matte.idx}:v]setpts=PTS-STARTPTS,fps=${fps},` +
        `crop=iw*${r3(c.w)}:ih*${r3(c.h)}:iw*${r3(c.x)}:ih*${r3(c.y)},scale=${W}:${H},setsar=1,format=gray,` +
        (choke > 0 ? `lut=y='clip((val-${choke})*255/(255-${choke}),0,255)',` : '') +
        `gblur=sigma=${sigma},tpad=stop_mode=clone:stop_duration=${d},trim=duration=${d}[${id}_mask]`,
      `[${person}]format=yuv420p${tune}[${id}_pt]`,
      `[${id}_pt][${id}_mask]alphamerge,format=yuva420p[${fg}]`,
    );
  } else {
    // soft: an oval mask made once and looped.
    const o = softOval(p.face);
    const cx = Math.round(o.cx * W);
    const cy = Math.round(o.cy * H);
    const rx = Math.max(2, Math.round(o.rx * W));
    const ry = Math.max(2, Math.round(o.ry * H));
    chains.push(
      `color=c=black:s=${W}x${H}:r=${fps}:d=${secs(1000 / fps)},format=gray,` +
        `geq=lum='255*clip((1-hypot((X-${cx})/${rx}\\,(Y-${cy})/${ry}))/0.28\\,0\\,1)',` +
        `loop=loop=-1:size=1:start=0,trim=duration=${d},setpts=N/${fps}/TB[${id}_mask]`,
      `[${person}][${id}_mask]alphamerge,format=yuva420p[${fg}]`,
    );
  }

  const place = removal !== 'soft' ? presenterBox(bg.presenter, W, H) : null;
  if (place) {
    // The person smaller and to one side; the new background fills the rest.
    chains.push(`[${fg}]scale=${place.w}:${place.h}:flags=lanczos,format=yuva420p[${id}_fgs]`);
    chains.push(
      `[${bgl}][${id}_fgs]overlay=${place.x}:${place.y}:format=auto:shortest=1,format=yuv420p,setsar=1,trim=duration=${d}[${id}]`,
    );
    return { chains, warnings };
  }
  chains.push(
    `[${bgl}][${fg}]overlay=0:0:format=auto:shortest=1,format=yuv420p,setsar=1,trim=duration=${d}[${id}]`,
  );
  return { chains, warnings };
}

/** Pixel box of the placed person (even sizes), or null for the full frame. */
export function presenterBox(
  p: BgPresenter | null | undefined,
  W: number,
  H: number,
): { w: number; h: number; x: number; y: number } | null {
  if (!p || !(p.scale > 0) || p.scale >= 0.999) return null;
  const sc = Math.min(1, Math.max(0.3, p.scale));
  const even2 = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  const w = even2(W * sc);
  const h = even2(H * sc);
  const x = Math.round(Math.min(W - 2, Math.max(-w + 2, W * (Number.isFinite(p.x) ? p.x : 0))));
  const y = Math.round(Math.min(H - 2, Math.max(-h + 2, H * (Number.isFinite(p.y) ? p.y : 0))));
  return { w, h, x, y };
}

/** Storage keys the background needs at render time (mattes + the picture / clip). */
export function backgroundMediaKeys(bg: BgRenderInput | null | undefined): string[] {
  if (!bg) return [];
  const keys: string[] = [];
  if (bg.removal === 'portrait')
    for (const m of bg.mattes ?? []) if (safeKey(m.matteKey)) keys.push(m.matteKey);
  if (['image', 'video', 'ai'].includes(bg.fill?.kind) && safeKey(bg.fill.mediaKey))
    keys.push(bg.fill.mediaKey);
  return [...new Set(keys)];
}

/**
 * The background the render uses, from timelineMeta.background: only a finished one (a
 * background still being made, or one that failed, renders the video as it was filmed).
 */
export function renderBackgroundOf(meta: unknown): BgRenderInput | null {
  const bg = (meta as { background?: StudioBackground } | null)?.background;
  if (!bg || bg.status !== 'ready') return null;
  if (!BG_REMOVALS.includes(bg.removal) || !BG_FILLS.includes(bg.fill?.kind)) return null;
  const explainer =
    (meta as { presenterLayout?: unknown }).presenterLayout === PRESENTER_LAYOUT_EXPLAINER &&
    bg.removal !== 'soft';
  return {
    removal: bg.removal,
    ...(bg.chroma ? { chroma: bg.chroma } : {}),
    fill: bg.fill,
    polishParams: bg.polishParams ?? null,
    mattes: bg.mattes ?? [],
    ...(explainer ? { presenter: { ...EXPLAINER_PRESENTER } } : {}),
  };
}

/**
 * Average colour of a frame's border strip (rgb24 bytes of a W×H frame): what a green or blue
 * screen behind the speaker looks like. Returns #rrggbb and whether it looks like a key colour.
 */
export function borderKeyColor(
  rgb: Buffer,
  W: number,
  H: number,
): { color: string; looksLikeScreen: boolean } {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  const band = Math.max(1, Math.round(Math.min(W, H) * 0.08));
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!(x < band || x >= W - band || y < band)) continue;
      const i = (y * W + x) * 3;
      if (i + 2 >= rgb.length) continue;
      r += rgb[i];
      g += rgb[i + 1];
      b += rgb[i + 2];
      n++;
    }
  if (!n) return { color: BG_DEFAULT_CHROMA.color, looksLikeScreen: false };
  const avg = [r / n, g / n, b / n].map((v) => Math.round(v));
  const hex = `#${avg.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const [R, G, B] = avg;
  const looksLikeScreen = (G > R * 1.3 && G > B * 1.2 && G > 70) || (B > R * 1.3 && B > G * 1.1 && B > 70);
  return { color: hex, looksLikeScreen };
}


/** The timeline with the project's finished new background on it (none: as it was). */
export function withRenderBackground(timeline: unknown, meta: unknown): unknown {
  const bg = renderBackgroundOf(meta);
  if (!timeline || typeof timeline !== 'object') return timeline;
  const { background: _old, ...rest } = timeline as Record<string, unknown>;
  if (!bg) return rest;
  if (bg.presenter && rest.aspect !== '9:16') {
    // The explainer layout is made for a tall reel; other shapes keep the person full frame.
    const { presenter: _p, ...plain } = bg;
    return { ...rest, background: plain };
  }
  if (bg.presenter && Array.isArray(rest.broll)) {
    // Explainer layout: every picture goes into the left panel beside the person (never over them).
    rest.broll = (rest.broll as Array<Record<string, unknown>>).map((b) => ({
      ...b,
      layout: 'pip',
      pip: { ...EXPLAINER_PANEL },
    }));
  }
  return { ...rest, background: bg };
}
