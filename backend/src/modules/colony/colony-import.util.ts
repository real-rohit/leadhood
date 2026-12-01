import { normalizePhoneNumber } from '../leads/utils/phone.util.js';
import type { ColonyRole } from '../../core/database/schema/colony.js';

/**
 * Colony Excel / CSV import: one sheet, one row per person (or per flat with no person yet).
 * Headers are matched loosely (Tower / Block / Wing, Flat / Unit, Name, Phone / Mobile, Role…),
 * so the colony's own sheet usually works as it is.
 */

export type ImportUnit = {
  code: string;
  tower: string | null;
  flatNo: string;
  unitType: string | null;
  areaSqft: number | null;
  openingDue: number | null;
};
export type ImportContact = {
  row: number;
  name: string;
  phone: string;
  roles: ColonyRole[];
  trade: string | null;
  unitCode: string | null;
};
export type ImportPlan = {
  units: ImportUnit[];
  contacts: ImportContact[];
  errors: { row: number; message: string }[];
  headers: Record<string, string>;
};

const FIELDS: Record<string, string[]> = {
  tower: ['tower', 'block', 'wing', 'building', 'phase'],
  flat: [
    'flat',
    'flat no',
    'flat number',
    'flatno',
    'unit',
    'unit no',
    'house',
    'house no',
    'apartment',
    'plot',
  ],
  unitType: ['flat type', 'unit type', 'type', 'bhk', 'category'],
  area: [
    'area',
    'sq ft',
    'sqft',
    'area sq ft',
    'carpet area',
    'super area',
    'area sqft',
  ],
  openingDue: [
    'opening due',
    'due',
    'dues',
    'balance',
    'outstanding',
    'opening balance',
    'pending',
    'arrears',
  ],
  name: [
    'name',
    'resident',
    'resident name',
    'owner name',
    'member',
    'member name',
    'person',
    'full name',
  ],
  phone: [
    'phone',
    'mobile',
    'whatsapp',
    'contact',
    'number',
    'mobile no',
    'phone no',
    'mobile number',
    'whatsapp number',
  ],
  role: [
    'role',
    'designation',
    'relation',
    'occupancy',
    'owner tenant',
    'post',
    'position',
  ],
  trade: ['trade', 'service', 'work', 'skill', 'job'],
};

const clean = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number'
    ? String(v)
    : ''.replace(/\s+/g, ' ').trim();
const headerKey = (v: string) =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function matchHeader(cell: string): string | null {
  const h = headerKey(cell);
  if (!h) return null;
  // Exact first, then "starts with" (e.g. "Mobile No. (WhatsApp)").
  for (const [field, names] of Object.entries(FIELDS))
    if (names.includes(h)) return field;
  for (const [field, names] of Object.entries(FIELDS))
    if (names.some((n) => h.startsWith(`${n} `))) return field;
  return null;
}

/** Normalized flat code: "a - 204" → "A-204"; "B204" stays "B204". */
export function unitCode(tower: string | null, flat: string): string {
  const f = clean(flat)
    .toUpperCase()
    .replace(/\s*[-/]\s*/g, '-')
    .replace(/\s+/g, '-');
  const t = tower
    ? clean(tower)
        .toUpperCase()
        .replace(/^(TOWER|BLOCK|WING)\s*/, '')
        .replace(/\s+/g, '-')
    : '';
  if (!t || f.startsWith(`${t}-`)) return f;
  return `${t}-${f}`;
}

/** Split "B-204" in a flat column (no tower column) into tower B, flat 204. */
function splitFlat(flat: string): { tower: string | null; flatNo: string } {
  const m = /^([A-Za-z]{1,3})\s*[-/ ]\s*(\w+)$/.exec(clean(flat));
  return m
    ? { tower: m[1].toUpperCase(), flatNo: m[2].toUpperCase() }
    : { tower: null, flatNo: clean(flat).toUpperCase() };
}

const TRADES = [
  'plumber',
  'electrician',
  'carpenter',
  'painter',
  'lift',
  'gardener',
  'housekeeping',
  'cleaner',
  'sweeper',
  'guard',
  'security',
  'pest control',
  'mason',
  'driver',
];

