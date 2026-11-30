/**
 * Product showcase clips for the Video Studio (pure: no I/O, no DB, no clock). A showcase is a
 * short animated product card used as B-roll: the product photo with a slow push-in, the name,
 * up to three key details (finish, size, origin) and, only when allowed, the price.
 *
 * The page follows the HyperFrames contract of the template videos
 * (videos/video-composition.util.ts): one `#root` with `data-composition-id="main"`, one `.clip`
 * and a paused GSAP timeline at `window.__timelines.main` that the producer seeks frame by frame.
 * Plan: docs/video-studio/plan.md (§0 Revision 2, workstream B7).
 */
import { aspectForSize } from '../videos/captions-composition.util.js';
import { frameFor } from '../videos/video-composition.util.js';
import {
  calmBackground,
  escapeHtml as e,
  luminance,
} from '../videos/video-plan.util.js';
import { formatPrice } from '../sites/site-products.util.js';
import type { StudioScript } from './studio.types.js';
import { textOf } from '../../shared/utils/text-of.util.js';

export const SHOWCASE_MIN_SECONDS = 3;
export const SHOWCASE_MAX_SECONDS = 5;
export const SHOWCASE_DEFAULT_SECONDS = 4;
export const SHOWCASE_MAX_SPECS = 3;
export const SHOWCASE_DEFAULT_MAX_CARDS = 2;
/** GSAP sits next to index.html in the render folder (HyperframesRendererService.writeProject). */
const GSAP_SRC = 'gsap.min.js';
const DEFAULT_PRIMARY = '#1f6feb';
const DEFAULT_ACCENT = '#f2a541';
const HEX = /^#[0-9a-f]{6}$/i;
const MAX_NAME_CHARS = 90;
const MAX_SPEC_CHARS = 40;
const MAX_PRICE_CHARS = 40;

/** Noto covers Devanagari, Bengali, Tamil, Arabic etc. (fonts-noto-core in the render image). */
const SANS =
  "'Noto Sans', 'Noto Sans Devanagari', 'Noto Sans Bengali', 'Noto Sans Tamil', 'Noto Sans Telugu', 'Noto Sans Gujarati', 'Noto Sans Arabic', 'Liberation Sans', sans-serif";

export interface ShowcaseSpec {
  label: string;
  value: string;
}

export interface ShowcaseProduct {
  name: string;
  category?: string | null;
  /** Photo src: a file next to index.html when rendering. Empty = a brand-colour card. */
  image?: string | null;
  /** Key details, most important first; at most three are shown. */
  specs?: ShowcaseSpec[];
  /** Ready-to-show price text. Pass it only when showing the price is allowed. */
  price?: string | null;
}

export interface ShowcaseBrand {
  primary: string;
  accent: string;
}

