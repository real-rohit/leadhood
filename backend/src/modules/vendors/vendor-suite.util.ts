/**
 * Pure helpers for the vendor suite (be-core): offering merges, verdict rules, duplicates, CSV and
 * list cursors. No DB, no AI — covered by vendor-suite.util.spec.ts.
 */
import type {
  VendorMediaRef,
  VendorOfferingEvidence,
  VendorProfileStatus,
  VendorVerdict,
} from '../../core/database/schema/vendors.js';
import { VENDOR_KEEP_VERDICTS, VENDOR_REMOVE_VERDICTS, VENDOR_VERDICTS } from './vendor-suite.types.js';

/** Offering evidence is kept to the newest few, deduped by kind + ref. */
export const VENDOR_EVIDENCE_MAX = 10;
/** Offering media refs are kept to the newest few, deduped by storage key / url. */
export const VENDOR_OFFERING_MEDIA_MAX = 20;

// ── Evidence / media merges ───────────────────────────────────────────────────────────────────

const evidenceKey = (e: VendorOfferingEvidence) => `${e.kind}|${e.ref ?? ''}`;

/**
 * Old evidence plus new, deduped by kind+ref (the newer excerpt wins), newest kept when over `max`.
 * Order: oldest first, so the newest are at the end.
 */
export function mergeEvidence(
  current: VendorOfferingEvidence[] | null | undefined,
  incoming: Array<VendorOfferingEvidence | null | undefined> | null | undefined,
  max = VENDOR_EVIDENCE_MAX,
): VendorOfferingEvidence[] {
  const out = new Map<string, VendorOfferingEvidence>();
  for (const e of [...(Array.isArray(current) ? current : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    if (!e || typeof e !== 'object' || !e.kind) continue;
    const clean: VendorOfferingEvidence = {
      kind: e.kind,
      ref: e.ref ? String(e.ref).slice(0, 200) : null,
      excerpt: e.excerpt ? String(e.excerpt).replace(/\s+/g, ' ').trim().slice(0, 300) || null : null,
    };
    const k = evidenceKey(clean);
    if (out.has(k)) out.delete(k); // re-insert at the end: newest last
    out.set(k, clean);
  }
  const list = [...out.values()];
  return list.length > max ? list.slice(list.length - max) : list;
}

const mediaKey = (m: VendorMediaRef) => m.storageKey || m.url || m.messageId || '';

/** Media refs deduped by storage key / url / message id, newest kept when over `max`. */
export function mergeMediaRefs(
  current: VendorMediaRef[] | null | undefined,
  incoming: VendorMediaRef[] | null | undefined,
  max = VENDOR_OFFERING_MEDIA_MAX,
): VendorMediaRef[] {
  const out = new Map<string, VendorMediaRef>();
  for (const m of [...(Array.isArray(current) ? current : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    if (!m || typeof m !== 'object') continue;
    const k = mediaKey(m);
    if (!k || out.has(k)) continue;
    out.set(k, m);
  }
  const list = [...out.values()];
  return list.length > max ? list.slice(list.length - max) : list;
}

// ── AI offering re-record: people's edits win ────────────────────────────────────────────────

export interface OfferingMergeExisting {
  status: string;
  reviewedAt: Date | null;
  grade: string | null;
  sizes: string | null;
  thickness: string | null;
  quantity: string | null;
  rate: string | null;
  rateUnit: string | null;
  currency: string | null;
  notes: string | null;
  categoryLabel: string | null;
  quotedAt: Date | null;
  evidence: VendorOfferingEvidence[] | null;
  mediaRefs: VendorMediaRef[] | null;
  sourceMessageId: string | null;
  confidence: number | null;
}

export interface OfferingMergeIncoming {
  grade: string | null;
  sizes: string | null;
  thickness: string | null;
  quantity: string | null;
  rate: string | null;
  rateUnit: string | null;
  currency: string | null;
  notes: string | null;
  categoryLabel?: string | null;
  quotedAt: Date | null;
  evidence: VendorOfferingEvidence | null;
  mediaRefs: VendorMediaRef[];
  sourceMessageId: string | null;
  confidence: number | null;
}

export type OfferingMergePatch = Partial<{
  grade: string | null;
  sizes: string | null;
  thickness: string | null;
  quantity: string | null;
  rate: string | null;
  rateUnit: string | null;
  currency: string | null;
  notes: string | null;
  categoryLabel: string | null;
  quotedAt: Date | null;
  evidence: VendorOfferingEvidence[];
  mediaRefs: VendorMediaRef[];
  sourceMessageId: string | null;
  confidence: number | null;
}>;

/** A confirmed or reviewed offering belongs to people: the AI only adds evidence / media to it. */
export function offeringLocked(o: { status: string; reviewedAt: Date | null }): boolean {
  return o.status === 'confirmed' || !!o.reviewedAt;
}

/**
 * What an AI re-record of an existing offering may change.
 * - Locked (confirmed / reviewed): evidence and media only.
 * - Draft: empty fields are filled; a rate with a NEWER quoted_at replaces the old rate (and its
 *   unit / currency); evidence and media are merged.
 * Returns only the keys that change.
 */
export function mergeAiOffering(existing: OfferingMergeExisting, incoming: OfferingMergeIncoming): OfferingMergePatch {
  const patch: OfferingMergePatch = {};
  const evidence = mergeEvidence(existing.evidence, [incoming.evidence]);
  if (JSON.stringify(evidence) !== JSON.stringify(existing.evidence ?? [])) patch.evidence = evidence;
  const media = mergeMediaRefs(existing.mediaRefs, incoming.mediaRefs);
  if (media.length !== (existing.mediaRefs ?? []).length) patch.mediaRefs = media;
  if (offeringLocked(existing)) return patch;

  const textKeys = ['grade', 'sizes', 'thickness', 'quantity', 'notes', 'categoryLabel'] as const;
  for (const k of textKeys) {
    const v: string | null = incoming[k] ?? null;
    if (existing[k] == null && v != null) patch[k] = v;
  }

  const newer =
    incoming.rate != null &&
    incoming.quotedAt != null &&
    (existing.quotedAt == null || incoming.quotedAt.getTime() > existing.quotedAt.getTime());
  if (newer) {
    if (incoming.rate !== existing.rate) patch.rate = incoming.rate;
    const unit = incoming.rateUnit ?? existing.rateUnit;
    if (unit !== existing.rateUnit) patch.rateUnit = unit;
    const cur = incoming.currency ?? existing.currency;
    if (cur !== existing.currency) patch.currency = cur;
    patch.quotedAt = incoming.quotedAt;
  } else {
    if (existing.rate == null && incoming.rate != null) {
      patch.rate = incoming.rate;
      if (existing.quotedAt == null && incoming.quotedAt) patch.quotedAt = incoming.quotedAt;
    }
    if (existing.rateUnit == null && incoming.rateUnit != null) patch.rateUnit = incoming.rateUnit;
    if (existing.currency == null && incoming.currency != null) patch.currency = incoming.currency;
  }
  if (existing.sourceMessageId == null && incoming.sourceMessageId) patch.sourceMessageId = incoming.sourceMessageId;
  if (existing.confidence == null && incoming.confidence != null) patch.confidence = incoming.confidence;
  return patch;
}

// ── Verdict ──────────────────────────────────────────────────────────────────────────────────

/** Profile status after a verdict. Never sets or leaves 'removed' (only a person / a merge does). */
export function nextStatusForVerdict(current: VendorProfileStatus, verdict: VendorVerdict): VendorProfileStatus {
  if (current === 'removed') return 'removed';
  if (VENDOR_REMOVE_VERDICTS.includes(verdict)) return 'suggested_remove';
  if (VENDOR_KEEP_VERDICTS.includes(verdict)) return 'active';
  return 'needs_check';
}

export interface PreFilterInput {
  /** Chat labels + lead tags. */
  labels: string[];
  /** Customer type slug of the lead. */
  segmentSlug: string | null;
  /** Customer texts (non-empty), any order. */
  customerTexts: string[];
  /** Our own outgoing texts in the same chat (bot / agent). */
  ownTexts: string[];
  /** Photos / files / videos the contact sent. A busy chat is never judged by a label alone. */
  customerMediaCount?: number;
}

export interface PreFilterHit {
  verdict: VendorVerdict;
  confidence: number;
  reason: string;
}

const AUTO_REPLY_LABEL_RE = /auto[\s_-]*repl|greeting[\s_-]*sender/i;
const JUNK_LABEL_RE = /^\s*(type\s*:\s*)?junk\b|non[\s_-]*stone[\s_-]*business/i;
/** A label / customer type alone decides only for a chat with at most this many different texts… */
const QUIET_CHAT_MAX_TEXTS = 3;
/** …and fewer photos / files than this. */
const QUIET_CHAT_MAX_MEDIA = 2;
/** Echo / repeat texts shorter than this say nothing ("ok", "hi"). */
const MIN_SIGNAL_TEXT = 20;

export const normText = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const quote = (s: string, max = 80) => {
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** Cheap rules, no AI. First hit wins; null = nothing fired. */
export function vendorPreFilterRules(input: PreFilterInput): PreFilterHit | null {
  const labels = (input.labels || []).map(String);
  // Labels and the customer type are old guesses (often set from one auto-reply). They decide alone
  // only for a quiet chat; a contact who wrote several different things or sent photos / files goes
  // to the AI check instead (2026-11-04: "BDB", 63 messages with factory photos, was labelled
  // "Greeting Sender").
  const distinctTexts = new Set(
    (input.customerTexts || []).map((t) => normText(String(t ?? ''))).filter((t) => t.length >= 3),
  ).size;
  const quietChat = distinctTexts <= QUIET_CHAT_MAX_TEXTS && (input.customerMediaCount ?? 0) < QUIET_CHAT_MAX_MEDIA;
  if (quietChat) {
    const autoLabel = labels.find((l) => AUTO_REPLY_LABEL_RE.test(l));
    if (autoLabel) {
      return { verdict: 'auto_reply', confidence: 0.9, reason: `Chat is labelled "${quote(autoLabel, 40)}".` };
    }
    const junkLabel = labels.find((l) => JUNK_LABEL_RE.test(l));
    if (junkLabel) {
      return { verdict: 'spam', confidence: 0.9, reason: `Chat is labelled "${quote(junkLabel, 40)}".` };
    }
    if ((input.segmentSlug || '').toLowerCase() === 'auto_reply_bot') {
      return { verdict: 'auto_reply', confidence: 0.9, reason: 'Customer type is Auto-reply bot.' };
    }
  }

  const texts = (input.customerTexts || []).map((t) => String(t ?? '')).filter((t) => normText(t));
  if (texts.length) {
    const own = new Set((input.ownTexts || []).map(normText).filter((t) => t.length >= MIN_SIGNAL_TEXT));
    const distinct = new Map<string, { text: string; n: number }>();
    for (const t of texts) {
      const k = normText(t);
      const hit = distinct.get(k);
      if (hit) hit.n++;
      else distinct.set(k, { text: t, n: 1 });
    }
    // Their "customer" side holds our own text: another bot echoing us, or our own number.
    const echoes = [...distinct.entries()].filter(([k]) => own.has(k));
    if (echoes.length && echoes.length * 2 >= distinct.size) {
      return {
        verdict: 'peer_business',
        confidence: 0.85,
        reason: `bot echo: their messages repeat our own text "${quote(echoes[0][1].text)}".`,
      };
    }
    if (distinct.size === 1) {
      const [{ text, n }] = [...distinct.values()];
      if (n >= 3 && normText(text).length >= MIN_SIGNAL_TEXT) {
        return {
          verdict: 'auto_reply',
          confidence: 0.85,
          reason: `Only the same text, ${n} times: "${quote(text)}".`,
        };
      }
    }
  }
  return null;
}

/** Checks the AI's verdict JSON; anything off becomes 'unclear'. */
export function normalizeVerdictOutput(raw: unknown): PreFilterHit {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const v = String(r.verdict ?? '').trim().toLowerCase() as VendorVerdict;
  const verdict: VendorVerdict = (VENDOR_VERDICTS as readonly string[]).includes(v) ? v : 'unclear';
  let confidence = Number(r.confidence);
  if (!Number.isFinite(confidence)) confidence = 0.5;
  if (confidence > 1 && confidence <= 100) confidence /= 100;
  confidence = Math.max(0, Math.min(1, confidence));
  const reason = String(r.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || 'No reason given.';
  return { verdict, confidence: Math.round(confidence * 100) / 100, reason };
}

// ── Profiler guard ────────────────────────────────────────────────────────────────────────────

/**
 * The AI may only record a product its sources actually name: at least one word of the name
 * (3+ letters or a number) appears in the source text. Stops invented items.
 */
export function groundedInCorpus(name: string, corpus: string): boolean {
  const words = normText(name)
    .split(' ')
    .filter((w) => w.length >= 3 || /\d/.test(w));
  if (!words.length) return false;
  const hay = ` ${normText(corpus)} `;
  return words.some((w) => hay.includes(` ${w}`) || hay.includes(`${w} `));
}

// ── Duplicates ────────────────────────────────────────────────────────────────────────────────

export interface DuplicateCandidate {
  id: string;
  phoneKey: string | null;
  conversationId: string | null;
}

/**
 * Groups profiles that share a phone (last 10 digits) or a chat, transitively (A~B by phone,
 * B~C by chat → one group). Only groups of 2+. Key = the first shared key seen.
 */
export function groupDuplicates<T extends DuplicateCandidate>(rows: T[]): Array<{ key: string; items: T[] }> {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = x;
    while (parent.get(c) !== r) {
      const n = parent.get(c)!;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  for (const r of rows) parent.set(r.id, r.id);
  const firstByKey = new Map<string, string>();
  const keyOfRoot = new Map<string, string>();
  for (const r of rows) {
    const keys = [
      r.phoneKey && r.phoneKey.length === 10 ? `phone:${r.phoneKey}` : null,
      r.conversationId ? `chat:${r.conversationId}` : null,
    ].filter((k): k is string => !!k);
    for (const k of keys) {
      const seen = firstByKey.get(k);
      if (seen) union(seen, r.id);
      else firstByKey.set(k, r.id);
    }
  }
  for (const [k, id] of firstByKey) {
    const root = find(id);
    if (!keyOfRoot.has(root)) keyOfRoot.set(root, k);
  }
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    const root = find(r.id);
    const list = groups.get(root) ?? [];
    list.push(r);
    groups.set(root, list);
  }
  const out: Array<{ key: string; items: T[] }> = [];
  for (const [root, items] of groups) {
    if (items.length < 2) continue;
    // Shared key of the group: one that at least two members have.
    const counts = new Map<string, number>();
    for (const r of items) {
      for (const k of [r.phoneKey && r.phoneKey.length === 10 ? `phone:${r.phoneKey}` : null, r.conversationId ? `chat:${r.conversationId}` : null]) {
        if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
    const shared = [...counts.entries()].find(([, n]) => n >= 2)?.[0];
    out.push({ key: shared ?? keyOfRoot.get(root) ?? root, items });
  }
  return out;
}

// ── CSV ───────────────────────────────────────────────────────────────────────────────────────

export const VENDOR_CSV_HEADERS = [
  'Name',
  'Company',
  'Contact',
  'Phone',
  'City',
  'State',
  'Country',
  'Kind',
  'Status',
  'Verdict',
  'Products',
  'Latest rate',
  'Rate date',
  'Photos',
  'Catalogue',
  'Last contact',
  'Lead link',
] as const;

export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  // Spreadsheet formula injection: a leading = + - @ becomes text.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Header row + one line per row, CRLF line ends (Excel). */
export function toCsv(rows: unknown[][], headers: readonly string[] = VENDOR_CSV_HEADERS): string {
  return [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') + '\r\n';
}

// ── List cursor ───────────────────────────────────────────────────────────────────────────────

export type VendorListCursor = { v: string | null; id: string } | { o: number };

export function encodeVendorCursor(c: VendorListCursor): string {
  return Buffer.from(JSON.stringify(c), 'utf8').toString('base64url');
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** null for a missing / broken cursor (the list then starts from the top). */
export function decodeVendorCursor(raw: string | null | undefined): VendorListCursor | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(Buffer.from(String(raw), 'base64url').toString('utf8')) as Record<string, unknown>;
    if (c && typeof c === 'object' && typeof c.o === 'number' && Number.isFinite(c.o) && c.o >= 0) {
      return { o: Math.floor(c.o) };
    }
    if (c && typeof c.id === 'string' && UUID_RE.test(c.id) && (c.v === null || typeof c.v === 'string')) {
      return { v: c.v as string | null, id: c.id };
    }
  } catch {
    /* fall through */
  }
  return null;
}

/** Day key (UTC) for "today" counters. */
export function utcDayStart(at = new Date()): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
}
