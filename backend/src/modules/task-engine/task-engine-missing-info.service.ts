import { evaluateFormula } from '../operations/utils/formula.util.js';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import {
  opsForms,
  opsFormSubmissions,
  type OpsFieldDefinition,
  type OpsFormAudience,
} from '../../core/database/schema/operations.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  missingInfoRules,
  taskEvents,
  processSteps,
  processTemplates,
  workGroups,
  type MissingInfoMode,
  type MissingInfoScope,
} from '../../core/database/schema/task_engine.js';
import { isOwnerRole, isTaskManager } from './utils/access.util.js';
import { writeSetupChange } from './utils/change-log.util.js';
import { OperationsService } from '../operations/operations.service.js';
import {
  OPS_SUBMISSION_CREATED_EVENT,
  OPS_SUBMISSION_DELETED_EVENT,
  OPS_SUBMISSION_UPDATED_EVENT,
  type OpsSubmissionEvent,
} from '../operations/forms/forms.service.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { TaskEngineNotifierService } from './task-engine-notifier.service.js';
import { DELEGATION_TASK_TYPE } from './task-engine-delegation.service.js';
import {
  fieldsForViewer,
  fieldVisibleTo,
} from '../operations/forms/field-audience.util.js';
import { TaskEngineDoerRulesService } from './task-engine-doer-rules.service.js';
import { matchDoers } from './utils/doer-rules.util.js';
import {
  effectiveRule,
  findMissingAnswers,
  missingCandidates,
  splitMissing,
  type EffectiveRule,
  type FormPlace,
  type MissingInfoRuleRow,
  type MissingQuestion,
} from './utils/missing-info.util.js';

export interface MissingInfoRuleInput {
  scope: MissingInfoScope;
  targetId?: string | null;
  enabled?: boolean;
  mode?: MissingInfoMode;
  assigneeUserIds?: string[];
  dueHours?: number;
  /** Form question keys that count; [] = every blank question. */
  questionKeys?: string[];
}

export interface MissingInfoRow {
  submissionId: string;
  formId: string;
  submittedBy: string | null;
  submittedAt: Date;
  missing: MissingQuestion[];
  /** Question key → who may see it, for questions the owner limited (internal). */
  audience?: Record<string, OpsFormAudience>;
}

/** Newest submissions scanned per form, so one huge form cannot stall a screen. */
const SCAN_PER_FORM = 2000;
const SCOPES: MissingInfoScope[] = ['org', 'group', 'chain', 'step', 'form'];

/** A repeat slot key (blade_2, a__2__b) back to its question key. */
const slotBase = (key: string) =>
  key.replace(/__\d+__/g, '__n__').replace(/_\d+$/, '');

/**
 * Who may see each missing question, for the questions the owner limited to
 * some people or roles (a group's limit covers the questions inside it).
 * Undefined when no missing question is limited.
 */
