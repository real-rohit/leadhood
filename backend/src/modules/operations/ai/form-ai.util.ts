/**
 * AI-native forms: plain code (no AI calls, no tokens).
 * - validate the AI / help metadata on fields and form settings
 * - a compact "form card" any AI can read cheaply
 * - a rule-based setup check (what is missing for AI and people)
 * - value parsing with aliases (12k, 2 dzn, "pakka" → "Final")
 * - cross-field rules, cascading options and duplicate checks
 * - keyword scoring to pick the right form for a message
 */
import { BadRequestException } from '@nestjs/common';
import type {
  OpsFieldDefinition,
  OpsFormSettings,
} from '../../../core/database/schema/operations.js';

export const PARSE_MODES = ['number_words', 'k_lakh', 'dozen', 'date_dmy'] as const;
export type ParseMode = (typeof PARSE_MODES)[number];

export const RULE_OPS = ['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'required_if'] as const;
export type RuleOp = (typeof RULE_OPS)[number];

/** Form-level rule across two answers: `{left} op {right}` must hold, else `message`. */
export type FormRule = {
  left: string;
  op: RuleOp;
  /** Another question key (prefixed with "@") or a fixed value. */
  right: string | number;
  message: string;
};

export type DuplicateCheck = { keys: string[]; windowDays?: number };

const DISPLAY = new Set(['heading', 'description', 'divider']);
const MAX_TEXT = 500;

function flat(fields: OpsFieldDefinition[] | undefined, out: OpsFieldDefinition[] = []) {
  for (const f of fields ?? []) {
    out.push(f);
    if (f.fields?.length) flat(f.fields, out);
  }
  return out;
}

export function answerFields(fields: OpsFieldDefinition[] | undefined) {
  return flat(fields).filter((f) => f?.key && !DISPLAY.has(f.type) && f.type !== 'group');
}

function shortText(v: unknown, _what: string) {
  if (v === undefined || v === null) return;
  if (typeof v !== 'string' || v.length > MAX_TEXT)
    throw new BadRequestException('A setup text is too long: keep it to 500 characters');
}

function wordList(v: unknown, _what: string) {
  if (v === undefined || v === null) return;
  if (!Array.isArray(v) || v.length > 30 || v.some((w) => typeof w !== 'string' || w.length > 80))
    throw new BadRequestException('A list of names or options can have at most 30 short words');
}

/** Checks the AI / help keys of every field. Throws a fixed English sentence on a bad value. */
export function validateFieldAiMeta(fields: OpsFieldDefinition[] | undefined) {
  const all = flat(fields);
  const keys = new Set(all.map((f) => f.key));
  for (const f of all) {
    shortText(f.aiHint, 'AI hint');
    shortText(f.example, 'Example');
    wordList(f.aliases, 'Other names');
    if (f.parse !== undefined && f.parse !== null && !PARSE_MODES.includes(f.parse as ParseMode))
      throw new BadRequestException('Unknown way to read a value');
    if (f.optionAliases !== undefined && f.optionAliases !== null) {
      if (typeof f.optionAliases !== 'object' || Array.isArray(f.optionAliases))
        throw new BadRequestException('Option names must map each option to its other names');
      for (const [opt, words] of Object.entries(f.optionAliases)) {
        if (f.options && !f.options.includes(opt))
          throw new BadRequestException('Option names point to an option the question does not have');
        wordList(words, 'Other names');
      }
    }
    if (f.helpTextI18n !== undefined && f.helpTextI18n !== null) {
      if (typeof f.helpTextI18n !== 'object' || Array.isArray(f.helpTextI18n))
        throw new BadRequestException('Help text per language must map a language to its text');
      for (const t of Object.values(f.helpTextI18n)) shortText(t, 'Help text');
    }
    if (f.optionsFrom) {
      const of = f.optionsFrom;
      if (!of.field || !keys.has(of.field) || of.field === f.key)
        throw new BadRequestException('Options that depend on an answer must name another question');
      if (!of.map || typeof of.map !== 'object')
        throw new BadRequestException('Options that depend on an answer need a list per answer');
      for (const list of Object.values(of.map)) wordList(list, 'Options');
    }
    if (f.type === 'rating' && f.max !== undefined && (f.max < 2 || f.max > 10))
      throw new BadRequestException('A rating goes up to 2 to 10 stars');
  }
}

/** Checks the AI / rules keys of form settings. */
export function validateFormAiSettings(
  settings: Partial<OpsFormSettings> | undefined,
  fields: OpsFieldDefinition[] | undefined,
) {
  if (!settings) return;
  const keys = new Set(answerFields(fields).map((f) => f.key));
  shortText(settings.aiPurpose, 'AI purpose');
  shortText(settings.howToVideoUrl, 'How-to video link');
  shortText(settings.industryTag, 'Industry');
  if (settings.aiExamples !== undefined && settings.aiExamples !== null) {
    if (!Array.isArray(settings.aiExamples) || settings.aiExamples.length > 5)
      throw new BadRequestException('Give at most 5 example entries');
    for (const ex of settings.aiExamples) {
      if (!ex || typeof ex !== 'object' || JSON.stringify(ex).length > 2000)
        throw new BadRequestException('Each example entry must be a short set of answers');
    }
  }
  if (settings.rules !== undefined && settings.rules !== null) {
    if (!Array.isArray(settings.rules) || settings.rules.length > 30)
      throw new BadRequestException('A form can have at most 30 rules');
    for (const r of settings.rules) {
      if (!r || !keys.has(r.left) || !RULE_OPS.includes(r.op))
        throw new BadRequestException('A rule must name a question on this form and a valid check');
      if (typeof r.right === 'string' && r.right.startsWith('@') && !keys.has(r.right.slice(1)))
        throw new BadRequestException('A rule must name a question on this form and a valid check');
      shortText(r.message, 'Rule message');
      if (!r.message?.trim()) throw new BadRequestException('Each rule needs a message for the person filling the form');
    }
  }
  if (settings.duplicateCheck) {
    const d = settings.duplicateCheck;
    if (!Array.isArray(d.keys) || !d.keys.length || d.keys.some((k) => !keys.has(k)))
      throw new BadRequestException('The duplicate check must name questions on this form');
    if (d.windowDays !== undefined && (d.windowDays < 1 || d.windowDays > 365))
      throw new BadRequestException('The duplicate check looks back 1 to 365 days');
  }
}

/** Compact form description for an AI: short keys, only what helps it fill or set up the form. */
export function formCard(form: {
  id: string;
  name: string;
  description?: string | null;
  fields: OpsFieldDefinition[];
  settings?: Partial<OpsFormSettings> | null;
}) {
  const s = form.settings ?? {};
  return {
    id: form.id,
    name: form.name,
    purpose: s.aiPurpose || form.description || null,
    examples: s.aiExamples?.length ? s.aiExamples : undefined,
    rules: s.rules?.length ? s.rules : undefined,
    duplicateCheck: s.duplicateCheck || undefined,
    fields: answerFields(form.fields).map((f) => {
      const card: Record<string, unknown> = { key: f.key, label: f.label, type: f.type };
      if (f.required) card.req = true;
      if (f.unit) card.unit = f.unit;
      if (f.options?.length) card.options = f.options;
      if (f.optionAliases) card.optionNames = f.optionAliases;
      if (f.aiHint) card.hint = f.aiHint;
      else if (f.helpText) card.hint = f.helpText;
      if (f.aliases?.length) card.names = f.aliases;
      if (f.example) card.eg = f.example;
      if (f.parse) card.parse = f.parse;
      if (f.optionsFrom) card.optionsFrom = f.optionsFrom.field;
      if (f.showIf) card.showIf = f.showIf;
      return card;
    }),
  };
}

export type SetupIssue = { key?: string; level: 'fix' | 'tip'; what: string };

/** Rule-based setup check: what to add so people and AI fill this form right. */
export function checkFormSetup(form: {
  name: string;
  description?: string | null;
  fields: OpsFieldDefinition[];
  settings?: Partial<OpsFormSettings> | null;
}): { score: number; issues: SetupIssue[] } {
  const issues: SetupIssue[] = [];
  const s = form.settings ?? {};
  const fields = answerFields(form.fields);
  if (!s.aiPurpose && !form.description)
    issues.push({ level: 'fix', what: 'Say when this form is used (AI purpose), e.g. "every truck that leaves the gate".' });
  if (!s.aiExamples?.length) issues.push({ level: 'tip', what: 'Add 1-2 example entries so AI copies the right format.' });
  const labels = new Map<string, number>();
  for (const f of fields) {
    const l = String(f.label || '').trim().toLowerCase();
    labels.set(l, (labels.get(l) ?? 0) + 1);
    if (!f.aiHint && !f.helpText)
      issues.push({ key: f.key, level: 'fix', what: `"${f.label}" has no hint: say what goes here.` });
    if (['text', 'number', 'integer'].includes(f.type) && !f.aliases?.length)
      issues.push({ key: f.key, level: 'tip', what: `"${f.label}": add other names people use for it.` });
    if ((f.type === 'select' || f.type === 'multiselect') && f.options?.length && !f.optionAliases)
      issues.push({ key: f.key, level: 'tip', what: `"${f.label}": add other words for its options.` });
    if ((f.type === 'number' || f.type === 'integer') && !f.unit)
      issues.push({ key: f.key, level: 'tip', what: `"${f.label}": set a unit (kg, pcs, ₹…).` });
    if (f.type === 'text' && /(date|tarikh|दिनांक)/i.test(f.label || ''))
      issues.push({ key: f.key, level: 'fix', what: `"${f.label}" looks like a date: use the date type.` });
    if (f.type === 'text' && /(qty|quantity|rate|amount|weight|price|nag)/i.test(f.label || ''))
      issues.push({ key: f.key, level: 'fix', what: `"${f.label}" looks like a number: use the number type.` });
    if (f.type === 'text' && /(phone|mobile)/i.test(f.label || ''))
      issues.push({ key: f.key, level: 'fix', what: `"${f.label}" looks like a phone: use the phone type.` });
  }
  for (const [l, n] of labels)
    if (l && n > 1) issues.push({ level: 'fix', what: `Two questions are called "${l}".` });
  if (!s.duplicateCheck && fields.length >= 3)
    issues.push({ level: 'tip', what: 'Turn on the duplicate check so the same slip is not saved twice.' });
  const fixes = issues.filter((i) => i.level === 'fix').length;
  const score = Math.max(0, 100 - fixes * 10 - (issues.length - fixes) * 3);
  return { score, issues };
}

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10,
  bees: 20, pachas: 50, sau: 100,
};

