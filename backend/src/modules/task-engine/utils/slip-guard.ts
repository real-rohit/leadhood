import { and, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { tasks } from '../../../core/database/schema/tasks.js';
import { opsFormSubmissions } from '../../../core/database/schema/operations.js';
import { users } from '../../../core/database/schema/users.js';
import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import {
  processInstances,
  processSteps,
  processTemplates,
} from '../../../core/database/schema/task_engine.js';
import { TeError } from '../i18n/translate.js';
import { activeClaim, readPlanWait } from './planning.util.js';
import { extractSubjectRefs } from './subjects.util.js';
import { readGate, readVerify, verifyRefusal } from './gate.util.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';

type Exec = {
  select: (...args: any[]) => any;
};

const OPEN_OR_HELD = ['todo', 'in_progress', 'blocked', 'on_hold'];

/**
 * One entry per item per step: a step form for an item whose step is already
 * done (by anyone) is refused, so a second worker cannot fill it again. A step
 * that is open again (rework, moved back) takes a new entry as before. A shared
 * task someone took ("I'm doing it") is refused to the others until it runs out.
 * Editing the existing entry is not affected.
 */
export async function assertStepSlipAllowed(
  exec: Exec,
  orgId: string,
  formId: string,
  fields: OpsFieldDefinition[],
  payload: Record<string, unknown>,
  userId: string,
  timeZone: string,
): Promise<void> {
  const rows: {
    step: typeof processSteps.$inferSelect;
    template: typeof processTemplates.$inferSelect;
  }[] = await exec
    .select({ step: processSteps, template: processTemplates })
    .from(processSteps)
    .innerJoin(processTemplates, eq(processTemplates.id, processSteps.templateId))
    .where(
      and(
        eq(processSteps.organizationId, orgId),
        eq(processTemplates.active, true),
        isNull(processTemplates.deletedAt),
        sql`${processSteps.formIds} @> ${JSON.stringify([formId])}::jsonb`,
      ),
    );
  for (const { step, template } of rows) {
    const refs = extractSubjectRefs(
      fields,
      payload,
      template.startFormId,
      template.subjectKeyField,
    );
    if (!refs.submissionIds.length && !refs.keys.length) continue;
    const conds = [];
    if (refs.submissionIds.length)
      conds.push(inArray(processInstances.subjectSubmissionId, refs.submissionIds));
    if (refs.keys.length) conds.push(inArray(processInstances.subjectKey, refs.keys));
    const instances: (typeof processInstances.$inferSelect)[] = await exec
      .select()
      .from(processInstances)
      .where(
        and(
          eq(processInstances.organizationId, orgId),
          eq(processInstances.templateId, template.id),
          eq(processInstances.status, 'running'),
          or(...conds),
        ),
      );
    const verify = readVerify(step);
    if (verify && instances.length) {
      const [m]: { role: string | null }[] = await exec
        .select({ role: organizationMemberships.role })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, orgId),
            eq(organizationMemberships.userId, userId),
          ),
        )
        .limit(1);
      const proofStep = await checkedStep(exec, template.id, step, verify.notSameAsStepKey);
      for (const instance of instances) {
        const proofBy = proofStep ? await lastDoer(exec, instance.id, proofStep.id) : null;
        const refusal = verifyRefusal(verify, { userId, role: m?.role ?? null }, proofBy);
        if (refusal === 'not_verifier') throw new TeError('slip.notVerifier', { step: step.name });
        if (refusal === 'same_person') {
          throw new TeError('slip.verifySamePerson', { step: step.name, proof: proofStep?.name ?? '' });
        }
      }
    }
    for (const instance of instances) {
      const stepTasks: (typeof tasks.$inferSelect)[] = await exec
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.processInstanceId, instance.id),
            eq(tasks.processStepId, step.id),
            isNull(tasks.deletedAt),
          ),
        )
        .orderBy(desc(tasks.createdAt));
      // After the form: waiting to be planned, or a decision on where it goes next.
      const after = (t: typeof tasks.$inferSelect) =>
        Boolean(
          (readPlanWait(t.metadata) && !readPlanWait(t.metadata)!.beforeForm) ||
            t.metadata?.decision,
        );
      // The step's own task.
      const own = stepTasks.filter((t) => !after(t));
      const open = own.find((t) => OPEN_OR_HELD.includes(t.status));
      const label =
        (typeof instance.metadata?.blockNumber === 'string' &&
          instance.metadata.blockNumber) ||
        instance.subjectKey ||
        '';
      if (open) {
        const claim = activeClaim(open.metadata, new Date());
        if (claim && claim.by !== userId) {
          throw new TeError('slip.claimedByOther', {
            name: await nameOf(exec, claim.by),
            step: step.name,
            item: label,
          });
        }
        continue;
      }
      const done = own.find((t) => t.status === 'done' || t.status === 'skipped');
      // Waiting to be planned after this step also means this step is done.
      const resting = stepTasks.some(
        (t) => after(t) && OPEN_OR_HELD.includes(t.status),
      );
      if (!done && !resting) continue;
      // A "done when" step takes many entries (lots, dispatches); more after it closes are kept.
      if (readGate(step)) continue;
      if (done && done.status === 'skipped' && !resting) continue;
      const at = done?.completedAt ?? null;
      throw new TeError('slip.alreadyFilled', {
        step: step.name,
        item: label,
        name: done?.assignedToId ? await nameOf(exec, done.assignedToId) : '—',
        time: at
          ? new Intl.DateTimeFormat('en-IN', {
              timeZone,
              day: 'numeric',
              month: 'short',
              hour: 'numeric',
              minute: '2-digit',
            }).format(at)
          : '—',
      });
    }
  }
}

