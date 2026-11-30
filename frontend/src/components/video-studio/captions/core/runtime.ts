/**
 * DOM + GSAP runtime: draws a ResolvedCaptionSpec into a container and returns ONE paused GSAP
 * timeline. Same code in the editor preview (React passes `gsap` from npm) and in the headless
 * HyperFrames render page (window.gsap from the local gsap.min.js); HyperFrames seeks the
 * timeline frame by frame, so every animation here is a timeline tween (no CSS animations, no
 * timers, no randomness except a seeded one).
 */
import { VIDEO, withAlpha } from './palette';
import { captionAnchor } from './spec';
import type { ResolvedCaptionSpec, ResolvedOverlay, ResolvedWord } from './types';

/** The bits of GSAP we use; typed loosely so core/ needs no gsap types. */
export interface GsapLike {
  timeline(vars?: Record<string, unknown>): GsapTimeline;
  set(targets: unknown, vars: Record<string, unknown>): unknown;
}
export interface GsapTimeline {
  set(targets: unknown, vars: Record<string, unknown>, position?: number): GsapTimeline;
  to(targets: unknown, vars: Record<string, unknown>, position?: number): GsapTimeline;
  fromTo(targets: unknown, from: Record<string, unknown>, to: Record<string, unknown>, position?: number): GsapTimeline;
  duration(): number;
  seek(t: number, suppressEvents?: boolean): GsapTimeline;
  play(): GsapTimeline;
  pause(): GsapTimeline;
  kill(): void;
}

export interface MountOptions {
  gsap: GsapLike;
  /**
   * Element that gets the punch-in zooms (the video stage in the editor). In the render the
   * zooms are applied by ffmpeg to the base video instead, so leave it out there.
   */
  zoomTarget?: HTMLElement | null;
}

export interface MountedCaptions {
  root: HTMLElement;
  timeline: GsapTimeline;
  durationSec: number;
  destroy(): void;
}

let uid = 0;

