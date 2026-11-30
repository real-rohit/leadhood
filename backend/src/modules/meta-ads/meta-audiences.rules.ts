import { createHash } from 'node:crypto';
import {
  isPlatformSenderId,
  phoneMatchKey,
} from '../../shared/utils/phone.util.js';
import {
  externalIdFor,
  hashValue,
  metaPhoneDigits,
  nameParts,
} from './meta-signals.util.js';

/**
 * Meta audiences (package M2): the pure rules. No database, no Graph calls.
 *
 * Facts from Meta's Marketing API docs (read 2026-11-24, README-audiences.md has the links):
 * - A customer list is `POST act_<id>/customaudiences` with subtype CUSTOM and `customer_file_source`;
 *   people are added with `POST /{id}/users` and removed with `DELETE /{id}/users` (or POST with
 *   method=DELETE), at most 10,000 rows per request, grouped by a session (session_id, batch_seq,
 *   last_batch_flag). Changes "usually take up to 24 hours".
 * - `POST /{id}/usersreplace` swaps the whole list and "does not reset your ad set's learning phase";
 *   add / remove on `/users` does, when the audience is used in active ad sets. One replace at a time,
 *   90-minute session, same schema in every batch, cannot switch value-based on or off.
 * - Multi-key rows: EMAIL, PHONE, FN, LN, CT, COUNTRY (+ EXTERN_ID, not hashed). Normalise, then SHA-256:
 *   email trimmed lower case; phone digits with the country code, no leading zeros; fn / ln lower case
 *   letters (UTF-8 allowed only for names); ct lower case a-z, no spaces or punctuation; country ISO-2
 *   lower case. Missing keys are sent as empty strings.
 * - Value-based list: `is_value_based=1` and a LOOKALIKE_VALUE column, "any non-negative integer or
 *   floating-point number"; a lookalike made from it is value-based.
 * - Lookalike: `subtype=LOOKALIKE`, `origin_audience_id`, `lookalike_spec.ratio` 0.01-0.20 in steps of
 *   0.01; the source needs "at least 100 people" from a country. Up to v26 the countries go in the spec;
 *   from v27.0 `country` / `location_spec` are "no longer accepted" and location is set on the ad set.
 * - "Facebook refreshes members in a lookalike every 3 days if the lookalike belongs to an ad set." There
 *   is no call to rebuild a lookalike, and the spec cannot be edited: a new ratio or new countries need a
 *   new lookalike.
 * - Meta documents no match-rate number: `approximate_count_lower_bound` / `_upper_bound` are its size
 *   estimate, `operation_status` 411 = "Low match rate", `delivery_status` 300 = too small to use.
 */

// ───────────────────────────── Settings ─────────────────────────────

export type AudienceSyncMethod = 'auto' | 'incremental' | 'replace';
export const AUDIENCE_SYNC_METHODS: AudienceSyncMethod[] = [
  'auto',
  'incremental',
  'replace',
];

export interface AudienceSettings {
  /** Daily sync. Only true when the owner switched it on (unset = off, shown as "never switched on"). */
  enabled: boolean;
  seedBuyers: boolean;
  seedBuyersValue: boolean;
  seedQualified: boolean;
  seedVisitors: boolean;
  seedProductFamilies: boolean;
  seedCustomerTypes: boolean;
  /** Sales of the last N days make a buyer (30-1095). */
  buyerDays: number;
  /** Qualified / visit of the last N days (30-1095). */
  qualifiedDays: number;
  /** Won-stage leads without a sales record count as buyers (no value). */
  wonLeadsAreBuyers: boolean;
  /** Estimated sale values count in the buyer value (exact always counts). */
  valueIncludesEstimated: boolean;
  lookalikeBuyersValue: boolean;
  lookalikeBuyers: boolean;
  lookalikeQualified: boolean;
  /** 0.01-0.10 (1-10 % of the country). */
  lookalikeRatio: number;
  /** ISO-2 upper case; empty = from where the business sells. */
  lookalikeCountries: string[];
  /** Make a lookalike again when this share (%) of its seed changed and no active ad set uses it. */
  recreateChangePct: number;
  excludeCustomers: boolean;
  /** Lost in the last N days; 0 = off. */
  excludeLostDays: number;
  excludeJunk: boolean;
  /** Chatted in the last N days; 0 = off. */
  excludeChattedDays: number;
  syncMethod: AudienceSyncMethod;
}