/** Role words in English / Hinglish → roles (+ trade for vendors and staff). */
export function parseRoles(
  raw: string,
  hasFlat: boolean,
): { roles: ColonyRole[]; trade: string | null } {
  const text = clean(raw).toLowerCase();
  const roles = new Set<ColonyRole>();
  let trade: string | null = null;
  for (const part of text
    .split(/[,/&+;|]|\band\b/)
    .map((p) => p.trim())
    .filter(Boolean)) {
    if (/tenant|kirayedar|kiraye|rent/.test(part)) roles.add('resident_tenant');
    else if (/owner|malik|resident|member/.test(part))
      roles.add('resident_owner');
    if (/secretary|sachiv/.test(part)) roles.add('secretary');
    if (/president|adhyaksh|chairman/.test(part)) roles.add('president');
    if (/treasurer|koshadhyaksh|accountant/.test(part)) roles.add('treasurer');
    if (/collector|vasooli|wasooli/.test(part)) roles.add('collector');
    if (
      /staff|guard|security|chowkidar|watchman|housekeeping|cleaner|sweeper|maintenance|supervisor|manager/.test(
        part,
      )
    )
      roles.add('staff');
    const t = TRADES.find((x) => part.includes(x));
    if (
      /vendor|contractor|amc/.test(part) ||
      (t &&
        !['guard', 'security', 'housekeeping', 'cleaner', 'sweeper'].includes(
          t,
        ))
    )
      roles.add('vendor');
    if (t && !trade) trade = t;
  }
  if (!roles.size && hasFlat) roles.add('resident_owner');
  return { roles: [...roles], trade };
}

const num = (v: string): number | null => {
  const raw = clean(v)
    .replace(/[₹,\s]/g, '')
    .replace(/^rs\.?/i, '');
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

/** Rows (first sheet) → units and contacts to import, with row-level errors. */
export function planColonyImport(rows: string[][]): ImportPlan {
  const errors: ImportPlan['errors'] = [];
  let headerRow = -1;
  let cols: Record<string, number> = {};
  for (let r = 0; r < Math.min(rows.length, 6); r++) {
    const found: Record<string, number> = {};
    rows[r].forEach((cell, i) => {
      const f = matchHeader(String(cell ?? ''));
      if (f && found[f] === undefined) found[f] = i;
    });
    if (
      Object.keys(found).length >= 2 &&
      (found.flat !== undefined || found.phone !== undefined)
    ) {
      headerRow = r;
      cols = found;
      break;
    }
  }
  if (headerRow < 0) {
    return {
      units: [],
      contacts: [],
      errors: [
        {
          row: 1,
          message:
            'No header row found. Add a header with at least Flat (or Phone) and Name.',
        },
      ],
      headers: {},
    };
  }
  const headers = Object.fromEntries(
    Object.entries(cols).map(([f, i]) => [f, clean(rows[headerRow][i])]),
  );
  const get = (row: string[], f: string) =>
    cols[f] === undefined ? '' : clean(row[cols[f]]);

  const units = new Map<string, ImportUnit>();
  const contacts: ImportContact[] = [];
  const seen = new Set<string>();
  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const line = r + 1;
    if (!row.some((c) => clean(c))) continue;
    const flatRaw = get(row, 'flat');
    let code: string | null = null;
    if (flatRaw) {
      const towerCol = get(row, 'tower') || null;
      const split = towerCol
        ? { tower: towerCol.toUpperCase(), flatNo: flatRaw.toUpperCase() }
        : splitFlat(flatRaw);
      code = unitCode(split.tower, split.flatNo);
      const prev = units.get(code);
      const area = num(get(row, 'area'));
      const due = num(get(row, 'openingDue'));
      units.set(code, {
        code,
        tower: split.tower,
        flatNo: split.flatNo,
        unitType: get(row, 'unitType') || prev?.unitType || null,
        areaSqft: area ?? prev?.areaSqft ?? null,
        openingDue: due ?? prev?.openingDue ?? null,
      });
    }
    const name = get(row, 'name');
    const phoneRaw = get(row, 'phone');
    if (!name && !phoneRaw) continue; // a flat with nobody yet
    const phone = normalizePhoneNumber(phoneRaw);
    if (phone.length < 10) {
      errors.push({
        row: line,
        message: `Phone "${phoneRaw || '(empty)'}" is not a valid number`,
      });
      continue;
    }
    const { roles, trade } = parseRoles(get(row, 'role'), Boolean(code));
    const tradeCol = get(row, 'trade').toLowerCase() || null;
    if (!roles.length) {
      errors.push({
        row: line,
        message:
          'No flat and no role: add a flat, or a role such as secretary, staff or plumber',
      });
      continue;
    }
    if (tradeCol && !roles.includes('vendor') && !roles.includes('staff'))
      roles.push('vendor');
    const key = `${phone}|${code ?? ''}`;
    if (seen.has(key)) {
      const prev = contacts.find(
        (c) => `${c.phone}|${c.unitCode ?? ''}` === key,
      )!;
      prev.roles = [...new Set([...prev.roles, ...roles])];
      continue;
    }
    seen.add(key);
    contacts.push({
      row: line,
      name: name || `Contact ${phone.slice(-4)}`,
      phone,
      roles,
      trade: tradeCol || trade,
      unitCode: code,
    });
  }
  return { units: [...units.values()], contacts, errors, headers };
}
