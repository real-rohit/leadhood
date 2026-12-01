/**
 * Form formula language v2. The contract is shared/formula/SPEC.md and every case in
 * shared/formula/vectors.json; the web and app previews port this file one to one.
 * No eval. Nothing here knows a field key, form or unit name.
 */

export const FORMULA_CANNOT_CALCULATE = 'Cannot calculate yet';

export type FormulaErrorCode =
  | 'empty'
  | 'syntax'
  | 'unknown_function'
  | 'arg_count'
  | 'list_outside_aggregate'
  | 'unknown_key';

export type FormulaEval = { ok: true; value: number } | { ok: false; error?: FormulaErrorCode };

/** Unit name → family and how many of the family base unit one of it is. */
export type FormulaUnitCatalog = Record<string, { family: string; factor: number }>;

/** A formula field expanded inside repeat-group row `index`. */
export type FormulaRowScope = {
  /** Direct child keys of the group: `{k}` for one of these reads the row's slot. */
  groupKeys: string[];
  index: number;
  /** Group key and the field's own (unexpanded) key; used to order `{group.child}` refs. */
  group?: string;
  baseKey?: string;
};

export type FormulaContext = {
  row?: FormulaRowScope;
  /** Parent entry answers for `{parent.key}`; absent = "no value". */
  parent?: Record<string, unknown>;
  /** Subform field key → row payloads, for `{sub.child}`. */
  lists?: Record<string, Record<string, unknown>[]>;
  /** Repeat group key → row count, for `{group.child}` over slot keys. */
  repeats?: Record<string, number>;
  /** Field key (or `group.child`, `parent.key`) → unit list ("Kg,Gram"). */
  unitsByKey?: Record<string, string | undefined>;
  catalog?: FormulaUnitCatalog;
  /** Slot key naming for row N (server only; default `${key}_${index}`). */
  slotKey?: (key: string, index: number) => string;
};

export type FormulaRef =
  | { kind: 'key'; key: string }
  | { kind: 'list'; group: string; child: string }
  | { kind: 'parent'; key: string };

export type FormulaValidation =
  | { ok: true }
  | { ok: false; error: FormulaErrorCode; message: string; key?: string };

type Node =
  | { t: 'num'; v: number }
  | { t: 'ref'; key: string }
  | { t: 'parent'; key: string }
  | { t: 'list'; group: string; child: string }
  | { t: 'un'; op: '-' | '+' | 'not'; a: Node }
  | { t: 'bin'; op: string; a: Node; b: Node }
  | { t: 'call'; name: string; args: Node[] };

class FormulaSyntaxError extends Error {
  constructor(
    public readonly code: FormulaErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NUMERIC_TEXT_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const AGGREGATES = new Set(['SUM', 'AVG', 'MIN', 'MAX', 'COUNT']);
const ARITY: Record<string, [number, number]> = {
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
const PARENT = 'parent';

const own = (obj: object | undefined | null, key: string): boolean =>
  !!obj && Object.prototype.hasOwnProperty.call(obj, key);

/** A finite number, or a numeric string; anything else is "no value". */
export function formulaNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!NUMERIC_TEXT_RE.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

// --- parser ---

type Tok =
  | { k: 'num'; v: number }
  | { k: 'ref'; parts: string[] }
  | { k: 'id'; v: string }
  | { k: 'op'; v: string };

const OPS = ['==', '!=', '<>', '<=', '>=', '&&', '||', '+', '-', '*', '/', '%', '^', '(', ')', ',', '=', '<', '>'];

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
      if (end < 0) throw new FormulaSyntaxError('syntax', 'A "{" is not closed');
      const parts = src
        .slice(i + 1, end)
        .split('.')
        .map((part) => part.trim());
      if (parts.length > 2 || !parts.every((part) => KEY_RE.test(part))) {
        throw new FormulaSyntaxError('syntax', `"${src.slice(i, end + 1)}" is not a valid field`);
      }
      out.push({ k: 'ref', parts });
      i = end + 1;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+(\.\d+)?|\.\d+)/.exec(src.slice(i));
      if (!m) throw new FormulaSyntaxError('syntax', 'A number is not valid');
      i += m[0].length;
      if (i < src.length && /[0-9.A-Za-z_]/.test(src[i])) {
        throw new FormulaSyntaxError('syntax', 'A number is not valid');
      }
      out.push({ k: 'num', v: Number(m[0]) });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ k: 'id', v: m[0].toUpperCase() });
      i += m[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new FormulaSyntaxError('syntax', `"${c}" is not allowed`);
    out.push({ k: 'op', v: op });
    i += op.length;
  }
  return out;
}