export const DEFAULT_AUDIENCE_SETTINGS: AudienceSettings = {
  enabled: false,
  seedBuyers: true,
  seedBuyersValue: true,
  seedQualified: true,
  seedVisitors: true,
  seedProductFamilies: false,
  seedCustomerTypes: false,
  buyerDays: 730,
  qualifiedDays: 365,
  wonLeadsAreBuyers: true,
  valueIncludesEstimated: true,
  lookalikeBuyersValue: true,
  lookalikeBuyers: true,
  lookalikeQualified: true,
  lookalikeRatio: 0.01,
  lookalikeCountries: [],
  recreateChangePct: 50,
  excludeCustomers: true,
  excludeLostDays: 90,
  excludeJunk: true,
  excludeChattedDays: 30,
  syncMethod: 'auto',
};

const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const intIn = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v));
  return v === undefined || v === null || v === '' || !Number.isFinite(n)
    ? d
    : Math.min(hi, Math.max(lo, n));
};

/** Settings from `meta_ads_connections.metadata.audiences`; also reads the keys of the first version. */
export function readAudienceSettings(raw: unknown): AudienceSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const d = DEFAULT_AUDIENCE_SETTINGS;
  const ratio = Math.round(Number(r.lookalikeRatio) * 100) / 100;
  const lostDays =
    r.excludeLostDays !== undefined
      ? intIn(r.excludeLostDays, 0, 1095, d.excludeLostDays)
      : r.excludeLost === false
        ? 0
        : d.excludeLostDays;
  return {
    enabled: r.enabled === true,
    seedBuyers: bool(r.seedBuyers, d.seedBuyers),
    seedBuyersValue: bool(r.seedBuyersValue, d.seedBuyersValue),
    seedQualified: bool(r.seedQualified, d.seedQualified),
    seedVisitors: bool(r.seedVisitors, d.seedVisitors),
    seedProductFamilies: bool(r.seedProductFamilies, d.seedProductFamilies),
    seedCustomerTypes: bool(r.seedCustomerTypes, d.seedCustomerTypes),
    buyerDays: intIn(r.buyerDays, 30, 1095, d.buyerDays),
    qualifiedDays: intIn(r.qualifiedDays, 30, 1095, d.qualifiedDays),
    wonLeadsAreBuyers: bool(r.wonLeadsAreBuyers, d.wonLeadsAreBuyers),
    valueIncludesEstimated: bool(
      r.valueIncludesEstimated,
      d.valueIncludesEstimated,
    ),
    lookalikeBuyersValue: bool(r.lookalikeBuyersValue, d.lookalikeBuyersValue),
    lookalikeBuyers: bool(r.lookalikeBuyers, d.lookalikeBuyers),
    lookalikeQualified: bool(r.lookalikeQualified, d.lookalikeQualified),
    lookalikeRatio: ratio >= 0.01 && ratio <= 0.1 ? ratio : d.lookalikeRatio,
    lookalikeCountries: Array.isArray(r.lookalikeCountries)
      ? [
          ...new Set(
            r.lookalikeCountries
              .map((c: unknown) => String(c).trim().toUpperCase())
              .filter((c: string) => /^[A-Z]{2}$/.test(c)),
          ),
        ].slice(0, 5)
      : [],
    recreateChangePct: intIn(r.recreateChangePct, 20, 100, d.recreateChangePct),
    excludeCustomers: bool(r.excludeCustomers, d.excludeCustomers),
    excludeLostDays: lostDays,
    excludeJunk: bool(r.excludeJunk, d.excludeJunk),
    excludeChattedDays: intIn(
      r.excludeChattedDays,
      0,
      365,
      d.excludeChattedDays,
    ),
    syncMethod: AUDIENCE_SYNC_METHODS.includes(r.syncMethod)
      ? r.syncMethod
      : d.syncMethod,
  };
}

/** on / off as saved, or never_set (the owner never chose: it is off). */
export function switchState(raw: unknown): 'on' | 'off' | 'never_set' {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  if (r.enabled === true) return 'on';
  return r.enabled === false ? 'off' : 'never_set';
}