/** Reads a number like "12k", "1.5 lakh", "2 dzn", "paanch", "1,200". Returns null when it is not a number. */
export function parseNumber(raw: unknown, mode?: string | null): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase().replace(/,/g, '').replace(/₹|rs\.?|inr/g, '').trim();
  if (!s) return null;
  if (NUMBER_WORDS[s] !== undefined) return NUMBER_WORDS[s];
  const m = s.match(/^(-?\d+(?:\.\d+)?)\s*([a-z.]*)/);
  if (!m) return null;
  let n = Number(m[1]);
  const unit = m[2].replace(/\./g, '');
  if (['k', 'hazar', 'hajar', 'thousand'].includes(unit)) n *= 1000;
  else if (['l', 'lakh', 'lac', 'lacs', 'lakhs'].includes(unit)) n *= 100000;
  else if (['cr', 'crore'].includes(unit)) n *= 10000000;
  else if (['dz', 'dzn', 'dozen', 'darjan'].includes(unit) || (mode === 'dozen' && unit === '')) n *= 12;
  return Number.isFinite(n) ? n : null;
}

/** Reads "24/11/2026", "24-11-26", "2026-11-24" as YYYY-MM-DD (day first). */
export function parseDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (!dmy) return null;
  const y = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
  const d = Number(dmy[1]);
  const mo = Number(dmy[2]);
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function norm(s: string) {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Picks the option a word means, using the option itself and its other names. */
export function matchOption(field: OpsFieldDefinition, raw: unknown, allowed?: string[]): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const v = norm(raw);
  const options = allowed ?? field.options ?? [];
  for (const o of options) if (norm(o) === v) return o;
  for (const o of options)
    for (const w of field.optionAliases?.[o] ?? []) if (norm(w) === v) return o;
  return null;
}

