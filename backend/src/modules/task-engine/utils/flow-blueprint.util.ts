/**
 * Flow blueprint: a whole business flow (forms + chains) in one JSON, with items
 * pointing at each other by refs/keys instead of ids. The same shape as a
 * starter, so a starter can be read out, changed by the owner's AI and applied.
 * `checkBlueprint` is pure: every reference is checked before anything is made.
 */
import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { PROCESS_END, PROCESS_STOP } from '../../../core/database/schema/task_engine.js';
import type {
  StarterChain,
  StarterStep,
  StarterTemplate,
} from '../seeds/order-to-dispatch.starter.js';
import { normalizeGate, normalizeVerify } from './gate.util.js';

/** A blueprint step may also set people, deadline, proof and branching rules. */
export interface BlueprintStep extends Omit<StarterStep, 'next'> {
  next?: string;
  nextRules?: { when: { field?: string; op?: string; value?: unknown } | null; go: string }[];
  assigneeMode?: 'anyone' | 'load' | 'fixed';
  assigneeUserIds?: string[];
  slaHours?: number | null;
  proof?: 'form' | 'photo' | 'none';
}
export interface BlueprintChain extends Omit<StarterChain, 'steps'> {
  steps: BlueprintStep[];
}
export interface FlowBlueprint extends Omit<StarterTemplate, 'chains' | 'key'> {
  key?: string;
  chains: BlueprintChain[];
}

export interface BlueprintProblem {
  where: string;
  problem: string;
  fix: string;
}

const FIELD_TYPES = new Set([
  'text', 'number', 'integer', 'phone', 'boolean', 'date', 'datetime', 'select',
  'multiselect', 'textarea', 'lookup', 'subform', 'group', 'heading', 'description',
  'divider', 'assignee', 'file', 'formula', 'grid', 'autonumber', 'rollup',
]);
const KINDS = new Set(['form', 'vendor', 'lead', 'stock_item']);
const KEY = /^[a-z][a-z0-9_]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function flat(fields: OpsFieldDefinition[]): OpsFieldDefinition[] {
  return fields.flatMap((f) => [f, ...(f.type === 'group' && f.fields ? flat(f.fields) : [])]);
}

