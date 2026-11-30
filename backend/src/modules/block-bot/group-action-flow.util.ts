/**
 * Group actions: pure helpers for the WhatsApp-group flow — recognise
 * confirm / cancel / undo replies, clean up what the AI read from the messages, decide what is still
 * missing, and write the group replies (simple Hinglish).
 */
import { normalizeOpsPhone } from '../operations/utils/ops-phone.util.js';
import { evaluateShowIf } from '../operations/utils/stage-graph.util.js';
import type { OpsFieldShowIf } from '../../core/database/schema/operations.js';
import { bt } from './group-bot-lang.js';

// ── Replies the sender can type ──────────────────────────────────────────────────────────────────

const norm = (t: string) =>
  (t || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}✅❌👍\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const CONFIRM = new Set(['✅', '👍', 'ok', 'okay', 'k', 'yes', 'y', 'haan', 'ha', 'han', 'haa', 'ji', 'ji haan', 'done', 'save', 'sahi', 'sahi hai', 'theek', 'theek hai', 'thik hai', 'confirm', 'kar do', 'kardo', 'save karo', 'save kar do']);
const CANCEL = new Set(['❌', 'cancel', 'cancel karo', 'rad', 'radd', 'nahi', 'nhi', 'no', 'mat karo', 'stop', '/cancel']);

/** Words that mean "yes, save it" in the way people type them ("shi h save kro", "sab sahi hai, kar do"). */
const CONFIRM_WORD =
  /^(ok|okay|okk|k|yes|yess|yup|ya|haan|han|ha|haa|hn|ji|done|save|sav|saved|sahi|shi|sai|sahee|theek|thik|thk|tik|h|hai|he|hain|sab|bilkul|confirm|confirmed|kar|kr|karo|kro|krdo|kardo|do|de|dena|chalega|chalo|perfect|correct|right|good|badhiya|badiya|mast|go|ahead|please|pls|plz|bhai|bro|sir|ji|✅|👍|👌)$/;
/** Anything that changes or refuses — then it is a correction / cancel, not a confirm. */
const NOT_CONFIRM =
  /\b(nahi|nhi|nai|na|no|not|mat|galat|glt|wrong|change|badlo|badal|instead|but|lekin|par|magar|cancel|ruko|wait|undo|delete|hata)\b/;

export function isConfirmText(text: string): boolean {
  const t = norm(text);
  if (!t || t.length > 40) return false;
  if (CONFIRM.has(t)) return true;
  if (['हाँ', 'हां', 'हाँ सेव करो', 'हां सेव करो', 'सेव कर दो', 'सेव करो', 'ठीक है'].includes(t)) return true;
  if (/\d/.test(t) || NOT_CONFIRM.test(t)) return false;
  // Every word must be a "yes / save / ok" word ("shi h save kro" ✓, "shi h but price 470" ✗).
  const words = t.split(' ');
  return words.length <= 7 && words.every((w) => CONFIRM_WORD.test(w)) && words.some((w) => w !== 'h' && w !== 'hai' && w !== 'bhai');
}

export function isCancelText(text: string): boolean {
  const t = norm(text);
  return t.length > 0 && t.length <= 20 && (CANCEL.has(t) || t.startsWith('❌'));
}

export function isUndoText(text: string): boolean {
  const t = norm(text);
  return t === 'undo' || t === 'undo karo' || t === 'wapas lo' || t === 'galat hai undo';
}

// ── Matching values to form options ──────────────────────────────────────────────────────────────

