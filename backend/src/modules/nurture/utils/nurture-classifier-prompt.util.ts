import { PROMPT_CACHE_BREAK } from '../../ai/utils/prompt-cache-split.util.js';

/**
 * Classifier prompt: org-level text first (vocabulary, corrections, rules) so a provider's prefix
 * cache can reuse it; everything lead-specific (locked type, excluded types, context, messages)
 * goes to the user prompt. The system prompt is identical for every lead of the org and ends with
 * PROMPT_CACHE_BREAK, so the Gemini explicit cache and Claude's cache_control both apply.
 */

export interface ClassifierCorrection {
  excerpt: string;
  humanSlug: string;
  aiSlug: string | null;
}

const MAX_CORRECTIONS = 8;
const MAX_EXCERPT = 160;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const oneLine = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function buildClassifierSystemPrompt(p: {
  segmentsPrompt: string;
  intentsPrompt: string;
  statusesPrompt: string;
  corrections: ClassifierCorrection[];
}): string {
  const corrections = (p.corrections ?? [])
    .filter((c) => c && oneLine(c.excerpt) && c.humanSlug)
    .slice(0, MAX_CORRECTIONS)
    .map(
      (c) =>
        `- Customer said: "${clip(oneLine(c.excerpt), MAX_EXCERPT)}" → staff set: ${c.humanSlug} (the AI had guessed ${c.aiSlug || 'none'})`,
    );
  const parts = [
    "You are a lead classifier for a business that sells on WhatsApp. Using ONLY the organization's vocabulary below, decide the customer's type (segment), newly visible intents and engagement status. Never invent slugs.",
    `[CUSTOMER TYPES]\n${p.segmentsPrompt || '(none)'}`,
    `[INTENTS]\n${p.intentsPrompt || '(none)'}`,
    `[ENGAGEMENT STATUSES]\n${p.statusesPrompt || '(none)'}`,
  ];
  if (corrections.length) {
    parts.push(`[RECENT STAFF CORRECTIONS — learn from these]\n${corrections.join('\n')}`);
  }
  parts.push(
    [
      'Rules:',
      '1. segmentSlug must be one of the customer type slugs above, or null when the role is unclear, only a greeting, or not listed. Never default to the first type. Never pick a type because of the product category alone — what the customer buys does not say who they are.',
      '2. segmentConfidence is 0 to 1 for segmentSlug alone. Be calibrated: 0.9 or more only when the customer states the role in their own words; 0.6–0.8 when it is strongly implied; below 0.5 when guessing.',
      '3. segmentEvidence is ONE short quote (max 160 characters) copied exactly from a CUSTOMER line, or from a fact confirmed by staff in [KNOWN CONTEXT]. Never quote AGENT lines, AI-extracted facts or the summary. Never paraphrase. Empty string when nothing supports the type.',
      '4. A type, chat label or stated role the team set outranks anything the chat suggests. If the chat clearly contradicts it, still report your own type with its evidence; the system records the disagreement for review instead of changing the lead.',
      '5. intents: only intents newly visible in the [NEW MESSAGES], each with its own confidence 0 to 1. An empty list is fine.',
      '6. engagementStatusSlug with engagementConfidence 0 to 1, or null.',
      '7. nurtureSummary is a 4-field card: who (type label + short who), wants (top interests), stuck (status + why), last_topic.',
      '8. AGENT (our side) lines describe us, never the customer. Slugs must match the lists exactly. Prefer null over guessing.',
      '9. The user message may name customer types excluded for this lead (staff said "not this type"): never return one of them.',
    ].join('\n'),
  );
  return `${parts.join('\n\n')}${PROMPT_CACHE_BREAK}`;
}

