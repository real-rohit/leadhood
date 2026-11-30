import { looksLikeContactNotName } from '../../leads/utils/lead-name.util.js';
import type {
  DoubletickCreateTemplatePayload,
  DoubletickTemplateListItem,
} from '../providers/doubletick-api.client.js';
import type { WhatsappTemplateButton } from '../../../core/database/schema/whatsapp_templates.js';

/**
 * Follow-up situations a template can be tagged with. Window-closed follow-ups pick an
 * approved template whose purpose matches the lead (stage / playbook step / follow-up subject).
 */
export const WHATSAPP_TEMPLATE_PURPOSES = [
  { key: 'enquiry_followup', label: 'Enquiry follow-up' },
  { key: 'quote_reminder', label: 'Quote / price follow-up' },
  { key: 'visit_reminder', label: 'Visit / meeting reminder' },
  { key: 'catalogue_followup', label: 'Catalogue / photos follow-up' },
  { key: 'sample_followup', label: 'Sample follow-up' },
  { key: 'order_update', label: 'Order / dispatch update' },
  { key: 'payment_reminder', label: 'Payment reminder' },
  { key: 'general_checkin', label: 'General check-in' },
  { key: 'social_handoff', label: 'First WhatsApp message after an Instagram / Facebook chat' },
] as const;

export type WhatsappTemplatePurpose = (typeof WHATSAPP_TEMPLATE_PURPOSES)[number]['key'];

export const WHATSAPP_TEMPLATE_PURPOSE_KEYS: string[] = WHATSAPP_TEMPLATE_PURPOSES.map((p) => p.key);

/**
 * Lead data a template variable can be filled from. `fallback` is sent when the lead has no
 * value, so a template send never fails on a missing field.
 */
export const WHATSAPP_TEMPLATE_VARIABLE_SOURCES = [
  // No name → the name is dropped ("Namaste ji,"), never "Sir/Madam ji" (owner 31 Oct 2026).
  { key: 'customer_name', label: 'Customer name', fallback: '' },
  { key: 'first_name', label: 'Customer first name', fallback: '' },
  { key: 'company', label: 'Customer company', fallback: 'your company' },
  // "your requirement" made "Aapki your requirement requirement …" in Hinglish templates.
  // The real fallback is per org (resolveProductFallback): setting → top category → dropped.
  { key: 'product', label: 'Product of interest', fallback: '' },
  { key: 'agent_name', label: 'Assigned agent name', fallback: 'our team' },
  { key: 'business_name', label: 'Our business name', fallback: 'our team' },
] as const;

export type WhatsappTemplateVariableSource = (typeof WHATSAPP_TEMPLATE_VARIABLE_SOURCES)[number]['key'];

/** Org setting (organizations.settings) for the product written when a lead has none. */
export const TEMPLATE_PRODUCT_FALLBACK_KEY = 'templateProductFallback';
export const TEMPLATE_PRODUCT_FALLBACK_MAX = 60;
/**
 * Last resort when the org has no setting and no product category and the approved body needs a
 * word there ("Aapne {{product}} ke liye enquiry ki thi" → "Aapne product ke liye …"): the
 * approved text around the variable cannot change, so dropping would leave "Aapne  ke liye".
 */
export const NEUTRAL_PRODUCT_FALLBACK = 'product';

export type ProductFallbackSource = 'setting' | 'category' | 'none';

/** Product text that is safe to write to a customer, or null. */
export function cleanProductFallback(value: unknown): string | null {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text || text.length > TEMPLATE_PRODUCT_FALLBACK_MAX) return null;
  if (!/\p{L}/u.test(text) || unsafeTemplateValuesReason([text])) return null;
  return text;
}

/**
 * The product written when a lead has none (owner 31 Oct 2026), in this order:
 * 1. the org's saved text (templateProductFallback, e.g. "Marble / Granite");
 * 2. the org's most common product category ("Tiles", "Sofa");
 * 3. none → the product is dropped where the sentence still reads ("Regarding your enquiry"),
 *    else NEUTRAL_PRODUCT_FALLBACK.
 */
export function resolveProductFallback(
  settings: Record<string, unknown> | null | undefined,
  topCategory: string | null | undefined,
): { productFallback: string | null; source: ProductFallbackSource } {
  const saved = cleanProductFallback((settings || {})[TEMPLATE_PRODUCT_FALLBACK_KEY]);
  if (saved) return { productFallback: saved, source: 'setting' };
  const category = cleanProductFallback(topCategory);
  if (category) return { productFallback: category, source: 'category' };
  return { productFallback: null, source: 'none' };
}

