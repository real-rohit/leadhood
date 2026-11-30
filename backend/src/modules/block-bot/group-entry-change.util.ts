/**
 * Editing / deleting a saved group entry by replying to its WhatsApp message.
 * Pure helpers: find the quoted message, tell delete from edit, apply the changes to the saved
 * answers and describe them for the confirmation message.
 */
import {
  buildFormPayload,
  fillableFields,
  type FormFieldDef,
} from './group-action-flow.util.js';
import { bt } from './group-bot-lang.js';

function contextInfos(raw: any): any[] {
  const candidates: any[] = [raw?.contextInfo, raw?.message?.contextInfo];
  const msg = raw?.message;
  if (msg && typeof msg === 'object') {
    for (const v of Object.values(msg)) {
      if (v && typeof v === 'object' && (v as any).contextInfo)
        candidates.push((v as any).contextInfo);
    }
  }
  return candidates.filter(Boolean);
}

/** WhatsApp id of the message this one replies to (quotes), if any. */
export function quotedMessageId(raw: any): string | null {
  for (const c of contextInfos(raw)) {
    const id = c?.stanzaId || c?.stanzaID;
    if (typeof id === 'string' && id.trim()) return id.trim();
  }
  return null;
}

/** JIDs @mentioned in this message (lower-case), e.g. "189747544740076@lid". */
export function mentionedJids(raw: any): string[] {
  const out = new Set<string>();
  for (const c of contextInfos(raw)) {
    for (const j of Array.isArray(c?.mentionedJid) ? c.mentionedJid : []) {
      if (typeof j === 'string' && j.trim()) out.add(j.trim().toLowerCase());
    }
  }
  return [...out];
}

const DELETE_RE =
  /^(delete|del|remove|undo|cancel entry|entry cancel|galat entry|hata\s*do|hatao|hata\s*dena|mita\s*do|mitao|delete\s*karo|delete\s*kar\s*do|remove\s*karo|ye\s*entry\s*hata\s*do|isko\s*hata\s*do|isko\s*delete\s*karo)\b/i;

/** "delete", "hata do", "isko delete karo", "🗑️" … */
export function isDeleteText(text: string): boolean {
  const t = (text || '')
    .trim()
    .toLowerCase()
    .replace(/[.!🙏]+$/u, '')
    .trim();
  if (!t) return false;
  if (t.startsWith('🗑')) return true;
  return t.length <= 40 && DELETE_RE.test(t);
}

export type FieldDiff = { label: string; from: string; to: string };

export function fmtValue(v: unknown): string {
  if (v == null) return '';
  if (Array.isArray(v))
    return v
      .map((x) => fmtValue(x))
      .filter(Boolean)
      .join(', ');
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    // One item of a list ("Goods / Items"): its values, e.g. "Epoxy resin / 24 / KGS / 310".
    return Object.entries(v as Record<string, unknown>)
      .filter(([k]) => k !== 'submissionId')
      .map(([, x]) => fmtValue(x))
      .filter(Boolean)
      .join(' / ');
  }
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

/** Stored sub-form rows ([{submissionId, payload}] or plain rows) → plain rows that keep their id. */
export function storedRows(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r) => r && typeof r === 'object')
    .map((r: any) => {
      const inner = r.payload && typeof r.payload === 'object' ? r.payload : r;
      const rest = Object.fromEntries(
        Object.entries(inner as Record<string, unknown>).filter(
          ([k]) => k !== 'submissionId',
        ),
      );
      return typeof r.submissionId === 'string'
        ? { ...rest, submissionId: r.submissionId }
        : { ...rest };
    });
}

/**
 * Apply the AI-read changes to a saved form entry. `changes` holds only the main fields to change;
 * `newRows` is the full updated row list, or null when the rows stay as they are. Rows keep their
 * saved id by position so they are updated, not duplicated.
 */
export function applyFormChange(
  fields: FormFieldDef[],
  childFields: FormFieldDef[] | null,
  current: Record<string, unknown>,
  changes: Record<string, unknown>,
  newRows: Array<Record<string, unknown>> | null,
): {
  payload: Record<string, unknown>;
  diff: FieldDiff[];
  unmatched: Array<{ label: string; value: string; options: string[] }>;
} {
  const fillable = fillableFields(fields);
  const main = fillable.filter((f) => f.type !== 'subform');
  const sub = fillable.find((f) => f.type === 'subform');
  const base: Record<string, unknown> = {};
  for (const f of main)
    if (current[f.key] !== undefined) base[f.key] = current[f.key];
  const built = buildFormPayload(
    fields,
    childFields,
    { ...base, ...changes },
    newRows ?? [],
  );

  const payload: Record<string, unknown> = { ...current };
  const diff: FieldDiff[] = [];
  for (const f of main) {
    if (!(f.key in changes)) continue;
    const to = built.payload[f.key];
    if (to === undefined) continue;
    if (fmtValue(current[f.key]) === fmtValue(to)) continue;
    payload[f.key] = to;
    diff.push({
      label: f.label.trim(),
      from: fmtValue(current[f.key]) || '—',
      to: fmtValue(to),
    });
  }

  if (sub && childFields?.length && newRows) {
    const before = storedRows(current[sub.key]);
    const after =
      (built.payload[sub.key] as Array<Record<string, unknown>> | undefined) ||
      [];
    const childs = fillableFields(childFields);
    const merged = after.map((row, i) => {
      const id = before[i]?.submissionId;
      return typeof id === 'string' ? { ...row, submissionId: id } : row;
    });
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      const b = before[i];
      const a = after[i];
      if (b && !a) {
        diff.push({
          label: `Block ${i + 1}`,
          from: childs
            .map((c) => fmtValue(b[c.key]))
            .filter(Boolean)
            .join(' / '),
          to: bt('gb.change.removed'),
        });
        continue;
      }
      if (!b && a) {
        diff.push({
          label: `Block ${i + 1}`,
          from: 'naya',
          to: childs
            .map((c) => fmtValue(a[c.key]))
            .filter(Boolean)
            .join(' / '),
        });
        continue;
      }
      for (const c of childs) {
        if (fmtValue(b[c.key]) !== fmtValue(a[c.key])) {
          diff.push({
            label: `Block ${i + 1}: ${c.label.trim()}`,
            from: fmtValue(b[c.key]) || '—',
            to: fmtValue(a[c.key]) || '—',
          });
        }
      }
    }
    payload[sub.key] = merged;
    if (sub.repeatFromField && merged.length !== before.length) {
      const label =
        main.find((f) => f.key === sub.repeatFromField)?.label.trim() ||
        sub.repeatFromField;
      if (!diff.some((d) => d.label === label))
        diff.push({
          label,
          from: String(before.length),
          to: String(merged.length),
        });
      payload[sub.repeatFromField] = merged.length;
    }
  }
  return { payload, diff, unmatched: built.unmatched };
}