function mulberry32(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Grapheme clusters (keeps Devanagari matras and emoji together). */
export function graphemes(text: string): string[] {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
  if (Seg) return Array.from(new Seg(undefined, { granularity: 'grapheme' }).segment(text), (s) => s.segment);
  return Array.from(text);
}

const sec = (ms: number) => Math.round(ms) / 1000;

export function mountCaptions(container: HTMLElement, spec: ResolvedCaptionSpec, opts: MountOptions): MountedCaptions {
  const { gsap } = opts;
  const doc = container.ownerDocument;
  const cls = `vcap${++uid}`;
  const P = spec.palette;
  const u = Math.min(spec.width, spec.height) / 1080;
  const speed = spec.speed;
  const preset = spec.preset;
  const inDur = preset.inDur / speed;
  const shadowInk = withAlpha(P.stroke, 0.7);
  const baseShadow = spec.shadow ? `0 0.06em 0.2em ${shadowInk}` : 'none';
  const neonShadow = `0 0 0.1em ${withAlpha(P.active, 0.9)}, 0 0 0.35em ${withAlpha(P.active, 0.6)}`;
  const clear = withAlpha(P.accent, 0);

  const root = doc.createElement('div');
  root.className = `${cls} vcap-root`;
  const style = doc.createElement('style');
  style.textContent = css(cls, spec, baseShadow);
  root.appendChild(style);
  const capLayer = el(doc, 'div', 'vcap-layer vcap-captions');
  const ovLayer = el(doc, 'div', 'vcap-layer vcap-overlays');
  root.append(capLayer, ovLayer);
  container.appendChild(root);

  const tl = gsap.timeline({ paused: true });
  const anchor = captionAnchor(spec);

  // ------------------------------------------------------------- caption pages
  spec.pages.forEach((page, pi) => {
    const rand = mulberry32(pi + 7);
    const pageEl = el(doc, 'div', `vcap-page pos-${spec.position}${preset.box ? ' boxed' : ''}`);
    pageEl.style.fontSize = `${Math.round(spec.fontPx * page.scale)}px`;
    if (spec.position === 'middle') pageEl.style.top = `${anchor}px`;
    capLayer.appendChild(pageEl);
    gsap.set(pageEl, { autoAlpha: 0, ...(spec.position === 'middle' ? { yPercent: -50 } : {}) });

    const wordEls: { w: ResolvedWord; wrap: HTMLElement; t: HTMLElement; chars: HTMLElement[]; emoji?: HTMLElement }[] = [];
    const lineInners: HTMLElement[] = [];
    page.lines.forEach((line) => {
      const mask = el(doc, 'div', 'vcap-mask');
      const inner = el(doc, 'div', 'vcap-line');
      mask.appendChild(inner);
      pageEl.appendChild(mask);
      lineInners.push(inner);
      line.words.forEach((w) => {
        const wrap = el(doc, 'span', `vcap-w${w.emphasis ? ' emph' : ''}`);
        const t = el(doc, 'span', 'vcap-t');
        const chars: HTMLElement[] = [];
        if (preset.reveal === 'char') {
          for (const g of graphemes(w.text)) {
            const c = el(doc, 'span', 'vcap-ch');
            c.textContent = g;
            t.appendChild(c);
            chars.push(c);
          }
        } else t.textContent = w.text;
        wrap.appendChild(t);
        let emoji: HTMLElement | undefined;
        if (w.emoji) {
          emoji = el(doc, 'span', 'vcap-emoji');
          emoji.textContent = w.emoji;
          wrap.appendChild(emoji);
          gsap.set(emoji, { autoAlpha: 0, xPercent: -50 });
        }
        inner.appendChild(wrap);
        wordEls.push({ w, wrap, t, chars, emoji });
      });
    });

    const p0 = sec(page.startMs);
    const p1 = sec(page.endMs);
    tl.set(pageEl, { autoAlpha: 1 }, p0);

    // Page-level entrances.
    if (preset.reveal !== 'word' && preset.entrance === 'slide_up') {
      tl.fromTo(lineInners, { yPercent: 115 }, { yPercent: 0, duration: inDur, ease: 'power4.out', stagger: 0.07 / speed, immediateRender: false }, p0);
    } else if (preset.reveal !== 'word' && preset.entrance === 'blur') {
      tl.fromTo(pageEl, { filter: 'blur(14px)', scale: 1.06 }, { filter: 'blur(0px)', scale: 1, duration: inDur, ease: 'power2.out', immediateRender: false }, p0);
    } else if (preset.reveal === 'page') {
      tl.fromTo(pageEl, { y: spec.fontPx * 0.18, scale: 0.97 }, { y: 0, scale: 1, duration: inDur, ease: 'power2.out', immediateRender: false }, p0);
    }
    if (preset.reveal === 'word') wordEls.forEach((x) => gsap.set(x.wrap, { autoAlpha: 0 }));
    if (preset.reveal === 'char') wordEls.forEach((x) => x.chars.forEach((c) => gsap.set(c, { autoAlpha: 0 })));

    wordEls.forEach((x, wi) => {
      const ws = sec(x.w.startMs);
      const next = wordEls[wi + 1];
      const we = Math.min(next ? sec(next.w.startMs) : p1, p1);

      // Word / char entrances.
      if (preset.reveal === 'word') wordEntrance(tl, x.wrap, preset.entrance, ws, inDur, spec.fontPx, rand);
      if (preset.reveal === 'char' && x.chars.length) {
        const span = Math.max(0.04, Math.min(sec(x.w.endMs) - ws, x.chars.length * inDur));
        const step = span / x.chars.length;
        x.chars.forEach((c, ci) => tl.set(c, { autoAlpha: 1 }, ws + ci * step));
      }

      // Active-word highlight.
      const base = x.w.emphasis ? P.emphasis : P.text;
      if (preset.highlight === 'color' || preset.highlight === 'scale') {
        if (!x.w.emphasis && we > ws) {
          tl.set(x.t, { color: P.active }, ws);
          tl.set(x.t, { color: base }, we);
        }
        if (preset.reveal === 'page' && we > ws) {
          tl.to(x.wrap, { scale: 1.07, duration: 0.08, ease: 'power2.out' }, ws);
          tl.to(x.wrap, { scale: 1, duration: 0.1, ease: 'power2.out' }, we);
        }
      } else if (preset.highlight === 'box' && we > ws) {
        tl.to(x.wrap, { backgroundColor: P.accent, duration: 0.06, ease: 'none' }, ws);
        tl.to(x.wrap, { backgroundColor: clear, duration: 0.06, ease: 'none' }, we);
      } else if (preset.highlight === 'underline' && we > ws) {
        // The underline sweeps in under the spoken word and stays (a karaoke-style trail).
        tl.to(x.wrap, { backgroundSize: '100% 0.14em', duration: Math.min(0.18, we - ws), ease: 'power2.out' }, ws);
        if (!x.w.emphasis) {
          tl.set(x.t, { color: P.active }, ws);
          tl.set(x.t, { color: P.text }, we);
        }
      } else if (preset.highlight === 'outline' && we > ws && !x.w.emphasis) {
        // Hollow words; the spoken one fills in.
        tl.set(x.t, { color: P.active, webkitTextStrokeColor: P.active }, ws);
        tl.set(x.t, { color: withAlpha(P.text, 0), webkitTextStrokeColor: P.text }, we);
      } else if (preset.highlight === 'glow' && we > ws) {
        tl.set(x.t, { color: x.w.emphasis ? P.emphasis : P.active, textShadow: neonShadow }, ws);
        tl.set(x.t, { color: base, textShadow: baseShadow }, we);
      }

      // Keyword emphasis pulse (after the entrance lands).
      const pulse = !['minimal', 'typewriter', 'kinetic_slam', 'blur_reveal', 'glitch'].includes(preset.family);
      if (x.w.emphasis && pulse) {
        const at = ws + (preset.reveal === 'word' ? inDur : 0);
        const peak = preset.highlight === 'scale' ? 1.2 : 1.1;
        tl.to(x.wrap, { scale: peak, rotation: preset.family === 'hormozi' ? -3 : 0, duration: 0.12 / speed, ease: 'power2.out' }, at);
        tl.to(x.wrap, { scale: 1, rotation: 0, duration: 0.22 / speed, ease: 'power2.inOut' }, at + 0.14 / speed);
      }
      if (x.emoji) {
        tl.fromTo(
          x.emoji,
          { autoAlpha: 0, scale: 0, rotation: -35, y: spec.fontPx * 0.3 },
          { autoAlpha: 1, scale: 1, rotation: 0, y: 0, duration: 0.34 / speed, ease: 'back.out(3)', immediateRender: false },
          ws,
        );
      }
    });

    // Slam: a small camera-shake of the page on impact.
    if (preset.entrance === 'slam') {
      tl.fromTo(pageEl, { x: -10 * u }, { x: 0, duration: 0.25, ease: 'elastic.out(1, 0.3)', immediateRender: false }, p0 + inDur * 0.6);
    }

    // Exit.
    const outDur = Math.min(0.1, Math.max(0, (p1 - p0) / 4));
    if (outDur > 0.02) tl.to(pageEl, { autoAlpha: 0, scale: 0.97, duration: outDur, ease: 'power1.in' }, p1 - outDur);
    tl.set(pageEl, { autoAlpha: 0 }, p1);
  });

  // ------------------------------------------------------------- overlays
  spec.overlays.forEach((o) => {
    if (o.kind === 'lower_third') (o.props.position === 'top' ? titleCard : lowerThird)(doc, ovLayer, tl, gsap, spec, o);
    else if (o.kind === 'cta') ctaCard(doc, ovLayer, tl, gsap, spec, o);
    else if (o.kind === 'logo') logoSting(doc, ovLayer, tl, gsap, spec, o);
    else if (o.props.style === 'note') noteOverlay(doc, ovLayer, tl, gsap, spec, o);
    else textOverlay(doc, ovLayer, tl, gsap, spec, o);
  });
  // Full-frame overlays (logo sting, CTA card) take the screen: captions duck out under them.
  spec.overlays
    .filter((o) => o.kind === 'cta' || (o.kind === 'logo' && o.props.mode !== 'corner'))
    .forEach((o) => {
      tl.to(capLayer, { autoAlpha: 0, duration: 0.12, ease: 'power1.out' }, sec(o.atMs));
      tl.to(capLayer, { autoAlpha: 1, duration: 0.15, ease: 'power1.in' }, sec(o.atMs + o.durMs));
    });

  // ------------------------------------------------------------- punch-in zooms (preview)
  if (opts.zoomTarget) {
    gsap.set(opts.zoomTarget, { transformOrigin: '50% 45%' });
    for (const z of spec.zoomCues) {
      const at = sec(z.atMs);
      const d = sec(z.durMs);
      tl.to(opts.zoomTarget, { scale: z.scale, duration: 0.16, ease: 'power3.out' }, at);
      tl.to(opts.zoomTarget, { scale: 1, duration: 0.3, ease: 'power2.inOut' }, at + Math.max(0.16, d - 0.3));
    }
  }

  // The timeline is exactly as long as the video.
  tl.set({}, {}, sec(spec.durationMs));
  tl.seek(0);

  return {
    root,
    timeline: tl,
    durationSec: sec(spec.durationMs),
    destroy() {
      tl.kill();
      if (opts.zoomTarget) gsap.set(opts.zoomTarget, { clearProps: 'transform' });
      root.remove();
    },
  };
}

function el(doc: Document, tag: string, className: string): HTMLElement {
  const e = doc.createElement(tag);
  e.className = className;
  return e;
}

function wordEntrance(
  tl: GsapTimeline,
  target: HTMLElement,
  entrance: string,
  at: number,
  d: number,
  fontPx: number,
  rand: () => number,
) {
  const base = { immediateRender: false };
  switch (entrance) {
    case 'bounce':
      tl.fromTo(
        target,
        { autoAlpha: 0, y: -fontPx * 0.9, scaleX: 0.8, scaleY: 1.25 },
        { autoAlpha: 1, y: 0, scaleX: 1, scaleY: 1, duration: d, ease: 'elastic.out(1, 0.45)', ...base },
        at,
      );
      break;
    case 'slam':
      tl.fromTo(
        target,
        { autoAlpha: 0, scale: 2.6, rotation: (rand() - 0.5) * 10 },
        { autoAlpha: 1, scale: 1, rotation: 0, duration: d, ease: 'expo.out', ...base },
        at,
      );
      break;
    case 'drop':
      tl.fromTo(target, { autoAlpha: 0, y: -fontPx * 1.6 }, { autoAlpha: 1, y: 0, duration: d, ease: 'bounce.out', ...base }, at);
      break;
    case 'flip':
      tl.fromTo(
        target,
        { autoAlpha: 0, rotationX: -95, transformPerspective: fontPx * 8, transformOrigin: '50% 100%' },
        { autoAlpha: 1, rotationX: 0, duration: d, ease: 'back.out(1.8)', ...base },
        at,
      );
      break;
    case 'zoom':
      tl.fromTo(
        target,
        { autoAlpha: 0, scale: 3, filter: 'blur(10px)' },
        { autoAlpha: 1, scale: 1, filter: 'blur(0px)', duration: d, ease: 'expo.out', ...base },
        at,
      );
      break;
    case 'spin':
      tl.fromTo(target, { autoAlpha: 0, scale: 0, rotation: -200 }, { autoAlpha: 1, scale: 1, rotation: 0, duration: d, ease: 'back.out(1.7)', ...base }, at);
      break;
    case 'stretch':
      tl.fromTo(target, { autoAlpha: 0, scaleX: 0.05, scaleY: 1.5 }, { autoAlpha: 1, scaleX: 1, scaleY: 1, duration: d, ease: 'elastic.out(1, 0.5)', ...base }, at);
      break;
    case 'glitch': {
      const dir = rand() > 0.5 ? 1 : -1;
      tl.fromTo(
        target,
        { autoAlpha: 0, x: dir * fontPx * 0.35, skewX: dir * 30 },
        { autoAlpha: 1, x: 0, skewX: 0, duration: d, ease: 'steps(5)', ...base },
        at,
      );
      tl.fromTo(target, { y: -fontPx * 0.06 }, { y: 0, duration: d * 0.6, ease: 'steps(3)', ...base }, at + d);
      break;
    }
    case 'swing':
      tl.fromTo(
        target,
        { autoAlpha: 0, rotation: -32, transformOrigin: '50% 0%' },
        { autoAlpha: 1, rotation: 0, duration: d, ease: 'elastic.out(1, 0.4)', ...base },
        at,
      );
      break;
    case 'wave':
      tl.fromTo(
        target,
        { autoAlpha: 0, y: fontPx * 0.6, rotation: (rand() - 0.5) * 16 },
        { autoAlpha: 1, y: 0, rotation: 0, duration: d, ease: 'back.out(3)', ...base },
        at,
      );
      break;
    case 'rise':
      tl.fromTo(
        target,
        { autoAlpha: 0, y: fontPx * 0.5, filter: 'blur(8px)' },
        { autoAlpha: 1, y: 0, filter: 'blur(0px)', duration: d, ease: 'power3.out', ...base },
        at,
      );
      break;
    default:
      tl.fromTo(
        target,
        { autoAlpha: 0, scale: 0.45, y: fontPx * 0.15 },
        { autoAlpha: 1, scale: 1, y: 0, duration: d, ease: 'back.out(2.6)', ...base },
        at,
      );
  }
}

/** Lower third: accent bar grows, brand panel wipes in, title rises, subtitle slides. */
function lowerThird(doc: Document, layer: HTMLElement, tl: GsapTimeline, gsap: GsapLike, spec: ResolvedCaptionSpec, o: ResolvedOverlay) {
  const u = Math.min(spec.width, spec.height) / 1080;
  const box = el(doc, 'div', 'vcap-lt');
  // Above bottom captions so the two never overlap.
  const capBlock = spec.position === 'bottom' ? spec.fontPx * 1.25 * spec.preset.maxLines + 40 * u : 0;
  box.style.bottom = `${Math.round(spec.safe.bottom + capBlock)}px`;
  const row = el(doc, 'div', 'vcap-lt-row');
  const bar = el(doc, 'div', 'vcap-lt-bar');
  const panel = el(doc, 'div', 'vcap-lt-panel');
  const title = el(doc, 'div', 'vcap-lt-title');
  title.textContent = String(o.props.title ?? '');
  panel.appendChild(title);
  row.append(bar, panel);
  box.appendChild(row);
  let sub: HTMLElement | null = null;
  if (o.props.subtitle) {
    sub = el(doc, 'div', 'vcap-lt-sub');
    sub.textContent = String(o.props.subtitle);
    box.appendChild(sub);
  }
  layer.appendChild(box);
  gsap.set(box, { autoAlpha: 0 });
  const t0 = sec(o.atMs);
  const t1 = sec(o.atMs + o.durMs);
  const s = spec.speed;
  const ir = { immediateRender: false };
  tl.set(box, { autoAlpha: 1 }, t0);
  tl.fromTo(bar, { scaleY: 0 }, { scaleY: 1, duration: 0.25 / s, ease: 'power4.out', ...ir }, t0);
  tl.fromTo(panel, { scaleX: 0 }, { scaleX: 1, duration: 0.42 / s, ease: 'power4.out', ...ir }, t0 + 0.1 / s);
  tl.fromTo(title, { yPercent: 120, autoAlpha: 0 }, { yPercent: 0, autoAlpha: 1, duration: 0.4 / s, ease: 'power3.out', ...ir }, t0 + 0.24 / s);
  if (sub) tl.fromTo(sub, { x: -30 * u, autoAlpha: 0 }, { x: 0, autoAlpha: 1, duration: 0.35 / s, ease: 'power3.out', ...ir }, t0 + 0.4 / s);
  const out = Math.max(t0 + 0.8, t1 - 0.4);
  tl.to([row, ...(sub ? [sub] : [])], { x: -60 * u, autoAlpha: 0, duration: 0.3, ease: 'power2.in', stagger: 0.05 }, out);
  tl.set(box, { autoAlpha: 0 }, t1);
}

/**
 * Title card (a lower third with position top): a brand card drops in under the logo, the small
 * kicker fades in above the title, the title punches in word by word, then the card slides out.
 */
function titleCard(doc: Document, layer: HTMLElement, tl: GsapTimeline, gsap: GsapLike, spec: ResolvedCaptionSpec, o: ResolvedOverlay) {
  const u = Math.min(spec.width, spec.height) / 1080;
  const box = el(doc, 'div', 'vcap-tc');
  const card = el(doc, 'div', 'vcap-tc-card');
  let kicker: HTMLElement | null = null;
  if (o.props.subtitle) {
    kicker = el(doc, 'div', 'vcap-tc-kicker');
    kicker.textContent = String(o.props.subtitle);
    card.appendChild(kicker);
  }
  const title = el(doc, 'div', 'vcap-tc-title');
  const words = String(o.props.title ?? '').split(' ').filter(Boolean).map((w) => {
    const s = el(doc, 'span', 'vcap-tc-w');
    s.textContent = w;
    title.appendChild(s);
    return s;
  });
  card.appendChild(title);
  box.appendChild(card);
  layer.appendChild(box);
  gsap.set(box, { autoAlpha: 0 });
  const t0 = sec(o.atMs);
  const t1 = sec(o.atMs + o.durMs);
  const s = spec.speed;
  const ir = { immediateRender: false };
  tl.set(box, { autoAlpha: 1 }, t0);
  tl.fromTo(card, { y: -90 * u, scale: 0.9, autoAlpha: 0 }, { y: 0, scale: 1, autoAlpha: 1, duration: 0.45 / s, ease: 'back.out(1.8)', ...ir }, t0);
  if (kicker) tl.fromTo(kicker, { autoAlpha: 0, letterSpacing: '0.5em' }, { autoAlpha: 1, letterSpacing: '0.22em', duration: 0.4 / s, ease: 'power2.out', ...ir }, t0 + 0.15 / s);
  tl.fromTo(words, { scale: 1.5, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.32 / s, ease: 'back.out(2.4)', stagger: 0.08 / s, ...ir }, t0 + 0.22 / s);
  tl.to(card, { y: -70 * u, autoAlpha: 0, duration: 0.3, ease: 'power2.in' }, Math.max(t0 + 0.8, t1 - 0.3));
  tl.set(box, { autoAlpha: 0 }, t1);
}

/** CTA end card: scrim, card springs up, children stagger, button pulses with a shine. */
function ctaCard(doc: Document, layer: HTMLElement, tl: GsapTimeline, gsap: GsapLike, spec: ResolvedCaptionSpec, o: ResolvedOverlay) {
  const wrap = el(doc, 'div', 'vcap-cta');
  const scrim = el(doc, 'div', 'vcap-cta-scrim');
  const card = el(doc, 'div', 'vcap-cta-card');
  const kids: HTMLElement[] = [];
  if (spec.brand.logoSrc) {
    const img = doc.createElement('img');
    img.className = 'vcap-cta-logo';
    img.src = spec.brand.logoSrc;
    img.alt = '';
    card.appendChild(img);
    kids.push(img);
  }
  const add = (cls: string, text: unknown) => {
    if (!text) return null;
    const e = el(doc, 'div', cls);
    e.textContent = String(text);
    card.appendChild(e);
    kids.push(e);
    return e;
  };
  add('vcap-cta-title', o.props.title);
  add('vcap-cta-sub', o.props.subtitle);
  let button: HTMLElement | null = null;
  if (o.props.button) {
    button = el(doc, 'div', 'vcap-cta-btn');
    const label = el(doc, 'span', 'vcap-cta-btn-label');
    label.textContent = String(o.props.button);
    const shine = el(doc, 'span', 'vcap-cta-shine');
    button.append(label, shine);
    card.appendChild(button);
    kids.push(button);
    gsap.set(shine, { xPercent: -160 });
  }
  add('vcap-cta-foot', o.props.footer);
  wrap.append(scrim, card);
  layer.appendChild(wrap);
  gsap.set(wrap, { autoAlpha: 0 });

  const t0 = sec(o.atMs);
  const t1 = sec(o.atMs + o.durMs);
  const u = Math.min(spec.width, spec.height) / 1080;
  const ir = { immediateRender: false };
  tl.set(wrap, { autoAlpha: 1 }, t0);
  tl.fromTo(scrim, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3, ease: 'power1.out', ...ir }, t0);
  tl.fromTo(card, { y: 120 * u, scale: 0.88, autoAlpha: 0 }, { y: 0, scale: 1, autoAlpha: 1, duration: 0.6, ease: 'back.out(1.6)', ...ir }, t0 + 0.08);
  tl.fromTo(kids, { y: 24 * u, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.4, ease: 'power3.out', stagger: 0.07, ...ir }, t0 + 0.28);
  if (button) {
    const start = t0 + 0.9;
    const room = t1 - 0.3 - start;
    const beats = Math.floor(room / 0.5);
    if (beats >= 2) {
      // Odd repeat count with yoyo ends back at scale 1.
      const repeat = beats % 2 === 0 ? beats - 1 : beats;
      tl.to(button, { scale: 1.07, duration: 0.5, ease: 'sine.inOut', yoyo: true, repeat }, start);
    }
    const shine = button.querySelector('.vcap-cta-shine');
    if (room > 0.8) tl.fromTo(shine, { xPercent: -160 }, { xPercent: 160, duration: 0.8, ease: 'power2.inOut', ...ir }, start + 0.2);
  }
  tl.to(wrap, { autoAlpha: 0, duration: 0.25, ease: 'power1.in' }, Math.max(t0 + 0.7, t1 - 0.25));
}

