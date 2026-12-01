import { readGate, readVerify } from './utils/gate.util.js';
import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { opsForms } from '../../core/database/schema/operations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import {
  processInstances,
  PROCESS_END,
  PROCESS_STOP,
  type TaskEngineLanguage,
} from '../../core/database/schema/task_engine.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import {
  TaskEngineTemplatesService,
  type ChangeActor,
} from './task-engine-templates.service.js';
import { FMS_TASK_TYPE, TaskEngineService } from './task-engine.service.js';
import { TeError, tr, type MessageKey } from './i18n/translate.js';
import { readDecision } from './utils/decision.util.js';
import { hiddenSubjectField } from './utils/subjects.util.js';
import { inScope, type GroupScope } from './utils/group-scope.util.js';

export type HealthSeverity = 'blocker' | 'warning' | 'info';

/**
 * What a fix needs from the owner:
 * - move_tasks: pick a step (options) — the check's tasks move there
 * - resync_people: nothing — the tasks go to the step's people
 * - keep_old_form: nothing — the removed form closes tasks opened before it left
 * - replay_slips: nothing — the slips run through the chain again (replay_chain_slips)
 * - close_tasks: nothing — open tasks on ended blocks close as skipped
 * - open_step / open_form: nothing to run; the screen opens the step or form
 */
export type HealthFixKind =
  | 'move_tasks'
  | 'resync_people'
  | 'keep_old_form'
  | 'replay_slips'
  | 'close_tasks'
  | 'open_step'
  | 'open_form';

export interface HealthCheck {
  /** Stable for one problem: `<kind>:<step or form>` — sent back to fix it. */
  id: string;
  kind: string;
  severity: HealthSeverity;
  title: string;
  count: number;
  stepKey?: string;
  formId?: string;
  sample: { taskId?: string; block?: string; label?: string }[];
  fix?: {
    kind: HealthFixKind;
    options?: { value: string; label: string }[];
  };
}

const OPEN_OR_HELD = ['todo', 'in_progress', 'blocked', 'on_hold'];
const SAMPLE = 10;
/** Missed slips list every slip (up to this), so the owner can hand them on. */
const MISSED_SAMPLE = 100;
const MISSED_DAYS = 14;
/** A shared ("anyone") step with this many late tasks gets a "name one owner" hint. */
const SHARED_LATE_MIN = 5;

type Template = Awaited<ReturnType<TaskEngineTemplatesService['getTemplate']>>;

/**
 * Chain Health (docs/task-engine-chain-safety-plan.md §3.1): every problem in
 * one chain that can strand or slow work, each with a fix the owner can run.
 * The web card and the MCP tools read the same list.
 */
/** The menu badge asks on every page load; health changes slowly. */
const SUMMARY_TTL_MS = 60_000;

type HealthSummaryRow = {
  templateId: string;
  name: string;
  blockers: number;
  warnings: number;
};

@Injectable()
export class TaskEngineHealthService {
  private readonly summaryCache = new Map<
    string,
    { at: number; value: Promise<HealthSummaryRow[]> }
  >();