const CMP_OPS = new Set(['=', '==', '!=', '<>', '<', '<=', '>', '>=']);

function parse(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => {
    const t = peek();
    return t?.k === 'op' && t.v === v;
  };
  const isId = (v: string) => {
    const t = peek();
    return t?.k === 'id' && t.v === v;
  };
  const take = () => (toks[p++] as { v: string }).v;
  const expect = (v: string) => {
    if (!isOp(v)) throw new FormulaSyntaxError('syntax', `"${v}" expected`);
    p += 1;
  };

  const parseOr = (): Node => {
    let a = parseAnd();
    while (isOp('||') || isId('OR')) {
      p += 1;
      a = { t: 'bin', op: 'or', a, b: parseAnd() };
    }
    return a;
  };
  const parseAnd = (): Node => {
    let a = parseCmp();
    while (isOp('&&') || isId('AND')) {
      p += 1;
      a = { t: 'bin', op: 'and', a, b: parseCmp() };
    }
    return a;
  };
  const parseCmp = (): Node => {
    const a = parseAdd();
    const t = peek();
    if (t?.k === 'op' && CMP_OPS.has(t.v)) {
      p += 1;
      const op = t.v === '==' ? '=' : t.v === '<>' ? '!=' : t.v;
      return { t: 'bin', op, a, b: parseAdd() };
    }
    return a;
  };
  const parseAdd = (): Node => {
    let a = parseMul();
    while (isOp('+') || isOp('-')) {
      const op = take();
      a = { t: 'bin', op, a, b: parseMul() };
    }
    return a;
  };
  const parseMul = (): Node => {
    let a = parseUnary();
    while (isOp('*') || isOp('/') || isOp('%')) {
      const op = take();
      a = { t: 'bin', op, a, b: parseUnary() };
    }
    return a;
  };
  const parseUnary = (): Node => {
    if (isOp('-') || isOp('+')) {
      const op = take() as '-' | '+';
      return { t: 'un', op, a: parseUnary() };
    }
    if (isId('NOT')) {
      p += 1;
      return { t: 'un', op: 'not', a: parseUnary() };
    }
    return parsePow();
  };
  const parsePow = (): Node => {
    const a = parseAtom();
    if (isOp('^')) {
      p += 1;
      return { t: 'bin', op: '^', a, b: parseUnary() };
    }
    return a;
  };
  const parseAtom = (): Node => {
    const t = peek();
    if (!t) throw new FormulaSyntaxError('syntax', 'The formula ends too early');
    if (t.k === 'num') {
      p += 1;
      return { t: 'num', v: t.v };
    }
    if (t.k === 'ref') {
      p += 1;
      if (t.parts.length === 1) return { t: 'ref', key: t.parts[0] };
      if (t.parts[0] === PARENT) return { t: 'parent', key: t.parts[1] };
      return { t: 'list', group: t.parts[0], child: t.parts[1] };
    }
    if (t.k === 'op' && t.v === '(') {
      p += 1;
      const inner = parseOr();
      expect(')');
      return inner;
    }
    if (t.k === 'id') {
      p += 1;
      if (!isOp('(')) throw new FormulaSyntaxError('syntax', `"${t.v}" is not allowed here`);
      const arity = ARITY[t.v];
      if (!arity) throw new FormulaSyntaxError('unknown_function', `Unknown function ${t.v}`);
      p += 1;
      const args: Node[] = [];
      if (!isOp(')')) {
        args.push(parseOr());
        while (isOp(',')) {
          p += 1;
          args.push(parseOr());
        }
      }
      expect(')');
      if (args.length < arity[0] || args.length > arity[1]) {
        throw new FormulaSyntaxError('arg_count', `${t.v} has the wrong number of values`);
      }
      return { t: 'call', name: t.v, args };
    }
    throw new FormulaSyntaxError('syntax', `"${t.v}" is not allowed here`);
  };

  if (!toks.length) throw new FormulaSyntaxError('empty', 'The formula is empty');
  const root = parseOr();
  if (p !== toks.length) throw new FormulaSyntaxError('syntax', 'The formula has extra text');
  checkListRefs(root, false);
  return root;
}

