/**
 * Reopen guard: may a customer message on a Won/Lost deal open Deal #N? (Fix Spec "Country
 * Detection & Greeting Reopen Guard", Fix 2.)
 *
 * Before this, ANY inbound on a closed deal opened a new deal. 23–27 Oct 2026: a supplier's
 * "Shubh Mangalwar" cards on a Lost deal opened Deal #5, which showed up as a "Nayi enquiry" and
 * was assigned to the calling team. The decision is code, not an AI rule. First match wins:
 *
 * 1. The text (or a media caption) carries a requirement signal → open the deal (as before).
 *    Signals: a "?", a sq ft / sqm unit, or a word on the org's requirement list.
 * 2. Media with no caption → do not open. Stickers / GIFs / reactions stay silent; a photo, video,
 *    voice note or document may still be a requirement ("ye wala design"), so it gets a Review
 *    label + a low-priority task unless the chat is a known Greeting Sender.
 * 3. Greeting-only text (org greeting list) or emoji only → do not open.
 * 4. Anything else ("ok", "kaise ho", a name) → do not open; Review label + low-priority task.
 *
 * Every list and number lives in the org's AI Orchestration settings (aiSettings.reopenGuard),
 * editable on the web AI Orchestration page and via get/update_ai_orchestration_settings. No
 * product, material or colour word is in this file: the requirement list of an org that never
 * saved one is built from its own business profile, categories and product names
 * (buildRequirementWordSeed) on top of a few business-neutral buying words.
 *
 * A held message is still saved and shown in the inbox; the deal stays Won/Lost, the AI does not
 * reply and no Nayi enquiry is counted (see conversation.resolver + message-processing.processor).
 */

/** messages.metadata key holding the guard's decision for an inbound on a closed deal. */
export const CLOSED_DEAL_GUARD_META_KEY = 'closedDealGuard';

/** Chat label for a held message a person should look at. */
export const REVIEW_LABEL = 'Review';
/** Chat label for a number that keeps sending only greetings (Fix 3). */
export const GREETING_SENDER_LABEL = 'Greeting Sender';

export type ReopenGuardKind =
  'requirement' | 'media_only' | 'greeting' | 'unclear';

export interface ReopenGuardDecision {
  /** open = spawn Deal #N; hold = stay closed, silent; review = stay closed, Review label + task. */
  action: 'open' | 'hold' | 'review';
  kind: ReopenGuardKind;
  /** The signal that opened the deal, for the lead activity log. */
  signal?: string;
}

/**
 * Starting greeting list for an org that never saved its own (aiSettings.reopenGuard.greetingWords).
 * A message is greeting-only when every word in it is on the list. Requirement signals are checked
 * first, so "good morning, rate?" still opens.
 */
export const DEFAULT_REOPEN_GREETING_WORDS: readonly string[] = [
  'good',
  'morning',
  'gm',
  'night',
  'gn',
  'evening',
  'afternoon',
  'day',
  'have',
  'a',
  'nice',
  'sweet',
  'dreams',
  'jai',
  'jay',
  'shree',
  'shri',
  'sri',
  'ram',
  'ramram',
  'mata',
  'di',
  'radhe',
  'radheradhe',
  'krishna',
  'hare',
  'mahadev',
  'om',
  'namah',
  'shivay',
  'shivaya',
  'har',
  'ganesh',
  'ganpati',
  'bappa',
  'morya',
  'hanuman',
  'bajrang',
  'bali',
  'sai',
  'waheguru',
  'sat',
  'akal',
  'namaste',
  'namaskar',
  'pranam',
  'shubh',
  'subh',
  'prabhat',
  'suprabhat',
  'ratri',
  'din',
  'somvar',
  'mangalwar',
  'mangalvar',
  'budhwar',
  'guruwar',
  'guruvar',
  'shukrawar',
  'shukravar',
  'shaniwar',
  'shanivar',
  'ravivar',
  'raviwar',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'happy',
  'diwali',
  'deepawali',
  'dhanteras',
  'holi',
  'navratri',
  'dussehra',
  'dashara',
  'janmashtami',
  'raksha',
  'bandhan',
  'rakhi',
  'lohri',
  'pongal',
  'makar',
  'sankranti',
  'chaturthi',
  'eid',
  'mubarak',
  'christmas',
  'merry',
  'new',
  'year',
  'independence',
  'republic',
  'festival',
  'wishes',
  'wish',
  'greetings',
  'badhai',
  'shubhkamnaye',
  'shubhkamnayein',
  'hardik',
  'aapko',
  'apko',
  'aap',
  'sabko',
  'parivar',
  'family',
  'you',
  'your',
  'all',
  'to',
  'and',
  'ko',
  'ki',
  'ka',
  'ji',
  'sir',
  'जय',
  'श्री',
  'राम',
  'राधे',
  'माता',
  'दी',
  'सुप्रभात',
  'शुभ',
  'नमस्ते',
  'प्रणाम',
  'जी',
  'मंगलवार',
  'सोमवार',
  'दीपावली',
  'दिवाली',
  'शुभकामनाएं',
  'हार्दिक',
  'बधाई',
];