/** A patch from REST / MCP: only known keys, only the ones given (never wipes the rest). */
export function settingsPatch(body: unknown): Partial<AudienceSettings> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<
    string,
    unknown
  >;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(DEFAULT_AUDIENCE_SETTINGS) as Array<
    keyof AudienceSettings
  >) {
    if (b[k] !== undefined) out[k] = b[k];
  }
  return out;
}

// ───────────────────────────── Minimums ─────────────────────────────

/** Meta: a lookalike needs a source of at least 100 people (from one country). */
export const META_MIN_LOOKALIKE_SOURCE = 100;
/** A seed list (or a family / type list) is sent only from this size: smaller ones are useless to Meta. */
export const MIN_SEED_PEOPLE = 100;
/** Meta: at most 10,000 rows per /users or /usersreplace request. */
export const META_BATCH = 10_000;
/** Up to 5 countries for a lookalike; a country counts when 100+ seed people are from it. */
export const MAX_LOOKALIKE_COUNTRIES = 5;
export const MIN_COUNTRY_SHARE = 0.05;

export type SizeState = {
  state: 'ok' | 'too_small';
  people: number;
  needed: number;
  text: string;
};
export function sizeState(people: number, needed: number): SizeState {
  return people >= needed
    ? { state: 'ok', people, needed, text: `${people} people` }
    : {
        state: 'too_small',
        people,
        needed,
        text: `Too small yet: ${people} of ${needed} people`,
      };
}

// ───────────────────────────── People ─────────────────────────────

/** Why a person is never sent to Meta, in any list (not even the exclusion list). */
export type NeverUploadReason =
  'opted_out' | 'blocked' | 'vendor' | 'staff' | 'test' | 'no_identifier';
export const NEVER_UPLOAD_TEXT: Record<NeverUploadReason, string> = {
  opted_out: 'Asked not to be contacted',
  blocked: 'Blocked contact',
  vendor: 'Vendor or supplier',
  staff: 'Your own team or business number',
  test: 'Test lead',
  no_identifier: 'No phone or email',
};

/** One lead as the loader reads it (several leads of one person are merged). */
export interface AudienceLeadFacts {
  leadId: string;
  phone: string | null;
  email: string | null;
  name: string | null;
  /** Normalised city label (S4) and its country (ISO-2). */
  city: string | null;
  cityCountry: string | null;
  customerType: string | null;
  createdAt: Date;
  optedOut: boolean;
  blocked: boolean;
  vendor: boolean;
  test: boolean;
  /** Lead sits in a won stage. */
  won: boolean;
  qualifiedAt: Date | null;
  visitAt: Date | null;
  /** Lead sits in a lost stage since. */
  lostAt: Date | null;
  /** Junk: a "not interested / junk / disqualified" lost stage, or spam / fake / invalid number signs. */
  junk: boolean;
  lastChatAt: Date | null;
}

/** One sale of the S1 ledger, joined to its person by lead or customer phone. */
export interface AudienceSaleFacts {
  saleId: string;
  leadId: string | null;
  phone: string | null;
  saleDate: Date;
  value: number | null;
  currency: string;
  valueStanding: 'exact' | 'estimated' | 'missing';
  productFamily: string | null;
}

