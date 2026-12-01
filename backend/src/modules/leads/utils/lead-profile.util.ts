/**
 * One lead profile (§10ba) — the single view of "what we know about this lead" used by the reply
 * engine's prompt, "still to collect", the stage exit-criteria gate, the AI panel and the lead-record
 * sync.
 *
 * The same information lives in four places, under many different keys (prod 2026-09-27: contact_name
 * 6,911 / customer_name 2,796 / customerName 1,581; location 5,936 / city 757 / customerCity 1,050 /
 * customer_data.city 1,036; requirementSqft 752 / requiredSqft 572 …):
 *   - lead_states.extracted_data — old engine + the pre-extractor (10,766 prod leads have it)
 *   - lead_states.facts          — what the new engine's update_lead_info saves
 *   - leads.customer_data        — IndiaMART import (city, state, pincode, …)
 *   - leads columns              — name, email, phone, company
 * Nothing is migrated or deleted: they are merged when read. Priority: a value a person confirmed on
 * the lead page > facts > extracted_data > customer_data > lead columns. Keys that belong to the same
 * field (aliases) are one field; unknown keys are kept under their own name.
 */
import {
  HUMAN_CONFIRMED_FACTS_KEY,
  getHumanConfirmedFacts,
} from './human-confirmed-facts.util.js';
import { isUnreliableLeadName } from './lead-name.util.js';
import {
  buildLeadColumnUpdates,
  type SyncableLeadColumn,
} from './lead-column-sync.util.js';
import {
  DEFAULT_LEAD_FIELD_INDEX,
  humanizeFieldKey,
  type LeadFieldDef,
  type LeadFieldIndex,
  type LeadFieldRole,
} from './lead-fields.util.js';

export const DECLINED = '__DECLINED__';
export const NOT_RELEVANT = '__NOT_RELEVANT__';

/**
 * Field definitions now come from the org's Lead Fields dictionary (lead-fields.util.ts). Without
 * one, DEFAULT_LEAD_FIELD_INDEX holds the same keys and aliases this file used to hard-code.
 */
export type ProfileFieldDef = LeadFieldDef;

/** Classification / bookkeeping keys — not customer info. */
const NON_PROFILE_KEYS = new Set([
  'last_updated',
  'intent',
  'unmapped',
  'lead_type',
  'customerSegment',
  'is_international',
  'is_cis_or_poland',
  'human_confirmed_by',
  'human_confirmed_at',
  'whatsappNumberShared',
  HUMAN_CONFIRMED_FACTS_KEY,
]);

export function isNonProfileKey(key: string): boolean {
  return (
    NON_PROFILE_KEYS.has(key) ||
    key.startsWith('_') ||
    key.endsWith('_confidence')
  );
}

/** The org's key a stored key belongs to (e.g. customerCity → city); unknown keys map to themselves. */
export function canonicalFieldKey(
  key: string,
  index: LeadFieldIndex = DEFAULT_LEAD_FIELD_INDEX,
): string {
  return index.canonical(key);
}

export function fieldDef(
  key: string,
  index: LeadFieldIndex = DEFAULT_LEAD_FIELD_INDEX,
): ProfileFieldDef | undefined {
  return index.field(key);
}

/** "requirementSqft" / "requirement_sqft" → "Requirement sqft". */
export const humanizeKey = humanizeFieldKey;

export type ProfileSource = 'human' | 'ai' | 'extracted' | 'import' | 'memory' | 'record';

export interface ProfileEntry {
  key: string;
  label: string;
  value: unknown;
  source: ProfileSource;
  /** The stored key the value came from. */
  sourceKey: string;
}

/** A built profile (buildLeadProfile), keyed by the org's field key. */
export type LeadProfile = Map<string, ProfileEntry>;

const isEmpty = (v: unknown) =>
  v === null ||
  v === undefined ||
  (typeof v === 'string' && (!v.trim() || v.trim().toLowerCase() === 'null')) ||
  (Array.isArray(v) && !v.length);

