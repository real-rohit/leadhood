/**
 * HyperFrames compositions for template videos (pure: no I/O). One HTML page holds every scene as
 * a `.clip` with its own start and length, and a paused GSAP timeline registered as
 * `window.__timelines.main` drives all motion; the HyperFrames producer seeks it frame by frame.
 * The same page plays in a browser for the maker's preview (`preview: true` adds a small loop
 * player, since there is no HyperFrames runtime there).
 *
 * Fixed templates only: users pick a template, style and transition, never edit the animation.
 */
import {
  MAX_SCENES,
  TRANSITION_SECONDS,
  escapeHtml as e,
  luminance,
  videoSize,
  type SceneOverlay,
  type VideoAspect,
  type VideoStyle,
  type VideoTemplate,
  type VideoTransition,
} from './video-plan.util.js';

/**
 * photo: one photo with Ken Burns motion; card: brand-colour background;
 * grid: catalogue overview (one cell per following `cell` scene);
 * cell: a product that zooms out of its grid cell; compare: before/after pair with a slider.
 */
export type CompositionSceneKind =
  'photo' | 'card' | 'grid' | 'cell' | 'compare';

export interface CompositionScene {
  /** Default: 'photo' when there is an image, else 'card'. */
  kind?: CompositionSceneKind;
  /** photo / cell: image src (a file next to index.html when rendering, a URL in previews). */
  image?: string;
  /** grid: one image per cell; compare: [before, after]. */
  images?: string[];
  backgroundColor?: string;
  overlay: SceneOverlay;
  seconds: number;
}

export interface CompositionBrand {
  name: string;
  primary: string;
  accent: string;
  /** Logo src (data URL or file); used when showLogo is on. */
  logoSrc?: string;
  /** CSS background behind the logo; null/undefined = no card (the logo as it is). */
  logoCard?: string | null;
}

export interface CompositionInput {
  template: VideoTemplate;
  aspect: VideoAspect;
  scenes: CompositionScene[];
  brand: CompositionBrand;
  style?: VideoStyle;
  transition?: VideoTransition;
  /** Default true. */
  showPrice?: boolean;
  /** Default true (needs brand.logoSrc). */
  showLogo?: boolean;
  /** Overrides the end card's button text. */
  ctaText?: string;
  /** Fallback title / line for the catalogue grid and before/after header. */
  headline?: string;
  text?: string;
  /** GSAP as a file next to index.html (render) or inline code (preview). Never a CDN. */
  gsap: { src: string } | { inline: string };
  /** Adds the browser loop player and fits the frame to the window. */
  preview?: boolean;
  /** Look colours: second background colour of cards and the text colour on them. */
  palette?: { bg2?: string; ink?: string };
}

export interface CompositionSceneTiming {
  kind: CompositionSceneKind;
  layout: SceneOverlay['layout'];
  title: string;
  start: number;
  duration: number;
}

export interface CompositionOutput {
  html: string;
  /** Every image src the page loads (photos, grid cells, logo), de-duplicated. */
  assets: string[];
  durationSeconds: number;
  width: number;
  height: number;
  scenes: CompositionSceneTiming[];
}

export const MIN_SCENE_SECONDS = 2;
export const MAX_SCENE_SECONDS = 6;
const CELL_ZOOM_SECONDS = 0.7;
const DEFAULT_PRIMARY = '#1f6feb';
const DEFAULT_ACCENT = '#f2a541';
const HEX = /^#[0-9a-f]{6}$/i;

/** Noto covers Devanagari, Bengali, Tamil, Arabic etc. (fonts-noto-core in the image). */
const SANS =
  "'Noto Sans', 'Noto Sans Devanagari', 'Noto Sans Bengali', 'Noto Sans Tamil', 'Noto Sans Telugu', 'Noto Sans Gujarati', 'Noto Sans Arabic', 'Liberation Sans', sans-serif";
const SERIF =
  "'Noto Serif', 'Noto Serif Devanagari', 'Noto Sans Devanagari', 'Noto Serif Bengali', 'Noto Serif Tamil', 'Noto Serif Gujarati', 'Noto Sans Arabic', Georgia, serif";

const KEN_BURNS = ['push-in', 'pull-out', 'pan-left', 'pan-right'] as const;
type KenBurns = (typeof KEN_BURNS)[number];
const MIX_ORDER: Exclude<VideoTransition, 'mix'>[] = [
  'wipe',
  'zoom',
  'slide',
  'fade',
];