export interface AudiencePerson {
  /** external_id: sha256(org + person key); the member key and EXTERN_ID. */
  personHash: string;
  leadIds: string[];
  phone: string | null;
  email: string | null;
  name: string | null;
  city: string | null;
  country: string | null;
  customerType: string | null;
  never: NeverUploadReason[];
  lastSaleAt: Date | null;
  saleValue: number;
  /** Sales left out of the value (other currency, missing or estimated when not counted). */
  saleValueSkipped: number;
  families: string[];
  won: boolean;
  qualifiedAt: Date | null;
  visitAt: Date | null;
  lostAt: Date | null;
  junk: boolean;
  lastChatAt: Date | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/;
export function normaliseEmail(raw: string | null | undefined): string | null {
  const e = String(raw || '')
    .trim()
    .toLowerCase();
  return EMAIL_RE.test(e) ? e : null;
}

/** Person key: the phone match key (S4, last 10 digits of a real phone), else the email. */
export function personKeyOf(
  phone: string | null,
  email: string | null,
): string | null {
  if (phone && !isPlatformSenderId(phone)) {
    const k = phoneMatchKey(phone, 'real');
    if (k) return `ph:${k}`;
  }
  const e = normaliseEmail(email);
  return e ? `em:${e}` : null;
}

const max = (a: Date | null, b: Date | null) =>
  !a ? b : !b ? a : a > b ? a : b;
const min = (a: Date | null, b: Date | null) =>
  !a ? b : !b ? a : a < b ? a : b;

/**
 * Leads and sales → people. Leads of one person (same phone, else same email) are one person: one
 * opt-out, block, vendor or test flag on any of them keeps the whole person out. The sale value is the
 * sum of the person's sales in `currency` inside the buyer window (estimated only when allowed).
 */
export function buildPeople(
  organizationId: string,
  leads: AudienceLeadFacts[],
  sales: AudienceSaleFacts[],
  neverPhones: { staff: string[]; vendors: string[] },
  opts: { currency: string; valueIncludesEstimated: boolean; buyerSince: Date },
): { people: AudiencePerson[]; noIdentifier: number } {
  const keys = (xs: string[]) =>
    new Set(
      xs.map((p) => phoneMatchKey(p, 'real')).filter(Boolean) as string[],
    );
  const staff = keys(neverPhones.staff);
  const vendors = keys(neverPhones.vendors);
  const byKey = new Map<string, AudiencePerson>();
  const leadToKey = new Map<string, string>();
  let noIdentifier = 0;
  const sorted = [...leads].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  );
  for (const l of sorted) {
    const key = personKeyOf(l.phone, l.email);
    if (!key) {
      noIdentifier++;
      continue;
    }
    leadToKey.set(l.leadId, key);
    let p = byKey.get(key);
    if (!p) {
      p = {
        personHash: externalIdFor(organizationId, key),
        leadIds: [],
        phone: null,
        email: null,
        name: null,
        city: null,
        country: null,
        customerType: null,
        never: [],
        lastSaleAt: null,
        saleValue: 0,
        saleValueSkipped: 0,
        families: [],
        won: false,
        qualifiedAt: null,
        visitAt: null,
        lostAt: null,
        junk: false,
        lastChatAt: null,
      };
      byKey.set(key, p);
    }
    p.leadIds.push(l.leadId);
    // Newest lead first: its details win, older leads only fill gaps.
    p.phone ??= l.phone && !isPlatformSenderId(l.phone) ? l.phone : null;
    p.email ??= normaliseEmail(l.email);
    p.name ??= l.name;
    p.city ??= l.city;
    p.country ??= l.cityCountry;
    p.customerType ??= l.customerType;
    const add = (r: NeverUploadReason, on: boolean) =>
      on && !p.never.includes(r) && p.never.push(r);
    add('opted_out', l.optedOut);
    add('blocked', l.blocked);
    add(
      'vendor',
      l.vendor || (key.startsWith('ph:') && vendors.has(key.slice(3))),
    );
    add('test', l.test);
    add('staff', key.startsWith('ph:') && staff.has(key.slice(3)));
    p.won ||= l.won;
    p.qualifiedAt = min(p.qualifiedAt, l.qualifiedAt);
    p.visitAt = min(p.visitAt, l.visitAt);
    p.junk ||= l.junk;
    p.lastChatAt = max(p.lastChatAt, l.lastChatAt);
    // Lost counts only while no lead of the person is open or won after it: kept per lead, newest wins.
    if (p.leadIds.length === 1) p.lostAt = l.lostAt;
  }
  for (const s of sales) {
    const key =
      (s.leadId && leadToKey.get(s.leadId)) || personKeyOf(s.phone, null);
    const p = key ? byKey.get(key) : undefined;
    if (!p || s.saleDate < opts.buyerSince) continue;
    p.lastSaleAt = max(p.lastSaleAt, s.saleDate);
    if (s.productFamily && !p.families.includes(s.productFamily))
      p.families.push(s.productFamily);
    const counts =
      s.value != null &&
      s.value > 0 &&
      s.currency === opts.currency &&
      (s.valueStanding === 'exact' ||
        (s.valueStanding === 'estimated' && opts.valueIncludesEstimated));
    if (counts) p.saleValue += s.value!;
    else p.saleValueSkipped++;
  }
  for (const p of byKey.values()) {
    if (p.phone && !p.country) p.country = countryFromAnyPhone(p.phone);
  }
  return { people: [...byKey.values()], noIdentifier };
}

