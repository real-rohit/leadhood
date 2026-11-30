/**
 * Form formula language v2 — web live preview engine.
 *
 * Contract: shared/formula/SPEC.md + shared/formula/vectors.json. The server
 * engine is authoritative; this one must give the same numbers for every case.
 * Nothing here knows an industry: no field keys, form names or units are built in.
 */

export const FORMULA_CANNOT_CALCULATE = 'Cannot calculate yet';

export type FormulaEval =
  | { ok: true; value: number }
  | { ok: false; reason: string };

/** Unit name → family + factor to the family's base unit. */
export type FormulaUnitCatalog = Record<string, { family: string; factor: number }>;

/** A formula field expanded inside repeat-group row `index` (1-based). */
export type FormulaRowScope = { group: string; index: number; keys: string[] };

/** Subform rows by subform field key (each row's answers, or `{ payload }`). */
export type FormulaLists = Record<string, unknown[] | null | undefined>;
/** Row count by repeat-group key; `{g.child}` reads slots `child_1` … `child_<count>`. */
export type FormulaRepeats = Record<string, number | null | undefined>;

export type FormulaOptions = {
  /**
   * Field key → the field's unit list (`"Kg,Gram"` or `["Kg","Gram"]`). Slot keys fall back to
   * the template key; subform children may be keyed `group.child`, parent fields `parent.key`.
   */
  unitsByKey?: Record<string, string | string[] | null | undefined>;
  catalog?: FormulaUnitCatalog | null;
  row?: FormulaRowScope | null;
  /** Parent entry answers when this form is used as a subform. */
  parent?: Record<string, unknown> | null;
  lists?: FormulaLists | null;
  repeats?: FormulaRepeats | null;
};

export type FormulaRef =
  | { kind: 'key'; key: string }
  | { kind: 'list'; group: string; child: string }
  | { kind: 'parent'; key: string };

export type FormulaValidation =
  | { ok: true; refs: FormulaRef[] }
  | { ok: false; reason: string; refs: FormulaRef[] };

const NUMERIC_TEXT_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const PATH_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/;
const AGGREGATES = new Set(['SUM', 'AVG', 'MIN', 'MAX', 'COUNT']);
const FUNCTION_ARITY: Record<string, [number, number]> = {
  SUM: [1, Infinity],
  AVG: [1, Infinity],
  MIN: [1, Infinity],
  MAX: [1, Infinity],
  COUNT: [1, Infinity],
  ROUND: [1, 2],
  FLOOR: [1, 1],
  CEIL: [1, 1],
  ABS: [1, 1],
  IF: [3, 3],
};
export const FORMULA_FUNCTIONS = Object.keys(FUNCTION_ARITY);
const PARENT = 'parent';

class FormulaFail extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

function fail(reason: string): never {
  throw new FormulaFail(reason);
}

function numericValue(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!NUMERIC_TEXT_RE.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

function finite(n: number): number {
  if (!Number.isFinite(n)) fail(FORMULA_CANNOT_CALCULATE);
  return n;
}

// ───────────────────────────── Tokens ─────────────────────────────

type Tok =
  | { t: 'num'; v: number }
  | { t: 'ref'; path: string }
  | { t: 'name'; v: string }
  | { t: 'op'; v: string };

const OPS2 = ['<=', '>=', '==', '!=', '<>', '&&', '||'];
const OPS1 = '+-*/%^(),=<>';

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i += 1;
      continue;
    }
    if (c === '{') {
      const end = src.indexOf('}', i + 1);
      if (end < 0) fail('A "{" is not closed');
      const path = src.slice(i + 1, end).trim();
      if (!PATH_RE.test(path)) fail(`Galat field naam: ${path || 'empty'}`);
      out.push({ t: 'ref', path });
      i = end + 1;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      const start = i;
      while (i < src.length && /[0-9.]/.test(src[i])) i += 1;
      const text = src.slice(start, i);
      if (text === '.') fail('The formula syntax is invalid');
      const n = Number(text);
      if (!Number.isFinite(n)) fail('Galat number');
      out.push({ t: 'num', v: n });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const start = i;
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) i += 1;
      out.push({ t: 'name', v: src.slice(start, i).toUpperCase() });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (OPS2.includes(two)) {
      out.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if (OPS1.includes(c)) {
      out.push({ t: 'op', v: c });
      i += 1;
      continue;
    }
    fail('The formula syntax is invalid');
  }
  return out;
}

