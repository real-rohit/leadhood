import { BadRequestException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type {
  OpsFieldDefinition,
  OpsFormLeadActions,
  OpsFormLeadLink,
} from '../../../core/database/schema/operations.js';
import { phoneMatchKey } from '../../../shared/utils/phone.util.js';

/** Form ↔ lead link changed (phone question or settings) — listeners re-link old slips. */
export const OPS_FORM_LEAD_LINK_CHANGED_EVENT = 'operations.form.lead_link_changed';

export interface OpsFormLeadLinkChangedEvent {
  organizationId: string;
  formId: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Key of the top-level phone question flagged `linkToLead`, or null. */
export function leadLinkFieldKey(fields: OpsFieldDefinition[] | null | undefined): string | null {
  const hit = (fields ?? []).find((f) => f?.type === 'phone' && f.linkToLead === true);
  return hit?.key ?? null;
}

/** One linked phone question per form; nested (group / subform) phones cannot link. */
export function assertLeadLinkFields(fields: OpsFieldDefinition[] | null | undefined) {
  const top = (fields ?? []).filter((f) => f?.linkToLead === true);
  if (top.some((f) => f.type !== 'phone')) {
    throw new BadRequestException('Only a phone question can be linked to leads');
  }
  if (top.length > 1) {
    throw new BadRequestException('Only one phone question per form can be linked to leads');
  }
  const nested = (list: OpsFieldDefinition[] | undefined): boolean =>
    (list ?? []).some((f) => f?.linkToLead === true || nested(f?.fields));
  if ((fields ?? []).some((f) => nested(f?.fields))) {
    throw new BadRequestException('Link to lead works on a top-level phone question only');
  }
}

/** Last 10 digits of a phone answer, or null when it has fewer than 8 digits. */
export function phoneLast10(value: unknown): string | null {
  return phoneMatchKey(value, 'answer');
}

const trimStr = (v: unknown, max: number) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

/** Clean an incoming `settings.leadLink`; unknown keys are dropped, empty parts left out. */
export function normalizeLeadLink(raw: unknown): OpsFormLeadLink | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, any>;
  const out: OpsFormLeadLink = { createLead: r.createLead === true };
  const nameKey = trimStr(r.nameKey, 120);
  if (nameKey) out.nameKey = nameKey;

  const a = (r.actions && typeof r.actions === 'object' ? r.actions : {}) as Record<string, any>;
  const actions: OpsFormLeadActions = {};
  if (a.stageId) {
    if (!UUID_RE.test(String(a.stageId))) throw new BadRequestException('Lead action stage is invalid');
    actions.stageId = String(a.stageId);
  }
  if (Array.isArray(a.tags)) {
    const tags = [...new Set(a.tags.map((t: unknown) => trimStr(t, 60)).filter(Boolean) as string[])];
    if (tags.length) actions.tags = tags.slice(0, 20);
  }
  if (a.fieldMap && typeof a.fieldMap === 'object') {
    const map: Record<string, string> = {};
    for (const [leadKey, formKey] of Object.entries(a.fieldMap as Record<string, unknown>)) {
      const lk = trimStr(leadKey, 120);
      const fk = trimStr(formKey, 120);
      if (lk && fk) map[lk] = fk;
    }
    if (Object.keys(map).length) actions.fieldMap = map;
  }
  if (a.assign && typeof a.assign === 'object') {
    const mode = a.assign.mode;
    if (mode === 'submitter' || mode === 'user') {
      if (mode === 'user' && !UUID_RE.test(String(a.assign.userId ?? ''))) {
        throw new BadRequestException('Pick who the lead is assigned to');
      }
      actions.assign = {
        mode,
        ...(mode === 'user' ? { userId: String(a.assign.userId) } : {}),
        onlyIfUnassigned: a.assign.onlyIfUnassigned !== false,
      };
    }
  }
  const note = trimStr(a.note, 1000);
  if (note) actions.note = note;
  if (Object.keys(actions).length) out.actions = actions;
  return out;
}

/** Org setting: the form whose linked slips are customer visits (Ad ROI funnel, inbox, call report). */
export const VISIT_FORM_SETTING = 'adRoiVisitFormId';

/** SQL over alias `f` (ops_forms): this form is the org's visit form (Ad ROI picker). */
export const isVisitFormSql = sql`f.id::text = (
  SELECT o.settings->>'adRoiVisitFormId' FROM organizations o WHERE o.id = f.organization_id
)`;

/**
 * SQL over alias `f` for "filled one of these forms": form ids (CSV), or — old app builds send
 * hasVisits=true — the org's visit form. Undefined = no filter.
 */
export function filledFormCondition(filledFormId?: string, hasVisits?: string): SQL | undefined {
  const ids = [
    ...new Set(
      String(filledFormId ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => UUID_RE.test(s)),
    ),
  ];
  if (ids.length) {
    return sql`f.id IN (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})`;
  }
  if (['true', '1', 'yes'].includes(String(hasVisits ?? '').toLowerCase())) return isVisitFormSql;
  return undefined;
}