/** Options left for a question whose list depends on another answer. */
export function optionsFor(field: OpsFieldDefinition, values: Record<string, unknown>): string[] | undefined {
  if (!field.optionsFrom) return field.options;
  const parent = values[field.optionsFrom.field];
  const list = typeof parent === 'string' ? field.optionsFrom.map[parent] : undefined;
  return list ?? field.options ?? [];
}

export type ParsedValues = {
  values: Record<string, unknown>;
  problems: Array<{ key: string; what: string }>;
  /** Keys whose value was guessed (alias / number words / date reorder): show them to confirm. */
  guessed: string[];
};

/**
 * Cleans answers an AI (or a person) gave: matches keys by label and other names, reads numbers
 * and dates, maps option words to options. Plain code, so the same rules work for every AI.
 */
export function parseFormValues(fields: OpsFieldDefinition[], input: Record<string, unknown>): ParsedValues {
  const list = answerFields(fields);
  const byName = new Map<string, OpsFieldDefinition>();
  for (const f of list) {
    byName.set(norm(f.key), f);
    if (f.label) byName.set(norm(f.label), f);
    for (const a of f.aliases ?? []) byName.set(norm(a), f);
  }
  const values: Record<string, unknown> = {};
  const problems: ParsedValues['problems'] = [];
  const guessed: string[] = [];
  for (const [k, raw] of Object.entries(input ?? {})) {
    const f = byName.get(norm(k));
    if (!f) {
      problems.push({ key: k, what: 'No question with this name' });
      continue;
    }
    if (norm(k) !== norm(f.key)) guessed.push(f.key);
    if (raw === null || raw === undefined || raw === '') continue;
    if (f.type === 'number' || f.type === 'integer' || f.type === 'rating') {
      const n = parseNumber(raw, f.parse);
      if (n === null) problems.push({ key: f.key, what: 'Not a number' });
      else {
        if (typeof raw === 'string' && String(n) !== raw.trim()) guessed.push(f.key);
        values[f.key] = f.type === 'integer' ? Math.round(n) : n;
      }
    } else if (f.type === 'date') {
      const d = parseDate(raw);
      if (!d) problems.push({ key: f.key, what: 'Not a date' });
      else {
        if (d !== raw) guessed.push(f.key);
        values[f.key] = d;
      }
    } else if (f.type === 'select') {
      const o = matchOption(f, raw, optionsFor(f, { ...values, ...input }));
      if (!o) problems.push({ key: f.key, what: 'Not one of the options' });
      else {
        if (o !== raw) guessed.push(f.key);
        values[f.key] = o;
      }
    } else if (f.type === 'multiselect') {
      const parts = Array.isArray(raw) ? raw : String(raw).split(/[,;/]/);
      const picked = parts.map((p) => matchOption(f, p)).filter((x): x is string => !!x);
      if (!picked.length) problems.push({ key: f.key, what: 'Not one of the options' });
      else values[f.key] = picked;
    } else if (f.type === 'boolean') {
      const v = norm(String(raw));
      values[f.key] = ['yes', 'true', 'haan', 'ha', 'han', 'ok', '1', 'हाँ'].includes(v);
      if (typeof raw !== 'boolean') guessed.push(f.key);
    } else {
      values[f.key] = raw;
    }
  }
  return { values, problems, guessed: [...new Set(guessed)] };
}

