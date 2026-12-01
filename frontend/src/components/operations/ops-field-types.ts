/** Shared ops form field types (JSON on templates — no DB migration). */
import type { AppT } from '@/i18n/app';

export type OpsFieldType =
  | 'text'
  | 'number'
  | 'integer'
  | 'phone'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'select'
  | 'multiselect'
  | 'textarea'
  | 'lookup'
  | 'subform'
  | 'group'
  | 'heading'
  | 'description'
  | 'divider'
  | 'assignee'
  | 'file'
  | 'formula'
  /** Fixed rows × columns table, one answer per cell. */
  | 'grid'
  /** Running number the server sets on save (ORD-0001). */
  | 'autonumber'
  /** Total over entries of another form that link to this entry. */
  | 'rollup'
  /** Time of day (HH:MM). */
  | 'time'
  /** Stars 1..max (default 5). */
  | 'rating'
  /** GPS point taken from the device. */
  | 'location';

export type OpsRollupOp = 'sum' | 'count' | 'latest' | 'min' | 'max';
export type OpsLookupReferenceKind = 'form' | 'vendor' | 'lead' | 'stock_item';

export type OpsFileAccept = 'image' | 'video' | 'audio' | 'any';

export interface OpsFileRef {
  storageKey: string;
  mimeType: string;
  fileName: string;
  size?: number;
}

export type OpsShowIfOp = 'eq' | 'neq' | 'in' | 'truthy' | 'falsy';

export interface OpsFieldShowIf {
  /** Key of another field in the same stage */
  field: string;
  op?: OpsShowIfOp;
  /** Compared value for eq/neq/in */
  value?: string | number | boolean | string[];
}

export type OpsRepeatMode = 'count_field' | 'manual';