interface Frame {
  W: number;
  H: number;
  /** Scale unit: 1 at 1080 px on the short side. */
  u: number;
  top: number;
  bottom: number;
  side: number;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Text stays inside the platform-safe area (Reels/Status cover the top ~12% and bottom ~18% of 9:16). */
export function frameFor(aspect: VideoAspect): Frame {
  const { width: W, height: H } = videoSize(aspect);
  const u = Math.min(W, H) / 1080;
  switch (aspect) {
    case '9:16':
      return { W, H, u, top: 230, bottom: 360, side: 84 };
    case '4:5':
      return { W, H, u, top: 110, bottom: 150, side: 84 };
    case '16:9':
      return { W, H, u, top: 80, bottom: 100, side: 140 };
    default:
      return { W, H, u, top: 90, bottom: 110, side: 84 };
  }
}

export function kenBurnsFor(index: number, template: VideoTemplate): KenBurns {
  const offset = template.length % KEN_BURNS.length;
  return KEN_BURNS[(index + offset) % KEN_BURNS.length];
}

export function transitionFor(
  transition: VideoTransition,
  index: number,
): Exclude<VideoTransition, 'mix'> {
  return transition === 'mix'
    ? MIX_ORDER[(Math.max(1, index) - 1) % MIX_ORDER.length]
    : transition;
}

function kindOf(scene: CompositionScene): CompositionSceneKind {
  if (scene.kind) return scene.kind;
  return scene.image ? 'photo' : 'card';
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function clampSeconds(s: number): number {
  if (!Number.isFinite(s)) return 3;
  return Math.min(MAX_SCENE_SECONDS, Math.max(MIN_SCENE_SECONDS, s));
}

/** Keep at most MAX_SCENES; the end card (last scene) survives a trim. */
export function limitScenes(scenes: CompositionScene[]): CompositionScene[] {
  if (scenes.length <= MAX_SCENES) return scenes;
  const last = scenes[scenes.length - 1];
  return last.overlay.layout === 'outro'
    ? [...scenes.slice(0, MAX_SCENES - 1), last]
    : scenes.slice(0, MAX_SCENES);
}

/**
 * Start and length of each clip. Scenes overlap their neighbour by the transition, except a
 * catalogue cell, which zooms in over the grid; the grid stays on screen under its cells.
 */
export function scheduleScenes(
  scenes: Pick<CompositionScene, 'kind' | 'image' | 'seconds'>[],
): { start: number; duration: number }[] {
  const timings: { start: number; duration: number }[] = [];
  let cursor = 0;
  scenes.forEach((scene, i) => {
    const kind = kindOf(scene as CompositionScene);
    const overlap = i === 0 || kind === 'cell' ? 0 : TRANSITION_SECONDS;
    const start = round3(Math.max(0, cursor - overlap));
    const duration = round3(clampSeconds(scene.seconds));
    timings.push({ start, duration });
    cursor = start + duration;
  });
  scenes.forEach((scene, i) => {
    if (kindOf(scene as CompositionScene) !== 'grid') return;
    let j = i + 1;
    while (
      j < scenes.length &&
      kindOf(scenes[j] as CompositionScene) === 'cell'
    )
      j += 1;
    if (j > i + 1) {
      const lastCell = timings[j - 1];
      timings[i].duration = round3(
        lastCell.start + lastCell.duration - timings[i].start,
      );
    }
  });
  return timings;
}

/** Grid cells for n products inside the safe area, under a header. */
export function gridCells(n: number, f: Frame): Rect[] {
  const count = Math.max(1, Math.min(6, n));
  const cols = f.W > f.H ? Math.min(3, count) : count === 1 ? 1 : 2;
  const rows = Math.ceil(count / cols);
  const gap = Math.round(24 * f.u);
  const header = Math.round(200 * f.u);
  const areaX = f.side;
  const areaY = f.top + header;
  const areaW = f.W - 2 * f.side;
  const areaH = f.H - f.top - f.bottom - header;
  const cellW = (areaW - gap * (cols - 1)) / cols;
  const cellH = Math.min((areaH - gap * (rows - 1)) / rows, cellW * 1.25);
  const usedH = rows * cellH + gap * (rows - 1);
  const offsetY = areaY + Math.max(0, (areaH - usedH) / 2);
  const cells: Rect[] = [];
  for (let k = 0; k < count; k += 1) {
    const r = Math.floor(k / cols);
    const inRow = Math.min(cols, count - r * cols);
    // Centre a short last row.
    const rowOffset = ((cols - inRow) * (cellW + gap)) / 2;
    const c = k % cols;
    cells.push({
      x: Math.round(areaX + rowOffset + c * (cellW + gap)),
      y: Math.round(offsetY + r * (cellH + gap)),
      w: Math.round(cellW),
      h: Math.round(cellH),
    });
  }
  return cells;
}

/**
 * Plain numbers only: GSAP stops interpolating a clip-path when both ends carry zero-padded
 * decimals ("0.000%"), so the zoom would jump instead of animating.
 */
function insetOf(rect: Rect, f: Frame, radius: number): string {
  const pct = (v: number, total: number) =>
    `${Number(Math.max(0, (v / total) * 100).toFixed(3))}%`;
  return `inset(${pct(rect.y, f.H)} ${pct(f.W - rect.x - rect.w, f.W)} ${pct(f.H - rect.y - rect.h, f.H)} ${pct(rect.x, f.W)} round ${radius}px)`;
}

const FULL_INSET = (radius: number) => `inset(0% 0% 0% 0% round ${radius}px)`;

function titleSize(title: string, base: number, u: number): number {
  const scale = title.length > 60 ? 0.68 : title.length > 30 ? 0.83 : 1;
  return Math.round(base * scale * u);
}

// ---------------------------------------------------------------- styles

interface StyleSpec {
  font: string;
  titleBase: number;
  titleWeight: number;
  subBase: number;
  align: 'left' | 'center';
  pillRadius: string;
  ease: string;
  textDuration: number;
  textRise: number;
}

const STYLE_SPECS: Record<VideoStyle, StyleSpec> = {
  bold: {
    font: SANS,
    titleBase: 92,
    titleWeight: 800,
    subBase: 40,
    align: 'left',
    pillRadius: '999px',
    ease: 'power3.out',
    textDuration: 0.6,
    textRise: 80,
  },
  elegant: {
    font: SERIF,
    titleBase: 84,
    titleWeight: 600,
    subBase: 36,
    align: 'center',
    pillRadius: '6px',
    ease: 'power2.out',
    textDuration: 0.9,
    textRise: 30,
  },
  minimal: {
    font: SANS,
    titleBase: 70,
    titleWeight: 700,
    subBase: 34,
    align: 'left',
    pillRadius: '12px',
    ease: 'expo.out',
    textDuration: 0.7,
    textRise: 40,
  },
};

function css(
  f: Frame,
  style: VideoStyle,
  primary: string,
  accent: string,
  preview: boolean,
  palette: { bg2?: string; ink?: string } = {},
  logoCard: string | null = null,
): string {
  const s = STYLE_SPECS[style];
  const bg2 = palette.bg2 && HEX.test(palette.bg2) ? palette.bg2 : `color-mix(in srgb, ${primary} 55%, #000)`;
  const ink = palette.ink && HEX.test(palette.ink) ? palette.ink : '#fff';
  const darkInk = luminance(ink) < 0.3;
  // Text on the accent colour (badges, price pill, button) stays readable on dark accents too.
  const onAccent = luminance(accent) > 0.35 ? '#111' : '#fff';
  const px = (n: number) => `${Math.round(n * f.u)}px`;
  // The card behind the logo, or none: the logo as it is with a soft shadow so it reads on any colour.
  const logoBg = (pad: string) =>
    logoCard ? `background: ${logoCard}; padding: ${pad};` : 'filter: drop-shadow(0 2px 6px rgba(0,0,0,0.35));';
  // Portrait frames have room above the safe area for the logo / brand line.
  const tall = f.H > f.W * 1.4;
  const base = `
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { ${preview ? 'width: 100%; height: 100%; background: #000;' : `width: ${f.W}px; height: ${f.H}px; background: #111;`} overflow: hidden; }
    body { font-family: ${s.font}; color: #fff; -webkit-font-smoothing: antialiased; }
    #root { position: ${preview ? 'absolute' : 'relative'}; width: ${f.W}px; height: ${f.H}px; overflow: hidden; background: #111;
      ${preview ? 'left: 50%; top: 50%; transform: translate(-50%, -50%); transform-origin: 50% 50%;' : ''} }
    .scene { position: absolute; inset: 0; overflow: hidden; }
    .scene.card { background: linear-gradient(160deg, ${primary}, ${bg2}); color: ${ink}; }
    ${darkInk ? '.scene.card .title, .scene.card .sub, .end .title, .end .sub { text-shadow: none; }' : ''}
    .kb { position: absolute; inset: -6%; width: 112%; height: 112%; object-fit: cover; }
    .scrim { position: absolute; inset: 0; }
    .scrim.bottom { background: linear-gradient(to bottom, rgba(0,0,0,0.3) 0%, rgba(0,0,0,0) 28%, rgba(0,0,0,0) 36%, rgba(0,0,0,0.55) 60%, rgba(0,0,0,0.88) 100%); }
    .scrim.full { background: rgba(0,0,0,0.55); }
    .txt { position: absolute; left: ${f.side}px; right: ${f.side}px; display: flex; flex-direction: column; gap: ${px(22)}; }
    .txt.bottom { bottom: ${f.bottom}px; align-items: ${s.align === 'center' ? 'center' : 'flex-start'}; text-align: ${s.align}; }
    .txt.middle { top: ${f.top}px; bottom: ${f.bottom}px; justify-content: center; align-items: center; text-align: center; }
    .txt.top { top: ${f.top}px; align-items: center; text-align: center; }
    .title { font-weight: ${s.titleWeight}; line-height: 1.08; letter-spacing: ${style === 'elegant' ? '0.01em' : '-0.01em'};
      text-shadow: 0 2px 4px rgba(0,0,0,0.55), 0 4px 24px rgba(0,0,0,0.6); max-width: 100%; overflow-wrap: anywhere; }
    .sub { font-size: ${px(s.subBase)}; line-height: 1.3; opacity: 0.94; text-shadow: 0 2px 10px rgba(0,0,0,0.55); max-width: 100%; overflow-wrap: anywhere; }
    .clamp3, .clamp4, .clamp6 { display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; }
    .clamp3 { -webkit-line-clamp: 3; } .clamp4 { -webkit-line-clamp: 4; } .clamp6 { -webkit-line-clamp: 6; }
    .badge { background: ${accent}; color: ${onAccent}; font-weight: 800; font-size: ${px(30)}; padding: ${px(10)} ${px(24)};
      border-radius: ${s.pillRadius}; text-transform: uppercase; letter-spacing: 0.06em; }
    .badge.big { font-size: ${px(40)}; padding: ${px(14)} ${px(34)}; }
    .price { font-weight: 800; font-size: ${px(52)}; padding: ${px(12)} ${px(30)}; border-radius: ${s.pillRadius}; }
    .mark { font-size: ${px(220)}; line-height: 0.6; color: ${accent}; font-family: Georgia, serif; }
    .quote { font-size: ${px(58)}; line-height: 1.3; font-weight: 600; max-width: 100%; overflow-wrap: anywhere; }
    .author { font-size: ${px(38)}; opacity: 0.9; }
    .brandname { position: absolute; top: ${tall ? Math.round(f.top * 0.65) : Math.round(f.top * 0.3)}px; left: ${f.side}px; font-size: ${px(30)}; font-weight: 700;
      letter-spacing: 0.02em; opacity: 0.95; text-shadow: 0 2px 8px rgba(0,0,0,0.35); }
    .wm { position: absolute; top: ${tall ? Math.round(f.top * 0.6) : Math.round(f.top * 0.25)}px; right: ${f.side}px; max-width: ${px(220)}; max-height: ${px(tall ? 96 : 64)};
      object-fit: contain; border-radius: ${px(12)}; ${logoBg(px(8))} }
    .cell { position: absolute; overflow: hidden; border-radius: ${px(20)}; background: rgba(255,255,255,0.08); }
    .cell img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .pair { position: absolute; inset: 0; }
    .pair img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    .after { position: absolute; inset: 0; }
    .divider { position: absolute; top: 0; bottom: 0; left: 100%; width: ${px(6)}; margin-left: -${px(3)}; background: #fff;
      box-shadow: 0 0 ${px(18)} rgba(0,0,0,0.45); opacity: 0; }
    .knob { position: absolute; top: 50%; left: 50%; width: ${px(76)}; height: ${px(76)}; margin: -${px(38)} 0 0 -${px(38)};
      border-radius: 50%; background: #fff; box-shadow: 0 ${px(4)} ${px(18)} rgba(0,0,0,0.35); }
    .tag { position: absolute; bottom: ${f.bottom}px; font-size: ${px(34)}; font-weight: 800; padding: ${px(10)} ${px(26)};
      border-radius: ${s.pillRadius}; background: rgba(0,0,0,0.6); text-transform: uppercase; letter-spacing: 0.08em; }
    .tag.l { left: ${f.side}px; } .tag.r { right: ${f.side}px; background: ${accent}; color: ${onAccent}; }
    .end { background: linear-gradient(160deg, ${primary}, ${bg2}); color: ${ink}; display: flex; flex-direction: column;
      align-items: center; justify-content: center; text-align: center; gap: ${px(36)}; padding: ${f.top}px ${f.side}px ${f.bottom}px; }
    .end .logo { max-width: ${px(360)}; max-height: ${px(220)}; object-fit: contain; border-radius: ${px(18)}; ${logoBg(px(16))} }
    .cta { background: ${accent}; color: ${onAccent}; font-weight: 800; font-size: ${px(48)}; padding: ${px(22)} ${px(48)}; border-radius: ${s.pillRadius}; }
    .contact { font-size: ${px(36)}; opacity: 0.92; }`;
  const looks: Record<VideoStyle, string> = {
    bold: `
    .price { background: ${accent}; color: ${onAccent}; }`,
    elegant: `
    .title { font-style: normal; }
    .price { background: transparent; color: #fff; border: ${px(3)} solid rgba(255,255,255,0.9); font-weight: 600; }
    .badge { background: transparent; color: #fff; border: ${px(2)} solid ${accent}; font-weight: 600; letter-spacing: 0.18em; }
    .scrim.bottom { background: linear-gradient(to bottom, rgba(0,0,0,0) 30%, rgba(0,0,0,0.5) 60%, rgba(0,0,0,0.85) 100%); }
    .rule { width: ${px(120)}; height: ${px(3)}; background: ${accent}; }`,
    minimal: `
    .txt.bottom { background: rgba(255,255,255,0.96); color: #111; padding: ${px(36)} ${px(44)}; border-radius: ${px(28)}; gap: ${px(16)}; }
    .txt.bottom .title, .txt.bottom .sub { text-shadow: none; }
    .scrim.bottom { background: linear-gradient(to bottom, rgba(0,0,0,0) 60%, rgba(0,0,0,0.25) 100%); }
    .price { background: ${accent}; color: ${onAccent}; font-size: ${px(44)}; }
    .badge { font-size: ${px(26)}; }`,
  };
  return base + looks[style];
}

// ---------------------------------------------------------------- scene HTML

interface Ctx {
  f: Frame;
  style: VideoStyle;
  spec: StyleSpec;
  showPrice: boolean;
  watermark?: string;
  brandName: string;
  cta?: string;
  headline?: string;
  text?: string;
}

function textBlock(o: SceneOverlay, ctx: Ctx, onPhoto: boolean): string {
  const size = (base: number) => titleSize(o.title, base, ctx.f.u);
  const price = ctx.showPrice && o.price ? o.price : undefined;
  switch (o.layout) {
    case 'product':
    case 'caption':
      return `<div class="txt bottom">
        ${o.badge ? `<div class="badge">${e(o.badge)}</div>` : ''}
        <div class="title clamp3" style="font-size:${size(ctx.spec.titleBase)}px">${e(o.title)}</div>
        ${ctx.style === 'elegant' ? '<div class="rule"></div>' : ''}
        ${o.subtitle ? `<div class="sub clamp3">${e(o.subtitle)}</div>` : ''}
        ${price ? `<div class="price">${e(price)}</div>` : ''}
      </div>`;
    case 'quote':
      return `<div class="txt middle">
        <div class="mark">“</div>
        <div class="quote clamp6">${e(o.title)}</div>
        ${o.subtitle ? `<div class="author">— ${e(o.subtitle)}</div>` : ''}
      </div>`;
    case 'offer':
      return `<div class="txt middle">
        <div class="badge big">${e(o.badge || 'Offer')}</div>
        <div class="title clamp4" style="font-size:${size(ctx.spec.titleBase)}px">${e(o.title)}</div>
        ${o.subtitle ? `<div class="sub clamp4">${e(o.subtitle)}</div>` : ''}
        ${price ? `<div class="price">${e(price)}</div>` : ''}
      </div>`;
    default:
      // intro
      return `<div class="txt ${onPhoto ? 'bottom' : 'middle'}">
        ${o.badge ? `<div class="badge">${e(o.badge)}</div>` : ''}
        <div class="title clamp4" style="font-size:${size(ctx.spec.titleBase)}px">${e(o.title)}</div>
        ${ctx.style === 'elegant' ? '<div class="rule"></div>' : ''}
        ${o.subtitle ? `<div class="sub clamp4">${e(o.subtitle)}</div>` : ''}
      </div>`;
  }
}

function chrome(o: SceneOverlay, ctx: Ctx): string {
  if (ctx.watermark) return `<img class="wm" src="${e(ctx.watermark)}" alt="">`;
  return o.footer ? `<div class="brandname">${e(o.footer)}</div>` : '';
}

function clipAttrs(
  id: string,
  start: number,
  duration: number,
  track: number,
  z: number,
): string {
  return `id="${id}" data-start="${start}" data-duration="${duration}" data-track-index="${track}" style="z-index:${z}"`;
}

// ---------------------------------------------------------------- timeline

class Timeline {
  readonly lines: string[] = [];

  private add(
    method: 'from' | 'fromTo' | 'to' | 'set',
    target: string,
    args: unknown[],
    at: number,
  ) {
    const json = args.map((a) => JSON.stringify(a)).join(', ');
    this.lines.push(
      `tl.${method}(${JSON.stringify(target)}, ${json}, ${round3(at)});`,
    );
  }

  from(target: string, vars: Record<string, unknown>, at: number) {
    this.add('from', target, [vars], at);
  }

  fromTo(
    target: string,
    from: Record<string, unknown>,
    to: Record<string, unknown>,
    at: number,
  ) {
    this.add('fromTo', target, [from, to], at);
  }

  to(target: string, vars: Record<string, unknown>, at: number) {
    this.add('to', target, [vars], at);
  }
}

function kenBurns(
  tl: Timeline,
  target: string,
  variant: KenBurns,
  start: number,
  duration: number,
) {
  const d = { duration, ease: 'none' };
  switch (variant) {
    case 'push-in':
      tl.fromTo(
        target,
        { scale: 1, xPercent: 0 },
        { scale: 1.1, xPercent: 0, ...d },
        start,
      );
      break;
    case 'pull-out':
      tl.fromTo(
        target,
        { scale: 1.1, xPercent: 0 },
        { scale: 1, xPercent: 0, ...d },
        start,
      );
      break;
    case 'pan-left':
      tl.fromTo(
        target,
        { scale: 1.06, xPercent: 2.5 },
        { scale: 1.06, xPercent: -2.5, ...d },
        start,
      );
      break;
    default:
      tl.fromTo(
        target,
        { scale: 1.06, xPercent: -2.5 },
        { scale: 1.06, xPercent: 2.5, ...d },
        start,
      );
  }
}

function enter(
  tl: Timeline,
  id: string,
  kind: Exclude<VideoTransition, 'mix'>,
  at: number,
) {
  const d = TRANSITION_SECONDS;
  const sel = `#${id}`;
  switch (kind) {
    case 'wipe':
      tl.fromTo(
        sel,
        { clipPath: 'inset(0% 0% 0% 100%)' },
        { clipPath: 'inset(0% 0% 0% 0%)', duration: d, ease: 'power3.inOut' },
        at,
      );
      break;
    case 'slide':
      tl.fromTo(
        sel,
        { xPercent: 100 },
        { xPercent: 0, duration: d, ease: 'power3.inOut' },
        at,
      );
      break;
    case 'zoom':
      tl.fromTo(
        sel,
        { scale: 1.25, opacity: 0 },
        { scale: 1, opacity: 1, duration: d, ease: 'power2.out' },
        at,
      );
      break;
    default:
      tl.fromTo(
        sel,
        { opacity: 0 },
        { opacity: 1, duration: d, ease: 'none' },
        at,
      );
  }
}

/** Title / sub / price / badge entrances; `at` is when the scene is fully on screen. */
function textIn(
  tl: Timeline,
  id: string,
  spec: StyleSpec,
  has: Set<string>,
  at: number,
) {
  const base = { duration: spec.textDuration, ease: spec.ease };
  const step = 0.18;
  let t = at;
  const rise = (cls: string, y: number) => {
    if (!has.has(cls)) return;
    tl.from(`#${id} .${cls}`, { y, opacity: 0, ...base }, t);
    t += step;
  };
  if (has.has('badge')) {
    tl.from(
      `#${id} .badge`,
      { scale: 0.6, opacity: 0, duration: 0.45, ease: 'back.out(2)' },
      t,
    );
    t += step;
  }
  if (has.has('mark')) {
    tl.from(
      `#${id} .mark`,
      { scale: 0.4, opacity: 0, duration: 0.5, ease: 'back.out(2)' },
      t,
    );
    t += step;
  }
  rise('title', spec.textRise);
  rise('quote', spec.textRise / 2);
  if (has.has('rule')) {
    tl.from(
      `#${id} .rule`,
      { scaleX: 0, duration: 0.6, ease: 'power2.inOut' },
      t,
    );
    t += step;
  }
  rise('sub', spec.textRise / 2);
  rise('author', spec.textRise / 2);
  if (has.has('price')) {
    tl.from(
      `#${id} .price`,
      { scale: 0.4, opacity: 0, duration: 0.45, ease: 'back.out(2.2)' },
      t + 0.1,
    );
  }
}

/** Which animated parts a chunk of scene HTML contains. */
function partsIn(html: string): Set<string> {
  const parts = new Set<string>();
  for (const cls of [
    'badge',
    'mark',
    'title',
    'quote',
    'rule',
    'sub',
    'author',
    'price',
  ])
    if (new RegExp(`class="${cls}[ "]`).test(html)) parts.add(cls);
  return parts;
}

// ---------------------------------------------------------------- builder

export function buildComposition(input: CompositionInput): CompositionOutput {
  const scenes = limitScenes(input.scenes);
  if (!scenes.length) throw new Error('Nothing to put in the video');
  const style: VideoStyle = input.style ?? 'bold';
  const transition: VideoTransition = input.transition ?? 'mix';
  const f = frameFor(input.aspect);
  const spec = STYLE_SPECS[style];
  const primary = HEX.test(input.brand.primary)
    ? input.brand.primary
    : DEFAULT_PRIMARY;
  const accent = HEX.test(input.brand.accent)
    ? input.brand.accent
    : DEFAULT_ACCENT;
  const showLogo = input.showLogo !== false && Boolean(input.brand.logoSrc);
  const ctx: Ctx = {
    f,
    style,
    spec,
    showPrice: input.showPrice !== false,
    watermark: showLogo ? input.brand.logoSrc : undefined,
    brandName: input.brand.name,
    cta: input.ctaText?.trim() || undefined,
    headline: input.headline?.trim() || undefined,
    text: input.text?.trim() || undefined,
  };

  const timings = scheduleScenes(scenes);
  const total = round3(Math.max(...timings.map((t) => t.start + t.duration)));
  const tl = new Timeline();
  const assets = new Set<string>();
  if (showLogo && input.brand.logoSrc) assets.add(input.brand.logoSrc);
  const parts: string[] = [];
  const summary: CompositionSceneTiming[] = [];

  let grid: { rects: Rect[]; next: number } | null = null;

  scenes.forEach((scene, i) => {
    const id = `s${i}`;
    const kind = kindOf(scene);
    const { start, duration } = timings[i];
    const end = start + duration;
    const o = scene.overlay;
    const isOutro = o.layout === 'outro';
    const ready = i === 0 ? start + 0.2 : start + TRANSITION_SECONDS * 0.8;
    summary.push({ kind, layout: o.layout, title: o.title, start, duration });
    const attrs = clipAttrs(id, start, duration, i, i + 1);

    if (isOutro) {
      const cta = ctx.cta || o.subtitle;
      const logo =
        showLogo && input.brand.logoSrc
          ? `<img class="logo" src="${e(input.brand.logoSrc)}" alt="">`
          : '';
      parts.push(`<div class="scene clip end" ${attrs}>
        ${logo}
        <div class="title" style="font-size:${Math.min(titleSize(o.title, spec.titleBase, f.u), Math.round(84 * f.u))}px">${e(o.title)}</div>
        ${cta ? `<div class="cta">${e(cta)}</div>` : ''}
        ${o.footer ? `<div class="contact">${e(o.footer)}</div>` : ''}
      </div>`);
      if (i > 0) {
        if (transition === 'fade') enter(tl, id, 'fade', start);
        else
          tl.fromTo(
            `#${id}`,
            { clipPath: 'circle(0% at 50% 50%)' },
            {
              clipPath: 'circle(75% at 50% 50%)',
              duration: 0.7,
              ease: 'power2.inOut',
            },
            start,
          );
      }
      const at = i === 0 ? start + 0.2 : start + 0.45;
      if (logo)
        tl.from(
          `#${id} .logo`,
          { scale: 0.5, opacity: 0, duration: 0.5, ease: 'back.out(2)' },
          at,
        );
      tl.from(
        `#${id} .title`,
        {
          y: spec.textRise * 0.75,
          opacity: 0,
          duration: spec.textDuration,
          ease: spec.ease,
        },
        at + 0.15,
      );
      if (cta)
        tl.from(
          `#${id} .cta`,
          { scale: 0.5, opacity: 0, duration: 0.5, ease: 'back.out(2)' },
          at + 0.45,
        );
      if (o.footer)
        tl.from(
          `#${id} .contact`,
          { opacity: 0, y: 20, duration: 0.5, ease: 'power2.out' },
          at + 0.7,
        );
      return;
    }

    if (kind === 'grid') {
      const images = (scene.images || []).slice(0, 6);
      const rects = gridCells(images.length, f);
      grid = { rects, next: 0 };
      images.forEach((src) => assets.add(src));
      const title = o.title || ctx.headline || ctx.brandName;
      const sub = o.subtitle || ctx.text;
      const header = `<div class="txt top">
          <div class="title clamp2" style="font-size:${titleSize(title, spec.titleBase * 0.8, f.u)}px">${e(title)}</div>
          ${sub ? `<div class="sub clamp2">${e(sub)}</div>` : ''}
        </div>`;
      const cells = rects
        .map(
          (r, k) =>
            `<div class="cell" id="${id}c${k}" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px"><img src="${e(images[k])}" alt=""></div>`,
        )
        .join('');
      parts.push(
        `<div class="scene clip card" ${attrs}>${header}${cells}${chrome(o, ctx)}</div>`,
      );
      if (i > 0) enter(tl, id, transitionFor(transition, i), start);
      tl.from(
        `#${id} .txt .title`,
        {
          y: spec.textRise / 2,
          opacity: 0,
          duration: spec.textDuration,
          ease: spec.ease,
        },
        ready,
      );
      if (sub)
        tl.from(
          `#${id} .txt .sub`,
          {
            y: spec.textRise / 3,
            opacity: 0,
            duration: spec.textDuration,
            ease: spec.ease,
          },
          ready + 0.15,
        );
      rects.forEach((_, k) => {
        tl.from(
          `#${id}c${k}`,
          { scale: 0.8, opacity: 0, duration: 0.5, ease: 'back.out(1.6)' },
          ready + 0.3 + k * 0.12,
        );
      });
      return;
    }

    if (kind === 'compare') {
      const [before, after] = scene.images || [];
      if (before) assets.add(before);
      if (after) assets.add(after);
      const title = o.title || ctx.headline;
      const sub = o.subtitle || ctx.text;
      parts.push(`<div class="scene clip" ${attrs}>
        <div class="pair">
          ${before ? `<img class="before" src="${e(before)}" alt="">` : ''}
          ${after ? `<div class="after"><img src="${e(after)}" alt=""></div>` : ''}
          <div class="divider"><div class="knob"></div></div>
        </div>
        <div class="scrim full" style="background:linear-gradient(to bottom, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0) 32%, rgba(0,0,0,0) 70%, rgba(0,0,0,0.45) 100%)"></div>
        ${
          title || sub
            ? `<div class="txt top">
          ${title ? `<div class="title clamp2" style="font-size:${titleSize(title, spec.titleBase * 0.8, f.u)}px">${e(title)}</div>` : ''}
          ${sub ? `<div class="sub clamp2">${e(sub)}</div>` : ''}
        </div>`
            : ''
        }
        <div class="tag l">Before</div><div class="tag r">After</div>
        ${chrome(o, ctx)}
      </div>`);
      if (i > 0) enter(tl, id, transitionFor(transition, i), start);
      tl.fromTo(
        `#${id} .pair`,
        { scale: 1 },
        { scale: 1.05, duration, ease: 'none' },
        start,
      );
      if (title)
        tl.from(
          `#${id} .txt .title`,
          {
            y: spec.textRise / 2,
            opacity: 0,
            duration: spec.textDuration,
            ease: spec.ease,
          },
          ready,
        );
      if (sub)
        tl.from(
          `#${id} .txt .sub`,
          {
            y: spec.textRise / 3,
            opacity: 0,
            duration: spec.textDuration,
            ease: spec.ease,
          },
          ready + 0.15,
        );
      tl.from(
        `#${id} .tag.l`,
        { x: -40, opacity: 0, duration: 0.45, ease: 'power3.out' },
        ready + 0.2,
      );
      // Slider: halfway, hold, then all the way.
      const sweep = Math.max(0.7, (duration - 1.6) / 2.5);
      const s1 = ready + 0.5;
      const s2 = s1 + sweep + 0.6;
      if (after) {
        tl.fromTo(
          `#${id} .after`,
          { clipPath: 'inset(0% 0% 0% 100%)' },
          {
            clipPath: 'inset(0% 0% 0% 50%)',
            duration: sweep,
            ease: 'power2.inOut',
          },
          s1,
        );
        tl.to(
          `#${id} .after`,
          {
            clipPath: 'inset(0% 0% 0% 0%)',
            duration: sweep,
            ease: 'power2.inOut',
          },
          s2,
        );
      }
      tl.fromTo(
        `#${id} .divider`,
        { left: '100%' },
        { left: '50%', duration: sweep, ease: 'power2.inOut' },
        s1,
      );
      // Shown only while it moves; the knob ends past the left edge.
      tl.to(`#${id} .divider`, { opacity: 1, duration: 0.2, ease: 'none' }, s1 - 0.1);
      tl.to(
        `#${id} .divider`,
        { left: '-8%', duration: sweep, ease: 'power2.inOut' },
        s2,
      );
      tl.from(
        `#${id} .tag.r`,
        { x: 40, opacity: 0, duration: 0.45, ease: 'power3.out' },
        s1 + 0.2,
      );
      // Once the after photo fills the frame, the slider and the Before tag have nothing left to point at.
      for (const sel of [`#${id} .divider`, `#${id} .tag.l`])
        tl.to(sel, { opacity: 0, duration: 0.3, ease: 'power1.out' }, s2 + sweep * 0.8);
      return;
    }

    // photo, cell or card
    const image = kind === 'card' ? undefined : scene.image;
    if (image) assets.add(image);
    const onPhoto = Boolean(image);
    const block = textBlock(o, ctx, onPhoto);
    const scrim = !onPhoto
      ? ''
      : ['quote', 'offer'].includes(o.layout) ||
          (o.layout === 'intro' && style !== 'minimal')
        ? '<div class="scrim full"></div>'
        : '<div class="scrim bottom"></div>';
    // Cards use the brand gradient; another colour (e.g. dark for a product without a photo) wins.
    const bg =
      !onPhoto &&
      scene.backgroundColor &&
      HEX.test(scene.backgroundColor) &&
      scene.backgroundColor.toLowerCase() !== primary.toLowerCase()
        ? ` style="background:${scene.backgroundColor}"`
        : '';
    const classes = `scene clip${onPhoto ? '' : ' card'}`;
    parts.push(`<div class="${classes}" ${attrs}>
      ${image ? `<img class="kb" src="${e(image)}" alt="">` : bg ? `<div class="scrim"${bg}></div>` : ''}
      ${scrim}
      ${block}
      ${chrome(o, ctx)}
    </div>`);

    if (image)
      kenBurns(
        tl,
        `#${id} .kb`,
        kenBurnsFor(i, input.template),
        start,
        duration,
      );

    const cellRect =
      kind === 'cell' && grid
        ? grid.rects[grid.next % grid.rects.length]
        : undefined;
    if (kind === 'cell' && grid) grid.next += 1;
    const radius = Math.round(20 * f.u);
    if (cellRect) {
      tl.fromTo(
        `#${id}`,
        { clipPath: insetOf(cellRect, f, radius) },
        {
          clipPath: FULL_INSET(0),
          duration: CELL_ZOOM_SECONDS,
          ease: 'power3.inOut',
        },
        start,
      );
      const next = scenes[i + 1];
      if (next && kindOf(next) === 'cell') {
        // Back into its cell, so the next product zooms out of the grid.
        tl.to(
          `#${id} .txt`,
          { opacity: 0, duration: 0.3, ease: 'none' },
          end - CELL_ZOOM_SECONDS - 0.3,
        );
        tl.lines.push(
          `tl.fromTo(${JSON.stringify(`#${id}`)}, ${JSON.stringify({ clipPath: FULL_INSET(0) })}, ${JSON.stringify({ clipPath: insetOf(cellRect, f, radius), duration: CELL_ZOOM_SECONDS, ease: 'power3.inOut', immediateRender: false })}, ${round3(end - CELL_ZOOM_SECONDS)});`,
        );
      }
      textIn(tl, id, spec, partsIn(block), start + CELL_ZOOM_SECONDS * 0.8);
      return;
    }

    if (i > 0) enter(tl, id, transitionFor(transition, i), start);
    textIn(tl, id, spec, partsIn(block), ready);
  });

  const gsapTag =
    'src' in input.gsap
      ? `<script src="${e(input.gsap.src)}"></script>`
      : `<script>${input.gsap.inline.replace(/<\/script/gi, '<\\/script')}</script>`;

  const timeline = `<script>
  window.__timelines = window.__timelines || {};
  (function () {
    var tl = gsap.timeline({ paused: true });
    ${tl.lines.join('\n    ')}
    window.__timelines["main"] = tl;
    tl.seek(0);
  })();
</script>`;

  const player = input.preview
    ? `<script>
  (function () {
    var W = ${f.W}, H = ${f.H}, D = ${total};
    var root = document.getElementById('root');
    var tl = window.__timelines.main;
    var clips = Array.prototype.slice.call(document.querySelectorAll('.clip'));
    function fit() {
      var s = Math.min(window.innerWidth / W, window.innerHeight / H);
      root.style.transform = 'translate(-50%, -50%) scale(' + s + ')';
    }
    window.addEventListener('resize', fit);
    fit();
    var t0 = null;
    function frame(now) {
      if (t0 === null) t0 = now;
      var t = ((now - t0) / 1000) % D;
      tl.seek(t, false);
      for (var i = 0; i < clips.length; i++) {
        var c = clips[i];
        var s = Number(c.getAttribute('data-start'));
        var d = Number(c.getAttribute('data-duration'));
        c.style.visibility = t >= s && t < s + d ? 'visible' : 'hidden';
      }
      window.requestAnimationFrame(frame);
    }
    window.requestAnimationFrame(frame);
  })();
</script>`
    : '';

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
${input.preview ? '<meta name="viewport" content="width=device-width, initial-scale=1" />' : `<meta name="viewport" content="width=${f.W}, height=${f.H}" />`}
<style>${css(f, style, primary, accent, Boolean(input.preview), input.palette, input.brand.logoCard ?? null)}
  .clamp2 { display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; -webkit-line-clamp: 2; }
</style>
${gsapTag}
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${f.W}" data-height="${f.H}">
${parts.join('\n')}
</div>
${timeline}
${player}
</body>
</html>`;

  return {
    html,
    assets: [...assets],
    durationSeconds: total,
    width: f.W,
    height: f.H,
    scenes: summary,
  };
}