export function displayProfileValue(v: unknown): string {
  if (v === DECLINED) return 'Declined to share';
  if (v === NOT_RELEVANT) return 'Not relevant';
  if (Array.isArray(v)) return v.map((x) => displayProfileValue(x)).join(', ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'object' && v !== null) return JSON.stringify(v);
  return String(v as string | number);
}

export interface LeadProfileInput {
  facts?: Record<string, unknown> | null;
  extractedData?: Record<string, unknown> | null;
  customerData?: Record<string, unknown> | null;
  /** leads.ai_memory — only its Lead Fields keys count (old location / property_type / budget …), lowest priority. */
  aiMemory?: Record<string, unknown> | null;
  record?: {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    company?: string | null;
  } | null;
  /** Labels from this lead's required fields (stage exit criteria + customer type), by key. */
  labels?: Record<string, string>;
  /** The org's Lead Fields; default = the starter dictionary. */
  index?: LeadFieldIndex;
}

/** Which dictionary a built profile used, so profileHas / profileAsFacts resolve the same way. */
const PROFILE_INDEX = new WeakMap<Map<string, ProfileEntry>, LeadFieldIndex>();
const indexOf = (profile: Map<string, ProfileEntry>) =>
  PROFILE_INDEX.get(profile) ?? DEFAULT_LEAD_FIELD_INDEX;

/** Merged profile, keyed by standard field key. */
export function buildLeadProfile(
  input: LeadProfileInput,
): Map<string, ProfileEntry> {
  const out = new Map<string, ProfileEntry>();
  const index = input.index ?? DEFAULT_LEAD_FIELD_INDEX;
  PROFILE_INDEX.set(out, index);
  const labels = input.labels || {};
  const labelFor = (key: string, sourceKey: string) =>
    index.field(key)?.label ||
    labels[sourceKey] ||
    labels[key] ||
    humanizeKey(sourceKey);
  // Lowest priority first; later sources overwrite.
  const add = (
    source: ProfileSource,
    data: Record<string, unknown> | null | undefined,
    only?: Set<string>,
  ) => {
    for (const [sourceKey, value] of Object.entries(data || {})) {
      if (isNonProfileKey(sourceKey) || isEmpty(value)) continue;
      if (
        only &&
        !only.has(sourceKey) &&
        !only.has(index.canonical(sourceKey))
      )
        continue;
      const key = index.canonical(sourceKey);
      out.set(key, {
        key,
        label: labelFor(key, sourceKey),
        value,
        source,
        sourceKey,
      });
    }
  };
  const rec = input.record || {};
  add('record', {
    name: rec.name && !isUnreliableLeadName(rec.name) ? rec.name : null,
    email: rec.email,
    phone: rec.phone,
    company: rec.company,
  });
  if (input.aiMemory) {
    const known: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input.aiMemory))
      if (index.field(k) && index.field(k)!.storage === 'facts') known[k] = v;
    add('memory', known);
  }
  add('import', input.customerData);
  add('extracted', input.extractedData);
  add('ai', input.facts);
  // Agent-confirmed values win: legacy edits live in extracted_data, Lead Fields edits in facts —
  // each store marks its own confirmed keys under human_confirmed_facts.
  const confirmedOld = getHumanConfirmedFacts(input.extractedData);
  if (confirmedOld.size) add('human', input.extractedData, confirmedOld);
  const confirmedNew = getHumanConfirmedFacts(input.facts);
  if (confirmedNew.size) add('human', input.facts, confirmedNew);
  return out;
}

/** Keys (org keys) an agent confirmed in either store — the AI must not overwrite them. */
export function humanConfirmedFieldKeys(
  input: Pick<LeadProfileInput, 'facts' | 'extractedData' | 'index'>,
): Set<string> {
  const index = input.index ?? DEFAULT_LEAD_FIELD_INDEX;
  const out = new Set<string>();
  for (const k of [
    ...getHumanConfirmedFacts(input.extractedData),
    ...getHumanConfirmedFacts(input.facts),
  ])
    out.add(index.canonical(k));
  return out;
}

/**
 * True when the field (any alias) is answered — same rule as the exit-criteria gate: a declined /
 * not-relevant answer counts, `false` does not (yes/no criteria such as "photos shared" mean "not
 * done yet" when false).
 */
export function profileHas(
  profile: Map<string, ProfileEntry>,
  fieldKey: string,
): boolean {
  const e = profile.get(indexOf(profile).canonical(fieldKey));
  return !!e && e.value !== false;
}

/**
 * Flat facts for the stage exit-criteria gate: every field under its standard key AND all its
 * aliases, so a criterion keyed "customerCity" is met by a city stored as "location".
 */
export function profileAsFacts(
  profile: Map<string, ProfileEntry>,
): Record<string, unknown> {
  const facts: Record<string, unknown> = {};
  const index = indexOf(profile);
  for (const e of profile.values()) {
    facts[e.key] = e.value;
    facts[e.sourceKey] = e.value;
    for (const a of index.field(e.key)?.aliases || []) facts[a] = e.value;
  }
  return facts;
}

