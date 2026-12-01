/**
 * Scoped asks: the person clicked an element in the studio (a script line, a scene, a caption
 * word, the voice, the music, the avatar, a form field, a step or the preview) and talks to the
 * agent right there. The turn edits only that element. Also "fill this form from chat": the
 * values for a form's fields read from what the person said (no model in dry run).
 * Pure: no Nest, no I/O.
 */

export const STUDIO_AGENT_FOCUS_TYPES = [
  'line',
  'scene',
  'caption',
  'voice',
  'music',
  'avatar',
  'field',
  'step',
  'preview',
] as const;
export type StudioAgentFocusType = (typeof STUDIO_AGENT_FOCUS_TYPES)[number];

/**
 * line: script line id (`hook` / `cta` for those) · scene: brollSlots[].id · caption: the word's
 * startMs (e.g. "4200") · field: "<step or form>:<field name>" · step: script | record | ai_edit |
 * edit | publish · preview: videoId or "preview" · voice / music / avatar: any id.
 */
export interface StudioAgentFocus {
  type: StudioAgentFocusType;
  id: string;
  /** What the person sees ("Line 2", "Scene 3", "Voice speed"), in their language. */
  label: string;
  /** What the element shows now (line text, scene description, field value). */
  value?: string;
  /** field only: the field's own name (the part after ':' when not sent). */
  field?: string;
}

const ALIASES: Record<string, StudioAgentFocusType> = { scriptLine: 'line', script_line: 'line', form: 'field' };

const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** The focus of a send body, checked (null = no focus / not usable: answer normally). */
export function normalizeStudioAgentFocus(raw: unknown): StudioAgentFocus | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const t = typeof r.type === 'string' ? (ALIASES[r.type] ?? r.type) : '';
  if (!(STUDIO_AGENT_FOCUS_TYPES as readonly string[]).includes(t)) return null;
  const id = clip(r.id, 160);
  if (!id && !['voice', 'music', 'avatar', 'preview'].includes(t)) return null;
  const out: StudioAgentFocus = { type: t as StudioAgentFocusType, id: id || t, label: clip(r.label, 120) || t };
  const value = clip(r.value, 300);
  if (value) out.value = value;
  const field = clip(r.field, 80) || (t === 'field' && id.includes(':') ? id.slice(id.indexOf(':') + 1) : '');
  if (field) out.field = field;
  return out;
}

/** The line the model reads about the focus. */
export function studioAgentFocusPrompt(f: StudioAgentFocus): string {
  return [
    `FOCUS: the person clicked ${f.type} "${f.label}" (id ${f.id}${f.field ? `, field ${f.field}` : ''})${f.value ? ` which now shows: "${f.value}"` : ''}.`,
    'Change ONLY that element. Do not touch other lines, scenes or settings. If the ask is clearly about something else, do that instead and say so in one line.',
    'End with one short sentence that says exactly what changed (old → new when it is text).',
  ].join(' ');
}