const key = (s: string) => (s || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/** The option the value means ("alaska pink" → "Alaska Pink"), or null when none is close enough. */
export function matchOption(value: unknown, options: string[]): string | null {
  const v = key(String(value ?? ''));
  if (!v) return null;
  for (const o of options) if (key(o) === v) return o;
  let best: { o: string; score: number } | null = null;
  let tied = false;
  for (const o of options) {
    const k = key(o);
    if (!k) continue;
    const score = 1 - levenshtein(v, k) / Math.max(v.length, k.length);
    if (!best || score > best.score) { best = { o, score }; tied = false; }
    else if (score === best.score) tied = true;
  }
  return best && !tied && best.score >= 0.8 ? best.o : null;
}

// ── Operations forms ─────────────────────────────────────────────────────────────────────────────

export type FormFieldDef = {
  key: string;
  label: string;
  type: string;
  required?: boolean;
  options?: string[];
  unit?: string;
  referenceFormId?: string;
  repeatFromField?: string;
  min?: number;
  max?: number;
  fields?: FormFieldDef[];
  /** File fields: allowed type (any | image | video) and max files. */
  accept?: string;
  maxFiles?: number;
  /** Phone fields: a country code may be picked (else a 10-digit Indian number). */
  phoneCountrySelect?: boolean;
  /** Shown (and required) only when another answer matches, e.g. Entry type = Polished slabs. */
  showIf?: OpsFieldShowIf;
};

/** Whether a question applies to these answers (its "show only if" rule; none = always). */
export function fieldApplies(f: FormFieldDef, values: Record<string, unknown>): boolean {
  return evaluateShowIf(f.showIf, values || {});
}

const SKIP_TYPES = new Set(['heading', 'description', 'divider', 'file', 'assignee', 'lookup']);

/** A repeating group with its own item fields ("Goods / Items": description, qty, rate …). */
export function isItemGroup(f: FormFieldDef): boolean {
  return f.type === 'group' && Array.isArray(f.fields) && fillableFields(f.fields).length > 0;
}

export function fillableFields(fields: FormFieldDef[]): FormFieldDef[] {
  return (fields || []).filter(
    (f) => f && f.key && !SKIP_TYPES.has(f.type) && (f.type !== 'group' || isItemGroup(f)),
  );
}

/**
 * The question's help for the AI, one line of at most 300 characters: its AI hint (or help text),
 * other names people use for it and other words for its options.
 */
function fieldHelp(f: FormFieldDef): string {
  const x = f as { helpText?: unknown; aiHint?: unknown; aliases?: unknown; optionAliases?: unknown };
  const base = typeof x.aiHint === 'string' && x.aiHint.trim() ? x.aiHint : typeof x.helpText === 'string' ? x.helpText : '';
  const parts = [base.replace(/\s+/g, ' ').trim()];
  if (Array.isArray(x.aliases) && x.aliases.length) parts.push(`also called ${x.aliases.slice(0, 8).join(', ')}`);
  if (x.optionAliases && typeof x.optionAliases === 'object')
    for (const [opt, words] of Object.entries(x.optionAliases as Record<string, unknown>))
      if (Array.isArray(words) && words.length) parts.push(`"${words.slice(0, 5).join('/')}" = ${opt}`);
  const line = parts.filter(Boolean).join('; ');
  return line.length > 300 ? `${line.slice(0, 297)}...` : line;
}

/** A pick-from-list question for the AI prompt: written as text, with its condition and help text. */
export function describeLookupField(f: FormFieldDef): string {
  const parts = [`${f.key}: "${f.label.trim()}" (text${f.required ? ', required' : ''})`];
  if (f.showIf?.field) {
    const v = Array.isArray(f.showIf.value) ? f.showIf.value.join(' | ') : f.showIf.value;
    parts.push(`only when ${f.showIf.field} ${f.showIf.op || 'eq'}${v !== undefined ? ` ${v}` : ''} (leave empty otherwise)`);
  }
  const help = fieldHelp(f);
  if (help) parts.push(`how to fill: ${help}`);
  return `- ${parts.join(' — ')}`;
}

/** Field list for the AI prompt. */
export function describeFormFields(fields: FormFieldDef[]): string {
  return fillableFields(fields)
    .filter((f) => f.type !== 'subform')
    .map((f) => {
      if (isItemGroup(f)) {
        const items = fillableFields(f.fields || [])
          .map((c) => `${c.key}: "${c.label.trim()}" (${c.type}${c.required ? ', required' : ''})${c.options?.length ? ` one of: ${c.options.join(' | ')}` : ''}`)
          .join('; ');
        return `- ${f.key}: "${f.label.trim()}" (LIST — a JSON array with one object per item / line${f.required ? ', required' : ''}) — each item: ${items}`;
      }
      const parts = [`${f.key}: "${f.label.trim()}" (${f.type}${f.required ? ', required' : ''}${f.unit ? `, unit ${f.unit}` : ''})`];
      if (f.options?.length) parts.push(`one of: ${f.options.join(' | ')}`);
      const help = fieldHelp(f);
      if ((f as { emptyFormula?: string }).emptyFormula?.trim()) {
        parts.push('leave empty unless the message gives this number: it is worked out on save');
      } else if (help) parts.push(`how to fill: ${help}`);
      if (f.showIf?.field) {
        const v = Array.isArray(f.showIf.value) ? f.showIf.value.join(' | ') : f.showIf.value;
        parts.push(`only when ${f.showIf.field} ${f.showIf.op || 'eq'}${v !== undefined ? ` ${v}` : ''} (leave empty otherwise)`);
      }
      return `- ${parts.join(' — ')}`;
    })
    .join('\n');
}

function cleanValue(f: FormFieldDef, raw: unknown): unknown {
  if (raw === null || raw === undefined) return undefined;
  const s = typeof raw === 'string' ? raw.trim() : raw;
  if (s === '' || (Array.isArray(s) && s.length === 0)) return undefined;
  switch (f.type) {
    case 'group': {
      // Item list: an array (or its JSON text) of item objects; each item cleaned field by field.
      let list: unknown = s;
      if (typeof list === 'string') {
        try {
          list = JSON.parse(list);
        } catch {
          return undefined;
        }
      }
      if (!Array.isArray(list)) return undefined;
      const inner = fillableFields(f.fields || []);
      const rows = list
        .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && !Array.isArray(r))
        .map((r) => {
          const row: Record<string, unknown> = {};
          for (const c of inner) {
            const v = cleanValue(c, r[c.key]);
            if (v !== undefined) row[c.key] = v;
          }
          return row;
        })
        .filter((r) => Object.keys(r).length > 0);
      return rows.length ? rows : undefined;
    }
    case 'number':
    case 'integer': {
      const n = typeof s === 'number' ? s : Number(String(s).replace(/,/g, '').match(/-?\d+(\.\d+)?/)?.[0]);
      if (!Number.isFinite(n)) return undefined;
      return f.type === 'integer' && !Number.isInteger(n) ? undefined : n;
    }
    case 'select':
      return matchOption(s, f.options || []) ?? undefined;
    case 'multiselect': {
      const list = (Array.isArray(s) ? s : String(s).split(','))
        .map((x) => matchOption(x, f.options || []))
        .filter((x): x is string => !!x);
      return list.length ? [...new Set(list)] : undefined;
    }
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && !Number.isNaN(Date.parse(String(s))) && new Date(String(s)).toISOString().slice(0, 10) === String(s) ? String(s) : undefined;
    case 'phone':
      // Same rule as the form itself: a wrong number is asked about, never saved.
      return normalizeOpsPhone(typeof s === 'number' ? String(s) : s, f.phoneCountrySelect === true) ?? undefined;
    case 'boolean':
      return typeof s === 'boolean' ? s : /^(true|yes|haan|ha|1)$/i.test(String(s)) ? true : /^(false|no|nahi|0)$/i.test(String(s)) ? false : undefined;
    default:
      return String(s).slice(0, 2000);
  }
}