  constructor(
    private readonly dbService: DatabaseService,
    private readonly templates: TaskEngineTemplatesService,
    private readonly engine: TaskEngineService,
    private readonly settingsService: TaskEngineSettingsService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  async check(orgId: string, templateId: string): Promise<HealthCheck[]> {
    const template = await this.templates.getTemplate(orgId, templateId);
    const lang = (await this.settingsService.get(orgId)).language;
    const t = (key: MessageKey, p: Record<string, string | number> = {}) =>
      tr(lang, key, p);
    const stepOptions = template.steps
      .filter((s) => s.active)
      .map((s) => ({ value: s.id, label: s.name }));
    const out: HealthCheck[] = [];

    // Open tasks on a step that no longer exists.
    for (const o of (await this.engine.orphanTaskCounts(orgId)).filter(
      (r) => r.template_id === template.id,
    )) {
      const rows = await this.engine.openTasksOnStep(
        this.db,
        orgId,
        template.id,
        { deletedKey: o.step_key },
      );
      out.push({
        id: `orphan:${o.step_key}`,
        kind: 'orphan_tasks',
        severity: 'blocker',
        title: t('health.orphans', { n: o.n, step: o.step_key }),
        count: o.n,
        stepKey: o.step_key,
        sample: this.sample(rows),
        fix: { kind: 'move_tasks', options: stepOptions },
      });
    }

    const openByStep = await this.openTasksByStep(orgId, template.id);
    const members = await this.activeMembers(orgId);
    const settings = await this.settingsService.get(orgId);
    const people = await this.peopleOf(
      orgId,
      template.steps.flatMap((s) => s.assigneeUserIds),
    );
    // The owner's test accounts; before the owner picks any, names with "tester".
    const testIds = settings.roles.testUserIds;
    const isTest = (id: string) =>
      testIds == null
        ? /tester/i.test(people.get(id)?.name ?? '')
        : testIds.includes(id);
    const now = new Date();

    for (const step of template.steps) {
      const open = openByStep.get(step.id) ?? [];

      // A step switched off still holding work.
      if (!step.active && open.length) {
        out.push({
          id: `off_step:${step.key}`,
          kind: 'off_step_tasks',
          severity: 'warning',
          title: t('health.offStep', { n: open.length, step: step.name }),
          count: open.length,
          stepKey: step.key,
          sample: this.sample(open),
          fix: {
            kind: 'move_tasks',
            options: stepOptions.filter((o) => o.value !== step.id),
          },
        });
      }
      if (!step.active) continue;

      // Setup gaps the owner would otherwise find only in a custom dashboard.
      const real = step.assigneeUserIds.filter((id) => !isTest(id));
      if (step.assigneeUserIds.length && !real.length)
        out.push(
          this.stepCheck(
            step,
            'only_test_people',
            'warning',
            t('health.onlyTestPeople', { step: step.name }),
          ),
        );
      const noNumber = real.filter(
        (id) => people.has(id) && !people.get(id)!.whatsapp,
      );
      if (noNumber.length)
        out.push({
          ...this.stepCheck(
            step,
            'no_whatsapp',
            'info',
            t('health.noWhatsapp', {
              step: step.name,
              list: noNumber.map((id) => people.get(id)!.name).join(', '),
            }),
          ),
          count: noNumber.length,
        });
      const lateOpen = open.filter(
        (task) => task.status !== 'on_hold' && task.dueAt && task.dueAt < now,
      );
      if (
        step.assigneeMode === 'anyone' &&
        real.length > 1 &&
        lateOpen.length >= SHARED_LATE_MIN
      )
        out.push({
          ...this.stepCheck(
            step,
            'shared_late',
            'info',
            t('health.sharedLate', { step: step.name, n: lateOpen.length }),
          ),
          count: lateOpen.length,
          sample: this.sample(lateOpen),
        });

      if (!step.assigneeUserIds.length)
        out.push(
          this.stepCheck(
            step,
            'no_people',
            'blocker',
            t('health.noPeople', { step: step.name }),
          ),
        );
      if (
        !step.formIds.length &&
        step.proof === 'form' &&
        readDecision(step)?.mode !== 'instead_of_form'
      )
        out.push(
          this.stepCheck(
            step,
            'no_form',
            'blocker',
            t('health.noForm', { step: step.name }),
          ),
        );

      // People who left the step, or the team, still holding its waiting work.
      const gone = open.filter((task) => {
        if (task.status !== 'todo') return false;
        const holders = [
          ...(task.assignedToId ? [task.assignedToId] : []),
          ...(task.candidateUserIds ?? []),
        ];
        const allowed = this.allowedHolders(step);
        return (
          holders.length > 0 &&
          holders.every((id) => !allowed.has(id) || !members.has(id))
        );
      });
      if (gone.length && step.assigneeUserIds.length)
        out.push({
          id: `stale_people:${step.key}`,
          kind: 'stale_people',
          severity: 'warning',
          title: t('health.stalePeople', { n: gone.length, step: step.name }),
          count: gone.length,
          stepKey: step.key,
          sample: this.sample(gone),
          fix: { kind: 'resync_people' },
        });

      // Rules leading to a step that is off (passes through by default).
      const offTargets = step.nextRules
        .map((r) => template.steps.find((s) => s.key === r.go))
        .filter((s): s is Template['steps'][number] => !!s && !s.active);
      for (const target of new Set(offTargets))
        out.push(
          this.stepCheck(
            step,
            `rule_to_off:${target.key}`,
            'info',
            t('health.ruleToOff', { step: step.name, target: target.name }),
          ),
        );

      const decision = readDecision(step);
      if (decision?.on) {
        const deciders = decision.deciderUserIds.length
          ? decision.deciderUserIds
          : step.assigneeUserIds;
        if (!deciders.length)
          out.push(
            this.stepCheck(
              step,
              'no_decider',
              'blocker',
              t('health.noDecider', { step: step.name }),
            ),
          );
        for (const key of decision.options) {
          if (key === PROCESS_END || key === PROCESS_STOP) continue;
          const target = template.steps.find((s) => s.key === key);
          if (!target || !target.active)
            out.push(
              this.stepCheck(
                step,
                `decision_option:${key}`,
                'warning',
                t('health.decisionOption', {
                  step: step.name,
                  target: target?.name ?? key,
                }),
              ),
            );
        }
      }
    }

    // A step no rule leads to (and not where items start) is never reached.
    const first = [...template.steps]
      .sort((a, b) => a.seq - b.seq)
      .find((s) => s.active);
    const reached = new Set(
      template.steps.flatMap((s) => [
        ...s.nextRules.map((r) => r.go),
        ...(readDecision(s)?.on ? readDecision(s)!.options : []),
      ]),
    );
    for (const step of template.steps) {
      if (!step.active || step.id === first?.id || reached.has(step.key))
        continue;
      out.push(
        this.stepCheck(
          step,
          'unreachable',
          'info',
          t('health.unreachable', { step: step.name }),
        ),
      );
    }

    // Forms on steps that were archived or deleted.
    const formIds = [
      ...new Set([
        ...template.steps.flatMap((s) => s.formIds),
        ...(template.startFormId ? [template.startFormId] : []),
      ]),
    ];
    const forms = formIds.length
      ? await this.db
          .select({
            id: opsForms.id,
            name: opsForms.name,
            status: opsForms.status,
            deletedAt: opsForms.deletedAt,
            fields: opsForms.fields,
          })
          .from(opsForms)
          .where(inArray(opsForms.id, formIds))
      : [];
    const formById = new Map(forms.map((f) => [f.id, f]));
    for (const step of template.steps.filter((s) => s.active)) {
      for (const id of step.formIds) {
        const f = formById.get(id);
        if (f && !f.deletedAt && f.status !== 'archived') {
          const hidden =
            id === template.startFormId
              ? null
              : hiddenSubjectField(
                  f.fields ?? [],
                  template.startFormId,
                  template.subjectKeyField,
                );
          if (hidden)
            out.push({
              id: `hidden_block_field:${id}`,
              kind: 'hidden_block_field',
              severity: 'warning',
              title: t('health.hiddenBlockField', {
                form: f.name,
                step: step.name,
                field: hidden.label || hidden.key,
              }),
              count: 1,
              stepKey: step.key,
              formId: id,
              sample: [],
              fix: { kind: 'open_form' },
            });
          continue;
        }
        out.push({
          id: `dead_form:${step.key}:${id}`,
          kind: 'dead_form',
          severity: 'blocker',
          title: t('health.deadForm', {
            step: step.name,
            form: f?.name ?? id,
          }),
          count: 1,
          stepKey: step.key,
          formId: id,
          sample: [],
          fix: { kind: 'open_step' },
        });
      }
    }

    // "Done when" on answers the start form lacks, and verify steps with nobody.
    const startFields = template.startFormId
      ? new Set(
          (formById.get(template.startFormId)?.fields ?? []).flatMap(function keys(
            x: { key: string; type?: string; fields?: any[] },
          ): string[] {
            return [x.key, ...(x.type === 'group' ? (x.fields ?? []).flatMap(keys) : [])];
          }),
        )
      : null;
    for (const step of template.steps.filter((s) => s.active)) {
      const gate = readGate(step);
      const missing = startFields
        ? (gate?.all ?? [])
            .flatMap((c) => [c.field, c.valueField])
            .find((k) => k && !startFields.has(k))
        : undefined;
      if (missing)
        out.push({
          id: `gate_field:${step.key}`,
          kind: 'gate_field',
          severity: 'blocker',
          title: t('health.gateField', { step: step.name, field: missing }),
          count: 1,
          stepKey: step.key,
          sample: [],
          fix: { kind: 'open_step' },
        });
      const verify = readVerify(step);
      if (verify && !verify.userIds.length && !verify.roles.length)
        out.push({
          id: `verify_nobody:${step.key}`,
          kind: 'verify_nobody',
          severity: 'blocker',
          title: t('health.verifyNobody', { step: step.name }),
          count: 1,
          stepKey: step.key,
          sample: [],
          fix: { kind: 'open_step' },
        });
    }

    for (const f of template.unlinkedForms)
      out.push({
        id: `unlinked_form:${f.stepKey}:${f.formId}`,
        kind: 'unlinked_form',
        severity: 'warning',
        title: t('health.unlinkedForm', { step: f.stepName, form: f.formName }),
        count: 1,
        stepKey: f.stepKey,
        formId: f.formId,
        sample: [],
        fix: { kind: 'open_form' },
      });

    out.push(...(await this.removedFormEntries(orgId, template, t)));
    if (template.active)
      out.push(...(await this.missedSlips(orgId, template, t)));

    // Open tasks left on blocks that already ended (done, stopped, split).
    const leftover = await this.endedBlockTasks(orgId, template.id);
    if (leftover.length)
      out.push({
        id: 'ended_block_tasks',
        kind: 'ended_block_tasks',
        severity: 'warning',
        title: t('health.endedBlockTasks', { n: leftover.length }),
        count: leftover.length,
        sample: this.sample(leftover),
        fix: { kind: 'close_tasks' },
      });

    // The same start form in two chains that are on starts an item in both.
    if (template.active && template.startFormId) {
      const others = (await this.templates.listTemplates(orgId)).filter(
        (o) =>
          o.id !== template.id &&
          o.active &&
          o.startFormId === template.startFormId,
      );
      if (others.length)
        out.push({
          id: 'shared_start_form',
          kind: 'shared_start_form',
          severity: 'info',
          title: t('health.sharedStart', {
            list: others.map((o) => o.name).join(', '),
          }),
          count: others.length,
          sample: [],
        });
    }

    // Late ladder levels meant for named people but with nobody named.
    settings.escalationLadder.forEach((level, i) => {
      if (level.notify.includes('users') && !(level.userIds ?? []).length)
        out.push({
          id: `ladder_empty:${i}`,
          kind: 'ladder_empty',
          severity: 'info',
          title: t('health.ladderEmpty', { hours: level.afterHours }),
          count: 1,
          sample: [],
        });
    });

    const rank: Record<HealthSeverity, number> = {
      blocker: 0,
      warning: 1,
      info: 2,
    };
    return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
  }

  /** Blocker / warning counts for every chain — the FMS menu badge and the setup summary. */
  /** Blocker / warning counts per chain, shared for a minute (and while in flight). */
  summary(orgId: string, scope: GroupScope | null = null) {
    const key = `${orgId}:${scope ? JSON.stringify(scope) : '*'}`;
    const hit = this.summaryCache.get(key);
    if (hit && Date.now() - hit.at < SUMMARY_TTL_MS) return hit.value;
    const value = this.computeSummary(orgId, scope);
    this.summaryCache.set(key, { at: Date.now(), value });
    value.catch(() => this.summaryCache.delete(key));
    return value;
  }

  private async computeSummary(orgId: string, scope: GroupScope | null) {
    const list = (await this.templates.listTemplates(orgId)).filter(
      (t) => !scope || inScope(t.groupIds, scope),
    );
    const out: HealthSummaryRow[] = [];
    for (const t of list) {
      const checks = await this.check(orgId, t.id);
      out.push({
        templateId: t.id,
        name: t.name,
        blockers: checks.filter((c) => c.severity === 'blocker').length,
        warnings: checks.filter((c) => c.severity === 'warning').length,
      });
    }
    return out;
  }

  /** Run the fix of one check. `option` is the step id for move_tasks. */
  async fix(
    orgId: string,
    templateId: string,
    checkId: string,
    option: string | null,
    actor: ChangeActor,
  ) {
    for (const key of this.summaryCache.keys()) {
      if (key.startsWith(`${orgId}:`)) this.summaryCache.delete(key);
    }
    const check = (await this.check(orgId, templateId)).find(
      (c) => c.id === checkId,
    );
    if (!check) throw new TeError('health.checkGone');
    const template = await this.templates.getTemplate(orgId, templateId);
    switch (check.fix?.kind) {
      case 'move_tasks': {
        if (!option || !check.fix.options?.some((o) => o.value === option))
          throw new TeError('template.moveTargetMissing');
        if (check.kind === 'orphan_tasks')
          return this.templates.moveDeletedStepTasks(
            orgId,
            templateId,
            check.stepKey!,
            option,
            actor,
          );
        const step = template.steps.find((s) => s.key === check.stepKey);
        if (!step) throw new TeError('health.checkGone');
        return this.templates.moveStepTasks(
          orgId,
          templateId,
          step.id,
          option,
          actor,
        );
      }
      case 'resync_people': {
        const step = template.steps.find((s) => s.key === check.stepKey);
        if (!step) throw new TeError('health.checkGone');
        await this.engine.resyncStepPeople(orgId, step.id, actor.userId, {
          includeHandSet: true,
        });
        return { ok: true };
      }
      case 'keep_old_form': {
        const step = template.steps.find((s) => s.key === check.stepKey);
        if (!step || !check.formId) throw new TeError('health.checkGone');
        return this.templates.retireForms(
          orgId,
          templateId,
          step.id,
          [check.formId],
          actor,
        );
      }
      case 'replay_slips': {
        const ids = (
          await this.missedSlipRows(orgId, template, check.formId ?? '')
        ).map((r) => r.id);
        if (!ids.length) throw new TeError('health.checkGone');
        return this.engine.replaySubmissions(orgId, ids, actor.userId);
      }
      case 'close_tasks':
        return this.engine.closeEndedBlockTasks(
          orgId,
          templateId,
          actor.userId,
        );
      default:
        throw new TeError('health.noFix');
    }
  }

  // -------------------------------------------------------------------------

  private stepCheck(
    step: { key: string },
    kind: string,
    severity: HealthSeverity,
    title: string,
  ): HealthCheck {
    const base = kind.split(':')[0];
    return {
      id: `${kind}:${step.key}`,
      kind: base,
      severity,
      title,
      count: 1,
      stepKey: step.key,
      sample: [],
      fix: { kind: 'open_step' },
    };
  }

  private sample(
    rows: { id: string; metadata: unknown }[],
  ): HealthCheck['sample'] {
    return rows.slice(0, SAMPLE).map((r) => ({
      taskId: r.id,
      block: (() => {
        const b = (r.metadata as Record<string, unknown> | null)?.blockNumber;
        return typeof b === 'string' ? b : '';
      })(),
    }));
  }

  /** Step people, plus deciders on a decision step (they hold its decision tasks). */
  private allowedHolders(step: Template['steps'][number]): Set<string> {
    const d = readDecision(step);
    return new Set([
      ...step.assigneeUserIds,
      ...(d?.on ? d.deciderUserIds : []),
    ]);
  }

  private async openTasksByStep(orgId: string, templateId: string) {
    const rows = await this.db
      .select({ task: tasks })
      .from(tasks)
      .innerJoin(
        processInstances,
        eq(processInstances.id, tasks.processInstanceId),
      )
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(processInstances.templateId, templateId),
          eq(tasks.taskType, FMS_TASK_TYPE),
          inArray(tasks.status, OPEN_OR_HELD as any),
          isNull(tasks.deletedAt),
        ),
      );
    const out = new Map<string, (typeof rows)[number]['task'][]>();
    for (const { task } of rows) {
      if (!task.processStepId) continue;
      out.set(task.processStepId, [
        ...(out.get(task.processStepId) ?? []),
        task,
      ]);
    }
    return out;
  }

  /** Name and WhatsApp number of each person (profile number; empty = none). */
  private async peopleOf(orgId: string, ids: string[]) {
    const unique = [...new Set(ids)];
    const rows = unique.length
      ? await this.db
          .select({ id: users.id, name: users.name, profile: users.profile })
          .from(users)
          .where(inArray(users.id, unique))
      : [];
    return new Map(
      rows.map((r) => {
        const raw = (r.profile as Record<string, unknown> | null)
          ?.whatsappNumber;
        return [
          r.id,
          {
            name: r.name ?? '',
            whatsapp: typeof raw === 'string' && raw.trim() ? raw.trim() : null,
          },
        ];
      }),
    );
  }

  /** Members not suspended — the people who can still do work. */
  private async activeMembers(orgId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ id: users.id })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          isNull(users.deletedAt),
          sql`${users.status} <> 'suspended'`,
        ),
      );
    return new Set(rows.map((r) => r.id));
  }

  /**
   * Step-form slips that left no engine event: the chain never saw them (no block
   * matched — a block added with "+ new", a mistyped number, a form put on the step
   * later). Older than a few minutes, so slips still in the queue do not show, and
   * newer than the chain's first block (go-live), so pre-go-live slips do not either.
   */
  private async missedSlips(
    orgId: string,
    template: Template,
    t: (key: MessageKey, p?: Record<string, string | number>) => string,
  ): Promise<HealthCheck[]> {
    const out: HealthCheck[] = [];
    const seen = new Set<string>();
    for (const step of template.steps.filter((s) => s.active)) {
      for (const formId of step.formIds) {
        if (seen.has(formId) || formId === template.startFormId) continue;
        seen.add(formId);
        const rows = await this.missedSlipRows(orgId, template, formId);
        if (!rows.length) continue;
        out.push({
          id: `missed_slips:${formId}`,
          kind: 'missed_slips',
          severity: 'warning',
          title: t('health.missedSlips', {
            n: rows.length,
            form: rows[0].name ?? formId,
            step: step.name,
          }),
          count: rows.length,
          stepKey: step.key,
          formId,
          sample: rows.slice(0, MISSED_SAMPLE).map((r) => ({
            label: `${new Date(r.created_at).toISOString().slice(0, 16)} · ${r.id}`,
          })),
          fix: { kind: 'replay_slips' },
        });
      }
    }
    return out;
  }

  private async missedSlipRows(
    orgId: string,
    template: Template,
    formId: string,
  ) {
    if (!formId || !template.steps.some((s) => s.formIds.includes(formId)))
      return [];
    const rows = await this.db.execute<{
      id: string;
      created_at: string;
      name: string | null;
    }>(sql`
      SELECT s.id, s.created_at, f.name
      FROM ops_form_submissions s
      JOIN ops_forms f ON f.id = s.form_id
      WHERE s.organization_id = ${orgId}
        AND s.form_id = ${formId}
        AND s.deleted_at IS NULL
        AND s.created_at > now() - ${sql.raw(`interval '${MISSED_DAYS} days'`)}
        AND s.created_at < now() - interval '10 minutes'
        -- Slips from before the chain took its blocks over were never meant to run.
        AND s.created_at > (
          SELECT coalesce(
            min((i.metadata->>'goLiveAt')::timestamptz),
            min(i.created_at)
          )
          FROM process_instances i
          WHERE i.organization_id = ${orgId} AND i.template_id = ${template.id}
        )
        AND NOT EXISTS (SELECT 1 FROM task_events e WHERE e.submission_id = s.id)
      ORDER BY s.created_at`);
    return rows as unknown as {
      id: string;
      created_at: string;
      name: string | null;
    }[];
  }

  private async endedBlockTasks(orgId: string, templateId: string) {
    const rows = await this.db
      .select({ id: tasks.id, metadata: tasks.metadata })
      .from(tasks)
      .innerJoin(
        processInstances,
        eq(processInstances.id, tasks.processInstanceId),
      )
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(processInstances.templateId, templateId),
          ne(processInstances.status, 'running'),
          eq(tasks.taskType, FMS_TASK_TYPE),
          inArray(tasks.status, OPEN_OR_HELD as any),
          isNull(tasks.deletedAt),
        ),
      );
    return rows;
  }

  /**
   * Entries since a form left a step (from the change log), for a block that
   * still has an open task on that step — they did not close the task.
   */
  private async removedFormEntries(
    orgId: string,
    template: Template,
    t: (key: MessageKey, p?: Record<string, string | number>) => string,
  ): Promise<HealthCheck[]> {
    const removed = await this.templates.removedForms(orgId, template.id, 30);
    const out: HealthCheck[] = [];
    for (const r of removed) {
      const step = template.steps.find((s) => s.id === r.stepId);
      if (!step || step.formIds.includes(r.formId)) continue;
      if (this.templates.retiredFormIds(step).includes(r.formId)) continue;
      const rows = await this.db.execute<{ n: number; name: string | null }>(
        sql`
        SELECT count(*)::int AS n, max(f.name) AS name
        FROM ops_form_submissions s
        JOIN ops_forms f ON f.id = s.form_id
        WHERE s.organization_id = ${orgId}
          AND s.form_id = ${r.formId}
          AND s.deleted_at IS NULL
          AND s.created_at > ${r.at.toISOString()}::timestamptz
          AND NOT EXISTS (
            SELECT 1 FROM task_events e WHERE e.submission_id = s.id
          )`,
      );
      const row = (rows as unknown as { n: number; name: string | null }[])[0];
      const openOnStep = await this.engine.openTasksOnStep(
        this.db,
        orgId,
        template.id,
        { stepId: step.id },
      );
      if (!row?.n || !openOnStep.length) continue;
      out.push({
        id: `removed_form:${step.key}:${r.formId}`,
        kind: 'removed_form_entries',
        severity: 'warning',
        title: t('health.removedForm', {
          n: row.n,
          form: row.name ?? r.formId,
          step: step.name,
        }),
        count: row.n,
        stepKey: step.key,
        formId: r.formId,
        sample: [],
        fix: { kind: 'keep_old_form' },
      });
    }
    return out;
  }
}

export type { TaskEngineLanguage };