/** ISO-2 country from a phone's calling code, for the common codes only (null when unsure). */
const CALLING_TO_ISO: Record<string, string> = {
  '91': 'IN',
  '971': 'AE',
  '966': 'SA',
  '974': 'QA',
  '968': 'OM',
  '965': 'KW',
  '973': 'BH',
  '44': 'GB',
  '61': 'AU',
  '64': 'NZ',
  '977': 'NP',
  '880': 'BD',
  '94': 'LK',
  '65': 'SG',
  '60': 'MY',
  '254': 'KE',
  '27': 'ZA',
  '49': 'DE',
  '33': 'FR',
  '39': 'IT',
  '34': 'ES',
  '7': 'RU',
  '86': 'CN',
  '84': 'VN',
  '90': 'TR',
  '62': 'ID',
  '55': 'BR',
  '52': 'MX',
  '353': 'IE',
  '31': 'NL',
  '20': 'EG',
  '234': 'NG',
};
export function countryFromAnyPhone(
  phone: string | null | undefined,
): string | null {
  const d = metaPhoneDigits(phone);
  if (!d) return null;
  for (const len of [3, 2, 1]) {
    const iso = CALLING_TO_ISO[d.slice(0, len)];
    if (iso && d.length - len >= 7) return iso;
  }
  return null;
}

// ───────────────────────────── Lists ─────────────────────────────

export type ExclusionPart = 'customers' | 'lost' | 'junk' | 'chatting';
export const EXCLUSION_PART_TEXT: Record<ExclusionPart, string> = {
  customers: 'Existing customers',
  lost: 'Recently lost',
  junk: 'Junk, not interested or disqualified',
  chatting: 'Already in a chat with you',
};

export type SeedKind =
  | 'buyers'
  | 'buyers_value'
  | 'qualified'
  | 'visitors'
  | 'family'
  | 'customer_type';

export interface SeedList {
  key: string;
  kind: SeedKind;
  name: string;
  rule: string;
  valueBased: boolean;
  people: AudiencePerson[];
  size: SizeState;
  /** Lookalike made from this seed (key), when that lookalike is switched on. */
  lookalike: boolean;
}

export interface AudienceLists {
  seeds: SeedList[];
  exclusion: {
    people: AudiencePerson[];
    parts: Record<ExclusionPart, number>;
    rule: string;
  };
  /** People kept out of every list, by reason (a person counts once, under the first reason). */
  keptOut: Record<NeverUploadReason, number>;
  /** People dropped from seeds because they are junk. */
  junkDroppedFromSeeds: number;
}

const DAY = 86400_000;
const slug = (v: string) =>
  v
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'other';

/**
 * The lists, in one place. Order of the rules:
 * 1. a person with a never-upload reason (opt-out, blocked, vendor, staff, test) is in no list at all;
 * 2. junk people are in no seed (they can be in the exclusion list);
 * 3. seeds: buyers (a sale in the window, or a won lead when allowed), buyers with value (sale value > 0),
 *    qualified (qualified in the window, buyers included), visitors (visit in the window), and when switched
 *    on per product family (buyers) and per customer type (qualified people);
 * 4. exclusion: existing customers, lost in the last N days, junk, chatted in the last N days.
 * The exclusion list goes on every campaign Leadhood makes, so a person in a seed and in the exclusion is
 * not shown the ad: exclusions win.
 */
