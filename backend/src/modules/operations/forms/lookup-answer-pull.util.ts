import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';

/** Recent dropdown rows when the owner left lookupRecentLimit blank (undefined = unlimited). */
export const LOOKUP_RECENT_DEFAULT: number | undefined = undefined;
/** Cap for one lookup-options request (browse or SQL search hits) when a limit is explicitly provided. */
export const LOOKUP_RECENT_MAX = 5000;


export type LookupPullStatus = 'ok' | 'question_missing' | 'source_unavailable';

/** Stored on the lookup field only when answer-pull is on and a source question is configured. */
export interface LookupPulledValue {
  submissionId: string;
  value: unknown;
  pullStatus: LookupPullStatus;
}

export interface LookupSourceRow {
  formId: string;
  payload: Record<string, unknown> | null;
}

export function walkLookupFields(
  fields: OpsFieldDefinition[] | undefined,
  visit: (field: OpsFieldDefinition) => void,
) {
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const field of list ?? []) {
      if (field.type === 'group') {
        walk(field.fields);
        continue;
      }
      if (field.type === 'subform') continue;
      if (field.type === 'lookup') visit(field);
      if (field.fields?.length) walk(field.fields);
    }
  };
  walk(fields);
}

/** Keys of real questions. A repeat slot is not one of these. */
export function collectDefinedFieldKeys(
  fields: OpsFieldDefinition[] | undefined,
): Set<string> {
  const out = new Set<string>();
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const field of list ?? []) {
      if (field.key) out.add(field.key);
      if (field.fields?.length) walk(field.fields);
    }
  };
  walk(fields);
  return out;
}

/**
 * Payload keys for one lookup question: the question itself, plus repeat-group
 * slots `key_1`, `key_2`, … A browse filter (`key__filter`) is not an answer.
 * `new_field_2` is not a slot of `new_field` when it is its own question.
 */
export function lookupAnswerStorageKeys(
  fieldKey: string,
  payload: Record<string, unknown>,
  definedKeys?: ReadonlySet<string>,
): string[] {
  const keys: string[] = [];
  if (lookupSubmissionId(payload[fieldKey])) keys.push(fieldKey);
  const prefix = `${fieldKey}_`;
  for (const storageKey of Object.keys(payload)) {
    if (!storageKey.startsWith(prefix)) continue;
    if (definedKeys?.has(storageKey)) continue;
    const rest = storageKey.slice(prefix.length);
    if (!/^\d+$/.test(rest)) continue;
    if (lookupSubmissionId(payload[storageKey])) keys.push(storageKey);
  }
  return keys;
}

/** String id (today's shape) or `{ submissionId }` written by answer-pull. */
export function lookupSubmissionId(raw: unknown): string | null {
  if (typeof raw === 'string') {
    const id = raw.trim();
    return id || null;
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const id = (raw as { submissionId?: unknown }).submissionId;
    if (typeof id === 'string' && id.trim()) return id.trim();
  }
  return null;
}

/**
 * Flag off, or flag on with no pull question: leave payload as-is (same reference).
 * Objects from a previous pull are reduced to the submission id so validation still
 * sees a UUID string.
 */
export function coerceLookupPayloadToSubmissionIds(
  fields: OpsFieldDefinition[] | undefined,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const patches: Record<string, unknown> = {};
  let changed = false;
  const definedKeys = collectDefinedFieldKeys(fields);
  walkLookupFields(fields, (field) => {
    if (!field.key) return;
    for (const storageKey of lookupAnswerStorageKeys(field.key, payload, definedKeys)) {
      const raw = payload[storageKey];
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
      const id = lookupSubmissionId(raw);
      if (!id) continue;
      patches[storageKey] = id;
      changed = true;
    }
  });
  if (!changed) return payload;
  return { ...payload, ...patches };
}

export function lookupOptionBounds(
  _answerPullOn: boolean,
  ownerLimit: unknown,
): { fetch?: number; shown?: number } {
  const n = resolveLookupRecentLimit(ownerLimit);
  if (n != null) {
    return { fetch: n, shown: n };
  }
  return {};
}

export function resolveLookupRecentLimit(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.min(Math.floor(n), LOOKUP_RECENT_MAX);
}