export function changeSummaryText(title: string, diff: FieldDiff[]): string {
  return [
    bt('gb.change.header', { title: title.trim() }),
    ...diff.map((d) => `• ${d.label}: ${d.from} → *${d.to}*`),
  ].join('\n');
}

export const changeHint = (): string => bt('gb.hint.change');

/**
 * A question that names one entry ("Block number", "Lot no.", "Challan #", key block_no): put
 * first in a label, so "bhar diya (3/2026 · Grey)" says which block, not "(Old stock)".
 */
export function isIdentifierField(f: FormFieldDef): boolean {
  const label = String(f.label || '').trim();
  const key = String(f.key || '');
  return (
    /(number|\bno\.?|#)\s*$/i.test(label) ||
    /^(block|lot|challan|invoice|bill|serial)\b/i.test(label) && !/^total\b/i.test(label) ||
    /(^|_)(no|num|number)$/i.test(key)
  );
}

/** One line that tells people which entry this is ("Ramesh Jain · 9876543210 · Jaipur"). */
export function entryLabel(
  fields: FormFieldDef[],
  payload: Record<string, unknown>,
  max = 3,
): string {
  const parts: string[] = [];
  const fillable = fillableFields(fields);
  // The field that names the entry (block / lot / challan number) comes first; the rest keep their order.
  const ordered = [...fillable.filter(isIdentifierField), ...fillable.filter((f) => !isIdentifierField(f))];
  for (const f of ordered) {
    if (f.type === 'subform' || f.type === 'date' || f.type === 'datetime')
      continue;
    const v = fmtValue(payload[f.key]);
    if (v && v.length <= 40) parts.push(v);
    if (parts.length >= max) break;
  }
  return parts.join(' · ');
}

export type LotStatusCommand = {
  label: string;
  changes: Record<string, string | number>;
};

const STATUS_COMMANDS: Array<{ re: RegExp; cmd: LotStatusCommand }> = [
  {
    re: /^(sold|sold out|on sold|bik gaya|bik gya|bik gyi|bik gayi|bech diya|bik chuka)$/,
    cmd: {
      label: bt('gb.change.sold'),
      changes: { form_status: 'On Sold' },
    },
  },
  {
    re: /^(hold|on hold|hold karo|hold kar do|hold pe rakho|rok do|rok ke rakho)$/,
    cmd: {
      label: 'On hold (catalog pe dikhega)',
      changes: { form_status: 'On Hold' },
    },
  },
  {
    re: /^(inactive|hide|hide karo|hide kar do|chhupa do|chupa do|band karo|band kar do|deactivate)$/,
    cmd: {
      label: bt('gb.change.inactive'),
      changes: { active: 0 },
    },
  },
  {
    re: /^(active|activate|show|show karo|wapas dikhao|available|available karo|unhold|unsold|hold hatao|wapas chalu karo)$/,
    cmd: {
      label: 'Available (catalog pe wapas dikhega)',
      changes: { active: 1, form_status: '' },
    },
  },
];

/** Short lot status replies: "sold", "hold", "hide", "available" … (edits like "price 470" are not these). */
export function lotStatusCommand(text: string): LotStatusCommand | null {
  const t = (text || '')
    .trim()
    .toLowerCase()
    .replace(/[.!🙏]+$/u, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t || t.length > 30) return null;
  return STATUS_COMMANDS.find((c) => c.re.test(t))?.cmd ?? null;
}

const QUESTION_WORDS =
  /\b(kya|kyaa|kitna|kitne|kitni|kab|kaun|kon|kaunsa|konsa|kahan|kaha|kaise|kese|kis|batao|bata do|bataiye|bata|dikhao|what|whats|how|when|which|who|where|details?|info|status)\b/;
const CHANGE_WORDS =
  /\b(kar do|kardo|kar de|karo|krdo|kr do|badlo|badal do|change|set|update|hata|hatao|delete|add|daal do|dal do|likh do|sahi karo|fix)\b/;

/**
 * "iska rate kya tha?", "kitne slabs hain", "status batao" → a question about the entry (answered, nothing
 * changes). Anything that also asks for a change ("price kya hai? 470 kar do") is treated as a change.
 */
export function isQuestionText(text: string): boolean {
  const t = (text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!t) return false;
  if (CHANGE_WORDS.test(t)) return false;
  return t.includes('?') || QUESTION_WORDS.test(t);
}