/** Logo sting: the mark lands with an impact ring; `mode: corner` = a quiet watermark. */
function logoSting(doc: Document, layer: HTMLElement, tl: GsapTimeline, gsap: GsapLike, spec: ResolvedCaptionSpec, o: ResolvedOverlay) {
  const src = (o.props.src as string | undefined) ?? spec.brand.logoSrc;
  const text = (o.props.text as string) || spec.brand.name || '';
  if (!src && !text) return;
  const corner = o.props.mode === 'corner';
  const wrap = el(doc, 'div', corner ? `vcap-wm ${o.props.corner === 'top_left' ? 'left' : 'right'}` : 'vcap-sting');
  let mark: HTMLElement;
  if (src) {
    const img = doc.createElement('img');
    img.src = src;
    img.alt = '';
    img.className = 'vcap-logo-img';
    mark = img;
  } else {
    mark = el(doc, 'div', 'vcap-wordmark');
    mark.textContent = text;
  }
  const t0 = sec(o.atMs);
  const t1 = sec(o.atMs + o.durMs);
  const ir = { immediateRender: false };
  if (corner) {
    wrap.appendChild(mark);
    layer.appendChild(wrap);
    gsap.set(wrap, { autoAlpha: 0 });
    tl.fromTo(wrap, { autoAlpha: 0, y: -12 }, { autoAlpha: 1, y: 0, duration: 0.4, ease: 'power2.out', ...ir }, t0);
    tl.to(wrap, { autoAlpha: 0, duration: 0.3, ease: 'power1.in' }, Math.max(t0 + 0.4, t1 - 0.3));
    return;
  }
  const ring = el(doc, 'div', 'vcap-ring');
  const flash = el(doc, 'div', 'vcap-flash');
  wrap.append(flash, ring, mark);
  layer.appendChild(wrap);
  gsap.set(wrap, { autoAlpha: 0 });
  gsap.set(ring, { xPercent: -50, yPercent: -50 });
  tl.set(wrap, { autoAlpha: 1 }, t0);
  tl.fromTo(mark, { scale: 1.35, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.5, ease: 'expo.out', ...ir }, t0);
  tl.fromTo(ring, { scale: 0.5, autoAlpha: 0.9 }, { scale: 2.4, autoAlpha: 0, duration: 0.7, ease: 'power3.out', ...ir }, t0 + 0.14);
  tl.fromTo(flash, { autoAlpha: 0.3 }, { autoAlpha: 0, duration: 0.18, ease: 'power1.out', ...ir }, t0 + 0.14);
  tl.to(wrap, { autoAlpha: 0, scale: 0.96, duration: 0.3, ease: 'power1.in' }, Math.max(t0 + 0.7, t1 - 0.3));
}