export type FormFillResult = {
  payload: Record<string, unknown>;
  /** Human labels of what is still missing / unreadable, e.g. "Total Blocks", "Block 2: Height". */
  missing: string[];
  /** Values the AI gave that are not one of the allowed options (for the question). */
  unmatched: Array<{ label: string; value: string; options: string[] }>;
};

/**
 * Turn what the AI read into a form payload: values cleaned per field type, select values matched to
 * the options, subform rows built from `rows`, and the list of required answers still missing.
 */
export function buildFormPayload(
  fields: FormFieldDef[],
  childFields: FormFieldDef[] | null,
  answers: Record<string, unknown>,
  rows: Array<Record<string, unknown>>,
): FormFillResult {
  const payload: Record<string, unknown> = {};
  const missing: string[] = [];
  const unmatched: FormFillResult['unmatched'] = [];
  const subform = fillableFields(fields).find((f) => f.type === 'subform');

  for (const f of fillableFields(fields)) {
    if (f.type === 'subform') continue;
    const raw = answers[f.key];
    const v = cleanValue(f, raw);
    if (v !== undefined) payload[f.key] = v;
    else if ((f.type === 'select' || f.type === 'multiselect') && raw != null && String(raw).trim()) {
      unmatched.push({ label: f.label.trim(), value: String(raw), options: f.options || [] });
    }
  }

  if (subform && childFields?.length) {
    const childs = fillableFields(childFields);
    const built = (rows || []).map((r, i) => {
      const row: Record<string, unknown> = {};
      for (const c of childs) {
        const v = cleanValue(c, r?.[c.key]);
        if (v !== undefined) row[c.key] = v;
        else if (c.required) missing.push(`Block ${i + 1}: ${c.label.trim()}`);
      }
      return row;
    });
    if (built.length) {
      payload[subform.key] = built;
      // The repeat count follows the rows the people actually listed.
      if (subform.repeatFromField && payload[subform.repeatFromField] === undefined) {
        payload[subform.repeatFromField] = built.length;
      }
    }
  }

  // Item lists: ask per item for what is missing ("Item 2: Rate").
  for (const f of fillableFields(fields)) {
    if (!isItemGroup(f) || !Array.isArray(payload[f.key])) continue;
    const required = fillableFields(f.fields || []).filter((c) => c.required);
    (payload[f.key] as Array<Record<string, unknown>>).forEach((row, i) => {
      for (const c of required) if (row[c.key] === undefined && fieldApplies(c, row)) missing.push(`Item ${i + 1}: ${c.label.trim()}`);
    });
  }

  for (const f of fillableFields(fields)) {
    if (f.type === 'subform' || !f.required) continue;
    if (payload[f.key] === undefined && fieldApplies(f, payload)) missing.push(f.label.trim());
  }
  return { payload, missing, unmatched };
}

