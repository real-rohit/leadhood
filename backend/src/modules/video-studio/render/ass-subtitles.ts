import type { Aspect, CaptionWord, TimelineOverlay } from './timeline.types.js';

/**
 * ASS subtitle script for burned-in captions (word by word, the spoken word highlighted) and
 * the text overlays (lower third, CTA end card text, free text). libass scales the script from
 * PlayResX/Y to the real frame, so the 480p preview and the 1080p final look the same.
 */

export const CAPTION_STYLE_IDS = [
  'bold_pop',
  'clean_box',
  'minimal',
  'neon',
] as const;
export type CaptionStyleId = (typeof CAPTION_STYLE_IDS)[number];

export interface CaptionStyle {
  id: CaptionStyleId;
  label: string;
  /** Font size as a share of the frame's short side. */
  size: number;
  bold: boolean;
  uppercase: boolean;
  text: string; // #RRGGBB
  highlight: string; // #RRGGBB
  outline: string;
  outlineWidth: number;
  shadow: number;
  /** Opaque box behind the line (BorderStyle 3) with this colour + alpha (0 = solid, 255 = clear). */
  box?: { color: string; alpha: number };
  /** Highlighted word grows to this percent. */
  highlightScale: number;
  /** Glow (\blur) on the outline. */
  blur: number;
  maxWords: number;
  maxChars: number;
}

export const CAPTION_STYLES: Record<CaptionStyleId, CaptionStyle> = {
  bold_pop: {
    id: 'bold_pop',
    label: 'Bold Pop',
    size: 0.078,
    bold: true,
    uppercase: true,
    text: '#FFFFFF',
    highlight: '#FFD60A',
    outline: '#000000',
    outlineWidth: 6,
    shadow: 0,
    highlightScale: 112,
    blur: 0,
    maxWords: 3,
    maxChars: 22,
  },
  clean_box: {
    id: 'clean_box',
    label: 'Clean Box',
    size: 0.052,
    bold: true,
    uppercase: false,
    text: '#FFFFFF',
    highlight: '#4ADE80',
    outline: '#000000',
    outlineWidth: 10,
    shadow: 0,
    box: { color: '#000000', alpha: 0x60 },
    highlightScale: 100,
    blur: 0,
    maxWords: 5,
    maxChars: 30,
  },
  minimal: {
    id: 'minimal',
    label: 'Minimal',
    size: 0.046,
    bold: false,
    uppercase: false,
    text: '#FFFFFF',
    highlight: '#60A5FA',
    outline: '#000000',
    outlineWidth: 2,
    shadow: 2,
    highlightScale: 100,
    blur: 0,
    maxWords: 6,
    maxChars: 36,
  },
  neon: {
    id: 'neon',
    label: 'Neon',
    size: 0.072,
    bold: true,
    uppercase: true,
    text: '#FFFFFF',
    highlight: '#FF2D95',
    outline: '#7C3AED',
    outlineWidth: 5,
    shadow: 0,
    highlightScale: 108,
    blur: 3,
    maxWords: 3,
    maxChars: 22,
  },
};

export function resolveCaptionStyle(
  id: string | undefined | null,
): CaptionStyle {
  const key = String(id ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return (
    (CAPTION_STYLES as Record<string, CaptionStyle>)[key] ??
    CAPTION_STYLES.bold_pop
  );
}

export const DEFAULT_FONT = process.env.VIDEO_STUDIO_FONT || 'Noto Sans';

/** '#RRGGBB' (or 'RRGGBB') + alpha 0–255 → ASS '&HAABBGGRR'. Bad input → white. */
export function assColor(hex: string | undefined, alpha = 0): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  const rgb = m ? m[1] : 'FFFFFF';
  const [r, g, b] = [rgb.slice(0, 2), rgb.slice(2, 4), rgb.slice(4, 6)];
  const a = Math.max(0, Math.min(255, Math.round(alpha)))
    .toString(16)
    .padStart(2, '0');
  return `&H${a}${b}${g}${r}`.toUpperCase();
}