export interface OpsFieldDefinition {
  /** Stable client id for React keys (does not need to be unique across stages forever) */
  cid?: string;
  key: string;
  label: string;
  type: OpsFieldType;
  required?: boolean;
  /** Answers must be unique across this form's submissions (and repeat slots). */
  unique?: boolean;
  /** Number/integer: one unit in the label, or comma list (kg, ton) for a worker picker. */
  unit?: string;
  min?: number;
  max?: number;
  options?: string[];
  /** Stock receipt: item name to the unit the owner set (first unit if they wrote two). */
  optionUnits?: Record<string, string>;
  placeholder?: string;
  /** Subtitle under the question (Google Forms “Description”). */
  helpText?: string;
  /** For AI readers: what this answer means and how to spot it. */
  aiHint?: string;
  /** Other names people use for this question. */
  aliases?: string[];
  /** Other words for each option. */
  optionAliases?: Record<string, string[]>;
  /** A sample answer. */
  example?: string;
  parse?: 'number_words' | 'k_lakh' | 'dozen' | 'date_dmy';
  /** Filled when empty: 'today', 'now' or a fixed value. */
  defaultValue?: string | number | boolean;
  helpTextI18n?: Record<string, string>;
  /** Options depend on another answer. */
  optionsFrom?: { field: string; map: Record<string, string[]> };
  helpMedia?: OpsFileRef[];
  accept?: OpsFileAccept;
  maxFiles?: number;
  /** Conditional visibility (what-if) */
  showIf?: OpsFieldShowIf;
  /** Standalone Forms: who sees this question. Unset = everyone who can fill the form. */
  visibleTo?: {
    mode: 'all' | 'roles' | 'users';
    roles?: ('agent' | 'manager')[];
    userIds?: string[];
  };
  /** Other form id for type=lookup or type=subform */
  referenceFormId?: string;
  /** type=lookup: built-in records instead of a form. */
  referenceKind?: OpsLookupReferenceKind;
  /** type=autonumber: prefix + zero-padded counter. */
  autoNumber?: { prefix?: string; pad?: number; start?: number };
  /** type=rollup: fold linked entries of another form. */
  rollup?: {
    formId: string;
    linkKey: string;
    op: OpsRollupOp;
    valueKey?: string;
    filter?: OpsFieldShowIf;
  };
  /** Label keys only — not the question whose answer is copied. See pullAnswerFromKey. */
  lookupLabelKeys?: string[];
  /** Key of a question on the reference form whose answer is copied on submit. */
  pullAnswerFromKey?: string;
  /** Recent submissions to fetch and show. Unset uses the server default. */
  lookupRecentLimit?: number;
  /** Worker can type in the lookup to search referenced submissions. */
  lookupSearch?: boolean;
  /** Source question that filters the lookup list (e.g. Quality). */
  lookupFilterKey?: string;
  /** Show how many source slips match the chosen filter. */
  lookupShowCount?: boolean;
  /** Source keys for min size filters (length, width, height). */
  lookupSizeKeys?: string[];
  /** After submit, hide this lookup slip from later lookups. */
  lookupRetireOnSubmit?: boolean;
  /** After submit, create a new register slip per piece row. */
  lookupSpawnPieces?: boolean;
  /** Hide/spawn only when this what-if matches. Unset = every submit. */
  lookupSplitIf?: OpsFieldShowIf;
  lookupSpawnGroupKey?: string;
  lookupSpawnNumberKey?: string;
  lookupSpawnFieldMap?: Record<string, string>;
  /** This form's field key ← selected block's question (Quality, Marka, original number). */
  lookupFillMap?: Record<string, string>;
  /** Staff can add an entry the list does not have; it is saved on the other form on submit. */
  lookupQuickAdd?: {
    enabled?: boolean;
    /** This form's field key → other form's question (Quality → Block Quality). */
    fieldMap?: Record<string, string>;
    /** Only owner / admin / manager may add. */
    managersOnly?: boolean;
  };
  /** Push this answer into sibling subform rows as a default (row can still override). */
  pushToSubform?: { subformKey: string; childFieldKey: string };
  /** Repeat this group N times where N = values[repeatFromField] (e.g. block assignees). */
  repeatFromField?: string;
  /** How the repeat count is chosen: a number field value, or worker taps "+ Add". Default: count_field when repeatFromField set. */
  repeatMode?: OpsRepeatMode;
  /** Noun shown on repeated cards, e.g. "Block", "Truck", "Item". */
  repeatItemLabel?: string;
  /** Max repeats allowed (default 50). */
  repeatMax?: number;
  /** Parent-level field key to copy into a newly added group row. */
  inheritFromKey?: string;
  /** Nested sub-fields (group section or follow-ups under a question) */
  fields?: OpsFieldDefinition[];
  /** type=grid: fixed rows set by the owner. */
  gridRows?: { key: string; label: string }[];
  /** type=grid: columns, each a simple question. Cells save as `grid__row__column`. */
  gridColumns?: OpsFieldDefinition[];
  trackRemaining?: boolean;
  allowAddOption?: boolean;
  /** Phone: worker can pick any country. Off = India +91 only. */
  phoneCountrySelect?: boolean;
  /** Phone, top level: match each slip to the lead with this number (form settings.leadLink). */
  linkToLead?: boolean;
  expression?: string;
  /** Number question: kept at `percent`% of `fromKey` until the worker changes it. */
  autoFill?: { fromKey: string; percent: number };
  /** Number question: worked out on save from this formula only when left empty. */
  emptyFormula?: string;
  /** Assign-worker: all team, role filter, or specific user ids. */
  assigneeMode?: 'all' | 'roles' | 'users';
  assigneeRoles?: ('agent' | 'manager')[];
  assigneeUserIds?: string[];
}

export interface OpsStageFanOut {
  /** Integer field key — how many child jobs to create on submit. */
  countFieldKey: string;
  /** Payload keys for assignees: `{prefix}1`, `{prefix}2`, … */
  assigneeFieldPrefix?: string;
}

export type OpsStageAssignmentMode =
  | 'department_pool'
  | 'fixed_user'
  | 'record_owner'
  | 'keep_assignee';

export interface OpsStageAssignment {
  mode: OpsStageAssignmentMode;
  fixedUserId?: string;
}

export interface OpsStageTransition {
  id: string;
  toStageId: string;
  label?: string;
  when?: OpsFieldShowIf;
  loopBack?: boolean;
}

export interface OpsStageDefinition {
  cid?: string;
  id: string;
  label: string;
  order: number;
  department?: string;
  fields: OpsFieldDefinition[];
  parentStageId?: string | null;
  transitions?: OpsStageTransition[];
  assignment?: OpsStageAssignment;
  slaHours?: number;
  escalateTo?: {
    mode: 'owner' | 'managers' | 'user';
    userId?: string;
  };
  /** On submit, split into N child jobs for the next stage (e.g. 3 blocks → 3 workers). */
  fanOut?: OpsStageFanOut;
  /** Wait for fan-out siblings, then create one merged job at next stage. */
  mergeBack?: {
    waitForSiblings?: boolean;
  };
}

