import {
  isPlatformSenderId,
  normalizePhoneNumber,
  toEvolutionCustomerPhone,
  toStoredLeadPhone,
} from '../leads/utils/phone.util.js';
import { humanizeFormAnswer } from '../leads/utils/lead-qualification.util.js';

/** Pure helpers for Meta lead-form leads (Meta 360 WS2). No DB, no HTTP. */

export type LeadFormField = { name?: string; values?: unknown[] };

export type LeadFormContact = {
  name: string | null;
  email: string | null;
  city: string | null;
  company: string | null;
  /** The phone exactly as the form sent it. */
  rawPhone: string | null;
  /** `leads.phone` form (digits with country code), null when the number is not usable. */
  phone: string | null;
  /** `conversations.customer_phone` form (digits with country code), null when not usable. */
  chatPhone: string | null;
  /** Every other answer, question → answer, for the lead's data and the inbox note. */
  answers: Record<string, string>;
};

const CONTACT_QUESTIONS = new Set([
  'full_name',
  'first_name',
  'last_name',
  'phone',
  'phone_number',
  'email',
  'work_email',
  'city',
  'company_name',
  'inbox_url',
]);

const TEST_VALUE = /^<\s*test lead:/i;

function firstValue(field: LeadFormField | undefined): string | null {
  const raw = Array.isArray(field?.values) ? field!.values![0] : null;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim();
  return text ? text : null;
}

function findField(fields: LeadFormField[], test: (name: string) => boolean): string | null {
  for (const f of fields) {
    const n = String(f?.name || '').toLowerCase();
    if (n && test(n)) {
      const v = firstValue(f);
      if (v) return v;
    }
  }
  return null;
}

/** Numbers people type to get past a required field: one digit repeated, 1234567890, 9876543210. */
export function isJunkPhoneDigits(digits: string): boolean {
  const local = digits.slice(-10);
  if (local.length < 8) return true;
  if (/^(\d)\1+$/.test(local)) return true;
  return local === '1234567890' || local === '0123456789' || local === '9876543210';
}

/**
 * A usable phone from a form answer, in the CRM's stored forms. The form usually sends the number
 * with its country code ("+9198…"); a bare local number gets the org's default code.
 */
export function normalizeLeadFormPhone(
  raw: string | null | undefined,
  defaultCountryCode?: string | null,
): { phone: string | null; chatPhone: string | null } {
  const none = { phone: null, chatPhone: null };
  if (!raw) return none;
  const trimmed = String(raw).trim();
  if (!trimmed || TEST_VALUE.test(trimmed) || isPlatformSenderId(trimmed)) return none;
  const stored = toStoredLeadPhone(trimmed, defaultCountryCode || undefined);
  if (!stored) return none;
  const digits = stored.replace(/\D/g, '');
  if (digits.length < 10 || isJunkPhoneDigits(digits)) return none;
  // An Indian number must be a mobile (6-9) — landlines and typos cannot get a WhatsApp message.
  if (digits.length === 12 && digits.startsWith('91') && !/^91[6-9]/.test(digits)) return none;
  const chatPhone =
    toEvolutionCustomerPhone(trimmed.startsWith('+') || /^00[1-9]/.test(trimmed) ? `+${digits}` : trimmed, defaultCountryCode || undefined) ||
    digits;
  return { phone: stored, chatPhone };
}

/** Name, phone, email, city and the remaining answers from a lead's field_data. */
export function extractLeadFormContact(
  fieldData: LeadFormField[] | null | undefined,
  defaultCountryCode?: string | null,
): LeadFormContact {
  const fields = Array.isArray(fieldData) ? fieldData : [];
  const clean = (v: string | null) => (v && !TEST_VALUE.test(v) ? v : null);

  const full = clean(findField(fields, (n) => n === 'full_name' || n === 'name'));
  const first = clean(findField(fields, (n) => n === 'first_name'));
  const last = clean(findField(fields, (n) => n === 'last_name'));
  const name = (full || [first, last].filter(Boolean).join(' ') || '').replace(/\s+/g, ' ').trim().slice(0, 255) || null;

  const rawPhone = findField(fields, (n) => n === 'phone_number' || n === 'phone' || n.includes('phone') || n.includes('mobile') || n.includes('whatsapp'));
  const { phone, chatPhone } = normalizeLeadFormPhone(rawPhone, defaultCountryCode);

  const rawEmail = clean(findField(fields, (n) => n === 'email' || n === 'work_email' || n.includes('email')));
  const email = rawEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail.toLowerCase().slice(0, 255) : null;

  const city = clean(findField(fields, (n) => n === 'city' || n.includes('city')));
  const company = clean(findField(fields, (n) => n === 'company_name' || n === 'company'));

  const answers: Record<string, string> = {};
  for (const f of fields) {
    const q = String(f?.name || '').trim();
    const v = clean(firstValue(f));
    if (!q || !v || CONTACT_QUESTIONS.has(q.toLowerCase())) continue;
    if (Object.keys(answers).length >= 40) break;
    answers[q.slice(0, 200)] = humanizeFormAnswer(v).slice(0, 500);
  }

  return { name, email, city: city ? city.slice(0, 120) : null, company: company ? company.slice(0, 255) : null, rawPhone, phone, chatPhone, answers };
}

