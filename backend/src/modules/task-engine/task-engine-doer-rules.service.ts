import { Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  opsFormSubmissions,
  opsForms,
} from '../../core/database/schema/operations.js';
import {
  processInstances,
  processSteps,
  processTemplates,
  type ProcessDoerRule,
} from '../../core/database/schema/task_engine.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { FMS_TASK_TYPE } from './task-engine.service.js';
import { matchDoers } from './utils/doer-rules.util.js';

const OPEN = ['todo', 'in_progress', 'blocked'] as const;
/** Field types whose answers make sense as "which blocks" filters. */
const FILTER_TYPES = new Set([
  'select',
  'radio',
  'multiselect',
  'checkbox',
  'dropdown',
  'text',
  'lookup',
  'number',
  'integer',
]);

/**
 * Per-person block filters on a step: the fields an owner can filter on (from
 * the chain's start form, nothing fixed in code) and a dry run of rules on the
 * step's open blocks.
 */
@Injectable()
export class TaskEngineDoerRulesService {
  constructor(private readonly dbService: DatabaseService) {}

  private get db() {
    return this.dbService.db;
  }

  /** Start-form questions of the chain with their options (or values seen so far). */
  async fields(orgId: string, templateId: string) {
    const [template] = await this.db
      .select({ startFormId: processTemplates.startFormId })
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.id, templateId),
          eq(processTemplates.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!template) throw new NotFoundException('Chain not found');
    if (!template.startFormId) return { formId: null, fields: [] };
    const [form] = await this.db
      .select({ fields: opsForms.fields })
      .from(opsForms)
      .where(eq(opsForms.id, template.startFormId))
      .limit(1);
    const defs = (form?.fields ?? []).filter((f) => FILTER_TYPES.has(f.type));
    const out = [];
    for (const f of defs) {
      let options = (f.options ?? []).filter(Boolean);
      let source: 'options' | 'answers' = 'options';
      if (!options.length) {
        source = 'answers';
        const seen = await this.db.execute<{ v: string }>(sql`
          SELECT DISTINCT trim(${opsFormSubmissions.payload}->>${f.key}) AS v
          FROM ${opsFormSubmissions}
          WHERE ${opsFormSubmissions.formId} = ${template.startFormId}
            AND coalesce(trim(${opsFormSubmissions.payload}->>${f.key}), '') <> ''
          ORDER BY 1 LIMIT 100`);
        options = [...seen].map((r) => r.v);
      }
      out.push({ key: f.key, label: f.label, type: f.type, options, source });
    }
    return { formId: template.startFormId, fields: out };
  }

  /**
   * Who would see each open block on the step with these rules (the saved
   * ones when `draft` is not given). Writes nothing.
   */
  async preview(
    orgId: string,
    stepId: string,
    draft?: { doerRules?: ProcessDoerRule[]; assigneeUserIds?: string[] },
  ) {
    const [step] = await this.db
      .select()
      .from(processSteps)
      .where(
        and(
          eq(processSteps.id, stepId),
          eq(processSteps.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!step) throw new NotFoundException('Step not found');
    const rules = draft?.doerRules ?? step.doerRules ?? [];
    const people = draft?.assigneeUserIds ?? step.assigneeUserIds;

    const open = await this.db
      .select({ id: tasks.id, instanceId: tasks.processInstanceId })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.processStepId, stepId),
          eq(tasks.taskType, FMS_TASK_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
        ),
      );
    const answers = await this.lineageAnswers(
      open.map((t) => t.instanceId).filter((id): id is string => !!id),
    );

    const perUser = new Map<string, number>();
    let unmatched = 0;
    for (const t of open) {
      const m = matchDoers(rules, answers.get(t.instanceId ?? '') ?? {}, people);
      if (!m || !m.matched) {
        unmatched += 1;
        continue;
      }
      for (const id of m.userIds) perUser.set(id, (perUser.get(id) ?? 0) + 1);
    }
    const names = people.length
      ? await this.db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, people))
      : [];
    return {
      openBlocks: open.length,
      hasRules: rules.some((r) => r?.when?.length),
      unmatched,
      unmatchedTo: step.unmatchedTo,
      people: names.map((u) => ({
        userId: u.id,
        name: u.name,
        blocks: perUser.get(u.id) ?? 0,
      })),
    };
  }

  /** Start answers per instance, a piece's own answers over its parents'. */
  async lineageAnswers(instanceIds: string[]) {
    const out = new Map<string, Record<string, unknown>>();
    if (!instanceIds.length) return out;
    const all = new Map<
      string,
      { parentId: string | null; payload: Record<string, unknown> }
    >();
    let want = [...new Set(instanceIds)];
    for (let depth = 0; want.length && depth < 6; depth += 1) {
      const rows = await this.db
        .select({
          id: processInstances.id,
          parentId: processInstances.parentInstanceId,
          payload: opsFormSubmissions.payload,
        })
        .from(processInstances)
        .leftJoin(
          opsFormSubmissions,
          eq(opsFormSubmissions.id, processInstances.subjectSubmissionId),
        )
        .where(inArray(processInstances.id, want));
      for (const r of rows)
        all.set(r.id, {
          parentId: r.parentId,
          payload: (r.payload as Record<string, unknown>) ?? {},
        });
      want = rows
        .map((r) => r.parentId)
        .filter((id): id is string => !!id && !all.has(id));
    }
    for (const id of instanceIds) {
      const chain: Record<string, unknown>[] = [];
      let at: string | null = id;
      for (let i = 0; at && i < 7; i += 1) {
        const row = all.get(at);
        if (!row) break;
        chain.unshift(row.payload);
        at = row.parentId;
      }
      out.set(id, Object.assign({}, ...chain));
    }
    return out;
  }
}