// ───────────────────────────── AST ─────────────────────────────

type Node =
  | { k: 'num'; v: number }
  | { k: 'ref'; path: string }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'call'; fn: string; args: Node[] };

const CMP_OPS = ['=', '==', '!=', '<>', '<', '<=', '>', '>='];

function parse(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => {
    const tk = toks[p];
    return tk?.t === 'op' && tk.v === v;
  };
  const isName = (v: string) => {
    const tk = toks[p];
    return tk?.t === 'name' && tk.v === v;
  };
  const opText = () => (toks[p] as { v: string }).v;

  const parseOr = (): Node => {
    let a = parseAnd();
    while (isOp('||') || isName('OR')) {
      p += 1;
      a = { k: 'bin', op: 'OR', a, b: parseAnd() };
    }
    return a;
  };
  const parseAnd = (): Node => {
    let a = parseCmp();
    while (isOp('&&') || isName('AND')) {
      p += 1;
      a = { k: 'bin', op: 'AND', a, b: parseCmp() };
    }
    return a;
  };
  const parseCmp = (): Node => {
    const a = parseAdd();
    const tk = peek();
    if (tk?.t === 'op' && CMP_OPS.includes(tk.v)) {
      p += 1;
      const op = tk.v === '==' ? '=' : tk.v === '<>' ? '!=' : tk.v;
      return { k: 'bin', op, a, b: parseAdd() };
    }
    return a;
  };
  const parseAdd = (): Node => {
    let a = parseMul();
    while (isOp('+') || isOp('-')) {
      const op = opText();
      p += 1;
      a = { k: 'bin', op, a, b: parseMul() };
    }
    return a;
  };
  const parseMul = (): Node => {
    let a = parseUnary();
    while (isOp('*') || isOp('/') || isOp('%')) {
      const op = opText();
      p += 1;
      a = { k: 'bin', op, a, b: parseUnary() };
    }
    return a;
  };
  const parseUnary = (): Node => {
    if (isOp('-') || isOp('+')) {
      const op = opText();
      p += 1;
      return { k: 'un', op, a: parseUnary() };
    }
    if (isName('NOT')) {
      p += 1;
      return { k: 'un', op: 'NOT', a: parseUnary() };
    }
    return parsePow();
  };
  const parsePow = (): Node => {
    const a = parseAtom();
    if (isOp('^')) {
      p += 1;
      return { k: 'bin', op: '^', a, b: parseUnary() };
    }
    return a;
  };
  const parseAtom = (): Node => {
    const tk = peek();
    if (!tk) fail('The formula ends too early');
    if (tk.t === 'num') {
      p += 1;
      return { k: 'num', v: tk.v };
    }
    if (tk.t === 'ref') {
      p += 1;
      return { k: 'ref', path: tk.path };
    }
    if (tk.t === 'op' && tk.v === '(') {
      p += 1;
      const inner = parseOr();
      if (!isOp(')')) fail('A closing ")" is missing');
      p += 1;
      return inner;
    }
    if (tk.t === 'name') {
      const fn = tk.v;
      p += 1;
      if (!isOp('(')) fail('The formula syntax is invalid');
      const arity = FUNCTION_ARITY[fn];
      if (!arity) fail(`Unknown function ${fn}`);
      p += 1;
      const args: Node[] = [];
      if (!isOp(')')) {
        args.push(parseOr());
        while (isOp(',')) {
          p += 1;
          args.push(parseOr());
        }
      }
      if (!isOp(')')) fail('A closing ")" is missing');
      p += 1;
      if (args.length < arity[0] || args.length > arity[1]) {
        fail(
          arity[0] === arity[1]
            ? `${fn} needs ${arity[0]} value(s)`
            : arity[1] === Infinity
              ? `${fn} needs at least ${arity[0]} value(s)`
              : `${fn} needs ${arity[0]}–${arity[1]} values`,
        );
      }
      return { k: 'call', fn, args };
    }
    return fail('The formula syntax is invalid');
  };

  const root = parseOr();
  if (p !== toks.length) fail('The formula syntax is invalid');
  walkRefs(root, (ref, inAgg) => {
    if (ref.kind === 'list' && !inAgg) fail(listOutsideAggregate(ref));
  });
  return root;
}

