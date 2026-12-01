/**
 * resolveCaptionSpec: Timeline v1 (captions + overlays) → a fully resolved, pure description of
 * every caption page, line, word, overlay, zoom cue and sound cue. The DOM runtime only draws
 * what this returns; the render adapter also reads `zoomCues` / `sfxCues` for ffmpeg.
 */
import { fontFor } from './fonts';
import { emojiFor, emphasisMask } from './keywords';
import { anchorY, breakLines, frameSize, groupWords, normalizeWords, safeAreaFor, wordWidthEm } from './layout';
import { resolvePalette, safeColor } from './palette';
import { getPreset, presetIdFor } from './styles';
import type {
  CaptionOptions,
  CaptionTimelineInput,
  OverlayKind,
  PolishToggles,
  ResolvedCaptionSpec,
  ResolvedOverlay,
  ResolvedPage,
  ResolvedWord,
  SfxCue,
  TimelineOverlay,
  ZoomCue,
} from './types';

const clamp = (n: unknown, lo: number, hi: number, dflt: number) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;

const OVERLAY_KINDS: OverlayKind[] = ['logo', 'lower_third', 'cta', 'text'];

/** Page stays up until the next one when the gap is shorter than this (no flicker). */
const HOLD_GAP_MS = 350;
/** A page lingers this long after its last word when nothing follows. */
const LINGER_MS = 450;
/** Punch-in zooms at least this far apart. */
const ZOOM_COOLDOWN_MS = 1400;
const POP_COOLDOWN_MS = 900;

export interface ResolveOverrides {
  width?: number;
  height?: number;
}

export function resolvePolish(p: PolishToggles | undefined): Required<PolishToggles> {
  return {
    punchIn: p?.punchIn !== false,
    lowerThirds: p?.lowerThirds !== false,
    ctaCard: p?.ctaCard !== false,
    sfx: p?.sfx === true,
  };
}

