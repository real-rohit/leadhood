import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  opsFormSubmissions,
  opsFormSubmissionVersions,
  opsForms,
  type OpsFieldDefinition,
} from '../../core/database/schema/operations.js';
import {
  processInstances,
  processSteps,
  processTemplates,
  taskEvents,
} from '../../core/database/schema/task_engine.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { OpsFormsService } from '../operations/forms/forms.service.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { TeError } from './i18n/translate.js';
import { holdAllowed } from './utils/hold.util.js';
import { isStepDoer } from './utils/pick-up.util.js';
import { blockPrefill, enforceLocked, lockedFormView } from './utils/worker-form.util.js';
import { fieldLabels, slipEdits } from './utils/slip-changes.util.js';

type Step = typeof processSteps.$inferSelect;

/**
 * A step's data from the item's journey: fill a step whose form was never filled
 * (skipped, moved past) and fix a filled one. Who may is the chain's setting
 * (stepData: chosen people / roles, and the step's own doers); every edit keeps the
 * old answers (ops_form_submission_versions), read back as "who · old → new".
 */
@Injectable()
export class TaskEngineStepDataService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
    private readonly opsForms: OpsFormsService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  private async load(orgId: string, instanceId: string) {
    const [instance] = await this.db
      .select()
      .from(processInstances)
      .where(
        and(
          eq(processInstances.id, instanceId),
          eq(processInstances.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!instance) throw new TeError('task.chainNotFound', {}, 'notFound');
    const [template] = await this.db
      .select()
      .from(processTemplates)
      .where(eq(processTemplates.id, instance.templateId))
      .limit(1);
    if (!template) throw new TeError('task.chainNotFound', {}, 'notFound');
    const steps = await this.db
      .select()
      .from(processSteps)
      .where(eq(processSteps.templateId, template.id))
      .orderBy(asc(processSteps.seq));
    return { instance, template, steps };
  }

  private async mayTouch(
    orgId: string,
    userId: string,
    role: string,
    templateId: string,
    step: Step,
  ) {
    const { settings } = await this.settingsService.settingsFor(orgId, { templateId });
    const person = { userId, role, pcUserIds: settings.roles.pcUserIds };
    if (holdAllowed(settings.stepData.by, person)) return true;
    return settings.stepData.stepDoers && isStepDoer(step, userId);
  }

  /** Slips of this item, by the step whose form they are (task slips + slips logged later). */
  private async slipsOf(orgId: string, instanceId: string) {
    const fromTasks = await this.db
      .select({ id: tasks.formSubmissionId, stepId: tasks.processStepId })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.processInstanceId, instanceId),
          isNotNull(tasks.formSubmissionId),
          isNull(tasks.deletedAt),
        ),
      );
    // Slips the chain logged (a step behind, filled later). The info_filled event keeps
    // the id only in data: the column is the chain's "already handled" key.
    const fromEvents = await this.db
      .select({
        id: taskEvents.submissionId,
        dataId: sql<string | null>`${taskEvents.data}->>'formSubmissionId'`,
      })
      .from(taskEvents)
      .where(
        and(
          eq(taskEvents.organizationId, orgId),
          eq(taskEvents.instanceId, instanceId),
          or(
            isNotNull(taskEvents.submissionId),
            sql`${taskEvents.data} ? 'formSubmissionId'`,
          ),
        ),
      );
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
    const ids = [
      ...new Set(
        [
          ...fromTasks.map((r) => r.id),
          ...fromEvents.flatMap((r) => [r.id, r.dataId]),
        ].filter((x): x is string => !!x && uuidRe.test(x)),
      ),
    ];
    if (!ids.length) return [];
    const rows = await this.db
      .select({
        id: opsFormSubmissions.id,
        formId: opsFormSubmissions.formId,
        createdAt: opsFormSubmissions.createdAt,
        updatedAt: opsFormSubmissions.updatedAt,
        submittedBy: opsFormSubmissions.submittedBy,
        name: users.name,
      })
      .from(opsFormSubmissions)
      .leftJoin(users, eq(users.id, opsFormSubmissions.submittedBy))
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          inArray(opsFormSubmissions.id, ids),
          isNull(opsFormSubmissions.deletedAt),
        ),
      );
    const versions = await this.db
      .select({ submissionId: opsFormSubmissionVersions.submissionId })
      .from(opsFormSubmissionVersions)
      .where(inArray(opsFormSubmissionVersions.submissionId, ids));
    const edits = new Map<string, number>();
    for (const v of versions) edits.set(v.submissionId, (edits.get(v.submissionId) ?? 0) + 1);
    return rows.map((r) => ({ ...r, edits: edits.get(r.id) ?? 0 }));
  }

  /** Every step with its forms, the item's slips on it, and what this person may do. */
  async stepForms(orgId: string, userId: string, role: string, instanceId: string) {
    const { instance, template, steps } = await this.load(orgId, instanceId);
    const slips = await this.slipsOf(orgId, instance.id);
    const formIds = [...new Set(steps.flatMap((s) => s.formIds ?? []))];
    const forms = formIds.length
      ? await this.db
          .select({ id: opsForms.id, name: opsForms.name })
          .from(opsForms)
          .where(and(inArray(opsForms.id, formIds), isNull(opsForms.deletedAt)))
      : [];
    const [open] = await this.db
      .select({ stepId: tasks.processStepId })
      .from(tasks)
      .where(
        and(
          eq(tasks.processInstanceId, instance.id),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked', 'on_hold']),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    const currentId = open?.stepId ?? instance.currentStepId ?? null;
    const currentSeq = steps.find((s) => s.id === currentId)?.seq ?? -1;
    const out = [];
    for (const step of steps) {
      if (!step.active || !(step.formIds ?? []).length) continue;
      const mine = slips.filter((s) => (step.formIds ?? []).includes(s.formId));
      const may = await this.mayTouch(orgId, userId, role, template.id, step);
      out.push({
        stepKey: step.key,
        stepName: step.name,
        isCurrent: step.id === currentId,
        // Passed (or here) with no slip: skipped, "not needed", or moved past.
        missing: !mine.length && step.seq <= currentSeq && step.id !== currentId,
        forms: (step.formIds ?? [])
          .map((id) => forms.find((f) => f.id === id))
          .filter((f): f is { id: string; name: string } => !!f),
        slips: mine.map((s) => ({
          submissionId: s.id,
          formId: s.formId,
          at: s.createdAt,
          editedAt: s.updatedAt,
          by: s.name ?? null,
          edits: s.edits,
        })),
        canFill: may && step.id !== currentId,
        canEdit: may,
      });
    }
    return { instanceId: instance.id, templateId: template.id, steps: out };
  }

  private async stepAndForm(
    orgId: string,
    userId: string,
    role: string,
    instanceId: string,
    stepKey: string,
    formId: string,
  ) {
    const { instance, template, steps } = await this.load(orgId, instanceId);
    const step = steps.find((s) => s.key === stepKey && s.active);
    if (!step) throw new TeError('move.badStep');
    if (!(step.formIds ?? []).includes(formId)) throw new TeError('fill.badForm');
    if (!(await this.mayTouch(orgId, userId, role, template.id, step)))
      throw new TeError('fill.notAllowed', {}, 'forbidden');
    const [form] = await this.db
      .select()
      .from(opsForms)
      .where(and(eq(opsForms.id, formId), eq(opsForms.organizationId, orgId)))
      .limit(1);
    if (!form) throw new TeError('fill.badForm');
    const meta = (instance.metadata ?? {}) as Record<string, unknown>;
    const blockNumber =
      (typeof meta.blockNumber === 'string' && meta.blockNumber) || instance.subjectKey || '';
    const fields = (form.fields ?? []) as OpsFieldDefinition[];
    const base = blockPrefill(
      fields,
      template.startFormId,
      template.subjectKeyField,
      instance.subjectSubmissionId,
      blockNumber,
    );
    return { instance, template, step, form, fields, base, blockNumber };
  }

  /** The form to fill a step for this item, its prefilled answers and what is locked. */
  async fillForm(
    orgId: string,
    userId: string,
    role: string,
    instanceId: string,
    stepKey: string,
    formId: string,
  ) {
    const { step, form, fields, base, blockNumber } = await this.stepAndForm(
      orgId,
      userId,
      role,
      instanceId,
      stepKey,
      formId,
    );
    const prefill = await this.opsForms.applyLookupFill(orgId, fields, base);
    return {
      stepKey: step.key,
      stepName: step.name,
      blockNumber,
      form: { id: form.id, name: form.name, fields },
      prefill,
      ...lockedFormView(fields, base, { showsItem: true, keys: [] }),
    };
  }

  /**
   * Save a step's form for this item from its journey. The chain reads it like any slip:
   * a step behind is recorded only; a step ahead moves the item there and on.
   */
  async submitFill(
    orgId: string,
    userId: string,
    role: string,
    instanceId: string,
    stepKey: string,
    body: { formId?: string; payload?: Record<string, unknown> },
  ) {
    const formId = String(body?.formId ?? '').trim();
    const { instance, step, base } = await this.stepAndForm(
      orgId,
      userId,
      role,
      instanceId,
      stepKey,
      formId,
    );
    const payload = enforceLocked(body?.payload ?? {}, base, Object.keys(base));
    const sub: any = await this.opsForms.submitForm(orgId, userId, formId, { payload });
    if (sub?.id)
      await this.db.insert(taskEvents).values({
        organizationId: orgId,
        instanceId: instance.id,
        actorId: userId,
        event: 'info_filled',
        data: { stepKey: step.key, formId, formSubmissionId: sub.id },
      });
    return sub;
  }

  /** Fix a filled slip of this item's step (old answers stay in its history). */
  async editSlip(
    orgId: string,
    userId: string,
    role: string,
    instanceId: string,
    stepKey: string,
    submissionId: string,
    body: { payload?: Record<string, unknown> },
  ) {
    const slips = await this.slipsOf(orgId, instanceId);
    const slip = slips.find((s) => s.id === submissionId);
    if (!slip) throw new TeError('fill.badForm');
    const { base } = await this.stepAndForm(orgId, userId, role, instanceId, stepKey, slip.formId);
    const payload = enforceLocked(body?.payload ?? {}, base, Object.keys(base));
    return this.opsForms.updateSubmission(
      orgId,
      userId,
      slip.formId,
      submissionId,
      { payload },
      { checkedByChain: true },
    );
  }

  /** The slip's answers now, for the edit screen. */
  async slipForEdit(
    orgId: string,
    userId: string,
    role: string,
    instanceId: string,
    stepKey: string,
    submissionId: string,
  ) {
    const slips = await this.slipsOf(orgId, instanceId);
    const slip = slips.find((s) => s.id === submissionId);
    if (!slip) throw new TeError('fill.badForm');
    const view = await this.fillForm(orgId, userId, role, instanceId, stepKey, slip.formId);
    const [row] = await this.db
      .select()
      .from(opsFormSubmissions)
      .where(eq(opsFormSubmissions.id, submissionId))
      .limit(1);
    const fields = (row?.formSnapshot?.length ? row.formSnapshot : view.form.fields) as OpsFieldDefinition[];
    return {
      ...view,
      form: { ...view.form, fields },
      submissionId,
      payload: { ...(row?.payload ?? {}), ...view.prefill },
    };
  }

  /** Who changed which answer, from what to what (oldest edit first). */
  async slipChanges(orgId: string, instanceId: string, submissionId: string) {
    const slips = await this.slipsOf(orgId, instanceId);
    if (!slips.some((s) => s.id === submissionId)) throw new TeError('fill.badForm');
    const [row] = await this.db
      .select()
      .from(opsFormSubmissions)
      .where(eq(opsFormSubmissions.id, submissionId))
      .limit(1);
    if (!row) throw new TeError('fill.badForm');
    const versions = await this.db
      .select()
      .from(opsFormSubmissionVersions)
      .where(eq(opsFormSubmissionVersions.submissionId, submissionId))
      .orderBy(asc(opsFormSubmissionVersions.version));
    const [form] = await this.db
      .select({ fields: opsForms.fields })
      .from(opsForms)
      .where(eq(opsForms.id, row.formId))
      .limit(1);
    const labels = fieldLabels([
      ...((form?.fields ?? []) as OpsFieldDefinition[]),
      ...((row.formSnapshot ?? []) as OpsFieldDefinition[]),
    ]);
    const edits = slipEdits(
      versions.map((v) => ({
        payload: (v.payload ?? {}) as Record<string, unknown>,
        replacedBy: v.replacedBy,
        replacedAt: v.replacedAt,
      })),
      (row.payload ?? {}) as Record<string, unknown>,
      labels,
    );
    const ids = [...new Set(edits.map((e) => e.byUserId).filter((x): x is string => !!x))];
    const names = ids.length
      ? await this.db
          .select({ id: users.id, name: users.name })
          .from(users)
          .innerJoin(organizationMemberships, eq(organizationMemberships.userId, users.id))
          .where(and(inArray(users.id, ids), eq(organizationMemberships.organizationId, orgId)))
      : [];
    return {
      submissionId,
      edits: edits.map((e) => ({
        at: e.at,
        by: names.find((n) => n.id === e.byUserId)?.name ?? null,
        changes: e.changes,
      })),
    };
  }
}
