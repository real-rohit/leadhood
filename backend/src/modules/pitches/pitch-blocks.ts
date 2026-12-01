import { randomBytes } from 'node:crypto';
import type { PitchBlock, PitchTheme } from '../../core/database/schema/pitches.js';

/**
 * The block catalog of a digital pitch: every block type, its fields and their limits.
 * One table drives the cleaning of saved blocks, the MCP guide and the web editor help,
 * so a new field is added here once.
 */

type Field =
  | { k: 'str'; max: number; hint: string }
  | { k: 'num'; hint: string }
  | { k: 'bool'; hint: string }
  | { k: 'enum'; values: string[]; hint: string }
  | { k: 'href'; hint: string }
  | { k: 'strs'; max: number; items: number; hint: string }
  | { k: 'rows'; rows: number; cols: number; max: number; hint: string }
  | { k: 'list'; items: number; fields: Record<string, Field>; hint: string };

const str = (max: number, hint: string): Field => ({ k: 'str', max, hint });
const num = (hint: string): Field => ({ k: 'num', hint });
const bool = (hint: string): Field => ({ k: 'bool', hint });
const oneOf = (values: string[], hint: string): Field => ({ k: 'enum', values, hint });
const href = (hint: string): Field => ({ k: 'href', hint });
const strs = (max: number, items: number, hint: string): Field => ({ k: 'strs', max, items, hint });
const rows = (r: number, cols: number, max: number, hint: string): Field => ({ k: 'rows', rows: r, cols, max, hint });
const list = (items: number, fields: Record<string, Field>, hint: string): Field => ({ k: 'list', items, fields, hint });

/** Fields every block has. */
export const PITCH_COMMON_FIELDS: Record<string, Field> = {
  nav: str(24, 'Short label in the top menu (leave empty to keep the block out of the menu)'),
  eyebrow: str(80, 'Small line above the title'),
  title: str(200, 'Block title'),
  intro: str(1200, 'Paragraph under the title'),
  note: str(600, 'Small print at the end of the block (e.g. "Demo data")'),
  hidden: bool('true = saved but not shown'),
};