export function resolveCaptionSpec(input: CaptionTimelineInput, size: ResolveOverrides = {}): ResolvedCaptionSpec {
  const base = frameSize(input?.aspect ?? '9:16');
  const width = Math.round(clamp(size.width, 64, 4096, base.width));
  const height = Math.round(clamp(size.height, 64, 4096, base.height));
  const fps = Math.round(clamp(input?.fps, 12, 60, 30));
  const track = input?.captions;
  const opts: CaptionOptions = (track?.options && typeof track.options === 'object' ? track.options : {}) as CaptionOptions;
  const presetId = presetIdFor(track?.styleId);
  const preset = getPreset(presetId);
  const font = fontFor(opts.font, preset.font);
  const unit = Math.min(width, height) / 1080;
  const sizeMul = clamp(opts.size, 0.6, 1.6, 1);
  const fontPx = Math.round(preset.fontSize * unit * sizeMul);
  const position = opts.position === 'top' || opts.position === 'middle' || opts.position === 'bottom' ? opts.position : preset.position;
  const safe = safeAreaFor(width, height);
  const speed = clamp(opts.speed, 0.5, 2, 1);
  const strokePx = Math.round(preset.stroke * unit * clamp(opts.stroke, 0, 2, 1) * sizeMul * 10) / 10;
  const shadow = typeof opts.shadow === 'boolean' ? opts.shadow : preset.shadow;
  const uppercase = typeof opts.uppercase === 'boolean' ? opts.uppercase : preset.uppercase;
  const maxWords = Math.round(clamp(opts.maxWords, 1, 12, preset.maxWords));
  const maxLines = Math.round(clamp(opts.maxLines, 1, 3, preset.maxLines));
  const brandColors = { primary: input?.brand?.primary, accent: input?.brand?.accent };
  const palette = resolvePalette(
    { primary: brandColors.primary, accent: brandColors.accent },
    preset.colors,
    opts.colors,
  );
  const polish = resolvePolish(opts.polish);

  // ---- words → pages → lines
  const words = normalizeWords(track?.words);
  const mask = emphasisMask(words, Array.isArray(track?.keywords) ? track!.keywords : [], opts.autoEmphasis !== false);
  const rich: ResolvedWord[] = words.map((w, i) => ({
    text: uppercase ? w.text.toLocaleUpperCase() : w.text,
    startMs: w.startMs,
    endMs: w.endMs,
    emphasis: mask[i],
    ...(preset.emoji && mask[i] ? withEmoji(w.text) : {}),
  }));

  const avg = (uppercase ? font.capsWidth : font.avgWidth) + preset.tracking;
  const availPx = width - safe.left - safe.right;
  // Box presets need their padding inside the safe area.
  const padPx = preset.box ? fontPx * 0.9 : strokePx * 2;
  const maxLineEm = Math.max(2, (availPx - padPx) / fontPx);
  const spaceEm = 0.32;
  const groups = groupWords(rich, { maxWords, maxPageEm: maxLineEm * maxLines * 0.92, avgWidth: avg });

  const pages: ResolvedPage[] = groups.map((g) => {
    const widths = g.map((w) => wordWidthEm(w.text, avg));
    const runs = breakLines(widths, maxLines, maxLineEm, spaceEm);
    const widest = Math.max(...runs.map((r) => r.reduce((s, i, k) => s + widths[i] + (k ? spaceEm : 0), 0)));
    return {
      startMs: g[0].startMs,
      endMs: g[g.length - 1].endMs,
      lines: runs.map((r) => ({ words: r.map((i) => g[i]) })),
      scale: Math.round(Math.min(1, maxLineEm / Math.max(widest, 0.01)) * 1000) / 1000,
    };
  });
  pages.forEach((p, i) => {
    const next = pages[i + 1];
    if (next && next.startMs - p.endMs <= HOLD_GAP_MS) p.endMs = next.startMs;
    else p.endMs = next ? Math.min(next.startMs, p.endMs + LINGER_MS) : p.endMs + LINGER_MS;
  });

  // ---- overlays
  const lastWordEnd = pages.length ? pages[pages.length - 1].endMs : 0;
  const rawOverlays = Array.isArray(input?.overlays) ? input!.overlays : [];
  const overlaysEnd = rawOverlays.reduce((m, o) => (o && Number.isFinite(o.atMs) && Number.isFinite(o.durMs) ? Math.max(m, o.atMs + o.durMs) : m), 0);
  const durationMs = Math.round(clamp(input?.durationMs, 500, 30 * 60 * 1000, Math.max(500, lastWordEnd, overlaysEnd)));
  const overlays = normalizeOverlays(rawOverlays, durationMs, polish);
  pages.forEach((p) => (p.endMs = Math.min(p.endMs, durationMs)));
  const visiblePages = pages.filter((p) => p.endMs > p.startMs);

  // ---- cues
  const zoomCues = polish.punchIn ? planZooms(visiblePages, preset.family === 'hormozi' || preset.family === 'kinetic_slam' || preset.family === 'stretch' ? 1.12 : 1.08) : [];
  const sfxCues = polish.sfx ? planSfx(visiblePages, overlays) : [];

  return {
    width,
    height,
    fps,
    durationMs,
    presetId,
    preset,
    font,
    fontPx,
    position,
    safe,
    palette,
    speed,
    strokePx,
    shadow,
    uppercase,
    pages: visiblePages,
    overlays,
    polish,
    zoomCues,
    sfxCues,
    brand: {
      logoSrc: safeImageSrc(input?.brand?.logoSrc),
      name: typeof input?.brand?.name === 'string' ? input.brand.name.slice(0, 80) : undefined,
    },
  };
}

function withEmoji(text: string): { emoji?: string } {
  const emoji = emojiFor(text);
  return emoji ? { emoji } : {};
}

/** Images only from data: URLs, same-folder files or http(s) (preview); never javascript: etc. */
export function safeImageSrc(src: unknown): string | undefined {
  if (typeof src !== 'string') return undefined;
  const s = src.trim();
  if (/^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[a-z0-9+/=]+$/i.test(s)) return s;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(s)) return s;
  if (/^[\w-]+(\/[\w-]+)*\.(png|jpe?g|webp|svg)$/i.test(s)) return s;
  return undefined;
}