/**
 * Business-neutral buying words every org's starting requirement list begins with (asking a
 * price, a quote, a sample, delivery, stock). The org's own products / categories are added by
 * buildRequirementWordSeed; the org can replace the whole list.
 */
export const STARTER_REQUIREMENT_WORDS: readonly string[] = [
  'rate',
  'rates',
  'price',
  'prices',
  'pricing',
  'cost',
  'budget',
  'quotation',
  'quote',
  'sample',
  'samples',
  'delivery',
  'order',
  'stock',
  'available',
  'catalogue',
  'catalog',
  'size',
  'sizes',
  'need',
  'required',
  'requirement',
  'chahiye',
  'kitna',
  'kitne',
  'kitni',
  'site',
  'design',
  'रेट',
  'कीमत',
  'कितना',
  'कितने',
  'चाहिए',
];

/** Common words dropped when seeding from product / category names. */
const SEED_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'per',
  'from',
  'new',
  'our',
  'all',
  'any',
  'one',
  'two',
  'set',
  'pcs',
  'piece',
  'pieces',
  'item',
  'items',
  'type',
  'types',
  'other',
  'others',
  'misc',
  'general',
  'premium',
  'quality',
  'best',
  'good',
  'top',
  'super',
  'special',
  'standard',
  'regular',
]);

export const DEFAULT_GREETING_SENDER_MIN_HOLDS = 3;
export const DEFAULT_GREETING_SENDER_WINDOW_DAYS = 14;

/** The org's reopen-guard settings, resolved (aiSettings.reopenGuard + defaults). */
export interface ReopenGuardSettings {
  /** Off = every inbound on a Won/Lost deal opens Deal #N, as before the guard. */
  enabled: boolean;
  greetingWords: string[];
  greetingWordsIsDefault: boolean;
  requirementWords: string[];
  /** true while the org has not saved its own list (it is then rebuilt from the catalog). */
  requirementWordsIsDefault: boolean;
  greetingSenderMinHolds: number;
  greetingSenderWindowDays: number;
}

/** One word per entry, lowercased, deduped; an entry with spaces adds each of its words. */
export function cleanWordList(raw: unknown, max = 1000): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (typeof entry !== 'string') continue;
    for (const w of entry.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u)) {
      const v = w.slice(0, 40);
      if (v && !seen.has(v)) {
        seen.add(v);
        out.push(v);
      }
    }
  }
  return out.slice(0, max);
}

/**
 * Starting requirement list for an org: the neutral buying words plus every word of its business
 * industry, product category names and product names ("Fiorito Beige" → fiorito, beige).
 */
export function buildRequirementWordSeed(source: {
  industry?: string | null;
  categoryNames?: ReadonlyArray<string | null | undefined>;
  productNames?: ReadonlyArray<string | null | undefined>;
}): string[] {
  const fromOrg = cleanWordList(
    [
      source.industry,
      ...(source.categoryNames || []),
      ...(source.productNames || []),
    ].filter((v): v is string => typeof v === 'string'),
    5000,
  ).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !SEED_STOP_WORDS.has(w));
  return cleanWordList([...STARTER_REQUIREMENT_WORDS, ...fromOrg]);
}

