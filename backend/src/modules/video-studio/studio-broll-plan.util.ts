/**
 * Video Studio B-roll planning: which kind of clip each script slot gets, which product photo or
 * video it uses, the prompts for AI pictures and AI clips, the AI caps and the cost estimate.
 * Pure: no network, no DB, no clock. Plan: docs/video-studio/plan.md (§0 Revision 2, §6).
 */

import {
  STUDIO_ASPECTS,
  STUDIO_DEFAULT_FACELESS,
  STUDIO_DEFAULT_SETTINGS,
  type StudioAspect,
  type StudioAssetKind,
  type StudioBrollKind,
  type StudioBrollSlot,
  type StudioProductScene,
  type StudioFocusBox,
  type StudioPoint,
  type StudioOrgSettings,
  type StudioProjectMode,
  type StudioScriptLine,
  type StudioVideoModel,
  type StudioTimelineMeta,
  type StudioVideoProviderId,
  type TimelineBroll,
  type TimelineBrollKind,
  type TimelineTransition,
  type TimelineV1,
} from './studio.types.js';
import { textOf } from '../../shared/utils/text-of.util.js';
import {
  applySlotTool,
  customSceneSlots,
  projectPipeline,
} from './studio-build.util.js';

export type StudioBrollSettings = StudioOrgSettings['broll'];

/** Mirrors `StudioCostEstimate` in frontend/src/services/video-studio.service.ts. */
export interface StudioCostEstimate {
  provider: StudioVideoProviderId;
  model: string;
  aiVideoUsd: number;
  imageUsd: number;
  /** Faceless narration (TTS) still to be made; 0 for other modes. Included in totalUsd. */
  ttsUsd: number;
  /** Characters the narration reads (0 when no new narration is needed). */
  ttsChars: number;
  totalUsd: number;
  aiVideoClips: number;
  aiImages: number;
  /** The per-video limit for AI clips (maxAiVideoUsdPerVideo). */
  capUsd: number;
  withinCap: boolean;
  notes: string[];
}

/** One photo or video of a product, as the planner needs it. */
export interface BrollMediaItem {
  url: string;
  mediaType: 'image' | 'video';
  /** 'product' for the main photos; other photo types (application, slab...) keep their own name. */
  kind?: string | null;
  tags?: string[] | null;
  caption?: string | null;
  isCover?: boolean;
  aiGenerated?: boolean;
  position?: number;
}

export interface BrollProduct {
  id: string;
  name: string;
  category?: string | null;
  media: BrollMediaItem[];
}

/** What the planner decided for one slot. */
export interface BrollPlanItem {
  slotId: string;
  lineId: string;
  kind: StudioBrollKind;
  /** What the script asked for (before a downgrade). */
  wantedKind: StudioBrollKind;
  productId: string | null;
  /** Product photo / video picked for the slot; for AI kinds the product photo used as reference. */
  mediaUrl: string | null;
  prompt: string | null;
  /** Clip length for an AI clip or a showcase; null for stills and product media. */
  seconds: number | null;
  estimatedCostUsd: number;
  /** Why the slot is not what the script asked for (shown to the person). */
  note: string | null;
  /** AI clip made with the scene's own "Generate with" pick (else the project's provider). */
  provider?: StudioVideoProviderId | null;
  model?: string | null;
}

export interface BrollPricing {
  provider: StudioVideoProviderId;
  /** The chosen model; null when the provider has no such model or is not connected. */
  model: StudioVideoModel | null;
  /** False = no key / connection for the provider: AI clips are downgraded. */
  providerAvailable: boolean;
  imageUsd: number;
  /** A provider's own price for a clip of N seconds; default = seconds x model.usdPerSecond. */
  clipUsd?: (seconds: number) => number;
}

/** The pricing of one scene's own "Generate with" pick. */
export interface BrollSlotPricing extends BrollPricing {
  /** Billed by the person's own plan (Google Flow): allowed even when paid AI clips are off. */
  ownPlan: boolean;
  allowedSeconds?: readonly number[] | null;
}

export const BROLL_KINDS: StudioBrollKind[] = [
  'product_photo',
  'product_video',
  'ai_video',
  'ai_image',
  'stock',
  'showcase',
  'none',
];
/** Kinds a person can swap a slot to (stock has no source yet). */
export const BROLL_SWAP_KINDS: StudioBrollKind[] = [
  'product_photo',
  'product_video',
  'showcase',
  'ai_image',
  'ai_video',
  'none',
];
const TRANSITIONS: TimelineTransition[] = ['cut', 'fade', 'slide', 'zoom'];
const PROVIDERS: StudioVideoProviderId[] = [
  'tier',
  'veo',
  'fal',
  'replicate',
  'runway',
  'higgsfield',
  'heygen',
  'mock',
];

/** Estimate (plan §6): about $0.04 per AI picture. */
export const BROLL_IMAGE_USD = 0.04;
/** AI pictures per video: a guard against a runaway script. A voice-only video needs one per scene (a 45 s video has about 12), so 8 left scenes on one picture for 17 s. */
export const BROLL_MAX_AI_IMAGES = 20;
export const BROLL_MAX_AI_CLIPS = 6;
export const BROLL_MAX_AI_USD = 50;
export const BROLL_DEFAULT_CLIP_SECONDS = 6;
/** Same as the showcase renderer's default clip length. */
export const BROLL_SHOWCASE_SECONDS = 4;
export const BROLL_MAX_PROMPT_CHARS = 1200;
/** Float totals should not refuse a job that fits exactly. */
const USD_EPSILON = 1e-6;

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;
const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const clean = (v: unknown, max = 400): string =>
  textOf(v).replace(/\s+/g, ' ').trim().slice(0, max);

function numberIn(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * The B-roll settings for one project: defaults, then the org's saved settings, then the
 * project's own overrides. Only known keys with valid values are taken (never a blind spread of
 * saved JSON). A faceless project makes AI clips only when the org's faceless setting allows it,
 * unless the project itself turns them on.
 */