export interface ShowcaseCompositionInput {
  product: ShowcaseProduct;
  brand: ShowcaseBrand;
  width: number;
  height: number;
  /** Clip length; kept between 3 and 5 seconds. */
  seconds: number;
  /**
   * Where the name and details sit. Default 'top': the studio's captions sit at the bottom of the
   * frame, so the card's text stays clear of them.
   */
  textPosition?: 'top' | 'bottom';
  /** GSAP file next to index.html. Never a CDN. */
  gsap?: { src: string };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** A showcase clip is 3 to 5 seconds; anything unreadable becomes 4. */
export function showcaseSeconds(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return SHOWCASE_DEFAULT_SECONDS;
  return round3(
    Math.min(SHOWCASE_MAX_SECONDS, Math.max(SHOWCASE_MIN_SECONDS, n)),
  );
}

function clip(text: unknown, max: number): string {
  const s = textOf(text).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

// ---------------------------------------------------------------- details

/** Detail kinds in the order they are shown, with the metadata keys that hold them. */
const SPEC_KEYS: Array<{ label: string; keys: string[] }> = [
  {
    label: 'Finish',
    keys: ['finish', 'surface_finish', 'finish_name', 'surface'],
  },
  {
    label: 'Size',
    keys: ['size', 'slab_dimension', 'dimension', 'dimensions'],
  },
  {
    label: 'Origin',
    keys: [
      'origin',
      'country_of_origin',
      'origin_country',
      'country',
      'quarry',
    ],
  },
  { label: 'Thickness', keys: ['thickness', 'slab_thickness'] },
  { label: 'Colour', keys: ['color', 'colour'] },
  { label: 'Material', keys: ['material', 'stone_type', 'slab_type_name'] },
];

const normKey = (k: string) =>
  k
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

/**
 * The details a buyer looks for first: finish, size and origin, then thickness, colour and
 * material when one of the first three is missing. Read from the product's saved fields
 * (`products.metadata`); never prices or internal numbers (those keys are not looked at).
 */
export function showcaseSpecs(
  metadata: Record<string, unknown> | null | undefined,
  max = SHOWCASE_MAX_SPECS,
): ShowcaseSpec[] {
  const byKey = new Map<string, string>();
  for (const [k, v] of Object.entries(metadata ?? {})) {
    const value =
      typeof v === 'string'
        ? v.replace(/\s+/g, ' ').trim()
        : typeof v === 'number' && Number.isFinite(v)
          ? String(v)
          : '';
    if (!value || value.length > MAX_SPEC_CHARS) continue;
    if (/^(n\/?a|na|none|null|undefined|-+)$/i.test(value)) continue;
    const key = normKey(k);
    if (!byKey.has(key)) byKey.set(key, value);
  }
  const out: ShowcaseSpec[] = [];
  const limit = Math.max(0, Math.min(SHOWCASE_MAX_SPECS, Math.floor(max)));
  for (const spec of SPEC_KEYS) {
    if (out.length >= limit) break;
    const key = spec.keys.find((k) => byKey.has(k));
    if (key) out.push({ label: spec.label, value: byKey.get(key) as string });
  }
  return out;
}

// ---------------------------------------------------------------- price

/**
 * May this showcase card show the product's price? Only when BOTH hold:
 * - the clip asks for it (`studio_assets.meta.showPrice === true`; default is no price, the same
 *   as the studio script, which never states a price on its own), and
 * - the org's product sharing settings do not use export pricing. With export pricing on,
 *   customers abroad are quoted a different price than the saved one, and a public video reaches
 *   both groups, so no single price is right.
 */
export function showcasePriceAllowed(
  assetMeta: Record<string, unknown> | null | undefined,
  productSharing: { exportPricingEnabled?: boolean } | null | undefined,
): boolean {
  if (assetMeta?.showPrice !== true) return false;
  return productSharing?.exportPricingEnabled !== true;
}

/** Price text for the card, or undefined when it is not allowed or the product has no price. */
export function showcasePrice(
  product: {
    basePrice?: string | number | null;
    currency?: string | null;
    unit?: string | null;
    pricingType?: string | null;
  },
  allowed: boolean,
): string | undefined {
  if (!allowed) return undefined;
  const amount = Number(product.basePrice);
  if (!Number.isFinite(amount) || amount <= 0) return undefined;
  return formatPrice(
    amount,
    product.currency || 'INR',
    product.unit ?? null,
    product.pricingType || 'fixed',
  );
}

// ---------------------------------------------------------------- which products

export interface ShowcaseCandidate {
  id: string;
  name: string;
  /** Number of photos; a showcase card needs one. */
  photos: number;
  videos?: number;
}

export interface ShowcasePick {
  productId: string;
  /** The script line the card belongs over, when one is known. */
  lineId: string | null;
  /** The script's own showcase slot for this product, when it has one. */
  slotId: string | null;
  reason: 'script_slot' | 'named_not_shown' | 'not_shown';
}

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Which products deserve a showcase card, best first:
 * 1. products the script already gives a showcase slot (in script order);
 * 2. products a line names but no B-roll shows;
 * 3. products the video is about that nothing shows (those without their own video first).
 * A product without a photo never gets a card, and a product the script already shows with its
 * own photo or video is not repeated.
 */
export function pickShowcaseProducts(
  products: ShowcaseCandidate[],
  script: Pick<StudioScript, 'lines' | 'brollSlots'> | null | undefined,
  max = SHOWCASE_DEFAULT_MAX_CARDS,
): ShowcasePick[] {
  const limit = Math.max(0, Math.floor(max));
  if (!limit) return [];
  const withPhoto = new Map<string, ShowcaseCandidate>();
  for (const p of products ?? []) {
    if (p?.id && p.photos > 0 && !withPhoto.has(p.id)) withPhoto.set(p.id, p);
  }
  const lines = script?.lines ?? [];
  const slots = script?.brollSlots ?? [];
  const picks: ShowcasePick[] = [];
  const taken = new Set<string>();
  const add = (pick: ShowcasePick) => {
    if (taken.has(pick.productId) || picks.length >= limit) return;
    taken.add(pick.productId);
    picks.push(pick);
  };

  for (const slot of slots) {
    if (slot.kind !== 'showcase' || !slot.productId) continue;
    if (!withPhoto.has(slot.productId)) continue;
    add({
      productId: slot.productId,
      lineId: slot.lineId || null,
      slotId: slot.id,
      reason: 'script_slot',
    });
  }

  // Shown already by its own photo, video or an AI clip made from its photo.
  const shown = new Set(
    slots
      .filter((s) => s.kind !== 'none' && s.kind !== 'showcase' && s.productId)
      .map((s) => s.productId as string),
  );
  const linesWithBroll = new Set(
    slots.filter((s) => s.kind !== 'none').map((s) => s.lineId),
  );
  const rest = [...withPhoto.values()].filter(
    (p) => !shown.has(p.id) && !taken.has(p.id),
  );

  const named: Array<{ product: ShowcaseCandidate; lineId: string }> = [];
  const unnamed: ShowcaseCandidate[] = [];
  for (const product of rest) {
    const name = words(product.name);
    // A free line (no B-roll yet) that names the product is the best place for its card.
    const naming = name
      ? lines.filter((l) => ` ${words(l.text)} `.includes(` ${name} `))
      : [];
    const line =
      naming.find(
        (l) =>
          !linesWithBroll.has(l.id) && l.role !== 'hook' && l.role !== 'cta',
      ) ??
      naming.find((l) => !linesWithBroll.has(l.id)) ??
      naming[0];
    if (line) named.push({ product, lineId: line.id });
    else unnamed.push(product);
  }
  for (const n of named)
    add({
      productId: n.product.id,
      lineId: n.lineId,
      slotId: null,
      reason: 'named_not_shown',
    });
  // Stable: products without their own video first, input order otherwise.
  const byNeed = unnamed
    .map((product, i) => ({ product, i }))
    .sort(
      (a, b) =>
        Number((a.product.videos ?? 0) > 0) -
          Number((b.product.videos ?? 0) > 0) || a.i - b.i,
    );
  for (const { product } of byNeed)
    add({
      productId: product.id,
      lineId: null,
      slotId: null,
      reason: 'not_shown',
    });
  return picks;
}

// ---------------------------------------------------------------- composition

function nameSize(name: string, u: number, wide: boolean): number {
  const base = wide ? 68 : 76;
  const scale = name.length > 44 ? 0.66 : name.length > 24 ? 0.82 : 1;
  return Math.round(base * scale * u);
}

/**
 * The HyperFrames page of one showcase clip. Motion: the photo pushes in slowly for the whole
 * clip; an accent bar, the category, the name, the details and the price come in one after the
 * other inside the first second and a half (a B-roll slot can be shorter than the clip, so the
 * text must be readable early). There is no exit: the render engine adds the B-roll transition.
 */
export function buildShowcaseComposition(
  input: ShowcaseCompositionInput,
): string {
  const W = Math.max(2, Math.round(input.width));
  const H = Math.max(2, Math.round(input.height));
  const total = showcaseSeconds(input.seconds);
  const f = frameFor(aspectForSize(W, H));
  const u = Math.min(W, H) / 1080;
  const px = (n: number) => `${Math.round(n * u)}px`;
  const wide = W > H * 1.2;
  const top = input.textPosition !== 'bottom';

  const primary = HEX.test(input.brand.primary)
    ? input.brand.primary
    : DEFAULT_PRIMARY;
  const accent = HEX.test(input.brand.accent)
    ? input.brand.accent
    : DEFAULT_ACCENT;
  const onAccent = luminance(accent) > 0.45 ? '#111827' : '#ffffff';
  const bg = calmBackground(primary);

  const name = clip(input.product.name, MAX_NAME_CHARS) || 'Product';
  const category = clip(input.product.category, 40);
  const specs = (input.product.specs ?? [])
    .map((s) => ({
      label: clip(s?.label, 20),
      value: clip(s?.value, MAX_SPEC_CHARS),
    }))
    .filter((s) => s.value)
    .slice(0, SHOWCASE_MAX_SPECS);
  const price = clip(input.product.price, MAX_PRICE_CHARS);
  const image = (input.product.image || '').trim();
  const gsapSrc = input.gsap?.src || GSAP_SRC;

  const sidePad = Math.round(f.side * Math.min(1, W / 1080));
  const scrim = top
    ? 'linear-gradient(to bottom, rgba(0,0,0,0.78) 0%, rgba(0,0,0,0.5) 32%, rgba(0,0,0,0) 62%)'
    : 'linear-gradient(to top, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.5) 34%, rgba(0,0,0,0) 64%)';

  const css = `
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width: ${W}px; height: ${H}px; background: ${bg}; overflow: hidden; }
    body { font-family: ${SANS}; color: #fff; -webkit-font-smoothing: antialiased; }
    #root { position: relative; width: ${W}px; height: ${H}px; overflow: hidden; background: ${bg}; }
    .clip { position: absolute; inset: 0; overflow: hidden; }
    .bg { position: absolute; inset: 0; background: linear-gradient(150deg, ${primary} 0%, ${bg} 70%); }
    .ring { position: absolute; width: ${px(900)}; height: ${px(900)}; border-radius: 50%; right: ${px(-260)}; bottom: ${px(-260)};
      border: ${px(90)} solid ${accent}; opacity: 0.18; }
    .kb { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transform-origin: 50% 50%; will-change: transform; }
    .scrim { position: absolute; inset: 0; background: ${scrim}; }
    .info { position: absolute; left: ${sidePad}px; right: ${sidePad}px; ${top ? `top: ${f.top}px` : `bottom: ${f.bottom}px`};
      max-width: ${wide ? '62%' : '100%'}; display: flex; flex-direction: column; align-items: flex-start; gap: ${px(22)}; }
    .badge { font-size: ${px(30)}; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: ${onAccent};
      background: ${accent}; border-radius: ${px(999)}; padding: ${px(8)} ${px(24)}; }
    .bar { width: ${px(140)}; height: ${px(10)}; border-radius: ${px(999)}; background: ${accent}; transform-origin: 0% 50%; }
    .name { font-size: ${nameSize(name, u, wide)}px; line-height: 1.12; font-weight: 800; overflow-wrap: anywhere;
      text-shadow: 0 ${px(4)} ${px(18)} rgba(0,0,0,0.55); }
    .clamp2 { display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; -webkit-line-clamp: 2; }
    .specs { display: flex; flex-wrap: wrap; gap: ${px(14)}; }
    .chip { font-size: ${px(34)}; line-height: 1.2; font-weight: 600; background: rgba(17,24,39,0.62);
      border: ${px(2)} solid rgba(255,255,255,0.28); border-radius: ${px(18)}; padding: ${px(10)} ${px(22)}; max-width: 100%; overflow-wrap: anywhere; }
    .chip b { font-weight: 500; opacity: 0.72; margin-right: ${px(10)}; }
    .price { font-size: ${px(46)}; font-weight: 800; color: ${onAccent}; background: ${accent}; border-radius: ${px(20)};
      padding: ${px(10)} ${px(28)}; transform-origin: 0% 50%; }
  `;

  const lines: string[] = [];
  const add = (
    target: string,
    from: Record<string, unknown>,
    to: Record<string, unknown>,
    at: number,
  ) =>
    lines.push(
      `tl.fromTo(${JSON.stringify(target)}, ${JSON.stringify(from)}, ${JSON.stringify(to)}, ${round3(at)});`,
    );
  const rise = Math.round(36 * u);

  if (image)
    add(
      '#photo',
      { scale: 1 },
      { scale: 1.12, duration: total, ease: 'none' },
      0,
    );
  else
    add(
      '#ring',
      { scale: 0.9, rotation: 0 },
      { scale: 1.08, rotation: 12, duration: total, ease: 'none' },
      0,
    );
  if (category)
    add(
      '#badge',
      { opacity: 0, y: -rise },
      { opacity: 1, y: 0, duration: 0.4, ease: 'power3.out' },
      0.15,
    );
  add(
    '#bar',
    { scaleX: 0 },
    { scaleX: 1, duration: 0.45, ease: 'power3.out' },
    0.2,
  );
  add(
    '#name',
    { opacity: 0, y: rise },
    { opacity: 1, y: 0, duration: 0.5, ease: 'power3.out' },
    0.3,
  );
  specs.forEach((_, i) =>
    add(
      `#spec${i}`,
      { opacity: 0, y: Math.round(rise * 0.7) },
      { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out' },
      0.6 + i * 0.12,
    ),
  );
  if (price)
    add(
      '#price',
      { opacity: 0, scale: 0.8 },
      { opacity: 1, scale: 1, duration: 0.4, ease: 'back.out(1.8)' },
      0.7 + specs.length * 0.12,
    );

  const specsHtml = specs.length
    ? `<div class="specs">${specs
        .map(
          (s, i) =>
            `<span class="chip" id="spec${i}">${s.label ? `<b>${e(s.label)}</b>` : ''}${e(s.value)}</span>`,
        )
        .join('')}</div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=${W}, height=${H}" />
<style>${css}</style>
<script src="${e(gsapSrc)}"></script>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${W}" data-height="${H}">
<div class="clip" id="card" data-start="0" data-duration="${total}" data-track-index="0" style="z-index:1">
<div class="bg"></div>
${image ? `<img class="kb" id="photo" src="${e(image)}" alt="" />` : '<div class="ring" id="ring"></div>'}
<div class="scrim"></div>
<div class="info ${top ? 'top' : 'bottom'}">
${category ? `<div class="badge" id="badge">${e(category)}</div>` : ''}
<div class="bar" id="bar"></div>
<h1 class="name clamp2" id="name">${e(name)}</h1>
${specsHtml}
${price ? `<div class="price" id="price">${e(price)}</div>` : ''}
</div>
</div>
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
}