/** A list ref may only be a direct argument of SUM / AVG / MIN / MAX / COUNT. */
function checkListRefs(node: Node, allowed: boolean): void {
  switch (node.t) {
    case 'list':
      if (!allowed) {
        throw new FormulaSyntaxError(
          'list_outside_aggregate',
          `{${node.group}.${node.child}} can only be used inside SUM, AVG, MIN, MAX or COUNT`,
        );
      }
      return;
    case 'un':
      return checkListRefs(node.a, false);
    case 'bin':
      checkListRefs(node.a, false);
      return checkListRefs(node.b, false);
    case 'call':
      for (const arg of node.args) checkListRefs(arg, AGGREGATES.has(node.name));
      return;
    default:
      return;
  }
}

const AST_CACHE = new Map<string, Node | FormulaSyntaxError>();

function parsed(src: string): Node | FormulaSyntaxError {
  const hit = AST_CACHE.get(src);
  if (hit) return hit;
  let out: Node | FormulaSyntaxError;
  try {
    out = parse(src);
  } catch (err) {
    if (!(err instanceof FormulaSyntaxError)) throw err;
    out = err;
  }
  if (AST_CACHE.size > 500) AST_CACHE.clear();
  AST_CACHE.set(src, out);
  return out;
}

// --- units ---

const unitName = (u: unknown) => String(u ?? '').trim().toLowerCase();

function unitList(raw: string | undefined): string[] {
  return String(raw ?? '')
    .split(/[,|;]/)
    .map((u) => u.trim())
    .filter(Boolean);
}

function catalogEntry(catalog: FormulaUnitCatalog, name: string) {
  const want = unitName(name);
  for (const [k, v] of Object.entries(catalog)) {
    if (unitName(k) === want) return v;
  }
  return undefined;
}

/** Converts a value saved in the `saved` unit into the field's formula (first) unit. */
function convertUnit(
  value: number,
  units: string | undefined,
  saved: unknown,
  catalog: FormulaUnitCatalog | undefined,
): number {
  if (!catalog) return value;
  const list = unitList(units);
  const savedName = unitName(saved);
  if (list.length < 2 || !savedName) return value;
  if (!list.some((u) => unitName(u) === savedName)) return value;
  if (unitName(list[0]) === savedName) return value;
  const from = catalogEntry(catalog, savedName);
  const to = catalogEntry(catalog, list[0]);
  if (!from || !to || unitName(from.family) !== unitName(to.family)) return value;
  const fromFactor = Number(from.factor);
  const toFactor = Number(to.factor);
  if (!(fromFactor > 0) || !(toFactor > 0)) return value;
  return (value * fromFactor) / toFactor;
}

// --- evaluation ---

/** Half away from zero; see shared/formula/README.md for the exact steps. */
function roundHalfAway(x: number, decimals: number): number {
  const n = Math.max(-10, Math.min(10, Math.trunc(decimals)));
  const p = Math.pow(10, n);
  const s = Math.abs(x) * p;
  const f = Math.floor(s);
  const r = s - f >= 0.5 - 1e-9 ? f + 1 : f;
  const out = (Math.sign(x) * r) / p;
  return out === 0 ? 0 : out;
}

const SLOT_RE = /^(.+)_(\d+)$/;