export function resolveBrollSettings(
  orgVideoStudio: unknown,
  projectSettings?: unknown,
  mode: StudioProjectMode = 'on_camera',
): StudioBrollSettings {
  const out: StudioBrollSettings = { ...STUDIO_DEFAULT_SETTINGS.broll };
  const apply = (raw: unknown): boolean => {
    const saved = isObject(raw) ? raw.broll : null;
    if (!isObject(saved)) return false;
    const src: Record<string, unknown> = saved;
    for (const key of [
      'productMedia',
      'showcase',
      'aiImages',
      'aiVideo',
    ] as const) {
      const value = src[key];
      if (typeof value === 'boolean') out[key] = value;
    }
    if (PROVIDERS.includes(src.videoProvider as StudioVideoProviderId)) {
      out.videoProvider = src.videoProvider as StudioVideoProviderId;
    }
    if (typeof src.videoModel === 'string' && src.videoModel.trim()) {
      out.videoModel = src.videoModel.trim().slice(0, 120);
    }
    if (
      typeof src.defaultTool === 'string' &&
      /^[A-Za-z0-9._:/-]{1,160}$/.test(src.defaultTool.trim())
    ) {
      out.defaultTool = src.defaultTool.trim();
    }
    out.maxAiVideoClips = Math.round(
      numberIn(src.maxAiVideoClips, out.maxAiVideoClips, 0, BROLL_MAX_AI_CLIPS),
    );
    out.maxAiVideoUsdPerVideo = round4(
      numberIn(
        src.maxAiVideoUsdPerVideo,
        out.maxAiVideoUsdPerVideo,
        0,
        BROLL_MAX_AI_USD,
      ),
    );
    if (TRANSITIONS.includes(src.defaultTransition as TimelineTransition)) {
      out.defaultTransition = src.defaultTransition as TimelineTransition;
    }
    return typeof src.aiVideo === 'boolean';
  };
  apply(orgVideoStudio);
  if (mode === 'faceless') {
    const faceless = isObject(orgVideoStudio) ? orgVideoStudio.faceless : null;
    const saved = isObject(faceless) ? faceless.aiVideo : undefined;
    const allowed =
      typeof saved === 'boolean' ? saved : STUDIO_DEFAULT_FACELESS.aiVideo;
    out.aiVideo = out.aiVideo && allowed;
  }
  apply(projectSettings);
  return out;
}

/** Id prefix of the slots the faceless planner adds (one per line that had none). */
export const FACELESS_SLOT_PREFIX = 'f_';

/**
 * Faceless videos have no presenter, so every script line gets a B-roll slot. The script's own
 * slots stay; a line without one (or with only `none`) gets a product photo slot, the script's
 * products in turn (Ken Burns comes from the timeline), else an AI picture of the line when AI
 * pictures are on, else nothing. A product slot whose product has no photo steps down like any
 * other slot (product video, showcase, AI picture). Same input, same slots: ids are
 * `f_<lineId>`, so a re-plan keeps the clips that are already made.
 */
export function facelessSlots(input: {
  lines: StudioScriptLine[];
  slots: StudioBrollSlot[];
  productIds: string[];
  settings: Pick<StudioBrollSettings, 'productMedia' | 'aiImages'>;
}): StudioBrollSlot[] {
  const own = (input.slots ?? []).filter(
    (s) =>
      s && typeof s.id === 'string' && !s.id.startsWith(FACELESS_SLOT_PREFIX),
  );
  const covered = new Set(
    own.filter((s) => s.kind !== 'none').map((s) => s.lineId),
  );
  const products = [...new Set((input.productIds ?? []).filter(Boolean))];
  const out: StudioBrollSlot[] = own.filter(
    (s) => s.kind !== 'none' || covered.has(s.lineId),
  );
  let turn = 0;
  for (const line of input.lines ?? []) {
    if (!line?.id || covered.has(line.id)) continue;
    const description = clean(line.text, 400);
    const id = `${FACELESS_SLOT_PREFIX}${line.id}`.slice(0, 60);
    if (products.length && input.settings.productMedia) {
      out.push({
        id,
        lineId: line.id,
        kind: 'product_photo',
        description,
        productId: products[turn % products.length],
        startPct: 0,
        endPct: 1,
      });
      turn += 1;
    } else if (input.settings.aiImages && description) {
      out.push({
        id,
        lineId: line.id,
        kind: 'ai_image',
        description,
        productId: null,
        startPct: 0,
        endPct: 1,
      });
    }
  }
  return out;
}

/**
 * The B-roll slots of any project, from its mode and build: an old faceless video gets one slot
 * per line (facelessSlots), on camera / avatar videos keep the script's slots, and a custom
 * video gets its scene slots (every line without a presenter). A scene's "Generate with" pick
 * sets its kind everywhere.
 */
export function studioSlotsFor(input: {
  project: { mode?: string | null; settings?: unknown; source?: unknown };
  lines: StudioScriptLine[];
  slots: StudioBrollSlot[];
  settings: Pick<StudioBrollSettings, 'productMedia' | 'aiImages'>;
}): StudioBrollSlot[] {
  const { build, custom } = projectPipeline(input.project);
  const source = isObject(input.project.source) ? input.project.source : {};
  const productIds = (
    Array.isArray(source.productIds) ? source.productIds : []
  ).filter((id): id is string => typeof id === 'string' && id !== '');
  const own = (input.slots ?? []).filter((s) => s && typeof s.id === 'string');
  if (custom) {
    return customSceneSlots({
      lines: input.lines ?? [],
      slots: own,
      productIds,
      build,
      everyLine: build.presenter === 'none',
    });
  }
  const base =
    input.project.mode === 'faceless'
      ? facelessSlots({
          lines: input.lines ?? [],
          slots: own,
          productIds,
          settings: input.settings,
        })
      : own;
  return base.map((s) => applySlotTool(s, build));
}

