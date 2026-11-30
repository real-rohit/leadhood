/** Normalize LLM slug output to a map key, or null if empty/garbage. */
export function normalizeClassificationSlug(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  if (!s || s === 'null' || s === 'undefined' || s === 'none' || s === 'n/a') {
    return null;
  }
  return s;
}

export function normalizeIntentSlugs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const slug = normalizeClassificationSlug(item);
    if (slug) out.push(slug);
  }
  return out;
}

export function normalizeConfidence(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  // Tolerate 0–100 percentage scale from some models
  if (n > 1) return Math.min(n / 100, 1);
  return n;
}

export function normalizeNurtureSummary(raw: unknown): {
  who: string;
  wants: string;
  stuck: string;
  last_topic: string;
} {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const clip = (v: unknown) => String(v ?? '').trim().slice(0, 500);
  return {
    who: clip(obj.who),
    wants: clip(obj.wants),
    stuck: clip(obj.stuck),
    last_topic: clip(obj.last_topic ?? obj.lastTopic),
  };
}

export type ClassifyReason =
  | 'inbound'
  | 'facts'
  | 'staff_edit'
  | 'labels'
  | 'summary'
  | 'replay'
  | 'force';

/**
 * When the classifier runs (the keyword regex trigger is gone). The first N customer messages are
 * always checked, then every K; staff edits (facts / labels / the type) and replays always run; a
 * staff-locked type still re-checks intents / status / summary, but half as often.
 */
export function shouldRunNurtureClassify(p: {
  segmentId: string | null | undefined;
  segmentSource: string | null | undefined;
  customerMsgCount: number;
  lastRunMsgCount: number | undefined;
  reason: ClassifyReason;
  firstMessages: number;
  recheckEvery: number;
  force?: boolean;
}): { run: boolean; why: string } {
  if (p.force || p.reason === 'replay' || p.reason === 'force') return { run: true, why: 'forced' };
  if (p.reason === 'facts' || p.reason === 'staff_edit' || p.reason === 'labels') {
    return { run: true, why: `staff change (${p.reason})` };
  }
  if (!p.customerMsgCount) return { run: false, why: 'no customer messages' };
  if (p.lastRunMsgCount === undefined) return { run: true, why: 'first run' };
  const since = p.customerMsgCount - p.lastRunMsgCount;
  if (!p.segmentId) {
    // `since > 0`: the inline inbound run and the later summary job see the same message count —
    // the second one must not pay for a second model call on the same messages.
    if (since > 0 && p.customerMsgCount <= p.firstMessages) {
      return { run: true, why: `first ${p.firstMessages} messages` };
    }
    if (since <= 0) return { run: false, why: 'no new customer messages since the last run' };
    return since >= p.recheckEvery
      ? { run: true, why: `${since} new messages, no type yet` }
      : { run: false, why: `untyped, ${since} < ${p.recheckEvery} new messages` };
  }
  if (p.segmentSource === 'human') {
    const every = Math.max(p.recheckEvery * 2, 8);
    return since >= every
      ? { run: true, why: `staff-set type, ${since} new messages (intents only)` }
      : { run: false, why: `staff-set type, ${since} < ${every} new messages` };
  }
  return since >= p.recheckEvery
    ? { run: true, why: `${since} new messages` }
    : { run: false, why: `typed, ${since} < ${p.recheckEvery} new messages` };
}

/** Model intents: [{slug, confidence}] or the old string[] form (confidence 1). */
export function normalizeIntentEntries(raw: unknown): Array<{ slug: string; confidence: number }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ slug: string; confidence: number }> = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const slug =
      item && typeof item === 'object'
        ? normalizeClassificationSlug((item as { slug?: unknown }).slug)
        : normalizeClassificationSlug(item);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const confidence =
      item && typeof item === 'object' && 'confidence' in (item as object)
        ? normalizeConfidence((item as { confidence?: unknown }).confidence)
        : 1;
    out.push({ slug, confidence });
  }
  return out;
}

/** Intent ids on the lead: newest LAST, re-detected ids move to the end, capped. */
export function rotateIntentIds(current: string[], detected: string[], cap = 20): string[] {
  const det = detected.filter((id, i) => detected.indexOf(id) === i);
  const kept = current.filter((id, i) => !det.includes(id) && current.indexOf(id) === i);
  return [...kept, ...det].slice(-cap);
}

/** Drops intents not seen for maxAgeDays; ids with no seenAt entry get `now`. */
export function expireIntents(
  ids: string[],
  seenAt: Record<string, string>,
  now: Date,
  maxAgeDays = 90,
): { ids: string[]; seenAt: Record<string, string> } {
  const cutoff = now.getTime() - maxAgeDays * 86_400_000;
  const nowIso = now.toISOString();
  const outIds: string[] = [];
  const outSeen: Record<string, string> = {};
  for (const id of ids) {
    const at = seenAt[id];
    const ms = at ? Date.parse(at) : NaN;
    if (Number.isFinite(ms) && ms < cutoff) continue;
    outIds.push(id);
    outSeen[id] = Number.isFinite(ms) ? at : nowIso;
  }
  return { ids: outIds, seenAt: outSeen };
}

/** Cap message body so classifier prompts stay bounded. */
export function formatMessageForClassifier(
  senderType: string,
  content: string | null | undefined,
  maxChars = 800,
): string {
  const body = String(content ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
  // "USER" is our own agent / AI — label it so the classifier never reads Palak's intro as the
  // contact's role (prod had vendor summaries saying "Vendor / Supplier — Palak from Stone Expert").
  const who =
    senderType === 'user'
      ? 'AGENT (our side)'
      : senderType === 'customer'
        ? 'CUSTOMER'
        : String(senderType || 'unknown').toUpperCase();
  return `${who}: ${body || '[empty]'}`;
}