const str = (v: unknown, max = 120) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function normalizeOverlays(list: readonly TimelineOverlay[], durationMs: number, polish: Required<PolishToggles>): ResolvedOverlay[] {
  const out: ResolvedOverlay[] = [];
  for (const o of list) {
    if (!o || !OVERLAY_KINDS.includes(o.kind)) continue;
    if (!Number.isFinite(o.atMs) || !Number.isFinite(o.durMs) || o.durMs <= 0) continue;
    if (o.kind === 'lower_third' && !polish.lowerThirds) continue;
    if ((o.kind === 'cta' || o.kind === 'logo') && !polish.ctaCard) continue;
    const atMs = Math.max(0, Math.round(o.atMs));
    if (atMs >= durationMs) continue;
    const durMs = Math.min(Math.round(o.durMs), durationMs - atMs);
    const p = (o.props ?? {}) as Record<string, unknown>;
    let props: Record<string, unknown>;
    switch (o.kind) {
      case 'lower_third':
        props = { title: str(p.title, 60), subtitle: str(p.subtitle, 80), position: p.position === 'top' ? 'top' : 'bottom' };
        if (!props.title) continue;
        break;
      case 'cta':
        props = { title: str(p.title, 70), subtitle: str(p.subtitle, 90), button: str(p.button, 32), footer: str(p.footer, 60) };
        if (!props.title && !props.button) continue;
        break;
      case 'logo':
        props = {
          src: safeImageSrc(p.src),
          text: str(p.text, 40),
          mode: p.mode === 'corner' ? 'corner' : 'sting',
          corner: p.corner === 'top_left' ? 'top_left' : 'top_right',
        };
        break;
      default:
        if (p.style === 'note') {
          // A sticky note (owner 2026-11-20): paper colour by name, its place in the row.
          const slots = Math.max(1, Math.min(4, Math.round(Number(p.slots) || 1)));
          props = {
            style: 'note',
            text: str(p.text, 28),
            tag: str(p.tag, 18),
            paper: ['yellow', 'green', 'pink', 'blue'].includes(String(p.color)) ? String(p.color) : 'yellow',
            slot: Math.max(0, Math.min(slots - 1, Math.round(Number(p.slot) || 0))),
            slots,
          };
          if (!props.text) continue;
          break;
        }
        props = {
          text: str(p.text, 90),
          position: p.position === 'middle' || p.position === 'bottom' ? p.position : 'top',
          color: safeColor(p.color, ''),
        };
        if (!props.text) continue;
    }
    out.push({ kind: o.kind, atMs, durMs, props });
  }
  return out.sort((a, b) => a.atMs - b.atMs);
}

/** One punch-in per page at most, on its first emphasis word, with a cooldown. */
export function planZooms(pages: readonly ResolvedPage[], scale: number): ZoomCue[] {
  const cues: ZoomCue[] = [];
  let last = -Infinity;
  for (const p of pages) {
    const w = p.lines.flatMap((l) => l.words).find((x) => x.emphasis);
    if (!w || w.startMs - last < ZOOM_COOLDOWN_MS) continue;
    const durMs = Math.round(Math.min(900, Math.max(420, w.endMs - w.startMs + 260)));
    cues.push({ atMs: w.startMs, durMs, scale });
    last = w.startMs;
  }
  return cues;
}

/** Pop on emphasis words, whoosh on lower thirds / CTA, sting on the logo. */
export function planSfx(pages: readonly ResolvedPage[], overlays: readonly ResolvedOverlay[]): SfxCue[] {
  const cues: SfxCue[] = [];
  let last = -Infinity;
  for (const p of pages) {
    for (const w of p.lines.flatMap((l) => l.words)) {
      if (!w.emphasis || w.startMs - last < POP_COOLDOWN_MS) continue;
      cues.push({ atMs: w.startMs, name: 'pop', gain: 0.35 });
      last = w.startMs;
    }
  }
  for (const o of overlays) {
    if (o.kind === 'lower_third') cues.push({ atMs: o.atMs, name: 'swoosh_soft', gain: 0.4 });
    else if (o.kind === 'cta') cues.push({ atMs: o.atMs, name: 'whoosh', gain: 0.5 });
    else if (o.kind === 'logo' && o.props.mode !== 'corner') cues.push({ atMs: o.atMs, name: 'sting', gain: 0.5 });
    else if (o.kind === 'text' && o.props.style === 'note') cues.push({ atMs: o.atMs + 60, name: 'pop', gain: 0.45 });
  }
  return cues.sort((a, b) => a.atMs - b.atMs);
}

/** Where captions sit (used by the runtime and by overlays that must avoid them). */
export function captionAnchor(spec: Pick<ResolvedCaptionSpec, 'position' | 'height' | 'safe'>): number {
  return anchorY(spec.position, spec.height, spec.safe);
}