/** What is possible for one slot right now. */
export interface PickKindContext {
  settings: StudioBrollSettings;
  /** The slot's product (or the project's only product) has a photo / a video. */
  hasPhoto: boolean;
  hasVideo: boolean;
  /** AI clips are possible: the setting is on, the provider is connected, the model exists. */
  aiVideoReady: boolean;
}

/**
 * The kind a slot gets. The script's wish is kept when the settings allow it; otherwise it steps
 * down: AI clip → AI picture → product photo → showcase → nothing. A product slot without that
 * kind of media uses the other kind, then a showcase (which needs a photo), then an AI picture.
 */
export function pickKindForSlot(
  slot: Pick<StudioBrollSlot, 'kind' | 'description'>,
  ctx: PickKindContext,
): StudioBrollKind {
  const s = ctx.settings;
  const hasText = clean(slot.description) !== '';
  const photo = s.productMedia && ctx.hasPhoto;
  const video = s.productMedia && ctx.hasVideo;
  const showcase = s.showcase && ctx.hasPhoto;
  // An AI picture needs words or a product photo to work from.
  const aiImage = s.aiImages && (hasText || ctx.hasPhoto);
  const aiVideo = s.aiVideo && ctx.aiVideoReady && (hasText || ctx.hasPhoto);

  const first = (
    ...options: Array<[boolean, StudioBrollKind]>
  ): StudioBrollKind => options.find(([ok]) => ok)?.[1] ?? 'none';

  switch (slot.kind) {
    case 'none':
      return 'none';
    case 'product_photo':
      return first(
        [photo, 'product_photo'],
        [video, 'product_video'],
        [showcase, 'showcase'],
        [aiImage, 'ai_image'],
      );
    case 'product_video':
      return first(
        [video, 'product_video'],
        [showcase, 'showcase'],
        [photo, 'product_photo'],
        [aiImage, 'ai_image'],
      );
    case 'showcase':
      return first(
        [showcase, 'showcase'],
        [photo, 'product_photo'],
        [video, 'product_video'],
        [aiImage, 'ai_image'],
      );
    case 'ai_video':
      return first(
        [aiVideo, 'ai_video'],
        [aiImage, 'ai_image'],
        [photo, 'product_photo'],
        [video, 'product_video'],
        [showcase, 'showcase'],
      );
    case 'ai_image':
      return first(
        [aiImage, 'ai_image'],
        [photo, 'product_photo'],
        [video, 'product_video'],
        [showcase, 'showcase'],
      );
    // No stock library yet: the closest thing the org has.
    case 'stock':
    default:
      return first(
        [photo, 'product_photo'],
        [video, 'product_video'],
        [aiImage, 'ai_image'],
        [showcase, 'showcase'],
      );
  }
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'with',
  'for',
  'from',
  'this',
  'that',
  'our',
  'your',
  'shot',
  'show',
  'showing',
  'view',
  'photo',
  'video',
  'clip',
  'image',
  'picture',
  'product',
]);