function refOf(path: string): FormulaRef {
  const dot = path.indexOf('.');
  if (dot < 0) return { kind: 'key', key: path };
  const head = path.slice(0, dot);
  const tail = path.slice(dot + 1);
  if (head === PARENT) return { kind: 'parent', key: tail };
  return { kind: 'list', group: head, child: tail };
}

function walkRefs(
  node: Node,
  visit: (ref: FormulaRef, inAggregate: boolean) => void,
  inAgg = false,
) {
  switch (node.k) {
    case 'ref':
      visit(refOf(node.path), inAgg);
      return;
    case 'un':
      walkRefs(node.a, visit);
      return;
    case 'bin':
      walkRefs(node.a, visit);
      walkRefs(node.b, visit);
      return;
    case 'call':
      // Only a list ref placed directly as an aggregate argument is allowed.
      for (const arg of node.args) walkRefs(arg, visit, AGGREGATES.has(node.fn) && arg.k === 'ref');
      return;
    default:
      return;
  }
}

function listOutsideAggregate(ref: FormulaRef): string {
  const path = ref.kind === 'list' ? `${ref.group}.${ref.child}` : '';
  return `{${path}} works only inside SUM, AVG, MIN, MAX or COUNT`;
}

const parseCache = new Map<string, { node?: Node; error?: string }>();

function parseCached(src: string): Node {
  let hit = parseCache.get(src);
  if (!hit) {
    try {
      hit = { node: parse(src) };
    } catch (err) {
      hit = { error: err instanceof FormulaFail ? err.reason : FORMULA_CANNOT_CALCULATE };
    }
    if (parseCache.size > 500) parseCache.clear();
    parseCache.set(src, hit);
  }
  if (hit.error !== undefined) fail(hit.error);
  return hit.node as Node;
}

// ───────────────────────────── Units ─────────────────────────────

function unitList(raw: string | string[] | null | undefined): string[] {
  if (!raw) return [];
  const parts = Array.isArray(raw) ? raw : String(raw).split(/[,|;]/);
  return parts.map((s) => String(s).trim()).filter(Boolean);
}

function catalogEntry(catalog: FormulaUnitCatalog, name: string) {
  if (Object.prototype.hasOwnProperty.call(catalog, name)) return catalog[name];
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(catalog)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

/** Template key of a slot key (`length_2` → `length`), or null. */
function templateOf(key: string): string | null {
  const m = key.match(/^(.*)_(\d+)$/);
  return m ? m[1] : null;
}

function unitsFor(opts: FormulaOptions, ...candidates: Array<string | null | undefined>): string[] {
  const map = opts.unitsByKey;
  if (!map) return [];
  for (const key of candidates) {
    if (key && Object.prototype.hasOwnProperty.call(map, key)) return unitList(map[key]);
  }
  return [];
}

function convertUnit(n: number, opts: FormulaOptions, units: string[], saved: unknown): number {
  const catalog = opts.catalog;
  if (!catalog || !units.length) return n;
  const formulaUnit = units[0];
  if (typeof saved !== 'string' || !saved.trim()) return n;
  const chosen = saved.trim();
  const lower = chosen.toLowerCase();
  if (lower === formulaUnit.toLowerCase()) return n;
  if (!units.some((u) => u.toLowerCase() === lower)) return n;
  const from = catalogEntry(catalog, chosen);
  const to = catalogEntry(catalog, formulaUnit);
  if (!from || !to || from.family !== to.family) return n;
  const ff = Number(from.factor);
  const tf = Number(to.factor);
  if (!Number.isFinite(ff) || !Number.isFinite(tf) || tf === 0) return n;
  return (n * ff) / tf;
}

/** Org unit list (GET /operations/forms/stock/units) → engine catalog. Label, code and aliases all map. */
export function buildUnitCatalog(
  units: Array<{ code?: string; label?: string; family?: string; factor?: string | number; aliases?: string[] }> | null | undefined,
): FormulaUnitCatalog {
  const out: FormulaUnitCatalog = {};
  for (const u of units ?? []) {
    const factor = Number(u.factor);
    if (!u.family || !Number.isFinite(factor) || factor <= 0) continue;
    for (const name of [u.label, u.code, ...(u.aliases ?? [])]) {
      const n = String(name ?? '').trim();
      if (n && !(n in out)) out[n] = { family: u.family, factor };
    }
  }
  return out;
}

// ───────────────────────────── Lists ─────────────────────────────

function subformRowPayload(item: unknown): Record<string, unknown> | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const rec = item as Record<string, unknown>;
  if (rec.payload && typeof rec.payload === 'object' && !Array.isArray(rec.payload)) {
    return rec.payload as Record<string, unknown>;
  }
  return rec;
}