// ── Option hints ──────────────────────────────────────────────────────────────────────────────────

/** "12", "12 mm", "16mm", "12cm" → tidy, de-duplicated choices for a question ("12 mm / 16 mm …"). */
export function tidyThicknessOptions(values: string[]): string[] {
  const out = new Map<string, number>();
  for (const v of values || []) {
    const s = String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const m = s.match(/^(\d+(?:\.\d+)?)\s*(mm|cm)?$/);
    if (!m) continue;
    const n = Number(m[1]);
    const label = m[2] === 'cm' ? `${n} cm` : `${n} mm`;
    out.set(label, m[2] === 'cm' ? n * 10 : n);
  }
  return [...out.entries()].sort((a, b) => a[1] - b[1]).map(([l]) => l);
}

/** Case-insensitive de-duplication, keeping the first spelling ("tile" / "Tiles" → one). */
export function tidyOptions(values: string[]): string[] {
  const seen = new Map<string, string>();
  for (const v of values || []) {
    const t = String(v || '').trim();
    const k = t.toLowerCase().replace(/s$/, '');
    if (t && !seen.has(k)) seen.set(k, t);
  }
  return [...seen.values()];
}

// ── Group replies ────────────────────────────────────────────────────────────────────────────────

export function questionText(
  name: string,
  missing: string[],
  unmatched: Array<{ label: string; value: string; options: string[] }> = [],
  hints: Record<string, string[]> = {},
): string {
  const lines = [bt('gb.q.header', { who: name ? bt('gb.q.who', { name }) : '' })];
  for (const m of missing.slice(0, 8)) {
    const opts = hints[m];
    lines.push(`• ${m}?${opts?.length ? ` (${opts.slice(0, 6).join(' / ')})` : ''}`);
  }
  for (const u of unmatched.slice(0, 3)) {
    lines.push(bt('gb.q.notInList', { label: u.label, value: u.value, eg: u.options.length ? bt('gb.q.eg', { options: u.options.slice(0, 4).join(' / ') }) : '' }));
  }
  return lines.join('\n');
}

/** "Customer Phone number" → "customer phone number"; acronyms like "MRP" stay as they are. */
function inSentence(label: string): string {
  return label.trim().split(/\s+/).map((w) => (/^[A-Z][a-z]+$/.test(w) ? w.toLowerCase() : w)).join(' ');
}