export const DISPLAY_FIELD_TYPES: OpsFieldType[] = [
  'heading',
  'description',
  'divider',
];

export function isDisplayFieldType(type: OpsFieldType | string): boolean {
  return DISPLAY_FIELD_TYPES.includes(type as OpsFieldType);
}

const UNIQUE_FIELD_TYPES = new Set([
  'text',
  'number',
  'integer',
  'phone',
  'select',
  'textarea',
  'date',
  'datetime',
  'lookup',
]);

export function fieldSupportsUnique(type: OpsFieldType | string): boolean {
  return UNIQUE_FIELD_TYPES.has(type);
}

const PUSH_TO_SUBFORM_SOURCE_TYPES = new Set([
  'text',
  'number',
  'integer',
  'phone',
  'boolean',
  'date',
  'datetime',
  'select',
  'textarea',
  'lookup',
]);

export function fieldSupportsPushToSubform(type: OpsFieldType | string): boolean {
  return PUSH_TO_SUBFORM_SOURCE_TYPES.has(type);
}

export function collectPushToSubform(fields: OpsFieldDefinition[] | undefined): Array<{
  sourceKey: string;
  subformKey: string;
  childFieldKey: string;
}> {
  const out: Array<{ sourceKey: string; subformKey: string; childFieldKey: string }> = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const field of list ?? []) {
      if (field.type === 'group') {
        walk(field.fields);
        continue;
      }
      const link = field.pushToSubform;
      if (
        fieldSupportsPushToSubform(field.type) &&
        field.key &&
        link?.subformKey &&
        link?.childFieldKey
      ) {
        out.push({
          sourceKey: field.key,
          subformKey: link.subformKey,
          childFieldKey: link.childFieldKey,
        });
      }
      if (field.fields?.length) walk(field.fields);
    }
  };
  walk(fields);
  return out;
}

export function collectSubformFields(
  fields: OpsFieldDefinition[] | undefined,
): OpsFieldDefinition[] {
  const out: OpsFieldDefinition[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const field of list ?? []) {
      if (field.type === 'subform' && field.key) out.push(field);
      if (field.type === 'group' || field.fields?.length) walk(field.fields);
    }
  };
  walk(fields);
  return out;
}

/** Repeatable groups that can receive Push-to-subform defaults (same link shape). */
export function collectRepeatableGroupFields(
  fields: OpsFieldDefinition[] | undefined,
): OpsFieldDefinition[] {
  const out: OpsFieldDefinition[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const field of list ?? []) {
      if (
        field.type === 'group' &&
        field.key &&
        (field.repeatFromField || field.repeatMode === 'manual')
      ) {
        out.push(field);
      }
      if (field.type === 'group' || field.fields?.length) walk(field.fields);
    }
  };
  walk(fields);
  return out;
}

export function collectPushTargets(fields: OpsFieldDefinition[] | undefined): OpsFieldDefinition[] {
  return [...collectSubformFields(fields), ...collectRepeatableGroupFields(fields)];
}

/** Select/lookup answer shown as text when pushing into a child text field. */
export function displayPushValue(raw: unknown): unknown {
  if (raw == null || raw === '') return raw;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as { value?: unknown; label?: unknown };
    if (rec.value != null && rec.value !== '') return rec.value;
    if (typeof rec.label === 'string' && rec.label.trim()) return rec.label;
  }
  return raw;
}

/** Submission id from a plain lookup string or an answer-pull object. */
/** Text of a lookup entry the worker typed because the list did not have it. */
export function lookupQuickAddValue(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  const text = (value as { newValue?: unknown }).newValue;
  return typeof text === 'string' ? text.trim() : '';
}

export function lookupSelectionId(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const id = (value as { submissionId?: unknown }).submissionId;
    if (typeof id === 'string') return id;
  }
  return '';
}

/** Piece number split off a parent item: "<parent>-A", "-B"… (generic naming, any item). */
export function presetPieceSubjectKey(parentNumber: string, slot: number): string {
  const base = parentNumber.trim().replace(/-[A-Za-z]$/g, '').trim();
  if (!base) return '';
  const letter = slot < 1 || slot > 26 ? String(slot) : String.fromCharCode(64 + slot);
  return `${base}-${letter}`;
}

