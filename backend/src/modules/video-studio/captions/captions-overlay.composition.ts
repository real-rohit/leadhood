/**
 * HyperFrames page for the caption + motion overlay: a transparent page that runs the shared
 * caption runtime (same code as the editor preview) and registers its GSAP timeline as
 * `window.__timelines["main"]`. Rendered to WebM with alpha, then composited by ffmpeg.
 *
 * Safety: the spec goes in as JSON inside <script type="application/json"> with `<` escaped,
 * the page builds every text node with textContent (never innerHTML), fonts and GSAP are local
 * files, and images are limited to data: URLs / files in the project folder.
 */
import { basename } from 'node:path';
import { CAPTIONS_RUNTIME_JS } from './captions-runtime.generated.js';
import type { ResolvedCaptionSpec } from './captions-core.js';

export const CAPTIONS_FONT_DIR = 'fonts';

/** JSON safe inside a <script> element (no `</script>`, no `<!--`, no U+2028/2029 surprises). */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/[\u2028\u2029]/g, (c) =>
      c === '\u2028' ? '\\u2028' : '\\u2029',
    );
}

/** Font files to copy into `<project>/fonts/` (npm paths) and the @font-face rules for them. */
export function fontFaces(spec: Pick<ResolvedCaptionSpec, 'font'>): {
  files: string[];
  css: string;
} {
  const files = spec.font.files.map((f) => f.file);
  const css = spec.font.files
    .map(
      (f) =>
        `@font-face { font-family: '${f.family.replace(/[^\w\s-]/g, '')}'; src: url('${CAPTIONS_FONT_DIR}/${basename(f.file)}') format('woff2'); font-weight: ${f.weight.replace(/[^\d\s]/g, '')}; font-style: normal; font-display: block; }`,
    )
    .join('\n');
  return { files, css };
}

/** Logos must be inline (data:) or a file in the project folder; remote URLs are dropped. */
export function renderSafeSpec(spec: ResolvedCaptionSpec): ResolvedCaptionSpec {
  const local = (src: unknown) =>
    typeof src === 'string' && !/^https?:/i.test(src) ? src : undefined;
  return {
    ...spec,
    brand: { ...spec.brand, logoSrc: local(spec.brand.logoSrc) },
    overlays: spec.overlays.map((o) =>
      o.kind === 'logo'
        ? { ...o, props: { ...o.props, src: local(o.props.src) } }
        : o,
    ),
  };
}

export interface CaptionsOverlayPage {
  html: string;
  /** npm paths of font files the page expects in ./fonts/. */
  fontFiles: string[];
  durationSeconds: number;
}

export function buildCaptionsOverlayHtml(input: {
  spec: ResolvedCaptionSpec;
  gsapSrc: string;
}): CaptionsOverlayPage {
  const spec = renderSafeSpec(input.spec);
  const W = spec.width;
  const H = spec.height;
  const total = Math.round(spec.durationMs) / 1000;
  const fonts = fontFaces(spec);
  const gsapSrc = /^[\w.-]+\.js$/.test(input.gsapSrc)
    ? input.gsapSrc
    : 'gsap.min.js';

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=${W}, height=${H}" />
<style>
${fonts.css}
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { width: ${W}px; height: ${H}px; background: transparent; overflow: hidden; }
#root { position: relative; width: ${W}px; height: ${H}px; overflow: hidden; background: transparent; }
#stage { position: absolute; inset: 0; }
</style>
<script src="${gsapSrc}"></script>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${W}" data-height="${H}">
<div class="clip" id="captions" data-start="0" data-duration="${total}" data-track-index="0"><div id="stage"></div></div>
</div>
<script type="application/json" id="caption-spec">${scriptJson(spec)}</script>
<script>${CAPTIONS_RUNTIME_JS.replace(/<\/script/gi, '<\\/script')}</script>
<script>
  window.__timelines = window.__timelines || {};
  (function () {
    var spec = JSON.parse(document.getElementById('caption-spec').textContent);
    var mounted = window.VentaCaptions.mountCaptions(document.getElementById('stage'), spec, { gsap: window.gsap });
    window.__timelines["main"] = mounted.timeline;
  })();
</script>
</body>
</html>`;
  return { html, fontFiles: fonts.files, durationSeconds: total };
}
