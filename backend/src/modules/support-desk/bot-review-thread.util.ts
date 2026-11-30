/**
 * Bot review v2 (F3): the picture of the chat on every card, so the reviewer sees what the AI saw.
 * Pure: messages → which ones to show → pages → HTML (rendered to JPEG by bot-review-image.service).
 * Colours from design/tokens.json (warm greige). Texts come from the group bot messages (bt).
 */
import { bt } from '../block-bot/group-bot-lang.js';

export type ThreadWho = 'customer' | 'new_ai' | 'old_ai' | 'staff' | 'other';

export type ThreadMedia = {
  kind: 'image' | 'video' | 'document' | 'audio' | 'sticker' | 'other';
  /** File name / product names. */
  label?: string | null;
  /** A small data: URL (customer photos only), else a labelled chip. */
  thumb?: string | null;
};

export type ThreadMsg = {
  id: string;
  at: string;
  who: ThreadWho;
  /** Staff: the member's name. */
  name?: string | null;
  text: string;
  media?: ThreadMedia | null;
  /** The reply this card is about (all messages of the reviewed turn). */
  reviewed?: boolean;
};

export type ThreadImageInput = {
  customer: string;
  channel: string;
  /** The workspace's WhatsApp number the chat came in on. */
  inboundNumber?: string | null;
  messages: ThreadMsg[];
  /** Older messages of the chat that are not on the picture. */
  earlierHidden: number;
  /** "What the AI knew" lines (customer file, handbook topics, products). Empty = no box. */
  knew?: string[];
  timeZone?: string;
};

/** Warm greige tokens (design/tokens.json ramps). */
export const THREAD_COLORS = {
  page: '#F1EEE7', // stone.1
  card: '#FBFAF6', // stone.0
  border: '#E8E3D8', // stone.2
  text: '#16203F', // stone.9
  muted: '#757A8C', // stone.6
  header: '#16296B', // navy.6
  onHeader: '#FBFAF6',
  ours: '#EAF2EF', // jade.0
  oursBorder: '#B0CFC3', // jade.2
  staff: '#FBF6EA', // gold.0
  staffBorder: '#EBD49C', // gold.2
  reviewed: '#16296B', // navy.6
  knew: '#F7F1E3', // brass.0
  knewBorder: '#DCC594', // brass.2
  chip: '#E8E3D8', // stone.2
} as const;

/** Image width (px): readable on a phone at full width. */
export const THREAD_WIDTH = 1080;
const PAGE_BUDGET_PX = 2600;
const CHARS_PER_LINE = 40;
const LINE_PX = 44;

// ───────────────────────────── Which messages ─────────────────────────────

export type ThreadWindowOptions = {
  /** Most messages on the picture (setting, 6 – 30). */
  cap: number;
  /** At least this many when the episode is shorter (default 12). */
  min?: number;
  /** A silence this long starts a new episode (default 3 days). */
  episodeGapHours?: number;
};

/**
 * From the customer's first message of the current episode (a new episode starts after a long
 * silence), or the last `min` messages, whichever reaches further back; never more than `cap`.
 * `all` is oldest first and ends with the reviewed reply. Returns the first index to show.
 */
export function threadWindowStart(all: Array<{ at: string; who: ThreadWho }>, o: ThreadWindowOptions): number {
  if (!all.length) return 0;
  const cap = Math.max(1, Math.round(o.cap));
  const min = Math.min(cap, o.min ?? 12);
  const gapMs = (o.episodeGapHours ?? 72) * 3600_000;
  let episode = 0;
  for (let i = all.length - 1; i > 0; i--) {
    if (Date.parse(all[i].at) - Date.parse(all[i - 1].at) >= gapMs) {
      episode = i;
      break;
    }
  }
  // The episode starts at its first customer message when the business wrote first.
  while (episode < all.length - 1 && all[episode].who !== 'customer') episode++;
  const byMin = Math.max(0, all.length - min);
  const start = Math.min(episode, byMin);
  return Math.max(start, all.length - cap);
}

/** Estimated height of one bubble (px) for the page split; the renderer measures the real one. */
export function bubbleHeight(m: ThreadMsg): number {
  const lines = String(m.text || '')
    .split('\n')
    .reduce((n, l) => n + Math.max(1, Math.ceil([...l].length / CHARS_PER_LINE)), 0);
  const textLines = m.text ? lines : 0;
  const media = m.media ? (m.media.thumb ? 260 : 64) : 0;
  return 86 + textLines * LINE_PX + media + (m.reviewed ? 40 : 0);
}

/**
 * At most `maxPages` pictures, oldest part first; the reviewed reply is always on the last one.
 * Messages that still do not fit drop from the oldest end and are counted as not shown.
 */