function cmp(a: unknown, b: unknown): number | null {
  const na = typeof a === 'number' ? a : typeof a === 'string' && a.trim() !== '' ? Number(a) : NaN;
  const nb = typeof b === 'number' ? b : typeof b === 'string' && b.trim() !== '' ? Number(b) : NaN;
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  return null;
}

/** Messages of the form rules that the answers break (empty = all good). */
export function brokenRules(rules: FormRule[] | undefined, values: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const r of rules ?? []) {
    const left = values[r.left];
    const right = typeof r.right === 'string' && r.right.startsWith('@') ? values[r.right.slice(1)] : r.right;
    const empty = (v: unknown) => v === undefined || v === null || v === '';
    if (r.op === 'required_if') {
      // left must be filled when the right-side question has any answer.
      if (!empty(right) && empty(left)) out.push(r.message);
      continue;
    }
    if (empty(left) || empty(right)) continue;
    if (r.op === 'eq' && String(left) !== String(right)) out.push(r.message);
    else if (r.op === 'neq' && String(left) === String(right)) out.push(r.message);
    else {
      const c = cmp(left, right);
      if (c === null) continue;
      if ((r.op === 'lt' && !(c < 0)) || (r.op === 'lte' && !(c <= 0)) || (r.op === 'gt' && !(c > 0)) || (r.op === 'gte' && !(c >= 0)))
        out.push(r.message);
    }
  }
  return out;
}