function listNumbers(
  group: string,
  child: string,
  values: Record<string, unknown>,
  opts: FormulaOptions,
): number[] {
  const out: number[] = [];
  const rows = opts.lists?.[group];
  if (Array.isArray(rows)) {
    const units = unitsFor(opts, `${group}.${child}`, child);
    for (const item of rows) {
      const row = subformRowPayload(item);
      if (!row) continue;
      const n = numericValue(row[child]);
      if (n === null) continue;
      out.push(convertUnit(n, opts, units, row[`${child}__unit`]));
    }
    return out;
  }
  const count = opts.repeats?.[group];
  if (typeof count !== 'number' || !Number.isFinite(count)) {
    return fail(`{${group}.${child}} was not found in any repeat section`);
  }
  for (let slot = 1; slot <= Math.floor(count); slot++) {
    const key = `${child}_${slot}`;
    const n = numericValue(values[key]);
    if (n === null) continue;
    out.push(convertUnit(n, opts, unitsFor(opts, key, child), values[`${key}__unit`]));
  }
  return out;
}

// ───────────────────────────── Evaluate ─────────────────────────────

function roundHalfAway(x: number, digits: number): number {
  const sign = x < 0 ? -1 : 1;
  const abs = Math.abs(x);
  const s = String(abs);
  if (s.includes('e')) {
    const f = Math.pow(10, digits);
    return (sign * Math.round(abs * f)) / f;
  }
  const shifted = Math.round(Number(`${s}e${digits}`));
  return sign * Number(`${shifted}e${-digits}`);
}

/** The values key a `{key}` ref reads in the given scope. */
export function resolveFormulaKey(key: string, row?: FormulaRowScope | null): string {
  if (row && row.keys.includes(key)) return `${key}_${row.index}`;
  return key;
}

