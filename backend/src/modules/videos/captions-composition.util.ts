/**
 * Captions-only HyperFrames composition for HeyGen videos (PRD 7.4): a transparent page with the
 * script words timed to the speech, drawn over the original video afterwards. Fixed templates,
 * every word HTML-escaped, GSAP from the local file, no remote URLs.
 */
import { escapeHtml as e } from './video-plan.util.js';
import { frameFor } from './video-composition.util.js';
import type { VideoAspect } from './video-plan.util.js';
import {
  chunkCaptionWords,
  type CaptionChunk,
  type CaptionCorner,
  type CaptionPosition,
  type CaptionStyle,
  type CaptionWord,
} from './captions-align.util.js';

const HEX = /^#[0-9a-f]{6}$/i;
const DEFAULT_ACCENT = '#f2a541';

/** Noto covers Devanagari etc. (fonts-noto-core in the image); same stack as product videos. */
const SANS =
  "'Noto Sans', 'Noto Sans Devanagari', 'Noto Sans Bengali', 'Noto Sans Tamil', 'Noto Sans Telugu', 'Noto Sans Gujarati', 'Noto Sans Arabic', 'Liberation Sans', sans-serif";

export interface CaptionsCompositionInput {
  words: CaptionWord[];
  style: CaptionStyle;
  position: CaptionPosition;
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
  brand: { accent: string; font?: string; logoSrc?: string };
  logo: { show: boolean; corner: CaptionCorner };
  gsap: { src: string };
}

export interface CaptionsCompositionOutput {
  html: string;
  durationSeconds: number;
  chunks: CaptionChunk[];
}

/** Font size per style, in px at 1080 px on the short side (60 px = 5.5% of a 9:16 frame). */
const FONT_BASE: Record<CaptionStyle, number> = { bold_pop: 88, clean_line: 62, karaoke: 60 };

/** Closest supported aspect for a real frame size, so the platform safe areas apply. */
export function aspectForSize(width: number, height: number): VideoAspect {
  const r = width / height;
  if (r < 0.62) return '9:16';
  if (r < 0.9) return '4:5';
  if (r < 1.2) return '1:1';
  return '16:9';
}

const num = (n: number) => Math.round(n * 1000) / 1000;