/** Fills empty answers from each question's default ("today", "now" or a fixed value). */
export function applyDefaults(fields: OpsFieldDefinition[], values: Record<string, unknown>, now = new Date()) {
  const out = { ...values };
  for (const f of answerFields(fields)) {
    if (f.defaultValue === undefined || f.defaultValue === null || f.defaultValue === '') continue;
    if (out[f.key] !== undefined && out[f.key] !== null && out[f.key] !== '') continue;
    const d = f.defaultValue;
    if (d === 'today') out[f.key] = now.toISOString().slice(0, 10);
    else if (d === 'now') out[f.key] = now.toISOString();
    else out[f.key] = d;
  }
  return out;
}

/** Key a duplicate check compares: the chosen answers, lowercased. */
export function duplicateKey(check: DuplicateCheck | undefined, values: Record<string, unknown>): string | null {
  if (!check?.keys?.length) return null;
  const parts = check.keys.map((k) => norm(String(values[k] ?? '')));
  if (parts.every((p) => !p)) return null;
  return parts.join('|');
}

const tokens = (s: string) =>
  norm(s)
    .split(/[^a-z0-9ऀ-ॿ]+/)
    .filter((w) => w.length > 2);

/**
 * Scores forms for a message by their name, AI purpose and question names. Plain keyword
 * scoring; `sure` is false when the best two are close, so a caller may ask a person (or AI).
 */
export function pickFormForText(
  forms: Array<{ id: string; name: string; description?: string | null; fields: OpsFieldDefinition[]; settings?: Partial<OpsFormSettings> | null }>,
  text: string,
) {
  const words = new Set(tokens(text));
  const scored = forms
    .map((f) => {
      let score = 0;
      for (const w of tokens(f.name)) if (words.has(w)) score += 5;
      for (const w of tokens(`${f.settings?.aiPurpose ?? ''} ${f.description ?? ''}`)) if (words.has(w)) score += 2;
      for (const q of answerFields(f.fields)) {
        for (const n of [q.label ?? '', ...(q.aliases ?? [])]) for (const w of tokens(n)) if (words.has(w)) score += 1;
        for (const o of q.options ?? []) if (words.has(norm(o))) score += 1;
      }
      return { formId: f.id, name: f.name, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  const [a, b] = scored;
  const sure = !!a && a.score >= 4 && (!b || a.score >= b.score * 1.5);
  return { best: a ?? null, sure, ranked: scored.slice(0, 5) };
}