function joinHindi(parts: string[]): string {
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} ${bt('gb.q.and')} ${parts[parts.length - 1]}` : parts[0] || '';
}

export const MEDIA_LABEL = 'Photos / video';

/**
 * The one-line question (short-messages groups): only what is missing, no option lists. `subject`
 * may be "" (forms: "Chandni ji, customer phone number bata do").
 * "Rahul ji, EMG 2641 ki thickness bata do" · nothing read → "Rahul ji, is photo ki details bhej do".
 */
export function shortQuestionText(
  name: string,
  subject: string,
  missing: string[],
  unmatched: Array<{ label: string; value: string }> = [],
  nothingRead = false,
): string {
  const who = name ? bt('gb.q.who', { name }) : '';
  const subj = subject ? bt('gb.q.subject', { subject }) : '';
  const needsMedia = missing.includes(MEDIA_LABEL);
  if (nothingRead) return bt(needsMedia ? 'gb.q.sendDetailsMedia' : 'gb.q.sendDetails', { who, subj });
  const ask = missing.filter((m) => m !== MEDIA_LABEL).map(inSentence);
  if (ask.length) return bt(needsMedia ? 'gb.q.askMedia' : 'gb.q.ask', { who, subj, fields: joinHindi(ask) });
  if (needsMedia) return bt('gb.q.sendMedia', { who, subj });
  const u = unmatched[0];
  if (u) return bt('gb.q.notInListShort', { who, subj, label: inSentence(u.label), value: u.value });
  return bt('gb.q.sendDetails', { who, subj });
}

/** Any error / reason squeezed onto one line, without a trailing full stop. */
export function oneLine(text: string): string {
  return String(text || '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
}

function show(v: unknown): string {
  if (Array.isArray(v)) return v.join(', ');
  return String(v);
}

export function formSummaryText(
  formName: string,
  fields: FormFieldDef[],
  childFields: FormFieldDef[] | null,
  payload: Record<string, unknown>,
  header = bt('gb.summary.formHeader', { form: formName.trim() }),
): string {
  const lines = [header];
  for (const f of fillableFields(fields)) {
    const v = payload[f.key];
    if (v === undefined) continue;
    if (isItemGroup(f) && Array.isArray(v)) {
      lines.push(`• ${f.label.trim()}:`);
      v.forEach((row: Record<string, unknown>, i) => {
        const bits = fillableFields(f.fields || [])
          .filter((c) => row[c.key] !== undefined)
          .map((c) => `${c.label.trim()} ${show(row[c.key])}`);
        lines.push(`  ${i + 1}. ${bits.join(', ')}`);
      });
      continue;
    }
    if (f.type === 'subform' && Array.isArray(v) && childFields) {
      v.forEach((row: Record<string, unknown>, i) => {
        const bits = fillableFields(childFields)
          .filter((c) => row[c.key] !== undefined)
          .map((c) => `${c.label.trim()} ${show(row[c.key])}`);
        lines.push(`  ${i + 1}. ${bits.join(', ')}`);
      });
      continue;
    }
    lines.push(`• ${f.label.trim()}: ${show(v)}${f.unit ? ` ${f.unit}` : ''}`);
  }
  return lines.join('\n');
}

/**
 * The saved entry as a card, one answered question per line ("• Quality: Alaska Pink"), so the
 * sender can check what was saved. Picked answers show their value, files their count.
 */
export function answersCard(fields: FormFieldDef[], payload: Record<string, unknown>): string {
  const lines: string[] = [];
  const shown = (fields || []).filter((f) => f && f.key && !['heading', 'description', 'divider', 'group', 'subform'].includes(f.type));
  for (const f of shown) {
    if (!fieldApplies(f, payload || {})) continue;
    const v = payload?.[f.key];
    if (v === undefined || v === null || v === '') continue;
    let text: string;
    if (Array.isArray(v)) text = f.type === 'file' ? `${v.length}` : v.map((x) => (x && typeof x === 'object' ? String((x as { value?: unknown }).value ?? '') : String(x))).filter(Boolean).join(', ');
    else if (typeof v === 'object') {
      const o = v as { value?: unknown; label?: unknown; newValue?: unknown };
      text = String(o.value ?? o.label ?? o.newValue ?? '');
    }
    else if (typeof v === 'boolean') text = v ? '✓' : '✗';
    else text = String(v);
    text = text.trim();
    if (!text) continue;
    const unit = typeof (payload as Record<string, unknown>)[`${f.key}__unit`] === 'string' ? String(payload[`${f.key}__unit`]) : '';
    lines.push(`• ${f.label.trim()}: ${text}${unit && f.type !== 'file' ? ` ${unit}` : ''}`);
  }
  return lines.join('\n');
}

export const confirmHint = (): string => bt('gb.hint.confirm');