function words(text: unknown): string[] {
  return clean(text, 600)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

/**
 * The best photo or video of a product for a slot: unused media first (so two slots do not show
 * the same photo), then the one whose tags / caption / photo type match the slot's words, then
 * real photos before AI-made ones, then the cover and the saved order. Null when there is none.
 * With every item already used, the least recently used one is taken again.
 */
export function matchProductMedia(
  slot: Pick<StudioBrollSlot, 'description'>,
  media: BrollMediaItem[] | null | undefined,
  used: ReadonlySet<string> | readonly string[] = [],
  want: 'image' | 'video' | 'any' = 'any',
): BrollMediaItem | null {
  const usedList = [...used];
  const pool = (media ?? []).filter(
    (m) =>
      m &&
      typeof m.url === 'string' &&
      m.url.trim() !== '' &&
      (want === 'any' || m.mediaType === want),
  );
  if (!pool.length) return null;
  const wanted = new Set(words(slot.description));
  const score = (m: BrollMediaItem): number => {
    let n = 0;
    if (wanted.size) {
      const own = new Set([
        ...words((m.tags ?? []).join(' ')),
        ...words(m.caption),
        ...words(m.kind === 'product' ? '' : m.kind),
      ]);
      for (const w of own) if (wanted.has(w)) n += 3;
    }
    if (!m.aiGenerated) n += 2;
    if (m.isCover) n += 1;
    return n;
  };
  const ranked = pool
    .map((m, index) => ({
      m,
      index,
      score: score(m),
      usedAt: usedList.lastIndexOf(m.url),
    }))
    .sort((a, b) => {
      const aUsed = a.usedAt >= 0;
      const bUsed = b.usedAt >= 0;
      if (aUsed !== bUsed) return aUsed ? 1 : -1;
      // All used: the one shown longest ago comes back first.
      if (aUsed && a.usedAt !== b.usedAt) return a.usedAt - b.usedAt;
      if (a.score !== b.score) return b.score - a.score;
      const ap = a.m.position ?? a.index;
      const bp = b.m.position ?? b.index;
      return ap !== bp ? ap - bp : a.index - b.index;
    });
  return ranked[0].m;
}

const ASPECT_WORDS: Record<StudioAspect, string> = {
  '9:16': 'vertical 9:16 frame for a phone screen',
  '1:1': 'square 1:1 frame',
  '16:9': 'wide 16:9 frame',
};
const CAMERA_MOVES = [
  'slow push-in',
  'slow sideways tracking move',
  'gentle orbit around the subject',
  'slow tilt up from the floor',
  'slow pull-back that reveals the room',
];

/** The person asked for people in the shot ("a couple in the kitchen", "mason laying tiles"). */
export function wantsPeople(description: unknown): boolean {
  return /\b(people|person|man|woman|men|women|couple|family|customer|customers|worker|workers|mason|masons|designer|architect|craftsman|craftsmen|hand|hands|team|staff)\b/i.test(
    clean(description, 600),
  );
}

export interface BrollPromptInput {
  description?: string | null;
  productName?: string | null;
  category?: string | null;
  aspect: StudioAspect;
  /** AI clip length; not used for a picture. */
  seconds?: number | null;
  /** A product photo goes along as the reference (image-to-video / image reference). */
  hasReference?: boolean;
  /** Picks the camera move, so the same slot always gets the same one. */
  seed?: string | null;
  /** Skill / reference style rules (studio-guidance.util.ts). They replace the showroom setting line. */
  style?: BrollStyle | null;
  /** @product scene: how the product drives the shot. */
  productScene?: StudioProductScene | null;
}

/** The project's skill + reference style for AI scenes. */
export interface BrollStyle {
  rules: string[];
  /** A skill prompt template (with [SLOTS]) to follow. */
  template?: string | null;
}

const PRODUCT_SCENE_LINES: Record<StudioProductScene, string> = {
  room: 'Show this exact product installed in a real home (a kitchen counter, floor, bathroom wall, staircase or elevation, whichever fits). The surface must keep the product\'s real colour, pattern and finish from the reference photo.',
  before_after: 'The same room twice in one shot: first with a plain surface, then with this exact product in place. The product keeps its real colour, pattern and finish from the reference photo.',
  texture: 'A slow push-in on the real surface texture of this product.',
  showroom: 'A slow walk past this product displayed in a showroom, true to its real colour and pattern.',
};

function styleLines(input: BrollPromptInput): string[] {
  const out: string[] = [];
  if (input.productScene) out.push(PRODUCT_SCENE_LINES[input.productScene]);
  const rules = (input.style?.rules ?? []).map((r) => clean(r, 240)).filter(Boolean).slice(0, 8);
  if (rules.length) out.push(`Rules: ${rules.join(' ')}`);
  const tpl = clean(input.style?.template, 1200);
  if (tpl) out.push(`Follow this house template, filling the [SLOTS] for this scene: ${tpl}`);
  return out;
}

function seedIndex(seed: unknown, size: number): number {
  let h = 0;
  for (const ch of textOf(seed)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return size > 0 ? h % size : 0;
}

/** Words that mark a natural stone product (the stone wording only fits those). */
const STONE_WORDS =
  /\b(stone|stones|marble|granite|quartz|quartzite|onyx|slab|slabs|sandstone|travertine|limestone|slate|kota)\b/i;

/**
 * True when the scene's product is natural stone. Every other business (software, clothes, food…)
 * gets neutral wording, never "a stone company's video" (a Leadhood reel was prompted as stone).
 */
export function isStoneScene(input: Pick<BrollPromptInput, 'productName' | 'category'>): boolean {
  return STONE_WORDS.test(`${textOf(input.productName)} ${textOf(input.category)}`);
}

function subjectLine(input: BrollPromptInput): string {
  const text = clean(input.description, 500).replace(/[.]+$/, '');
  const product = clean(input.productName, 120);
  const category = clean(input.category, 80);
  const named = product
    ? `${product}${category ? ` (${category})` : ''}`
    : category;
  const alreadyNamed =
    !!product && text.toLowerCase().includes(product.toLowerCase());
  const stone = isStoneScene(input);
  if (text && named && !alreadyNamed) {
    return `${text}. The ${stone ? 'stone' : 'product'} shown is ${named}.`;
  }
  if (text) return `${text}.`;
  if (named) return stone ? `${named} natural stone, shown at its best.` : `${named}, shown at its best.`;
  return "The business's product, shown at its best.";
}

function sharedRules(input: BrollPromptInput): string[] {
  const aspect = STUDIO_ASPECTS.includes(input.aspect) ? input.aspect : '9:16';
  const stone = isStoneScene(input);
  return [
    ...(stone
      ? [
          input.hasReference
            ? 'Stay faithful to the reference photo: the same stone, the same colour, veining, pattern and finish. Do not invent a different stone.'
            : 'Show the stone truthfully: real colour, natural veining and a believable finish.',
        ]
      : input.hasReference
        ? ['Stay faithful to the reference photo: the same product, colour, shape and finish. Do not invent a different product.']
        : []),
    // A picked skill / reference style or a product scene sets its own setting.
    ...(input.style?.rules?.length || input.style?.template || input.productScene
      ? []
      : [
          stone
            ? 'Setting: a premium marble and granite showroom or a finished interior where this stone is used, with soft natural light.'
            : 'Setting: a real place that fits this business and the scene, with soft natural light.',
        ]),
    'Photorealistic, like real camera footage, sharp detail, natural colours, shallow depth of field.',
    'No text, no captions, no logos, no watermarks and no price tags anywhere in the frame.',
    wantsPeople(input.description)
      ? 'People appear only as described, natural and unposed, never looking at the camera.'
      : 'No people and no hands in the frame.',
    `Framing: ${ASPECT_WORDS[aspect]}, with the subject kept in the middle.`,
  ];
}

/**
 * Prompt for one AI B-roll clip: photoreal, faithful to the product, a setting that fits the business, one
 * slow camera move, no on-screen text and no people unless the slot asks for them.
 */
export function buildAiVideoPrompt(input: BrollPromptInput): string {
  const move =
    CAMERA_MOVES[
      seedIndex(input.seed ?? input.description, CAMERA_MOVES.length)
    ];
  const seconds =
    typeof input.seconds === 'number' && input.seconds > 0
      ? Math.round(input.seconds)
      : BROLL_DEFAULT_CLIP_SECONDS;
  return [
    `A ${seconds}-second B-roll shot for ${isStoneScene(input) ? "a stone company's" : "a business's"} social video.`,
    subjectLine(input),
    ...sharedRules(input),
    ...styleLines(input),
    `Camera: one ${move}, smooth and steady, no cuts and no fast motion.`,
    'No speech and no music; quiet room sound at most.',
  ]
    .join(' ')
    .slice(0, BROLL_MAX_PROMPT_CHARS);
}

/** Prompt for one AI B-roll picture (shown with a slow zoom in the video). */
export function buildImagePrompt(input: BrollPromptInput): string {
  return [
    `A still photograph for ${isStoneScene(input) ? "a stone company's" : "a business's"} social video.`,
    subjectLine(input),
    ...sharedRules(input),
    ...styleLines(input),
    'One clear subject, clean composition, room at the edges for a slow zoom.',
  ]
    .join(' ')
    .slice(0, BROLL_MAX_PROMPT_CHARS);
}

/**
 * Length of an AI clip for a slot: the time the slot covers on its line, kept inside what the
 * model can make. A fixed list of lengths (Veo: 4 / 6 / 8) snaps to the nearest one.
 */
export function clipSecondsForSlot(
  slot: Pick<StudioBrollSlot, 'startPct' | 'endPct'>,
  line: Pick<StudioScriptLine, 'estSeconds'> | null | undefined,
  model?: Pick<StudioVideoModel, 'minSeconds' | 'maxSeconds'> | null,
  allowedSeconds?: readonly number[] | null,
): number {
  const lineSeconds =
    typeof line?.estSeconds === 'number' && line.estSeconds > 0
      ? line.estSeconds
      : BROLL_DEFAULT_CLIP_SECONDS;
  const from = numberIn(slot.startPct, 0, 0, 1);
  const to = numberIn(slot.endPct, 1, 0, 1);
  const share = to > from ? to - from : 1;
  const min = numberIn(model?.minSeconds, 4, 1, 60);
  const max = Math.max(min, numberIn(model?.maxSeconds, 8, 1, 60));
  const wanted = Math.min(max, Math.max(min, Math.ceil(lineSeconds * share)));
  const list = (allowedSeconds ?? []).filter(
    (s) => Number.isFinite(s) && s >= min && s <= max,
  );
  if (!list.length) return wanted;
  return list.reduce(
    (best, s) => (Math.abs(s - wanted) < Math.abs(best - wanted) ? s : best),
    list[0],
  );
}

export interface CapAiSlotsInput {
  maxClips: number;
  maxUsd: number;
  /** AI clips this video already has (made or being made), outside the candidates. */
  usedClips?: number;
  usedUsd?: number;
}

/**
 * Which AI clips fit the per-video limits (maxAiVideoClips, maxAiVideoUsdPerVideo). Candidates
 * are taken in order (script order: the hook first). One that does not fit is dropped and a
 * cheaper later one may still fit.
 */
export function capAiSlots<T extends { estimatedCostUsd: number }>(
  candidates: T[],
  cap: CapAiSlotsInput,
): { kept: T[]; dropped: T[]; usd: number } {
  const maxClips = Math.max(0, Math.floor(numberIn(cap.maxClips, 0, 0, 1000)));
  const maxUsd = numberIn(cap.maxUsd, 0, 0, Number.MAX_SAFE_INTEGER);
  let clips = Math.max(0, Math.floor(numberIn(cap.usedClips, 0, 0, 1000)));
  let usd = numberIn(cap.usedUsd, 0, 0, Number.MAX_SAFE_INTEGER);
  const kept: T[] = [];
  const dropped: T[] = [];
  for (const c of candidates) {
    const cost =
      Number.isFinite(c.estimatedCostUsd) && c.estimatedCostUsd > 0
        ? c.estimatedCostUsd
        : 0;
    if (clips + 1 > maxClips || usd + cost > maxUsd + USD_EPSILON) {
      dropped.push(c);
      continue;
    }
    kept.push(c);
    clips += 1;
    usd += cost;
  }
  return { kept, dropped, usd: round4(usd) };
}

/** Price of one AI clip: the provider's own price when given, else seconds x price per second. */
export function clipCostUsd(pricing: BrollPricing, seconds: number): number {
  if (!pricing.model) return 0;
  const usd = pricing.clipUsd
    ? pricing.clipUsd(seconds)
    : seconds * pricing.model.usdPerSecond;
  return Number.isFinite(usd) && usd > 0 ? round4(usd) : 0;
}

export interface EstimateCostsInput {
  provider: StudioVideoProviderId;
  model: string;
  /** Estimated price of each AI clip still to be made. */
  aiVideoClipUsd: number[];
  aiImages: number;
  imageUsd: number;
  capUsd: number;
  /** Already spent on AI clips for this video (counts toward the limit, not toward the total). */
  spentAiVideoUsd?: number;
  dryRun?: boolean;
  notes?: string[];
}

/** The cost the person confirms before the AI edit runs. Estimates, never exact prices. */
export function estimateCosts(input: EstimateCostsInput): StudioCostEstimate {
  const clips = (input.aiVideoClipUsd ?? []).map((c) =>
    Number.isFinite(c) && c > 0 ? c : 0,
  );
  const images = Math.max(0, Math.floor(numberIn(input.aiImages, 0, 0, 1000)));
  const dryRun = input.dryRun === true;
  const aiVideoUsd = dryRun ? 0 : round4(clips.reduce((a, b) => a + b, 0));
  const imageUsd = dryRun
    ? 0
    : round4(images * numberIn(input.imageUsd, 0, 0, 100));
  const capUsd = round4(numberIn(input.capUsd, 0, 0, Number.MAX_SAFE_INTEGER));
  const spent = numberIn(input.spentAiVideoUsd, 0, 0, Number.MAX_SAFE_INTEGER);
  const notes = [...(input.notes ?? [])];
  if (dryRun) {
    notes.unshift(
      'Test mode: placeholder clips are made and nothing is charged.',
    );
  } else if (clips.length || images) {
    notes.push(
      'Prices are estimates. The real cost is recorded after each clip is made.',
    );
  }
  return {
    provider: input.provider,
    model: input.model,
    aiVideoUsd,
    imageUsd,
    ttsUsd: 0,
    ttsChars: 0,
    totalUsd: round4(aiVideoUsd + imageUsd),
    aiVideoClips: clips.length,
    aiImages: images,
    capUsd,
    withinCap: aiVideoUsd + spent <= capUsd + USD_EPSILON,
    notes: [...new Set(notes.filter(Boolean))],
  };
}

export interface PlanBrollInput {
  slots: StudioBrollSlot[];
  lines: StudioScriptLine[];
  /** The project's products, with their media. */
  products: BrollProduct[];
  settings: StudioBrollSettings;
  aspect: StudioAspect;
  pricing: BrollPricing;
  /** Slots that already have a clip (kept as they are): they still count toward the limits. */
  existing?: Array<{
    slotId: string;
    kind: StudioAssetKind;
    mediaUrl?: string | null;
    costUsd?: number;
  }>;
  /** Clip lengths the provider accepts (Veo: 4, 6, 8). */
  allowedSeconds?: readonly number[] | null;
  /** Paid for AI clips that are no longer in use: still counts toward the dollar limit. */
  spentAiVideoUsd?: number;
  /** Scenes with their own "Generate with" AI clip pick, by slot id. */
  slotPricing?: Record<string, BrollSlotPricing>;
  /** Picked skills / reference style for AI scene prompts. */
  style?: BrollStyle | null;
}

const KIND_LABEL: Record<StudioBrollKind, string> = {
  product_photo: 'a product photo',
  product_video: 'a product video',
  showcase: 'a product showcase clip',
  ai_image: 'an AI picture',
  ai_video: 'an AI clip',
  stock: 'a stock clip',
  none: 'no B-roll',
};

function downgradeNote(
  wanted: StudioBrollKind,
  got: StudioBrollKind,
  reason?: string,
): string | null {
  if (wanted === got || wanted === 'none') return null;
  const why = reason ? ` (${reason})` : '';
  return got === 'none'
    ? `No B-roll here: ${KIND_LABEL[wanted]} is not available${why}.`
    : `Uses ${KIND_LABEL[got]} instead of ${KIND_LABEL[wanted]}${why}.`;
}

/**
 * A clip that stands in for an AI clip only because AI clips were off when it was planned (an AI
 * picture or a photo in an AI clip slot). Once AI clips are on (e.g. the person switched the edit
 * to High quality), the next AI edit plans the slot again instead of keeping the stand-in.
 * `meta.aiVideoOn` is saved with every planned clip; older rows only have the note.
 */
export function steppedDownWhileAiClipsOff(
  asset: { kind: string; meta?: unknown },
  aiVideoOnNow: boolean,
): boolean {
  if (!aiVideoOnNow) return false;
  const meta = isObject(asset.meta) ? asset.meta : {};
  if (meta.wantedKind !== 'ai_video' || asset.kind === 'ai_video') return false;
  if (meta.pinned === true || meta.own === true) return false;
  if (typeof meta.aiVideoOn === 'boolean') return !meta.aiVideoOn;
  return typeof meta.note === 'string' && meta.note.includes('AI clips are off');
}

/**
 * The B-roll plan for a script: one item per slot, in script order. Slots listed in `existing`
 * are left out (their clip is kept) but count toward the AI limits and the "already shown" list.
 */
export function planBroll(input: PlanBrollInput): {
  items: BrollPlanItem[];
  notes: string[];
} {
  const settings = input.settings;
  const pricing = input.pricing;
  const lineById = new Map((input.lines ?? []).map((l) => [l.id, l]));
  const lineOrder = new Map((input.lines ?? []).map((l, i) => [l.id, i]));
  const productById = new Map((input.products ?? []).map((p) => [p.id, p]));
  const onlyProduct = input.products?.length === 1 ? input.products[0] : null;
  const existing = new Map((input.existing ?? []).map((e) => [e.slotId, e]));
  const used: string[] = [];
  for (const e of existing.values()) if (e.mediaUrl) used.push(e.mediaUrl);

  const aiVideoReady =
    pricing.providerAvailable &&
    !!pricing.model &&
    settings.maxAiVideoClips > 0;
  const notes: string[] = [];
  const wantsAiVideo = (input.slots ?? []).some(
    (s) => s?.kind === 'ai_video' && !input.slotPricing?.[s.id],
  );
  if (wantsAiVideo && settings.aiVideo && !pricing.providerAvailable) {
    notes.push(
      'AI clips are on, but the chosen video provider is not connected. Add its key in Settings → AI.',
    );
  } else if (wantsAiVideo && settings.aiVideo && !pricing.model) {
    notes.push(
      'AI clips are on, but the chosen video model is not available. Pick another model in the Studio settings.',
    );
  }

  const slots = [...(input.slots ?? [])]
    .filter((s) => s && typeof s.id === 'string' && !existing.has(s.id))
    .sort(
      (a, b) =>
        (lineOrder.get(a.lineId) ?? Number.MAX_SAFE_INTEGER) -
        (lineOrder.get(b.lineId) ?? Number.MAX_SAFE_INTEGER),
    );

  const productFor = (slot: StudioBrollSlot): BrollProduct | null =>
    (slot.productId ? productById.get(slot.productId) : null) ?? onlyProduct;
  const mediaOf = (p: BrollProduct | null, type: 'image' | 'video') =>
    (p?.media ?? []).filter((m) => m.mediaType === type && m.url);

  const own = input.slotPricing ?? {};
  const pricingOf = (slot: StudioBrollSlot): BrollPricing =>
    own[slot.id] ?? pricing;

  // Pass 1: the kind each slot gets from the settings and the media at hand.
  const draft = slots.map((slot) => {
    const product = productFor(slot);
    const sp = own[slot.id];
    const ctx: PickKindContext = {
      // A scene picked for the person's own plan (Flow) may make a clip with paid clips off.
      settings: sp?.ownPlan ? { ...settings, aiVideo: true } : settings,
      hasPhoto: mediaOf(product, 'image').length > 0,
      hasVideo: mediaOf(product, 'video').length > 0,
      aiVideoReady: sp
        ? sp.providerAvailable && !!sp.model && settings.maxAiVideoClips > 0
        : aiVideoReady,
    };
    return { slot, product, ctx, kind: pickKindForSlot(slot, ctx) };
  });

  // Pass 2: AI clip limits (count and dollars per video), in script order.
  const clipSeconds = (slot: StudioBrollSlot): number =>
    clipSecondsForSlot(
      slot,
      lineById.get(slot.lineId),
      pricingOf(slot).model,
      own[slot.id] ? own[slot.id].allowedSeconds : input.allowedSeconds,
    );
  const aiCandidates = draft
    .filter((d) => d.kind === 'ai_video')
    .map((d) => {
      const seconds = clipSeconds(d.slot);
      return {
        d,
        seconds,
        estimatedCostUsd: clipCostUsd(pricingOf(d.slot), seconds),
      };
    });
  const existingAi = [...existing.values()].filter(
    (e) => e.kind === 'ai_video',
  );
  const capped = capAiSlots(aiCandidates, {
    maxClips: settings.maxAiVideoClips,
    maxUsd: settings.maxAiVideoUsdPerVideo,
    usedClips: existingAi.length,
    usedUsd:
      existingAi.reduce((sum, e) => sum + (e.costUsd || 0), 0) +
      numberIn(input.spentAiVideoUsd, 0, 0, Number.MAX_SAFE_INTEGER),
  });
  const keptAi = new Map(capped.kept.map((c) => [c.d.slot.id, c]));
  if (capped.dropped.length) {
    notes.push(
      `${capped.dropped.length} AI clip${capped.dropped.length === 1 ? '' : 's'} left out to stay inside the limit of ${settings.maxAiVideoClips} AI clip${settings.maxAiVideoClips === 1 ? '' : 's'} and the AI clip spend limit per video.`,
    );
  }

  // Pass 3: media, prompts and costs.
  let aiImages = [...existing.values()].filter(
    (e) => e.kind === 'ai_image',
  ).length;
  const items: BrollPlanItem[] = [];
  for (const d of draft) {
    const { slot, product } = d;
    let kind = d.kind;
    let reason: string | undefined;
    if (kind === 'ai_video' && !keptAi.has(slot.id)) {
      // Over the limit: the next best thing without an AI clip.
      kind = pickKindForSlot(slot, { ...d.ctx, aiVideoReady: false });
      reason = 'AI clip limit for one video';
    } else if (slot.kind === 'ai_video' && kind !== 'ai_video') {
      reason = !d.ctx.settings.aiVideo
        ? 'AI clips are off'
        : own[slot.id]
          ? 'the picked tool is not ready'
          : 'the video provider is not ready';
    }
    if (kind === 'ai_image' && aiImages >= BROLL_MAX_AI_IMAGES) {
      kind = pickKindForSlot(slot, {
        ...d.ctx,
        aiVideoReady: false,
        settings: { ...settings, aiImages: false },
      });
      reason = `at most ${BROLL_MAX_AI_IMAGES} AI pictures per video`;
    }

    let mediaUrl: string | null = null;
    let prompt: string | null = null;
    let seconds: number | null = null;
    let estimatedCostUsd = 0;
    const photo = (): BrollMediaItem | null =>
      matchProductMedia(slot, product?.media, used, 'image');
    // @product scenes: a texture close-up is the real photo with a slow push-in (free); a showroom
    // walk uses the product's own video when it has one.
    if (product && slot.productScene === 'texture' && photo()) {
      kind = 'product_photo';
    } else if (product && slot.productScene === 'showroom') {
      kind = (product.media ?? []).some((m) => m.mediaType === 'video') ? 'product_video' : photo() ? 'product_photo' : kind;
    }

    if (kind === 'product_photo' || kind === 'product_video') {
      const pick = matchProductMedia(
        slot,
        product?.media,
        used,
        kind === 'product_video' ? 'video' : 'image',
      );
      mediaUrl = pick?.url ?? null;
      if (!mediaUrl) kind = 'none';
      else used.push(mediaUrl);
    } else if (kind === 'showcase') {
      mediaUrl = photo()?.url ?? null;
      seconds = BROLL_SHOWCASE_SECONDS;
      if (!mediaUrl) kind = 'none';
      else used.push(mediaUrl);
    } else if (kind === 'ai_image' || kind === 'ai_video') {
      // The reference photo is not marked as used: it is not shown itself.
      mediaUrl = photo()?.url ?? null;
      const promptInput: BrollPromptInput = {
        description: slot.description,
        productName: product?.name,
        category: product?.category,
        aspect: input.aspect,
        hasReference: !!mediaUrl,
        seed: slot.id,
        style: input.style ?? null,
        productScene: product ? (slot.productScene ?? null) : null,
      };
      if (kind === 'ai_video') {
        const kept = keptAi.get(slot.id)!;
        seconds = kept.seconds;
        estimatedCostUsd = kept.estimatedCostUsd;
        prompt = buildAiVideoPrompt({ ...promptInput, seconds });
      } else {
        aiImages += 1;
        estimatedCostUsd = round4(numberIn(pricing.imageUsd, 0, 0, 100));
        prompt = buildImagePrompt(promptInput);
      }
    }

    items.push({
      slotId: slot.id,
      lineId: slot.lineId,
      kind,
      wantedKind: slot.kind,
      productId:
        kind === 'none' ? (slot.productId ?? null) : (product?.id ?? null),
      mediaUrl,
      prompt,
      seconds,
      estimatedCostUsd,
      note: downgradeNote(slot.kind, kind, reason),
      ...(kind === 'ai_video' && own[slot.id]
        ? {
            provider: own[slot.id].provider,
            model: own[slot.id].model?.id ?? null,
          }
        : {}),
    });
  }
  return { items, notes };
}

/** The cost estimate of a plan (what is still to be made). */
export function estimatePlan(
  items: BrollPlanItem[],
  input: {
    settings: StudioBrollSettings;
    pricing: BrollPricing;
    spentAiVideoUsd?: number;
    dryRun?: boolean;
    notes?: string[];
  },
): StudioCostEstimate {
  const clips = items.filter((i) => i.kind === 'ai_video');
  const images = items.filter((i) => i.kind === 'ai_image');
  return estimateCosts({
    provider: input.settings.videoProvider,
    model: input.pricing.model?.id ?? input.settings.videoModel,
    aiVideoClipUsd: clips.map((c) => c.estimatedCostUsd),
    aiImages: images.length,
    imageUsd: input.pricing.imageUsd,
    capUsd: input.settings.maxAiVideoUsdPerVideo,
    spentAiVideoUsd: input.spentAiVideoUsd,
    dryRun: input.dryRun,
    notes: [
      ...(input.notes ?? []),
      ...items.map((i) => i.note).filter((n): n is string => !!n),
    ],
  });
}

/** The estimate with the faceless narration cost added (a dry run costs nothing). */
export function addTtsCost(
  estimate: StudioCostEstimate,
  tts: { usd: number; chars: number; dryRun?: boolean; note?: string | null },
): StudioCostEstimate {
  const chars = Math.max(0, Math.floor(numberIn(tts.chars, 0, 0, 1e9)));
  const usd = tts.dryRun ? 0 : round4(numberIn(tts.usd, 0, 0, 1e6));
  const notes = [...estimate.notes];
  if (tts.note) notes.push(tts.note);
  return {
    ...estimate,
    ttsUsd: usd,
    ttsChars: chars,
    totalUsd: round4(estimate.aiVideoUsd + estimate.imageUsd + usd),
    notes: [...new Set(notes.filter(Boolean))],
  };
}

/** A confirmed amount covers an estimate (a cent of slack for rounding in the UI). */
export function costConfirmed(
  confirmCostUsd: unknown,
  estimateUsd: number,
): boolean {
  if (!(estimateUsd > 0)) return true;
  const confirmed =
    typeof confirmCostUsd === 'number' && Number.isFinite(confirmCostUsd)
      ? confirmCostUsd
      : -1;
  return confirmed + 0.005 >= estimateUsd;
}

/** The Timeline v1 kind of an asset: a showcase is a rendered product video. */
export function timelineKindOf(kind: StudioAssetKind): TimelineBrollKind {
  return kind === 'showcase' ? 'product_video' : kind;
}

export const isStillKind = (kind: StudioAssetKind): boolean =>
  kind === 'product_photo' || kind === 'ai_image';

export interface TimelineAssetChange {
  slotId: string;
  /** null with kind 'none' = the slot's B-roll is taken off the timeline. */
  assetId: string | null;
  kind: StudioAssetKind | 'none';
  mediaKey: string | null;
  /** Length of a video file; a clip is never shown longer than it runs. */
  durationMs?: number | null;
  prompt?: string | null;
  /** The part to show large and a click point (the person's own files); absent = none. */
  focus?: StudioFocusBox | null;
  pointer?: StudioPoint | null;
}

/**
 * Puts a slot's new clip on an existing timeline (after a swap, a regenerate or a late AI clip):
 * the slot's B-roll entries get the new media key and kind; with kind 'none' they are removed.
 * Timing and layout stay as the person left them. Returns null when the timeline has no entry
 * for the slot (nothing to change).
 */
export function applyAssetToTimeline(
  timeline: TimelineV1 | null | undefined,
  meta: StudioTimelineMeta | null | undefined,
  change: TimelineAssetChange,
): { timeline: TimelineV1; meta: StudioTimelineMeta } | null {
  if (!timeline || !Array.isArray(timeline.broll) || !change?.slotId) {
    return null;
  }
  const links = { ...(meta?.brollAssets ?? {}) };
  const ids = new Set(
    Object.entries(links)
      .filter(([, link]) => link?.slotId === change.slotId)
      .map(([id]) => id),
  );
  // buildTimelineV1 names a slot's entry "b_{slotId}".
  const builtId = `b_${change.slotId}`;
  if (!ids.size && !links[builtId]) ids.add(builtId);
  if (!timeline.broll.some((b) => ids.has(b.id))) return null;

  const remove = change.kind === 'none' || !change.mediaKey;
  const broll: TimelineBroll[] = [];
  for (const entry of timeline.broll) {
    if (!ids.has(entry.id)) {
      broll.push(entry);
      continue;
    }
    if (remove) {
      delete links[entry.id];
      continue;
    }
    const kind = change.kind as StudioAssetKind;
    const still = isStillKind(kind);
    const next: TimelineBroll = {
      ...entry,
      kind: timelineKindOf(kind),
      mediaKey: change.mediaKey as string,
      motion: still
        ? entry.motion && entry.motion !== 'none'
          ? entry.motion
          : 'kenburns_in'
        : 'none',
    };
    const fileMs =
      !still && typeof change.durationMs === 'number' && change.durationMs > 0
        ? Math.floor(change.durationMs)
        : null;
    if (fileMs !== null && next.durMs > fileMs) next.durMs = fileMs;
    const prompt = clean(change.prompt, BROLL_MAX_PROMPT_CHARS);
    if ((kind === 'ai_image' || kind === 'ai_video') && prompt) {
      next.prompt = prompt;
    } else {
      delete next.prompt;
    }
    // Focus and click point belong to the file: a new file brings its own (or none).
    if (change.focus) next.focus = change.focus;
    else delete next.focus;
    if (change.focus && change.pointer) next.pointer = change.pointer;
    else delete next.pointer;
    broll.push(next);
    links[entry.id] = { assetId: change.assetId, slotId: change.slotId };
  }
  return {
    timeline: { ...timeline, broll },
    meta: { ...(meta ?? {}), brollAssets: links },
  };
}
