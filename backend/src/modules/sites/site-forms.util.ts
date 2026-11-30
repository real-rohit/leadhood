import type {
  SiteFormField,
  SiteFormFieldMap,
  SiteFormFieldType,
  SiteFormRouting,
  SiteFormSettings,
  SiteFormUtm,
} from '../../core/database/schema/site_forms.js';
import type { SiteBlock } from '../../core/database/schema/sites.js';
import { LEAD_SOURCES } from '../leads/utils/lead-source.util.js';
import { safeHref } from './site-blocks.util.js';

/**
 * Website forms (workstream D): the builder's fields, the form's settings and routing, and the
 * checks a public submission goes through. Pure: no Nest, no database.
 */

export const FORM_FIELD_TYPES: readonly SiteFormFieldType[] = [
  'text',
  'textarea',
  'email',
  'phone',
  'number',
  'select',
  'checkbox',
  'date',
];
export const MAX_FORM_FIELDS = 20;
export const MAX_FORMS_PER_SITE = 50;
/** Sources a website form may give its leads. */
export const FORM_LEAD_SOURCES = ['website', 'own_website', 'manual'] as const;
const LEAD_COLUMNS = ['name', 'phone', 'email', 'company', 'message', 'none'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function str(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** 'Your name' → 'your_name'. */
export function fieldKey(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/(^_+|_+$)/g, '')
    .slice(0, 40);
}

function mapOf(value: unknown, type: SiteFormFieldType): SiteFormFieldMap {
  const v = str(value, 80);
  if (LEAD_COLUMNS.includes(v)) return v as SiteFormFieldMap;
  if (/^field:[a-z0-9_]{1,60}$/i.test(v)) return v as SiteFormFieldMap;
  // A sensible default by type, so a quick form still lands on the lead.
  if (type === 'phone') return 'phone';
  if (type === 'email') return 'email';
  return 'none';
}

/** The builder's fields, cleaned: known types, unique keys, one field per lead column. */
export function normalizeFormFields(raw: unknown): SiteFormField[] {
  if (!Array.isArray(raw)) return [];
  const out: SiteFormField[] = [];
  const keys = new Set<string>();
  const columns = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_FORM_FIELDS) break;
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, unknown>;
    const label = str(f.label, 80);
    if (!label) continue;
    const type = FORM_FIELD_TYPES.includes(f.type as SiteFormFieldType)
      ? (f.type as SiteFormFieldType)
      : 'text';
    let key = fieldKey(str(f.key, 40) || label) || `field_${out.length + 1}`;
    while (keys.has(key)) key = `${key.slice(0, 36)}_${out.length + 1}`;
    keys.add(key);
    let mapTo = mapOf(f.mapTo, type);
    // name/phone/email/company/message take one answer each; a second one is kept, not mapped.
    if (mapTo !== 'none') {
      if (columns.has(mapTo)) mapTo = 'none';
      else columns.add(mapTo);
    }
    const field: SiteFormField = {
      key,
      label,
      type,
      required: f.required === true,
      mapTo,
    };
    const placeholder = str(f.placeholder, 120);
    if (placeholder) field.placeholder = placeholder;
    const help = str(f.help, 200);
    if (help) field.help = help;
    if (type === 'select') {
      field.options = [
        ...new Set(
          (Array.isArray(f.options) ? f.options : [])
            .map((o) => str(o, 80))
            .filter(Boolean),
        ),
      ].slice(0, 30);
      if (!field.options.length) continue;
    }
    out.push(field);
  }
  return out;
}

/** Why a form can't be saved, or null. A lead needs a phone or an email to reach them. */
export function formFieldsError(fields: SiteFormField[]): string | null {
  if (!fields.length) return 'Add at least one field';
  if (!fields.some((f) => f.mapTo === 'phone' || f.mapTo === 'email'))
    return 'Add a phone or email field, so the team can reply';
  return null;
}

export function normalizeFormSettings(raw: unknown): SiteFormSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const out: SiteFormSettings = {};
  const submitLabel = str(v.submitLabel, 40);
  if (submitLabel) out.submitLabel = submitLabel;
  const thankYou = str(v.thankYouMessage, 500);
  if (thankYou) out.thankYouMessage = thankYou;
  const redirect = safeHref(v.redirectUrl);
  if (redirect) out.redirectUrl = redirect;
  return out;
}