function evaluate(node: Node, values: Record<string, unknown>, ctx: FormulaContext): number | null {
  const units = ctx.unitsByKey ?? {};
  const slotKey = ctx.slotKey ?? ((key: string, index: number) => `${key}_${index}`);
  const unitsOf = (...keys: string[]) => {
    for (const k of keys) if (own(units, k) && units[k]) return units[k];
    return undefined;
  };

  const readKey = (key: string): number | null => {
    const row = ctx.row;
    const inRow = !!row && row.groupKeys.includes(key);
    const actual = inRow ? slotKey(key, row.index) : key;
    if (!own(values, actual)) return null;
    const n = formulaNumber(values[actual]);
    if (n === null) return null;
    const slotBase = SLOT_RE.exec(actual)?.[1];
    const list = inRow ? unitsOf(actual, key) : unitsOf(actual, ...(slotBase ? [slotBase] : []));
    return convertUnit(n, list, values[`${actual}__unit`], ctx.catalog);
  };

  const readParent = (key: string): number | null => {
    if (!ctx.parent || !own(ctx.parent, key)) return null;
    const n = formulaNumber(ctx.parent[key]);
    if (n === null) return null;
    return convertUnit(n, unitsOf(`${PARENT}.${key}`), ctx.parent[`${key}__unit`], ctx.catalog);
  };

  /** Every non-empty row value of a list ref; null when the list is unknown. */
  const readList = (group: string, child: string): number[] | null => {
    const list = unitsOf(`${group}.${child}`, child);
    if (ctx.lists && own(ctx.lists, group)) {
      const out: number[] = [];
      for (const row of ctx.lists[group] ?? []) {
        if (!row || typeof row !== 'object') continue;
        const n = formulaNumber(row[child]);
        if (n !== null) out.push(convertUnit(n, list, row[`${child}__unit`], ctx.catalog));
      }
      return out;
    }
    if (ctx.repeats && own(ctx.repeats, group)) {
      const count = Math.max(0, Math.trunc(Number(ctx.repeats[group]) || 0));
      const out: number[] = [];
      for (let i = 1; i <= count; i++) {
        const slot = slotKey(child, i);
        if (!own(values, slot)) continue;
        const n = formulaNumber(values[slot]);
        if (n !== null) out.push(convertUnit(n, list, values[`${slot}__unit`], ctx.catalog));
      }
      return out;
    }
    return null;
  };

  const binary = (op: string, a: number, b: number): number | null => {
    switch (op) {
      case '+':
        return a + b;
      case '-':
        return a - b;
      case '*':
        return a * b;
      case '/':
        return b === 0 ? null : a / b;
      case '%':
        return b === 0 ? null : a % b;
      case '^':
        return Math.pow(a, b);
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
      case 'and':
        return a !== 0 && b !== 0 ? 1 : 0;
      case 'or':
        return a !== 0 || b !== 0 ? 1 : 0;
      default:
        return null;
    }
  };

  const ev = (n: Node): number | null => {
    switch (n.t) {
      case 'num':
        return n.v;
      case 'ref':
        return readKey(n.key);
      case 'parent':
        return readParent(n.key);
      case 'list':
        return null;
      case 'un': {
        const a = ev(n.a);
        if (a === null) return null;
        if (n.op === 'not') return a === 0 ? 1 : 0;
        return n.op === '-' ? -a : a;
      }
      case 'bin': {
        // Both sides always: a missing answer is "cannot calculate" even after a false AND.
        const a = ev(n.a);
        const b = ev(n.b);
        if (a === null || b === null) return null;
        return binary(n.op, a, b);
      }
      case 'call': {
        if (n.name === 'IF') {
          const cond = ev(n.args[0]);
          if (cond === null) return null;
          return ev(cond !== 0 ? n.args[1] : n.args[2]);
        }
        if (AGGREGATES.has(n.name)) {
          const nums: number[] = [];
          for (const arg of n.args) {
            if (arg.t === 'list') {
              const rows = readList(arg.group, arg.child);
              if (rows === null) return null;
              nums.push(...rows);
              continue;
            }
            const v = ev(arg);
            if (v === null) return null;
            nums.push(v);
          }
          if (n.name === 'COUNT') return nums.length;
          if (n.name === 'SUM') return nums.reduce((s, v) => s + v, 0);
          if (!nums.length) return null;
          if (n.name === 'AVG') return nums.reduce((s, v) => s + v, 0) / nums.length;
          return n.name === 'MIN' ? Math.min(...nums) : Math.max(...nums);
        }
        const args: number[] = [];
        for (const arg of n.args) {
          const v = ev(arg);
          if (v === null) return null;
          args.push(v);
        }
        switch (n.name) {
          case 'ROUND':
            return roundHalfAway(args[0], args[1] ?? 0);
          case 'FLOOR':
            return Math.floor(args[0]);
          case 'CEIL':
            return Math.ceil(args[0]);
          case 'ABS':
            return Math.abs(args[0]);
          default:
            return null;
        }
      }
    }
  };

  const out = ev(node);
  return out !== null && Number.isFinite(out) ? out : null;
}

/**
 * Evaluates a formula. Returns ok:false ("cannot calculate") on a bad expression, a
 * referenced answer with no value, divide-by-zero, or a non-finite result.
 */
export function evaluateFormula(
  expression: string,
  values: Record<string, unknown>,
  ctx: FormulaContext = {},
): FormulaEval {
  const src = String(expression ?? '').trim();
  if (!src) return { ok: false, error: 'empty' };
  const ast = parsed(src);
  if (ast instanceof FormulaSyntaxError) return { ok: false, error: ast.code };
  const value = evaluate(ast, values ?? {}, ctx);
  return value === null ? { ok: false } : { ok: true, value };
}