/** Old name, kept for existing callers. */
export const presetPieceBlockNumber = presetPieceSubjectKey;

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

/** Owner-facing clock: 23 Sep 2026, 4:05 pm. Date-only values stay without a time. */
export function formatOwnerClock(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const raw = value.trim();
  const dateOnly = DATE_ONLY_RE.test(raw);
  if (!dateOnly && !DATE_TIME_RE.test(raw)) return null;
  const parsed = new Date(dateOnly ? `${raw}T00:00:00` : raw);
  if (Number.isNaN(parsed.getTime())) return null;
  if (dateOnly) {
    return parsed.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }
  return amPmLocale(parsed, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

/** System timestamps (created / updated / activity): DD/MM/YYYY, 10:16 PM */
export function formatAmPmDateTime(value: string | Date | null | undefined): string {
  if (value == null || value === '') return '—';
  const parsed = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return String(value);
  return amPmLocale(parsed, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function amPmLocale(date: Date, options: Intl.DateTimeFormatOptions) {
  return date
    .toLocaleString('en-IN', options)
    .replace(/\b(am|pm)\b/i, (m) => m.toUpperCase());
}

function formatPlainAnswer(value: unknown, t?: AppT): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') {
    if (t) return value ? t('app.yes') : t('app.no');
    return value ? 'Yes' : 'No';
  }
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map((item) =>
        item && typeof item === 'object' && 'fileName' in item
          ? String((item as { fileName?: string }).fileName)
          : typeof item === 'string' || typeof item === 'number'
            ? String(item)
            : '',
      )
      .filter(Boolean)
      .join(', ');
  }
  if (typeof value === 'object' && 'fileName' in value) {
    return String((value as { fileName?: string }).fileName ?? '');
  }
  return '';
}

/**
 * Table/view text for a lookup that stored a copied answer and a submission id.
 * The id stays in the payload. This text is only the copied answer.
 * Returns null when the value is a plain submission id.
 * Pass `t` for the reader's language (English without it).
 */
export function formatLookupStoredValue(value: unknown, t?: AppT): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rec = value as { submissionId?: unknown; value?: unknown; pullStatus?: unknown };
  if (typeof rec.submissionId !== 'string' || typeof rec.pullStatus !== 'string') return null;
  if (rec.pullStatus === 'question_missing') {
    return t
      ? t('webWork.opsForm.answerQuestionMissing')
      : 'Answer unavailable (question missing or renamed)';
  }
  if (rec.pullStatus === 'source_unavailable') {
    return t
      ? t('webWork.opsForm.answerSourceMissing')
      : 'Answer unavailable (source submission missing)';
  }
  return formatPlainAnswer(rec.value, t) || null;
}

function fieldByCid(fields: OpsFieldDefinition[] | null | undefined): Map<string, OpsFieldDefinition> {
  const map = new Map<string, OpsFieldDefinition>();
  const walk = (list?: OpsFieldDefinition[]) => {
    for (const field of list ?? []) {
      if (field.cid) map.set(field.cid, field);
      if (field.fields?.length) walk(field.fields);
    }
  };
  walk(fields ?? undefined);
  return map;
}

function answerPresent(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

const LOOKUP_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function lookupStoredId(value: unknown): string | null {
  if (typeof value === 'string' && LOOKUP_ID_RE.test(value.trim())) return value.trim();
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const id = (value as { submissionId?: unknown }).submissionId;
    if (typeof id === 'string' && LOOKUP_ID_RE.test(id.trim())) return id.trim();
  }
  return null;
}

/** Saved lookup answer. The browse filter is not part of the answer. */
export function describeStoredAnswer(
  value: unknown,
  _filter?: unknown,
  labels?: Record<string, string>,
): string {
  const id = lookupStoredId(value);
  const named = id ? labels?.[id]?.trim() : '';
  if (named) return named;
  if (value && typeof value === 'object' && !Array.isArray(value) && 'pullStatus' in value) {
    const copied = formatPlainAnswer((value as { value?: unknown }).value);
    if (copied) return copied;
  }
  const plain = formatPlainAnswer(value);
  if (!plain || LOOKUP_ID_RE.test(plain)) return '';
  return plain;
}

/**
 * Read a saved answer for the question as it is now.
 * Label edits keep the key. Older slips may still use the key from submit time;
 * the question cid links those keys.
 */
