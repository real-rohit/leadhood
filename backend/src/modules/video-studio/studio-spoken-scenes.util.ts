/**
 * "A video I already have", full edit: the script came from what the person said, so it has no
 * scenes. The AI picks a few lines to cover with a picture or clip; this file holds the prompt,
 * the answer schema and the cleaning. The spoken lines are never changed. Pure: no database, no
 * providers.
 */
import type {
  StudioBrollKind,
  StudioBrollSlot,
  StudioScript,
  StudioTitleCard,
  StudioStickyNote,
} from './studio.types.js';

/** Most title cards one video gets (owner 2026-11-19: edits had no cards, only captions). */
export const SPOKEN_MAX_CARDS = 5;
const MAX_CARD_TITLE_CHARS = 32;
const MAX_CARD_KICKER_CHARS = 40;

export interface RawTitleCard {
  lineId?: unknown;
  title?: unknown;
  kicker?: unknown;
}

/** Most scenes one spoken video gets (the rest stays on the person). */
export const SPOKEN_MAX_SCENES = 5;
const MAX_DESCRIPTION_CHARS = 240;
const SPOKEN_KINDS: StudioBrollKind[] = ['ai_video', 'ai_image', 'product_photo', 'product_video'];

export interface RawSpokenScene {
  lineId?: unknown;
  kind?: unknown;
  description?: unknown;
  productRef?: unknown;
}

export const STUDIO_SPOKEN_SCENES_SCHEMA = {
  type: 'object',
  properties: {
    scenes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          lineId: { type: 'string' },
          kind: { type: 'string', enum: SPOKEN_KINDS },
          description: { type: 'string' },
          productRef: { type: 'string' },
        },
        required: ['lineId', 'kind', 'description'],
      },
    },
    cards: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          lineId: { type: 'string' },
          title: { type: 'string' },
          kicker: { type: 'string' },
        },
        required: ['lineId', 'title'],
      },
    },
    keywords: { type: 'array', items: { type: 'string' } },
    notes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          lineId: { type: 'string' },
          text: { type: 'string' },
          tag: { type: 'string' },
          color: { type: 'string', enum: ['yellow', 'green', 'pink', 'blue'] },
        },
        required: ['lineId', 'text'],
      },
    },
  },
  required: ['scenes', 'cards', 'keywords', 'notes'],
};

/** Most sticky notes in one video. */
export const SPOKEN_MAX_NOTES = 4;
const NOTE_COLORS = ['yellow', 'green', 'pink', 'blue'] as const;

export interface RawStickyNote {
  lineId?: unknown;
  text?: unknown;
  tag?: unknown;
  color?: unknown;
}

/** Most power words the captions light up (each one gets a pop and a small zoom). */
export const SPOKEN_MAX_KEYWORDS = 12;

/** How many title cards fit a script of this many lines: about one per three lines, 2..5. */
export function spokenCardCount(lines: number): number {
  return Math.max(lines >= 2 ? 2 : 1, Math.min(SPOKEN_MAX_CARDS, Math.round(lines / 3)));
}

/** How many scenes fit a script of this many lines: about one per three lines, 1..5. */
export function spokenSceneCount(lines: number): number {
  return Math.max(1, Math.min(SPOKEN_MAX_SCENES, Math.round(lines / 3)));
}