/** Variable sources with this org's product fallback (template screens, MCP options). */
export function variableSourcesForOrg(productFallback: string | null) {
  return WHATSAPP_TEMPLATE_VARIABLE_SOURCES.map((s) =>
    s.key === 'product' ? { ...s, fallback: productFallback || '' } : { ...s },
  );
}

export type WhatsappTemplateVariableContext = Partial<Record<WhatsappTemplateVariableSource, string | null>>;

/** Meta/DoubleTick template names: lowercase a-z, 0-9 and underscores. */
export function normalizeTemplateName(name: string): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 512);
}

/** Variable names in order of first appearance: "Hi {{customer_name}} … {{product}}" → [customer_name, product]. */
export function extractTemplateVariables(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const m of String(text || '').matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) {
    if (!out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

/** "Hi {{1}}", "Dear {{1}}", "Namaste {{1}} ji": the variable right after a greeting is the name. */
function followsGreeting(variable: string, body?: string | null): boolean {
  if (!body) return false;
  const re = new RegExp(
    `(^|[\\s,.!])(hi|hii|hello|hey|dear|namaste|namaskar|greetings|good (morning|afternoon|evening))[\\s,]+\\{\\{\\s*${variable}\\s*\\}\\}`,
    'i',
  );
  return re.test(body);
}

/**
 * A variable named like a source maps to it by default ({{product}} → product). With the body,
 * a numbered Cloud API variable after a greeting ("Hi {{1}}") maps to the customer name; other
 * numbered ones ({{2}} = a date, a time …) stay unmapped and must be typed or mapped.
 */
export function defaultVariableMap(variables: string[], body?: string | null): Record<string, string> {
  const sourceKeys = WHATSAPP_TEMPLATE_VARIABLE_SOURCES.map((s) => s.key as string);
  const map: Record<string, string> = {};
  for (const v of variables) {
    const key = v.toLowerCase();
    if (sourceKeys.includes(key)) map[v] = key;
    else if (key === 'name') map[v] = 'customer_name';
    else if (followsGreeting(v, body)) map[v] = 'customer_name';
  }
  return map;
}

/**
 * Name looks like a real person/company — not a phone number, digits only, "Lead 1234",
 * "WhatsApp Contact", "Customer 12", "Unknown", "[Name]", "Sir/Madam" or a bare emoji.
 */
export function usableCustomerName(name: string | null | undefined): string | null {
  const s = String(name || '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (!/\p{L}/u.test(s)) return null; // digits, phone numbers, emoji, punctuation only
  if (/^[+\d\s()-]{6,}$/.test(s)) return null;
  if (/^(unknown|customer|client|lead|contact|user|guest|n\/?a|na|null|undefined|none|test)$/i.test(s)) return null;
  if (/^(new |unknown |whatsapp |wa |meta |fb |facebook |instagram |ig |indiamart )?(lead|contact|customer|user|client|enquiry|inquiry)[\s#:_-]*[\d+]*$/i.test(s)) return null;
  if (/^(whatsapp|wa|fb|facebook|instagram|ig|indiamart)( user| contact| lead)?$/i.test(s)) return null;
  if (/^(sir|madam|sir\s*\/\s*madam|mam|ma'am|ji|bhai|bhaiya|dear)$/i.test(s)) return null;
  if (/\[\s*name\s*\]|\{\{|\}\}|^null\b|undefined/i.test(s)) return null;
  if (/^[\p{L}]?[\d\s+()-]{5,}$/u.test(s)) return null; // "~ 98290 12345", "A 9829012345"
  // F4: an email or a link is not a name ("Namaste rabidhas2016@gmail.Com ji" went out 2026-11-25).
  if (looksLikeContactNotName(s)) return null;
  return s.slice(0, 60);
}

/**
 * Meta / DoubleTick reject an empty template parameter. A dropped value (no usable name, no
 * product before "requirement") is sent as one zero-width space, which the customer does not
 * see; the inbox copy drops it with its space ("Namaste ji,").
 */
export const DROPPED_TEMPLATE_VALUE = '\u200B';

/** An unmapped variable with no typed value: the send must not go out with it. */
export const UNFILLED_TEMPLATE_VALUE = '';

const NAME_SOURCES = new Set(['customer_name', 'first_name']);

/** An empty product right before one of these nouns can go: "Regarding your enquiry". */
function productBeforeNoun(variable: string, body?: string | null): boolean {
  if (!body) return false;
  const re = new RegExp(`\\{\\{\\s*${variable}\\s*\\}\\}\\s+(enquiry|inquiry|requirement|order|query|interest)\\b`, 'i');
  return re.test(body);
}

/**
 * Should an empty variable be dropped rather than filled? Names always ("Namaste ji,");
 * a product directly before the word "requirement" ("Aapki requirement Ravi ko di gayi").
 */
function dropWhenEmpty(source: string | undefined, variable: string, body?: string | null): boolean {
  if (!source) return false;
  if (NAME_SOURCES.has(source)) return true;
  if (source === 'product' && body) {
    const re = new RegExp(`\\{\\{\\s*${variable}\\s*\\}\\}\\s+(ki\\s+|ke\\s+)?requirement`, 'i');
    return re.test(body);
  }
  return false;
}

/**
 * Placeholder values in template order. Each variable uses its mapped source (or
 * "static:<text>"); an empty mapped value falls back (dropped name, org product, "our team").
 * An unmapped variable ({{2}} = a visit date) has no safe fallback: its value is '' and it is
 * listed in `fallbacks`, so the person types it (inbox) or the send is refused — never "you".
 */
export function renderTemplateValues(
  variables: string[],
  variableMap: Record<string, string>,
  ctx: WhatsappTemplateVariableContext,
  /** Template body: decides whether an empty product is dropped (before "requirement"). */
  body?: string | null,
  /** The org's product fallback (resolveProductFallback); null → dropped or "product". */
  productFallback?: string | null,
): { values: string[]; fallbacks: string[] } {
  const fallbacks: string[] = [];
  const values = variables.map((variable) => {
    const mapped = variableMap[variable] || defaultVariableMap([variable], body)[variable];
    if (mapped?.startsWith('static:')) {
      const text = mapped.slice('static:'.length).trim();
      if (text) return text;
    }
    const source = WHATSAPP_TEMPLATE_VARIABLE_SOURCES.find((s) => s.key === mapped);
    let value = source ? String(ctx[source.key] || '').trim() : '';
    // A lead name like "Lead 1234" / "WhatsApp Contact" is never written to the customer.
    if (value && source && NAME_SOURCES.has(source.key)) value = usableCustomerName(value) || '';
    if (value) return value;
    fallbacks.push(variable);
    if (dropWhenEmpty(source?.key, variable, body)) return DROPPED_TEMPLATE_VALUE;
    if (source?.key === 'product') {
      if (productFallback?.trim()) return productFallback.trim();
      return productBeforeNoun(variable, body) ? DROPPED_TEMPLATE_VALUE : NEUTRAL_PRODUCT_FALLBACK;
    }
    // Unmapped: nothing true to write here (a date, a time, a slot).
    if (!source) return UNFILLED_TEMPLATE_VALUE;
    return source.fallback || DROPPED_TEMPLATE_VALUE;
  });
  return { values, fallbacks };
}

/** Fill a body for preview / the inbox bubble. A dropped value takes one space with it. */
export function fillTemplateBody(body: string, variables: string[], values: string[]): string {
  const filled = String(body || '').replace(
    /( ?)\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
    (whole, space: string, name: string) => {
      const i = variables.indexOf(name);
      if (i < 0 || values[i] === undefined) return whole;
      const v = values[i];
      if (v === DROPPED_TEMPLATE_VALUE || !v.trim()) return '';
      return `${space}${v}`;
    },
  );
  // "Hello ," → "Hello," after a dropped name.
  return filled.replace(/ +([,.!?])/g, '$1');
}

/** Text that must never reach a customer from a template (31 Oct 2026 audit). */
const UNSAFE_TEMPLATE_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /your requirement/gi, reason: 'your requirement' },
  { re: /requirement\s+requirement/gi, reason: 'requirement requirement' },
  { re: /\[\s*name\s*\]/gi, reason: '[Name]' },
  { re: /null\s*x\s*null/gi, reason: 'nullxnull' },
  { re: /sir\s*\/\s*madam ji/gi, reason: 'Sir/Madam ji' },
];

/**
 * Final guard on the rendered text: a phrase the filled values put there (not one the
 * approved body already has, e.g. "quotation based on your requirement.") skips the recipient.
 * Returns the reason, or null when the text is safe.
 */
export function unsafeTemplateTextReason(rendered: string, body?: string | null): string | null {
  const fixed = String(body || '').replace(/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g, ' ');
  for (const { re, reason } of UNSAFE_TEMPLATE_PATTERNS) {
    const inText = (String(rendered || '').match(re) || []).length;
    const inBody = (fixed.match(re) || []).length;
    if (inText > inBody) return reason;
  }
  return null;
}

/**
 * Broadcast placeholder with "{name}": the lead's usable name, or the name dropped. A value that
 * ends up empty is sent as DROPPED_TEMPLATE_VALUE (Meta rejects empty parameters).
 */
export function fillNamePlaceholder(value: string, name: string): string {
  const filled = String(value || '')
    .replaceAll('{name}', name)
    .replace(/ {2,}/g, ' ')
    .replace(/ +([,.!?])/g, '$1')
    .trim();
  return filled || DROPPED_TEMPLATE_VALUE;
}

/** Same guard for bare placeholder values (broadcasts send values, not the body). */
export function unsafeTemplateValuesReason(values: string[]): string | null {
  return unsafeTemplateTextReason(values.join(' \n '), '');
}

/**
 * Which purposes fit this follow-up, best first. Always ends with the generic ones so an
 * org with only an enquiry template still follows up.
 */
export function purposesForFollowup(input: {
  stageName?: string | null;
  subject?: string | null;
  playbookStrategy?: string | null;
}): WhatsappTemplatePurpose[] {
  const out: WhatsappTemplatePurpose[] = [];
  const add = (p: WhatsappTemplatePurpose) => {
    if (!out.includes(p)) out.push(p);
  };
  if (input.playbookStrategy === 'send_related_catalog') add('catalogue_followup');
  if (input.playbookStrategy === 'ask_meeting') add('visit_reminder');

  const text = `${input.stageName || ''} ${input.subject || ''}`.toLowerCase();
  if (/payment|advance|invoice|balance due/.test(text)) add('payment_reminder');
  if (/order|dispatch|deliver|production|shipment/.test(text)) add('order_update');
  if (/sample/.test(text)) add('sample_followup');
  if (/quot|price|pricing|rate|negotiat|estimate/.test(text)) add('quote_reminder');
  if (/visit|meeting|showroom|site|factory tour/.test(text)) add('visit_reminder');
  if (/catalog|photo|design|brochure/.test(text)) add('catalogue_followup');

  add('enquiry_followup');
  add('general_checkin');
  return out;
}

export type CreateWhatsappTemplateInput = {
  name: string;
  language: string;
  category: 'MARKETING' | 'UTILITY';
  bodyText: string;
  /** Example value per body variable name (Meta needs one for each). */
  bodyExamples?: Record<string, string>;
  headerFormat?: 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT' | null;
  headerText?: string | null;
  headerMediaUrl?: string | null;
  footerText?: string | null;
  buttons?: WhatsappTemplateButton[];
  /** Let Meta move the template to the right category instead of rejecting it. */
  allowCategoryUpdate?: boolean;
};

/** Validates input and builds the DoubleTick POST /template body. Throws Error with a readable message. */
export function buildDoubletickCreatePayload(
  input: CreateWhatsappTemplateInput,
  wabaNumber?: string | null,
): DoubletickCreateTemplatePayload {
  const name = normalizeTemplateName(input.name);
  if (!name) throw new Error('Template name is required (letters, numbers, underscores).');
  if (input.category !== 'UTILITY' && input.category !== 'MARKETING') {
    throw new Error('Category must be UTILITY or MARKETING.');
  }
  const body = String(input.bodyText || '').trim();
  if (!body) throw new Error('Body text is required.');
  if (body.length > 1024) throw new Error('Body text must be 1024 characters or less.');
  if (/^\s*\{\{[^}]+\}\}|\{\{[^}]+\}\}\s*$/.test(body)) {
    throw new Error('Meta rejects a body that starts or ends with a variable — add text around it.');
  }

  const variables = extractTemplateVariables(body);
  const examples: Record<string, string> = {};
  for (const v of variables) {
    const ex = String(input.bodyExamples?.[v] || '').trim();
    if (!ex) throw new Error(`Add an example value for {{${v}}}.`);
    examples[v] = ex;
  }

  const components: DoubletickCreateTemplatePayload['components'] = {
    body: { text: body, ...(variables.length ? { example: examples } : {}) },
  };

  const headerFormat = input.headerFormat || (input.headerText ? 'TEXT' : null);
  if (headerFormat === 'TEXT') {
    const text = String(input.headerText || '').trim();
    if (!text) throw new Error('Header text is empty.');
    if (text.length > 60) throw new Error('Header text must be 60 characters or less.');
    if (extractTemplateVariables(text).length) {
      throw new Error('Variables in the header are not supported here — keep the header plain text.');
    }
    components.header = { format: 'TEXT', text };
  } else if (headerFormat) {
    const link = String(input.headerMediaUrl || '').trim();
    if (!/^https?:\/\//.test(link)) {
      throw new Error('A media header needs a public sample link (https://…).');
    }
    components.header = { format: headerFormat, example: { link } };
  }

  const footer = String(input.footerText || '').trim();
  if (footer) {
    if (footer.length > 60) throw new Error('Footer must be 60 characters or less.');
    components.footer = { text: footer };
  }

  const buttons = (input.buttons || []).filter((b) => b && b.type);
  if (buttons.length) {
    const texts = new Set<string>();
    for (const b of buttons) {
      const text = String(b.text || '').trim();
      if (!text) throw new Error('Every button needs text.');
      if (text.length > 25) throw new Error(`Button "${text}" is longer than 25 characters.`);
      if (texts.has(text)) throw new Error('Two buttons cannot have the same text.');
      texts.add(text);
      if (b.type === 'URL' && !/^https?:\/\//.test(String(b.url || ''))) {
        throw new Error(`Button "${text}" needs a https:// link.`);
      }
      if (b.type === 'PHONE_NUMBER' && !String(b.phoneNumber || '').trim()) {
        throw new Error(`Button "${text}" needs a phone number.`);
      }
    }
    if (buttons.filter((b) => b.type === 'URL').length > 2) throw new Error('At most 2 link buttons.');
    if (buttons.filter((b) => b.type === 'PHONE_NUMBER').length > 1) throw new Error('At most 1 call button.');
    const kinds = buttons.map((b) => (b.type === 'QUICK_REPLY' ? 'Q' : 'O')).join('');
    if (/Q+O+Q/.test(kinds) || /O+Q+O/.test(kinds)) {
      throw new Error('Keep quick-reply buttons together (not mixed between link/call buttons).');
    }
    components.buttons = buttons.map((b) => ({
      type: b.type,
      text: String(b.text).trim(),
      ...(b.type === 'URL' ? { url: b.url } : {}),
      ...(b.type === 'PHONE_NUMBER' ? { phoneNumber: b.phoneNumber } : {}),
    }));
  }

  return {
    name,
    language: input.language || 'en',
    category: input.category,
    allowCategoryUpdate: input.allowCategoryUpdate !== false,
    ...(wabaNumber ? { wabaNumbers: [formatWabaNumber(wabaNumber)] } : {}),
    components,
  };
}

/** "+91…" form DoubleTick shows in its examples. */
export function formatWabaNumber(phone: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits ? `+${digits}` : '';
}

export function sameWabaNumber(a?: string | null, b?: string | null): boolean {
  const da = String(a || '').replace(/\D/g, '');
  const db = String(b || '').replace(/\D/g, '');
  return !!da && !!db && (da === db || da.endsWith(db) || db.endsWith(da));
}

/** Local columns from one GET /v2/templates item. */
export function doubletickItemToLocal(item: DoubletickTemplateListItem) {
  const components = Array.isArray(item.components) ? item.components : [];
  const find = (type: string) => components.find((c) => String(c?.type || '').toUpperCase() === type);
  const header = find('HEADER');
  const body = find('BODY');
  const footer = find('FOOTER');
  const buttonsComp = find('BUTTON') || find('BUTTONS');
  const bodyText = String(body?.text || '').trim();
  const declared = (body?.variables || []).map((v) => v?.name).filter((n): n is string => !!n);
  const headerFormat = header?.format ? String(header.format).toUpperCase() : null;
  return {
    providerTemplateId: item.id !== undefined && item.id !== null ? String(item.id) : null,
    name: item.name,
    language: item.language || 'en',
    category: String(item.category || 'UTILITY').toUpperCase(),
    status: String(item.status || 'PENDING').toUpperCase(),
    rejectedReason: item.rejectedReason ? String(item.rejectedReason) : null,
    headerFormat,
    headerText: headerFormat === 'TEXT' ? String(header?.text || '') || null : null,
    headerMediaUrl:
      headerFormat && headerFormat !== 'TEXT' ? header?.variables?.find((v) => v?.mediaUrl)?.mediaUrl || null : null,
    bodyText,
    bodyVariables: declared.length ? declared : extractTemplateVariables(bodyText),
    footerText: footer?.text ? String(footer.text) : null,
    buttons: (buttonsComp?.buttons || []).map((b) => ({
      type: String(b.type || ''),
      text: b.text,
      ...(b.url ? { url: b.url } : {}),
      ...(b.phoneNumber ? { phoneNumber: b.phoneNumber } : {}),
    })),
  };
}