/** Caption focus id → the word's start time (ms), or null. */
export function captionFocusMs(f: StudioAgentFocus): number | null {
  const n = Number(String(f.id).replace(/^w?/i, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

const SLOWER = /\bslow(er)?\b|\bdheere\b|\bdheema\b|\bslowly\b|धीरे|धीमा/i;
const FASTER = /\bfast(er)?\b|\btez\b|\bquick(er)?\b|\bjaldi\b|तेज़|तेज/i;

/** "a bit slower" → -0.1, "faster" → +0.1, else null. */
export function voiceSpeedDelta(text: string): number | null {
  if (SLOWER.test(text)) return -0.1;
  if (FASTER.test(text)) return 0.1;
  return null;
}

const OFF = /\b(off|remove|no music|without music|band|bandh|hata|hatao|hata do|mute|stop)\b|बंद|हटा/i;
export const musicOffAsk = (text: string) => OFF.test(text) && !/\bon\b|\bchalu\b|\badd\b|\blagao\b/i.test(text);

// ---------------------------------------------------------------- form fill

export type StudioAgentFormFieldType = 'text' | 'textarea' | 'number' | 'select' | 'boolean';

export interface StudioAgentFormField {
  id: string;
  label: string;
  type?: StudioAgentFormFieldType;
  /** select: the allowed values (and optional labels the person sees). */
  options?: { value: string; label?: string }[];
  value?: string | number | boolean | null;
  min?: number;
  max?: number;
}

export type StudioAgentFormValues = Record<string, string | number | boolean>;

/** The fields of a form-fill request, checked (at most 30). */
export function cleanFormFields(raw: unknown): StudioAgentFormField[] {
  if (!Array.isArray(raw)) return [];
  const out: StudioAgentFormField[] = [];
  for (const f of raw.slice(0, 30)) {
    if (!f || typeof f !== 'object') continue;
    const r = f as Record<string, unknown>;
    const id = clip(r.id, 120);
    if (!id) continue;
    const type = (['text', 'textarea', 'number', 'select', 'boolean'] as const).find((t) => t === r.type) ?? 'text';
    const field: StudioAgentFormField = { id, label: clip(r.label, 120) || id, type };
    if (Array.isArray(r.options)) {
      field.options = r.options
        .slice(0, 60)
        .map((o) => (typeof o === 'string' ? { value: clip(o, 120) } : o && typeof o === 'object' ? { value: clip((o as Record<string, unknown>).value, 120), label: clip((o as Record<string, unknown>).label, 120) || undefined } : { value: '' }))
        .filter((o) => o.value);
    }
    if (typeof r.min === 'number') field.min = r.min;
    if (typeof r.max === 'number') field.max = r.max;
    if (['string', 'number', 'boolean'].includes(typeof r.value)) field.value = r.value as string | number | boolean;
    out.push(field);
  }
  return out;
}

const LEAD = /^(please\s+)?(set|make|change|put|use|fill|write|type|keep)\s+(it|this|the \w+|that)?\s*(to|as|=|:)?\s*/i;
const TRAIL = /\s*(kar do|kardo|karo|kar dijiye|rakh do|rakho|daal do|likh do|bana do|please|pls|कर दो|रख दो|लिख दो)\s*[.!]?$/i;

/** The value part of "set it to X", "X kar do", "make it X". */
export function plainValue(text: string): string {
  return text.trim().replace(LEAD, '').replace(TRAIL, '').replace(/^["'“]|["'”]$/g, '').trim();
}

const YES = /\b(yes|on|enable|haan|ha|chalu|true|turn on|हाँ|चालू)\b/i;
const NO = /\b(no|off|disable|nahi|nahin|band|false|turn off|नहीं|बंद)\b/i;

/**
 * Model-free fill (dry run, and a check on the model): numbers, select options named in the
 * text, yes / no, and the text itself for a lone text field. Fields not found stay out.
 */
export function heuristicFormFill(fields: StudioAgentFormField[], text: string): { values: StudioAgentFormValues; missing: string[] } {
  const values: StudioAgentFormValues = {};
  const lower = text.toLowerCase();
  const textFields = fields.filter((f) => f.type === 'text' || f.type === 'textarea');
  for (const f of fields) {
    if (f.type === 'number') {
      const m = text.match(/(\d+(?:\.\d+)?)/);
      if (m) {
        let n = Number(m[1]);
        if (typeof f.min === 'number') n = Math.max(f.min, n);
        if (typeof f.max === 'number') n = Math.min(f.max, n);
        values[f.id] = n;
      }
    } else if (f.type === 'select' && f.options?.length) {
      const hit = f.options.find((o) => {
        const words = [o.value, o.label].filter(Boolean).map((w) => w!.toLowerCase());
        return words.some((w) => w.length > 1 && new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'iu').test(lower));
      });
      if (hit) values[f.id] = hit.value;
    } else if (f.type === 'boolean') {
      if (NO.test(text)) values[f.id] = false;
      else if (YES.test(text)) values[f.id] = true;
    }
  }
  if (textFields.length === 1 && !(textFields[0].id in values)) {
    const v = plainValue(text);
    if (v) values[textFields[0].id] = v.slice(0, 2000);
  }
  return { values, missing: fields.filter((f) => !(f.id in values)).map((f) => f.id) };
}

/** A model's answer kept to the fields asked, with the right types. */
export function cleanFormValues(fields: StudioAgentFormField[], raw: unknown): StudioAgentFormValues {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: StudioAgentFormValues = {};
  for (const f of fields) {
    const v = src[f.id];
    if (v === undefined || v === null || v === '') continue;
    if (f.type === 'number') {
      const n = Number(v);
      if (Number.isFinite(n)) out[f.id] = Math.min(f.max ?? n, Math.max(f.min ?? n, n));
    } else if (f.type === 'boolean') {
      if (typeof v === 'boolean') out[f.id] = v;
    } else if (f.type === 'select') {
      const s = String(v);
      if (!f.options?.length || f.options.some((o) => o.value === s)) out[f.id] = s;
    } else {
      out[f.id] = String(v).slice(0, 2000);
    }
  }
  return out;
}

/** JSON schema the model fills (one property per field). */
export function formFillSchema(fields: StudioAgentFormField[]): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (const f of fields) {
    props[f.id] =
      f.type === 'number'
        ? { type: 'number', description: f.label }
        : f.type === 'boolean'
          ? { type: 'boolean', description: f.label }
          : f.type === 'select' && f.options?.length
            ? { type: 'string', enum: f.options.map((o) => o.value), description: f.label }
            : { type: 'string', description: f.label };
  }
  return {
    type: 'object',
    properties: { values: { type: 'object', properties: props }, reply: { type: 'string' } },
    required: ['values'],
  };
}
