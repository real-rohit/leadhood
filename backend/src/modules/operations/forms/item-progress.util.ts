import { and, asc, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { DatabaseService } from '../../../core/database/database.service.js';
import {
  opsForms,
  opsFormSubmissions,
  type OpsFieldDefinition,
} from '../../../core/database/schema/operations.js';
import {
  processSteps,
  processTemplates,
} from '../../../core/database/schema/task_engine.js';
import { extractSubjectRefs } from '../../task-engine/utils/subjects.util.js';
import { collectSubjectRefs } from './subject-refs.util.js';
import { findFieldByKey } from './lookup-split.util.js';

/**
 * "Work progress" (Operations → Forms): one row per start-form entry of the org's
 * FMS chain, one column per chain step, done = some slip on that step's forms
 * points at the entry. Everything (which form starts the chain, which field names
 * the item, what an item is called, which answers to show, which forms belong to
 * which step) comes from the chain the owner built in Task Engine Settings —
 * nothing here knows about any one industry.
 */

/** Newest start-form entries shown (same cap as before). */
export const ITEM_PROGRESS_ROW_LIMIT = 400;

export interface ItemProgressTemplate {
  id: string;
  name: string;
  startFormId: string | null;
  subjectKeyField: string | null;
  subjectLabel: string | null;
  infoFields: string[];
}

export interface ItemProgressStep {
  key: string;
  name: string;
  /** Live forms plus retired ones (old slips on a retired form still count). */
  formIds: string[];
}

export interface ItemProgressInput {
  template: ItemProgressTemplate | null;
  chains: { id: string; name: string }[];
  startFields: OpsFieldDefinition[];
  steps: ItemProgressStep[];
  startRows: { id: string; payload: unknown; createdAt: Date | string }[];
  workRows: { formId: string; payload: unknown }[];
  workFormFields: Map<string, OpsFieldDefinition[]>;
}

/** A readable one-line answer (text, number, choice list, lookup object). */
export function answerText(value: unknown, depth = 0): string {
  if (value == null || depth > 4) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return value
      .map((v) => answerText(v, depth + 1))
      .filter(Boolean)
      .join(', ');
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const key of ['label', 'value', 'newValue', 'name']) {
      const text = answerText(obj[key], depth + 1);
      if (text) return text;
    }
  }
  return '';
}

export function emptyItemProgress(chains: { id: string; name: string }[] = []) {
  return {
    templateId: null as string | null,
    templateName: null as string | null,
    chains,
    subjectLabel: null as string | null,
    subjectKeyField: null as string | null,
    subjectKeyLabel: null as string | null,
    infoFields: [] as { key: string; label: string }[],
    steps: [] as { key: string; label: string }[],
    blocks: [] as ItemProgressRow[],
  };
}

export interface ItemProgressRow {
  id: string;
  /** The item's number (value of the chain's subject key field). */
  subjectKey: string;
  /** Same as subjectKey — kept for older screens. */
  blockNumber: string;
  info: Record<string, string>;
  createdAt: Date | string;
  work: Record<string, boolean>;
}

export function buildItemProgress(input: ItemProgressInput) {
  const { template } = input;
  if (!template?.startFormId) return emptyItemProgress(input.chains);
  const startFormId = template.startFormId;
  const keyField = template.subjectKeyField?.trim() || null;

  const stepsByForm = new Map<string, string[]>();
  for (const step of input.steps) {
    for (const formId of step.formIds) {
      if (formId === startFormId) continue;
      const list = stepsByForm.get(formId) ?? [];
      if (!list.includes(step.key)) list.push(step.key);
      stepsByForm.set(formId, list);
    }
  }

  const done = new Map<string, Set<string>>();
  for (const step of input.steps) done.set(step.key, new Set());
  for (const row of input.workRows) {
    const stepKeys = stepsByForm.get(row.formId);
    if (!stepKeys?.length) continue;
    const refs = new Set<string>();
    // Any submission id / item number anywhere on the slip…
    collectSubjectRefs(row.payload, refs);
    // …plus the slip's own item fields (lookups into the start form, the key field).
    const payload =
      row.payload && typeof row.payload === 'object'
        ? (row.payload as Record<string, unknown>)
        : {};
    const named = extractSubjectRefs(
      input.workFormFields.get(row.formId) ?? [],
      payload,
      startFormId,
      keyField,
    );
    for (const id of named.submissionIds) refs.add(id.toLowerCase());
    for (const key of named.keys) refs.add(key.toLowerCase());
    for (const stepKey of stepKeys) {
      const bucket = done.get(stepKey)!;
      for (const ref of refs) bucket.add(ref);
    }
  }

  const labelOf = (key: string) =>
    findFieldByKey(input.startFields, key)?.label?.trim() || key;
  const infoKeys = (template.infoFields ?? []).filter(
    (k) => typeof k === 'string' && k && k !== keyField,
  );

  return {
    templateId: template.id,
    templateName: template.name,
    chains: input.chains,
    subjectLabel: template.subjectLabel?.trim() || null,
    subjectKeyField: keyField,
    subjectKeyLabel: keyField ? labelOf(keyField) : null,
    infoFields: infoKeys.map((key) => ({ key, label: labelOf(key) })),
    steps: input.steps.map((s) => ({ key: s.key, label: s.name })),
    blocks: input.startRows.map((row): ItemProgressRow => {
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      const subjectKey = keyField ? answerText(payload[keyField]) : '';
      const info: Record<string, string> = {};
      for (const key of infoKeys) info[key] = answerText(payload[key]);
      const work: Record<string, boolean> = {};
      for (const step of input.steps) {
        const bucket = done.get(step.key)!;
        work[step.key] =
          bucket.has(row.id.toLowerCase()) ||
          (subjectKey.length > 0 && bucket.has(subjectKey.toLowerCase()));
      }
      return {
        id: row.id,
        subjectKey,
        blockNumber: subjectKey,
        info,
        createdAt: row.createdAt,
        work,
      };
    }),
  };
}