export function buildLists(
  people: AudiencePerson[],
  s: AudienceSettings,
  now: Date,
): AudienceLists {
  const keptOut: Record<NeverUploadReason, number> = {
    opted_out: 0,
    blocked: 0,
    vendor: 0,
    staff: 0,
    test: 0,
    no_identifier: 0,
  };
  const usable: AudiencePerson[] = [];
  for (const p of people) {
    if (!p.phone && !p.email) {
      keptOut.no_identifier++;
    } else if (p.never.length) {
      keptOut[p.never[0]]++;
    } else {
      usable.push(p);
    }
  }
  const since = (days: number) => new Date(now.getTime() - days * DAY);
  const buyerSince = since(s.buyerDays);
  const qualSince = since(s.qualifiedDays);
  const isBuyer = (p: AudiencePerson) =>
    (p.lastSaleAt != null && p.lastSaleAt >= buyerSince) ||
    (s.wonLeadsAreBuyers && p.won);
  const clean = usable.filter((p) => !p.junk);
  const junkDroppedFromSeeds = usable.length - clean.length;

  const seeds: SeedList[] = [];
  const seed = (
    key: string,
    kind: SeedKind,
    name: string,
    rule: string,
    list: AudiencePerson[],
    valueBased = false,
    lookalike = false,
  ) =>
    seeds.push({
      key,
      kind,
      name,
      rule,
      valueBased,
      people: list,
      size: sizeState(list.length, MIN_SEED_PEOPLE),
      lookalike,
    });

  const buyers = clean.filter(isBuyer);
  const qualified = clean.filter(
    (p) => isBuyer(p) || (p.qualifiedAt != null && p.qualifiedAt >= qualSince),
  );
  if (s.seedBuyers)
    seed(
      'buyers',
      'buyers',
      'Buyers',
      `People with a sale in the last ${s.buyerDays} days${s.wonLeadsAreBuyers ? ', or a lead in a Won stage' : ''}`,
      buyers,
      false,
      s.lookalikeBuyers,
    );
  if (s.seedBuyersValue)
    seed(
      'buyers_value',
      'buyers_value',
      'Buyers with value',
      `Buyers with a sale amount in the last ${s.buyerDays} days; each person carries the total they bought (${s.valueIncludesEstimated ? 'exact and estimated amounts' : 'exact amounts only'})`,
      buyers.filter((p) => p.saleValue > 0),
      true,
      s.lookalikeBuyersValue,
    );
  if (s.seedQualified)
    seed(
      'qualified',
      'qualified',
      'Qualified leads',
      `Leads that reached a qualified stage, a visit or a sale in the last ${s.qualifiedDays} days`,
      qualified,
      false,
      s.lookalikeQualified,
    );
  if (s.seedVisitors)
    seed(
      'visitors',
      'visitors',
      'Visitors',
      `People with a visit done in the last ${s.qualifiedDays} days`,
      clean.filter((p) => p.visitAt != null && p.visitAt >= qualSince),
    );
  if (s.seedProductFamilies) {
    const fams = new Map<string, AudiencePerson[]>();
    for (const p of buyers)
      for (const f of p.families) fams.set(f, [...(fams.get(f) ?? []), p]);
    for (const [f, list] of [...fams.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 10))
      seed(
        `family:${slug(f)}`,
        'family',
        `Buyers · ${f}`,
        `Buyers whose sales include the product family "${f}"`,
        list,
      );
  }
  if (s.seedCustomerTypes) {
    const types = new Map<string, AudiencePerson[]>();
    for (const p of qualified)
      if (p.customerType)
        types.set(p.customerType, [...(types.get(p.customerType) ?? []), p]);
    for (const [t, list] of [...types.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 10))
      seed(
        `type:${slug(t)}`,
        'customer_type',
        `Qualified · ${t}`,
        `Qualified leads and buyers of the customer type "${t}"`,
        list,
      );
  }

  const parts: Record<ExclusionPart, number> = {
    customers: 0,
    lost: 0,
    junk: 0,
    chatting: 0,
  };
  const exclusion: AudiencePerson[] = [];
  const lostSince = since(s.excludeLostDays);
  const chatSince = since(s.excludeChattedDays);
  for (const p of usable) {
    const hit: ExclusionPart[] = [];
    if (s.excludeCustomers && isBuyer(p)) hit.push('customers');
    if (s.excludeLostDays > 0 && p.lostAt && p.lostAt >= lostSince)
      hit.push('lost');
    if (s.excludeJunk && p.junk) hit.push('junk');
    if (s.excludeChattedDays > 0 && p.lastChatAt && p.lastChatAt >= chatSince)
      hit.push('chatting');
    if (!hit.length) continue;
    exclusion.push(p);
    for (const h of hit) parts[h]++;
  }
  const ruleParts = [
    s.excludeCustomers && 'existing customers',
    s.excludeLostDays > 0 && `lost in the last ${s.excludeLostDays} days`,
    s.excludeJunk && 'junk / not interested / disqualified',
    s.excludeChattedDays > 0 &&
      `chatted in the last ${s.excludeChattedDays} days`,
  ].filter(Boolean);
  return {
    seeds,
    exclusion: {
      people: exclusion,
      parts,
      rule: ruleParts.length
        ? `People ads should skip: ${ruleParts.join(', ')}`
        : 'Nothing is excluded (all parts are off)',
    },
    keptOut,
    junkDroppedFromSeeds,
  };
}