/** Paper colours of the sticky notes (fixed, so a note reads like paper on any video). */
const NOTE_PAPER: Record<string, string> = { yellow: VIDEO.noteYellow, green: VIDEO.noteGreen, pink: VIDEO.notePink, blue: VIDEO.noteBlue };

/**
 * Sticky note: a paper note with a pin pops in slightly tilted at its place in the row (the notes
 * of one line sit side by side above the captions), wobbles once, then drops away at the end.
 */
function noteOverlay(doc: Document, layer: HTMLElement, tl: GsapTimeline, gsap: GsapLike, spec: ResolvedCaptionSpec, o: ResolvedOverlay) {
  const u = Math.min(spec.width, spec.height) / 1080;
  const slots = Number(o.props.slots) || 1;
  const slot = Number(o.props.slot) || 0;
  const note = el(doc, 'div', 'vcap-note');
  note.style.background = NOTE_PAPER[String(o.props.paper)] ?? NOTE_PAPER.yellow;
  const usable = spec.width - spec.safe.left - spec.safe.right;
  const w = Math.min(320 * u, usable / slots - 16 * u);
  note.style.width = `${Math.round(w)}px`;
  note.style.left = `${Math.round(spec.safe.left + (usable / slots) * slot + (usable / slots - w) / 2)}px`;
  // Two rows look busy on a phone: a staggered height instead.
  // Chest height: below the face, above the captions.
  note.style.top = `${Math.round(spec.height * 0.53 + (slot % 2) * 46 * u)}px`;
  const pin = el(doc, 'div', 'vcap-note-pin');
  note.appendChild(pin);
  if (o.props.tag) {
    const tag = el(doc, 'div', 'vcap-note-tag');
    tag.textContent = String(o.props.tag);
    note.appendChild(tag);
  }
  const text = el(doc, 'div', 'vcap-note-text');
  text.textContent = String(o.props.text);
  note.appendChild(text);
  layer.appendChild(note);
  const tilt = [-6, 4, -3, 6][slot % 4];
  gsap.set(note, { autoAlpha: 0, rotation: tilt });
  const t0 = sec(o.atMs);
  const t1 = sec(o.atMs + o.durMs);
  const ir = { immediateRender: false };
  tl.fromTo(note, { autoAlpha: 0, scale: 0.4, y: -40 * u }, { autoAlpha: 1, scale: 1, y: 0, duration: 0.42 / spec.speed, ease: 'back.out(2.2)', ...ir }, t0);
  tl.to(note, { rotation: tilt * -0.4, duration: 0.18, yoyo: true, repeat: 1, ease: 'sine.inOut' }, t0 + 0.42 / spec.speed);
  tl.to(note, { autoAlpha: 0, y: 30 * u, rotation: tilt * 1.6, duration: 0.3, ease: 'power2.in' }, Math.max(t0 + 0.8, t1 - 0.3));
}