/** Meta's lead testing tool fills every field with "<test lead: dummy data for …>". */
export function isMetaTestLead(fieldData: LeadFormField[] | null | undefined): boolean {
  return (Array.isArray(fieldData) ? fieldData : []).some((f) => {
    const v = firstValue(f);
    return !!v && TEST_VALUE.test(v);
  });
}

export type LeadQualityFlags = {
  /** The phone already had a CRM lead or an earlier form submission. */
  duplicate?: boolean;
  /** No phone, or one that cannot be a real mobile number. */
  invalidPhone?: boolean;
  /** Sent by Meta's lead testing tool. */
  test?: boolean;
  /** Not from an ad (is_organic): shared form link or a test. */
  organic?: boolean;
  /** One of the org's own numbers. */
  internalPhone?: boolean;
  /** Neither a usable phone nor an email. */
  noContact?: boolean;
  /** A junk lead: one of the three reasons below. The Conversions API reports it as Disqualified. */
  spam?: boolean;
  /** The name is not a name: "test", "asdf", digits, one letter, a key held down. */
  fakeName?: boolean;
  /** The same phone sent the form 3+ times in 24 hours. */
  repeatSubmits?: boolean;
  /** The city answered is outside the org's service areas (only when the org set them). */
  outOfArea?: boolean;
};

/** Earlier submissions from the same phone within 24 hours that make the next one junk. */
export const REPEAT_SUBMITS_LIMIT = 2;

const FAKE_NAMES = new Set([
  'test', 'testing', 'tester', 'asdf', 'asd', 'qwerty', 'abc', 'abcd', 'xyz', 'xxx', 'na', 'n/a', 'none', 'nil', 'no', 'null',
  'unknown', 'fake', 'dummy', 'sample', 'demo', 'hello', 'hi', 'name', 'my name', 'nothing', 'nobody', 'aaa', 'zzz',
]);

/**
 * True when a form's name answer cannot be a person's name. Names in any script are fine; only
 * Latin text is checked for vowel-less key mashes, so "Brijesh" or "राहुल" never trip it.
 */
export function looksLikeFakeName(raw: string | null | undefined): boolean {
  const name = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!name) return false; // A missing name is not proof of junk.
  if (FAKE_NAMES.has(name)) return true;
  const letters = name.replace(/[^\p{L}]/gu, '');
  if (letters.length < 2) return true;
  if ((name.match(/\d/g) || []).length >= 4) return true;
  if (/^(.)\1{2,}$/u.test(letters)) return true;
  // One Latin word of 6+ letters with no vowel (incl. y): a key mash such as "sdfghj".
  return name.split(' ').some((w) => /^[a-z]{6,}$/.test(w) && !/[aeiouy]/.test(w));
}

/**
 * True when the city is outside every service area. An area matches when one name contains the
 * other ("Jaipur" ~ "Jaipur, Rajasthan"). No areas set, or no city answered, means no judgement.
 */
export function isOutOfServiceArea(city: string | null | undefined, areas: string[] | null | undefined): boolean {
  const c = String(city ?? '').trim().toLowerCase();
  const list = (areas ?? []).map((a) => a.trim().toLowerCase()).filter(Boolean);
  if (!c || !list.length) return false;
  return !list.some((a) => c.includes(a) || a.includes(c));
}

