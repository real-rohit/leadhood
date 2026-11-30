import { isItemGroup, fillableFields, fieldApplies, type FormFieldDef } from './group-action-flow.util.js';
import { bt } from './group-bot-lang.js';

export type FieldEvidence = {
  sourceIds: string[];
  quote: string;
  certainty: 'clear' | 'uncertain';
  alternatives?: string[];
  unit?: string;
};
export type EvidenceSource = { id: string; kind: 'text' | 'voice' | 'photo' | 'pdf' | 'manager' | 'rule'; text?: string };
export type ReviewIssue = { path: string; label: string; question: string; kind: 'evidence' | 'uncertain' | 'business' | 'missing' };

export function objectValue(raw: unknown): Record<string, any> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, any> : {};
}

/** Treat model output as untrusted: source ids must exist and text quotes must occur in that source. */
export function normalizeEvidence(raw: unknown, sources: EvidenceSource[]): Record<string, FieldEvidence> {
  const known = new Map(sources.map((s) => [s.id, s]));
  const result: Record<string, FieldEvidence> = Object.create(null);
  const normalize = (s: string) => s.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
  for (const [path, value] of Object.entries(objectValue(raw)).slice(0, 500)) {
    const item = objectValue(value);
    const quote = typeof item.quote === 'string' ? item.quote.trim().slice(0, 500) : '';
    const ids = (Array.isArray(item.sourceIds) ? item.sourceIds : []).filter((id: unknown): id is string => {
      if (typeof id !== 'string' || !known.has(id)) return false;
      const source = known.get(id)!;
      return !source.text || (!!quote && normalize(source.text).includes(normalize(quote)));
    });
    result[path] = {
      sourceIds: [...new Set<string>(ids)].slice(0, 6), quote,
      certainty: item.certainty === 'clear' && ids.length > 0 ? 'clear' : 'uncertain',
      alternatives: Array.isArray(item.alternatives) ? item.alternatives.filter((a: unknown) => typeof a === 'string').slice(0, 4).map((a: string) => a.slice(0, 120)) : [],
      // A bill prints the unit in its own column ("per KGS"), so a photo / PDF reading keeps a clear unit even when the quote is just the number.
      ...(typeof item.unit === 'string' && item.unit.trim() && (normalize(quote).includes(normalize(item.unit))
        || (item.certainty === 'clear' && ids.some((id) => ['photo', 'pdf'].includes(known.get(id)!.kind)))) ? { unit: item.unit.trim().slice(0, 40) } : {}),
    };
  }
  return result;
}

export function formFieldPaths(fields: FormFieldDef[], child: FormFieldDef[] | null, payload: Record<string, unknown>) {
  const paths: Array<{ path: string; field: FormFieldDef; value: unknown; label: string; applies: boolean }> = [];
  const visit = (definitions: FormFieldDef[], values: Record<string, unknown>, prefix = '', labelPrefix = '') => {
    for (const field of fillableFields(definitions)) {
      const path = `${prefix}${field.key}`;
      const label = `${labelPrefix}${field.label.trim()}`;
      if (field.type === 'subform' || isItemGroup(field)) {
        const rows = values[field.key];
        if (Array.isArray(rows)) rows.forEach((row, i) => visit(field.type === 'subform' ? child || [] : field.fields || [], objectValue(row), `${path}[${i}].`, `${label} ${i + 1}: `));
      } else paths.push({ path, field, value: values[field.key], label, applies: fieldApplies(field, values) });
    }
  };
  visit(fields, payload);
  return paths;
}