/** ms → ASS time H:MM:SS.cc */
export function assTime(msValue: number): string {
  const cs = Math.max(0, Math.round(msValue / 10));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

/** Text safe inside an ASS Dialogue line: no override blocks, no hard breaks except \N. */
export function assEscape(text: string): string {
  return String(text ?? '')
    .replace(/\\/g, '⧵')
    .replace(/[{}]/g, (c) => (c === '{' ? '(' : ')'))
    .replace(/\r?\n/g, '\\N')
    .split('')
    .map((c) => (c.charCodeAt(0) < 0x20 ? ' ' : c))
    .join('');
}

/** Reference canvas for the script = the final 1080p size. */
export function playRes(aspect: Aspect): { w: number; h: number } {
  if (aspect === '9:16') return { w: 1080, h: 1920 };
  if (aspect === '1:1') return { w: 1080, h: 1080 };
  return { w: 1920, h: 1080 };
}

export interface CaptionPage {
  words: CaptionWord[];
  startMs: number;
  endMs: number;
}

const PAGE_GAP_MS = 700;

/** Groups words into short on-screen lines ("pages"). */
export function pageWords(
  words: CaptionWord[],
  style: CaptionStyle,
): CaptionPage[] {
  const clean = words
    .filter((w) => w.text.trim())
    .map((w) => ({ ...w, text: w.text.trim() }))
    .sort((a, b) => a.startMs - b.startMs);
  const pages: CaptionPage[] = [];
  let cur: CaptionWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    pages.push({
      words: cur,
      startMs: cur[0].startMs,
      endMs: Math.max(...cur.map((w) => w.endMs)),
    });
    cur = [];
  };
  for (const w of clean) {
    const prev = cur[cur.length - 1];
    const chars =
      cur.reduce((n, x) => n + x.text.length + 1, 0) + w.text.length;
    if (
      prev &&
      (cur.length >= style.maxWords ||
        chars > style.maxChars ||
        w.startMs - prev.endMs > PAGE_GAP_MS ||
        /[.?!।]$/.test(prev.text))
    )
      flush();
    cur.push(w);
  }
  flush();
  return pages;
}

interface Dialogue {
  layer: number;
  startMs: number;
  endMs: number;
  style: string;
  text: string;
}

function dialogueLine(d: Dialogue): string {
  return `Dialogue: ${d.layer},${assTime(d.startMs)},${assTime(d.endMs)},${d.style},,0,0,0,,${d.text}`;
}

/** Caption vertical centre, as a share of the frame height, per aspect. */
const CAPTION_Y: Record<Aspect, number> = {
  '9:16': 0.7,
  '1:1': 0.8,
  '16:9': 0.84,
};

function captionDialogues(
  words: CaptionWord[],
  style: CaptionStyle,
  aspect: Aspect,
  totalMs: number,
): Dialogue[] {
  const { w, h } = playRes(aspect);
  const x = Math.round(w / 2);
  const y = Math.round(h * CAPTION_Y[aspect]);
  const pages = pageWords(words, style).filter((p) => p.startMs < totalMs);
  const out: Dialogue[] = [];
  const hl = assColor(style.highlight);
  const base = assColor(style.text);
  pages.forEach((page, pi) => {
    const nextStart = pages[pi + 1]?.startMs ?? Infinity;
    // Hold the last word a little so the line doesn't blink off, but never over the next line.
    const pageEnd = Math.min(page.endMs + 250, nextStart, totalMs);
    page.words.forEach((word, wi) => {
      const start = wi === 0 ? page.startMs : word.startMs;
      const end =
        wi + 1 < page.words.length ? page.words[wi + 1].startMs : pageEnd;
      if (end <= start) return;
      const text = page.words
        .map((pw, i) => {
          const t = assEscape(
            style.uppercase ? pw.text.toUpperCase() : pw.text,
          );
          if (i !== wi) return t;
          const scale =
            style.highlightScale !== 100
              ? `\\fscx${style.highlightScale}\\fscy${style.highlightScale}`
              : '';
          return `{\\c${hl}${scale}}${t}{\\c${base}\\fscx100\\fscy100}`;
        })
        .join(' ');
      out.push({
        layer: 1,
        startMs: start,
        endMs: Math.min(end, totalMs),
        style: 'Caption',
        text: `{\\an5\\pos(${x},${y})}${text}`,
      });
    });
  });
  return out;
}

const str = (v: unknown, max = 200): string =>
  typeof v === 'string'
    ? v.trim().slice(0, max)
    : typeof v === 'number'
      ? String(v)
      : '';
const num = (v: unknown, fallback: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.max(min, Math.min(max, v))
    : fallback;
const hex = (v: unknown, fallback: string): string =>
  typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v.trim())
    ? v.trim()
    : fallback;

