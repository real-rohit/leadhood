/**
 * Rename ops form field keys to a slug of each field's label (center_cut, not new_field_3).
 * Remaps same-form pointers, cross-form lookup keys, submissions payload + snapshot.
 *
 *   npx tsx src/scripts/rename-ops-form-keys-from-labels.ts
 *   npx tsx src/scripts/rename-ops-form-keys-from-labels.ts --execute
 *   DATABASE_URL=postgresql://... npx tsx src/scripts/rename-ops-form-keys-from-labels.ts --execute
 */
import dotenv from 'dotenv';
import postgres from 'postgres';

dotenv.config();

type ShowIf = { field?: string; op?: string; value?: unknown };
type Field = {
  cid?: string;
  key: string;
  label?: string;
  type?: string;
  showIf?: ShowIf;
  lookupSplitIf?: ShowIf;
  lookupSpawnGroupKey?: string;
  lookupSpawnNumberKey?: string;
  repeatFromField?: string;
  inheritFromKey?: string;
  lookupFillMap?: Record<string, string>;
  lookupSpawnFieldMap?: Record<string, string>;
  lookupLabelKeys?: string[];
  lookupFilterKey?: string;
  lookupSizeKeys?: string[];
  pullAnswerFromKey?: string;
  referenceFormId?: string;
  pushToSubform?: { subformKey?: string; childFieldKey?: string };
  expression?: string;
  fields?: Field[];
};

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL missing');
  process.exit(1);
}
const dbUrl: string = databaseUrl;

const execute = process.argv.includes('--execute');

function slugifyKey(label: string, fallback = 'field'): string {
  const base = String(label ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return base || fallback;
}

function walkFields(list: Field[] | undefined, visit: (f: Field) => void) {
  for (const f of list ?? []) {
    visit(f);
    if (f.fields?.length) walkFields(f.fields, visit);
  }
}

function uniqueSlug(label: string, used: Set<string>): string {
  let key = slugifyKey(label);
  if (!used.has(key)) {
    used.add(key);
    return key;
  }
  let n = 2;
  while (used.has(`${key}_${n}`)) n += 1;
  const next = `${key}_${n}`;
  used.add(next);
  return next;
}

/** oldKey → newKey for one field tree. Hindi-only labels keep the existing key. */
function mappingForFields(fields: Field[] | undefined): Map<string, string> {
  const used = new Set<string>();
  const map = new Map<string, string>();
  const ordered: Field[] = [];
  walkFields(fields, (f) => ordered.push(f));
  for (const f of ordered) {
    if (!f?.key) continue;
    const slug = slugifyKey(f.label || '', '');
    const next = slug ? uniqueSlug(f.label || f.key, used) : f.key;
    if (!slug) used.add(f.key);
    map.set(f.key, next);
  }
  return map;
}

function remapStr(value: string | undefined, map: Map<string, string>): string | undefined {
  if (!value) return value;
  return map.get(value) ?? value;
}

function remapStrList(list: string[] | undefined, map: Map<string, string>): string[] | undefined {
  if (!list) return list;
  return list.map((k) => map.get(k) ?? k);
}

function remapRecordKeys(
  rec: Record<string, string> | undefined,
  keyMap: Map<string, string>,
  valMap?: Map<string, string>,
): Record<string, string> | undefined {
  if (!rec) return rec;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(rec)) {
    out[keyMap.get(k) ?? k] = valMap ? valMap.get(v) ?? v : v;
  }
  return out;
}

function remapShowIf(showIf: ShowIf | undefined, map: Map<string, string>): ShowIf | undefined {
  if (!showIf?.field) return showIf;
  return { ...showIf, field: map.get(showIf.field) ?? showIf.field };
}

function remapExpression(expr: string | undefined, map: Map<string, string>): string | undefined {
  if (!expr) return expr;
  let out = expr;
  const keys = [...map.keys()].sort((a, b) => b.length - a.length);
  for (const old of keys) {
    const next = map.get(old);
    if (!next || next === old) continue;
    out = out.replaceAll(`{${old}}`, `{${next}}`);
  }
  return out;
}

function remapTree(
  fields: Field[] | undefined,
  selfMap: Map<string, string>,
  sourceMaps?: Map<string, Map<string, string>>,
): Field[] {
  const walk = (list: Field[] | undefined): Field[] =>
    (list ?? []).map((f) => {
      const src = f.referenceFormId ? sourceMaps?.get(f.referenceFormId) : undefined;
      return {
        ...f,
        key: selfMap.get(f.key) ?? f.key,
        showIf: remapShowIf(f.showIf, selfMap),
        lookupSplitIf: remapShowIf(f.lookupSplitIf, selfMap),
        lookupSpawnGroupKey: remapStr(f.lookupSpawnGroupKey, selfMap),
        lookupSpawnNumberKey: remapStr(f.lookupSpawnNumberKey, selfMap),
        repeatFromField: remapStr(f.repeatFromField, selfMap),
        inheritFromKey: remapStr(f.inheritFromKey, selfMap),
        lookupFillMap: remapRecordKeys(f.lookupFillMap, selfMap, src),
        lookupSpawnFieldMap: remapRecordKeys(f.lookupSpawnFieldMap, selfMap, src),
        lookupLabelKeys: remapStrList(f.lookupLabelKeys, src ?? new Map()),
        lookupFilterKey: src ? remapStr(f.lookupFilterKey, src) : f.lookupFilterKey,
        lookupSizeKeys: remapStrList(f.lookupSizeKeys, src ?? new Map()),
        pullAnswerFromKey: src ? remapStr(f.pullAnswerFromKey, src) : f.pullAnswerFromKey,
        pushToSubform: f.pushToSubform
          ? {
              subformKey: remapStr(f.pushToSubform.subformKey, selfMap),
              childFieldKey: f.pushToSubform.childFieldKey,
            }
          : f.pushToSubform,
        expression: remapExpression(f.expression, selfMap),
        fields: f.fields?.length ? walk(f.fields) : f.fields,
      };
    });
  return walk(fields);
}

