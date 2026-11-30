/**
 * Pure parts of the lead context pack (CONTRACT §13, spec §3.2): the cache version key, message
 * rendering (voice notes), the pack brief and `toModelText`. AssistantPackService does the SQL.
 */
import { createHash } from 'node:crypto';
import type { LeadPack, LeadPackMessage, SourceChip } from './assistant.types.js';

export const PACK_LIMITS = {
  messages: 12,
  messageChars: 240,
  notes: 5,
  noteChars: 200,
  calls: 3,
  transcriptChars: 600,
  openTasks: 5,
  quotes: 3,
  modelChars: 2800,
  briefChars: 1200,
} as const;

export type PackDepth = 'card' | 'brief' | 'full';

const t = (v: unknown): string | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/**
 * `v = sha1(conversations.last_message_at || leads.updated_at || latest lead_notes.created_at || newest
 * task / follow-up / proforma updated_at)`: any new message, lead edit, note or work item changes the key.
 */
export function packVersion(parts: { lastMessageAt?: unknown; leadUpdatedAt?: unknown; lastNoteAt?: unknown; workAt?: unknown }): string {
  // workAt: the newest task / follow-up / proforma change on the lead (UI or bot, not only the agent).
  const work = t(parts.workAt);
  const raw = [t(parts.lastMessageAt) ?? '', t(parts.leadUpdatedAt) ?? '', t(parts.lastNoteAt) ?? '', ...(work ? [work] : [])].join('|');
  return createHash('sha1').update(raw).digest('hex').slice(0, 16);
}

export const packCacheKey = (orgId: string, leadId: string, depth: PackDepth, v: string) => `assistant:pack:${orgId}:${leadId}:${depth}:${v}`;
export const panelCacheKey = (orgId: string, leadId: string, v: string) => `assistant:panel:${orgId}:${leadId}:${v}`;