/** Free text: words rise in with a stagger. */
function textOverlay(doc: Document, layer: HTMLElement, tl: GsapTimeline, gsap: GsapLike, spec: ResolvedCaptionSpec, o: ResolvedOverlay) {
  const wrap = el(doc, 'div', `vcap-text pos-${String(o.props.position)}`);
  if (o.props.color) wrap.style.color = String(o.props.color);
  const words = String(o.props.text).split(' ').map((w) => {
    const s = el(doc, 'span', 'vcap-text-w');
    s.textContent = w;
    wrap.appendChild(s);
    return s;
  });
  layer.appendChild(wrap);
  gsap.set(wrap, { autoAlpha: 0 });
  const t0 = sec(o.atMs);
  const t1 = sec(o.atMs + o.durMs);
  tl.set(wrap, { autoAlpha: 1 }, t0);
  tl.fromTo(words, { yPercent: 80, autoAlpha: 0 }, { yPercent: 0, autoAlpha: 1, duration: 0.4 / spec.speed, ease: 'power3.out', stagger: 0.05, immediateRender: false }, t0);
  tl.to(wrap, { autoAlpha: 0, duration: 0.25 }, Math.max(t0 + 0.5, t1 - 0.25));
}

/** Extra rules for the underline / outline highlights. */
function highlightCss(r: string, spec: ResolvedCaptionSpec): string {
  const P = spec.palette;
  if (spec.preset.highlight === 'underline') {
    return `${r} .vcap-w { background-image: linear-gradient(${P.active}, ${P.active}); background-repeat: no-repeat; background-position: 0 100%; background-size: 0% 0.14em; border-radius: 0; }`;
  }
  if (spec.preset.highlight === 'outline') {
    const w = Math.max(3, Math.round(spec.strokePx * 0.8));
    return `${r} .vcap-t { color: ${withAlpha(P.text, 0)}; -webkit-text-stroke: ${w}px ${P.text}; paint-order: normal; }
${r} .vcap-w.emph .vcap-t { color: ${P.emphasis}; -webkit-text-stroke-color: ${P.emphasis}; }`;
  }
  return '';
}