function evalNode(node: Node, values: Record<string, unknown>, opts: FormulaOptions): number {
  switch (node.k) {
    case 'num':
      return node.v;
    case 'ref': {
      const ref = refOf(node.path);
      if (ref.kind === 'list') return fail(listOutsideAggregate(ref));
      if (ref.kind === 'parent') {
        const n = numericValue(opts.parent?.[ref.key]);
        if (n === null) fail(`{parent.${ref.key}} is not a number`);
        const units = unitsFor(opts, `${PARENT}.${ref.key}`);
        return finite(convertUnit(n, opts, units, opts.parent?.[`${ref.key}__unit`]));
      }
      const key = resolveFormulaKey(ref.key, opts.row);
      if (!Object.prototype.hasOwnProperty.call(values, key)) {
        fail(`{${ref.key}} is not a question on this form`);
      }
      const n = numericValue(values[key]);
      if (n === null) fail(`{${ref.key}} me number daalo`);
      const units = unitsFor(opts, key, key === ref.key ? templateOf(key) : ref.key);
      return finite(convertUnit(n, opts, units, values[`${key}__unit`]));
    }
    case 'un': {
      const a = evalNode(node.a, values, opts);
      if (node.op === '-') return -a;
      if (node.op === 'NOT') return a === 0 ? 1 : 0;
      return a;
    }
    case 'bin': {
      const a = evalNode(node.a, values, opts);
      const b = evalNode(node.b, values, opts);
      switch (node.op) {
        case '+':
          return finite(a + b);
        case '-':
          return finite(a - b);
        case '*':
          return finite(a * b);
        case '/':
          if (b === 0) fail('Cannot divide by 0');
          return finite(a / b);
        case '%':
          if (b === 0) fail('Cannot divide by 0');
          return finite(a % b);
        case '^':
          return finite(Math.pow(a, b));
        case '=':
          return a === b ? 1 : 0;
        case '!=':
          return a !== b ? 1 : 0;
        case '<':
          return a < b ? 1 : 0;
        case '<=':
          return a <= b ? 1 : 0;
        case '>':
          return a > b ? 1 : 0;
        case '>=':
          return a >= b ? 1 : 0;
        case 'AND':
          return a !== 0 && b !== 0 ? 1 : 0;
        case 'OR':
          return a !== 0 || b !== 0 ? 1 : 0;
        default:
          return fail('The formula syntax is invalid');
      }
    }
    case 'call': {
      const { fn, args } = node;
      if (fn === 'IF') {
        const cond = evalNode(args[0], values, opts);
        return evalNode(cond !== 0 ? args[1] : args[2], values, opts);
      }
      if (AGGREGATES.has(fn)) {
        const nums: number[] = [];
        for (const arg of args) {
          if (arg.k === 'ref') {
            const ref = refOf(arg.path);
            if (ref.kind === 'list') {
              nums.push(...listNumbers(ref.group, ref.child, values, opts));
              continue;
            }
          }
          nums.push(evalNode(arg, values, opts));
        }
        if (fn === 'COUNT') return nums.length;
        if (fn === 'SUM') return finite(nums.reduce((s, n) => s + n, 0));
        if (!nums.length) fail(FORMULA_CANNOT_CALCULATE);
        if (fn === 'AVG') return finite(nums.reduce((s, n) => s + n, 0) / nums.length);
        if (fn === 'MIN') return Math.min(...nums);
        return Math.max(...nums);
      }
      const x = evalNode(args[0], values, opts);
      if (fn === 'ABS') return Math.abs(x);
      if (fn === 'FLOOR') return Math.floor(x);
      if (fn === 'CEIL') return Math.ceil(x);
      if (fn === 'ROUND') {
        const d = args.length > 1 ? evalNode(args[1], values, opts) : 0;
        const digits = Math.max(-10, Math.min(10, Math.trunc(d)));
        return finite(roundHalfAway(x, digits));
      }
      return fail(`Unknown function ${fn}`);
    }
    default:
      return fail('The formula syntax is invalid');
  }
}

/** Safe formula evaluation over `{fieldKey}` refs. No eval. */
export function evaluateFormula(
  expression: string,
  values: Record<string, unknown>,
  opts: FormulaOptions = {},
): FormulaEval {
  const src = String(expression ?? '').trim();
  if (!src) return { ok: false, reason: 'The formula is empty' };
  try {
    const node = parseCached(src);
    const value = evalNode(node, values ?? {}, opts ?? {});
    if (!Number.isFinite(value)) fail(FORMULA_CANNOT_CALCULATE);
    return { ok: true, value: Object.is(value, -0) ? 0 : value };
  } catch (err) {
    if (err instanceof FormulaFail) return { ok: false, reason: err.reason };
    return { ok: false, reason: FORMULA_CANNOT_CALCULATE };
  }
}

// ───────────────────────────── Refs & validation ─────────────────────────────

