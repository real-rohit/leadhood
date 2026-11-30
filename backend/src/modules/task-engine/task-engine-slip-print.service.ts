import { Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  opsForms,
  opsFormSubmissions,
  type OpsFieldDefinition,
} from '../../core/database/schema/operations.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import {
  processInstances,
  processSteps,
  processTemplates,
} from '../../core/database/schema/task_engine.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { TaskEngineHistoryService } from './task-engine-history.service.js';
import { TaskEngineLanguageService } from './task-engine-language.service.js';
import { TeError, tr } from './i18n/translate.js';
import { canActOnTask, isOwnerRole, isTaskManager } from './utils/access.util.js';
import { loadTeamPowers, taskInPeople } from './utils/team-powers.util.js';
import { itemLabelOf } from './utils/work-history.util.js';
import {
  buildSlipPrintDoc,
  slipAnswerLines,
  slipPrintText,
  type SlipPrintDoc,
} from './utils/slip-print.util.js';

export interface SlipPrintViewer {
  userId: string;
  role: string;
}

export interface SlipPrintResult extends SlipPrintDoc {
  /** The same slip as plain text (share / MCP). */
  text: string;
  submissionId: string | null;
  taskId: string | null;
}

/** "20-11-2026 14:05" in the org's zone (digits only, so every language reads it). */
function stamp(d: Date, timeZone: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute}`;
}

/**
 * A worker's slip (or a task with no slip yet) as a print document for a pocket
 * Bluetooth printer. The app draws it; reprint from History uses the same call.
 */
@Injectable()
export class TaskEngineSlipPrintService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly settings: TaskEngineSettingsService,
    private readonly history: TaskEngineHistoryService,
    private readonly language: TaskEngineLanguageService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  private async businessName(orgId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, orgId))
      .limit(1);
    return row?.name?.trim() || null;
  }

  private qrFor(instanceId: string | null | undefined): string | null {
    if (!instanceId) return null;
    const base = (process.env.FRONTEND_URL || 'https://app.ventaiq.ai').replace(/\/+$/, '');
    return `${base}/dashboard/operations/blocks/${instanceId}`;
  }

  /** Own slip, a task of mine it closed, a manager, or someone whose History / team covers the filler. */
  private async maySee(
    orgId: string,
    v: SlipPrintViewer,
    personId: string | null,
    task: { assignedToId: string | null; candidateUserIds: string[] | null } | null,
  ): Promise<boolean> {
    if (isOwnerRole(v.role) || isTaskManager(v.role)) return true;
    if (personId && personId === v.userId) return true;
    if (task && canActOnTask(task, v.userId, v.role)) return true;
    const powers = await loadTeamPowers(this.db, orgId, v.userId);
    const team = [...powers.seeIds, ...powers.fillIds];
    if (personId && team.includes(personId)) return true;
    if (task && taskInPeople(task, team)) return true;
    const a = await this.history.accessOf(orgId, v);
    if (a.all) return true;
    return !!personId && !!a.teamIds?.includes(personId);
  }

  async forSubmission(orgId: string, v: SlipPrintViewer, submissionId: string): Promise<SlipPrintResult> {
    const [row] = await this.db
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
      .where(
        and(
          eq(opsFormSubmissions.id, submissionId),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new TeError('slipPrint.notFound', {}, 'notFound');
    const [task] = await this.db
      .select({
        id: tasks.id,
        assignedToId: tasks.assignedToId,
        candidateUserIds: tasks.candidateUserIds,
        instanceId: tasks.processInstanceId,
        stepName: processSteps.name,
        recordKey: processInstances.subjectKey,
        subjectLabel: processTemplates.subjectLabel,
      })
      .from(tasks)
      .leftJoin(processSteps, eq(processSteps.id, tasks.processStepId))
      .leftJoin(processInstances, eq(processInstances.id, tasks.processInstanceId))
      .leftJoin(processTemplates, eq(processTemplates.id, processInstances.templateId))
      .where(and(eq(tasks.organizationId, orgId), eq(tasks.formSubmissionId, submissionId)))
      .limit(1);
    if (!(await this.maySee(orgId, v, row.personId, task ?? null)))
      throw new TeError('slipPrint.notYours', {}, 'forbidden');

    const [s, tz, lang, name] = await Promise.all([
      this.settings.get(orgId),
      loadOrgTimezone(this.db, orgId),
      this.language.forUser(orgId, v.userId),
      this.businessName(orgId),
    ]);
    const sp = s.slipPrint;
    if (!sp.enabled) throw new TeError('slipPrint.off', {}, 'bad');
    const fields = (row.snapshot?.length ? row.snapshot : row.fields) as OpsFieldDefinition[];
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    const item = itemLabelOf(fields, payload, task?.recordKey);
    const picked = sp.allAnswers ? null : s.workHistory.cardKeys[row.formId] ?? null;
    let answers = slipAnswerLines(fields, payload, picked);
    // The item's own answer is already printed at the top.
    if (item.key && item.label && !task?.recordKey)
      answers = answers.filter((l) => !(l.t === 'kv' && l.value === item.label));
    const doc = buildSlipPrintDoc({
      id: row.id,
      businessName: sp.showBusinessName ? name : null,
      headerLine: sp.headerLine,
      footerLine: sp.footerLine,
      heading: task?.stepName ? `${task.stepName} · ${row.formName}` : row.formName,
      item: item.label
        ? { label: task?.subjectLabel?.trim() || tr(lang, 'slipPrint.item'), value: item.label }
        : null,
      answers,
      byLine: [row.personName, stamp(row.createdAt, tz)].filter(Boolean).join(' · '),
      qr: sp.showQr ? this.qrFor(task?.instanceId) : null,
    });
    return { ...doc, text: slipPrintText(doc), submissionId: row.id, taskId: task?.id ?? null };
  }

  /** A task: its filled slip when it has one, else the task card (title, item, step, due). */
  async forTask(orgId: string, v: SlipPrintViewer, taskId: string): Promise<SlipPrintResult> {
    const [t] = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        dueAt: tasks.dueAt,
        createdAt: tasks.createdAt,
        assignedToId: tasks.assignedToId,
        candidateUserIds: tasks.candidateUserIds,
        submissionId: tasks.formSubmissionId,
        instanceId: tasks.processInstanceId,
        stepName: processSteps.name,
        recordKey: processInstances.subjectKey,
        subjectLabel: processTemplates.subjectLabel,
        personName: users.name,
      })
      .from(tasks)
      .leftJoin(processSteps, eq(processSteps.id, tasks.processStepId))
      .leftJoin(processInstances, eq(processInstances.id, tasks.processInstanceId))
      .leftJoin(processTemplates, eq(processTemplates.id, processInstances.templateId))
      .leftJoin(users, eq(users.id, tasks.assignedToId))
      .where(and(eq(tasks.id, taskId), eq(tasks.organizationId, orgId), isNull(tasks.deletedAt)))
      .limit(1);
    if (!t) throw new TeError('task.notFound', {}, 'notFound');
    if (t.submissionId) return this.forSubmission(orgId, v, t.submissionId);
    if (!(await this.maySee(orgId, v, null, t)))
      throw new TeError('slipPrint.notYours', {}, 'forbidden');

    const [s, tz, lang, name] = await Promise.all([
      this.settings.get(orgId),
      loadOrgTimezone(this.db, orgId),
      this.language.forUser(orgId, v.userId),
      this.businessName(orgId),
    ]);
    const sp = s.slipPrint;
    if (!sp.enabled) throw new TeError('slipPrint.off', {}, 'bad');
    const extra: { label: string; value: string }[] = [];
    if (t.stepName) extra.push({ label: tr(lang, 'slipPrint.step'), value: t.stepName });
    if (t.dueAt) extra.push({ label: tr(lang, 'slipPrint.due'), value: stamp(t.dueAt, tz) });
    const note = t.description?.trim();
    const doc = buildSlipPrintDoc({
      id: t.id,
      businessName: sp.showBusinessName ? name : null,
      headerLine: sp.headerLine,
      footerLine: sp.footerLine,
      heading: t.title,
      item: t.recordKey
        ? { label: t.subjectLabel?.trim() || tr(lang, 'slipPrint.item'), value: t.recordKey }
        : null,
      extra,
      answers: note ? [{ t: 'text', text: note }] : [],
      byLine: [t.personName, stamp(t.createdAt, tz)].filter(Boolean).join(' · '),
      qr: sp.showQr ? this.qrFor(t.instanceId) : null,
    });
    return { ...doc, text: slipPrintText(doc), submissionId: null, taskId: t.id };
  }
}