/** The prompt: the lines as they were said, the products the video may show. */
export function spokenScenesPrompt(
  script: Pick<StudioScript, 'lines' | 'language'>,
  opts: { business: string; products: Array<{ ref: string; name: string }>; guidance?: string[] },
): { system: string; user: string } {
  const count = spokenSceneCount(script.lines.length);
  const guidance = (opts.guidance ?? []).filter((g) => typeof g === 'string' && g.trim());
  const system = [
    `You are the video editor for ${opts.business || 'a small business'}. A person recorded a short social video; the lines below are what they said.`,
    `Pick up to ${count} lines to cover with a picture or a short clip that shows what the line talks about, so the video feels edited by a professional.`,
    'Never cover the first line (the person should be seen when they start) or two lines in a row.',
    'kind: ai_video for a moving shot, ai_image for a still, product_photo / product_video only for a product in the list (give its productRef).',
    'description: one plain English sentence of what is seen (no text on screen, no logos, no real people).',
    `Also write ${spokenCardCount(script.lines.length)} on-screen title cards (cards), like a professional reel editor: one on the first line (the hook), the rest on the key turns of the story (the problem, the answer, the call to action). Never two cards on lines next to each other.`,
    `keywords: ${Math.min(SPOKEN_MAX_KEYWORDS, Math.max(4, Math.round(script.lines.length * 0.7)))} power words or short phrases (1 to 3 words) the captions should light up, copied exactly as they are written in the lines (same script and spelling): the words a pro editor would pop on screen (the problem, the result, the product, the feeling). Spread them over the whole video.`,
    'notes: up to 4 sticky notes (2 to 4 when the video lists worries, steps, options or things to check; none when nothing is listed), all on ONE or TWO lines that list things, in the order said. Note text: 1 to 4 words in the spoken language and script, like a hand-written note ("Production hogi?", "Payment aayegi?"); tag: optional 1 to 2 small words above it (like "FACTORY", "ACCOUNTS"); color: yellow, green, pink or blue (mix them). Never add numbers or promises the line does not say.',
    'Card title: 1 to 4 punchy words that sum up the line (for example "FACTORY?" or "Family ko time"), in the language and script the person speaks, one emoji at the end is allowed. Card kicker: optional, 2 to 5 small words that set the scene (for example "Sunday · 1:30 PM"). Never copy the whole line; never add prices, numbers or promises the line does not have.',
    ...(guidance.length ? ['Follow the editing style the person picked (their skill):', ...guidance.map((g) => `- ${g}`)] : []),
  ].join('\n');
  const products = opts.products.length
    ? `Products the video may show:\n${opts.products.map((p) => `${p.ref}: ${p.name}`).join('\n')}`
    : 'No products are named for this video: use ai_video or ai_image.';
  const user = [
    `Spoken language: ${script.language || 'unknown'}.`,
    'Lines (id: text):',
    ...script.lines.map((l) => `${l.id}: ${l.text}`),
    products,
  ].join('\n');
  return { system, user };
}

/**
 * The AI's scenes cleaned: known lines only, one scene per line, never the first line, the kinds
 * above, product scenes only with a known product, at most `spokenSceneCount` of them.
 */
export function spokenScenesFrom(
  raw: RawSpokenScene[] | null | undefined,
  script: Pick<StudioScript, 'lines'>,
  productRefs: Record<string, string>,
): StudioBrollSlot[] {
  const order = new Map(script.lines.map((l, i) => [l.id, i]));
  const firstId = script.lines[0]?.id;
  const max = spokenSceneCount(script.lines.length);
  const used = new Set<string>();
  const out: StudioBrollSlot[] = [];
  for (const s of Array.isArray(raw) ? raw : []) {
    if (out.length >= max) break;
    const lineId = typeof s?.lineId === 'string' ? s.lineId.trim() : '';
    if (!order.has(lineId) || lineId === firstId || used.has(lineId)) continue;
    let kind = SPOKEN_KINDS.includes(s.kind as StudioBrollKind) ? (s.kind as StudioBrollKind) : 'ai_video';
    const ref = typeof s.productRef === 'string' ? s.productRef.trim().toUpperCase() : '';
    const productId = productRefs[ref] ?? null;
    if ((kind === 'product_photo' || kind === 'product_video') && !productId) kind = 'ai_image';
    const description = (typeof s.description === 'string' ? s.description : '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_DESCRIPTION_CHARS);
    if (!description && !productId) continue;
    used.add(lineId);
    out.push({
      id: '',
      lineId,
      kind,
      description,
      productId: kind === 'product_photo' || kind === 'product_video' ? productId : null,
      startPct: 0,
      endPct: 1,
    });
  }
  // Two scenes in a row hide the person too long: the later one is dropped.
  out.sort((a, b) => order.get(a.lineId)! - order.get(b.lineId)!);
  const spaced: StudioBrollSlot[] = [];
  for (const slot of out) {
    const prev = spaced[spaced.length - 1];
    if (prev && order.get(slot.lineId)! - order.get(prev.lineId)! < 2) continue;
    spaced.push(slot);
  }
  return spaced.map((s, i) => ({ ...s, id: `s${i + 1}` }));
}

const tokens = (s: string): string[] =>
  s
    .toLocaleLowerCase()
    .normalize('NFC')
    .split(/\s+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\p{M}]+$/gu, ''))
    .filter(Boolean);