/** Every problem in the blueprint; [] = ready to apply. Existing form ids (uuid) are checked by the caller. */
export function checkBlueprint(bp: FlowBlueprint): BlueprintProblem[] {
  const out: BlueprintProblem[] = [];
  const add = (where: string, problem: string, fix: string) => out.push({ where, problem, fix });
  if (!bp || typeof bp !== 'object') {
    add('blueprint', 'Blueprint is empty', 'Send { name, forms: [...], chains: [...] }');
    return out;
  }
  if (!String(bp.name ?? '').trim()) add('blueprint', 'No name', 'Give the flow a name');
  const forms = Array.isArray(bp.forms) ? bp.forms : [];
  const chains = Array.isArray(bp.chains) ? bp.chains : [];
  if (!forms.length) add('blueprint', 'No forms', 'Add at least one form');

  const formByRef = new Map<string, OpsFieldDefinition[]>();
  for (const f of forms) {
    const w = `form ${f?.name ?? f?.ref ?? '?'}`;
    if (!f?.ref?.startsWith('@')) add(w, `ref "${f?.ref}" must start with @`, 'Use a ref like "@order"');
    else if (formByRef.has(f.ref)) add(w, `ref ${f.ref} is used twice`, 'Give each form its own ref');
    if (!String(f?.name ?? '').trim()) add(w, 'Form has no name', 'Add a name');
    formByRef.set(f?.ref, flat(Array.isArray(f?.fields) ? f.fields : []));
  }
  const keysOf = (ref: string) => new Set((formByRef.get(ref) ?? []).map((x) => x.key));
  const formRefOk = (ref: string | undefined) => !!ref && (formByRef.has(ref) || UUID.test(ref));

  for (const f of forms) {
    const fields = formByRef.get(f.ref) ?? [];
    const seen = new Set<string>();
    for (const x of fields) {
      const w = `form ${f.name} → field ${x?.key ?? '?'}`;
      if (!x?.key || !KEY.test(x.key)) add(w, `Key "${x?.key}" is not valid`, 'Use lower_case letters, digits and _');
      else if (seen.has(x.key)) add(w, 'Key is used twice in this form', 'Give each field its own key');
      seen.add(x?.key);
      if (!FIELD_TYPES.has(x?.type)) add(w, `Unknown type "${x?.type}"`, `Use one of: ${[...FIELD_TYPES].join(', ')}`);
      if ((x.type === 'select' || x.type === 'multiselect') && !(x.options?.length))
        add(w, 'Choice field has no options', 'Add options');
      if (x.type === 'lookup') {
        const kind = x.referenceKind ?? 'form';
        if (!KINDS.has(kind)) add(w, `Unknown referenceKind "${kind}"`, 'Use form, vendor, lead or stock_item');
        if (kind === 'form' && !formRefOk(x.referenceFormId))
          add(w, `Lookup points at "${x.referenceFormId}", which is not a form here`, 'Use a form ref from this blueprint (e.g. "@order") or an existing form id');
      }
      if (x.type === 'rollup') {
        const r = x.rollup;
        if (!r || !formRefOk(r.formId)) add(w, 'Rollup has no source form', 'Set rollup.formId to a form ref');
        else if (formByRef.has(r.formId)) {
          const src = formByRef.get(r.formId)!;
          const link = src.find((s) => s.key === r.linkKey);
          if (!link) add(w, `Rollup link "${r.linkKey}" is not a field of ${r.formId}`, `Add a lookup field "${r.linkKey}" on ${r.formId} pointing at ${f.ref}`);
          else if (link.type !== 'lookup' || link.referenceFormId !== f.ref)
            add(w, `Field "${r.linkKey}" on ${r.formId} does not link to ${f.ref}`, `Make it a lookup with referenceFormId "${f.ref}"`);
          if (r.op !== 'count' && !src.some((s) => s.key === r.valueKey))
            add(w, `Rollup value "${r.valueKey}" is not a field of ${r.formId}`, 'Pick a number field of that form, or op "count"');
          if (r.filter?.field && !src.some((s) => s.key === r.filter!.field))
            add(w, `Rollup filter field "${r.filter.field}" is not on ${r.formId}`, 'Pick a field of that form');
        }
      }
      if (x.type === 'formula') {
        for (const m of String(x.expression ?? '').matchAll(/\{([^}]+)\}/g)) {
          if (!seen.has(m[1]) && !fields.some((s) => s.key === m[1]))
            add(w, `Formula names "{${m[1]}}", which is not a field here`, 'Use keys of this form');
        }
      }
    }
    if (f.ownerFieldKey && !fields.some((s) => s.key === f.ownerFieldKey && s.type === 'assignee'))
      add(`form ${f.name}`, `ownerFieldKey "${f.ownerFieldKey}" is not an assignee field`, 'Point it at an assignee field');
  }

  const chainRefs = new Set(chains.map((c) => c?.ref));
  for (const c of chains) {
    const w = `chain ${c?.name ?? c?.ref ?? '?'}`;
    if (!c?.ref?.startsWith('@')) add(w, `ref "${c?.ref}" must start with @`, 'Use a ref like "@orders"');
    if (!String(c?.name ?? '').trim()) add(w, 'Chain has no name', 'Add a name');
    if (!formByRef.has(c?.startFormRef)) {
      add(w, `Start form "${c?.startFormRef}" is not in the blueprint`, 'Set startFormRef to a form ref');
      continue;
    }
    const startKeys = keysOf(c.startFormRef);
    for (const k of [c.subjectKeyField, ...(c.infoFields ?? []), ...(c.boardColumns ?? [])])
      if (k && !startKeys.has(k)) add(w, `"${k}" is not a field of the start form`, 'Use start-form keys for subjectKeyField, infoFields and boardColumns');
    const steps = Array.isArray(c.steps) ? c.steps : [];
    if (!steps.length) add(w, 'Chain has no steps', 'Add steps');
    const stepKeys = new Set<string>();
    for (const s of steps) {
      if (!s?.key || !KEY.test(s.key)) add(`${w} → step ${s?.name}`, `Step key "${s?.key}" is not valid`, 'Use lower_case letters, digits and _');
      else if (stepKeys.has(s.key)) add(`${w} → step ${s.key}`, 'Step key used twice', 'Give each step its own key');
      stepKeys.add(s?.key);
    }
    const target = (go: string) => go === PROCESS_END || go === PROCESS_STOP || stepKeys.has(go);
    for (const s of steps) {
      const ws = `${w} → step ${s?.key}`;
      for (const r of [s.formRef, ...(s.extraFormRefs ?? [])])
        if (!formRefOk(r)) add(ws, `Form "${r}" is not in the blueprint`, 'Use a form ref');
      if (!s.next && !s.nextRules?.length) add(ws, 'No next step', `Set next to a step key, "${PROCESS_END}" or "${PROCESS_STOP}"`);
      if (s.next && !target(s.next)) add(ws, `Next "${s.next}" is not a step`, `Use a step key or "${PROCESS_END}"`);
      for (const r of s.nextRules ?? []) {
        if (!target(r?.go)) add(ws, `Rule goes to "${r?.go}", not a step`, 'Use a step key');
        if (r?.when?.field && !keysOf(s.formRef).has(r.when.field)) add(ws, `Rule field "${r.when.field}" is not on the step's form`, "Use a field of the step's form");
      }
      if (s.gate) {
        try {
          const g = normalizeGate(s.gate);
          for (const cond of g?.all ?? [])
            for (const k of [cond.field, cond.valueField])
              if (k && !startKeys.has(k)) add(ws, `"Done when" uses "${k}", not a start-form field`, 'Gates read start-form answers (rollups and formulas included)');
        } catch (e) {
          add(ws, (e as Error).message, 'Fix the "done when" condition');
        }
      }
      if (s.verify) {
        try {
          const v = normalizeVerify(s.verify);
          if (v && !v.userIds.length && !v.roles.length) add(ws, 'Verify step has nobody who may verify', 'Set verify.roles (e.g. ["owner"]) or verify.userIds');
          if (v?.notSameAsStepKey && !stepKeys.has(v.notSameAsStepKey)) add(ws, `verify.notSameAsStepKey "${v.notSameAsStepKey}" is not a step`, 'Use a step key');
        } catch (e) {
          add(ws, (e as Error).message, 'Fix the verify setting');
        }
      }
      if (s.assigneeMode === 'fixed' && !s.assigneeUserIds?.length) add(ws, 'Fixed people but none chosen', 'Add assigneeUserIds (list_members) or use "anyone"');
    }
    for (const cc of c.childChains ?? []) {
      if (!formByRef.has(cc.formRef)) add(w, `Child chain form "${cc.formRef}" is not in the blueprint`, 'Use a form ref');
      if (!chainRefs.has(cc.chainRef) || cc.chainRef === c.ref) add(w, `Child chain "${cc.chainRef}" is not another chain here`, 'Use the ref of another chain in this blueprint');
    }
  }
  return out;
}

/** What would be made, in plain words. */
export function describeBlueprint(bp: FlowBlueprint, named: (n: string) => string = (n) => n) {
  return {
    forms: (bp.forms ?? []).map((f) => ({ name: named(f.name), fields: flat(f.fields ?? []).map((x) => `${x.label ?? x.key} (${x.type})`) })),
    chains: (bp.chains ?? []).map((c) => ({
      name: named(c.name),
      steps: (c.steps ?? []).map((s) => s.name + (s.gate ? ' [done when]' : '') + (s.verify ? ' [verify]' : '')),
      childChains: (c.childChains ?? []).map((cc) => `${cc.formRef} entry → ${cc.chainRef}`),
    })),
  };
}