/** Clamp an overlay to the timeline. Returns null when it falls outside. */
export function clipWindow(atMs: number, durMs: number, totalMs: number) {
  const start = Math.max(0, atMs);
  const end = Math.min(totalMs, atMs + durMs);
  return end > start ? { start, end } : null;
}

function overlayDialogues(
  overlays: TimelineOverlay[],
  aspect: Aspect,
  totalMs: number,
): Dialogue[] {
  const { w, h } = playRes(aspect);
  const short = Math.min(w, h);
  const margin = Math.round(short * 0.06);
  const out: Dialogue[] = [];
  for (const o of overlays) {
    const win = clipWindow(o.atMs, o.durMs, totalMs);
    if (!win) continue;
    const p = o.props ?? {};
    if (o.kind === 'lower_third') {
      const title = str(p.title ?? p.name ?? p.text);
      const subtitle = str(p.subtitle ?? p.role);
      if (!title && !subtitle) continue;
      const y = Math.round(
        h * num(p.y, aspect === '9:16' ? 0.84 : 0.7, 0.05, 0.98),
      );
      const accent = assColor(hex(p.accentColor ?? p.color, '#2563EB'));
      const fs = Math.round(short * 0.05);
      const sub = Math.round(short * 0.034);
      const move = (yy: number) =>
        `\\an1\\move(${margin - 60},${yy},${margin},${yy},0,300)\\fad(250,250)`;
      if (title)
        out.push({
          layer: 2,
          ...span(win),
          style: 'LowerTitle',
          text: `{${move(subtitle ? y - Math.round(sub * 1.6) : y)}\\3c${accent}\\4c${accent}\\fs${fs}}${assEscape(title)}`,
        });
      if (subtitle)
        out.push({
          layer: 2,
          ...span(win),
          style: 'LowerSub',
          text: `{${move(y)}\\fs${sub}}${assEscape(subtitle)}`,
        });
    } else if (o.kind === 'text') {
      const text = str(p.text, 300);
      if (!text) continue;
      const pos = str(p.position) || 'top';
      const y = Math.round(
        h *
          num(
            p.y,
            pos === 'center' ? 0.5 : pos === 'bottom' ? 0.88 : 0.12,
            0.03,
            0.97,
          ),
      );
      const sizeKey = str(p.size) || 'm';
      const fs = Math.round(
        short * ({ s: 0.04, m: 0.055, l: 0.075 }[sizeKey] ?? 0.055),
      );
      const color = assColor(hex(p.color, '#FFFFFF'));
      out.push({
        layer: 2,
        ...span(win),
        style: 'Text',
        text: `{\\an5\\pos(${Math.round(w * num(p.x, 0.5, 0.03, 0.97))},${y})\\fad(200,200)\\fs${fs}\\c${color}}${assEscape(text)}`,
      });
    } else if (o.kind === 'shape') {
      const d = shapeDialogue(p, w, h);
      if (d) out.push({ layer: 2, ...span(win), style: 'Text', text: d });
    } else if (o.kind === 'cta') {
      const title = str(p.title ?? p.headline ?? p.text);
      const subtitle = str(p.subtitle ?? p.phone ?? p.website);
      const button = str(p.button ?? p.buttonText, 60);
      const accent = assColor(hex(p.accentColor ?? p.color, '#2563EB'));
      const cx = Math.round(w / 2);
      if (title)
        out.push({
          layer: 3,
          ...span(win),
          style: 'CtaTitle',
          text: `{\\an5\\pos(${cx},${Math.round(h * 0.42)})\\fad(300,0)\\fs${Math.round(short * 0.085)}}${assEscape(title)}`,
        });
      if (subtitle)
        out.push({
          layer: 3,
          ...span(win),
          style: 'CtaSub',
          text: `{\\an5\\pos(${cx},${Math.round(h * 0.52)})\\fad(450,0)\\fs${Math.round(short * 0.045)}}${assEscape(subtitle)}`,
        });
      if (button)
        out.push({
          layer: 3,
          ...span(win),
          style: 'CtaButton',
          text: `{\\an5\\pos(${cx},${Math.round(h * 0.64)})\\fad(600,0)\\fs${Math.round(short * 0.05)}\\3c${accent}\\4c${accent}}${assEscape(button)}`,
        });
    }
  }
  return out;
}