export function normalizeFormRouting(raw: unknown): SiteFormRouting {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const out: SiteFormRouting = {};
  if (FORM_LEAD_SOURCES.includes(v.source as (typeof FORM_LEAD_SOURCES)[number]))
    out.source = v.source as string;
  const sourceLabel = str(v.sourceLabel, 80);
  if (sourceLabel) out.sourceLabel = sourceLabel;
  const tags = [
    ...new Set(
      (Array.isArray(v.tags) ? v.tags : [])
        .map((t) => str(t, 40))
        .filter(Boolean),
    ),
  ].slice(0, 10);
  if (tags.length) out.tags = tags;
  if (typeof v.stageId === 'string' && UUID.test(v.stageId))
    out.stageId = v.stageId;
  if (v.assign === 'agent' && typeof v.agentId === 'string' && UUID.test(v.agentId)) {
    out.assign = 'agent';
    out.agentId = v.agentId;
  } else out.assign = 'rules';
  const wa = (v.autoWhatsapp ?? {}) as Record<string, unknown>;
  const waText = str(wa.text, 1000);
  if (wa.enabled === true && waText) out.autoWhatsapp = { enabled: true, text: waText };
  else if (waText) out.autoWhatsapp = { enabled: false, text: waText };
  const em = (v.autoEmail ?? {}) as Record<string, unknown>;
  const emSubject = str(em.subject, 150);
  const emText = str(em.text, 4000);
  if (emSubject || emText)
    out.autoEmail = {
      enabled: em.enabled === true && Boolean(emSubject && emText),
      subject: emSubject,
      text: emText,
    };
  return out;
}

export function isKnownLeadSource(value: string): boolean {
  return (LEAD_SOURCES as readonly string[]).includes(value);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type SubmissionCheck =
  | { ok: true; answers: Record<string, string> }
  | { ok: false; errors: Record<string, string> };

/** A visitor's answers against the form: required, formats, select options. Unknown keys are dropped. */
export function checkAnswers(
  fields: SiteFormField[],
  raw: unknown,
): SubmissionCheck {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const answers: Record<string, string> = {};
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const value = input[f.key];
    let text =
      typeof value === 'boolean'
        ? value
          ? 'yes'
          : ''
        : typeof value === 'number'
          ? String(value)
          : str(value, f.type === 'textarea' ? 2000 : 300);
    if (!text) {
      if (f.required) errors[f.key] = `${f.label} is required`;
      continue;
    }
    switch (f.type) {
      case 'email':
        text = text.toLowerCase();
        if (!EMAIL_RE.test(text)) errors[f.key] = 'Please enter a valid email';
        break;
      case 'phone': {
        const digits = text.replace(/\D/g, '');
        if (digits.length < 7 || digits.length > 15)
          errors[f.key] = 'Please enter a valid phone number';
        else text = digits;
        break;
      }
      case 'number':
        if (!Number.isFinite(Number(text.replace(/,/g, ''))))
          errors[f.key] = 'Please enter a number';
        break;
      case 'select':
        if (!f.options?.includes(text)) errors[f.key] = 'Please pick an option';
        break;
      case 'checkbox':
        text = 'yes';
        break;
      case 'date':
        if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) errors[f.key] = 'Please pick a date';
        break;
      default:
        break;
    }
    answers[f.key] = text;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, answers };
}

const UTM_KEYS = ['source', 'medium', 'campaign', 'content', 'term'] as const;

/**
 * UTM tags of the visit: the visitor's link (utm_source…, or a click object from readMetaClick)
 * wins; a landing page's own defaults fill the gaps (a QR code link has none).
 */
export function cleanUtm(
  input: unknown,
  defaults?: { utmSource?: string; utmMedium?: string; utmCampaign?: string },
): SiteFormUtm {
  const v = (input && typeof input === 'object' ? input : {}) as Record<
    string,
    unknown
  >;
  const out: SiteFormUtm = {};
  for (const k of UTM_KEYS) {
    const value = str(v[`utm_${k}`] ?? v[k], 120);
    if (value) out[k] = value;
  }
  if (!out.source && defaults?.utmSource) out.source = defaults.utmSource.slice(0, 120);
  if (!out.medium && defaults?.utmMedium) out.medium = defaults.utmMedium.slice(0, 120);
  if (!out.campaign && defaults?.utmCampaign)
    out.campaign = defaults.utmCampaign.slice(0, 120);
  return out;
}

export interface FormLeadInput {
  name: string;
  phone?: string;
  email?: string;
  company?: string;
  source: string;
  tags?: string[];
  stageId?: string;
  assignedUserId?: string;
  fields?: Record<string, unknown>;
  customerData: Record<string, unknown>;
}