export const PITCH_BLOCK_TYPES: Record<string, { use: string; fields: Record<string, Field> }> = {
  hero: {
    use: 'Opening of the page: who it is for, the main promise, key facts about the client, buttons.',
    fields: {
      preparedFor: str(160, 'e.g. "Prepared for G.D. Buildtech Pvt. Ltd."'),
      tags: strs(60, 8, 'Short topic chips, e.g. "Billing", "Site progress"'),
      subtitle: str(800, 'One or two sentences under the title'),
      stats: list(6, { value: str(24, 'Big number, e.g. "38"'), label: str(120, 'What it means') }, 'Facts about the client'),
      ctas: list(3, { label: str(40, 'Button text'), href: href('Where it goes') }, 'Buttons (first = main)'),
    },
  },
  text: {
    use: 'Story paragraphs, e.g. "We understand your business".',
    fields: {
      paragraphs: strs(1500, 10, 'Paragraphs, in order'),
      quote: str(400, 'One highlighted line'),
    },
  },
  cards: {
    use: 'A grid of cards, e.g. the problems the client faces.',
    fields: {
      items: list(12, {
        tag: str(40, 'Small label, e.g. "01 · Billing"'),
        title: str(140, 'Card title'),
        body: str(800, 'Card text'),
        linkLabel: str(40, 'Link text, e.g. "See on dashboard"'),
        href: href('Where the link goes'),
      }, 'Cards'),
    },
  },
  steps: {
    use: 'Numbered steps or weeks, e.g. "how it works" or a 30-day pilot plan.',
    fields: {
      items: list(8, { label: str(40, 'e.g. "Step 1" or "Week 2"'), title: str(140, 'Step title'), body: str(600, 'Step text') }, 'Steps in order'),
    },
  },
  table: {
    use: 'A plain table, e.g. Problem / What Leadhood does / Result.',
    fields: {
      columns: strs(60, 6, 'Column headings'),
      rows: rows(30, 6, 600, 'Rows; each row is a list of cell texts in column order'),
      highlight: oneOf(['none', 'first', 'last'], 'Column shown in bold'),
    },
  },
  compare: {
    use: 'Side by side: loss today vs gain with Leadhood, per area.',
    fields: {
      beforeLabel: str(60, 'Left heading, e.g. "Loss today"'),
      afterLabel: str(60, 'Right heading, e.g. "Gain with Leadhood"'),
      rows: list(15, { area: str(80, 'Area'), before: str(600, 'Today'), after: str(600, 'With Leadhood') }, 'One row per area'),
    },
  },
  calculator: {
    use: 'Interactive demo bill / quote: the visitor changes quantities and totals update live.',
    fields: {
      currency: str(4, 'Currency sign, default ₹'),
      qtyLabel: str(40, 'Heading of the editable quantity column, default "Qty"'),
      items: list(20, {
        name: str(120, 'Item'),
        unit: str(20, 'Unit, e.g. "cum"'),
        rate: num('Rate per unit'),
        qty: num('Starting quantity (editable)'),
        prevQty: num('Quantity already billed (optional; shows previous / up-to-date columns)'),
      }, 'Line items'),
      adjustments: list(6, {
        label: str(60, 'e.g. "GST @ 18%"'),
        percent: num('Percent of the gross amount'),
        kind: oneOf(['add', 'less'], 'add = added, less = taken off'),
      }, 'Lines after the gross amount, in order'),
      totalLabel: str(60, 'Final line, default "Net amount"'),
      buttonLabel: str(40, 'Button text, e.g. "Make the bill"'),
      doneMessage: str(400, 'Shown after the button; {total} is replaced by the final amount'),
    },
  },
  dashboard: {
    use: 'Clickable demo dashboard: KPI boxes; clicking one opens its detail table below.',
    fields: {
      kpis: list(9, {
        label: str(60, 'KPI name'),
        value: str(24, 'Big value, e.g. "₹1.8 Cr" or "7"'),
        sub: str(120, 'Line under the value'),
        tone: oneOf(['good', 'warn', 'bad', 'neutral'], 'Color'),
        detailTitle: str(140, 'Detail heading'),
        insight: str(600, 'What the detail shows'),
        columns: strs(40, 6, 'Detail table headings'),
        rows: rows(12, 6, 200, 'Detail table rows'),
        action: str(400, 'What Leadhood does about it'),
      }, 'KPI boxes'),
    },
  },
  roles: {
    use: 'Who in the client team does what, grouped (e.g. Head office / Site team).',
    fields: {
      groups: list(4, {
        name: str(60, 'Group name'),
        roles: list(12, { title: str(80, 'Role'), does: str(400, 'What they do in Leadhood'), gets: str(400, 'What they get back') }, 'Roles'),
      }, 'Groups'),
    },
  },
  timeline: {
    use: 'A day (or process) in time order, e.g. 9:00 am attendance … 7:00 pm owner dashboard.',
    fields: {
      items: list(12, { time: str(30, 'e.g. "9:00 am"'), title: str(100, 'What'), body: str(300, 'Who and how') }, 'Points in order'),
    },
  },
  list: {
    use: 'Short titled points, e.g. "what it needs from you" or "where the money comes back from".',
    fields: {
      items: list(12, { title: str(140, 'Point'), body: str(600, 'Detail') }, 'Points'),
    },
  },
  stats: {
    use: 'A row of big numbers.',
    fields: {
      items: list(8, { value: str(24, 'Big number'), label: str(120, 'What it means') }, 'Numbers'),
    },
  },
  faq: {
    use: 'Questions and answers.',
    fields: {
      items: list(15, { q: str(200, 'Question'), a: str(1000, 'Answer') }, 'Questions'),
    },
  },
  cta: {
    use: 'Closing call to action with contact details.',
    fields: {
      body: str(800, 'Text under the title'),
      buttonLabel: str(40, 'Button text'),
      href: href('Button link (default: WhatsApp, then phone, then email)'),
      contactName: str(80, 'Name of the person to contact'),
      phone: str(30, 'Phone number'),
      whatsapp: str(20, 'WhatsApp number with country code, digits only'),
      email: str(120, 'Email'),
    },
  },
};