/** Scoped stylesheet; every colour is a resolved palette value (from tokens or the brand). */
function css(cls: string, spec: ResolvedCaptionSpec, baseShadow: string): string {
  const P = spec.palette;
  const s = spec.safe;
  const p = spec.preset;
  const u = Math.min(spec.width, spec.height) / 1080;
  const px = (n: number) => `${Math.round(n * u)}px`;
  const r = `.${cls}`;
  const stroke = spec.strokePx > 0 ? `-webkit-text-stroke: ${spec.strokePx * 2}px ${P.stroke}; paint-order: stroke fill;` : '';
  const ink = P.stroke;
  const paper = P.text;
  return `
${r} { position: relative; width: ${spec.width}px; height: ${spec.height}px; overflow: hidden; pointer-events: none;
  font-family: ${spec.font.family}; -webkit-font-smoothing: antialiased; text-rendering: geometricPrecision; }
${r} * { box-sizing: border-box; }
${r} .vcap-layer { position: absolute; inset: 0; }
${r} .vcap-overlays { z-index: 2; }
${r} .vcap-page { position: absolute; left: ${s.left}px; right: ${s.right}px; display: flex; flex-direction: column; align-items: center;
  gap: 0.04em; text-align: center; line-height: 1.12; font-weight: ${p.weight}; letter-spacing: ${p.tracking}em;
  transform-origin: 50% 60%; will-change: transform, opacity; }
${r} .vcap-page.pos-bottom { bottom: ${s.bottom}px; }
${r} .vcap-page.pos-top { top: ${s.top}px; }
${r} .vcap-mask { overflow: ${p.entrance === 'slide_up' ? 'hidden' : 'visible'}; padding: 0.12em 0.2em; margin: -0.12em -0.2em; max-width: calc(100% + 0.4em); }
${r} .vcap-line { display: flex; flex-wrap: nowrap; justify-content: center; align-items: baseline; column-gap: 0.32em; white-space: nowrap; }
${r} .boxed .vcap-line { background: ${P.box}; border-radius: 0.3em; padding: 0.12em 0.42em; }
${r} .vcap-w { position: relative; display: inline-block; transform-origin: 50% 70%; border-radius: 0.2em;
  ${p.highlight === 'box' ? 'padding: 0 0.16em; margin: 0 -0.1em;' : ''} }
${r} .vcap-t { color: ${P.text}; ${stroke} text-shadow: ${p.highlight === 'glow' ? `0 0 0.2em ${withAlpha(P.active, 0.45)}` : baseShadow}; }
${r} .vcap-w.emph .vcap-t { color: ${P.emphasis}; }
${highlightCss(r, spec)}
${r} .vcap-ch { display: inline; }
${r} .vcap-emoji { position: absolute; left: 50%; bottom: 92%; font-size: 0.78em; line-height: 1; -webkit-text-stroke: 0; text-shadow: none; }
${r} .vcap-lt { position: absolute; left: ${s.left}px; max-width: ${spec.width - s.left - s.right}px; display: flex; flex-direction: column; align-items: flex-start; gap: ${px(8)}; font-family: ${spec.font.family}; }
${r} .vcap-lt-row { display: flex; align-items: stretch; }
${r} .vcap-lt-bar { width: ${px(12)}; background: ${P.accent}; transform-origin: 50% 100%; }
${r} .vcap-lt-panel { background: ${P.primary}; padding: ${px(12)} ${px(26)}; overflow: hidden; transform-origin: 0 50%; }
${r} .vcap-lt-title { color: ${paper}; font-size: ${px(50)}; font-weight: 800; line-height: 1.1; white-space: nowrap; }
${r} .vcap-lt-sub { background: ${paper}; color: ${ink}; font-size: ${px(32)}; font-weight: 600; padding: ${px(8)} ${px(20)}; margin-left: ${px(12)}; }
${r} .vcap-tc { position: absolute; left: ${s.left}px; right: ${s.right}px; top: ${Math.round(s.top + 120 * u)}px; display: flex; justify-content: flex-start; }
${r} .vcap-tc-card { background: ${withAlpha(P.primary, 0.94)}; border: ${px(3)} solid ${withAlpha(P.accent, 0.85)}; border-radius: ${px(26)};
  padding: ${px(18)} ${px(34)} ${px(22)}; max-width: 100%; display: flex; flex-direction: column; align-items: flex-start; gap: ${px(6)};
  box-shadow: 0 ${px(18)} ${px(50)} ${withAlpha(ink, 0.45)}; transform-origin: 50% 0%; }
${r} .vcap-tc-kicker { color: ${P.accent}; font-size: ${px(28)}; font-weight: 800; letter-spacing: 0.22em; text-transform: uppercase; line-height: 1.1; }
${r} .vcap-tc-title { color: ${paper}; font-size: ${px(78)}; font-weight: 900; line-height: 1.05; display: flex; flex-wrap: wrap; column-gap: 0.25em; }
${r} .vcap-tc-w { display: inline-block; transform-origin: 50% 70%; }
${r} .vcap-cta { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  padding: ${s.top}px ${s.right}px ${s.bottom}px ${s.left}px; }
${r} .vcap-cta-scrim { position: absolute; inset: 0; background: ${withAlpha(ink, 0.7)}; }
${r} .vcap-cta-card { position: relative; width: 100%; max-width: ${px(860)}; background: ${paper}; color: ${ink}; border-radius: ${px(36)};
  padding: ${px(56)} ${px(48)}; display: flex; flex-direction: column; align-items: center; gap: ${px(22)}; text-align: center;
  box-shadow: 0 ${px(24)} ${px(80)} ${withAlpha(ink, 0.45)}; }
${r} .vcap-cta-logo { max-width: ${px(320)}; max-height: ${px(130)}; object-fit: contain; }
${r} .vcap-cta-title { font-size: ${px(72)}; font-weight: 900; line-height: 1.05; }
${r} .vcap-cta-sub { font-size: ${px(38)}; font-weight: 600; opacity: 0.8; line-height: 1.25; }
${r} .vcap-cta-btn { position: relative; overflow: hidden; background: ${P.accent}; color: ${ink}; font-size: ${px(44)}; font-weight: 900;
  padding: ${px(22)} ${px(56)}; border-radius: ${px(999)}; }
${r} .vcap-cta-shine { position: absolute; inset: 0; background: linear-gradient(100deg, ${withAlpha(paper, 0)} 25%, ${withAlpha(paper, 0.6)} 50%, ${withAlpha(paper, 0)} 75%); }
${r} .vcap-cta-btn-label { position: relative; }
${r} .vcap-cta-foot { font-size: ${px(30)}; font-weight: 600; opacity: 0.7; }
${r} .vcap-sting { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
${r} .vcap-flash { position: absolute; inset: 0; background: ${paper}; }
${r} .vcap-ring { position: absolute; left: 50%; top: 50%; width: ${px(420)}; height: ${px(420)}; border-radius: 50%; border: ${px(10)} solid ${P.accent}; }
${r} .vcap-logo-img { position: relative; max-width: ${px(520)}; max-height: ${px(260)}; object-fit: contain; }
${r} .vcap-wordmark { position: relative; color: ${paper}; font-size: ${px(110)}; font-weight: 900; letter-spacing: 0.02em; ${stroke} text-shadow: ${baseShadow}; }
${r} .vcap-wm { position: absolute; top: ${Math.round(s.top * 0.6)}px; }
${r} .vcap-wm.left { left: ${s.left}px; } ${r} .vcap-wm.right { right: ${s.right}px; }
${r} .vcap-wm .vcap-logo-img { max-width: ${px(220)}; max-height: ${px(90)}; }
${r} .vcap-wm .vcap-wordmark { font-size: ${px(44)}; }
${r} .vcap-text { position: absolute; left: ${s.left}px; right: ${s.right}px; display: flex; flex-wrap: wrap; justify-content: center; column-gap: 0.25em;
  color: ${paper}; font-size: ${px(84)}; font-weight: 900; line-height: 1.08; text-align: center; ${stroke} text-shadow: ${baseShadow}; }
${r} .vcap-text.pos-top { top: ${s.top}px; } ${r} .vcap-text.pos-middle { top: 42%; } ${r} .vcap-text.pos-bottom { bottom: ${s.bottom}px; }
${r} .vcap-text-w { display: inline-block; }
${r} .vcap-note { position: absolute; padding: ${px(30)} ${px(20)} ${px(22)}; border-radius: ${px(6)}; color: ${VIDEO.noteInk};
  box-shadow: 0 ${px(12)} ${px(26)} ${withAlpha(VIDEO.captionStroke, 0.35)}; transform-origin: 50% 0%; text-align: left; }
${r} .vcap-note-pin { position: absolute; top: ${px(-10)}; left: 50%; width: ${px(22)}; height: ${px(22)}; margin-left: ${px(-11)};
  border-radius: 50%; background: ${VIDEO.notePin}; box-shadow: 0 ${px(3)} ${px(5)} ${withAlpha(VIDEO.captionStroke, 0.4)}; }
${r} .vcap-note-tag { font-size: ${px(20)}; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; opacity: 0.6; margin-bottom: ${px(4)}; }
${r} .vcap-note-text { font-size: ${px(40)}; font-weight: 800; line-height: 1.1; font-style: italic; }
`;
}