function audienceOf(
  snapshot: OpsFieldDefinition[],
  missing: MissingQuestion[],
): Record<string, OpsFormAudience> | undefined {
  const byKey = new Map<string, OpsFormAudience>();
  const walk = (list: OpsFieldDefinition[], parent?: OpsFormAudience) => {
    for (const f of list ?? []) {
      const own =
        f.visibleTo && (f.visibleTo.mode ?? 'all') !== 'all'
          ? f.visibleTo
          : parent;
      if (own && f.key) byKey.set(f.key, own);
      if (f.fields?.length) walk(f.fields, own);
    }
  };
  walk(snapshot);
  if (!byKey.size) return undefined;
  const out: Record<string, OpsFormAudience> = {};
  for (const q of missing) {
    const a = byKey.get(q.key) ?? byKey.get(slotBase(q.key));
    if (a) out[q.key] = a;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Where a step form's slip sits: the item, the step and who held that step's task. */
interface SlipPlace {
  instanceId: string;
  stepId: string;
  stepTaskAssignee: string | null;
}

/**
 * Missing-info follow-up (M1): the owner's on/off rules at any level, and the
 * list of submissions with unanswered questions. Reads only — no task is made
 * here; that comes with the owner's say-so (M3).
 */
@Injectable()
export class TaskEngineMissingInfoService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly operations: OperationsService,
    private readonly settings: TaskEngineSettingsService,
    private readonly notifier: TaskEngineNotifierService,
    private readonly doerRules: TaskEngineDoerRulesService,
  ) {}

  private readonly logger = new Logger(TaskEngineMissingInfoService.name);

  private get db() {
    return this.dbService.db;
  }

  /** Turning it on or off is the owner's call, as is who gets the tasks. */
  assertOwner(role: string) {
    if (!isOwnerRole(role))
      throw new ForbiddenException(
        'Only the owner can change missing-info rules',
      );
  }

  /** The all-people list is for owner / admin / manager. */
  assertManager(role: string) {
    if (!isTaskManager(role))
      throw new ForbiddenException(
        'Only the owner, admin or a manager can see this list',
      );
  }

  async listRules(orgId: string): Promise<MissingInfoRuleRow[]> {
    const rows = await this.db
      .select()
      .from(missingInfoRules)
      .where(eq(missingInfoRules.organizationId, orgId));
    return rows.map((r) => ({
      scope: r.scope,
      targetId: r.targetId,
      enabled: r.enabled,
      mode: r.mode,
      assigneeUserIds: r.assigneeUserIds,
      dueHours: r.dueHours,
      questionKeys: r.questionKeys ?? [],
    }));
  }

  private async assertTarget(
    orgId: string,
    scope: MissingInfoScope,
    id: string | null,
  ) {
    if (scope === 'org') {
      if (id)
        throw new BadRequestException('The organization rule has no target');
      return;
    }
    if (!id) throw new BadRequestException(`A ${scope} rule needs a target`);
    const found =
      scope === 'form'
        ? await this.db
            .select({ id: opsForms.id })
            .from(opsForms)
            .where(
              and(
                eq(opsForms.id, id),
                eq(opsForms.organizationId, orgId),
                isNull(opsForms.deletedAt),
              ),
            )
        : scope === 'chain'
          ? await this.db
              .select({ id: processTemplates.id })
              .from(processTemplates)
              .where(
                and(
                  eq(processTemplates.id, id),
                  eq(processTemplates.organizationId, orgId),
                  isNull(processTemplates.deletedAt),
                ),
              )
          : scope === 'step'
            ? await this.db
                .select({ id: processSteps.id })
                .from(processSteps)
                .where(
                  and(
                    eq(processSteps.id, id),
                    eq(processSteps.organizationId, orgId),
                  ),
                )
            : await this.db
                .select({ id: workGroups.id })
                .from(workGroups)
                .where(
                  and(
                    eq(workGroups.id, id),
                    eq(workGroups.organizationId, orgId),
                    isNull(workGroups.deletedAt),
                  ),
                );
    if (!found.length) throw new NotFoundException(`${scope} not found`);
  }

  /** Create or change the rule at one level. Owner-only — the caller checks. */
  async setRule(
    orgId: string,
    userId: string,
    input: MissingInfoRuleInput,
    via: 'web' | 'mcp' = 'web',
  ) {
    if (!SCOPES.includes(input.scope)) {
      throw new BadRequestException('Unknown scope');
    }
    const targetId = input.scope === 'org' ? null : (input.targetId ?? null);
    await this.assertTarget(orgId, input.scope, targetId);
    if (input.mode && input.mode !== 'auto' && input.mode !== 'manual') {
      throw new BadRequestException('Mode must be auto or manual');
    }
    if (
      input.dueHours !== undefined &&
      (!Number.isInteger(input.dueHours) ||
        input.dueHours < 1 ||
        input.dueHours > 24 * 60)
    ) {
      throw new BadRequestException(
        'Due hours must be a whole number from 1 to 1440',
      );
    }
    const questionKeys = input.questionKeys
      ? [...new Set(input.questionKeys.map((k) => String(k).trim()))].filter(
          Boolean,
        )
      : undefined;
    if (questionKeys?.length && input.scope === 'form' && targetId) {
      await this.assertQuestionKeys(orgId, targetId, questionKeys);
    }
    const assignees = input.assigneeUserIds
      ? [...new Set(input.assigneeUserIds)]
      : undefined;
    if (assignees?.length) {
      const members = await this.db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, orgId),
            inArray(organizationMemberships.userId, assignees),
          ),
        );
      if (members.length !== assignees.length) {
        throw new BadRequestException('Every assignee must be on the team');
      }
    }

    const [existing] = await this.db
      .select()
      .from(missingInfoRules)
      .where(
        and(
          eq(missingInfoRules.organizationId, orgId),
          eq(missingInfoRules.scope, input.scope),
          targetId
            ? eq(missingInfoRules.targetId, targetId)
            : isNull(missingInfoRules.targetId),
        ),
      )
      .limit(1);
    const patch = {
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      ...(input.mode ? { mode: input.mode } : {}),
      ...(assignees ? { assigneeUserIds: assignees } : {}),
      ...(input.dueHours !== undefined ? { dueHours: input.dueHours } : {}),
      ...(questionKeys ? { questionKeys } : {}),
      updatedBy: userId,
      updatedAt: new Date(),
    };
    let row: typeof missingInfoRules.$inferSelect;
    if (existing) {
      [row] = await this.db
        .update(missingInfoRules)
        .set(patch)
        .where(eq(missingInfoRules.id, existing.id))
        .returning();
    } else {
      [row] = await this.db
        .insert(missingInfoRules)
        .values({
          organizationId: orgId,
          scope: input.scope,
          targetId,
          ...patch,
        })
        .returning();
    }
    const snap = (r?: typeof missingInfoRules.$inferSelect) =>
      r
        ? {
            scope: r.scope,
            targetId: r.targetId,
            enabled: r.enabled,
            mode: r.mode,
            assigneeUserIds: r.assigneeUserIds,
            dueHours: r.dueHours,
            questionKeys: r.questionKeys ?? [],
          }
        : null;
    if (JSON.stringify(snap(existing)) !== JSON.stringify(snap(row))) {
      const nameOf = await this.names(orgId, [{ ...snap(row)!, targetId }]);
      await writeSetupChange(
        this.db,
        orgId,
        { userId, via },
        {
          action: 'missing_info_changed',
          scope: 'settings',
          targetId,
          targetName: nameOf(snap(row) as MissingInfoRuleRow),
          before: snap(existing),
          after: snap(row),
        },
      );
    }
    return row;
  }

  /** A form-level rule may only name questions that form really has. */
  private async assertQuestionKeys(
    orgId: string,
    formId: string,
    keys: string[],
  ) {
    const [form] = await this.db
      .select({ fields: opsForms.fields })
      .from(opsForms)
      .where(and(eq(opsForms.id, formId), eq(opsForms.organizationId, orgId)))
      .limit(1);
    const have = new Set<string>();
    const walk = (list: unknown) => {
      if (!Array.isArray(list)) return;
      for (const f of list as Record<string, unknown>[]) {
        if (typeof f?.key === 'string') have.add(f.key);
        walk(f?.fields);
        walk(f?.children);
      }
    };
    walk(form?.fields);
    const unknown = keys.filter((k) => !have.has(k));
    if (unknown.length) {
      throw new BadRequestException(
        `This form has no question with key: ${unknown.join(', ')}`,
      );
    }
  }

  /**
   * Undo of a rule change (setup history): put the rule back as it was, or
   * remove it when the change had made it. Writes its own history row.
   */
  async restoreRule(
    orgId: string,
    userId: string,
    scope: MissingInfoScope,
    targetId: string | null,
    before: Record<string, unknown> | null,
  ) {
    const where = and(
      eq(missingInfoRules.organizationId, orgId),
      eq(missingInfoRules.scope, scope),
      targetId
        ? eq(missingInfoRules.targetId, targetId)
        : isNull(missingInfoRules.targetId),
    );
    if (!before) {
      await this.db.delete(missingInfoRules).where(where);
      return;
    }
    await this.db
      .update(missingInfoRules)
      .set({
        enabled: before.enabled === true,
        mode: before.mode === 'auto' ? 'auto' : 'manual',
        assigneeUserIds: Array.isArray(before.assigneeUserIds)
          ? (before.assigneeUserIds as string[])
          : [],
        dueHours: Number(before.dueHours) || 24,
        questionKeys: Array.isArray(before.questionKeys)
          ? (before.questionKeys as string[])
          : [],
        updatedBy: userId,
        updatedAt: new Date(),
      })
      .where(where);
  }

  /** Where each live form sits: its own groups, and every chain step that uses it. */
  private async places(orgId: string): Promise<Map<string, FormPlace>> {
    const [forms, chains, steps] = await Promise.all([
      this.db
        .select({ id: opsForms.id, groupIds: opsForms.groupIds })
        .from(opsForms)
        .where(
          and(eq(opsForms.organizationId, orgId), isNull(opsForms.deletedAt)),
        ),
      this.db
        .select({
          id: processTemplates.id,
          groupIds: processTemplates.groupIds,
        })
        .from(processTemplates)
        .where(
          and(
            eq(processTemplates.organizationId, orgId),
            isNull(processTemplates.deletedAt),
          ),
        ),
      this.db
        .select({
          id: processSteps.id,
          templateId: processSteps.templateId,
          formIds: processSteps.formIds,
        })
        .from(processSteps)
        .where(eq(processSteps.organizationId, orgId)),
    ]);
    const chainGroups = new Map(chains.map((c) => [c.id, c.groupIds ?? []]));
    const map = new Map<string, FormPlace>();
    for (const f of forms) {
      map.set(f.id, {
        formId: f.id,
        formGroupIds: f.groupIds ?? [],
        steps: [],
      });
    }
    for (const s of steps) {
      const groups = chainGroups.get(s.templateId);
      if (!groups) continue; // chain deleted
      for (const formId of s.formIds ?? []) {
        map.get(formId)?.steps.push({
          stepId: s.id,
          chainId: s.templateId,
          chainGroupIds: groups,
        });
      }
    }
    return map;
  }

  /** What applies to each form right now (only forms that are on are returned). */
  async activeForms(
    orgId: string,
    /** "What if" — this rule replaces the saved one at its level (preview before turning on). */
    hypothetical?: MissingInfoRuleRow,
  ): Promise<Map<string, EffectiveRule>> {
    const [places, saved] = await Promise.all([
      this.places(orgId),
      this.listRules(orgId),
    ]);
    const rules = hypothetical
      ? [
          ...saved.filter(
            (r) =>
              !(
                r.scope === hypothetical.scope &&
                (r.targetId ?? null) === (hypothetical.targetId ?? null)
              ),
          ),
          hypothetical,
        ]
      : saved;
    const out = new Map<string, EffectiveRule>();
    for (const place of places.values()) {
      const rule = effectiveRule(place, rules);
      if (rule.enabled) out.set(place.formId, rule);
    }
    return out;
  }

  /**
   * Submissions with unanswered questions, for every form the rules switch on
   * (or just `formId`). Nothing is returned for forms that are off.
   */
  async scan(
    orgId: string,
    opts: {
      formId?: string;
      submittedBy?: string;
      submissionIds?: string[];
      hypothetical?: MissingInfoRuleRow;
    } = {},
  ): Promise<{ rows: MissingInfoRow[]; rules: Map<string, EffectiveRule> }> {
    const active = await this.activeForms(orgId, opts.hypothetical);
    const formIds = opts.formId
      ? active.has(opts.formId)
        ? [opts.formId]
        : []
      : [...active.keys()];
    if (!formIds.length) return { rows: [], rules: active };

    const members = await this.db
      .select({
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
      })
      .from(organizationMemberships)
      .where(eq(organizationMemberships.organizationId, orgId));
    const roleOf = new Map(members.map((m) => [m.userId, m.role as string]));

    const estimates = (await this.settings.get(orgId)).missingEstimates;
    const rows: MissingInfoRow[] = [];
    for (const formId of formIds) {
      const guesses = estimates.filter((e) => e.formId === formId);
      const subs = await this.db
        .select({
          id: opsFormSubmissions.id,
          snapshot: opsFormSubmissions.formSnapshot,
          payload: opsFormSubmissions.payload,
          submittedBy: opsFormSubmissions.submittedBy,
          createdAt: opsFormSubmissions.createdAt,
        })
        .from(opsFormSubmissions)
        .where(
          and(
            eq(opsFormSubmissions.organizationId, orgId),
            eq(opsFormSubmissions.formId, formId),
            isNull(opsFormSubmissions.deletedAt),
            opts.submittedBy
              ? eq(opsFormSubmissions.submittedBy, opts.submittedBy)
              : undefined,
            opts.submissionIds
              ? inArray(opsFormSubmissions.id, opts.submissionIds)
              : undefined,
          ),
        )
        .orderBy(desc(opsFormSubmissions.createdAt))
        .limit(SCAN_PER_FORM);
      for (const s of subs) {
        const payload = s.payload ?? {};
        // Questions hidden from the submitter were never theirs to answer.
        const seen = fieldsForViewer(
          s.snapshot ?? [],
          s.submittedBy ? (roleOf.get(s.submittedBy) ?? null) : null,
          s.submittedBy ?? '',
        );
        const missing = findMissingAnswers(
          this.operations.collectVisibleLeaves(seen, payload),
          payload,
          active.get(formId)?.questionKeys,
        );
        if (missing.length && guesses.length) {
          // Subform / repeat answers as lists, so a formula can sum them.
          const lists = Object.fromEntries(
            Object.entries(payload)
              .filter(([, v]) => Array.isArray(v))
              .map(([k, v]) => [
                k,
                (v as unknown[]).map((row) => {
                  const r = (row ?? {}) as Record<string, unknown>;
                  return (r.payload ?? r) as Record<string, unknown>;
                }),
              ]),
          );
          for (const q of missing) {
            const g = guesses.find((e) => e.field === q.key);
            if (!g) continue;
            const res = evaluateFormula(g.formula, payload, { lists });
            if (res.ok && Number.isFinite(res.value))
              q.estimate = Math.round(res.value * 1000) / 1000;
          }
        }
        if (missing.length) {
          const audience = audienceOf(s.snapshot ?? [], missing);
          rows.push({
            submissionId: s.id,
            formId,
            submittedBy: s.submittedBy,
            submittedAt: s.createdAt,
            missing,
            ...(audience ? { audience } : {}),
          });
        }
      }
    }
    return { rows, rules: active };
  }

  /** Names for the ids a screen shows (forms, people, chains, steps, groups). */
  private async names(orgId: string, rows: MissingInfoRuleRow[]) {
    const ids = (scope: MissingInfoScope) =>
      rows
        .filter((r) => r.scope === scope && r.targetId)
        .map((r) => r.targetId!);
    const pick = async <T extends { id: string; name: string }>(
      list: string[],
      query: (ids: string[]) => Promise<T[]>,
    ) =>
      new Map(
        (list.length ? await query(list) : []).map((r) => [r.id, r.name]),
      );
    const [form, chain, step, group] = await Promise.all([
      pick(ids('form'), (i) =>
        this.db
          .select({ id: opsForms.id, name: opsForms.name })
          .from(opsForms)
          .where(
            and(eq(opsForms.organizationId, orgId), inArray(opsForms.id, i)),
          ),
      ),
      pick(ids('chain'), (i) =>
        this.db
          .select({ id: processTemplates.id, name: processTemplates.name })
          .from(processTemplates)
          .where(
            and(
              eq(processTemplates.organizationId, orgId),
              inArray(processTemplates.id, i),
            ),
          ),
      ),
      pick(ids('step'), (i) =>
        this.db
          .select({ id: processSteps.id, name: processSteps.name })
          .from(processSteps)
          .where(
            and(
              eq(processSteps.organizationId, orgId),
              inArray(processSteps.id, i),
            ),
          ),
      ),
      pick(ids('group'), (i) =>
        this.db
          .select({ id: workGroups.id, name: workGroups.name })
          .from(workGroups)
          .where(
            and(
              eq(workGroups.organizationId, orgId),
              inArray(workGroups.id, i),
            ),
          ),
      ),
    ]);
    const byScope = {
      form,
      chain,
      step,
      group,
      org: new Map<string, string>(),
    };
    return (r: MissingInfoRuleRow) =>
      r.scope === 'org'
        ? 'Whole organization'
        : (byScope[r.scope].get(r.targetId!) ?? null);
  }

  /** Every rule the owner has set, with the name of what it covers. */
  async rulesView(orgId: string) {
    const rules = await this.listRules(orgId);
    const nameOf = await this.names(orgId, rules);
    return rules.map((r) => ({ ...r, targetName: nameOf(r) }));
  }

  /**
   * The owner's list: who left what blank, grouped three ways — by person (their
   * forms under them), by form, or by question. Empty until a rule is on.
   */
  async overview(
    orgId: string,
    opts: {
      formId?: string;
      userId?: string;
      hypothetical?: MissingInfoRuleRow;
    } = {},
  ) {
    const { rows, rules } = await this.scan(orgId, {
      formId: opts.formId,
      submittedBy: opts.userId,
      hypothetical: opts.hypothetical,
    });
    const madeFor = await this.tasksFor(
      orgId,
      rows.slice(0, 500).map((r) => r.submissionId),
    );
    const formIds = [...new Set(rows.map((r) => r.formId))];
    const userIds = [
      ...new Set(
        rows.map((r) => r.submittedBy).filter((u): u is string => !!u),
      ),
    ];
    const [forms, people] = await Promise.all([
      formIds.length
        ? this.db
            .select({ id: opsForms.id, name: opsForms.name })
            .from(opsForms)
            .where(inArray(opsForms.id, formIds))
        : [],
      userIds.length
        ? this.db
            .select({ id: users.id, name: users.name })
            .from(users)
            .where(inArray(users.id, userIds))
        : [],
    ]);
    const formName = new Map(forms.map((f) => [f.id, f.name]));
    const userName = new Map(people.map((u) => [u.id, u.name]));

    type Count = { key: string; label: string; submissions: number };
    const bump = (m: Map<string, Count>, key: string, label: string) => {
      const c = m.get(key) ?? { key, label, submissions: 0 };
      c.submissions += 1;
      m.set(key, c);
    };
    const byUser = new Map<
      string,
      {
        userId: string | null;
        name: string;
        submissions: number;
        forms: Map<string, Count>;
        questions: Map<string, Count>;
      }
    >();
    const byForm = new Map<
      string,
      {
        formId: string;
        name: string;
        submissions: number;
        questions: Map<string, Count>;
        users: Map<string, Count>;
      }
    >();
    const byQuestion = new Map<
      string,
      {
        formId: string;
        formName: string;
        key: string;
        label: string;
        submissions: number;
        users: Map<string, Count>;
      }
    >();
    for (const r of rows) {
      const uKey = r.submittedBy ?? 'none';
      const uName = r.submittedBy
        ? (userName.get(r.submittedBy) ?? 'Unknown')
        : 'Unknown';
      const fName = formName.get(r.formId) ?? 'Form';
      const u = byUser.get(uKey) ?? {
        userId: r.submittedBy,
        name: uName,
        submissions: 0,
        forms: new Map(),
        questions: new Map(),
      };
      u.submissions += 1;
      bump(u.forms, r.formId, fName);
      byUser.set(uKey, u);
      const f = byForm.get(r.formId) ?? {
        formId: r.formId,
        name: fName,
        submissions: 0,
        questions: new Map(),
        users: new Map(),
      };
      f.submissions += 1;
      bump(f.users, uKey, uName);
      byForm.set(r.formId, f);
      for (const q of r.missing) {
        bump(u.questions, `${r.formId}:${q.key}`, `${fName} › ${q.label}`);
        bump(f.questions, q.key, q.label);
        const qk = `${r.formId}:${q.key}`;
        const e = byQuestion.get(qk) ?? {
          formId: r.formId,
          formName: fName,
          key: q.key,
          label: q.label,
          submissions: 0,
          users: new Map(),
        };
        e.submissions += 1;
        bump(e.users, uKey, uName);
        byQuestion.set(qk, e);
      }
    }
    const list = (m: Map<string, Count>) =>
      [...m.values()].sort((a, b) => b.submissions - a.submissions);
    return {
      totalSubmissions: rows.length,
      formsOn: rules.size,
      /** Each submission, for picking one by one (manual mode). */
      items: rows.slice(0, 500).map((r) => ({
        submissionId: r.submissionId,
        formId: r.formId,
        formName: formName.get(r.formId) ?? 'Form',
        userId: r.submittedBy,
        userName: r.submittedBy
          ? (userName.get(r.submittedBy) ?? 'Unknown')
          : 'Unknown',
        submittedAt: r.submittedAt,
        missing: r.missing,
        taskId: madeFor.get(r.submissionId)?.id ?? null,
      })),
      byUser: [...byUser.values()]
        .map((u) => ({
          ...u,
          forms: list(u.forms),
          questions: list(u.questions),
        }))
        .sort((a, b) => b.submissions - a.submissions),
      byForm: [...byForm.values()]
        .map((f) => ({
          ...f,
          questions: list(f.questions),
          users: list(f.users),
        }))
        .sort((a, b) => b.submissions - a.submissions),
      byQuestion: [...byQuestion.values()]
        .map((q) => ({ ...q, users: list(q.users) }))
        .sort((a, b) => b.submissions - a.submissions),
    };
  }

  // -------------------------------------------------------------------------
  // M3 — tasks
  // -------------------------------------------------------------------------

  /** The task already made for a submission (open or not), if any. */
  private async tasksFor(orgId: string, submissionIds: string[]) {
    if (!submissionIds.length)
      return new Map<string, { id: string; open: boolean }>();
    const rows = await this.db
      .select({
        id: tasks.id,
        status: tasks.status,
        sid: sql<string>`${tasks.metadata}->>'missingInfoSubmissionId'`,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, DELEGATION_TASK_TYPE),
          isNull(tasks.deletedAt),
          // Closed to be handed out again: no longer counts.
          sql`${tasks.completedReason} IS DISTINCT FROM 'rerouted'`,
          inArray(
            sql`${tasks.metadata}->>'missingInfoSubmissionId'`,
            submissionIds,
          ),
        ),
      );
    const out = new Map<string, { id: string; open: boolean }>();
    for (const r of rows) {
      const open =
        r.status === 'todo' ||
        r.status === 'in_progress' ||
        r.status === 'blocked' ||
        r.status === 'on_hold';
      const prev = out.get(r.sid);
      if (!prev || (open && !prev.open)) out.set(r.sid, { id: r.id, open });
    }
    return out;
  }

  /**
   * Where step-form slips sit: the item (block) they were filled for, the
   * chain step, and who held that step's task. Start-form and loose slips
   * are not in the map.
   */
  private async slipPlaces(orgId: string, submissionIds: string[]) {
    const out = new Map<string, SlipPlace>();
    if (!submissionIds.length) return out;
    const rows = await this.db
      .select({
        sid: taskEvents.submissionId,
        instanceId: taskEvents.instanceId,
        stepId: tasks.processStepId,
        assignedToId: tasks.assignedToId,
        at: taskEvents.createdAt,
      })
      .from(taskEvents)
      .innerJoin(tasks, eq(tasks.id, taskEvents.taskId))
      .where(
        and(
          eq(taskEvents.organizationId, orgId),
          inArray(taskEvents.submissionId, submissionIds),
          sql`${taskEvents.instanceId} IS NOT NULL`,
          sql`${tasks.processStepId} IS NOT NULL`,
        ),
      )
      .orderBy(desc(taskEvents.createdAt));
    for (const r of rows) {
      if (!r.sid || !r.instanceId || !r.stepId || out.has(r.sid)) continue;
      out.set(r.sid, {
        instanceId: r.instanceId,
        stepId: r.stepId,
        stepTaskAssignee: r.assignedToId,
      });
    }
    return out;
  }

  /** Close open tasks of these slips so they can be handed out again by today's rules. */
  private async closeForReroute(
    orgId: string,
    actorId: string,
    submissionIds: string[],
  ) {
    if (!submissionIds.length) return 0;
    const closed = await this.db
      .update(tasks)
      .set({
        status: 'skipped',
        completedAt: new Date(),
        completedReason: 'rerouted',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, DELEGATION_TASK_TYPE),
          isNull(tasks.deletedAt),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
          inArray(
            sql`${tasks.metadata}->>'missingInfoSubmissionId'`,
            submissionIds,
          ),
        ),
      )
      .returning({ id: tasks.id });
    if (closed.length)
      await this.db.insert(taskEvents).values(
        closed.map((t) => ({
          organizationId: orgId,
          taskId: t.id,
          actorId: actorId || null,
          event: 'skipped' as const,
          data: { kind: 'missing_info', reason: 'rerouted' },
        })),
      );
    return closed.length;
  }

  /**
   * Make the tasks. Skips a submission that already has one (open or finished),
   * so pressing twice — or the auto sweep after a manual one — never doubles;
   * `reroute` first closes the open ones so they are handed out again.
   * Who gets it, first that applies:
   * 1. `assignTo` (the owner's pick) takes every blank;
   * 2. a step-form slip on a step with per-block rules goes to the person the
   *    block belongs to (e.g. granite → Ajay), within the rule's people if set;
   * 3. else the rule's people, one by one;
   * 4. else the worker who filled it — when an owner / admin / manager filled
   *    it (e.g. through MCP), the step's worker or people instead.
   * Blanks of questions the form shows only to some people go to one of them,
   * so one slip can become one task per person, each with their own blanks.
   */
  async createTasks(
    orgId: string,
    actorId: string,
    sel: {
      submissionIds?: string[];
      formId?: string;
      userId?: string;
      assignTo?: string;
      /** auto = not a person's click; skips forms whose rule is manual. */
      auto?: boolean;
      /** Close the open tasks of these slips first and hand them out again. */
      reroute?: boolean;
    },
  ) {
    const { rows, rules } = await this.scan(orgId, {
      formId: sel.formId,
      submittedBy: sel.userId,
      submissionIds: sel.submissionIds,
    });
    const rerouted = sel.reroute
      ? await this.closeForReroute(
          orgId,
          actorId,
          rows.map((r) => r.submissionId),
        )
      : 0;
    const existing = await this.tasksFor(
      orgId,
      rows.map((r) => r.submissionId),
    );
    const todo = rows.filter(
      (r) =>
        !existing.has(r.submissionId) &&
        (!sel.auto || rules.get(r.formId)?.mode === 'auto'),
    );
    if (!todo.length)
      return { created: 0, alreadyHad: rows.length, noAssignee: 0, rerouted };

    const members = await this.db
      .select({
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
      })
      .from(organizationMemberships)
      .where(eq(organizationMemberships.organizationId, orgId));
    const roleOf = new Map(members.map((m) => [m.userId, m.role as string]));
    const isMember = (u: string | null | undefined): u is string =>
      !!u && roleOf.has(u);
    const isWorker = (u: string | null | undefined): u is string =>
      isMember(u) && !isTaskManager(roleOf.get(u)!);
    if (sel.assignTo && !isMember(sel.assignTo))
      throw new BadRequestException('That person is not on the team');

    const places = sel.assignTo
      ? new Map<string, SlipPlace>()
      : await this.slipPlaces(
          orgId,
          todo.map((r) => r.submissionId),
        );
    const stepIds = [...new Set([...places.values()].map((p) => p.stepId))];
    const steps = new Map(
      (stepIds.length
        ? await this.db
            .select({
              id: processSteps.id,
              assigneeUserIds: processSteps.assigneeUserIds,
              doerRules: processSteps.doerRules,
            })
            .from(processSteps)
            .where(inArray(processSteps.id, stepIds))
        : []
      ).map((s) => [s.id, s]),
    );
    const ruledInstances = [...places.values()]
      .filter((p) => steps.get(p.stepId)?.doerRules?.length)
      .map((p) => p.instanceId);
    const answers = await this.doerRules.lineageAnswers(ruledInstances);

    const formIds = [...new Set(todo.map((r) => r.formId))];
    const formNames = new Map(
      (
        await this.db
          .select({ id: opsForms.id, name: opsForms.name })
          .from(opsForms)
          .where(inArray(opsForms.id, formIds))
      ).map((f) => [f.id, f.name]),
    );

    /** Who fills which blanks of one slip. */
    const route = (r: MissingInfoRow, seed: number) => {
      if (sel.assignTo) return new Map([[sel.assignTo, r.missing]]);
      const canSee = (u: string, key: string) =>
        fieldVisibleTo(r.audience?.[key], roleOf.get(u) ?? null, u);
      const rule = rules.get(r.formId)!;
      const place = places.get(r.submissionId);
      const step = place ? steps.get(place.stepId) : undefined;
      const stepPeople = (step?.assigneeUserIds ?? []).filter(isMember);
      let blockPeople: string[] | null = null;
      if (place && step?.doerRules?.length) {
        const m = matchDoers(
          step.doerRules,
          answers.get(place.instanceId) ?? {},
          stepPeople,
        );
        if (m?.matched) blockPeople = m.userIds;
      }
      const picked = splitMissing(
        r.missing,
        missingCandidates(rule.assigneeUserIds.filter(isMember), blockPeople),
        canSee,
        seed,
      );
      if (picked.size) return picked;
      if (isWorker(r.submittedBy))
        return new Map([[r.submittedBy, r.missing]]);
      // Filled by an owner / admin / manager: the step's own worker fills it.
      if (isWorker(place?.stepTaskAssignee))
        return new Map([[place.stepTaskAssignee, r.missing]]);
      const workers = stepPeople.filter(isWorker);
      if (workers.length) return splitMissing(r.missing, workers, canSee, seed);
      return isMember(r.submittedBy)
        ? new Map([[r.submittedBy, r.missing]])
        : new Map<string, MissingQuestion[]>();
    };

    const now = new Date();
    let noAssignee = 0;
    const values: {
      row: MissingInfoRow;
      assignee: string;
      value: typeof tasks.$inferInsert;
    }[] = [];
    todo.forEach((r, i) => {
      const split = route(r, i);
      if (!split.size) {
        noAssignee += 1;
        return;
      }
      const rule = rules.get(r.formId)!;
      const formName = formNames.get(r.formId) ?? 'Form';
      for (const [assignee, questions] of split) {
        const labels = questions.map((q) => q.label);
        values.push({
          row: r,
          assignee,
          value: {
            organizationId: orgId,
            title: `Missing info · ${formName}${
              labels.length <= 2 ? ` · ${labels.join(', ')}` : ''
            }`.slice(0, 255),
            description: `Fill: ${labels.join(', ')}`.slice(0, 2000),
            status: 'todo' as const,
            priority: 'medium' as const,
            assignedToId: assignee,
            taskType: DELEGATION_TASK_TYPE,
            source: 'owner_created',
            dueAt: new Date(now.getTime() + rule.dueHours * 3_600_000),
            proofType: 'none' as const,
            metadata: {
              createdById: actorId,
              category: 'missing_info',
              via: sel.auto ? 'auto' : 'app',
              missingInfoSubmissionId: r.submissionId,
              missingInfo: {
                formId: r.formId,
                formName,
                submissionId: r.submissionId,
                questions,
              },
            },
          },
        });
      }
    });
    if (!values.length)
      return {
        created: 0,
        alreadyHad: rows.length - todo.length,
        noAssignee,
        rerouted,
      };

    const made = await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(tasks)
        .values(values.map((v) => v.value))
        .returning({
          id: tasks.id,
          assignedToId: tasks.assignedToId,
          title: tasks.title,
        });
      await tx.insert(taskEvents).values(
        inserted.map((t) => ({
          organizationId: orgId,
          taskId: t.id,
          actorId,
          event: 'created' as const,
          data: { kind: 'missing_info', assignedToId: t.assignedToId },
        })),
      );
      return inserted;
    });

    try {
      const settings = await this.settings.get(orgId);
      const timeZone = await loadOrgTimezone(this.db, orgId);
      const perPerson = new Map<string, number>();
      for (const t of made)
        if (t.assignedToId)
          perPerson.set(
            t.assignedToId,
            (perPerson.get(t.assignedToId) ?? 0) + 1,
          );
      for (const [userId, n] of perPerson) {
        await this.notifier.notify(
          { orgId, settings, timeZone, now },
          [userId],
          {
            title: 'Missing info',
            text:
              n === 1
                ? 'A form has questions left blank — please fill them.'
                : 'Some forms have questions left blank — please fill them.',
            channels: ['inapp'],
            kind: 'new_task',
          },
        );
      }
    } catch (err: any) {
      this.logger.warn(`Missing-info notify failed: ${err?.message || err}`);
    }
    return {
      created: made.length,
      alreadyHad: rows.length - todo.length,
      /** Slips nobody could be found for (no rule people, no worker). */
      noAssignee,
      rerouted,
    };
  }

  /**
   * A slip was saved again but still has blanks: close the tasks of the
   * people whose own blanks are now all filled.
   */
  private async closeAnswered(
    orgId: string,
    submissionId: string,
    stillMissing: Set<string>,
  ) {
    const open = await this.db
      .select({ id: tasks.id, metadata: tasks.metadata })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, DELEGATION_TASK_TYPE),
          isNull(tasks.deletedAt),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
          sql`${tasks.metadata}->>'missingInfoSubmissionId' = ${submissionId}`,
        ),
      );
    const done = open
      .filter((t) => {
        const qs = ((t.metadata as Record<string, any> | null)?.missingInfo
          ?.questions ?? []) as MissingQuestion[];
        return qs.length > 0 && qs.every((q) => !stillMissing.has(q.key));
      })
      .map((t) => t.id);
    if (!done.length) return;
    await this.db
      .update(tasks)
      .set({
        status: 'done',
        completedAt: new Date(),
        completedReason: 'form_filled',
        updatedAt: new Date(),
      })
      .where(inArray(tasks.id, done));
    await this.db.insert(taskEvents).values(
      done.map((id) => ({
        organizationId: orgId,
        taskId: id,
        actorId: null,
        event: 'done' as const,
        data: { kind: 'missing_info', reason: 'form_filled' },
      })),
    );
  }

  /** Close the open task of a submission (answered, or the slip was deleted). */
  private async closeTask(
    orgId: string,
    submissionId: string,
    reason: 'form_filled' | 'submission_deleted',
  ) {
    const open = await this.db
      .update(tasks)
      .set({
        status: reason === 'form_filled' ? 'done' : 'skipped',
        completedAt: new Date(),
        completedReason: reason,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, DELEGATION_TASK_TYPE),
          isNull(tasks.deletedAt),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
          sql`${tasks.metadata}->>'missingInfoSubmissionId' = ${submissionId}`,
        ),
      )
      .returning({ id: tasks.id, assignedToId: tasks.assignedToId });
    if (open.length)
      await this.db.insert(taskEvents).values(
        open.map((t) => ({
          organizationId: orgId,
          taskId: t.id,
          actorId: null,
          event: 'done' as const,
          data: { kind: 'missing_info', reason },
        })),
      );
  }

  /** A slip was saved or edited: close its task if it is complete, make one in auto mode. */
  private async afterSave(evt: OpsSubmissionEvent) {
    const { rows } = await this.scan(evt.organizationId, {
      formId: evt.formId,
      submissionIds: [evt.submissionId],
    });
    if (!rows.length) {
      // Complete (or the form is off): an open task for it is done.
      await this.closeTask(evt.organizationId, evt.submissionId, 'form_filled');
      return;
    }
    await this.closeAnswered(
      evt.organizationId,
      evt.submissionId,
      new Set(rows[0].missing.map((q) => q.key)),
    );
    await this.createTasks(
      evt.organizationId,
      evt.actorId ?? rows[0].submittedBy ?? '',
      {
        submissionIds: [evt.submissionId],
        auto: true,
      },
    );
  }

  @OnEvent(OPS_SUBMISSION_CREATED_EVENT, { async: true })
  async onSubmissionCreated(evt: OpsSubmissionEvent) {
    await this.safely(evt, () => this.afterSave(evt));
  }

  @OnEvent(OPS_SUBMISSION_UPDATED_EVENT, { async: true })
  async onSubmissionUpdated(evt: OpsSubmissionEvent) {
    await this.safely(evt, () => this.afterSave(evt));
  }

  @OnEvent(OPS_SUBMISSION_DELETED_EVENT, { async: true })
  async onSubmissionDeleted(evt: OpsSubmissionEvent) {
    await this.safely(evt, () =>
      this.closeTask(
        evt.organizationId,
        evt.submissionId,
        'submission_deleted',
      ),
    );
  }

  private async safely(evt: OpsSubmissionEvent, run: () => Promise<unknown>) {
    try {
      await run();
    } catch (err: any) {
      this.logger.error(
        `Missing-info for ${evt.submissionId} failed: ${err?.message || err}`,
        err?.stack,
      );
    }
  }

  /** Auto mode just got switched on: give the tasks for what is already missing. */
  async sweepAuto(orgId: string, actorId: string) {
    return this.createTasks(orgId, actorId, { auto: true });
  }

  /** What the owner would get if this rule were on — before saving it. */
  async preview(orgId: string, input: MissingInfoRuleInput) {
    const targetId = input.scope === 'org' ? null : (input.targetId ?? null);
    await this.assertTarget(orgId, input.scope, targetId);
    return this.overview(orgId, {
      hypothetical: {
        scope: input.scope,
        targetId,
        enabled: true,
        mode: input.mode ?? 'manual',
        assigneeUserIds: input.assigneeUserIds ?? [],
        dueHours: input.dueHours ?? 24,
        questionKeys: input.questionKeys ?? [],
      },
    });
  }

  /**
   * The worker's own page: the slips they filled with blanks, each with its
   * task (if one was made) and the fill link target. `enabled` is false when no
   * rule covers any form they filled — the page stays hidden then.
   */
  async mine(orgId: string, userId: string) {
    const active = await this.activeForms(orgId);
    if (!active.size) return { enabled: false, items: [] };
    // Slips I filled, plus slips whose blanks were handed to me (e.g. a block
    // of my category that the owner filled in through MCP) — only my blanks.
    const handed = await this.db
      .select({ id: tasks.id, metadata: tasks.metadata })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, DELEGATION_TASK_TYPE),
          eq(tasks.assignedToId, userId),
          isNull(tasks.deletedAt),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
          sql`${tasks.metadata}->>'missingInfoSubmissionId' IS NOT NULL`,
        ),
      );
    const myKeys = new Map<string, { taskId: string; keys: Set<string> }>();
    for (const t of handed) {
      const mi = (t.metadata as Record<string, any> | null)?.missingInfo;
      if (!mi?.submissionId) continue;
      myKeys.set(mi.submissionId, {
        taskId: t.id,
        keys: new Set(
          ((mi.questions ?? []) as MissingQuestion[]).map((q) => q.key),
        ),
      });
    }
    const own = await this.scan(orgId, { submittedBy: userId });
    const others = myKeys.size
      ? (
          await this.scan(orgId, { submissionIds: [...myKeys.keys()] })
        ).rows.filter((r) => r.submittedBy !== userId)
      : [];
    const rows = [
      ...own.rows,
      ...others
        .map((r) => {
          const mine = myKeys.get(r.submissionId)!;
          return {
            ...r,
            missing: r.missing.filter((q) => mine.keys.has(q.key)),
          };
        })
        .filter((r) => r.missing.length),
    ];
    const existing = await this.tasksFor(
      orgId,
      rows.map((r) => r.submissionId),
    );
    const formIds = [...new Set(rows.map((r) => r.formId))];
    const names = new Map(
      formIds.length
        ? (
            await this.db
              .select({ id: opsForms.id, name: opsForms.name })
              .from(opsForms)
              .where(inArray(opsForms.id, formIds))
          ).map((f) => [f.id, f.name])
        : [],
    );
    return {
      // On for me = on for at least one form I can fill (shown even when nothing is missing).
      enabled: true,
      items: rows.map((r) => ({
        submissionId: r.submissionId,
        formId: r.formId,
        formName: names.get(r.formId) ?? 'Form',
        submittedAt: r.submittedAt,
        missing: r.missing,
        taskId:
          myKeys.get(r.submissionId)?.taskId ??
          existing.get(r.submissionId)?.id ??
          null,
        dueAt: null as Date | null,
      })),
    };
  }
}