export function buildClassifierUserPrompt(p: {
  knownContext: string;
  messages: string;
  hasOlderSummary: boolean;
  /** Staff fixed the type: the model classifies intents / status / summary only. */
  lockedLabel?: string | null;
  /** Type slugs staff rejected for this lead (30 days) — the model must not return them. */
  excludedSlugs?: string[] | null;
}): string {
  const head: string[] = [];
  if (p.lockedLabel) {
    head.push(
      `The customer type is fixed by staff: "${oneLine(p.lockedLabel)}". Do not choose a type; classify intents, engagement status and the summary only.`,
    );
  }
  const excluded = (p.excludedSlugs ?? []).map(oneLine).filter(Boolean);
  if (excluded.length) {
    head.push(`Customer types excluded for this lead (staff said not this type): ${excluded.join(', ')}. Never return these.`);
  }
  if (p.knownContext) head.push(p.knownContext);
  const prefix = head.length ? `${head.join('\n\n')}\n\n` : '';
  return `${prefix}[NEW MESSAGES]${p.hasOlderSummary ? ' (older messages are summarised above)' : ''}\n${p.messages}\n\nClassify and return JSON.`;
}

export type CurrentTypeBy = 'staff' | 'ai' | 'ai_provisional' | 'import' | 'phone' | null;

const TYPE_BY_TEXT: Record<Exclude<CurrentTypeBy, null>, string> = {
  staff: 'set by staff',
  ai: 'set by the AI',
  ai_provisional: 'AI guess, not confirmed',
  import: 'imported',
  phone: 'from phone number',
};

const MAX_LINE = 200;
const MAX_LIST = 10;
const MAX_SUMMARY = 800;

/**
 * Tags the system writes (source / import / cleanup markers) — not a staff decision about the
 * customer, so they are left out of the prompt entirely.
 */
export const SYSTEM_LEAD_TAGS = new Set([
  'imported',
  'indiamart',
  'customer',
  'not on whatsapp',
  'greeting sender',
  'auto-reply',
  'whatsapp',
  'instagram',
  'messenger',
  'facebook',
  'website',
  'meta ads',
]);

export function isSystemLeadTag(tag: unknown): boolean {
  return SYSTEM_LEAD_TAGS.has(oneLine(tag).toLowerCase());
}

export function buildClassifierContextBlock(p: {
  chatLabels: string[];
  leadTags: string[];
  /** Facts a person entered / confirmed (lead fields set by staff, import). */
  staffFacts: Array<[string, string]>;
  /** Facts the AI extracted — may be wrong, never evidence. */
  aiFacts: Array<[string, string]>;
  source: string | null;
  enquiry: string | null;
  summary: string | null;
  /** Only a type a person / import / phone rule set — never the AI's own current type or candidate. */
  currentType: string | null;
  currentTypeBy: CurrentTypeBy;
}): string {
  const lines: string[] = [];
  const list = (v: string[]) =>
    (v ?? []).map(oneLine).filter(Boolean).slice(0, MAX_LIST).join(', ');
  const labels = list(p.chatLabels);
  if (labels) lines.push(clip(`Chat labels set by staff: ${labels}`, MAX_LINE));
  const tags = list((p.leadTags ?? []).filter((t) => !isSystemLeadTag(t)));
  if (tags) lines.push(clip(`Lead tags: ${tags}`, MAX_LINE));
  if (p.currentType) {
    const by = p.currentTypeBy ? ` (${TYPE_BY_TEXT[p.currentTypeBy]})` : '';
    lines.push(clip(`Current customer type: ${oneLine(p.currentType)}${by}`, MAX_LINE));
  }
  const factsLine = (facts: Array<[string, string]>) =>
    (facts ?? [])
      .filter(([k, v]) => oneLine(k) && oneLine(v))
      .map(([k, v]) => `${oneLine(k)}=${oneLine(v)}`)
      .join('; ');
  const staffFacts = factsLine(p.staffFacts);
  if (staffFacts) lines.push(clip(`Facts confirmed by staff: ${staffFacts}`, MAX_LINE));
  const aiFacts = factsLine(p.aiFacts);
  if (aiFacts) lines.push(clip(`Facts the AI extracted (may be wrong, not evidence): ${aiFacts}`, MAX_LINE));
  const sourceBits = [
    p.source ? `Lead source: ${oneLine(p.source)}` : '',
    p.enquiry ? `latest enquiry: ${oneLine(p.enquiry)}` : '',
  ].filter(Boolean);
  if (sourceBits.length) lines.push(clip(sourceBits.join('; '), MAX_LINE));
  const summary = oneLine(p.summary);
  if (summary) lines.push(`Summary so far: ${clip(summary, MAX_SUMMARY)}`);
  if (!lines.length) return '';
  return `[KNOWN CONTEXT]\n${lines.join('\n')}`;
}
