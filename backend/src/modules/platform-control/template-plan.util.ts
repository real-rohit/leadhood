/**
 * Pure planning for platform template pushes: which fields go out, which fields the tenant changed
 * (overrides, kept on linked updates), and what a push would change. No DB, no MCP: unit-tested.
 */
import type { ResolvedTemplateArea } from './template-areas.js';

export type TemplateMode = 'copy' | 'linked';

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** Stable JSON (sorted keys) so `{a,b}` and `{b,a}` compare equal. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (isObj(v))
    return `{${Object.keys(v)
      .sort()
      .filter((k) => v[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`)
      .join(',')}}`;
  return JSON.stringify(v ?? null);
}

export const sameValue = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);

/** Only the area's template fields, without undefined values. */
export function sanitizePayload(area: Pick<ResolvedTemplateArea, 'fields'>, payload: unknown): Obj {
  if (!isObj(payload)) return {};
  const allowed = new Set(area.fields);
  return Object.fromEntries(
    Object.entries(payload).filter(([k, v]) => allowed.has(k) && v !== undefined),
  );
}

/** Fields a payload holds that the area does not know (shown to the Super Admin, never sent). */
export function unknownFields(area: Pick<ResolvedTemplateArea, 'fields'>, payload: unknown): string[] {
  if (!isObj(payload)) return [];
  const allowed = new Set(area.fields);
  return Object.keys(payload).filter((k) => !allowed.has(k));
}

/** Walk a tool result breadth-first (objects and arrays, a few levels deep). */
function* walk(data: unknown, depth = 4): Generator<Obj> {
  const queue: Array<[unknown, number]> = [[data, 0]];
  while (queue.length) {
    const [v, d] = queue.shift()!;
    if (Array.isArray(v)) {
      if (d < depth) for (const x of v) queue.push([x, d + 1]);
    } else if (isObj(v)) {
      yield v;
      if (d < depth) for (const x of Object.values(v)) queue.push([x, d + 1]);
    }
  }
}

/** The record with this id somewhere in a get / list tool result. */
export function findRecord(data: unknown, id: string): Obj | null {
  for (const o of walk(data)) if (o.id != null && String(o.id) === id) return o;
  return null;
}

/** The object in a settings tool result that holds most of the template's fields. */
export function bestObject(data: unknown, keys: string[]): Obj | null {
  let best: Obj | null = null;
  let score = 0;
  for (const o of walk(data, 3)) {
    const s = keys.filter((k) => k in o).length;
    if (s > score) {
      best = o;
      score = s;
    }
  }
  return best;
}

/** The id a create tool returned: `id` on the result or on its first nested record. */
export function extractCreatedId(data: unknown): string | null {
  if (isObj(data) && data.id != null) return String(data.id);
  for (const o of walk(data, 2)) if (o.id != null) return String(o.id);
  return null;
}

/** The current values in the org for the template's keys (missing keys stay missing). */
export function currentValues(record: Obj | null, keys: string[]): Obj {
  if (!record) return {};
  return Object.fromEntries(keys.filter((k) => k in record).map((k) => [k, record[k]]));
}

/**
 * Fields the tenant changed after the last apply: present in the org now and different from what
 * the template wrote. A field the org does not report back can not be judged and is not counted.
 */
export function detectOverrides(applied: Obj, current: Obj): string[] {
  return Object.keys(applied).filter((k) => k in current && !sameValue(applied[k], current[k]));
}

export type PushPlan = {
  op: 'create' | 'update';
  /** Arguments for the area's create / update tool (without id / confirm). */
  args: Obj;
  /** Fields the push changes in the org. */
  changes: string[];
  /** Fields kept as the tenant set them (linked update). */
  kept: string[];
};

/**
 * What one push does in one org.
 * - No earlier assignment (or its record is gone): create with the whole payload.
 * - `force` (a copy re-push, or a reset of a linked tenant): the whole payload, overrides dropped.
 * - Linked update: the new payload minus the tenant's overrides, which are kept.
 */
export function planPush(input: {
  kind: 'item' | 'settings';
  payload: Obj;
  hasTarget: boolean;
  applied?: Obj;
  current?: Obj;
  force?: boolean;
}): PushPlan {
  const { payload } = input;
  const current = input.current ?? {};
  const create = input.kind === 'item' && !input.hasTarget;
  if (create || input.force || !input.applied) {
    const changes = Object.keys(payload).filter(
      (k) => create || !(k in current) || !sameValue(payload[k], current[k]),
    );
    return { op: create ? 'create' : 'update', args: { ...payload }, changes, kept: [] };
  }
  const kept = detectOverrides(input.applied, current).filter((k) => k in payload);
  const args = Object.fromEntries(Object.entries(payload).filter(([k]) => !kept.includes(k)));
  const changes = Object.keys(args).filter(
    (k) => !sameValue(args[k], k in current ? current[k] : input.applied![k]),
  );
  return { op: 'update', args, changes, kept };
}

/** What the org holds after a push, for the next override check: kept fields keep the old applied value. */
export function nextApplied(plan: PushPlan, previous: Obj | undefined): Obj {
  const out: Obj = { ...plan.args };
  for (const k of plan.kept) if (previous && k in previous) out[k] = previous[k];
  return out;
}