export function buildCaptionsComposition(input: CaptionsCompositionInput): CaptionsCompositionOutput {
  const W = Math.max(2, Math.round(input.width));
  const H = Math.max(2, Math.round(input.height));
  const total = num(Math.max(0.5, input.durationSeconds));
  const f = frameFor(aspectForSize(W, H));
  const u = Math.min(W, H) / 1080;
  const px = (n: number) => `${Math.round(n * u)}px`;
  const accent = HEX.test(input.brand.accent) ? input.brand.accent : DEFAULT_ACCENT;
  const style = input.style;
  const fontPx = Math.round(FONT_BASE[style] * u);
  const sidePad = Math.round(f.side * Math.min(1, W / 1080));
  const availW = W - 2 * sidePad;
  const charsPerLine = Math.max(8, Math.floor(availW / (fontPx * 0.6)));

  const chunks = chunkCaptionWords(input.words, style, charsPerLine).map((c) => ({
    ...c,
    start: num(Math.min(c.start, total)),
    end: num(Math.min(c.end, total)),
  })).filter((c) => c.end > c.start);

  const lines: string[] = [];
  const clips: string[] = [];
  chunks.forEach((c, ci) => {
    const id = `c${ci}`;
    const dur = num(c.end - c.start);
    const words = c.words
      .map((w, wi) => `<span class="w" id="${id}w${wi}">${e(w.text)}</span>`)
      .join(' ');
    clips.push(
      `<div class="clip pos ${input.position}" id="${id}" data-start="${num(c.start)}" data-duration="${dur}" data-track-index="1" style="z-index:5"><div class="cap ${style}" id="${id}cap">${words}</div></div>`,
    );
    const t0 = num(c.start);
    if (style === 'bold_pop') {
      lines.push(`tl.fromTo("#${id}cap", { scale: 0.85, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.15, ease: "back.out(2)" }, ${t0});`);
    } else if (style === 'clean_line') {
      lines.push(`tl.fromTo("#${id}cap", { opacity: 0 }, { opacity: 1, duration: 0.15, ease: "power1.out" }, ${t0});`);
    } else {
      lines.push(`tl.fromTo("#${id}cap", { opacity: 0 }, { opacity: 1, duration: 0.12, ease: "power1.out" }, ${t0});`);
    }
    c.words.forEach((w, wi) => {
      const wid = `#${id}w${wi}`;
      const ws = num(Math.max(w.start, c.start));
      // The next word (or the chunk's end) hands the highlight over.
      const next = c.words[wi + 1];
      const we = num(Math.min(next ? next.start : w.end, c.end));
      if (style === 'bold_pop') {
        lines.push(`tl.set("${wid}", { color: "${accent}" }, ${ws});`);
        lines.push(`tl.fromTo("${wid}", { scale: 1 }, { scale: 1.06, duration: 0.1, ease: "power2.out" }, ${ws});`);
        if (we > ws) lines.push(`tl.set("${wid}", { color: "#ffffff", scale: 1 }, ${we});`);
      } else if (style === 'clean_line') {
        lines.push(`tl.to("${wid}", { opacity: 1, duration: 0.12, ease: "power1.out" }, ${ws});`);
      } else {
        lines.push(`tl.set("${wid}", { backgroundColor: "${accent}" }, ${ws});`);
        if (we > ws) lines.push(`tl.set("${wid}", { backgroundColor: "rgba(0,0,0,0)" }, ${we});`);
      }
    });
  });

  const tall = H > W * 1.4;
  const logoTop = tall ? Math.round(f.top * 0.6) : Math.round(f.top * 0.25);
  const logoSrc = input.brand.logoSrc && /^data:image\//i.test(input.brand.logoSrc) ? input.brand.logoSrc : '';
  const showLogo = input.logo.show && !!logoSrc;
  const corner = input.logo.corner === 'top_left' ? 'left' : 'right';
  const logoClip = showLogo
    ? `<div class="clip" id="logo" data-start="0" data-duration="${total}" data-track-index="0" style="z-index:6"><img class="wm" src="${e(logoSrc)}" alt="" /></div>`
    : '';

  const font = input.brand.font && /^[\w\s,'"-]{1,80}$/.test(input.brand.font) ? `${input.brand.font}, ${SANS}` : SANS;
  const outline = `-webkit-text-stroke: ${px(8)} #000; paint-order: stroke fill; text-shadow: 0 ${px(4)} ${px(14)} rgba(0,0,0,0.65);`;
  const css = `
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width: ${W}px; height: ${H}px; background: transparent; overflow: hidden; }
    body { font-family: ${font}; color: #fff; -webkit-font-smoothing: antialiased; }
    #root { position: relative; width: ${W}px; height: ${H}px; overflow: hidden; background: transparent; }
    .pos { position: absolute; left: ${sidePad}px; right: ${sidePad}px; display: flex; justify-content: center; }
    .pos.bottom { bottom: ${f.bottom}px; align-items: flex-end; }
    .pos.middle { top: 0; bottom: 0; align-items: center; }
    .cap { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; text-align: center;
      // Word gap in em: the active word grows and has a thick outline, so a small fixed gap disappears.
      max-width: 100%; row-gap: ${px(6)}; column-gap: 0.42em; font-size: ${fontPx}px; line-height: 1.22; font-weight: 800;
      overflow-wrap: anywhere; transform-origin: 50% 50%; }
    .w { display: inline-block; max-width: 100%; transform-origin: 50% 70%; }
    .cap.bold_pop { text-transform: none; font-weight: 900; ${outline} }
    .cap.bold_pop .w { color: #ffffff; }
    .cap.clean_line { background: rgba(0,0,0,0.62); border-radius: ${px(999)}; padding: ${px(14)} ${px(34)}; font-weight: 700;
      text-shadow: 0 ${px(2)} ${px(8)} rgba(0,0,0,0.5); }
    .cap.clean_line .w { opacity: 0.4; }
    .cap.karaoke { font-weight: 800; -webkit-text-stroke: ${px(5)} #000; paint-order: stroke fill;
      text-shadow: 0 ${px(3)} ${px(10)} rgba(0,0,0,0.6); gap: ${px(6)} ${px(10)}; }
    .cap.karaoke .w { padding: ${px(2)} ${px(12)}; border-radius: ${px(12)}; background-color: rgba(0,0,0,0); }
    .wm { position: absolute; top: ${logoTop}px; ${corner}: ${sidePad}px; max-width: ${px(220)}; max-height: ${px(tall ? 96 : 64)};
      object-fit: contain; border-radius: ${px(12)}; background: rgba(255,255,255,0.9); padding: ${px(8)}; }
  `;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=${W}, height=${H}" />
<style>${css}</style>
<script src="${e(input.gsap.src)}"></script>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${W}" data-height="${H}">
${logoClip}
${clips.join('\n')}
</div>
<script>
  window.__timelines = window.__timelines || {};
  (function () {
    var tl = gsap.timeline({ paused: true });
    ${lines.join('\n    ')}
    window.__timelines["main"] = tl;
    tl.seek(0);
  })();
</script>
</body>
</html>`;

  return { html, durationSeconds: total, chunks };
}
