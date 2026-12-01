import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import {
  opsForms,
  opsFormSubmissions,
  opsStockItems,
  opsStockReservations,
  type OpsFieldDefinition,
} from '../../core/database/schema/operations.js';
import {
  PROCESS_END,
  PROCESS_STOP,
  processInstances,
  processSteps,
  processTemplates,
  taskEvents,
} from '../../core/database/schema/task_engine.js';
import {
  asText,
  plainAnswer,
} from '../operations/forms/computed-fields.util.js';
import { evaluateNextRules } from './utils/rules.util.js';
import {
  describeCondition,
  readGate,
  readVerify,
  unmetGate,
} from './utils/gate.util.js';
import { isTaskManager } from './utils/access.util.js';

const OPEN = ['todo', 'in_progress', 'blocked', 'on_hold'] as (
  'todo' | 'in_progress' | 'blocked' | 'on_hold'
)[];
type Step = typeof processSteps.$inferSelect;

export interface RecordsViewer {
  userId: string;
  role: string;
}

export interface RecordsQuery {
  q?: string;
  stepKey?: string;
  status?: 'running' | 'done' | 'stopped' | 'all';
  /** Rows whose open task is assigned to this person. */
  doerId?: string;
  limit?: number;
  offset?: number;
}

/** Answer label map for a form's top-level questions. */
function labelsOf(fields: OpsFieldDefinition[]): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      if (f.key) out.set(f.key, f.label || f.key);
      if (f.type === 'group' && !f.repeatFromField && f.repeatMode !== 'manual')
        walk(f.fields);
    }
  };
  walk(fields);
  return out;
}

/** A shown cell: plain value, or null ("Not available" on screen). */
function cell(raw: unknown): string | number | boolean | null {
  const v = plainAnswer(raw);
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string')
    return v;
  if (Array.isArray(v))
    return v.length ? v.map((x) => asText(plainAnswer(x))).join(', ') : null;
  return null;
}

/**
 * Records board for any chain: one row per item with the owner's columns,
 * current step, doer, pending since and next action; top cards count items
 * waiting at each step. The record page shows everything linked to one item.
 */
@Injectable()
export class TaskEngineRecordsService {
  constructor(private readonly dbService: DatabaseService) {}

  private get db() {
    return this.dbService.db;
  }