/**
 * Loads the org's active FMS chains and builds the progress table for one of
 * them (templateId, else the oldest active chain). No chain = empty result.
 */
export async function loadItemProgress(
  db: DatabaseService['db'],
  orgId: string,
  templateId?: string | null,
) {
  const chains = await db
    .select({
      id: processTemplates.id,
      name: processTemplates.name,
      startFormId: processTemplates.startFormId,
      subjectKeyField: processTemplates.subjectKeyField,
      subjectLabel: processTemplates.subjectLabel,
      infoFields: processTemplates.infoFields,
    })
    .from(processTemplates)
    .where(
      and(
        eq(processTemplates.organizationId, orgId),
        eq(processTemplates.kind, 'fms'),
        eq(processTemplates.active, true),
        isNull(processTemplates.deletedAt),
        isNotNull(processTemplates.startFormId),
      ),
    )
    .orderBy(asc(processTemplates.createdAt));
  const chainList = chains.map((c) => ({ id: c.id, name: c.name }));
  const template =
    (templateId && chains.find((c) => c.id === templateId)) || chains[0];
  if (!template?.startFormId) return emptyItemProgress(chainList);

  const stepRows = await db
    .select({
      key: processSteps.key,
      name: processSteps.name,
      formIds: processSteps.formIds,
      retiredForms: processSteps.retiredForms,
    })
    .from(processSteps)
    .where(
      and(
        eq(processSteps.templateId, template.id),
        eq(processSteps.organizationId, orgId),
        eq(processSteps.active, true),
      ),
    )
    .orderBy(asc(processSteps.seq));
  const steps: ItemProgressStep[] = stepRows.map((s) => ({
    key: s.key,
    name: s.name,
    formIds: [
      ...new Set([
        ...(s.formIds ?? []),
        ...(s.retiredForms ?? []).map((r) => r.formId).filter(Boolean),
      ]),
    ],
  }));
  const workIds = [...new Set(steps.flatMap((s) => s.formIds))].filter(
    (id) => id !== template.startFormId,
  );

  const formRows = await db
    .select({ id: opsForms.id, fields: opsForms.fields })
    .from(opsForms)
    .where(
      and(
        eq(opsForms.organizationId, orgId),
        inArray(opsForms.id, [template.startFormId, ...workIds]),
      ),
    );
  const fieldsById = new Map(
    formRows.map((f) => [f.id, (f.fields ?? []) as OpsFieldDefinition[]]),
  );

  const startRows = await db
    .select({
      id: opsFormSubmissions.id,
      payload: opsFormSubmissions.payload,
      createdAt: opsFormSubmissions.createdAt,
    })
    .from(opsFormSubmissions)
    .where(
      and(
        eq(opsFormSubmissions.organizationId, orgId),
        eq(opsFormSubmissions.formId, template.startFormId),
        isNull(opsFormSubmissions.deletedAt),
      ),
    )
    .orderBy(desc(opsFormSubmissions.createdAt))
    .limit(ITEM_PROGRESS_ROW_LIMIT);

  const workRows = workIds.length
    ? await db
        .select({
          formId: opsFormSubmissions.formId,
          payload: opsFormSubmissions.payload,
        })
        .from(opsFormSubmissions)
        .where(
          and(
            eq(opsFormSubmissions.organizationId, orgId),
            inArray(opsFormSubmissions.formId, workIds),
            isNull(opsFormSubmissions.deletedAt),
          ),
        )
    : [];

  return buildItemProgress({
    template: {
      ...template,
      infoFields: Array.isArray(template.infoFields) ? template.infoFields : [],
    },
    chains: chainList,
    startFields: fieldsById.get(template.startFormId) ?? [],
    steps,
    startRows,
    workRows,
    workFormFields: fieldsById,
  });
}