export function leadQualityFlags(input: {
  fieldData: LeadFormField[] | null | undefined;
  contact: LeadFormContact;
  isOrganic?: boolean | null;
  duplicate?: boolean;
  internalPhone?: boolean;
  /** Other form submissions from this phone in the 24 hours before this one. */
  recentSubmits?: number;
  serviceAreas?: string[];
}): LeadQualityFlags {
  const flags: LeadQualityFlags = {};
  if (isMetaTestLead(input.fieldData)) flags.test = true;
  if (input.isOrganic === true) flags.organic = true;
  if (!input.contact.phone) flags.invalidPhone = true;
  if (!input.contact.phone && !input.contact.email) flags.noContact = true;
  if (input.duplicate) flags.duplicate = true;
  if (input.internalPhone) flags.internalPhone = true;
  if (!flags.test) {
    if (looksLikeFakeName(input.contact.name)) flags.fakeName = true;
    if ((input.recentSubmits ?? 0) >= REPEAT_SUBMITS_LIMIT) flags.repeatSubmits = true;
    if (isOutOfServiceArea(input.contact.city, input.serviceAreas)) flags.outOfArea = true;
    if (flags.fakeName || flags.repeatSubmits || flags.outOfArea) flags.spam = true;
  }
  return flags;
}

/** True when CAPI should not report this form lead as a real lead. */
export function isLowQualityFormLead(flags: LeadQualityFlags | null | undefined): boolean {
  return !!(flags?.test || flags?.internalPhone || flags?.noContact || flags?.invalidPhone);
}

export type IngestDecision =
  | { action: 'skip'; reason: 'test_lead' | 'organization_phone' | 'no_contact' }
  | { action: 'merge'; leadId: string }
  | { action: 'create' };

/**
 * Create a new CRM lead or merge into one that exists. `linkedLeadId` is the lead the attribution
 * row already points to (an earlier poll matched it); `openLeadId` an open lead with the same phone.
 */
export function decideLeadIngest(input: {
  flags: LeadQualityFlags;
  linkedLeadId?: string | null;
  openLeadId?: string | null;
}): IngestDecision {
  if (input.flags.test) return { action: 'skip', reason: 'test_lead' };
  if (input.flags.internalPhone) return { action: 'skip', reason: 'organization_phone' };
  if (input.linkedLeadId) return { action: 'merge', leadId: input.linkedLeadId };
  if (input.openLeadId) return { action: 'merge', leadId: input.openLeadId };
  if (input.flags.noContact) return { action: 'skip', reason: 'no_contact' };
  return { action: 'create' };
}

// ---------------------------------------------------------------- settings

export type LeadFormAutoReply = {
  enabled: boolean;
  /** WhatsApp number the first message goes from. */
  whatsappInstanceId: string | null;
  /** DoubleTick: approved template (whatsapp_templates id); its variables fill from the lead. */
  templateId: string | null;
  /** WhatsApp Cloud API: approved template name + language + body values ({{name}}, {{city}}). */
  templateName: string | null;
  templateLanguage: string | null;
  templateBodyVars: string[];
  /** WhatsApp Web (Evolution) number: plain first message ({{name}}, {{city}}). */
  text: string | null;
};

export type LeadFormSettings = {
  /** Make a CRM lead from every new form submission (else only link to a lead that exists). */
  createLeads: boolean;
  autoReply: LeadFormAutoReply;
  /**
   * Cities / states the business serves. A form lead from another city is marked junk (outOfArea)
   * and reported to Meta as Disqualified. Empty = every place is fine.
   */
  serviceAreas: string[];
};