export function threadPages(messages: ThreadMsg[], o: { maxPages?: number; budgetPx?: number; firstPageExtraPx?: number } = {}): { pages: ThreadMsg[][]; dropped: number } {
  const maxPages = o.maxPages ?? 2;
  // The "What the AI knew" box sits on the first picture; keep room for it on every page (simple, safe).
  const budget = (o.budgetPx ?? PAGE_BUDGET_PX) - (o.firstPageExtraPx ?? 0);
  const pages: ThreadMsg[][] = [];
  let i = messages.length - 1;
  while (i >= 0 && pages.length < maxPages) {
    const page: ThreadMsg[] = [];
    let used = 0;
    while (i >= 0) {
      const h = bubbleHeight(messages[i]);
      if (page.length && used + h > budget) break;
      page.unshift(messages[i]);
      used += h;
      i--;
    }
    pages.unshift(page);
  }
  return { pages, dropped: i + 1 };
}

// ───────────────────────────── HTML ─────────────────────────────

export function escapeHtml(s: string): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function dayOf(at: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone, day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(at));
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
}

function timeOf(at: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at));
  } catch {
    return new Date(at).toISOString().slice(11, 16);
  }
}

/** Who wrote it, as shown above the bubble. */
export function whoLabel(m: ThreadMsg): string {
  if (m.who === 'customer') return bt('sd.review.img.customer');
  if (m.who === 'new_ai') return bt('sd.review.img.newAi');
  if (m.who === 'old_ai') return bt('sd.review.img.oldAi');
  if (m.who === 'staff') return m.name?.trim() || bt('sd.review.img.staff');
  return bt('sd.review.img.business');
}

function mediaHtml(md: ThreadMedia): string {
  const key =
    md.kind === 'image'
      ? 'sd.review.img.photo'
      : md.kind === 'video'
        ? 'sd.review.img.video'
        : md.kind === 'audio'
          ? 'sd.review.img.voice'
          : md.kind === 'document'
            ? 'sd.review.img.document'
            : md.kind === 'sticker'
              ? 'sd.review.img.sticker'
              : 'sd.review.img.file';
  const label = `${bt(key as any)}${md.label ? `: ${md.label}` : ''}`;
  if (md.thumb && /^data:image\/(jpeg|png|webp);base64,/.test(md.thumb)) {
    return `<div class="thumb"><img src="${md.thumb}" alt=""/><div class="chip">${escapeHtml(label)}</div></div>`;
  }
  return `<div class="chip">${escapeHtml(label)}</div>`;
}

/** One picture of the thread (page `pageNo` of `pageCount`). */
export function threadHtml(input: ThreadImageInput, page: ThreadMsg[], pageNo = 1, pageCount = 1): string {
  const tz = input.timeZone || 'Asia/Kolkata';
  const c = THREAD_COLORS;
  const parts: string[] = [];
  const header = [
    `<div class="title">${escapeHtml(input.customer)}</div>`,
    `<div class="sub">${escapeHtml(
      [input.channel, input.inboundNumber ? bt('sd.review.img.via', { number: input.inboundNumber }) : '', pageCount > 1 ? bt('sd.review.img.part', { n: pageNo, total: pageCount }) : '']
        .filter(Boolean)
        .join(' · '),
    )}</div>`,
  ].join('');
  parts.push(`<header>${header}</header>`);
  if (pageNo === 1 && input.earlierHidden > 0) parts.push(`<div class="note">${escapeHtml(bt('sd.review.img.earlier', { n: input.earlierHidden }))}</div>`);
  if (pageNo === 1 && input.knew?.length) {
    parts.push(
      `<div class="knew"><div class="knew-title">${escapeHtml(bt('sd.review.img.knew'))}</div>${input.knew
        .slice(0, 8)
        .map((l) => `<div class="knew-line">${escapeHtml(l)}</div>`)
        .join('')}</div>`,
    );
  }
  let lastDay = '';
  for (const m of page) {
    const day = dayOf(m.at, tz);
    if (day !== lastDay) {
      parts.push(`<div class="day"><span>${escapeHtml(day)}</span></div>`);
      lastDay = day;
    }
    const side = m.who === 'customer' ? 'left' : 'right';
    const kind = m.who === 'customer' ? 'cust' : m.who === 'staff' ? 'staff' : 'ours';
    parts.push(
      `<div class="row ${side}"><div class="bubble ${kind}${m.reviewed ? ' reviewed' : ''}">` +
        (m.reviewed ? `<div class="flag">${escapeHtml(bt('sd.review.img.reviewed'))}</div>` : '') +
        `<div class="who">${escapeHtml(whoLabel(m))}</div>` +
        (m.media ? mediaHtml(m.media) : '') +
        (m.text ? `<div class="text">${escapeHtml(m.text)}</div>` : '') +
        `<div class="time">${escapeHtml(timeOf(m.at, tz))}</div></div></div>`,
    );
  }
  const font = `"Noto Sans", "Noto Sans Devanagari", "Inter", system-ui, -apple-system, "Segoe UI", "Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
  return `<!doctype html><html><head><meta charset="utf-8"/><style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:${c.page};width:${THREAD_WIDTH}px}