export const MAX_PITCH_BLOCKS = 30;
const MAX_BLOCKS_BYTES = 300_000;
const BLOCK_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HREF_RE = /^(#[a-z0-9][a-z0-9-]{0,39}|https?:\/\/[^\s<>"']{1,500}|mailto:[^\s<>"']{3,200}|tel:\+?[0-9 -]{3,20})$/i;
const ACCENT_RE = /^#[0-9a-f]{6}$/i;

export class PitchBlockError extends Error {}

const text = (v: unknown, max: number): string | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) v = String(v);
  if (typeof v !== 'string') return undefined;
  const s = v.replace(/\r\n?/g, '\n').trim();
  return s ? s.slice(0, max) : undefined;
};

const number = (v: unknown): number | undefined => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v.replace(/[,\s₹$]/g, ''));
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
};

function cleanField(f: Field, v: unknown): unknown {
  switch (f.k) {
    case 'str':
      return text(v, f.max);
    case 'num':
      return number(v);
    case 'bool':
      return typeof v === 'boolean' ? v : undefined;
    case 'enum':
      return typeof v === 'string' && f.values.includes(v) ? v : undefined;
    case 'href': {
      const s = text(v, 520);
      return s && HREF_RE.test(s) ? s : undefined;
    }
    case 'strs': {
      if (!Array.isArray(v)) return undefined;
      const out = v.map((x) => text(x, f.max)).filter((x): x is string => !!x).slice(0, f.items);
      return out.length ? out : undefined;
    }
    case 'rows': {
      if (!Array.isArray(v)) return undefined;
      const out = v
        .filter(Array.isArray)
        .slice(0, f.rows)
        .map((r) => (r as unknown[]).slice(0, f.cols).map((c) => text(c, f.max) ?? ''))
        .filter((r) => r.some(Boolean));
      return out.length ? out : undefined;
    }
    case 'list': {
      if (!Array.isArray(v)) return undefined;
      const out = v
        .filter((x) => x && typeof x === 'object' && !Array.isArray(x))
        .slice(0, f.items)
        .map((x) => cleanObject(f.fields, x as Record<string, unknown>))
        .filter((x) => Object.keys(x).length > 0);
      return out.length ? out : undefined;
    }
  }
}

function cleanObject(fields: Record<string, Field>, input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, f] of Object.entries(fields)) {
    const v = cleanField(f, input[key]);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/**
 * Cleans blocks for saving: known types only (else PitchBlockError), unknown fields dropped,
 * texts trimmed and cut to their limits, unique ids (given ids kept when valid).
 */
export function cleanPitchBlocks(input: unknown): PitchBlock[] {
  if (!Array.isArray(input)) throw new PitchBlockError('blocks must be a list');
  if (input.length > MAX_PITCH_BLOCKS) throw new PitchBlockError(`A pitch can have at most ${MAX_PITCH_BLOCKS} blocks`);
  const used = new Set<string>();
  const out: PitchBlock[] = input.map((raw, i) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new PitchBlockError(`Block ${i + 1} is not an object`);
    const b = raw as Record<string, unknown>;
    const type = String(b.type ?? '');
    const def = PITCH_BLOCK_TYPES[type];
    if (!def) {
      throw new PitchBlockError(`Block ${i + 1}: unknown type "${type}". Types: ${Object.keys(PITCH_BLOCK_TYPES).join(', ')}`);
    }
    let id = typeof b.id === 'string' ? b.id.trim().toLowerCase() : '';
    if (!BLOCK_ID_RE.test(id) || used.has(id)) {
      let n = 1;
      while (used.has(`${type}-${n}`)) n++;
      id = `${type}-${n}`;
    }
    used.add(id);
    return { id, type, ...cleanObject({ ...PITCH_COMMON_FIELDS, ...def.fields }, b) };
  });
  if (JSON.stringify(out).length > MAX_BLOCKS_BYTES) throw new PitchBlockError('The pitch is too long; split or shorten some blocks');
  return out;
}