  private async chain(orgId: string, templateId: string) {
    const [template] = await this.db
      .select()
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          eq(processTemplates.id, templateId),
          isNull(processTemplates.deletedAt),
        ),
      )
      .limit(1);
    if (!template) throw new NotFoundException('Chain not found');
    const steps = await this.db
      .select()
      .from(processSteps)
      .where(eq(processSteps.templateId, template.id))
      .orderBy(asc(processSteps.seq));
    const [form] = template.startFormId
      ? await this.db
          .select({
            id: opsForms.id,
            name: opsForms.name,
            fields: opsForms.fields,
            settings: opsForms.settings,
          })
          .from(opsForms)
          .where(eq(opsForms.id, template.startFormId))
          .limit(1)
      : [];
    return { template, steps, form: form ?? null };
  }

  /** Non-managers see only their own records: started, owned or worked on by them. */
  private ownScope(
    viewer: RecordsViewer,
    ownerKey: string | null,
  ): SQL | undefined {
    if (isTaskManager(viewer.role)) return undefined;
    const parts: SQL[] = [
      sql`${opsFormSubmissions.submittedBy} = ${viewer.userId}`,
      sql`exists (select 1 from ${tasks} t where t.process_instance_id = ${processInstances.id}
        and t.deleted_at is null and (t.assigned_to_id = ${viewer.userId}
        or t.candidate_user_ids @> ${JSON.stringify([viewer.userId])}::jsonb))`,
    ];
    if (ownerKey) {
      const key = ownerKey.replace(/[^A-Za-z0-9_]/g, '');
      parts.push(
        sql`${opsFormSubmissions.payload}->>${key} = ${viewer.userId}`,
      );
    }
    return or(...parts);
  }

  async listRecords(
    orgId: string,
    viewer: RecordsViewer,
    templateId: string,
    query: RecordsQuery = {},
  ) {
    const { template, steps, form } = await this.chain(orgId, templateId);
    const fields = form?.fields ?? [];
    const labels = labelsOf(fields);
    const ownerKey =
      (form?.settings as { ownerFieldKey?: string | null } | null)
        ?.ownerFieldKey ?? null;
    const columnKeys =
      (template.boardColumns?.length
        ? template.boardColumns
        : template.infoFields) ?? [];
    const columns = columnKeys.map((key) => ({
      key,
      label: labels.get(key) ?? key,
    }));
    const status = query.status ?? 'running';
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? 50), 1), 200);
    const offset = Math.max(Math.trunc(query.offset ?? 0), 0);
    const stepId = query.stepKey
      ? (steps.find((s) => s.key === query.stepKey)?.id ?? null)
      : null;
    const needle = (query.q ?? '').trim();
    const scope = this.ownScope(viewer, ownerKey);

    const where = and(
      eq(processInstances.organizationId, orgId),
      eq(processInstances.templateId, template.id),
      status === 'all' ? undefined : eq(processInstances.status, status),
      stepId ? eq(processInstances.currentStepId, stepId) : undefined,
      needle
        ? or(
            sql`${processInstances.subjectKey} ilike ${'%' + needle.toLowerCase() + '%'}`,
            sql`${opsFormSubmissions.payload}::text ilike ${'%' + needle + '%'}`,
          )
        : undefined,
      query.doerId
        ? sql`exists (select 1 from ${tasks} t where t.process_instance_id = ${processInstances.id}
            and t.deleted_at is null and t.status in ('todo','in_progress','blocked','on_hold')
            and t.assigned_to_id = ${query.doerId})`
        : undefined,
      scope,
    );
    const rows = await this.db
      .select({
        id: processInstances.id,
        status: processInstances.status,
        subjectKey: processInstances.subjectKey,
        metadata: processInstances.metadata,
        currentStepId: processInstances.currentStepId,
        startedAt: processInstances.startedAt,
        endedAt: processInstances.endedAt,
        subjectSubmissionId: processInstances.subjectSubmissionId,
        payload: opsFormSubmissions.payload,
        submittedBy: opsFormSubmissions.submittedBy,
      })
      .from(processInstances)
      .leftJoin(
        opsFormSubmissions,
        eq(opsFormSubmissions.id, processInstances.subjectSubmissionId),
      )
      .where(where)
      .orderBy(desc(processInstances.startedAt))
      .limit(limit)
      .offset(offset);
    const [{ n: total } = { n: 0 }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(processInstances)
      .leftJoin(
        opsFormSubmissions,
        eq(opsFormSubmissions.id, processInstances.subjectSubmissionId),
      )
      .where(where);

    // Top cards: items waiting at each step (running, whole chain, own scope).
    const counts = await this.db
      .select({
        stepId: processInstances.currentStepId,
        n: sql<number>`count(*)::int`,
      })
      .from(processInstances)
      .leftJoin(
        opsFormSubmissions,
        eq(opsFormSubmissions.id, processInstances.subjectSubmissionId),
      )
      .where(
        and(
          eq(processInstances.organizationId, orgId),
          eq(processInstances.templateId, template.id),
          eq(processInstances.status, 'running'),
          scope,
        ),
      )
      .groupBy(processInstances.currentStepId);
    const countBy = new Map(counts.map((c) => [c.stepId, c.n]));

    const ids = rows.map((r) => r.id);
    const openTasks = ids.length
      ? await this.db
          .select({
            instanceId: tasks.processInstanceId,
            stepId: tasks.processStepId,
            assignedToId: tasks.assignedToId,
            candidateUserIds: tasks.candidateUserIds,
            createdAt: tasks.createdAt,
            dueAt: tasks.dueAt,
          })
          .from(tasks)
          .where(
            and(
              inArray(tasks.processInstanceId, ids),
              inArray(tasks.status, OPEN),
              isNull(tasks.deletedAt),
            ),
          )
      : [];
    const names = await this.userNames([
      ...openTasks.flatMap((t) => [
        t.assignedToId,
        ...(t.candidateUserIds ?? []),
      ]),
      ...steps.flatMap((s) => s.assigneeUserIds ?? []),
    ]);
    const stepById = new Map(steps.map((s) => [s.id, s]));
    const people = (ids: (string | null | undefined)[]) =>
      [...new Set(ids.filter((x): x is string => !!x))].map(
        (id) => names.get(id) ?? '—',
      );

    return {
      chain: {
        id: template.id,
        name: template.name,
        subjectLabel: template.subjectLabel,
        startFormId: template.startFormId,
      },
      columns,
      steps: steps
        .filter((s) => s.active)
        .map((s) => ({
          key: s.key,
          name: s.name,
          pending: countBy.get(s.id) ?? 0,
        })),
      total,
      rows: rows.map((r) => {
        const payload = r.payload ?? {};
        const step = r.currentStepId
          ? stepById.get(r.currentStepId)
          : undefined;
        const open = openTasks.find((t) => t.instanceId === r.id);
        const next = step ? this.nextOf(step, steps) : null;
        return {
          id: r.id,
          recordId: r.subjectSubmissionId,
          number:
            (typeof r.metadata?.blockNumber === 'string' &&
              r.metadata.blockNumber) ||
            r.subjectKey ||
            null,
          status: r.status,
          startedAt: r.startedAt,
          endedAt: r.endedAt,
          values: Object.fromEntries(
            columns.map((c) => [c.key, cell(payload[c.key])]),
          ),
          currentStep: step ? { key: step.key, name: step.name } : null,
          doers: open
            ? people(
                open.assignedToId
                  ? [open.assignedToId]
                  : (open.candidateUserIds ?? []),
              )
            : [],
          pendingSince: open?.createdAt ?? null,
          dueAt: open?.dueAt ?? null,
          nextAction: next
            ? {
                step: next.name,
                doers: people(next.assigneeUserIds ?? []).slice(0, 3),
              }
            : null,
        };
      }),
    };
  }

  /** The default next step after `step` (what happens once it is done). */
  private nextOf(
    step: Step,
    steps: Step[],
  ): { name: string; assigneeUserIds: string[] } | null {
    const go = evaluateNextRules(step.nextRules, {
      formId: null,
      payload: null,
    });
    if (!go) return null;
    if (go === PROCESS_END) return { name: 'Done', assigneeUserIds: [] };
    if (go === PROCESS_STOP) return { name: 'Stop', assigneeUserIds: [] };
    const s = steps.find((x) => x.key === go);
    return s
      ? { name: s.name, assigneeUserIds: s.assigneeUserIds ?? [] }
      : null;
  }

  /**
   * One item's page: its answers, every entry linked to it (any form), files,
   * the step history, "done when" status, child chains, linked records of other
   * chains and stock held for it.
   */
  async getRecord(orgId: string, viewer: RecordsViewer, instanceId: string) {
    const [instance] = await this.db
      .select()
      .from(processInstances)
      .where(
        and(
          eq(processInstances.organizationId, orgId),
          eq(processInstances.id, instanceId),
        ),
      )
      .limit(1);
    if (!instance) throw new NotFoundException('Record not found');
    const { template, steps, form } = await this.chain(
      orgId,
      instance.templateId,
    );
    const fields = form?.fields ?? [];
    const [subject] = instance.subjectSubmissionId
      ? await this.db
          .select()
          .from(opsFormSubmissions)
          .where(eq(opsFormSubmissions.id, instance.subjectSubmissionId))
          .limit(1)
      : [];
    const payload = subject?.payload ?? {};

    if (!isTaskManager(viewer.role)) {
      const ownerKey =
        (form?.settings as { ownerFieldKey?: string | null } | null)
          ?.ownerFieldKey ?? null;
      const mine =
        subject?.submittedBy === viewer.userId ||
        (ownerKey && plainAnswer(payload[ownerKey]) === viewer.userId) ||
        (
          await this.db
            .select({ id: tasks.id })
            .from(tasks)
            .where(
              and(
                eq(tasks.processInstanceId, instance.id),
                isNull(tasks.deletedAt),
                or(
                  eq(tasks.assignedToId, viewer.userId),
                  sql`${tasks.candidateUserIds} @> ${JSON.stringify([viewer.userId])}::jsonb`,
                ),
              ),
            )
            .limit(1)
        ).length > 0;
      if (!mine) throw new ForbiddenException('This record is not yours');
    }

    const history = await this.db
      .select({
        id: tasks.id,
        stepId: tasks.processStepId,
        status: tasks.status,
        assignedToId: tasks.assignedToId,
        createdAt: tasks.createdAt,
        completedAt: tasks.completedAt,
        dueAt: tasks.dueAt,
      })
      .from(tasks)
      .where(
        and(eq(tasks.processInstanceId, instance.id), isNull(tasks.deletedAt)),
      )
      .orderBy(asc(tasks.createdAt));
    const notes = await this.db
      .select({
        event: taskEvents.event,
        note: taskEvents.note,
        createdAt: taskEvents.createdAt,
      })
      .from(taskEvents)
      .where(
        and(
          eq(taskEvents.instanceId, instance.id),
          sql`${taskEvents.note} is not null`,
        ),
      )
      .orderBy(desc(taskEvents.createdAt))
      .limit(30);

    // Every entry of any form that links to this item.
    const linked = subject
      ? await this.db
          .select({
            id: opsFormSubmissions.id,
            formId: opsFormSubmissions.formId,
            formName: opsForms.name,
            payload: opsFormSubmissions.payload,
            formSnapshot: opsFormSubmissions.formSnapshot,
            submittedBy: opsFormSubmissions.submittedBy,
            createdAt: opsFormSubmissions.createdAt,
            updatedAt: opsFormSubmissions.updatedAt,
          })
          .from(opsFormSubmissions)
          .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
          .where(
            and(
              eq(opsFormSubmissions.organizationId, orgId),
              isNull(opsFormSubmissions.deletedAt),
              ne(opsFormSubmissions.id, subject.id),
              or(
                sql`${opsFormSubmissions.linkedSubmissionIds} @> ${JSON.stringify([subject.id])}::jsonb`,
                sql`${opsFormSubmissions.payload}::text like ${'%' + subject.id + '%'}`,
              ),
            ),
          )
          .orderBy(asc(opsFormSubmissions.createdAt))
          .limit(300)
      : [];

    // Child chains (per linked entry) and linked records of other chains.
    const children = await this.db
      .select({
        id: processInstances.id,
        templateId: processInstances.templateId,
        templateName: processTemplates.name,
        status: processInstances.status,
        currentStepName: processSteps.name,
        subjectKey: processInstances.subjectKey,
        metadata: processInstances.metadata,
        subjectSubmissionId: processInstances.subjectSubmissionId,
      })
      .from(processInstances)
      .innerJoin(
        processTemplates,
        eq(processTemplates.id, processInstances.templateId),
      )
      .leftJoin(
        processSteps,
        eq(processSteps.id, processInstances.currentStepId),
      )
      .where(
        and(
          eq(processInstances.organizationId, orgId),
          or(
            eq(processInstances.parentInstanceId, instance.id),
            linked.length
              ? and(
                  ne(processInstances.templateId, instance.templateId),
                  inArray(
                    processInstances.subjectSubmissionId,
                    linked.map((l) => l.id),
                  ),
                )
              : undefined,
          ),
        ),
      );
    const parent = instance.parentInstanceId
      ? ((
          await this.db
            .select({
              id: processInstances.id,
              templateName: processTemplates.name,
              status: processInstances.status,
              subjectKey: processInstances.subjectKey,
              metadata: processInstances.metadata,
            })
            .from(processInstances)
            .innerJoin(
              processTemplates,
              eq(processTemplates.id, processInstances.templateId),
            )
            .where(eq(processInstances.id, instance.parentInstanceId))
            .limit(1)
        )[0] ?? null)
      : null;

    const reservations = subject
      ? await this.db
          .select({
            id: opsStockReservations.id,
            itemId: opsStockReservations.itemId,
            itemName: opsStockItems.name,
            unit: opsStockItems.unit,
            qty: opsStockReservations.qty,
            status: opsStockReservations.status,
            createdAt: opsStockReservations.createdAt,
            releasedAt: opsStockReservations.releasedAt,
            releaseReason: opsStockReservations.releaseReason,
          })
          .from(opsStockReservations)
          .innerJoin(
            opsStockItems,
            eq(opsStockItems.id, opsStockReservations.itemId),
          )
          .where(eq(opsStockReservations.recordSubmissionId, subject.id))
          .orderBy(desc(opsStockReservations.createdAt))
      : [];

    const names = await this.userNames([
      subject?.submittedBy,
      ...history.map((h) => h.assignedToId),
      ...linked.map((l) => l.submittedBy),
    ]);
    const stepById = new Map(steps.map((s) => [s.id, s]));
    const current = instance.currentStepId
      ? stepById.get(instance.currentStepId)
      : undefined;
    const actions = subject
      ? await this.formsLinkingTo(orgId, subject.formId, current)
      : [];
    const labels = labelsOf(fields);
    const gate = current ? readGate(current) : null;
    const label = (
      m: Record<string, unknown> | null | undefined,
      key: string | null,
    ) => (typeof m?.blockNumber === 'string' && m.blockNumber) || key || null;

    return {
      id: instance.id,
      chain: {
        id: template.id,
        name: template.name,
        subjectLabel: template.subjectLabel,
      },
      number: label(instance.metadata, instance.subjectKey),
      status: instance.status,
      startedAt: instance.startedAt,
      endedAt: instance.endedAt,
      record: subject
        ? {
            id: subject.id,
            formId: subject.formId,
            formName: form?.name ?? null,
            submittedBy: names.get(subject.submittedBy ?? '') ?? null,
            createdAt: subject.createdAt,
            updatedAt: subject.updatedAt,
            fields,
            payload,
          }
        : null,
      currentStep: current
        ? {
            key: current.key,
            name: current.name,
            verify: !!readVerify(current),
            doneWhen: gate
              ? gate.all.map((c) => ({
                  text: describeCondition(
                    c,
                    payload,
                    (k) => labels.get(k) ?? k,
                  ),
                  met: unmetGate({ on: true, all: [c] }, payload).length === 0,
                }))
              : [],
          }
        : null,
      history: history.map((h) => ({
        step: stepById.get(h.stepId ?? '')?.name ?? null,
        status: h.status,
        by: h.assignedToId ? (names.get(h.assignedToId) ?? null) : null,
        createdAt: h.createdAt,
        completedAt: h.completedAt,
        dueAt: h.dueAt,
      })),
      notes,
      linkedEntries: linked.map((l) => ({
        id: l.id,
        formId: l.formId,
        formName: l.formName,
        fields: l.formSnapshot,
        payload: l.payload,
        submittedBy: l.submittedBy ? (names.get(l.submittedBy) ?? null) : null,
        createdAt: l.createdAt,
        edited: l.updatedAt.getTime() - l.createdAt.getTime() > 1000,
      })),
      parent: parent
        ? {
            id: parent.id,
            chain: parent.templateName,
            status: parent.status,
            number: label(parent.metadata, parent.subjectKey),
          }
        : null,
      linkedRecords: children.map((c) => ({
        id: c.id,
        chain: c.templateName,
        status: c.status,
        currentStep: c.currentStepName,
        number: label(c.metadata, c.subjectKey),
        child: true,
      })),
      actions,
      stockHeld: reservations.map((r) => ({ ...r, qty: Number(r.qty) })),
    };
  }

  /**
   * Forms the owner can fill for this record from its page: every published form
   * with a lookup to the record's form (the current step's forms first).
   */
  private async formsLinkingTo(
    orgId: string,
    recordFormId: string,
    current: Step | undefined,
  ) {
    const forms = await this.db
      .select({ id: opsForms.id, name: opsForms.name, fields: opsForms.fields })
      .from(opsForms)
      .where(
        and(
          eq(opsForms.organizationId, orgId),
          eq(opsForms.status, 'published'),
          isNull(opsForms.deletedAt),
          sql`${opsForms.fields}::text like ${'%' + recordFormId + '%'}`,
        ),
      );
    const out: {
      formId: string;
      formName: string;
      linkKey: string;
      currentStep: boolean;
    }[] = [];
    for (const f of forms) {
      const link = ((f.fields ?? []) as OpsFieldDefinition[]).find(
        (x) =>
          x.type === 'lookup' && x.referenceFormId === recordFormId && x.key,
      );
      if (!link) continue;
      out.push({
        formId: f.id,
        formName: f.name,
        linkKey: link.key,
        currentStep: !!current?.formIds?.includes(f.id),
      });
    }
    return out.sort(
      (a, b) =>
        Number(b.currentStep) - Number(a.currentStep) ||
        a.formName.localeCompare(b.formName),
    );
  }

  private async userNames(
    ids: (string | null | undefined)[],
  ): Promise<Map<string, string>> {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    if (!list.length) return new Map();
    const rows = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, list));
    return new Map(rows.map((r) => [r.id, r.name ?? '—']));
  }
}