function clampInt(
  raw: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const n = Math.round(Number(raw));
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

/**
 * aiSettings.reopenGuard → settings. `seedRequirementWords` is used while the org has not saved
 * its own requirement list (buildRequirementWordSeed of its catalog).
 */
export function resolveReopenGuardSettings(
  raw: unknown,
  seedRequirementWords: readonly string[] = STARTER_REQUIREMENT_WORDS,
): ReopenGuardSettings {
  const r =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const greetingSaved = Array.isArray(r.greetingWords);
  const requirementSaved = Array.isArray(r.requirementWords);
  return {
    enabled: r.enabled !== false,
    greetingWords: greetingSaved
      ? cleanWordList(r.greetingWords)
      : [...DEFAULT_REOPEN_GREETING_WORDS],
    greetingWordsIsDefault: !greetingSaved,
    requirementWords: requirementSaved
      ? cleanWordList(r.requirementWords)
      : [...seedRequirementWords],
    requirementWordsIsDefault: !requirementSaved,
    greetingSenderMinHolds: clampInt(
      r.greetingSenderMinHolds,
      1,
      50,
      DEFAULT_GREETING_SENDER_MIN_HOLDS,
    ),
    greetingSenderWindowDays: clampInt(
      r.greetingSenderWindowDays,
      1,
      90,
      DEFAULT_GREETING_SENDER_WINDOW_DAYS,
    ),
  };
}

/**
 * A settings patch (web / MCP) → the stored aiSettings.reopenGuard object. `null` for a list
 * means "go back to the default"; omitted keys stay as they are.
 */
export function mergeReopenGuardPatch(
  current: unknown,
  patch: {
    enabled?: boolean;
    greetingWords?: unknown[] | null;
    requirementWords?: unknown[] | null;
    greetingSenderMinHolds?: number;
    greetingSenderWindowDays?: number;
  },
): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...(current && typeof current === 'object'
      ? (current as Record<string, unknown>)
      : {}),
  };
  if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
  for (const key of ['greetingWords', 'requirementWords'] as const) {
    if (patch[key] === null) delete next[key];
    else if (Array.isArray(patch[key])) next[key] = cleanWordList(patch[key]);
  }
  if (patch.greetingSenderMinHolds !== undefined) {
    next.greetingSenderMinHolds = clampInt(
      patch.greetingSenderMinHolds,
      1,
      50,
      DEFAULT_GREETING_SENDER_MIN_HOLDS,
    );
  }
  if (patch.greetingSenderWindowDays !== undefined) {
    next.greetingSenderWindowDays = clampInt(
      patch.greetingSenderWindowDays,
      1,
      90,
      DEFAULT_GREETING_SENDER_WINDOW_DAYS,
    );
  }
  return next;
}

/** Words that only pad a greeting; a message made only of these is not a greeting. */
const FILLER = new Set([
  'a',
  'you',
  'your',
  'all',
  'to',
  'and',
  'ko',
  'ki',
  'ka',
  'ji',
  'sir',
  'aap',
  'जी',
]);

/** "sq ft", "sqft", "sq. m", "sqm", "per sq.mtr" — a unit is a requirement in any business. */
const SQ_UNIT =
  /\bsq\.?\s*(?:ft|feet|m|mt|mtr|meter|metre)s?\b|\bsq(?:ft|m|mtr)\b/i;

/** Media saved without a caption: "[Image]", "[Video]", "[Audio]", "[sticker]"… */
const MEDIA_PLACEHOLDER = /^\[[a-z_ ]+\]$/i;
/** Media kinds that never carry an enquiry on their own. */
const SILENT_MEDIA = new Set(['sticker', 'reaction', 'gif']);
const HAS_WORD = /[\p{L}\p{N}]/u;

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
}

/** The requirement signal found in the text, or null: "?", a sq ft / sqm unit, or a list word. */
export function findRequirementSignal(
  text: string | null | undefined,
  requirementWords: readonly string[],
): string | null {
  const t = String(text || '');
  if (!t.trim()) return null;
  if (t.includes('?')) return '?';
  if (SQ_UNIT.test(t)) return 'sq unit';
  const set = new Set(requirementWords);
  return words(t).find((w) => set.has(w)) ?? null;
}

/** Greeting words / emoji only (needs at least one real greeting word, or no words at all). */
export function isGreetingOnly(
  text: string | null | undefined,
  greetingWords: readonly string[],
): boolean {
  const t = String(text || '')
    .replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, '')
    .trim();
  if (!t) return false;
  if (!HAS_WORD.test(t)) return true; // 🙏, 🌹🌹, "..."
  const ws = words(t);
  if (!ws.length || ws.length > 12) return false;
  if (ws.some((w) => /\d/.test(w))) return false;
  const set = new Set(greetingWords);
  return ws.every((w) => set.has(w)) && ws.some((w) => !FILLER.has(w));
}