/** ASS vector path of a shape in a w×h box (top-left at 0,0). */
export function shapePath(shape: string, bw: number, bh: number): string {
  const f = (n: number) => String(Math.round(n));
  if (shape === 'circle') {
    const k = 0.5523;
    const rx = bw / 2;
    const ry = bh / 2;
    const cx = rx;
    const cy = ry;
    return [
      `m ${f(cx)} ${f(cy - ry)}`,
      `b ${f(cx + k * rx)} ${f(cy - ry)} ${f(cx + rx)} ${f(cy - k * ry)} ${f(cx + rx)} ${f(cy)}`,
      `b ${f(cx + rx)} ${f(cy + k * ry)} ${f(cx + k * rx)} ${f(cy + ry)} ${f(cx)} ${f(cy + ry)}`,
      `b ${f(cx - k * rx)} ${f(cy + ry)} ${f(cx - rx)} ${f(cy + k * ry)} ${f(cx - rx)} ${f(cy)}`,
      `b ${f(cx - rx)} ${f(cy - k * ry)} ${f(cx - k * rx)} ${f(cy - ry)} ${f(cx)} ${f(cy - ry)}`,
    ].join(' ');
  }
  if (shape === 'rounded') {
    const r = Math.min(bw, bh) * 0.18;
    const k = r * 0.448;
    return [
      `m ${f(r)} 0 l ${f(bw - r)} 0`,
      `b ${f(bw - k)} 0 ${f(bw)} ${f(k)} ${f(bw)} ${f(r)}`,
      `l ${f(bw)} ${f(bh - r)}`,
      `b ${f(bw)} ${f(bh - k)} ${f(bw - k)} ${f(bh)} ${f(bw - r)} ${f(bh)}`,
      `l ${f(r)} ${f(bh)}`,
      `b ${f(k)} ${f(bh)} 0 ${f(bh - k)} 0 ${f(bh - r)}`,
      `l 0 ${f(r)}`,
      `b 0 ${f(k)} ${f(k)} 0 ${f(r)} 0`,
    ].join(' ');
  }
  if (shape === 'arrow') {
    // Pointing right: shaft 40% of the height, head the last 35% of the width.
    const head = bw * 0.35;
    const t = bh * 0.2;
    const mid = bh / 2;
    return `m 0 ${f(mid - t)} l ${f(bw - head)} ${f(mid - t)} l ${f(bw - head)} 0 l ${f(bw)} ${f(mid)} l ${f(bw - head)} ${f(bh)} l ${f(bw - head)} ${f(mid + t)} l 0 ${f(mid + t)}`;
  }
  if (shape === 'line') {
    return `m 0 0 l ${f(bw)} 0 l ${f(bw)} ${f(bh)} l 0 ${f(bh)}`;
  }
  return `m 0 0 l ${f(bw)} 0 l ${f(bw)} ${f(bh)} l 0 ${f(bh)}`;
}

/**
 * A shape overlay as one ASS drawing line: props {shape, x, y, w, h (shares, x/y = top-left),
 * color, opacity 0..1, rotation (degrees), filled (default true), stroke (outline width share)}.
 */
