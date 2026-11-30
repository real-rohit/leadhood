/**
 * Episode boundaries (pure). One episode = one conversation stretch closed by an outcome (won, lost,
 * visit) or by 7 quiet days (design §2.2). A stretch still running (last message newer than 7 days, no
 * outcome) is not an episode yet.
 */
import {
  BUDGET_BANDS,
  EPISODE_QUIET_MS,
  type BudgetBand,
  type EpisodeSituation,
  type OutcomeMark,
  type Stretch,
  type StretchMessage,
} from './contracts.js';
import {
  EMPTY_BUSINESS_VOCABULARY,
  namesUnit,
  normalizeVocabText,
  type BusinessVocabulary,
} from '../products/business-vocabulary/business-vocabulary.util.js';
import {
  DEFAULT_LEAD_FIELD_INDEX,
  type LeadFieldIndex,
  type LeadFieldRole,
} from '../leads/utils/lead-fields.util.js';

/**
 * Split one conversation's messages into closed stretches.
 * - An outcome closes the stretch it falls in: messages at or before it belong to it; the next
 *   message after it starts a new stretch. Two outcomes with no message between them keep the first.
 * - A gap of 7 days or more between two messages closes the stretch at the earlier message.
 * - The last stretch closes only when `now` is 7 days past its last message.
 * - `after`: stretches ending at or before this time are already built and left out.
 * A stretch without a customer message is left out (nothing to learn from).
 */
export function splitStretches(
  input: StretchMessage[],
  outcomes: OutcomeMark[],
  now: Date,
  opts: { quietMs?: number; after?: Date | null } = {},
): Stretch[] {
  const quietMs = opts.quietMs ?? EPISODE_QUIET_MS;
  const msgs = [...input]
    .filter((m) => m.text?.trim() || m.sender === 'customer')
    .sort(
      (a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id),
    );
  const marks = [...outcomes].sort((a, b) => a.at.getTime() - b.at.getTime());
  const out: Stretch[] = [];
  let cur: StretchMessage[] = [];
  let mi = 0; // next outcome mark to look at

  const close = (
    closeReason: 'outcome' | 'quiet',
    mark: OutcomeMark | null,
  ) => {
    if (!cur.length) return;
    const last = cur[cur.length - 1];
    const lastIsUs = last.sender === 'ai' || last.sender === 'user';
    out.push({
      messages: cur,
      startedAt: cur[0].at,
      endedAt: mark
        ? new Date(Math.max(mark.at.getTime(), last.at.getTime()))
        : last.at,
      closeReason,
      outcome: mark ? mark.kind : lastIsUs ? 'no_response' : 'went_quiet',
      outcomeAt: mark ? mark.at : null,
      outcomeReason: mark?.reason ?? null,
      outcomeRef: mark?.ref ?? null,
    });
    cur = [];
  };

  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    // Outcomes that happened before this message close the running stretch (first one wins).
    let closedByMark = false;
    while (mi < marks.length && marks[mi].at.getTime() < m.at.getTime()) {
      if (cur.length && !closedByMark) {
        close('outcome', marks[mi]);
        closedByMark = true;
      }
      mi++;
    }
    if (cur.length) {
      const prev = cur[cur.length - 1];
      if (m.at.getTime() - prev.at.getTime() >= quietMs) close('quiet', null);
    }
    cur.push(m);
  }
  if (cur.length) {
    const last = cur[cur.length - 1];
    const mark = marks.find(
      (k, idx) =>
        idx >= mi &&
        k.at.getTime() >= last.at.getTime() &&
        k.at.getTime() <= now.getTime(),
    );
    if (mark) close('outcome', mark);
    else if (now.getTime() - last.at.getTime() >= quietMs) close('quiet', null);
  }
  const after = opts.after?.getTime();
  return out.filter(
    (s) =>
      s.messages.some((m) => m.sender === 'customer') &&
      (after == null ||
        (s.endedAt.getTime() > after && s.startedAt.getTime() > after)),
  );
}

/** ai | human | both | none, from who wrote our side of the stretch. */
export function whoHandled(
  msgs: StretchMessage[],
): 'ai' | 'human' | 'both' | 'none' {
  const ai = msgs.some((m) => m.sender === 'ai');
  const staff = msgs.some((m) => m.sender === 'user');
  return ai && staff ? 'both' : ai ? 'ai' : staff ? 'human' : 'none';
}

