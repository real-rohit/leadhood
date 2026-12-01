import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, notInArray, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  opsForms,
  opsFormSubmissions,
  opsFormSubmissionVersions,
  type OpsFieldDefinition,
} from '../../core/database/schema/operations.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  processInstances,
  processSteps,
  processTemplates,
} from '../../core/database/schema/task_engine.js';
import { resolveTeamDataScope } from '../../core/auth/rbac/scope.util.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import {
  OPS_SUBMISSION_UPDATED_EVENT,
  type OpsSubmissionEvent,
} from '../operations/forms/forms.service.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { TaskEngineNotifierService } from './task-engine-notifier.service.js';
import { isOwnerRole, isTaskManager } from './utils/access.util.js';
import { loadTeamPowers } from './utils/team-powers.util.js';
import { tr } from './i18n/translate.js';
import {
  HISTORY_KINDS,
  HISTORY_SORTS,
  cardAnswers,
  editChanges,
  historyRange,
  itemLabelOf,
  type HistoryKind,
  type HistorySort,
} from './utils/work-history.util.js';

export interface HistoryViewer {
  userId: string;
  role: string;
}

export interface HistoryQuery {
  kind?: string;
  from?: string;
  to?: string;
  q?: string;
  sort?: string;
  stepId?: string;
  formId?: string;
  /** me (default) · team · all · a user id. */
  who?: string;
  page?: number;
  limit?: number;
}

export interface HistoryItem {
  id: string;
  kind: HistoryKind;
  at: string;
  person: { id: string | null; name: string | null };
  title: string;
  item: string | null;
  stepName: string | null;
  formId: string | null;
  formName: string | null;
  submissionId: string | null;
  taskId: string | null;
  late: boolean | null;
  answers: { label: string; value: string }[];
  edited: boolean;
  photos: number;
  canEdit: boolean;
  /** Print / reprint on a pocket Bluetooth printer (owner's Slip printing switch). */
  canPrint: boolean;
}

type StageForm = { stepId: string; stepName: string; chainName: string };

const TASK_KIND: Record<string, string> = {
  checklist: 'checklist',
  delegation: 'delegation',
  help_slip: 'help_slip',
};

const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * History on Tasks (docs/my-done-work-plan.md): a person's done work by kind and
 * day, built from the slips they submitted (stage forms and other forms) and the
 * tasks they closed (checklist, delegation, help slip). Who sees whom: own with
 * the `history` access area, the team their team role sees, everyone with
 * `historyAll`. Read only; editing a slip goes through the forms API as today.
 */