// ───────────────────────────── Identifier rows ─────────────────────────────

export const AUDIENCE_SCHEMA = [
  'EXTERN_ID',
  'PHONE',
  'EMAIL',
  'FN',
  'LN',
  'CT',
  'COUNTRY',
] as const;
export const VALUE_SCHEMA = [...AUDIENCE_SCHEMA, 'LOOKALIKE_VALUE'] as const;

/** City in Meta's form: lower case a-z only (no spaces, punctuation or other scripts). */
export function cityToken(city: string | null | undefined): string | null {
  const c = String(city || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  return c.length >= 2 ? c : null;
}

export const sha256 = (v: string) =>
  createHash('sha256').update(v).digest('hex');

/** The hashed row for one person (empty strings for unknown keys), plus the value for a value-based list. */
export function identifierRow(
  p: AudiencePerson,
  valueBased: boolean,
): Array<string | number> {
  const { fn, ln } = nameParts(p.name);
  const row: Array<string | number> = [
    p.personHash,
    hashValue(metaPhoneDigits(p.phone)) ?? '',
    hashValue(normaliseEmail(p.email)) ?? '',
    hashValue(fn) ?? '',
    hashValue(ln) ?? '',
    hashValue(cityToken(p.city)) ?? '',
    hashValue(p.country ? p.country.toLowerCase() : null) ?? '',
  ];
  if (valueBased) row.push(Math.round(p.saleValue * 100) / 100);
  return row;
}

export const rowHash = (row: Array<string | number>) =>
  sha256(JSON.stringify(row));

/** Which identifier kinds a set of rows carries (for "better matching" counts). */
export function identifierCoverage(
  rows: Array<Array<string | number>>,
): Record<string, number> {
  const out: Record<string, number> = {
    PHONE: 0,
    EMAIL: 0,
    FN: 0,
    LN: 0,
    CT: 0,
    COUNTRY: 0,
  };
  for (const r of rows) {
    AUDIENCE_SCHEMA.forEach((k, i) => {
      if (k !== 'EXTERN_ID' && r[i]) out[k]++;
    });
  }
  return out;
}

// ───────────────────────────── Incremental sync ─────────────────────────────

export type MemberRow = {
  personHash: string;
  rowHash: string;
  payload: Array<string | number>;
};

/**
 * What to send: people not on the audience or whose row changed (new email, new value) are added; people
 * no longer in the list, and the old row of a changed person, are removed. Same input twice = nothing.
 */
export function diffMembers(
  desired: MemberRow[],
  current: MemberRow[],
): { add: MemberRow[]; remove: MemberRow[]; unchanged: number } {
  const cur = new Map(current.map((m) => [m.personHash, m]));
  const want = new Map(desired.map((m) => [m.personHash, m]));
  const add: MemberRow[] = [];
  const remove: MemberRow[] = [];
  let unchanged = 0;
  for (const d of want.values()) {
    const c = cur.get(d.personHash);
    if (!c) add.push(d);
    else if (c.rowHash !== d.rowHash) {
      remove.push(c);
      add.push(d);
    } else unchanged++;
  }
  for (const c of cur.values()) if (!want.has(c.personHash)) remove.push(c);
  return { add, remove, unchanged };
}

/** Split into Meta's batches of at most 10,000. */
export function batches<T>(xs: T[], size = META_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

/**
 * auto: replace when the audience is used by an active ad set (Meta: replace does not reset learning,
 * add / remove does) and something changed; add / remove otherwise.
 */
export function pickMethod(
  setting: AudienceSyncMethod,
  usedByActiveAdSet: boolean,
  valueBased: boolean,
): 'incremental' | 'replace' {
  void valueBased;
  if (setting === 'incremental' || setting === 'replace') return setting;
  return usedByActiveAdSet ? 'replace' : 'incremental';
}

// ───────────────────────────── Lookalikes ─────────────────────────────

/**
 * Countries for the lookalikes: the owner's list, else the countries 5 %+ of the seed people come from
 * with 100+ people each (Meta's per-country minimum), at most 5, most people first; India when none
 * qualifies but the seed is mostly Indian.
 */
export function pickCountries(
  seed: AudiencePerson[],
  manual: string[],
): {
  countries: string[];
  byCountry: Record<string, number>;
  source: 'settings' | 'data';
} {
  const byCountry: Record<string, number> = {};
  for (const p of seed)
    if (p.country)
      byCountry[p.country.toUpperCase()] =
        (byCountry[p.country.toUpperCase()] ?? 0) + 1;
  if (manual.length)
    return { countries: manual, byCountry, source: 'settings' };
  const total = seed.length || 1;
  const countries = Object.entries(byCountry)
    .filter(
      ([, n]) =>
        n >= META_MIN_LOOKALIKE_SOURCE && n / total >= MIN_COUNTRY_SHARE,
    )
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_LOOKALIKE_COUNTRIES)
    .map(([c]) => c);
  return { countries, byCountry, source: 'data' };
}

/** Graph major version number ("v23.0" → 23). */
export const graphMajor = (version: string) =>
  Number(/^v(\d+)/.exec(version)?.[1] ?? 0);

/** lookalike_spec for this Graph version: countries in the spec up to v26, on the ad set from v27. */
export function lookalikeSpec(
  ratio: number,
  countries: string[],
  graphVersion: string,
): Record<string, unknown> {
  const spec: Record<string, unknown> = {
    ratio,
    allow_international_seeds: false,
  };
  if (graphMajor(graphVersion) < 27 && countries.length) {
    if (countries.length === 1) spec.country = countries[0];
    else spec.location_spec = { geo_locations: { countries } };
  }
  return spec;
}

export type LookalikeDecision =
  | { action: 'none'; reason: string }
  | { action: 'create'; reason: string }
  | { action: 'recreate'; reason: string };

/**
 * Meta refreshes a lookalike from its source every 3 days while an ad set uses it, so a used lookalike
 * follows its seed by itself. A lookalike is made again only when its spec changed (ratio, countries)
 * or, while no active ad set uses it (so Meta does not refresh it), when the seed changed by
 * `recreateChangePct` % or more since it was made.
 */
export function lookalikeDecision(a: {
  exists: boolean;
  seedPeople: number;
  seedOnMeta: number;
  countries: string[];
  prevSpec: { ratio?: number; countries?: string[] } | null;
  ratio: number;
  seedSizeAtCreation: number | null;
  changedSinceCreation: number;
  usedByActiveAdSet: boolean;
  recreateChangePct: number;
}): LookalikeDecision {
  if (
    a.seedOnMeta < META_MIN_LOOKALIKE_SOURCE ||
    a.seedPeople < META_MIN_LOOKALIKE_SOURCE
  )
    return {
      action: 'none',
      reason: `Too small yet: the seed needs ${META_MIN_LOOKALIKE_SOURCE} people on Meta (${a.seedOnMeta} now)`,
    };
  if (!a.countries.length)
    return {
      action: 'none',
      reason: 'No country has 100 or more people in the seed',
    };
  if (!a.exists) return { action: 'create', reason: 'Seed is big enough' };
  const prev = a.prevSpec ?? {};
  const sameCountries =
    [...(prev.countries ?? [])].sort().join(',') ===
    [...a.countries].sort().join(',');
  if (prev.ratio !== a.ratio || !sameCountries)
    return {
      action: 'recreate',
      reason:
        'The size or the countries changed (Meta cannot edit a lookalike)',
    };
  if (a.usedByActiveAdSet)
    return {
      action: 'none',
      reason:
        'Used by an active ad set: Meta refreshes it from the seed every 3 days',
    };
  const base = Math.max(1, a.seedSizeAtCreation ?? a.seedPeople);
  const changedPct = (a.changedSinceCreation / base) * 100;
  if (changedPct >= a.recreateChangePct)
    return {
      action: 'recreate',
      reason: `The seed changed by ${Math.round(changedPct)}% since the lookalike was made and no ad set uses it`,
    };
  return {
    action: 'none',
    reason: `Up to date (seed changed ${Math.round(changedPct)}% since it was made)`,
  };
}