body{font-family:${font};color:${c.text};font-size:30px;line-height:1.42;padding:0 0 28px}
header{background:${c.header};color:${c.onHeader};padding:26px 40px 22px}
.title{font-size:36px;font-weight:700;overflow-wrap:anywhere}
.sub{font-size:24px;opacity:.85;margin-top:4px;overflow-wrap:anywhere}
.note{margin:22px 40px 0;text-align:center;color:${c.muted};font-size:24px}
.knew{margin:22px 40px 6px;background:${c.knew};border:2px solid ${c.knewBorder};border-radius:20px;padding:18px 24px}
.knew-title{font-weight:700;font-size:26px;margin-bottom:6px}
.knew-line{font-size:25px;overflow-wrap:anywhere}
.day{text-align:center;margin:26px 0 8px}
.day span{background:${c.card};border:1px solid ${c.border};border-radius:14px;padding:4px 16px;font-size:22px;color:${c.muted}}
.row{display:flex;padding:8px 40px}
.row.left{justify-content:flex-start}.row.right{justify-content:flex-end}
.bubble{max-width:78%;border-radius:22px;padding:14px 22px 10px;border:2px solid ${c.border};background:${c.card}}
.bubble.ours{background:${c.ours};border-color:${c.oursBorder}}
.bubble.staff{background:${c.staff};border-color:${c.staffBorder}}
.bubble.reviewed{border:5px solid ${c.reviewed};box-shadow:0 0 0 6px rgba(22,41,107,.12)}
.flag{display:inline-block;background:${c.reviewed};color:${c.onHeader};font-size:21px;font-weight:700;border-radius:10px;padding:2px 12px;margin-bottom:6px}
.who{font-size:22px;font-weight:700;color:${c.muted};margin-bottom:2px}
.text{white-space:pre-wrap;overflow-wrap:anywhere;word-break:normal}
.time{text-align:right;font-size:21px;color:${c.muted};margin-top:4px}
.chip{display:inline-block;background:${c.chip};border-radius:12px;padding:4px 14px;font-size:24px;margin:4px 0;overflow-wrap:anywhere}
.thumb img{display:block;max-width:420px;max-height:240px;border-radius:14px;margin:4px 0}
</style></head><body>${parts.join('')}</body></html>`;
}

/** The whole picture set: window already picked; split into pages, HTML per page. */
export function threadImagePages(input: ThreadImageInput, o: { maxPages?: number } = {}): { html: string[]; dropped: number } {
  const knewPx = input.knew?.length ? 80 + input.knew.length * 40 : 0;
  const { pages, dropped } = threadPages(input.messages, { maxPages: o.maxPages ?? 2, firstPageExtraPx: knewPx });
  const withHidden = { ...input, earlierHidden: input.earlierHidden + dropped };
  return { html: pages.map((p, i) => threadHtml(withHidden, p, i + 1, pages.length)), dropped };
}

// ───────────────────────────── "What the AI knew" ─────────────────────────────

/** Short lines for the box: the customer file the turn used, the handbook topics and products it looked up. */
export function knewLines(o: { customerFile?: string | null; facts?: Record<string, unknown> | null; handbookTopics?: string[]; productsFound?: string[] }): string[] {
  const out: string[] = [];
  const file = String(o.customerFile ?? '').trim();
  if (file) {
    for (const l of file.split('\n').map((x) => x.replace(/^[-•*]\s*/, '').trim()).filter(Boolean).slice(0, 5)) out.push(l.length > 120 ? `${l.slice(0, 119)}…` : l);
  } else if (o.facts && typeof o.facts === 'object') {
    for (const [k, v] of Object.entries(o.facts).slice(0, 12)) {
      const val = v && typeof v === 'object' ? ((v as any).value ?? (v as any).text ?? null) : v;
      if (val === null || val === undefined || val === '' || typeof val === 'object') continue;
      out.push(`${k.replace(/_/g, ' ')}: ${String(val).slice(0, 80)}`);
      if (out.length >= 5) break;
    }
  }
  if (o.handbookTopics?.length) out.push(`${bt('sd.review.v3.topics', { names: o.handbookTopics.slice(0, 4).join(', ') })}`);
  if (o.productsFound?.length) out.push(`${bt('sd.review.v3.products', { names: o.productsFound.slice(0, 4).join(', ') })}`);
  return out;
}