/** Every `{…}` ref in an expression, in order (works on invalid text too). */
export function extractFormulaRefs(expression: string | undefined): FormulaRef[] {
  const src = String(expression ?? '');
  const out: FormulaRef[] = [];
  const re = /\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?:\.\s*([A-Za-z_][A-Za-z0-9_]*)\s*)?\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (!m[2]) out.push({ kind: 'key', key: m[1] });
    else if (m[1] === PARENT) out.push({ kind: 'parent', key: m[2] });
    else out.push({ kind: 'list', group: m[1], child: m[2] });
  }
  return out;
}

/**
 * Builder check: the expression parses, every `{key}` is in knownKeys, every
 * `{group.child}` is in listKeys ("group.child"), and list refs sit only in aggregates.
 * `{parent.key}` is accepted for any key unless allowParent is false.
 */
export function validateFormula(
  expression: string,
  knownKeys: Iterable<string>,
  listKeys: Iterable<string> = [],
  opts: { allowParent?: boolean } = {},
): FormulaValidation {
  const src = String(expression ?? '').trim();
  if (!src) return { ok: false, error: 'empty', message: 'The formula is empty' };
  const ast = parsed(src);
  if (ast instanceof FormulaSyntaxError) {
    return { ok: false, error: ast.code, message: ast.message };
  }
  const known = new Set(knownKeys);
  const lists = new Set(listKeys);
  for (const ref of extractFormulaRefs(src)) {
    if (ref.kind === 'key' && !known.has(ref.key)) {
      return {
        ok: false,
        error: 'unknown_key',
        message: `{${ref.key}} is not a question on this form`,
        key: ref.key,
      };
    }
    if (ref.kind === 'list' && !lists.has(`${ref.group}.${ref.child}`)) {
      const key = `${ref.group}.${ref.child}`;
      return { ok: false, error: 'unknown_key', message: `{${key}} is not a list on this form`, key };
    }
    if (ref.kind === 'parent' && opts.allowParent === false) {
      const key = `${PARENT}.${ref.key}`;
      return {
        ok: false,
        error: 'unknown_key',
        message: `{${key}} works only in a form used as a subform`,
        key,
      };
    }
  }
  return { ok: true };
}

export class FormulaCycleError extends Error {
  constructor(public readonly cycle: string[]) {
    super(`Formula fields reference each other in a cycle: ${cycle.join(' → ')}`);
  }
}

/**
 * Topologically sorts formula fields so a field that reads another formula field is
 * evaluated after it, whatever the declared order. Row-scoped refs resolve to the row's
 * slot key; `{group.child}` depends on every row's `child` formula. Throws
 * FormulaCycleError when formulas depend on each other, directly or indirectly.
 */
export function orderFormulaFields<T extends { key: string; expression?: string }>(
  fields: T[],
  rowOf?: (field: T) => FormulaRowScope | undefined,
  slotKey: (key: string, index: number) => string = (key, index) => `${key}_${index}`,
): T[] {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const byListMember = new Map<string, T[]>();
  for (const f of fields) {
    const row = rowOf?.(f);
    if (!row?.group || !row.baseKey) continue;
    const id = `${row.group}.${row.baseKey}`;
    byListMember.set(id, [...(byListMember.get(id) ?? []), f]);
  }
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: T[] = [];

  const deps = (field: T): T[] => {
    const row = rowOf?.(field);
    const out: T[] = [];
    for (const ref of extractFormulaRefs(field.expression)) {
      if (ref.kind === 'key') {
        const key = row?.groupKeys.includes(ref.key) ? slotKey(ref.key, row.index) : ref.key;
        const dep = byKey.get(key);
        if (dep) out.push(dep);
      } else if (ref.kind === 'list') {
        out.push(...(byListMember.get(`${ref.group}.${ref.child}`) ?? []));
      }
    }
    return out;
  };

  const visit = (field: T, path: string[]) => {
    if (visited.has(field.key)) return;
    if (visiting.has(field.key)) throw new FormulaCycleError([...path, field.key]);
    visiting.add(field.key);
    for (const dep of deps(field)) visit(dep, [...path, field.key]);
    visiting.delete(field.key);
    visited.add(field.key);
    ordered.push(field);
  };

  for (const field of fields) visit(field, []);
  return ordered;
}