export function readStoredAnswer(
  field: OpsFieldDefinition,
  payload: Record<string, unknown> | null | undefined,
  snapshot?: OpsFieldDefinition[] | null,
): { value: unknown; unitValue: unknown } {
  const bag = payload ?? {};
  const keys = [field.key];
  if (field.cid && snapshot?.length) {
    const previous = fieldByCid(snapshot).get(field.cid);
    if (previous?.key && previous.key !== field.key) keys.push(previous.key);
  }
  for (const key of keys) {
    if (answerPresent(bag[key])) {
      const text = describeStoredAnswer(bag[key]);
      return {
        value: text || bag[key],
        unitValue: bag[numericUnitAnswerKey(key)],
      };
    }
    const slots: string[] = [];
    for (let slot = 1; slot <= 50; slot += 1) {
      const slotKey = `${key}_${slot}`;
      if (!answerPresent(bag[slotKey])) break;
      const text = describeStoredAnswer(bag[slotKey]);
      if (text) slots.push(text);
    }
    if (slots.length) {
      return {
        value: slots.length === 1 ? slots[0] : slots.join(', '),
        unitValue: bag[numericUnitAnswerKey(key)],
      };
    }
  }
  return {
    value: bag[field.key],
    unitValue: bag[numericUnitAnswerKey(field.key)],
  };
}

export function isNumericFieldType(type: OpsFieldType | string): boolean {
  return type === 'number' || type === 'integer' || type === 'formula';
}