/** The lead a submission makes: mapped answers to columns / Lead Fields, routing applied. */
export function leadInputFromAnswers(
  form: { id: string; name: string; fields: SiteFormField[]; routing: SiteFormRouting },
  answers: Record<string, string>,
  ctx: { path: string; utm: SiteFormUtm; landingPage?: string | null },
): FormLeadInput {
  const col = (c: string) =>
    form.fields.find((f) => f.mapTo === c && answers[f.key])?.key;
  const valueOf = (c: string) => {
    const key = col(c);
    return key ? answers[key] : undefined;
  };
  const fields: Record<string, unknown> = {};
  const extra: Record<string, string> = {};
  for (const f of form.fields) {
    const value = answers[f.key];
    if (!value) continue;
    if (f.mapTo.startsWith('field:')) fields[f.mapTo.slice(6)] = value;
    else if (f.mapTo === 'none') extra[f.label] = value;
  }
  const phone = valueOf('phone');
  const email = valueOf('email');
  const routing = form.routing ?? {};
  const name = valueOf('name') || phone || email || 'Website visitor';
  return {
    name: name.slice(0, 120),
    ...(phone ? { phone } : {}),
    ...(email ? { email } : {}),
    ...(valueOf('company') ? { company: valueOf('company')!.slice(0, 200) } : {}),
    source:
      routing.source && isKnownLeadSource(routing.source)
        ? routing.source
        : 'website',
    ...(routing.tags?.length ? { tags: routing.tags } : {}),
    ...(routing.stageId ? { stageId: routing.stageId } : {}),
    ...(routing.assign === 'agent' && routing.agentId
      ? { assignedUserId: routing.agentId }
      : {}),
    ...(Object.keys(fields).length ? { fields } : {}),
    customerData: {
      websiteMessage: (valueOf('message') || '').slice(0, 2000),
      websitePage: ctx.path,
      websiteSubmittedAt: new Date().toISOString(),
      websiteForm: { id: form.id, name: form.name },
      ...(routing.sourceLabel ? { websiteSourceLabel: routing.sourceLabel } : {}),
      ...(Object.keys(extra).length ? { websiteAnswers: extra } : {}),
      ...(Object.keys(ctx.utm).length ? { utm: ctx.utm } : {}),
      ...(ctx.landingPage ? { landingPage: ctx.landingPage } : {}),
    },
  };
}

/** {name} / {form} in an auto reply, filled from the lead (never anything else). */
export function fillReply(text: string, vars: { name?: string; form?: string; business?: string }) {
  return text
    .replace(/\{name\}/g, vars.name || 'there')
    .replace(/\{form\}/g, vars.form || '')
    .replace(/\{business\}/g, vars.business || '')
    .trim();
}

/** Form ids placed on a page (form blocks and form CTAs). */
export function formIdsInBlocks(blocks: SiteBlock[] | null | undefined): string[] {
  const ids = new Set<string>();
  for (const b of blocks ?? []) {
    if (b.type === 'form' && typeof b.formId === 'string') ids.add(b.formId);
  }
  return [...ids];
}

/** Submissions ÷ views, as a percentage with one decimal (0 when nobody saw it). */
export function conversionRate(submissions: number, views: number): number {
  if (!views) return 0;
  return Math.round((submissions / views) * 1000) / 10;
}

/** What the public page needs to draw a form (no routing, no internal settings). */
export function publicForm(form: {
  id: string;
  name: string;
  fields: SiteFormField[];
  settings: SiteFormSettings;
}) {
  return {
    id: form.id,
    name: form.name,
    fields: form.fields.map((f) => ({
      key: f.key,
      label: f.label,
      type: f.type,
      required: f.required,
      ...(f.placeholder ? { placeholder: f.placeholder } : {}),
      ...(f.help ? { help: f.help } : {}),
      ...(f.options ? { options: f.options } : {}),
    })),
    submitLabel: form.settings.submitLabel || 'Send',
    thankYouMessage: form.settings.thankYouMessage || null,
    redirectUrl: form.settings.redirectUrl || null,
  };
}
export type PublicSiteForm = ReturnType<typeof publicForm>;

/** A ready form for a new site / landing page: name, phone, message. */
export function starterFormFields(): SiteFormField[] {
  return [
    { key: 'name', label: 'Your name', type: 'text', required: true, mapTo: 'name' },
    { key: 'phone', label: 'Phone / WhatsApp', type: 'phone', required: true, mapTo: 'phone' },
    { key: 'message', label: 'What do you need?', type: 'textarea', required: false, mapTo: 'message' },
  ];
}