/**
 * The AI's power words cleaned: 1–3 words each, only ones the person really says (in the same
 * order, in one line), no repeats, at most SPOKEN_MAX_KEYWORDS.
 */
export function spokenKeywordsFrom(raw: unknown, script: Pick<StudioScript, 'lines'>): string[] {
  const lines = script.lines.map((l) => tokens(l.text).join(' '));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of Array.isArray(raw) ? raw : []) {
    if (out.length >= SPOKEN_MAX_KEYWORDS) break;
    if (typeof k !== 'string') continue;
    const t = tokens(k);
    if (!t.length || t.length > 3) continue;
    const key = t.join(' ');
    if (seen.has(key)) continue;
    if (!lines.some((l) => ` ${l} `.includes(` ${key} `))) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

/**
 * The AI's sticky notes cleaned: known lines only, short texts, at most two lines and
 * SPOKEN_MAX_NOTES in all, in line order, no number the line does not say.
 */
export function spokenStickyNotesFrom(raw: unknown, script: Pick<StudioScript, 'lines'>): StudioStickyNote[] {
  const order = new Map(script.lines.map((l, i) => [l.id, i]));
  const lineText = new Map(script.lines.map((l) => [l.id, l.text]));
  const out: StudioStickyNote[] = [];
  const lines = new Set<string>();
  for (const n of (Array.isArray(raw) ? raw : []) as RawStickyNote[]) {
    if (out.length >= SPOKEN_MAX_NOTES) break;
    const lineId = typeof n?.lineId === 'string' ? n.lineId.trim() : '';
    if (!order.has(lineId)) continue;
    if (!lines.has(lineId) && lines.size >= 2) continue;
    const text = cardText(n.text, 28);
    if (!text || text.split(' ').length > 5) continue;
    const tag = cardText(n.tag, 18);
    const said = lineText.get(lineId) ?? '';
    if (`${text} ${tag}`.match(/\d+/g)?.some((d) => !said.includes(d))) continue;
    const color = NOTE_COLORS.includes(n.color as never)
      ? (n.color as StudioStickyNote['color'])
      : NOTE_COLORS[out.length % NOTE_COLORS.length];
    lines.add(lineId);
    out.push({ lineId, text, ...(tag ? { tag } : {}), color });
  }
  return out.sort((a, b) => order.get(a.lineId)! - order.get(b.lineId)!);
}

const cardText = (v: unknown, max: number): string =>
  (typeof v === 'string' ? v : '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim()
    .slice(0, max)
    .trim();

/**
 * The AI's title cards cleaned: known lines only, one card per line, never on lines next to each
 * other, short texts, at most `spokenCardCount` of them, in line order. A card may not bring in a
 * number the line does not say (no invented prices or dates).
 */
export function spokenTitleCardsFrom(
  raw: RawTitleCard[] | null | undefined,
  script: Pick<StudioScript, 'lines'>,
): StudioTitleCard[] {
  const order = new Map(script.lines.map((l, i) => [l.id, i]));
  const lineText = new Map(script.lines.map((l) => [l.id, l.text]));
  const max = spokenCardCount(script.lines.length);
  const byLine = new Map<string, StudioTitleCard>();
  for (const c of Array.isArray(raw) ? raw : []) {
    const lineId = typeof c?.lineId === 'string' ? c.lineId.trim() : '';
    if (!order.has(lineId) || byLine.has(lineId)) continue;
    const title = cardText(c.title, MAX_CARD_TITLE_CHARS);
    if (!title) continue;
    const kicker = cardText(c.kicker, MAX_CARD_KICKER_CHARS);
    const said = lineText.get(lineId) ?? '';
    const invented = `${title} ${kicker}`.match(/\d+/g)?.some((n) => !said.includes(n));
    if (invented) continue;
    byLine.set(lineId, { lineId, title, ...(kicker ? { kicker } : {}) });
  }
  const sorted = [...byLine.values()].sort((a, b) => order.get(a.lineId)! - order.get(b.lineId)!);
  const spaced: StudioTitleCard[] = [];
  for (const card of sorted) {
    const prev = spaced[spaced.length - 1];
    if (prev && order.get(card.lineId)! - order.get(prev.lineId)! < 2) continue;
    spaced.push(card);
    if (spaced.length >= max) break;
  }
  return spaced;
}