/** Comma / pipe / semicolon list from the builder Unit box. */
export function parseNumericUnits(unit?: string | null): string[] {
  if (!unit?.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of unit.split(/[,|;]/)) {
    const item = part.trim();
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Answer key of one row of a repeat group. */
export function repeatFieldKey(templateKey: string, prefix: string, index: number): string {
  if (templateKey.includes('__n__')) {
    return templateKey.replace('__n__', String(index));
  }
  if (templateKey.includes('__slot__')) {
    return templateKey.replace('__slot__', String(index));
  }
  if (templateKey.endsWith('_')) return `${templateKey}${index}`;
  return `${templateKey}_${index}`;
}

export function numericUnitAnswerKey(fieldKey: string): string {
  return `${fieldKey}__unit`;
}

export function formatNumberWithUnit(
  value: unknown,
  unit: unknown,
  fallbackUnit?: string | null,
): string {
  if (value === null || value === undefined || value === '') return '—';
  const picked =
    typeof unit === 'string' && unit.trim()
      ? unit.trim()
      : parseNumericUnits(fallbackUnit).length === 1
        ? parseNumericUnits(fallbackUnit)[0]
        : '';
  return picked ? `${value} ${picked}` : String(value);
}

/** Non-number/integer/formula fields that still have `unit` in saved JSON (do not auto-delete). */
export function collectOrphanedUnits(
  fields: OpsFieldDefinition[],
): { key: string; type: string; unit: string; label: string }[] {
  const out: { key: string; type: string; unit: string; label: string }[] = [];
  const walk = (list: OpsFieldDefinition[]) => {
    for (const f of list ?? []) {
      const unit = f.unit?.trim();
      if (unit && !isNumericFieldType(f.type)) {
        out.push({
          key: f.key,
          type: f.type,
          unit,
          label: f.label || f.key,
        });
      }
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields);
  return out;
}

export function newCid(prefix = 'c'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function ensureFieldCids(fields: OpsFieldDefinition[]): OpsFieldDefinition[] {
  const used = new Set<string>();
  const walk = (list: OpsFieldDefinition[]): OpsFieldDefinition[] =>
    (list ?? []).map((f) => {
      let key = f.key || slugifyKey(f.label || 'field');
      if (used.has(key)) key = uniqueFieldKey(key, used);
      else used.add(key);
      return {
        ...f,
        cid: f.cid || newCid('f'),
        key,
        options: f.options ? uniqueStrings(f.options) : f.options,
        fields: f.fields?.length ? walk(f.fields) : f.fields,
      };
    });
  return walk(fields);
}

export function ensureStageCids(stages: OpsStageDefinition[]): OpsStageDefinition[] {
  return (stages ?? []).map((s) => ({
    ...s,
    cid: s.cid || newCid('s'),
    fields: ensureFieldCids(s.fields ?? []),
    transitions: (s.transitions ?? []).map((t) => ({
      ...t,
      id: t.id || newCid('t'),
    })),
  }));
}

export type ShowIfEvalOpts = {
  priorValues?: Record<string, unknown>;
  distinguishUnsetBoolean?: boolean;
};

const YES_TOKENS = new Set(['true', 'yes', 'y', 'haan', 'han', 'ha', '1']);
const NO_TOKENS = new Set(['false', 'no', 'n', 'nahi', 'na', '0']);

export function isOpsYesLike(raw: unknown): boolean {
  if (raw === true || raw === 1) return true;
  if (typeof raw === 'string') return YES_TOKENS.has(raw.trim().toLowerCase());
  return false;
}

export function isOpsNoLike(raw: unknown): boolean {
  if (raw === false || raw === 0) return true;
  if (raw === null || raw === undefined) return true;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return true;
    return NO_TOKENS.has(s.toLowerCase());
  }
  return false;
}

function isSavedShowIfValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string' && value.trim() === '') return false;
  if (Array.isArray(value) && value.length === 0) return false;
  return true;
}

function resolveShowIfActual(
  field: string,
  values: Record<string, unknown>,
  opts?: ShowIfEvalOpts,
): unknown {
  if (Object.prototype.hasOwnProperty.call(values, field) && isSavedShowIfValue(values[field])) {
    return values[field];
  }
  const prior = opts?.priorValues;
  if (prior && Object.prototype.hasOwnProperty.call(prior, field) && isSavedShowIfValue(prior[field])) {
    return prior[field];
  }
  if (Object.prototype.hasOwnProperty.call(values, field)) return values[field];
  return undefined;
}

export function evaluateShowIf(
  showIf: OpsFieldShowIf | undefined,
  values: Record<string, unknown>,
  opts?: ShowIfEvalOpts,
): boolean {
  if (!showIf?.field) return true;
  const actual = opts?.priorValues
    ? resolveShowIfActual(showIf.field, values, opts)
    : values[showIf.field];
  const op = showIf.op ?? 'eq';
  const expected = showIf.value;

  switch (op) {
    case 'truthy':
      if (isOpsNoLike(actual)) return false;
      if (isOpsYesLike(actual)) return true;
      return Boolean(actual) && actual !== '' && !(Array.isArray(actual) && actual.length === 0);
    case 'falsy':
      if (isOpsYesLike(actual)) return false;
      if (isOpsNoLike(actual)) return true;
      return !actual || actual === '' || (Array.isArray(actual) && actual.length === 0);
    case 'neq':
      if (Array.isArray(actual)) {
        return !actual.map(String).includes(String(expected ?? ''));
      }
      return String(actual ?? '') !== String(expected ?? '');
    case 'in': {
      const list = Array.isArray(expected)
        ? expected.map(String)
        : String(expected ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
      if (Array.isArray(actual)) {
        return actual.map(String).some((item) => list.includes(item));
      }
      return list.includes(String(actual ?? ''));
    }
    case 'eq':
    default:
      if (Array.isArray(actual)) {
        return actual.map(String).includes(String(expected ?? ''));
      }
      if (typeof expected === 'boolean') {
        if (opts?.distinguishUnsetBoolean) {
          if (actual === true || actual === false) return actual === expected;
          return false;
        }
        return Boolean(actual) === expected;
      }
      if (typeof expected === 'string' && expected.trim()) {
        if (isOpsYesLike(expected)) return isOpsYesLike(actual);
        if (isOpsNoLike(expected)) return isOpsNoLike(actual) && actual !== '' && actual != null;
      }
      return String(actual ?? '') === String(expected ?? '');
  }
}

/** Stage that only groups children in the builder — not submitted. */
export function isFolderStage(
  stage: OpsStageDefinition,
  all: OpsStageDefinition[],
): boolean {
  return all.some((s) => s.parentStageId === stage.id);
}

export function sortedStages(stages: OpsStageDefinition[]): OpsStageDefinition[] {
  return [...(stages ?? [])].sort((a, b) => a.order - b.order);
}

export function workStages(stages: OpsStageDefinition[]): OpsStageDefinition[] {
  const all = sortedStages(stages);
  return all.filter((s) => !isFolderStage(s, all));
}

/** Resolve folder targets to the first nested work stage. */
export function resolveWorkStage(
  stageId: string,
  stages: OpsStageDefinition[],
): OpsStageDefinition | null {
  const all = sortedStages(stages);
  const stage = all.find((s) => s.id === stageId);
  if (!stage) return null;
  if (!isFolderStage(stage, all)) return stage;
  const children = all.filter((s) => s.parentStageId === stage.id);
  for (const child of children) {
    const work = resolveWorkStage(child.id, all);
    if (work) return work;
  }
  return null;
}

export function uniqueSelectData(
  items: { value: string; label: string }[],
): { value: string; label: string }[] {
  const seen = new Set<string>();
  const out: { value: string; label: string }[] = [];
  for (const item of items) {
    const value = String(item.value ?? '').trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push({ value, label: item.label || value });
  }
  return out;
}

export function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const v = String(raw ?? '').trim();
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

export function slugifyKey(label: string, fallback = 'field'): string {
  const base = String(label ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return base || fallback;
}

/** True when the key still follows the label (or leftover new_field / field_N). */
export function isAutoManagedFieldKey(key: string, label: string): boolean {
  const k = String(key ?? '').trim();
  if (!k) return true;
  const slug = slugifyKey(label);
  if (k === slug) return true;
  if (slug && k.startsWith(`${slug}_`) && /^\d+$/.test(k.slice(slug.length + 1))) return true;
  return /^(new_)?field(_\d+)?$/.test(k);
}

function remapKeyString(value: string | undefined, from: string, to: string): string | undefined {
  if (!value) return value;
  return value === from ? to : value;
}

function remapKeyMap(
  map: Record<string, string> | undefined,
  from: string,
  to: string,
  remapRecordKeys: boolean,
): Record<string, string> | undefined {
  if (!map) return map;
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(map)) {
    const nk = remapRecordKeys && k === from ? to : k;
    next[nk] = remapRecordKeys ? v : v === from ? to : v;
  }
  return next;
}

/** Same-form pointers after a field key rename (show-if, spawn, repeat…). */
export function remapFieldKeyRefs(
  fields: OpsFieldDefinition[] | undefined,
  from: string,
  to: string,
): OpsFieldDefinition[] {
  if (!from || !to || from === to) return fields ?? [];
  const walk = (list: OpsFieldDefinition[] | undefined): OpsFieldDefinition[] =>
    (list ?? []).map((field) => {
      const showIf = field.showIf?.field
        ? { ...field.showIf, field: remapKeyString(field.showIf.field, from, to)! }
        : field.showIf;
      const lookupSplitIf = field.lookupSplitIf?.field
        ? { ...field.lookupSplitIf, field: remapKeyString(field.lookupSplitIf.field, from, to)! }
        : field.lookupSplitIf;
      return {
        ...field,
        key: field.key === from ? to : field.key,
        showIf,
        lookupSplitIf,
        lookupSpawnGroupKey: remapKeyString(field.lookupSpawnGroupKey, from, to),
        lookupSpawnNumberKey: remapKeyString(field.lookupSpawnNumberKey, from, to),
        repeatFromField: remapKeyString(field.repeatFromField, from, to),
        inheritFromKey: remapKeyString(field.inheritFromKey, from, to),
        lookupFillMap: remapKeyMap(field.lookupFillMap, from, to, true),
        lookupSpawnFieldMap: remapKeyMap(field.lookupSpawnFieldMap, from, to, true),
        lookupQuickAdd: field.lookupQuickAdd
          ? {
              ...field.lookupQuickAdd,
              fieldMap: remapKeyMap(field.lookupQuickAdd.fieldMap, from, to, true),
            }
          : field.lookupQuickAdd,
        pushToSubform: field.pushToSubform
          ? {
              subformKey: remapKeyString(field.pushToSubform.subformKey, from, to)!,
              childFieldKey: remapKeyString(field.pushToSubform.childFieldKey, from, to)!,
            }
          : field.pushToSubform,
        fields: field.fields?.length ? walk(field.fields) : field.fields,
      };
    });
  return walk(fields);
}

export function uniqueFieldKey(base: string, used: Set<string>): string {
  const key = slugifyKey(base);
  if (!used.has(key)) {
    used.add(key);
    return key;
  }
  let n = 2;
  while (used.has(`${key}_${n}`)) n += 1;
  const next = `${key}_${n}`;
  used.add(next);
  return next;
}

export function collectAllFieldKeys(fields: OpsFieldDefinition[]): Set<string> {
  const used = new Set<string>();
  const walk = (list: OpsFieldDefinition[]) => {
    for (const f of list ?? []) {
      if (f.key) used.add(f.key);
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields);
  return used;
}

/** Answerable leaf keys only (skip display + group containers). */
export function collectAnswerFieldKeys(fields: OpsFieldDefinition[]): Set<string> {
  const used = new Set<string>();
  for (const f of collectAnswerLeaves(fields)) {
    if (f.key) used.add(f.key);
  }
  return used;
}

/** Answerable leaves (skip display + group containers). */
export function collectAnswerLeaves(fields: OpsFieldDefinition[]): OpsFieldDefinition[] {
  const out: OpsFieldDefinition[] = [];
  const walk = (list: OpsFieldDefinition[]) => {
    for (const f of list ?? []) {
      if (f.type === 'group') {
        walk(f.fields ?? []);
        continue;
      }
      if (f.type === 'subform') continue;
      if (isDisplayFieldType(f.type)) continue;
      if (f.type === 'grid') {
        out.push(...expandGridCells(f));
        continue;
      }
      out.push(f);
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields);
  return out;
}

/** Column types a grid cell may have (same list as the server). */
export const GRID_COLUMN_TYPES = ['text', 'number', 'integer', 'boolean', 'select', 'date'] as const;

export function gridCellKey(gridKey: string, rowKey: string, columnKey: string): string {
  return `${gridKey}__${rowKey}__${columnKey}`;
}

/** One question per cell; required only when the grid and its column both are. */
export function expandGridCells(field: OpsFieldDefinition): OpsFieldDefinition[] {
  const out: OpsFieldDefinition[] = [];
  for (const row of field.gridRows ?? []) {
    for (const col of field.gridColumns ?? []) {
      out.push({
        ...col,
        key: gridCellKey(field.key, row.key, col.key),
        label: `${field.label} · ${row.label} · ${col.label}`,
        required: Boolean(field.required && col.required),
        showIf: undefined,
        fields: undefined,
      });
    }
  }
  return out;
}

/** Grid row / column key from its label: letter first, single `_`, unique. */
export function gridPartKey(label: string, used: Set<string>, prefix: string): string {
  let base = slugifyKey(label, prefix);
  if (!/^[a-z]/.test(base)) base = `${prefix}_${base}`;
  return uniqueFieldKey(base, used);
}

export function resolveAssigneeMode(
  field: Pick<OpsFieldDefinition, 'assigneeMode' | 'assigneeRoles' | 'assigneeUserIds'>,
): 'all' | 'roles' | 'users' {
  if (field.assigneeMode === 'all' || field.assigneeMode === 'roles' || field.assigneeMode === 'users') {
    return field.assigneeMode;
  }
  if (field.assigneeUserIds?.length) return 'users';
  if (field.assigneeRoles?.length) return 'roles';
  return 'all';
}

function assigneeRoleMatches(userRole: string | undefined, allowed: ('agent' | 'manager')[]) {
  const role = String(userRole ?? '').toLowerCase();
  if (allowed.includes('agent') && role === 'agent') return true;
  if (allowed.includes('manager') && (role === 'manager' || role === 'admin' || role === 'owner')) {
    return true;
  }
  return false;
}

export function filterAssigneeMembers<T extends { value: string; role?: string }>(
  members: T[],
  field: Pick<OpsFieldDefinition, 'assigneeMode' | 'assigneeRoles' | 'assigneeUserIds'>,
  selectedId?: string,
): T[] {
  const mode = resolveAssigneeMode(field);
  let out = members;
  if (mode === 'users') {
    const allow = new Set(field.assigneeUserIds ?? []);
    out = members.filter((m) => allow.has(m.value));
  } else if (mode === 'roles') {
    const roles: ('agent' | 'manager')[] = field.assigneeRoles?.length ? field.assigneeRoles : ['agent'];
    out = members.filter((m) => assigneeRoleMatches(m.role, roles));
  }
  if (selectedId && !out.some((m) => m.value === selectedId)) {
    const extra = members.find((m) => m.value === selectedId);
    if (extra) out = [...out, extra];
  }
  return out;
}

export function mapFieldsByCid(
  fields: OpsFieldDefinition[],
  cid: string,
  patch: (field: OpsFieldDefinition) => OpsFieldDefinition,
): OpsFieldDefinition[] {
  return (fields ?? []).map((f) => {
    if (f.cid === cid) return patch(f);
    if (f.fields?.length) {
      return { ...f, fields: mapFieldsByCid(f.fields, cid, patch) };
    }
    return f;
  });
}