function dedupeRefs(refs: FormulaRef[]): FormulaRef[] {
  const seen = new Set<string>();
  return refs.filter((r) => {
    const id = r.kind === 'list' ? `l:${r.group}.${r.child}` : `${r.kind}:${r.key}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Every `{…}` ref in the expression, in order, without parsing the rest. */
export function extractFormulaRefs(expression: string): FormulaRef[] {
  const refs: FormulaRef[] = [];
  const re = /\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)\s*\}/g;
  let m: RegExpExecArray | null;
  const src = String(expression ?? '');
  while ((m = re.exec(src))) refs.push(refOf(m[1]));
  return dedupeRefs(refs);
}

/** Plain `{key}` refs (not list or parent refs). */
export function extractFormulaKeys(expression: string): string[] {
  return extractFormulaRefs(expression)
    .filter((r): r is { kind: 'key'; key: string } => r.kind === 'key')
    .map((r) => r.key);
}

/**
 * Checks an expression for the form builder. `knownKeys`: answer keys a `{key}`
 * may name. `listKeys`: allowed `group.child` paths; `group.*` allows any child
 * of that group (e.g. a subform whose child fields are not loaded).
 * `{parent.key}` is always accepted (the parent is only known at fill time).
 */
export function validateFormula(
  expression: string,
  knownKeys: Iterable<string>,
  listKeys: Iterable<string> = [],
): FormulaValidation {
  const src = String(expression ?? '').trim();
  if (!src) return { ok: false, reason: 'The formula is empty', refs: [] };
  let node: Node;
  try {
    node = parseCached(src);
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof FormulaFail ? err.reason : FORMULA_CANNOT_CALCULATE,
      refs: extractFormulaRefs(src),
    };
  }
  const known = new Set(knownKeys);
  const lists = new Set(listKeys);
  const refs: FormulaRef[] = [];
  let reason: string | null = null;
  walkRefs(node, (ref, inAgg) => {
    refs.push(ref);
    if (reason) return;
    if (ref.kind === 'key') {
      if (!known.has(ref.key)) reason = `{${ref.key}} is not a question on this form`;
    } else if (ref.kind === 'list') {
      if (!inAgg) reason = listOutsideAggregate(ref);
      else if (!lists.has(`${ref.group}.${ref.child}`) && !lists.has(`${ref.group}.*`)) {
        reason = `{${ref.group}.${ref.child}} was not found in any repeat section`;
      }
    }
  });
  const unique = dedupeRefs(refs);
  return reason ? { ok: false, reason, refs: unique } : { ok: true, refs: unique };
}

// ───────────────────────────── Labels ─────────────────────────────

export function replaceFormulaKeysWithLabels(
  text: string,
  labelByKey: Map<string, string> | Record<string, string>,
): string {
  const lookup =
    labelByKey instanceof Map
      ? (key: string) => labelByKey.get(key)
      : (key: string) => labelByKey[key];
  return String(text ?? '').replace(
    /\{([A-Za-z_][A-Za-z0-9_]*)(?:\.([A-Za-z_][A-Za-z0-9_]*))?\}/g,
    (whole, a: string, b?: string) => {
      if (!b) return lookup(a)?.trim() || a;
      const full = lookup(`${a}.${b}`)?.trim();
      if (full) return full;
      if (a === PARENT) return whole;
      const g = lookup(a)?.trim();
      const c = lookup(b)?.trim();
      return g || c ? `${g || a} › ${c || b}` : whole;
    },
  );
}

// ───────────────────────────── Ordering ─────────────────────────────

export class FormulaCycleError extends Error {
  constructor(public readonly cycle: string[]) {
    super(`Formula fields reference each other in a cycle: ${cycle.join(' → ')}`);
  }
}

/**
 * Sorts formula fields so each runs after the formulas it reads. Row-scoped
 * refs resolve to the row's slot key; a list ref `{g.c}` depends on every
 * `c_N` formula. Throws FormulaCycleError on a cycle.
 */
export function orderFormulaFields<
  T extends { key: string; expression?: string; row?: FormulaRowScope | null },
>(fields: T[]): T[] {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: T[] = [];

  const depsOf = (field: T): T[] => {
    const out: T[] = [];
    for (const ref of extractFormulaRefs(field.expression ?? '')) {
      if (ref.kind === 'key') {
        const dep = byKey.get(resolveFormulaKey(ref.key, field.row));
        if (dep) out.push(dep);
      } else if (ref.kind === 'list') {
        for (const f of fields) {
          if (templateOf(f.key) === ref.child) out.push(f);
        }
      }
    }
    return out;
  };

  const visit = (field: T, path: string[]) => {
    if (visited.has(field.key)) return;
    if (visiting.has(field.key)) throw new FormulaCycleError([...path, field.key]);
    visiting.add(field.key);
    for (const dep of depsOf(field)) visit(dep, [...path, field.key]);
    visiting.delete(field.key);
    visited.add(field.key);
    ordered.push(field);
  };

  for (const field of fields) visit(field, []);
  return ordered;
}