@Injectable()
export class TaskEngineHistoryService {
  private readonly logger = new Logger(TaskEngineHistoryService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly settings: TaskEngineSettingsService,
    private readonly notifier: TaskEngineNotifierService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /** What this person may see in History. */
  async accessOf(orgId: string, v: HistoryViewer) {
    const [own, all] = await Promise.all([
      this.settings.can(orgId, v.userId, v.role, 'history'),
      this.settings.can(orgId, v.userId, v.role, 'historyAll'),
    ]);
    if (all) return { own: true, all: true, teamIds: null as string[] | null };
    if (!own) return { own: false, all: false, teamIds: [] as string[] };
    const ids = new Set<string>();
    const powers = await loadTeamPowers(this.db, orgId, v.userId);
    powers.seeIds.forEach((id) => ids.add(id));
    if (isTaskManager(v.role)) {
      const scope = await resolveTeamDataScope(this.db, orgId, v);
      if (scope.unrestricted) return { own: true, all: true, teamIds: null };
      scope.assignedUserIds.forEach((id) => ids.add(id));
    }
    ids.delete(v.userId);
    return { own: true, all: false, teamIds: [...ids] };
  }

  /** The people a query covers; null = everyone. Throws when not allowed. */
  private async people(orgId: string, v: HistoryViewer, who?: string): Promise<string[] | null> {
    const a = await this.accessOf(orgId, v);
    if (!a.own) throw new ForbiddenException('History is not turned on for you');
    const w = (who ?? 'me').trim() || 'me';
    if (w === 'me') return [v.userId];
    if (w === 'all') {
      if (!a.all) throw new ForbiddenException('You can see only your own History');
      return null;
    }
    if (w === 'team') return a.all ? null : [v.userId, ...(a.teamIds ?? [])];
    if (w === v.userId || a.all || a.teamIds?.includes(w)) return [w];
    throw new ForbiddenException('You cannot see this person’s History');
  }

  /** Forms used by a chain step → that step (active chains first). */
  private async stageForms(orgId: string): Promise<Map<string, StageForm>> {
    const rows = await this.db
      .select({
        stepId: processSteps.id,
        stepName: processSteps.name,
        formIds: processSteps.formIds,
        chainName: processTemplates.name,
        active: processTemplates.active,
      })
      .from(processSteps)
      .innerJoin(processTemplates, eq(processTemplates.id, processSteps.templateId))
      .where(and(eq(processSteps.organizationId, orgId), isNull(processTemplates.deletedAt)))
      .orderBy(desc(processTemplates.active), asc(processSteps.seq));
    const out = new Map<string, StageForm>();
    for (const r of rows) {
      for (const id of r.formIds ?? []) {
        if (!out.has(id)) out.set(id, { stepId: r.stepId, stepName: r.stepName, chainName: r.chainName });
      }
    }
    return out;
  }

  private async range(orgId: string, from?: string, to?: string) {
    const tz = await loadOrgTimezone(this.db, orgId);
    return historyRange(from, to, tz);
  }

  private slipWhere(
    orgId: string,
    people: string[] | null,
    r: { start: Date; end: Date },
    kind: 'stage' | 'form',
    stageIds: string[],
  ): SQL[] {
    const w: SQL[] = [
      eq(opsFormSubmissions.organizationId, orgId),
      isNull(opsFormSubmissions.deletedAt),
      gte(opsFormSubmissions.createdAt, r.start),
      lt(opsFormSubmissions.createdAt, r.end),
      sql`${opsFormSubmissions.submittedBy} is not null`,
    ];
    if (people) w.push(inArray(opsFormSubmissions.submittedBy, people.length ? people : ['00000000-0000-0000-0000-000000000000']));
    if (kind === 'stage') {
      w.push(inArray(opsFormSubmissions.formId, stageIds.length ? stageIds : ['00000000-0000-0000-0000-000000000000']));
    } else if (stageIds.length) {
      w.push(notInArray(opsFormSubmissions.formId, stageIds));
    }
    return w;
  }

  private taskWhere(orgId: string, people: string[] | null, r: { start: Date; end: Date }, kind: string): SQL[] {
    const w: SQL[] = [
      eq(tasks.organizationId, orgId),
      isNull(tasks.deletedAt),
      eq(tasks.status, 'done'),
      eq(tasks.workKind, kind as any),
      gte(tasks.completedAt, r.start),
      lt(tasks.completedAt, r.end),
    ];
    if (people) w.push(inArray(tasks.assignedToId, people.length ? people : ['00000000-0000-0000-0000-000000000000']));
    return w;
  }

  /** Counts per tab, per stage, per form and per person for the chosen days. */
  async summary(orgId: string, v: HistoryViewer, q: HistoryQuery) {
    const access = await this.accessOf(orgId, v);
    const people = await this.people(orgId, v, q.who);
    const r = await this.range(orgId, q.from, q.to);
    const stage = await this.stageForms(orgId);
    const stageIds = [...stage.keys()];

    const slipCount = async (kind: 'stage' | 'form') => {
      const rows = await this.db
        .select({
          formId: opsFormSubmissions.formId,
          formName: opsForms.name,
          person: opsFormSubmissions.submittedBy,
          n: sql<number>`count(*)::int`,
        })
        .from(opsFormSubmissions)
        .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
        .where(and(...this.slipWhere(orgId, people, r, kind, stageIds)))
        .groupBy(opsFormSubmissions.formId, opsForms.name, opsFormSubmissions.submittedBy);
      return rows;
    };
    const [stageRows, formRows, taskRows] = await Promise.all([
      slipCount('stage'),
      slipCount('form'),
      this.db
        .select({ kind: tasks.workKind, person: tasks.assignedToId, n: sql<number>`count(*)::int` })
        .from(tasks)
        .where(
          and(
            eq(tasks.organizationId, orgId),
            isNull(tasks.deletedAt),
            eq(tasks.status, 'done'),
            inArray(tasks.workKind, Object.keys(TASK_KIND) as any),
            gte(tasks.completedAt, r.start),
            lt(tasks.completedAt, r.end),
            ...(people ? [inArray(tasks.assignedToId, people.length ? people : ['00000000-0000-0000-0000-000000000000'])] : []),
          ),
        )
        .groupBy(tasks.workKind, tasks.assignedToId),
    ]);

    const kinds: Record<HistoryKind, number> = { stage: 0, form: 0, checklist: 0, delegation: 0, help_slip: 0 };
    const byPerson = new Map<string, number>();
    const add = (person: string | null, n: number) => {
      if (person) byPerson.set(person, (byPerson.get(person) ?? 0) + n);
    };
    const steps = new Map<string, { id: string; name: string; count: number }>();
    for (const row of stageRows) {
      kinds.stage += row.n;
      add(row.person, row.n);
      const s = stage.get(row.formId);
      if (!s) continue;
      const cur = steps.get(s.stepId) ?? { id: s.stepId, name: s.stepName, count: 0 };
      cur.count += row.n;
      steps.set(s.stepId, cur);
    }
    const forms = new Map<string, { id: string; name: string; count: number }>();
    for (const row of formRows) {
      kinds.form += row.n;
      add(row.person, row.n);
      const cur = forms.get(row.formId) ?? { id: row.formId, name: row.formName, count: 0 };
      cur.count += row.n;
      forms.set(row.formId, cur);
    }
    for (const row of taskRows) {
      const k = TASK_KIND[row.kind ?? ''] as HistoryKind | undefined;
      if (!k) continue;
      kinds[k] += row.n;
      add(row.person, row.n);
    }

    // People this viewer may pick (for the "Who" picker) and today's counts per person.
    const pickIds = access.all ? null : [v.userId, ...(access.teamIds ?? [])];
    const memberRows = await this.db
      .select({ id: users.id, name: users.name })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          isNull(users.deletedAt),
          ...(pickIds ? [inArray(users.id, pickIds)] : []),
        ),
      )
      .orderBy(asc(users.name));
    const names = new Map(memberRows.map((m) => [m.id, m.name]));
    return {
      from: r.fromKey,
      to: r.toKey,
      access: { all: access.all, team: access.all || (access.teamIds?.length ?? 0) > 0 },
      kinds,
      steps: [...steps.values()].sort((a, b) => b.count - a.count),
      forms: [...forms.values()].sort((a, b) => b.count - a.count),
      people: [...byPerson.entries()]
        .map(([id, count]) => ({ id, name: names.get(id) ?? null, count }))
        .sort((a, b) => b.count - a.count),
      members: memberRows.map((m) => ({ id: m.id, name: m.name })),
    };
  }

  /** One page of a tab, newest first by default. */
  async list(orgId: string, v: HistoryViewer, q: HistoryQuery) {
    const kind = (HISTORY_KINDS as readonly string[]).includes(q.kind ?? '')
      ? (q.kind as HistoryKind)
      : 'stage';
    const sort = (HISTORY_SORTS as readonly string[]).includes(q.sort ?? '') ? (q.sort as HistorySort) : 'new';
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 30));
    const page = Math.max(1, Number(q.page) || 1);
    const people = await this.people(orgId, v, q.who);
    const r = await this.range(orgId, q.from, q.to);
    const search = (q.q ?? '').trim().slice(0, 80);
    const manager = isTaskManager(v.role) || isOwnerRole(v.role);

    if (kind === 'stage' || kind === 'form') {
      const stage = await this.stageForms(orgId);
      const stageIds = [...stage.keys()];
      const where = this.slipWhere(orgId, people, r, kind, stageIds);
      if (q.formId) where.push(eq(opsFormSubmissions.formId, q.formId));
      if (kind === 'stage' && q.stepId) {
        const stepForms = [...stage.entries()].filter(([, s]) => s.stepId === q.stepId).map(([id]) => id);
        where.push(
          sql`(exists (select 1 from ${tasks} t where t.form_submission_id = ${opsFormSubmissions.id} and t.process_step_id = ${q.stepId})
            or (not exists (select 1 from ${tasks} t where t.form_submission_id = ${opsFormSubmissions.id})
              and ${opsFormSubmissions.formId} in ${stepForms.length ? stepForms : ['00000000-0000-0000-0000-000000000000']}))`,
        );
      }
      const recordKey = sql<string | null>`(select i.subject_key from ${tasks} t join ${processInstances} i on i.id = t.process_instance_id where t.form_submission_id = ${opsFormSubmissions.id} limit 1)`;
      if (search) {
        where.push(
          sql`(${opsFormSubmissions.payload}::text ilike ${like(search)} or ${opsForms.name} ilike ${like(search)} or coalesce(${recordKey}, '') ilike ${like(search)})`,
        );
      }
      const late = sql`exists (select 1 from ${tasks} t where t.form_submission_id = ${opsFormSubmissions.id} and t.due_at is not null and t.completed_at > t.due_at)`;
      const order =
        sort === 'old'
          ? [asc(opsFormSubmissions.createdAt)]
          : sort === 'late'
            ? [desc(late), desc(opsFormSubmissions.createdAt)]
            : sort === 'item'
              ? [sql`${recordKey} asc nulls last`, desc(opsFormSubmissions.createdAt)]
              : [desc(opsFormSubmissions.createdAt)];
      const [rows, [{ total }]] = await Promise.all([
        this.db
          .select({
            id: opsFormSubmissions.id,
            formId: opsFormSubmissions.formId,
            formName: opsForms.name,
            fields: opsForms.fields,
            snapshot: opsFormSubmissions.formSnapshot,
            payload: opsFormSubmissions.payload,
            createdAt: opsFormSubmissions.createdAt,
            personId: opsFormSubmissions.submittedBy,
            personName: users.name,
          })
          .from(opsFormSubmissions)
          .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
          .leftJoin(users, eq(users.id, opsFormSubmissions.submittedBy))
          .where(and(...where))
          .orderBy(...order)
          .limit(limit)
          .offset((page - 1) * limit),
        this.db
          .select({ total: sql<number>`count(*)::int` })
          .from(opsFormSubmissions)
          .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
          .where(and(...where)),
      ]);
      const ids = rows.map((x) => x.id);
      const [taskRows, editedRows, settings] = await Promise.all([
        ids.length
          ? this.db
              .select({
                id: tasks.id,
                submissionId: tasks.formSubmissionId,
                dueAt: tasks.dueAt,
                completedAt: tasks.completedAt,
                stepName: processSteps.name,
                recordKey: processInstances.subjectKey,
              })
              .from(tasks)
              .leftJoin(processSteps, eq(processSteps.id, tasks.processStepId))
              .leftJoin(processInstances, eq(processInstances.id, tasks.processInstanceId))
              .where(and(eq(tasks.organizationId, orgId), inArray(tasks.formSubmissionId, ids)))
          : [],
        ids.length
          ? this.db
              .select({ id: opsFormSubmissionVersions.submissionId })
              .from(opsFormSubmissionVersions)
              .where(inArray(opsFormSubmissionVersions.submissionId, ids))
              .groupBy(opsFormSubmissionVersions.submissionId)
          : [],
        this.settings.get(orgId),
      ]);
      const taskBy = new Map(taskRows.map((t) => [t.submissionId!, t]));
      const edited = new Set(editedRows.map((e) => e.id));
      const items: HistoryItem[] = rows.map((row) => {
        const fields = (row.snapshot?.length ? row.snapshot : row.fields) as OpsFieldDefinition[];
        const payload = (row.payload ?? {}) as Record<string, unknown>;
        const t = taskBy.get(row.id);
        const item = itemLabelOf(fields, payload, t?.recordKey);
        const s = stage.get(row.formId);
        return {
          id: row.id,
          kind,
          at: row.createdAt.toISOString(),
          person: { id: row.personId, name: row.personName },
          title: kind === 'stage' ? (t?.stepName ?? s?.stepName ?? row.formName) : row.formName,
          item: item.label,
          stepName: kind === 'stage' ? (t?.stepName ?? s?.stepName ?? null) : null,
          formId: row.formId,
          formName: row.formName,
          submissionId: row.id,
          taskId: t?.id ?? null,
          late: t?.dueAt && t.completedAt ? t.completedAt > t.dueAt : null,
          answers: cardAnswers(fields, payload, settings.workHistory.cardKeys[row.formId], item.key),
          edited: edited.has(row.id),
          photos: 0,
          canEdit: manager || row.personId === v.userId,
          canPrint: settings.slipPrint.enabled,
        };
      });
      return { kind, from: r.fromKey, to: r.toKey, page, limit, total, items };
    }

    const where = this.taskWhere(orgId, people, r, kind);
    if (search) where.push(sql`(${tasks.title} ilike ${like(search)} or coalesce(${tasks.description}, '') ilike ${like(search)})`);
    const late = sql`(${tasks.dueAt} is not null and ${tasks.completedAt} > ${tasks.dueAt})`;
    const order =
      sort === 'old'
        ? [asc(tasks.completedAt)]
        : sort === 'late'
          ? [desc(late), desc(tasks.completedAt)]
          : sort === 'item'
            ? [asc(tasks.title), desc(tasks.completedAt)]
            : [desc(tasks.completedAt)];
    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: tasks.id,
          title: tasks.title,
          description: tasks.description,
          completedAt: tasks.completedAt,
          dueAt: tasks.dueAt,
          proof: tasks.proof,
          personId: tasks.assignedToId,
          personName: users.name,
        })
        .from(tasks)
        .leftJoin(users, eq(users.id, tasks.assignedToId))
        .where(and(...where))
        .orderBy(...order)
        .limit(limit)
        .offset((page - 1) * limit),
      this.db.select({ total: sql<number>`count(*)::int` }).from(tasks).where(and(...where)),
    ]);
    const canPrint = (await this.settings.get(orgId)).slipPrint.enabled;
    const items: HistoryItem[] = rows.map((row) => ({
      id: row.id,
      kind,
      at: (row.completedAt ?? new Date()).toISOString(),
      person: { id: row.personId, name: row.personName },
      title: row.title,
      item: null,
      stepName: null,
      formId: null,
      formName: null,
      submissionId: null,
      taskId: row.id,
      late: row.dueAt && row.completedAt ? row.completedAt > row.dueAt : null,
      answers: [
        ...(row.proof?.number != null ? [{ label: '#', value: String(row.proof.number) }] : []),
        ...(row.description?.trim()
          ? [{ label: '', value: row.description.trim().slice(0, 120) }]
          : []),
      ].slice(0, 2),
      edited: false,
      photos: row.proof?.files?.length ?? 0,
      canEdit: false,
      canPrint,
    }));
    return { kind, from: r.fromKey, to: r.toKey, page, limit, total, items };
  }

  /**
   * Slips changed after they were submitted (old → new per answer), newest first.
   * Everyone's with `historyAll`; a team viewer sees their team's.
   */
  async edits(orgId: string, v: HistoryViewer, q: HistoryQuery) {
    const a = await this.accessOf(orgId, v);
    if (!a.all && !(a.teamIds?.length)) throw new ForbiddenException('Only the owner or a team lead sees edits');
    const people = await this.people(orgId, v, q.who ?? (a.all ? 'all' : 'team'));
    const r = await this.range(orgId, q.from, q.to);
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 30));
    const page = Math.max(1, Number(q.page) || 1);
    const editor = alias(users, 'editor');
    const owner = alias(users, 'slip_owner');
    const where: SQL[] = [
      eq(opsFormSubmissionVersions.organizationId, orgId),
      gte(opsFormSubmissionVersions.replacedAt, r.start),
      lt(opsFormSubmissionVersions.replacedAt, r.end),
      isNull(opsFormSubmissions.deletedAt),
    ];
    if (people) where.push(inArray(opsFormSubmissionVersions.replacedBy, people.length ? people : ['00000000-0000-0000-0000-000000000000']));
    if (q.formId) where.push(eq(opsFormSubmissionVersions.formId, q.formId));
    const search = (q.q ?? '').trim().slice(0, 80);
    if (search) where.push(sql`(${opsFormSubmissions.payload}::text ilike ${like(search)} or ${opsForms.name} ilike ${like(search)})`);
    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          submissionId: opsFormSubmissionVersions.submissionId,
          version: opsFormSubmissionVersions.version,
          before: opsFormSubmissionVersions.payload,
          fieldsChanged: opsFormSubmissionVersions.fieldsChanged,
          editedAt: opsFormSubmissionVersions.replacedAt,
          editorId: opsFormSubmissionVersions.replacedBy,
          editorName: editor.name,
          formId: opsFormSubmissionVersions.formId,
          formName: opsForms.name,
          fields: opsForms.fields,
          snapshot: opsFormSubmissions.formSnapshot,
          current: opsFormSubmissions.payload,
          submittedAt: opsFormSubmissions.createdAt,
          ownerId: opsFormSubmissions.submittedBy,
          ownerName: owner.name,
        })
        .from(opsFormSubmissionVersions)
        .innerJoin(opsFormSubmissions, eq(opsFormSubmissions.id, opsFormSubmissionVersions.submissionId))
        .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissionVersions.formId))
        .leftJoin(editor, eq(editor.id, opsFormSubmissionVersions.replacedBy))
        .leftJoin(owner, eq(owner.id, opsFormSubmissions.submittedBy))
        .where(and(...where))
        .orderBy(desc(opsFormSubmissionVersions.replacedAt))
        .limit(limit)
        .offset((page - 1) * limit),
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(opsFormSubmissionVersions)
        .innerJoin(opsFormSubmissions, eq(opsFormSubmissions.id, opsFormSubmissionVersions.submissionId))
        .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissionVersions.formId))
        .where(and(...where)),
    ]);
    const ids = [...new Set(rows.map((x) => x.submissionId))];
    const [later, taskRows] = await Promise.all([
      ids.length
        ? this.db
            .select({
              submissionId: opsFormSubmissionVersions.submissionId,
              version: opsFormSubmissionVersions.version,
              payload: opsFormSubmissionVersions.payload,
            })
            .from(opsFormSubmissionVersions)
            .where(inArray(opsFormSubmissionVersions.submissionId, ids))
        : [],
      ids.length
        ? this.db
            .select({ submissionId: tasks.formSubmissionId, recordKey: processInstances.subjectKey, stepName: processSteps.name })
            .from(tasks)
            .leftJoin(processInstances, eq(processInstances.id, tasks.processInstanceId))
            .leftJoin(processSteps, eq(processSteps.id, tasks.processStepId))
            .where(and(eq(tasks.organizationId, orgId), inArray(tasks.formSubmissionId, ids)))
        : [],
    ]);
    const versionPayload = new Map(later.map((l) => [`${l.submissionId}:${l.version}`, l.payload]));
    const taskBy = new Map(taskRows.map((t) => [t.submissionId!, t]));
    const items = rows.map((row) => {
      const fields = (row.snapshot?.length ? row.snapshot : row.fields) as OpsFieldDefinition[];
      const after = (versionPayload.get(`${row.submissionId}:${row.version + 1}`) ?? row.current ?? {}) as Record<string, unknown>;
      const before = (row.before ?? {}) as Record<string, unknown>;
      const t = taskBy.get(row.submissionId);
      return {
        id: `${row.submissionId}:${row.version}`,
        submissionId: row.submissionId,
        formId: row.formId,
        formName: row.formName,
        item: itemLabelOf(fields, after, t?.recordKey).label,
        stepName: t?.stepName ?? null,
        editedAt: row.editedAt.toISOString(),
        editor: { id: row.editorId, name: row.editorName },
        owner: { id: row.ownerId, name: row.ownerName },
        submittedAt: row.submittedAt.toISOString(),
        hoursAfterSubmit: Math.max(0, Math.round((row.editedAt.getTime() - row.submittedAt.getTime()) / 36e5)),
        changes: editChanges(fields, before, after, row.fieldsChanged),
      };
    });
    return { from: r.fromKey, to: r.toKey, page, limit, total, items };
  }

  /**
   * Optional alert (owner setting, off by default): someone changed a slip older
   * than N days. Not a limit — the edit is already saved; the owner just hears of it.
   */
  @OnEvent(OPS_SUBMISSION_UPDATED_EVENT, { async: true })
  async onSlipEdited(e: OpsSubmissionEvent) {
    try {
      if (!e.actorId) return;
      const s = await this.settings.get(e.organizationId);
      const days = s.workHistory.editAlertDays;
      if (!days) return;
      const [row] = await this.db
        .select({
          createdAt: opsFormSubmissions.createdAt,
          formName: opsForms.name,
          actorName: users.name,
          actorRole: organizationMemberships.role,
        })
        .from(opsFormSubmissions)
        .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
        .leftJoin(users, eq(users.id, sql`${e.actorId}::uuid`))
        .leftJoin(
          organizationMemberships,
          and(
            eq(organizationMemberships.userId, sql`${e.actorId}::uuid`),
            eq(organizationMemberships.organizationId, e.organizationId),
          ),
        )
        .where(eq(opsFormSubmissions.id, e.submissionId))
        .limit(1);
      if (!row || isOwnerRole(String(row.actorRole ?? ''))) return;
      const ageDays = Math.floor((e.at.getTime() - row.createdAt.getTime()) / 864e5);
      if (ageDays < days) return;
      const owners = await this.db
        .select({ id: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, e.organizationId),
            eq(organizationMemberships.role, 'owner'),
            ne(organizationMemberships.userId, e.actorId),
          ),
        );
      if (!owners.length) return;
      const vars = { name: row.actorName ?? '—', form: row.formName, days: ageDays };
      await this.notifier.notify(
        { orgId: e.organizationId, settings: s, timeZone: await loadOrgTimezone(this.db, e.organizationId) },
        owners.map((o) => o.id),
        {
          kind: 'old_slip_edited',
          channels: ['inapp'],
          title: (lang) => tr(lang, 'workHistory.oldEditTitle'),
          text: (lang) => tr(lang, 'workHistory.oldEditText', vars),
        },
      );
    } catch (err: any) {
      this.logger.warn(`Old-slip edit alert failed: ${err?.message || err}`);
    }
  }
}
