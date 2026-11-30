/**
 * Choosing which products and which media the AI shares in one reply (product-discovery items 1–4).
 * Pure functions — no DB — so behaviour is unit-tested.
 */
import type { ProductSharingSettings } from './product-sharing-settings.util.js';

const VIDEO_RE = /\.(mp4|mov|webm|m4v)(?:\?|#|$)/i;

export function isVideoUrl(url: string): boolean {
  return VIDEO_RE.test(url.trim());
}

/**
 * Same file, however it is written: sent messages store `{key: "products/…"}`, products store
 * `https://media.ventaiq.in/products/…`. Compare by storage path.
 */
export function mediaMatchKey(urlOrKey: string): string {
  return urlOrKey
    .trim()
    .replace(/[?#].*$/, '')
    .replace(/^https?:\/\/[^/]+\//i, '')
    .replace(/^\/+/, '');
}

export function wasSent(sent: Set<string>, url: string): boolean {
  return sent.size > 0 && sent.has(mediaMatchKey(url));
}

/** Catalog names are "Variety (Category - Block X)" — one product per lot. */
export function varietyName(productName: string | null | undefined): string {
  const name = (productName || '').trim();
  const at = name.indexOf(' (');
  return (at > 0 ? name.slice(0, at) : name).trim();
}

export function varietyKey(productName: string | null | undefined): string {
  return normalizeName(varietyName(productName));
}

export function normalizeName(s: string | null | undefined): string {
  return (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/**
 * True when the customer's asked name is this product's variety — exact, contained, or a small typo
 * ("bottochino" vs "botticino"). Generic words (marble, granite, white…) never count as a name.
 */
export function varietyMatchesQuery(productName: string, query: string): boolean {
  const v = varietyKey(productName);
  const q = normalizeName(query);
  if (q.length < 4 || v.length < 3) return false;
  if (GENERIC_WORDS.has(q)) return false;
  if (v === q) return true;
  if (v.length >= 4 && (q.includes(v) || v.includes(q))) return true;
  const longest = Math.max(v.length, q.length);
  return longest >= 5 && 1 - levenshtein(v, q) / longest >= 0.8;
}

const GENERIC_WORDS = new Set([
  'marble', 'granite', 'italian', 'indian', 'italianmarble', 'indianmarble', 'stone', 'white',
  'black', 'grey', 'gray', 'beige', 'brown', 'green', 'blue', 'gold', 'cream', 'tiles', 'slab', 'slabs',
]);

type ShareableProduct = {
  id?: string;
  name?: string;
  images?: unknown[] | null;
  videos?: unknown[] | null;
};

function urlsOf(list: unknown[] | null | undefined): string[] {
  return (list || [])
    .map((x) =>
      typeof x === 'string'
        ? x.trim()
        : x && typeof x === 'object' && typeof (x as { url?: unknown }).url === 'string'
          ? String((x as { url: string }).url).trim()
          : '',
    )
    .filter(Boolean);
}

function hasUnsentMedia(p: ShareableProduct, sent: Set<string>): boolean {
  return [...urlsOf(p.images), ...urlsOf(p.videos)].some((u) => !wasSent(sent, u));
}

/**
 * Which products go into the reply.
 * - groupByVariety: one lot per variety, up to productsPerReply varieties — unless the customer asked
 *   for one variety (focusVariety), then up to lotsPerVariety lots of that variety.
 * - skipAlreadySent: products whose media this chat already has go last (still listed if nothing else).
 */
export function pickProductsForReply<T extends ShareableProduct>(
  items: T[],
  settings: ProductSharingSettings,
  opts: { alreadySent?: Set<string>; focusVariety?: string | null } = {},
): T[] {
  const sent = settings.skipAlreadySent ? opts.alreadySent || new Set<string>() : new Set<string>();
  const fresh = (p: T) => hasUnsentMedia(p, sent);
  const ordered = [...items.filter(fresh), ...items.filter((p) => !fresh(p))];

  if (opts.focusVariety) {
    const key = normalizeName(opts.focusVariety);
    const lots = ordered.filter((p) => varietyKey(p.name) === key);
    if (lots.length > 0) return lots.slice(0, settings.lotsPerVariety);
  }
  if (!settings.groupByVariety) return ordered.slice(0, settings.productsPerReply);

  const out: T[] = [];
  const seen = new Set<string>();
  for (const p of ordered) {
    const key = varietyKey(p.name) || String(p.id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
    if (out.length >= settings.productsPerReply) break;
  }
  return out;
}

export type ReplyMedia = { url: string; caption?: string };

/**
 * Photos (and videos, if enabled) of the chosen products, skipping media this chat already has.
 * `alreadySent` holds mediaMatchKey() values.
 */
export function buildProductMedia(
  products: ShareableProduct[],
  settings: ProductSharingSettings,
  alreadySent: Set<string> = new Set(),
): ReplyMedia[] {
  const sent = settings.skipAlreadySent ? alreadySent : new Set<string>();
  const out: ReplyMedia[] = [];
  const used = new Set<string>();
  for (const p of products) {
    const caption = p.name || undefined;
    const add = (urls: string[], max: number) => {
      let n = 0;
      for (const url of urls) {
        if (n >= max) break;
        if (wasSent(sent, url) || used.has(url)) continue;
        used.add(url);
        out.push(caption ? { url, caption } : { url });
        n++;
      }
      return n;
    };
    const photos = urlsOf(p.images).filter((u) => !isVideoUrl(u));
    const videos = [...urlsOf(p.videos), ...urlsOf(p.images).filter(isVideoUrl)];
    add(photos, settings.maxPhotosPerProduct);
    if (settings.sendVideos) add(videos, settings.maxVideosPerProduct);
    else if (photos.length === 0) add(videos, 1); // product has no photo at all → one video beats nothing
  }
  return out;
}

/**
 * Final cap on everything attached to a reply (model-chosen + auto-attached): at most productsPerReply
 * products (by caption), and per product the configured photos + videos. Keeps first-seen order.
 */
export function capOutboundProductMedia<T extends { url?: unknown; caption?: unknown }>(
  media: T[] | null | undefined,
  settings: ProductSharingSettings,
): Array<{ url: string; caption?: string }> {
  if (!Array.isArray(media)) return [];
  const out: Array<{ url: string; caption?: string }> = [];
  const perProduct = new Map<string, { photos: number; videos: number }>();
  const seenUrl = new Set<string>();
  const maxProducts = Math.max(settings.productsPerReply, settings.lotsPerVariety);
  for (const m of media) {
    const url = typeof m?.url === 'string' ? m.url.trim() : '';
    if (!url || seenUrl.has(url)) continue;
    const caption = typeof m.caption === 'string' ? m.caption.trim() : '';
    const key = caption.toLowerCase() || url;
    let count = perProduct.get(key);
    if (!count) {
      if (perProduct.size >= maxProducts) continue;
      count = { photos: 0, videos: 0 };
      perProduct.set(key, count);
    }
    const video = isVideoUrl(url);
    if (video) {
      if (!settings.sendVideos || count.videos >= settings.maxVideosPerProduct) continue;
      count.videos++;
    } else {
      if (count.photos >= settings.maxPhotosPerProduct) continue;
      count.photos++;
    }
    seenUrl.add(url);
    out.push(caption ? { url, caption } : { url });
  }
  return out;
}

/** "Block 10/1039" / "10/1039" style lot numbers inside a product name or reply. */
function blockRefs(s: string): string[] {
  return (s.match(/\d+\s*\/\s*\d+/g) || []).map((b) => b.replace(/\s+/g, ''));
}

/**
 * Auto-attached search media must show the product the reply talks about. Search hits arrive in
 * search order (photo of "Pyramid" first), but the reply may name another hit ("Spain White
 * (Block 10/1039)"). Keep only the media whose product the reply names — by lot number when the
 * reply gives one, else by variety name — in the order the reply mentions them. Returns [] when
 * the reply names none of them (caller then keeps its old fallback).
 */
export function pickMediaNamedInReply<T extends { url?: unknown; caption?: unknown }>(
  reply: string | null | undefined,
  media: T[] | null | undefined,
): T[] {
  if (!reply || !Array.isArray(media) || media.length === 0) return [];
  const text = reply.toLowerCase();
  const flat = normalizeName(reply);
  const replyBlocks = new Set(blockRefs(reply));
  const captionOf = (m: T) => (typeof m?.caption === 'string' ? m.caption : '');
  const blockPos = (cap: string): number => {
    let best = -1;
    for (const b of blockRefs(cap)) {
      if (!replyBlocks.has(b)) continue;
      const at = text.search(new RegExp(`(^|[^0-9])${b.replace('/', '\\s*/\\s*')}([^0-9]|$)`));
      if (at >= 0 && (best < 0 || at < best)) best = at;
    }
    return best;
  };
  const namePos = (cap: string): number => {
    const v = normalizeName(varietyName(cap));
    if (v.length < 3) return -1;
    return flat.indexOf(v);
  };
  const byBlock = media.map((m) => blockPos(captionOf(m)));
  const useBlocks = byBlock.some((p) => p >= 0);
  const pos = useBlocks ? byBlock : media.map((m) => namePos(captionOf(m)));
  return media
    .map((m, i) => ({ m, p: pos[i], i }))
    .filter((x) => x.p >= 0)
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .map((x) => x.m);
}