export function sanitizeLookupLabelKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim();
  if (!key || key.length > 80 || !/^[A-Za-z0-9_]+$/.test(key)) return null;
  return key;
}

const LOOKUP_SEARCH_FIELD_TYPES = new Set([
  'text',
  'number',
  'integer',
  'phone',
  'select',
  'lookup',
]);

/**
 * Keys to ILIKE in SQL. Prefer pull/label keys (block number) so search does
 * not scan the whole JSON blob. If none are set, use source-form answer keys.
 */
export function collectLookupSearchKeys(
  fields: OpsFieldDefinition[] | undefined,
  preferred: (string | null | undefined)[],
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: unknown) => {
    const key = sanitizeLookupLabelKey(raw);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(key);
  };
  for (const item of preferred) add(item);
  if (out.length) return out;
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const field of list ?? []) {
      if (field.type === 'group') {
        walk(field.fields);
        continue;
      }
      if (field.type === 'subform') continue;
      if (LOOKUP_SEARCH_FIELD_TYPES.has(field.type)) add(field.key);
      if (field.fields?.length) walk(field.fields);
    }
  };
  walk(fields);
  return out;
}

/** Nested lookup slips store `{ submissionId, value, pullStatus }` — use the copied answer. */
export function unwrapLookupAnswer(value: unknown, depth = 0): unknown {
  if (depth > 4) return value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const rec = value as { value?: unknown; submissionId?: unknown; pullStatus?: unknown };
  if (typeof rec.submissionId === 'string' && 'pullStatus' in rec) {
    return unwrapLookupAnswer(rec.value, depth + 1);
  }
  return value;
}

/** Prefer the owner's chosen question in the dropdown label. Null = keep the existing label. */
export function formatPulledAnswerForLabel(value: unknown): string | null {
  value = unwrapLookupAnswer(value);
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value.trim() || null;
  if (Array.isArray(value)) {
    const bits = value
      .map((item) => {
        if (item && typeof item === 'object' && 'fileName' in item) {
          return String((item as { fileName?: unknown }).fileName ?? '');
        }
        if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
          return String(item);
        }
        return '';
      })
      .filter(Boolean);
    return bits.length ? bits.join(', ') : null;
  }
  if (typeof value === 'object' && 'fileName' in value) {
    const name = String((value as { fileName?: unknown }).fileName ?? '').trim();
    return name || null;
  }
  return null;
}

export function preferPulledAnswerLabel(
  existingLabel: string,
  pulled: unknown,
  _createdAt?: Date | string | null,
): string {
  const part = formatPulledAnswerForLabel(pulled);
  if (!part) return existingLabel;
  return part;
}

export function readPayloadAnswer(
  payload: Record<string, unknown> | null | undefined,
  key: string,
): unknown {
  if (!payload || !key) return undefined;
  const direct = payload[key];
  if (direct !== undefined && direct !== null && direct !== '') return direct;
  const slot = payload[`${key}_1`];
  if (slot !== undefined && slot !== null && slot !== '') return slot;
  return direct;
}

export function lookupFieldLabelMap(
  fields: OpsFieldDefinition[] | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const field of list ?? []) {
      if (field.key) out[field.key] = field.label?.trim() || field.key;
      if (field.fields?.length) walk(field.fields);
    }
  };
  walk(fields);
  return out;
}

/** Extra answers shown on the fill form (not inside the dropdown list). */
export function collectLookupShownAnswers(opts: {
  payload: Record<string, unknown> | null | undefined;
  keys?: string[];
  fieldLabels?: Record<string, string>;
}): { key: string; label: string; value: string }[] {
  const seen = new Set<string>();
  const out: { key: string; label: string; value: string }[] = [];
  for (const raw of opts.keys ?? []) {
    const key = sanitizeLookupLabelKey(raw);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      label: opts.fieldLabels?.[key] || key,
      value: formatPulledAnswerForLabel(readPayloadAnswer(opts.payload, key)) ?? '',
    });
  }
  return out;
}