export function shapeDialogue(
  p: Record<string, unknown>,
  w: number,
  h: number,
): string | null {
  const shape = str(p.shape) || 'rect';
  const bx = w * num(p.x, 0.1, 0, 1);
  const by = h * num(p.y, 0.1, 0, 1);
  const bw = Math.max(2, w * num(p.w, 0.3, 0.005, 1));
  const bh =
    shape === 'line'
      ? Math.max(2, h * num(p.h, 0.006, 0.001, 0.05))
      : Math.max(
          2,
          h * num(p.h, shape === 'circle' ? (0.3 * w) / h : 0.12, 0.005, 1),
        );
  const color = assColor(hex(p.color, '#FFD60A'));
  const alpha = Math.round((1 - num(p.opacity, 1, 0, 1)) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  const rot = num(p.rotation, 0, -360, 360);
  const filled = p.filled !== false || shape === 'line' || shape === 'arrow';
  const stroke = Math.max(
    2,
    Math.round(Math.min(w, h) * num(p.stroke, 0.008, 0.001, 0.05)),
  );
  const style = filled
    ? `\\1c${color}\\1a&H${alpha}&\\bord0\\shad0`
    : `\\1a&HFF&\\3c${color}\\3a&H${alpha}&\\bord${stroke}\\shad0`;
  const org = `\\org(${Math.round(bx + bw / 2)},${Math.round(by + bh / 2)})`;
  return `{\\an7\\pos(${Math.round(bx)},${Math.round(by)})${org}\\frz${Math.round(-rot)}${style}\\fad(150,150)\\p1}${shapePath(shape, bw, bh)}{\\p0}`;
}

const span = (win: { start: number; end: number }) => ({
  startMs: win.start,
  endMs: win.end,
});

export interface AssInput {
  aspect: Aspect;
  totalMs: number;
  captions?: { styleId: string; words: CaptionWord[] };
  overlays: TimelineOverlay[];
  font?: string;
}

/** Full .ass script, or null when there is nothing to draw. */
export function buildAss(input: AssInput): string | null {
  const { aspect, totalMs } = input;
  const font = (input.font || DEFAULT_FONT).replace(/,/g, ' ');
  const style = resolveCaptionStyle(input.captions?.styleId);
  const events = [
    ...(input.captions?.words?.length
      ? captionDialogues(input.captions.words, style, aspect, totalMs)
      : []),
    ...overlayDialogues(input.overlays, aspect, totalMs),
  ];
  if (!events.length) return null;
  const { w, h } = playRes(aspect);
  const short = Math.min(w, h);
  const capSize = Math.round(short * style.size);
  const box = style.box;
  const captionStyle = [
    'Caption',
    font,
    capSize,
    assColor(style.text),
    assColor(style.highlight),
    box ? assColor(box.color, box.alpha) : assColor(style.outline),
    box ? assColor(box.color, box.alpha) : assColor('#000000', 0x80),
    style.bold ? -1 : 0,
    0,
    0,
    0,
    100,
    100,
    0,
    0,
    box ? 3 : 1,
    style.outlineWidth,
    style.shadow,
    5,
    40,
    40,
    40,
    1,
  ].join(',');
  // Lower-third / CTA button boxes use BorderStyle 3: OutlineColour paints the box.
  const styleLine = (
    name: string,
    size: number,
    bold: boolean,
    primary: string,
    outline: string,
    borderStyle: number,
    outlineWidth: number,
    shadow: number,
    align: number,
  ) =>
    `Style: ${name},${font},${size},${primary},${primary},${outline},${outline},${bold ? -1 : 0},0,0,0,100,100,0,0,${borderStyle},${outlineWidth},${shadow},${align},40,40,40,1`;
  const blurTag = style.blur ? `{\\blur${style.blur}}` : '';
  const lines = [
    '[Script Info]',
    '; Leadhood Video Studio',
    'ScriptType: v4.00+',
    `PlayResX: ${w}`,
    `PlayResY: ${h}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: ${captionStyle}`,
    styleLine(
      'LowerTitle',
      Math.round(short * 0.05),
      true,
      assColor('#FFFFFF'),
      assColor('#2563EB'),
      3,
      14,
      0,
      1,
    ),
    styleLine(
      'LowerSub',
      Math.round(short * 0.034),
      false,
      assColor('#111827'),
      assColor('#FFFFFF'),
      3,
      10,
      0,
      1,
    ),
    styleLine(
      'Text',
      Math.round(short * 0.055),
      true,
      assColor('#FFFFFF'),
      assColor('#000000'),
      1,
      4,
      2,
      5,
    ),
    styleLine(
      'CtaTitle',
      Math.round(short * 0.085),
      true,
      assColor('#FFFFFF'),
      assColor('#000000'),
      1,
      3,
      2,
      5,
    ),
    styleLine(
      'CtaSub',
      Math.round(short * 0.045),
      false,
      assColor('#E5E7EB'),
      assColor('#000000'),
      1,
      2,
      1,
      5,
    ),
    styleLine(
      'CtaButton',
      Math.round(short * 0.05),
      true,
      assColor('#FFFFFF'),
      assColor('#2563EB'),
      3,
      22,
      0,
      5,
    ),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events
      .sort((a, b) => a.startMs - b.startMs || a.layer - b.layer)
      .map((d) =>
        dialogueLine(
          d.style === 'Caption' && blurTag
            ? { ...d, text: blurTag + d.text }
            : d,
        ),
      ),
  ];
  return lines.join('\n') + '\n';
}