export const clip = (v: unknown, n: number): string => {
  const s = String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

export type RawMessageRow = {
  id: string;
  sender_type: string;
  content: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string | Date;
  is_internal?: boolean | null;
};

const PLACEHOLDER = /^\[(audio|image|video|document|sticker|ptt|voice|media)\]$/i;

function mediaKind(meta: Record<string, unknown>, raw: string): LeadPackMessage['kind'] {
  const mt = String(meta.mediaType ?? meta.type ?? '').toLowerCase();
  const ph = raw.trim().toLowerCase();
  if (mt === 'audio' || mt === 'ptt' || mt === 'voice' || mt.startsWith('audio/') || ph === '[audio]' || ph === '[ptt]' || ph === '[voice]') return 'voice';
  if (mt === 'image' || mt === 'video' || mt === 'gif' || mt.startsWith('image/') || mt.startsWith('video/') || ph === '[image]' || ph === '[video]') return 'photo';
  if (mt === 'document' || mt.startsWith('application/') || ph === '[document]') return 'doc';
  return 'text';
}

/** Message text: JSON {message} unwrapped; the bot's own photo sends reduced to a tag. */
function plainText(raw: string): string {
  const s = raw.trim();
  if (s.startsWith('{')) {
    try {
      const j = JSON.parse(s) as Record<string, unknown>;
      const msg = typeof j.message === 'string' ? j.message : typeof j.text === 'string' ? j.text : '';
      const images = Array.isArray(j.images) ? j.images.length : 0;
      return [msg, images ? `[sent ${images} photo(s)]` : ''].filter(Boolean).join(' ').trim();
    } catch {
      /* not JSON */
    }
  }
  return s;
}

/**
 * One stored row as a pack message. Voice notes: `'[voice note] ' + transcript` when the Evolution
 * ingest saved one (`metadata.transcript`), else `'[voice note, not transcribed]'`; kind 'voice'.
 */
export function packMessage(r: RawMessageRow): LeadPackMessage {
  const meta = (r.metadata && typeof r.metadata === 'object' ? r.metadata : {}) as Record<string, unknown>;
  const raw = String(r.content ?? '');
  const kind = mediaKind(meta, raw);
  const from: LeadPackMessage['from'] = r.sender_type === 'customer' ? 'customer' : r.sender_type === 'ai' || r.sender_type === 'bot' ? 'bot' : 'us';
  let text: string;
  if (kind === 'voice') {
    const transcript = typeof meta.transcript === 'string' ? meta.transcript.trim() : '';
    text = transcript ? `[voice note] ${transcript}` : '[voice note, not transcribed]';
  } else {
    const body = PLACEHOLDER.test(raw.trim()) ? '' : plainText(raw);
    const caption = body && !PLACEHOLDER.test(body) ? body : '';
    text = kind === 'photo' ? `[photo]${caption ? ` ${caption}` : ''}` : kind === 'doc' ? `[document]${caption ? ` ${caption}` : ''}` : body;
  }
  return { id: String(r.id), from, at: t(r.created_at) ?? new Date(0).toISOString(), text: clip(text, PACK_LIMITS.messageChars), kind };
}

const when = (iso: string | null | undefined) => (iso ? iso.slice(0, 16).replace('T', ' ') : '');

/** The pack brief for the Focus lead (≤ 1200 chars): the lines a person would read first. */
export function packBrief(pack: LeadPack, maxChars: number = PACK_LIMITS.briefChars): string {
  const c = pack.card;
  const lines: string[] = [];
  lines.push(`${c.displayName}${c.stage ? ` · ${c.stage}` : ''}${c.city ? ` · ${c.city}` : ''}${c.assignedToName ? ` · with ${c.assignedToName}` : ''}`);
  const chat = c.aiStatus === 'active' ? 'bot-active' : c.aiAutoResumeAt ? `soft-paused until ${when(c.aiAutoResumeAt)}` : 'human-owned';
  lines.push(`Chat: ${chat}${pack.signals.length ? ` · Signals: ${pack.signals.join(', ')}` : ''}`);
  if (pack.handoff) lines.push(`Handed over ${when(pack.handoff.at)}: ${clip(pack.handoff.reason, 120)}`);
  if (pack.wants.products.length || pack.wants.productInterest) lines.push(`Wants: ${[...pack.wants.products, pack.wants.productInterest].filter(Boolean).join(', ')}`);
  if (pack.memory.summary) lines.push(`Summary: ${clip(pack.memory.summary, 300)}`);
  for (const p of pack.commitments.filter((x) => x.by === 'us').slice(0, 2)) lines.push(`We promised: ${clip(p.text, 100)}${p.dueAt ? ` by ${when(p.dueAt)}` : ''}`);
  for (const q of pack.quotes.slice(0, 1)) lines.push(`Quote ${q.number || ''} ${q.status}${q.total ? ` ${q.currency || ''} ${q.total}` : ''}${q.sentAt ? ` sent ${when(q.sentAt)}` : ''}`.replace(/\s+/g, ' '));
  for (const task in pack.openTasks.slice(0, 2)) {
    const tk = pack.openTasks[Number(task)];
    lines.push(`Open task: ${clip(tk.title, 80)}${tk.dueAt ? ` due ${when(tk.dueAt)}` : ''}${tk.overdue ? ' (overdue)' : ''}`);
  }
  if (pack.calls[0]) lines.push(`Last call ${when(pack.calls[0].at)}${pack.calls[0].outcome ? ` ${pack.calls[0].outcome}` : ''}${pack.calls[0].summary ? `: ${clip(pack.calls[0].summary, 120)}` : ''}`);
  const lastCustomer = [...pack.lastMessages].reverse().find((m) => m.from === 'customer');
  if (lastCustomer) lines.push(`Customer said (${when(lastCustomer.at)}): "${clip(lastCustomer.text, 160)}"`);
  if (pack.pricing.observed[0]) {
    const o = pack.pricing.observed[0];
    lines.push(`Quoted before: ${o.name} ${o.min}–${o.max}${o.unit ? `/${o.unit}` : ''} (${o.count})`);
  }
  if (pack.bestWindow) lines.push(`Usually replies ${pack.bestWindow}`);
  let out = lines.join('\n');
  if (out.length > maxChars) out = `${out.slice(0, maxChars - 1)}…`;
  return out;
}

/**
 * Labelled English block for the model (≤ maxChars). Customer text is always quoted and labelled
 * "customer said"; our side is "we said" / "bot said".
 */
export function toModelText(pack: LeadPack, maxChars: number = PACK_LIMITS.modelChars): string {
  const parts: string[] = [packBrief(pack, 900)];
  if (pack.memory.facts.length) parts.push(`Facts: ${pack.memory.facts.slice(0, 6).map((f) => clip(f, 90)).join('; ')}`);
  if (pack.notes.length) parts.push(`Notes:\n${pack.notes.slice(0, 3).map((n) => `- ${when(n.at)} ${n.byName || ''}: ${clip(n.text, 140)}`).join('\n')}`);
  if (pack.lastMessages.length) {
    parts.push(
      `Last messages:\n${pack.lastMessages
        .slice(-8)
        .map((m) => `- ${when(m.at)} ${m.from === 'customer' ? 'customer said' : m.from === 'bot' ? 'bot said' : 'we said'}: "${clip(m.text, 160)}"`)
        .join('\n')}`,
    );
  }
  if (pack.pricing.listed.length) parts.push(`List prices: ${pack.pricing.listed.slice(0, 5).map((p) => `${p.name} ${p.listPrice ?? '?'}${p.unit ? `/${p.unit}` : ''}`).join('; ')}`);
  if (pack.pricing.authority) parts.push(`Authority: max discount ${pack.pricing.authority.maxDiscountPercent ?? '?'}%`);
  if (pack.stock?.length) parts.push(`Stock: ${pack.stock.slice(0, 4).map((s) => `${s.lot} ${s.sqft} sqft${s.location ? ` ${s.location}` : ''}`).join('; ')}`);
  let out = parts.join('\n');
  if (out.length > maxChars) out = `${out.slice(0, maxChars - 1)}…`;
  return out;
}

/** A source chip for a pack row. */
export const chip = (type: SourceChip['type'], id?: string | null, at?: string | null, excerpt?: string | null): SourceChip => ({
  type,
  id: id ?? undefined,
  at: at ?? undefined,
  excerpt: excerpt ? clip(excerpt, 120) : undefined,
  state: excerpt ? 'excerpt' : id ? 'link' : 'unavailable',
});