/** Lower case, single spaces, no punctuation at the ends; '' for nothing. Used for links and segments. */
export function normalizeValue(v: unknown): string {
  if (v == null || typeof v === 'object' || typeof v === 'function') return '';
  return `${v as string | number | boolean}`
    .toLowerCase()
    .replace(/[^\p{L}\p{N}&/+ -]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

export function readBudgetBand(v: unknown): BudgetBand | null {
  const s = normalizeValue(v);
  return (BUDGET_BANDS as readonly string[]).includes(s)
    ? (s as BudgetBand)
    : null;
}

/** city|use|budgetBand|customerType (normalized, '-' for unknown). Null when nothing is known. */
export function segmentKey(s: EpisodeSituation): string | null {
  const parts = [s.city, s.use, s.budgetBand, s.customerType].map(
    (p) => normalizeValue(p) || '-',
  );
  return parts.every((p) => p === '-') ? null : parts.join('|');
}

/**
 * Lead-record values win over what the model read from the chat (a system record beats a guess).
 * `from` says where each value came from.
 */
export function mergeSituation(
  fromLead: Partial<EpisodeSituation>,
  fromChat: Partial<EpisodeSituation>,
): EpisodeSituation {
  const keys: (keyof EpisodeSituation)[] = [
    'customerType',
    'productFamily',
    'city',
    'use',
    'budgetBand',
    'jobSizeSqft',
    'source',
  ];
  const out: EpisodeSituation = { from: {} };
  for (const k of keys) {
    const lead = fromLead[k];
    const chat = fromChat[k];
    const pick =
      lead != null && lead !== ''
        ? lead
        : chat != null && chat !== ''
          ? chat
          : null;
    (out as any)[k] = pick;
    if (pick != null)
      out.from![k] = lead != null && lead !== '' ? 'lead' : 'chat';
  }
  if (out.budgetBand) out.budgetBand = readBudgetBand(out.budgetBand);
  return out;
}

/** What `situationFromLead` reads with: the org's lead-field dictionary and its own product words. */
export interface SituationLookup {
  /** The org's lead fields (roles city / material / quantity / project_type); default = starter fields. */
  index?: LeadFieldIndex;
  /** The org's product words (kind words, family terms, units); default = none. */
  vocab?: BusinessVocabulary;
}

/**
 * Keys lead sources use whatever the business (lead-source keys, not product words): IndiaMART sends
 * mcatName, forms send city / purpose / lead type.
 */
const SOURCE_KEYS = {
  city: ['city', 'CITY'],
  use: ['APPLICATION_AREA', 'PURPOSE', 'purpose'],
  customerType: ['leadType', 'LEAD_TYPE', 'lead_type'],
  productFamily: ['mcatName', 'productType'],
};

/** "GRANITE_TYPE", "sofaType" → the word before "type", when it is one of the org's product words. */
function namesProductType(key: string, vocab: BusinessVocabulary): boolean {
  const m = /^(.+?)[_\s-]?type$/i.exec(key.replace(/([a-z])([A-Z])/g, '$1 $2'));
  if (!m) return false;
  const word = normalizeVocabText(m[1]);
  if (!word) return false;
  return (
    vocab.kindWords.includes(word) ||
    vocab.families.some((f) => f.terms.includes(word))
  );
}

/** "sqftRequired", "QUANTITY_KG" → a quantity key, when it names one of the org's units. */
function namesQuantity(key: string, vocab: BusinessVocabulary): boolean {
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  return /\b(quantity|qty|required|requirement|needed)\b/i.test(words) && namesUnit(words, vocab);
}

/**
 * Lead customer_data → situation values the lead record already holds. The keys come from the org's
 * own lead-field dictionary (roles) and its product words, never from one trade's key names.
 */
export function situationFromLead(
  customerData: Record<string, unknown> | null | undefined,
  source: string | null | undefined,
  lookup: SituationLookup = {},
): Partial<EpisodeSituation> {
  const d = customerData ?? {};
  const index = lookup.index ?? DEFAULT_LEAD_FIELD_INDEX;
  const vocab = lookup.vocab ?? EMPTY_BUSINESS_VOCABULARY;
  const byLower = new Map<string, string>();
  for (const k of Object.keys(d)) byLower.set(k.toLowerCase(), k);
  const value = (k: string) => {
    const real = byLower.get(k.toLowerCase());
    const v = real ? d[real] : undefined;
    return typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : null;
  };
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = value(k);
      if (v) return v;
    }
    return null;
  };
  const roleKeys = (role: LeadFieldRole) => {
    const f = index.forRole(role);
    return f ? [f.key, ...f.aliases] : [];
  };
  const keysWhere = (test: (k: string) => boolean) => Object.keys(d).filter(test);
  const sizeRaw = pick(
    ...roleKeys('quantity'),
    ...keysWhere((k) => namesQuantity(k, vocab)),
  );
  const size = sizeRaw ? Number(String(sizeRaw).replace(/[^0-9.]/g, '')) : NaN;
  return {
    city: pick(...SOURCE_KEYS.city, ...roleKeys('city')),
    use: pick(...SOURCE_KEYS.use, ...roleKeys('project_type')),
    customerType: pick(...SOURCE_KEYS.customerType),
    productFamily: pick(
      SOURCE_KEYS.productFamily[0],
      ...roleKeys('material'),
      ...keysWhere((k) => namesProductType(k, vocab)),
      ...SOURCE_KEYS.productFamily.slice(1),
    ),
    // Field name kept for stored episodes: the job size in the business's own unit.
    jobSizeSqft: Number.isFinite(size) && size > 0 ? Math.round(size) : null,
    source: source ?? null,
  };
}