/** Dropdown list text: pull question only. Extra keys are shownAnswers, not this string. */
export function formatLookupOptionLabel(opts: {
  payload: Record<string, unknown> | null | undefined;
  primaryKey?: string | null;
  extraKeys?: string[];
  fallback: string;
}): string {
  const keys = [
    ...(opts.primaryKey ? [opts.primaryKey] : []),
    ...(opts.extraKeys ?? []),
  ];
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const raw of keys) {
    const key = sanitizeLookupLabelKey(raw);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const part = formatPulledAnswerForLabel(readPayloadAnswer(opts.payload, key));
    if (part) parts.push(part);
  }
  return parts.length ? parts.join(' - ') : opts.fallback;
}

export function payloadTextEquals(
  payload: Record<string, unknown> | null | undefined,
  key: string,
  want: string,
): boolean {
  const got = formatPulledAnswerForLabel(readPayloadAnswer(payload, key));
  return (got ?? '').trim().toLowerCase() === want.trim().toLowerCase();
}

export function payloadNumeric(
  payload: Record<string, unknown> | null | undefined,
  key: string,
): number | null {
  const raw = readPayloadAnswer(payload, key);
  const s = String(raw ?? '').replace(/[^0-9.]+/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function payloadMeetsSizeMins(
  payload: Record<string, unknown> | null | undefined,
  mins: { key: string; min: number }[],
): boolean {
  for (const item of mins) {
    if (!item.key || !Number.isFinite(item.min)) continue;
    const n = payloadNumeric(payload, item.key);
    if (n == null || n < item.min) return false;
  }
  return true;
}

export function buildPulledValue(
  submissionId: string,
  pullKey: string,
  source: LookupSourceRow | null | undefined,
  referenceFormId: string,
): LookupPulledValue {
  if (!source || source.formId !== referenceFormId) {
    return { submissionId, value: null, pullStatus: 'source_unavailable' };
  }
  const payload = source.payload ?? {};
  const raw = readPayloadAnswer(payload, pullKey);
  if (raw === undefined || raw === null || raw === '') {
    return { submissionId, value: null, pullStatus: 'question_missing' };
  }
  return { submissionId, value: unwrapLookupAnswer(raw), pullStatus: 'ok' };
}

/**
 * When answer-pull is off, returns `validatedPayload` unchanged (same reference).
 * When on but no lookup field has a pull question and a selected submission, also unchanged.
 * Otherwise each configured lookup field becomes `{ submissionId, value, pullStatus }`
 * without dropping the submission id.
 */
export function finalizeLookupPayload(opts: {
  answerPullOn: boolean;
  fields: OpsFieldDefinition[] | undefined;
  validatedPayload: Record<string, unknown>;
  sources: Map<string, LookupSourceRow | null>;
}): Record<string, unknown> {
  if (!opts.answerPullOn) return opts.validatedPayload;
  const definedKeys = collectDefinedFieldKeys(opts.fields);
  const patches: Record<string, unknown> = {};
  let changed = false;
  walkLookupFields(opts.fields, (field) => {
    const pullKey = field.pullAnswerFromKey?.trim();
    if (!pullKey || !field.referenceFormId || !field.key) return;
    for (const storageKey of lookupAnswerStorageKeys(field.key, opts.validatedPayload, definedKeys)) {
      const id = lookupSubmissionId(opts.validatedPayload[storageKey]);
      if (!id) continue;
      const next = buildPulledValue(
        id,
        pullKey,
        opts.sources.get(id),
        field.referenceFormId,
      );
      patches[storageKey] = next;
      changed = true;
    }
  });
  if (!changed) return opts.validatedPayload;
  return { ...opts.validatedPayload, ...patches };
}

export function collectAnswerPullLoads(
  fields: OpsFieldDefinition[] | undefined,
  payload: Record<string, unknown>,
): { submissionId: string; referenceFormId: string }[] {
  const loads: { submissionId: string; referenceFormId: string }[] = [];
  const definedKeys = collectDefinedFieldKeys(fields);
  walkLookupFields(fields, (field) => {
    const pullKey = field.pullAnswerFromKey?.trim();
    if (!pullKey || !field.referenceFormId || !field.key) return;
    for (const storageKey of lookupAnswerStorageKeys(field.key, payload, definedKeys)) {
      const id = lookupSubmissionId(payload[storageKey]);
      if (!id) continue;
      loads.push({ submissionId: id, referenceFormId: field.referenceFormId });
    }
  });
  return loads;
}