export const DEFAULT_LEAD_FORM_SETTINGS: LeadFormSettings = {
  createLeads: true,
  serviceAreas: [],
  autoReply: {
    enabled: true,
    whatsappInstanceId: null,
    templateId: null,
    templateName: null,
    templateLanguage: null,
    templateBodyVars: [],
    text: null,
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidOrNull(v: unknown): string | null {
  return typeof v === 'string' && UUID.test(v.trim()) ? v.trim() : null;
}

function textOrNull(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}

/** Up to 50 area names, trimmed, no repeats (case-insensitive). */
export function readServiceAreas(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    const t = String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out.slice(0, 50);
}

/** Saved settings (any shape) → a complete, safe settings object. */
export function readLeadFormSettings(raw: unknown): LeadFormSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const a = (r.autoReply && typeof r.autoReply === 'object' ? r.autoReply : {}) as Record<string, any>;
  return {
    createLeads: r.createLeads !== false,
    serviceAreas: readServiceAreas(r.serviceAreas),
    autoReply: {
      enabled: a.enabled !== false,
      whatsappInstanceId: uuidOrNull(a.whatsappInstanceId),
      templateId: uuidOrNull(a.templateId),
      templateName: textOrNull(a.templateName, 512),
      templateLanguage: textOrNull(a.templateLanguage, 16),
      templateBodyVars: Array.isArray(a.templateBodyVars)
        ? a.templateBodyVars.slice(0, 10).map((v: unknown) => String(v ?? '').slice(0, 300))
        : [],
      text: textOrNull(a.text, 1000),
    },
  };
}

export type LeadFormSettingsPatch = {
  createLeads?: boolean;
  serviceAreas?: string[];
  autoReply?: Partial<LeadFormAutoReply>;
};

/** Only the keys that were sent change; everything else keeps its saved value. */
export function mergeLeadFormSettings(saved: LeadFormSettings, patch: LeadFormSettingsPatch): LeadFormSettings {
  const next: Record<string, any> = { ...saved, autoReply: { ...saved.autoReply } };
  if (typeof patch?.createLeads === 'boolean') next.createLeads = patch.createLeads;
  if (Array.isArray(patch?.serviceAreas)) next.serviceAreas = patch.serviceAreas;
  const a = (patch?.autoReply && typeof patch.autoReply === 'object' ? patch.autoReply : {}) as Record<string, unknown>;
  for (const key of Object.keys(saved.autoReply)) {
    if (a[key] !== undefined) next.autoReply[key] = a[key];
  }
  return readLeadFormSettings(next);
}

/** `{{name}}` (first name) and `{{city}}` in an auto-reply text or template value. */
export function fillLeadFormPlaceholders(
  template: string,
  values: { name?: string | null; city?: string | null },
): string {
  const firstName = (values.name || '').trim().split(/\s+/)[0] || '';
  return template
    .replace(/\{\{\s*name\s*\}\}/gi, firstName || 'there')
    .replace(/\{\{\s*city\s*\}\}/gi, (values.city || '').trim())
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** The auto-reply only goes to a fresh submission (a late poll or a backfill never messages old leads). */
export const AUTO_REPLY_MAX_LEAD_AGE_MS = 2 * 60 * 60 * 1000;

export type AutoReplySkipReason =
  | 'off'
  | 'not_new_submission'
  | 'no_phone'
  | 'low_quality'
  | 'old_lead'
  | 'chat_active'
  | 'blocked';

/**
 * May the first message go out? Follow-up "don't disturb": never on top of a chat that had any
 * message in the last 24 hours, never to a blocked contact, never for an old or junk submission.
 */
export function autoReplySkipReason(input: {
  settings: LeadFormAutoReply;
  source: 'webhook' | 'poll' | 'backfill';
  flags: LeadQualityFlags;
  hasPhone: boolean;
  leadCreatedTime: Date | null;
  lastChatMessageAt: Date | null;
  blocked: boolean;
  now?: Date;
}): AutoReplySkipReason | null {
  const now = (input.now ?? new Date()).getTime();
  if (!input.settings.enabled) return 'off';
  if (input.source === 'backfill') return 'not_new_submission';
  if (!input.hasPhone) return 'no_phone';
  if (isLowQualityFormLead(input.flags)) return 'low_quality';
  if (!input.leadCreatedTime || now - input.leadCreatedTime.getTime() > AUTO_REPLY_MAX_LEAD_AGE_MS) return 'old_lead';
  if (input.blocked) return 'blocked';
  if (input.lastChatMessageAt && now - input.lastChatMessageAt.getTime() < 24 * 60 * 60 * 1000) return 'chat_active';
  return null;
}

/** Last 10 digits, for phone matching across stored formats. */
export function last10(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const d = normalizePhoneNumber(phone).slice(-10);
  return d.length === 10 ? d : null;
}

/**
 * Tokens that may read a Page's form leads, best first, no repeats:
 * the "Connect Meta" Page token, a Page token made from the main token (it carries
 * leads_retrieval), the Page token saved with the Facebook Page, then the main token itself.
 */
export function orderLeadTokens(input: {
  unifiedPage?: string | null;
  derivedPage?: string | null;
  savedPage?: string | null;
  main?: string | null;
}): string[] {
  const list = [input.unifiedPage, input.derivedPage, input.savedPage, input.main];
  return [...new Set(list.filter((t): t is string => typeof t === 'string' && t.length > 0))];
}