function remapPayload(payload: Record<string, unknown>, map: Map<string, string>): Record<string, unknown> {
  const oldKeys = [...map.keys()].sort((a, b) => b.length - a.length);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload ?? {})) {
    let nk = k;
    if (map.has(k)) nk = map.get(k)!;
    else if (k.endsWith('__unit')) {
      const base = k.slice(0, -6);
      if (map.has(base)) nk = `${map.get(base)}__unit`;
    } else if (k.startsWith('__repeat_')) {
      const base = k.slice(9);
      if (map.has(base)) nk = `__repeat_${map.get(base)}`;
    } else {
      for (const old of oldKeys) {
        const next = map.get(old);
        if (!next) continue;
        if (k.startsWith(`${old}_`) && /^\d+$/.test(k.slice(old.length + 1))) {
          nk = `${next}${k.slice(old.length)}`;
          break;
        }
        if (k.startsWith(`${old}_`) && k.endsWith('__unit')) {
          const mid = k.slice(old.length + 1, k.length - 6);
          if (/^\d+$/.test(mid)) {
            nk = `${next}_${mid}__unit`;
            break;
          }
        }
      }
    }
    out[nk] = v;
  }
  return out;
}

function mapsEqual(a: Map<string, string>): boolean {
  for (const [k, v] of a) if (k !== v) return false;
  return true;
}

const sql = postgres(dbUrl, { max: 4 });

async function main() {
  const host = dbUrl.replace(/:[^:@/]+@/, ':****@');
  console.log(execute ? `WRITE ${host}` : `DRY-RUN ${host}`);

  const forms = await sql<{ id: string; name: string; fields: Field[] }[]>`
    SELECT id, name, fields FROM ops_forms WHERE deleted_at IS NULL ORDER BY name
  `;

  const selfMaps = new Map<string, Map<string, string>>();
  for (const form of forms) {
    selfMaps.set(form.id, mappingForFields(form.fields ?? []));
  }

  let formWrites = 0;
  for (const form of forms) {
    const selfMap = selfMaps.get(form.id)!;
    const changed = [...selfMap.entries()].filter(([a, b]) => a !== b);
    if (!changed.length) {
      console.log(`— ${form.name}: already slugged`);
      continue;
    }
    console.log(`• ${form.name} (${form.id})`);
    for (const [from, to] of changed) console.log(`    ${from} → ${to}`);
    const nextFields = remapTree(form.fields ?? [], selfMap, selfMaps);
    formWrites += 1;
    if (execute) {
      await sql`UPDATE ops_forms SET fields = ${sql.json(nextFields as never)}, updated_at = now() WHERE id = ${form.id}`;
    }
  }

  const subs = await sql<{ id: string; formId: string; payload: Record<string, unknown>; snapshot: Field[] }[]>`
    SELECT id, form_id AS "formId", payload, form_snapshot AS snapshot
    FROM ops_form_submissions
    WHERE deleted_at IS NULL
  `;

  let subWrites = 0;
  for (const sub of subs) {
    const formMap = selfMaps.get(sub.formId);
    const snapMap = mappingForFields(sub.snapshot ?? []);
    const payloadMap = snapMap.size ? snapMap : formMap ?? new Map();
    const snapChanged = !mapsEqual(snapMap);
    const nextSnap = snapChanged ? remapTree(sub.snapshot ?? [], snapMap, selfMaps) : sub.snapshot;
    const nextPayload = remapPayload(sub.payload ?? {}, payloadMap);
    const payloadChanged = JSON.stringify(nextPayload) !== JSON.stringify(sub.payload ?? {});
    if (!snapChanged && !payloadChanged) continue;
    subWrites += 1;
    if (execute) {
      await sql`
        UPDATE ops_form_submissions
        SET payload = ${sql.json(nextPayload as never)},
            form_snapshot = ${sql.json((nextSnap ?? []) as never)},
            updated_at = now()
        WHERE id = ${sub.id}
      `;
    }
  }

  console.log(
    execute
      ? `Updated ${formWrites} form(s), ${subWrites} submission(s).`
      : `Would update ${formWrites} form(s), ${subWrites} submission(s). Pass --execute to write.`,
  );
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