/** Deterministic checks are authoritative even when the AI says a value is clear. */
export function reviewForm(
  fields: FormFieldDef[], child: FormFieldDef[] | null, payload: Record<string, unknown>,
  evidence: Record<string, FieldEvidence>,
): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  const add = (path: string, label: string, question: string, kind: ReviewIssue['kind']) => issues.push({ path, label, question, kind });
  const all = formFieldPaths(fields, child, payload);
  // A filled "Unit" / "Rate per" field next to the rate already says the unit.
  const unitBeside = (path: string) => {
    const prefix = path.slice(0, path.lastIndexOf('.') + 1);
    return all.some((p) => p.path !== path && p.path.startsWith(prefix) && !p.path.slice(prefix.length).includes('.')
      && p.field.type !== 'number' && p.field.type !== 'integer' && /\bunit\b|\bper\b|\buom\b/i.test(p.field.label) && p.value != null && String(p.value).trim() !== '');
  };
  // A required photo / file question with nothing attached yet is asked too ("Slab photos?").
  for (const f of fields || []) {
    if (f?.type !== 'file' || !f.key || !f.required || !fieldApplies(f, payload)) continue;
    const files = payload[f.key];
    if (!Array.isArray(files) || !files.length) add(f.key, f.label.trim(), `${f.label.trim()}?`, 'missing');
  }
  for (const { path, field, value, label, applies } of all) {
    const ev = evidence[path];
    if (value === undefined || value === null || value === '') {
      // A question hidden by its "show only if" rule is not asked (Lot location only for polished slabs).
      if (!applies) continue;
      if (ev?.certainty === 'uncertain' && ev.alternatives?.length) add(path, label, `${label}: ${ev.alternatives.join(` ${bt('gb.q.or')} `)}?`, 'uncertain');
      else if (field.required) add(path, label, `${label}?`, 'missing');
      continue;
    }
    if (!ev?.sourceIds.length || ev.certainty !== 'clear') {
      add(path, label, ev?.alternatives?.length ? `${label}: ${ev.alternatives.join(` ${bt('gb.q.or')} `)}?` : bt('gb.review.isRight', { label, value: String(value).slice(0, 100) }), 'evidence');
    }
    if (field.type === 'number' || field.type === 'integer') {
      const n = Number(value);
      const semantic = `${field.key} ${field.label}`.toLowerCase();
      const nonNegative = /weight|vajan|wajan|वजन|rate|price|कीमत|quantity|count|total.?blocks|length|width|height|thickness/.test(semantic);
      const min = typeof field.min === 'number' ? field.min : nonNegative ? 0 : undefined;
      if (!Number.isFinite(n) || (field.type === 'integer' && !Number.isInteger(n))) add(path, label, bt(field.type === 'integer' ? 'gb.review.wholeNumber' : 'gb.review.number', { label }), 'business');
      else if (min !== undefined && n < min) add(path, label, bt('gb.review.min', { label, n, min }), 'business');
      else if (typeof field.max === 'number' && n > field.max) add(path, label, bt('gb.review.max', { label, n, max: field.max }), 'business');
      if (/rate|price|कीमत/.test(semantic) && !field.unit?.trim() && !ev?.unit?.trim() && !unitBeside(path)) add(path, label, bt('gb.review.rateUnit', { label }), 'business');
    }
  }
  for (const sub of fields.filter((f) => f.type === 'subform' || isItemGroup(f))) {
    const rows = Array.isArray(payload[sub.key]) ? payload[sub.key] as unknown[] : [];
    if (sub.required && !rows.length) add(sub.key, sub.label, bt('gb.review.rows', { label: sub.label }), 'missing');
    const count = sub.repeatFromField ? payload[sub.repeatFromField] : undefined;
    if (typeof count === 'number' && (!Number.isInteger(count) || count < 0 || count !== rows.length)) {
      add(sub.key, sub.label, bt('gb.review.rowCount', { label: sub.label, count, rows: rows.length }), 'business');
    }
  }
  // Ask once per field; prefer business constraints over a generic evidence question.
  const unique = new Map<string, ReviewIssue>();
  for (const issue of issues) if (!unique.has(issue.path) || issue.kind === 'business') unique.set(issue.path, issue);
  return [...unique.values()];
}

/**
 * The one-line version for short-messages groups. Plain missing fields stay "X aur Y bata do";
 * anything else sends its real question (a unit, an unclear reading), not just the field name.
 */
export function shortReviewText(name: string, issues: ReviewIssue[], missingLine: (labels: string[]) => string): string {
  const top = issues.slice(0, 3);
  if (top.every((i) => i.kind === 'missing')) return missingLine(top.map((i) => i.label));
  return `${name ? bt('gb.q.who', { name }) : ''}${top.map((i) => i.question.replace(/[.\s]+$/, '')).join(' · ')}`;
}

export function reviewQuestion(name: string, issues: ReviewIssue[]): string {
  return bt('gb.review.clearThese', { name, items: issues.slice(0, 3).map((i) => `• ${i.question}`).join('\n') });
}

export function evidenceSummary(fields: FormFieldDef[], child: FormFieldDef[] | null, payload: Record<string, unknown>, evidence: Record<string, FieldEvidence>, sources: EvidenceSource[]): string {
  const labels: Record<EvidenceSource['kind'], string> = { text: 'text', voice: 'voice note', photo: 'photo', pdf: 'PDF', manager: 'manager correction', rule: 'group rule' };
  const known = new Map(sources.map((s) => [s.id, s]));
  return formFieldPaths(fields, child, payload).filter((p) => p.value !== undefined).map(({ path, label }) => {
    const ev = evidence[path];
    const names = [...new Set((ev?.sourceIds || []).map((id) => known.get(id)).filter((s): s is EvidenceSource => !!s).map((s) => labels[s.kind]))];
    return `• ${label}: ${names.join(' + ') || 'source unclear'}${ev?.unit ? ` (${ev.unit})` : ''}`;
  }).join('\n');
}