export function decideClosedDealReopen(input: {
  /** Saved message text: the caption, or a "[Image]" placeholder for caption-less media. */
  content: string | null | undefined;
  /** NormalizedMessage.type / metadata.mediaType ("text", "image", "sticker"…). */
  messageType?: string | null;
  /** The org's lists (resolveReopenGuardSettings). */
  greetingWords: readonly string[];
  requirementWords: readonly string[];
  /** The chat already carries the Greeting Sender label: caption-less media stays silent. */
  isGreetingSender?: boolean;
}): ReopenGuardDecision {
  const raw = String(input.content || '').trim();
  const type = String(input.messageType || '')
    .trim()
    .toLowerCase();
  const placeholder = MEDIA_PLACEHOLDER.test(raw);
  const isMedia = (!!type && type !== 'text' && type !== 'chat') || placeholder;
  const text = placeholder ? '' : raw;

  const signal = findRequirementSignal(text, input.requirementWords);
  if (signal) return { action: 'open', kind: 'requirement', signal };

  if (isMedia && !text) {
    const mediaType =
      type && type !== 'other'
        ? type
        : placeholder
          ? raw.slice(1, -1).trim().toLowerCase()
          : '';
    const silent = SILENT_MEDIA.has(mediaType) || input.isGreetingSender;
    return { action: silent ? 'hold' : 'review', kind: 'media_only' };
  }

  if (isGreetingOnly(text, input.greetingWords))
    return { action: 'hold', kind: 'greeting' };

  return { action: 'review', kind: 'unclear' };
}

/**
 * Fix 3: should the chat get the Greeting Sender label? `recentKinds` are the guard decisions of
 * this chat's messages inside the org's window, newest first. Counting stops at the newest
 * requirement (a requirement opened a deal; greetings before it don't count).
 */
export function shouldTagGreetingSender(
  recentKinds: ReadonlyArray<ReopenGuardKind | null | undefined>,
  minHolds: number = DEFAULT_GREETING_SENDER_MIN_HOLDS,
): boolean {
  let holds = 0;
  for (const kind of recentKinds) {
    if (kind === 'requirement') break;
    if (kind === 'greeting' || kind === 'media_only') holds += 1;
  }
  return holds >= minHolds;
}

/** The guard's verdict saved on a message, when the message stayed on a closed deal. */
export function closedDealHoldOf(metadata: unknown): 'hold' | 'review' | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const v = (metadata as Record<string, unknown>)[CLOSED_DEAL_GUARD_META_KEY];
  const action =
    v && typeof v === 'object' ? (v as Record<string, unknown>).action : null;
  return action === 'hold' || action === 'review' ? action : null;
}

function sameLabel(a: unknown, b: string): boolean {
  return typeof a === 'string' && a.trim().toLowerCase() === b.toLowerCase();
}

/** Chat labels are free text; match case-insensitively. */
export function hasLabel(labels: unknown, label: string): boolean {
  return Array.isArray(labels) && labels.some((l) => sameLabel(l, label));
}

/**
 * Chat labels after the guard ran: a requirement (deal opened) takes Greeting Sender off; a held
 * unclear message adds Review; `tagGreetingSender` (shouldTagGreetingSender) adds Greeting Sender.
 */
export function guardLabelsAfter(
  labels: unknown,
  outcome: {
    held: boolean;
    action: ReopenGuardDecision['action'];
    tagGreetingSender?: boolean;
  },
): string[] {
  let out = Array.isArray(labels)
    ? labels.filter((l): l is string => typeof l === 'string')
    : [];
  if (!outcome.held)
    return out.filter((l) => !sameLabel(l, GREETING_SENDER_LABEL));
  if (outcome.action === 'review' && !hasLabel(out, REVIEW_LABEL))
    out = [...out, REVIEW_LABEL];
  if (outcome.tagGreetingSender && !hasLabel(out, GREETING_SENDER_LABEL))
    out = [...out, GREETING_SENDER_LABEL];
  return out;
}