/**
 * One slip per item per step visit: an item already written in another slip of
 * this step form (since the item last came to this step) is refused, so the same
 * work is never counted twice. The worker edits that slip instead. On an edit,
 * `edit` is the slip being edited and its answers before: only items the edit
 * adds are checked, so fixing an old slip is never blocked.
 */
export async function assertNotInOtherSlip(
  exec: Exec,
  orgId: string,
  formId: string,
  fields: OpsFieldDefinition[],
  payload: Record<string, unknown>,
  edit: { submissionId: string; previousPayload: Record<string, unknown> } | null,
): Promise<void> {
  const rows: {
    step: typeof processSteps.$inferSelect;
    template: typeof processTemplates.$inferSelect;
  }[] = await exec
    .select({ step: processSteps, template: processTemplates })
    .from(processSteps)
    .innerJoin(processTemplates, eq(processTemplates.id, processSteps.templateId))
    .where(
      and(
        eq(processSteps.organizationId, orgId),
        eq(processTemplates.active, true),
        isNull(processTemplates.deletedAt),
        sql`${processSteps.formIds} @> ${JSON.stringify([formId])}::jsonb`,
      ),
    );
  for (const { step, template } of rows) {
    // A "done when" step takes many entries on purpose (lots, dispatches).
    if (readGate(step)) continue;
    const refs = extractSubjectRefs(
      fields,
      payload,
      template.startFormId,
      template.subjectKeyField,
    );
    if (!refs.submissionIds.length && !refs.keys.length) continue;
    const had = edit
      ? extractSubjectRefs(
          fields,
          edit.previousPayload,
          template.startFormId,
          template.subjectKeyField,
        )
      : null;
    const conds = [];
    if (refs.submissionIds.length)
      conds.push(inArray(processInstances.subjectSubmissionId, refs.submissionIds));
    if (refs.keys.length) conds.push(inArray(processInstances.subjectKey, refs.keys));
    const instances: (typeof processInstances.$inferSelect)[] = await exec
      .select()
      .from(processInstances)
      .where(
        and(
          eq(processInstances.organizationId, orgId),
          eq(processInstances.templateId, template.id),
          eq(processInstances.status, 'running'),
          or(...conds),
        ),
      );
    for (const instance of instances) {
      if (!instance.subjectSubmissionId) continue;
      // Already in this slip before the edit: not something the edit adds.
      if (
        had &&
        (had.submissionIds.includes(instance.subjectSubmissionId) ||
          (!!instance.subjectKey && had.keys.includes(instance.subjectKey)))
      )
        continue;
      // When the item last came to this step: slips before that were an earlier visit.
      const [visit]: { at: Date }[] = await exec
        .select({ at: tasks.createdAt })
        .from(tasks)
        .where(
          and(
            eq(tasks.processInstanceId, instance.id),
            eq(tasks.processStepId, step.id),
            isNull(tasks.deletedAt),
          ),
        )
        .orderBy(desc(tasks.createdAt))
        .limit(1);
      if (!visit) continue;
      const [other]: { id: string }[] = await exec
        .select({ id: opsFormSubmissions.id })
        .from(opsFormSubmissions)
        .where(
          and(
            eq(opsFormSubmissions.organizationId, orgId),
            eq(opsFormSubmissions.formId, formId),
            isNull(opsFormSubmissions.deletedAt),
            // gte binds the Date as a timestamp; a raw sql`` param sent Date.toString() text, which
            // Postgres rejects, so every slip for an item with an earlier visit failed (2026-11-20).
            gte(opsFormSubmissions.createdAt, visit.at),
            sql`${opsFormSubmissions.linkedSubmissionIds} @> ${JSON.stringify([instance.subjectSubmissionId])}::jsonb`,
            ...(edit
              ? [sql`${opsFormSubmissions.id} <> ${edit.submissionId}`]
              : []),
          ),
        )
        .limit(1);
      if (other) {
        const label =
          (typeof instance.metadata?.blockNumber === 'string' &&
            instance.metadata.blockNumber) ||
          instance.subjectKey ||
          '';
        throw new TeError('slip.inOtherSlip', { step: step.name, item: label });
      }
    }
  }
}

async function nameOf(exec: Exec, id: string): Promise<string> {
  const [u]: { name: string | null }[] = await exec
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  return u?.name ?? '—';
}

/** The step a verify step checks: the named one, else the step just before it. */
async function checkedStep(
  exec: Exec,
  templateId: string,
  step: typeof processSteps.$inferSelect,
  key: string | null,
): Promise<{ id: string; name: string } | null> {
  const rows: { id: string; name: string; key: string; seq: number }[] = await exec
    .select({ id: processSteps.id, name: processSteps.name, key: processSteps.key, seq: processSteps.seq })
    .from(processSteps)
    .where(eq(processSteps.templateId, templateId));
  if (key) return rows.find((r) => r.key === key) ?? null;
  const before = rows.filter((r) => r.seq < step.seq).sort((a, b) => b.seq - a.seq);
  return before[0] ?? null;
}

/** Who last finished `stepId` for this item. */
async function lastDoer(exec: Exec, instanceId: string, stepId: string): Promise<string | null> {
  const [t]: { by: string | null }[] = await exec
    .select({ by: tasks.assignedToId })
    .from(tasks)
    .where(
      and(
        eq(tasks.processInstanceId, instanceId),
        eq(tasks.processStepId, stepId),
        eq(tasks.status, 'done'),
        isNull(tasks.deletedAt),
      ),
    )
    .orderBy(desc(tasks.completedAt))
    .limit(1);
  return t?.by ?? null;
}