/** Keeps only known theme keys with valid values. */
export function cleanPitchTheme(input: unknown): PitchTheme {
  const t = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out: PitchTheme = {};
  if (typeof t.accent === 'string' && ACCENT_RE.test(t.accent.trim())) out.accent = t.accent.trim().toLowerCase();
  return out;
}

/**
 * Applies a partial block change list onto saved blocks: a block whose id exists is merged
 * field by field (null removes a field), any other block is added at the end; then
 * `remove` ids are dropped and `order` (ids) moves those blocks to the front in that order.
 */
export function mergePitchBlocks(
  current: PitchBlock[],
  changes: Record<string, unknown>[] = [],
  remove: string[] = [],
  order: string[] = [],
): unknown[] {
  const blocks: Record<string, unknown>[] = current.map((b) => ({ ...b }));
  for (const change of changes) {
    const id = typeof change.id === 'string' ? change.id.trim().toLowerCase() : '';
    const at = id ? blocks.findIndex((b) => b.id === id) : -1;
    if (at < 0) {
      blocks.push(change);
      continue;
    }
    const merged: Record<string, unknown> = { ...blocks[at] };
    for (const [k, v] of Object.entries(change)) {
      if (k === 'id' || v === undefined) continue;
      if (v === null) delete merged[k];
      else merged[k] = v;
    }
    blocks[at] = merged;
  }
  const gone = new Set(remove.map((x) => String(x).toLowerCase()));
  const kept = blocks.filter((b) => !gone.has(String(b.id ?? '')));
  if (!order.length) return kept;
  const wanted = order.map((x) => String(x).toLowerCase());
  const first = wanted.map((id) => kept.find((b) => b.id === id)).filter((b): b is Record<string, unknown> => !!b);
  return [...first, ...kept.filter((b) => !first.includes(b))];
}

/** Public link part: the client name in lower-case words plus a random suffix. */
export function pitchSlug(clientName: string): string {
  const base = clientName
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  const suffix = [...randomBytes(6)].map((x) => alphabet[x % alphabet.length]).join('');
  return base ? `${base}-${suffix}` : suffix;
}

export const PITCH_SLUG_RE = /^[a-z0-9][a-z0-9-]{3,79}$/;

/** The block catalog as plain text, for the MCP guide. */
export function describePitchBlocks(): string {
  const fieldLine = (name: string, f: Field, pad: string): string[] => {
    const kind =
      f.k === 'str' ? `text ≤${f.max}`
      : f.k === 'num' ? 'number'
      : f.k === 'bool' ? 'true/false'
      : f.k === 'enum' ? f.values.map((v) => `"${v}"`).join(' | ')
      : f.k === 'href' ? 'link: "#blockId", https://…, mailto: or tel:'
      : f.k === 'strs' ? `list of texts (≤${f.items})`
      : f.k === 'rows' ? `list of rows (≤${f.rows}), each a list of ≤${f.cols} cell texts`
      : `list (≤${f.items}) of objects`;
    const lines = [`${pad}- ${name} (${kind}): ${f.hint}`];
    if (f.k === 'list') for (const [n, sub] of Object.entries(f.fields)) lines.push(...fieldLine(n, sub, `${pad}  `));
    return lines;
  };
  const out = ['Every block: id (short, lower-case, e.g. "problems"; kept stable for edits), type, and:'];
  for (const [n, f] of Object.entries(PITCH_COMMON_FIELDS)) out.push(...fieldLine(n, f, '  '));
  for (const [type, def] of Object.entries(PITCH_BLOCK_TYPES)) {
    out.push('', `type "${type}" — ${def.use}`);
    for (const [n, f] of Object.entries(def.fields)) out.push(...fieldLine(n, f, '  '));
  }
  return out.join('\n');
}
