import {
  normalizeFactText,
  normalizeSlotKey,
  scalarText,
} from '../memory-text.util.js';

/**
 * The seed shape written by P2 (scripts/ai-eval/seed/<org>/business-facts.json): `facts[]` of
 * { key, value, needs_owner_check, source_rules?, source_tables? }.
 */
export type BusinessFactSeed = {
  key: string;
  value: string;
  needs_owner_check?: boolean;
  source_rules?: { rule_no?: number; id?: string; rule_name?: string }[] | null;
  source_tables?: string | null;
};

export type BusinessFactRow = {
  slotKey: string;
  text: string;
  needsOwnerCheck: boolean;
  /** ai_behavior_rules ids the fact was moved out of (kept as source refs). */
  ruleIds: string[];
  /** Prices, freight and stock change: check them again in 90 days. */
  reviewDays: number | null;
};

const REVIEW_PREFIXES = [
  'price.',
  'freight.',
  'dispatch.',
  'product.ad_lots',
  'offer.',
];
const UUID = /^[0-9a-f-]{36}$/i;

/** "price.range.italian" → "Price range italian". */
export function humanKey(key: string): string {
  const words = key.replace(/[._]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Parse and validate the seed. Throws on a shape that is not the seed; drops single bad items and
 * reports them. Keys become slots `business.<key>`, so a second import supersedes instead of adding.
 */
export function parseBusinessFacts(raw: unknown): {
  rows: BusinessFactRow[];
  skipped: { key: string; reason: string }[];
} {
  const obj = (raw && typeof raw === 'object' ? raw : null) as Record<
    string,
    unknown
  > | null;
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(obj?.facts)
      ? (obj.facts as unknown[])
      : null;
  if (!list)
    throw new Error('Expected { facts: [...] } or an array of { key, value }');
  const rows: BusinessFactRow[] = [];
  const skipped: { key: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const f = (item && typeof item === 'object' ? item : {}) as Record<
      string,
      unknown
    >;
    const key = scalarText(f.key).trim();
    const value = normalizeFactText(scalarText(f.value), 360);
    const slot = normalizeSlotKey(`business.${key}`);
    if (!key || !slot) {
      skipped.push({ key: key || '(empty)', reason: 'no key' });
      continue;
    }
    if (!value) {
      skipped.push({ key, reason: 'no value' });
      continue;
    }
    if (seen.has(slot)) {
      skipped.push({ key, reason: 'duplicate key' });
      continue;
    }
    seen.add(slot);
    const ruleIds = Array.isArray(f.source_rules)
      ? (f.source_rules as Record<string, unknown>[])
          .map((r) => scalarText(r?.id))
          .filter((id) => UUID.test(id))
          .slice(0, 5)
      : [];
    rows.push({
      slotKey: slot,
      text: normalizeFactText(`${humanKey(key)}: ${value}`),
      needsOwnerCheck: f.needs_owner_check === true,
      ruleIds,
      reviewDays: REVIEW_PREFIXES.some((p) => key.startsWith(p)) ? 90 : null,
    });
  }
  return { rows, skipped };
}