/** Key → lead column map (every alias of name / phone / email / company) for lead-column-sync. */
export function profileLeadColumnMappings(
  index: LeadFieldIndex = DEFAULT_LEAD_FIELD_INDEX,
): Map<string, SyncableLeadColumn> {
  const m = new Map<string, SyncableLeadColumn>();
  for (const f of index.fields)
    if (f.storage !== 'facts')
      for (const a of [f.key, ...f.aliases]) m.set(a, f.storage);
  return m;
}

/**
 * Lead-record updates for info the AI just saved (§10ba). Uses lead-column-sync's guards — a name only
 * replaces a placeholder (phone number / empty), a phone only fills a gap — and additionally fills
 * email / company only when empty, so a value a person set is never overwritten.
 */
export function leadRecordUpdatesFromSavedInfo(
  saved: Record<string, unknown>,
  current: {
    name?: string | null;
    phone?: string | null;
    email?: string | null;
    company?: string | null;
  },
  index: LeadFieldIndex = DEFAULT_LEAD_FIELD_INDEX,
): Partial<Record<SyncableLeadColumn, string>> {
  const updates = buildLeadColumnUpdates(
    saved,
    profileLeadColumnMappings(index),
    current,
  );
  for (const col of ['email', 'company'] as const) {
    if (updates[col] && current[col]?.trim()) delete updates[col];
  }
  if (updates.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updates.email))
    delete updates.email;
  return updates;
}

/**
 * The value of the field the org gave a role (city, material, quantity, budget, timeline, …), from a
 * built profile — how code asks for a meaning without knowing the org's key. Undefined when the org
 * has no field with that role or the lead has no value.
 */
export function profileValueForRole(
  profile: Map<string, ProfileEntry>,
  role: LeadFieldRole,
): unknown {
  const field = indexOf(profile).forRole(role);
  if (!field) return undefined;
  const v = profile.get(field.key)?.value;
  return v === DECLINED || v === NOT_RELEVANT ? undefined : v;
}

/**
 * The value stored under a key or any of its aliases (e.g. "colorPreference" finds the org's colour
 * field), from a built profile. Declined / not-relevant answers come back as undefined.
 */
export function profileValue(
  profile: Map<string, ProfileEntry>,
  key: string,
): unknown {
  const v = profile.get(indexOf(profile).canonical(key))?.value;
  return v === DECLINED || v === NOT_RELEVANT ? undefined : v;
}

/** The dictionary a built profile resolved through. */
export function profileIndex(profile: Map<string, ProfileEntry>): LeadFieldIndex {
  return indexOf(profile);
}

/** The profile entry (value + where it came from) of the field the org gave a role. */
export function profileEntryForRole(
  profile: Map<string, ProfileEntry>,
  role: LeadFieldRole,
): ProfileEntry | undefined {
  const field = indexOf(profile).forRole(role);
  const e = field ? profile.get(field.key) : undefined;
  return e && e.value !== DECLINED && e.value !== NOT_RELEVANT ? e : undefined;
}

/** One row per known field with a value — what UIs (web, mobile, MCP) show for a lead. */
export interface ResolvedLeadField {
  key: string;
  label: string;
  value: unknown;
  display: string;
  role?: string;
  /** facts, or the lead column it is (name / phone / email / company) — how UIs find the phone. */
  storage: string;
  source: ProfileSource;
}

export function resolvedLeadFields(input: LeadProfileInput): ResolvedLeadField[] {
  return profileFields(buildLeadProfile(input));
}

/** resolvedLeadFields for an already-built profile (dictionary order, then unknown keys). */
export function profileFields(
  profile: Map<string, ProfileEntry>,
): ResolvedLeadField[] {
  const index = indexOf(profile);
  const order = new Map(index.fields.map((f, i) => [f.key, i]));
  return [...profile.values()]
    .map((e) => ({
      key: e.key,
      label: e.label,
      value: e.value,
      display: displayProfileValue(e.value),
      ...(index.field(e.key)?.role ? { role: index.field(e.key)!.role } : {}),
      storage: index.field(e.key)?.storage ?? 'facts',
      source: e.source,
    }))
    .sort((a, b) => (order.get(a.key) ?? 999) - (order.get(b.key) ?? 999));
}
