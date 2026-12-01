import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { textOf } from '../../shared/utils/text-of.util.js';
import { and, asc, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { opsForms } from '../../core/database/schema/operations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { users } from '../../core/database/schema/users.js';
import {
  processInstances,
  processSteps,
  processTemplateChanges,
  processTemplates,
  PROCESS_END,
  PROCESS_STOP,
  type ProcessChangeAction,
  type ProcessEntryPoint,
  type ProcessRetiredForm,
  type ProcessAssigneeMode,
  type ProcessDoerRule,
  type ProcessDoerRulesMode,
  type ProcessNextRule,
  type ProcessProof,
  type StepSkipMode,
  type ProcessSlaFrom,
} from '../../core/database/schema/task_engine.js';
import { cleanEntryPoints } from './utils/entry-points.util.js';
import { validateNextRules } from './utils/rules.util.js';
import { validateDoerRules } from './utils/doer-rules.util.js';
import { formNamesSubject } from './utils/subjects.util.js';
import { TaskEngineGroupsService } from './task-engine-groups.service.js';
import { TaskEngineService } from './task-engine.service.js';
import { TeError, tr } from './i18n/translate.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { normalizeDecision, readDecision } from './utils/decision.util.js';
import { normalizeGate, normalizeVerify } from './utils/gate.util.js';
import { normalizePickUp } from './utils/pick-up.util.js';
import {
  normalizeClaimHours,
  normalizeDailyLimit,
  normalizePlanning,
  readPlanning,
} from './utils/planning.util.js';
import type { TaskEngineLanguage } from '../../core/database/schema/task_engine.js';
import {
  PRODUCTION_START_FORM,
  PRODUCTION_STEPS,
  PRODUCTION_TEMPLATE,
  type SeedForm,
} from './seeds/production-template.seed.js';

export interface StepInput {
  key?: string;
  name?: string;
  seq?: number;
  formIds?: string[];
  assigneeMode?: ProcessAssigneeMode;
  assigneeUserIds?: string[];
  slaHours?: number | null;
  slaFrom?: ProcessSlaFrom;
  slaAnchorStepKeys?: string[];
  proof?: ProcessProof;
  skipMode?: StepSkipMode;
  kittingItems?: string[];
  nextRules?: ProcessNextRule[];
  active?: boolean;
  /** Decision at this step (S5); null switches it off. */
  decision?: unknown;
  /** Plan the next step before it starts; null switches it off. */
  planning?: unknown;
  /** Most items planned onto this step per day; null = no limit. */
  dailyLimit?: number | null;
  /** "I'm doing it" hours on shared tasks; null = off. */
  claimHours?: number | null;
  /** "How to do it" for the worker; null / empty = none. */
  instructions?: string | null;
  /** Per-person block filters; [] clears them. */
  doerRules?: ProcessDoerRule[];
  doerRulesMode?: ProcessDoerRulesMode;
  /** 'everyone' | 'managers' | a user id. */
  unmatchedTo?: string;
  /** "Done when" on the item's answers; null switches it off. */
  gate?: unknown;
  /** Verify step (who may fill it, never the proof filler); null = off. */
  verify?: unknown;
  /** Pick-up step: its people take a waiting item from these steps; null = off. */
  pickUp?: unknown;
}

/** Who made a chain change, for the history (web screen, MCP, or the engine). */
export interface ChangeActor {
  userId: string | null;
  via: 'web' | 'mcp' | 'system';
}
const SYSTEM_ACTOR: ChangeActor = { userId: null, via: 'system' };

export type ImpactKind =
  'deadline' | 'form_removed' | 'people_removed' | 'step_off' | 'step_delete';
/** The owner's pick per effect; a missing one takes the effect's default. */
export type ImpactApply = Partial<Record<ImpactKind, string>>;
export interface StepImpact {
  openTasks: number;
  effects: {
    kind: ImpactKind;
    count: number;
    detail: string;
    choices: { value: string; label: string; default?: true }[];
  }[];
}

/** unmatchedTo holds a user id unless it is one of the two words. */
function unmatchedUser(to: string | undefined): string[] {
  return to && to !== 'everyone' && to !== 'managers' ? [to] : [];
}

/** Step settings the history records and undo writes back. */
const STEP_FIELDS = [
  'key',
  'name',
  'formIds',
  'assigneeMode',
  'assigneeUserIds',
  'slaHours',
  'slaFrom',
  'slaAnchorStepKeys',
  'proof',
  'skipMode',
  'kittingItems',
  'nextRules',
  'active',
  'decision',
  'planning',
  'dailyLimit',
  'claimHours',
  'instructions',
  'doerRules',
  'doerRulesMode',
  'unmatchedTo',
  'gate',
  'verify',
  'pickUp',
] as const;
const TEMPLATE_FIELDS = [
  'name',
  'primaryGroupId',
  'startFormId',
  'subjectKeyField',
  'subjectLabel',
  'altKeyFields',
  'referencePattern',
  'infoFields',
  'entryPoints',
  'groupIds',
  'childChains',
  'boardColumns',
  'startFromFormIds',
  'active',
] as const;
const UNDOABLE: ProcessChangeAction[] = [
  'step_updated',
  'step_created',
  'step_deleted',
  'steps_reordered',
  'chain_updated',
];

function pick(row: object, fields: readonly string[]): Record<string, unknown> {
  const r = row as Record<string, unknown>;
  return Object.fromEntries(fields.filter((f) => f in r).map((f) => [f, r[f]]));
}

/** Only the fields `patch` really changes, as before/after; null when nothing does. */
function diffFields(
  existing: object,
  patch: object,
  fields: readonly string[],
): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const e = existing as Record<string, unknown>;
  const p = patch as Record<string, unknown>;
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const f of fields) {
    if (!(f in p) || p[f] === undefined) continue;
    if (JSON.stringify(e[f] ?? null) === JSON.stringify(p[f] ?? null)) continue;
    before[f] = e[f] ?? null;
    after[f] = p[f] ?? null;
  }
  return Object.keys(after).length ? { before, after } : null;
}

function slaLabel(lang: TaskEngineLanguage, hours: number | null) {
  if (hours == null) return tr(lang, 'board.noDeadline');
  return hours % 24 === 0
    ? tr(lang, hours === 24 ? 'time.day' : 'time.days', { n: hours / 24 })
    : tr(lang, hours === 1 ? 'time.hour' : 'time.hours', { n: hours });
}

export interface TemplateInput {
  name?: string;
  startFormId?: string | null;
  subjectKeyField?: string | null;
  subjectLabel?: string | null;
  /** Other start-form keys that also name an item (group step updates). */
  altKeyFields?: string[];
  /** Optional regex that finds the item number in a message; null = word match. */
  referencePattern?: string | null;
  infoFields?: string[];
  entryPoints?: unknown;
  groupIds?: string[];
  /** The group whose settings the chain follows when it is in several (G4). */
  primaryGroupId?: string | null;
  /** [{formId, templateId}]: start chain templateId for each linked entry of formId. */
  childChains?: unknown;
  /** Records board columns (start-form answer keys). */
  boardColumns?: string[];
  /** Start only for start-form entries filled inside an entry of these forms. */
  startFromFormIds?: string[];
  active?: boolean;
}

const ASSIGNEE_MODES: ProcessAssigneeMode[] = ['anyone', 'load', 'fixed'];
const SLA_FROM: ProcessSlaFrom[] = ['chain_start', 'prev_done', 'step_done'];
const PROOFS: ProcessProof[] = ['form', 'photo', 'none'];
const SKIP_MODES: StepSkipMode[] = ['allowed', 'confirm_first', 'off'];
const STEP_KEY = /^[a-z][a-z0-9_]{0,63}$/;

function cleanStrings(list: unknown, max = 200): string[] {
  if (!Array.isArray(list)) return [];
  return [
    ...new Set(
      list
        .map((v) => (typeof v === 'string' ? v.trim() : ''))
        .filter((v) => v && v.length <= max),
    ),
  ];
}

@Injectable()
export class TaskEngineTemplatesService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly groups: TaskEngineGroupsService,
    private readonly engine: TaskEngineService,
    private readonly settings: TaskEngineSettingsService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // -------------------------------------------------------------------------
  // Read
  // -------------------------------------------------------------------------

  async listTemplates(orgId: string) {
    const templates = await this.db
      .select()
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          isNull(processTemplates.deletedAt),
        ),
      )
      .orderBy(asc(processTemplates.createdAt));
    if (!templates.length) return [];
    const steps = await this.db
      .select()
      .from(processSteps)
      .where(
        and(
          eq(processSteps.organizationId, orgId),
          inArray(
            processSteps.templateId,
            templates.map((t) => t.id),
          ),
        ),
      )
      .orderBy(asc(processSteps.seq));
    const unlinked = await this.unlinkedForms(
      templates.map((t) => ({
        ...t,
        steps: steps.filter((s) => s.templateId === t.id),
      })),
    );
    return templates.map((t) => ({
      ...t,
      steps: steps.filter((s) => s.templateId === t.id),
      unlinkedForms: unlinked.get(t.id) ?? [],
    }));
  }

  /**
   * Step forms that cannot say which item they are about — no lookup into the
   * start form and no question named like the item number — so their slips
   * would never move the chain. Shown to the owner as a warning.
   */
  private async unlinkedForms(
    templates: {
      id: string;
      startFormId: string | null;
      subjectKeyField: string | null;
      steps: {
        key: string;
        name: string;
        formIds: string[];
        active: boolean;
      }[];
    }[],
  ) {
    const out = new Map<
      string,
      { stepKey: string; stepName: string; formId: string; formName: string }[]
    >();
    const ids = [
      ...new Set(templates.flatMap((t) => t.steps.flatMap((s) => s.formIds))),
    ];
    if (!ids.length) return out;
    const forms = await this.db
      .select({ id: opsForms.id, name: opsForms.name, fields: opsForms.fields })
      .from(opsForms)
      .where(inArray(opsForms.id, ids));
    const byId = new Map(forms.map((f) => [f.id, f]));
    for (const t of templates) {
      if (!t.startFormId) continue;
      const list = t.steps.flatMap((s) =>
        !s.active
          ? []
          : s.formIds
              .map((id) => byId.get(id))
              .filter(
                (f): f is (typeof forms)[number] =>
                  !!f &&
                  !formNamesSubject(
                    f.fields ?? [],
                    t.startFormId,
                    t.subjectKeyField,
                  ),
              )
              .map((f) => ({
                stepKey: s.key,
                stepName: s.name,
                formId: f.id,
                formName: f.name,
              })),
      );
      if (list.length) out.set(t.id, list);
    }
    return out;
  }

  async getTemplate(orgId: string, templateId: string) {
    const [template] = await this.db
      .select()
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.id, templateId),
          eq(processTemplates.organizationId, orgId),
          isNull(processTemplates.deletedAt),
        ),
      )
      .limit(1);
    if (!template) throw new NotFoundException('Process not found');
    const steps = await this.db
      .select()
      .from(processSteps)
      .where(eq(processSteps.templateId, template.id))
      .orderBy(asc(processSteps.seq));
    const unlinked = await this.unlinkedForms([{ ...template, steps }]);
    return {
      ...template,
      steps,
      unlinkedForms: unlinked.get(template.id) ?? [],
    };
  }

  // -------------------------------------------------------------------------
  // Validation helpers
  // -------------------------------------------------------------------------

  private async assertFormsInOrg(orgId: string, formIds: string[]) {
    if (!formIds.length) return;
    const rows = await this.db
      .select({ id: opsForms.id })
      .from(opsForms)
      .where(
        and(
          eq(opsForms.organizationId, orgId),
          isNull(opsForms.deletedAt),
          inArray(opsForms.id, formIds),
        ),
      );
    const found = new Set(rows.map((r) => r.id));
    const missing = formIds.filter((id) => !found.has(id));
    if (missing.length) {
      throw new TeError('template.formsMissing', { list: missing.join(', ') });
    }
  }

  /** Every form and person an entry point names must belong to this organization. */
  private async assertEntryPoints(orgId: string, list: ProcessEntryPoint[]) {
    await this.assertFormsInOrg(
      orgId,
      list.map((e) => e.formId),
    );
    await this.assertMembers(orgId, [
      ...new Set(list.flatMap((e) => e.audience?.userIds ?? [])),
    ]);
  }

  private async assertMembers(orgId: string, userIds: string[]) {
    if (!userIds.length) return;
    const rows = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          inArray(organizationMemberships.userId, userIds),
        ),
      );
    const found = new Set(rows.map((r) => r.userId));
    const missing = userIds.filter((id) => !found.has(id));
    if (missing.length) {
      throw new TeError('template.peopleMissing', {
        list: missing.join(', '),
      });
    }
  }

  /** Re-check every step's rules against the template's current step keys. */
  private async assertTemplateRules(templateId: string) {
    const steps = await this.db
      .select({
        key: processSteps.key,
        name: processSteps.name,
        formIds: processSteps.formIds,
        nextRules: processSteps.nextRules,
        slaAnchorStepKeys: processSteps.slaAnchorStepKeys,
        decision: processSteps.decision,
        planning: processSteps.planning,
      })
      .from(processSteps)
      .where(eq(processSteps.templateId, templateId));
    const keys = steps.map((s) => s.key);
    const problems: ((lang: TaskEngineLanguage) => string)[] = [];
    for (const step of steps) {
      for (const err of validateNextRules(step.nextRules, keys, step.formIds)) {
        problems.push((lang) => `${step.name}: ${err(lang)}`);
      }
      for (const option of readDecision(step)?.options ?? []) {
        if (
          option !== PROCESS_END &&
          option !== PROCESS_STOP &&
          !keys.includes(option)
        )
          problems.push(
            (lang) =>
              `${step.name}: ${tr(lang, 'decision.unknownOption', { step: option })}`,
          );
      }
      for (const option of readPlanning(step)?.options ?? []) {
        if (
          option !== PROCESS_END &&
          option !== PROCESS_STOP &&
          !keys.includes(option)
        )
          problems.push(
            (lang) =>
              `${step.name}: ${tr(lang, 'planning.unknownOption', { step: option })}`,
          );
      }
      for (const anchor of step.slaAnchorStepKeys ?? []) {
        if (!keys.includes(anchor))
          problems.push(
            (lang) =>
              `${step.name}: ${tr(lang, 'template.anchorMissing', { step: anchor })}`,
          );
      }
    }
    if (problems.length)
      throw new TeError('common.list', {
        list: (lang) => problems.map((p) => p(lang)).join(' · '),
      });
  }

  private normalizeStep(
    input: StepInput,
    existing?: typeof processSteps.$inferSelect,
  ) {
    const out: Partial<typeof processSteps.$inferInsert> = {};
    if (input.key !== undefined) {
      const key = String(input.key).trim().toLowerCase();
      if (!STEP_KEY.test(key)) {
        throw new TeError('template.badKey');
      }
      out.key = key;
    }
    if (input.name !== undefined) {
      const name = String(input.name).trim();
      if (!name) throw new TeError('template.stepNameRequired');
      out.name = name.slice(0, 255);
    }
    if (input.seq !== undefined)
      out.seq = Math.max(0, Math.round(Number(input.seq) || 0));
    if (input.formIds !== undefined) out.formIds = cleanStrings(input.formIds);
    if (input.assigneeMode !== undefined) {
      if (!ASSIGNEE_MODES.includes(input.assigneeMode))
        throw new BadRequestException('Invalid assignee mode');
      out.assigneeMode = input.assigneeMode;
    }
    if (input.assigneeUserIds !== undefined)
      out.assigneeUserIds = cleanStrings(input.assigneeUserIds);
    if (input.slaHours !== undefined) {
      if (input.slaHours === null) out.slaHours = null;
      else {
        const h = Math.round(Number(input.slaHours));
        if (!Number.isFinite(h) || h < 0 || h > 24 * 365)
          throw new TeError('template.badSla');
        out.slaHours = h;
      }
    }
    if (input.slaFrom !== undefined) {
      if (!SLA_FROM.includes(input.slaFrom))
        throw new TeError('template.badSlaFrom');
      out.slaFrom = input.slaFrom;
    }
    if (input.slaAnchorStepKeys !== undefined)
      out.slaAnchorStepKeys = cleanStrings(input.slaAnchorStepKeys, 64);
    if (input.proof !== undefined) {
      if (!PROOFS.includes(input.proof))
        throw new BadRequestException('Galat proof');
      out.proof = input.proof;
    }
    if (input.skipMode !== undefined) {
      if (!SKIP_MODES.includes(input.skipMode))
        throw new BadRequestException('Galat "Not required" setting');
      out.skipMode = input.skipMode;
    }
    if (input.kittingItems !== undefined)
      out.kittingItems = cleanStrings(input.kittingItems, 120);
    if (input.nextRules !== undefined) {
      if (!Array.isArray(input.nextRules))
        throw new TeError('template.rulesNotList');
      out.nextRules = input.nextRules.map((r) => ({
        when: r?.when
          ? {
              ...(r.when.formId ? { formId: String(r.when.formId) } : {}),
              ...(r.when.field ? { field: String(r.when.field) } : {}),
              ...(r.when.op ? { op: r.when.op } : {}),
              ...(r.when.value !== undefined ? { value: r.when.value } : {}),
            }
          : null,
        go: String(r?.go ?? '').trim(),
      }));
    }
    if (input.active !== undefined) out.active = Boolean(input.active);
    try {
      if (input.gate !== undefined) out.gate = normalizeGate(input.gate);
      if (input.verify !== undefined)
        out.verify = normalizeVerify(input.verify);
    } catch (err: any) {
      throw new BadRequestException(err?.message || 'Invalid step rule');
    }
    if (input.decision !== undefined)
      out.decision =
        input.decision === null ? null : normalizeDecision(input.decision);
    if (input.planning !== undefined)
      out.planning =
        input.planning === null ? null : normalizePlanning(input.planning);
    if (input.dailyLimit !== undefined)
      out.dailyLimit = normalizeDailyLimit(input.dailyLimit);
    if (input.claimHours !== undefined)
      out.claimHours = normalizeClaimHours(input.claimHours);
    if (input.instructions !== undefined) {
      const text = String(input.instructions ?? '')
        .trim()
        .slice(0, 2000);
      out.instructions = text || null;
    }

    if (input.doerRules !== undefined) {
      if (!Array.isArray(input.doerRules))
        throw new BadRequestException('doerRules must be a list');
      out.doerRules = input.doerRules.map((r) => ({
        userId: String(r?.userId ?? '').trim(),
        when: (Array.isArray(r?.when) ? r.when : []).map((c) => ({
          field: String(c?.field ?? '').trim(),
          op: c?.op ?? 'in',
          values: cleanStrings(
            Array.isArray(c?.values) ? c.values.map(String) : [],
            200,
          ),
        })),
      }));
    }
    if (input.doerRulesMode !== undefined) {
      if (!['show', 'assign'].includes(input.doerRulesMode))
        throw new BadRequestException('doerRulesMode must be show or assign');
      out.doerRulesMode = input.doerRulesMode;
    }
    if (input.unmatchedTo !== undefined) {
      const to = String(input.unmatchedTo || 'everyone').trim();
      out.unmatchedTo = to;
    }
    if (out.doerRules || out.assigneeUserIds) {
      const errors = validateDoerRules(
        out.doerRules ?? existing?.doerRules ?? [],
        out.assigneeUserIds ?? existing?.assigneeUserIds ?? [],
      );
      if (errors.length) throw new BadRequestException(errors.join(' '));
    }

    const mode = out.assigneeMode ?? existing?.assigneeMode;
    const people = out.assigneeUserIds ?? existing?.assigneeUserIds ?? [];
    if (mode === 'fixed' && people.length > 1) {
      throw new TeError('template.fixedOnePerson');
    }
    const slaFrom = out.slaFrom ?? existing?.slaFrom;
    const anchors = out.slaAnchorStepKeys ?? existing?.slaAnchorStepKeys ?? [];
    if (slaFrom === 'step_done' && !anchors.length) {
      throw new TeError('template.pickAnchor');
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Template + step writes
  // -------------------------------------------------------------------------

  /** Chain names must differ, or the owner cannot tell two chains apart. */
  private async assertNameFree(orgId: string, name: string, exceptId?: string) {
    const [taken] = await this.db
      .select({ id: processTemplates.id })
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          isNull(processTemplates.deletedAt),
          sql`lower(${processTemplates.name}) = lower(${name})`,
          exceptId ? sql`${processTemplates.id} <> ${exceptId}` : undefined,
        ),
      )
      .limit(1);
    if (taken) throw new TeError('template.nameTaken', { name });
  }

  /**
   * A new, empty chain — switched off until the owner has added its steps,
   * forms and people. An org may run as many chains as it likes.
   */
  async createTemplate(
    orgId: string,
    input: TemplateInput,
    actor: ChangeActor = SYSTEM_ACTOR,
  ) {
    const name = String(input.name ?? '').trim();
    if (!name) throw new TeError('template.nameRequired');
    await this.assertNameFree(orgId, name.slice(0, 255));
    if (input.startFormId)
      await this.assertFormsInOrg(orgId, [input.startFormId]);
    const entryPoints = cleanEntryPoints(input.entryPoints);
    await this.assertEntryPoints(orgId, entryPoints);
    const groupIds =
      input.groupIds !== undefined
        ? await this.groups.cleanIds(orgId, input.groupIds)
        : [];
    const [row] = await this.db
      .insert(processTemplates)
      .values({
        organizationId: orgId,
        name: name.slice(0, 255),
        kind: 'fms',
        subjectType: 'none',
        startFormId: input.startFormId || null,
        subjectKeyField: input.subjectKeyField?.trim() || null,
        subjectLabel:
          String(input.subjectLabel ?? '')
            .trim()
            .slice(0, 64) || null,
        infoFields: cleanStrings(input.infoFields, 128),
        entryPoints,
        groupIds,
        active: false,
      })
      .returning();
    await this.logChange(orgId, row.id, actor, {
      action: 'chain_created',
      after: pick(row, TEMPLATE_FIELDS),
    });
    return this.getTemplate(orgId, row.id);
  }

  /**
   * Remove a chain. Only when it is off and nothing is running in it, so no
   * open task is left without its chain. History (done items, events) stays.
   */
  async deleteTemplate(
    orgId: string,
    templateId: string,
    actor: ChangeActor = SYSTEM_ACTOR,
  ) {
    const template = await this.getTemplate(orgId, templateId);
    if (template.active) throw new TeError('template.deleteActive');
    const [running] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(processInstances)
      .where(
        and(
          eq(processInstances.templateId, templateId),
          eq(processInstances.status, 'running'),
        ),
      );
    if ((running?.n ?? 0) > 0)
      throw new TeError('template.deleteRunning', { n: running.n });
    await this.db
      .update(processTemplates)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(processTemplates.id, templateId));
    await this.logChange(orgId, templateId, actor, {
      action: 'chain_deleted',
      before: pick(template, TEMPLATE_FIELDS),
    });
    return { ok: true };
  }

  /** Child chains must name a form of this org and another chain of this org. */
  private async cleanChildChains(
    orgId: string,
    templateId: string,
    raw: unknown,
  ) {
    if (!Array.isArray(raw))
      throw new BadRequestException('childChains must be a list');
    const out: { formId: string; templateId: string }[] = [];
    for (const item of raw) {
      const formId = textOf((item as { formId?: unknown })?.formId).trim();
      const childId = textOf(
        (item as { templateId?: unknown })?.templateId,
      ).trim();
      if (!formId || !childId)
        throw new BadRequestException(
          'Each child chain needs a form and a chain',
        );
      if (childId === templateId)
        throw new BadRequestException('A chain cannot be its own child chain');
      if (!out.some((o) => o.formId === formId && o.templateId === childId))
        out.push({ formId, templateId: childId });
    }
    if (!out.length) return out;
    await this.assertFormsInOrg(orgId, [...new Set(out.map((o) => o.formId))]);
    const ids = [...new Set(out.map((o) => o.templateId))];
    const found = await this.db
      .select({ id: processTemplates.id })
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          inArray(processTemplates.id, ids),
          isNull(processTemplates.deletedAt),
        ),
      );
    if (found.length !== ids.length)
      throw new BadRequestException('A child chain is not one of your chains');
    return out;
  }

  async updateTemplate(
    orgId: string,
    templateId: string,
    input: TemplateInput,
    actor: ChangeActor = SYSTEM_ACTOR,
    effects: Record<string, unknown> = {},
  ) {
    const existing = await this.getTemplate(orgId, templateId);
    const patch: Partial<typeof processTemplates.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.name !== undefined) {
      const name = String(input.name).trim();
      if (!name) throw new TeError('template.nameRequired');
      patch.name = name.slice(0, 255);
      await this.assertNameFree(orgId, patch.name, templateId);
    }
    if (input.groupIds !== undefined)
      patch.groupIds = await this.groups.cleanIds(orgId, input.groupIds);
    if (input.primaryGroupId !== undefined) {
      const ids = patch.groupIds ?? existing.groupIds ?? [];
      if (input.primaryGroupId && !ids.includes(input.primaryGroupId))
        throw new TeError('group.unknownIds', { list: input.primaryGroupId });
      patch.primaryGroupId = input.primaryGroupId || null;
    }
    if (input.startFormId !== undefined) {
      if (input.startFormId)
        await this.assertFormsInOrg(orgId, [input.startFormId]);
      patch.startFormId = input.startFormId || null;
    }
    if (input.subjectKeyField !== undefined)
      patch.subjectKeyField = input.subjectKeyField?.trim() || null;
    if (input.infoFields !== undefined)
      patch.infoFields = cleanStrings(input.infoFields, 128);
    if (input.entryPoints !== undefined) {
      patch.entryPoints = cleanEntryPoints(input.entryPoints);
      await this.assertEntryPoints(orgId, patch.entryPoints);
    }
    if (input.subjectLabel !== undefined)
      patch.subjectLabel =
        String(input.subjectLabel ?? '')
          .trim()
          .slice(0, 64) || null;
    if (input.altKeyFields !== undefined)
      patch.altKeyFields = cleanStrings(input.altKeyFields, 128).slice(0, 10);
    if (input.referencePattern !== undefined) {
      const pattern = String(input.referencePattern ?? '')
        .trim()
        .slice(0, 200);
      if (pattern) {
        try {
          new RegExp(pattern, 'giu');
        } catch {
          throw new BadRequestException(
            `referencePattern is not a valid regular expression: ${pattern}`,
          );
        }
      }
      patch.referencePattern = pattern || null;
    }
    if (input.childChains !== undefined)
      patch.childChains = await this.cleanChildChains(
        orgId,
        templateId,
        input.childChains,
      );
    if (input.boardColumns !== undefined)
      patch.boardColumns = cleanStrings(input.boardColumns, 128);
    if (input.startFromFormIds !== undefined) {
      if (!Array.isArray(input.startFromFormIds))
        throw new BadRequestException('startFromFormIds must be a list');
      const ids = cleanStrings(input.startFromFormIds, 64);
      if (ids.length) await this.assertFormsInOrg(orgId, ids);
      patch.startFromFormIds = ids;
    }
    if (input.active !== undefined) patch.active = Boolean(input.active);
    await this.db
      .update(processTemplates)
      .set(patch)
      .where(eq(processTemplates.id, templateId));
    const diff = diffFields(existing, patch, TEMPLATE_FIELDS);
    if (diff)
      await this.logChange(orgId, templateId, actor, {
        action: 'chain_updated',
        ...diff,
        effects,
      });
    return this.getTemplate(orgId, templateId);
  }

  async createStep(
    orgId: string,
    templateId: string,
    input: StepInput,
    actor: ChangeActor = SYSTEM_ACTOR,
    effects: Record<string, unknown> = {},
  ) {
    const template = await this.getTemplate(orgId, templateId);
    if (!input.key || !input.name) throw new TeError('template.keyAndName');
    const values = this.normalizeStep(input);
    if (template.steps.some((s) => s.key === values.key)) {
      throw new TeError('template.stepExists', { key: values.key! });
    }
    await this.assertFormsInOrg(orgId, values.formIds ?? []);
    await this.assertMembers(orgId, [
      ...unmatchedUser(values.unmatchedTo),
      ...(values.assigneeUserIds ?? []),
      ...(values.decision?.deciderUserIds ?? []),
      ...(values.planning?.plannerUserIds ?? []),
    ]);
    const [row] = await this.db
      .insert(processSteps)
      .values({
        organizationId: orgId,
        templateId,
        key: values.key!,
        name: values.name!,
        ...values,
        seq: values.seq ?? (template.steps.at(-1)?.seq ?? 0) + 10,
      })
      .returning();
    await this.assertTemplateRulesOrRollback(templateId, async () => {
      await this.db.delete(processSteps).where(eq(processSteps.id, row.id));
    });
    await this.logChange(orgId, templateId, actor, {
      action: 'step_created',
      stepId: row.id,
      stepKey: row.key,
      after: pick(row, STEP_FIELDS),
      effects,
    });
    return this.getTemplate(orgId, templateId);
  }

  /**
   * What saving this step (or deleting it) would do to its open tasks. Nothing
   * is written. Each effect lists the owner's choices; the first is the default.
   */
  async stepImpact(
    orgId: string,
    templateId: string,
    stepId: string,
    input: StepInput | null,
  ): Promise<StepImpact> {
    const template = await this.getTemplate(orgId, templateId);
    const existing = template.steps.find((s) => s.id === stepId);
    if (!existing) throw new NotFoundException('Step not found');
    const lang = (await this.settings.get(orgId)).language;
    const open = await this.engine.openTasksOnStep(this.db, orgId, templateId, {
      stepId,
    });
    const effects: StepImpact['effects'] = [];
    const otherSteps = template.steps
      .filter((s) => s.id !== stepId && s.active)
      .map((s) => ({ value: s.id, label: s.name }));

    if (input === null) {
      if (open.length) {
        const def = existing.nextRules.find((r) => !r.when)?.go;
        const first =
          template.steps.find((s) => s.key === def && s.id !== stepId)?.id ??
          otherSteps[0]?.value;
        effects.push({
          kind: 'step_delete',
          count: open.length,
          detail: tr(lang, 'impact.deleteDetail', {
            n: open.length,
            step: existing.name,
          }),
          choices: otherSteps.map((o) => ({
            ...o,
            ...(o.value === first ? { default: true } : {}),
          })),
        });
      }
      return { openTasks: open.length, effects };
    }

    const values = this.normalizeStep(input, existing);
    const waiting = open.filter((t) => t.status !== 'on_hold');
    const deadlineChanged =
      (values.slaHours !== undefined &&
        values.slaHours !== existing.slaHours) ||
      (values.slaFrom !== undefined && values.slaFrom !== existing.slaFrom) ||
      (values.slaAnchorStepKeys !== undefined &&
        JSON.stringify(values.slaAnchorStepKeys) !==
          JSON.stringify(existing.slaAnchorStepKeys));
    if (deadlineChanged && waiting.length)
      effects.push({
        kind: 'deadline',
        count: waiting.length,
        detail: tr(lang, 'impact.deadlineDetail', {
          from: slaLabel(lang, existing.slaHours),
          to: slaLabel(
            lang,
            values.slaHours !== undefined ? values.slaHours : existing.slaHours,
          ),
          n: waiting.length,
        }),
        choices: [
          {
            value: 'new_only',
            label: tr(lang, 'impact.deadlineNewOnly'),
            default: true,
          },
          {
            value: 'open_too',
            label: tr(lang, 'impact.deadlineOpenToo', { n: waiting.length }),
          },
        ],
      });

    const removedForms = values.formIds
      ? existing.formIds.filter((id) => !values.formIds!.includes(id))
      : [];
    if (removedForms.length && open.length) {
      const names = await this.formNames(removedForms);
      effects.push({
        kind: 'form_removed',
        count: open.length,
        detail: tr(lang, 'impact.formDetail', {
          forms: removedForms.map((id) => names.get(id) ?? id).join(', '),
          n: open.length,
        }),
        choices: [
          {
            value: 'keep_old',
            label: tr(lang, 'impact.formKeepOld', { n: open.length }),
            default: true,
          },
          {
            value: 'remaining_only',
            label: tr(lang, 'impact.formRemainingOnly'),
          },
        ],
      });
    }

    const removedPeople = values.assigneeUserIds
      ? existing.assigneeUserIds.filter(
          (id) => !values.assigneeUserIds!.includes(id),
        )
      : [];
    const theirs = open.filter(
      (t) =>
        t.status === 'todo' &&
        [t.assignedToId, ...(t.candidateUserIds ?? [])].some(
          (id) => id && removedPeople.includes(id),
        ),
    );
    if (removedPeople.length && theirs.length)
      effects.push({
        kind: 'people_removed',
        count: theirs.length,
        detail: tr(lang, 'impact.peopleDetail', { n: theirs.length }),
        choices: [
          {
            value: 'hand_over',
            label: tr(lang, 'impact.peopleHandOver'),
            default: true,
          },
          { value: 'leave', label: tr(lang, 'impact.peopleLeave') },
        ],
      });

    if (values.active === false && existing.active && open.length)
      effects.push({
        kind: 'step_off',
        count: open.length,
        detail: tr(lang, 'impact.offDetail', { n: open.length }),
        choices: [
          {
            value: 'finish_here',
            label: tr(lang, 'impact.offFinishHere'),
            default: true,
          },
          ...otherSteps.map((o) => ({
            value: o.value,
            label: tr(lang, 'impact.offMoveTo', { step: o.label }),
          })),
        ],
      });

    return { openTasks: open.length, effects };
  }

  async updateStep(
    orgId: string,
    templateId: string,
    stepId: string,
    input: StepInput,
    opts: {
      apply?: ImpactApply;
      actor?: ChangeActor;
      effects?: Record<string, unknown>;
    } = {},
  ) {
    const actor = opts.actor ?? SYSTEM_ACTOR;
    const apply = opts.apply ?? {};
    const template = await this.getTemplate(orgId, templateId);
    const existing = template.steps.find((s) => s.id === stepId);
    if (!existing) throw new NotFoundException('Step not found');
    const values = this.normalizeStep(input, existing);
    if (input.pickUp !== undefined) {
      try {
        values.pickUp = normalizePickUp(
          input.pickUp,
          template.steps.map((s) => s.key),
          existing.key,
        );
      } catch (err: any) {
        throw new BadRequestException(err?.message || 'Invalid pick-up setting');
      }
    }
    if (values.key && values.key !== existing.key) {
      if (template.steps.some((s) => s.key === values.key)) {
        throw new TeError('template.stepExists', { key: values.key });
      }
    }
    if (values.formIds) await this.assertFormsInOrg(orgId, values.formIds);
    if (
      values.assigneeUserIds ||
      values.decision ||
      values.planning ||
      values.unmatchedTo
    )
      await this.assertMembers(orgId, [
        ...unmatchedUser(values.unmatchedTo),
        ...(values.assigneeUserIds ?? []),
        ...(values.decision?.deciderUserIds ?? []),
        ...(values.planning?.plannerUserIds ?? []),
      ]);
    const impact = await this.stepImpact(orgId, templateId, stepId, input);
    const choice = (kind: ImpactKind) => {
      const effect = impact.effects.find((e) => e.kind === kind);
      if (!effect) return null;
      const sent = apply[kind];
      if (sent && effect.choices.some((c) => c.value === sent)) return sent;
      return effect.choices.find((c) => c.default)?.value ?? null;
    };

    // A form taken off the step can still close tasks opened before it left.
    if (values.formIds) {
      const now = new Date().toISOString();
      const removed = existing.formIds.filter(
        (id) => !values.formIds!.includes(id),
      );
      const keep = (existing.retiredForms ?? []).filter(
        (r) => !values.formIds!.includes(r.formId),
      );
      if (choice('form_removed') === 'keep_old')
        for (const formId of removed)
          if (!keep.some((r) => r.formId === formId))
            keep.push({ formId, at: now });
      values.retiredForms = keep;
    }

    await this.db
      .update(processSteps)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(processSteps.id, stepId));
    // A renamed key must be renamed inside every rule and anchor that points at it.
    if (values.key && values.key !== existing.key) {
      await this.renameStepKeyRefs(templateId, existing.key, values.key);
    }
    await this.assertTemplateRulesOrRollback(templateId, async () => {
      await this.db
        .update(processSteps)
        .set({ ...pick(existing, STEP_FIELDS), updatedAt: existing.updatedAt })
        .where(eq(processSteps.id, stepId));
      if (values.key && values.key !== existing.key) {
        await this.renameStepKeyRefs(templateId, values.key, existing.key);
      }
    });

    const effects: Record<string, unknown> = { ...(opts.effects ?? {}) };
    if (values.name && values.name !== existing.name)
      await this.engine.retitleStepTasks(orgId, stepId, values.name);
    // Waiting tasks of this step follow its new people (e.g. a second doer added).
    if (
      (values.assigneeUserIds ||
        values.assigneeMode ||
        values.doerRules ||
        values.doerRulesMode ||
        values.unmatchedTo) &&
      choice('people_removed') !== 'leave'
    )
      await this.engine.resyncStepPeople(orgId, stepId, actor.userId);
    if (choice('deadline') === 'open_too') {
      effects.deadlineTaskIds = await this.engine.recomputeStepDeadlines(
        orgId,
        stepId,
        actor.userId,
      );
    }
    const off = choice('step_off');
    if (off && off !== 'finish_here') {
      const to = template.steps.find((s) => s.id === off);
      effects.movedTaskIds = await this.engine.moveStepTasks(
        orgId,
        templateId,
        { stepId },
        off,
        actor.userId,
      );
      effects.toStepKey = to?.key ?? null;
    }
    for (const e of impact.effects)
      effects[`choice_${e.kind}`] = choice(e.kind);

    const diff = diffFields(existing, values, STEP_FIELDS);
    if (diff)
      await this.logChange(orgId, templateId, actor, {
        action: 'step_updated',
        stepId,
        stepKey: values.key ?? existing.key,
        ...diff,
        effects,
      });
    return this.getTemplate(orgId, templateId);
  }

  /**
   * Remove a step. Its open tasks must go somewhere first: without
   * `moveTasksToStepId` the delete is refused with the count, so no worker is
   * left holding a task whose step is gone.
   */
  async deleteStep(
    orgId: string,
    templateId: string,
    stepId: string,
    opts: {
      moveTasksToStepId?: string;
      actor?: ChangeActor;
      effects?: Record<string, unknown>;
    } = {},
  ) {
    const actor = opts.actor ?? SYSTEM_ACTOR;
    const template = await this.getTemplate(orgId, templateId);
    const step = template.steps.find((s) => s.id === stepId);
    if (!step) throw new NotFoundException('Step not found');
    const pointing = template.steps.filter(
      (s) =>
        s.id !== stepId &&
        (s.nextRules.some((r) => r.go === step.key) ||
          (s.slaAnchorStepKeys ?? []).includes(step.key) ||
          (readDecision(s)?.options ?? []).includes(step.key)),
    );
    if (pointing.length) {
      throw new TeError('template.stepInUse', {
        step: step.name,
        list: pointing.map((s) => s.name).join(', '),
      });
    }
    const effects: Record<string, unknown> = { ...(opts.effects ?? {}) };
    const open = await this.engine.openTasksOnStep(this.db, orgId, templateId, {
      stepId,
    });
    if (open.length) {
      if (!opts.moveTasksToStepId)
        throw new TeError('template.stepHasOpenTasks', {
          step: step.name,
          n: open.length,
        });
      const to = template.steps.find((s) => s.id === opts.moveTasksToStepId);
      effects.movedTaskIds = await this.engine.moveStepTasks(
        orgId,
        templateId,
        { stepId },
        opts.moveTasksToStepId,
        actor.userId,
      );
      effects.toStepKey = to?.key ?? null;
    }
    await this.db.delete(processSteps).where(eq(processSteps.id, stepId));
    await this.logChange(orgId, templateId, actor, {
      action: 'step_deleted',
      stepId,
      stepKey: step.key,
      before: { ...pick(step, STEP_FIELDS), seq: step.seq },
      effects,
    });
    return this.getTemplate(orgId, templateId);
  }

  /**
   * Dry run of deleteStep: steps that still point at it (delete is refused
   * while any do), its open tasks and where they would move. Writes nothing.
   */
  async deleteStepPreview(
    orgId: string,
    templateId: string,
    stepId: string,
    moveTasksToStepId?: string,
  ) {
    const template = await this.getTemplate(orgId, templateId);
    const step = template.steps.find((s) => s.id === stepId);
    if (!step) throw new NotFoundException('Step not found');
    const pointedBy = template.steps
      .filter(
        (s) =>
          s.id !== stepId &&
          (s.nextRules.some((r) => r.go === step.key) ||
            (s.slaAnchorStepKeys ?? []).includes(step.key) ||
            (readDecision(s)?.options ?? []).includes(step.key)),
      )
      .map((s) => s.key);
    const impact = await this.stepImpact(orgId, templateId, stepId, null);
    const effect = impact.effects.find((e) => e.kind === 'step_delete');
    const suggested = effect?.choices.find((c) => c.default)?.value;
    const moveTo = template.steps.find(
      (s) => s.id === (moveTasksToStepId ?? suggested),
    );
    const blocked = pointedBy.length
      ? `Other steps point at it: ${pointedBy.join(', ')}. Change their rules/deadlines first, or switch the step off instead.`
      : impact.openTasks && !moveTasksToStepId
        ? `${impact.openTasks} open tasks need moveTasksToStepKey.`
        : null;
    return {
      stepKey: step.key,
      stepName: step.name,
      openTasks: impact.openTasks,
      pointedBy,
      moveTasksTo: impact.openTasks ? (moveTo?.key ?? null) : null,
      whatHappens: impact.openTasks
        ? `${impact.openTasks} open tasks move to "${moveTo?.name ?? '?'}" and keep their deadline; title, form and people follow that step.`
        : 'No open tasks; only the step goes.',
      canDelete: !blocked,
      blocked,
    };
  }

  /** Bring back open tasks left on an already-deleted step (by its old key). */
  async moveDeletedStepTasks(
    orgId: string,
    templateId: string,
    deletedKey: string,
    toStepId: string,
    actor: ChangeActor = SYSTEM_ACTOR,
  ) {
    const template = await this.getTemplate(orgId, templateId);
    if (template.steps.some((s) => s.key === deletedKey))
      throw new TeError('template.stepStillExists', { key: deletedKey });
    const to = template.steps.find((s) => s.id === toStepId);
    const ids = await this.engine.moveStepTasks(
      orgId,
      templateId,
      { deletedKey },
      toStepId,
      actor.userId,
    );
    if (ids.length)
      await this.logChange(orgId, templateId, actor, {
        action: 'tasks_moved',
        stepKey: deletedKey,
        effects: {
          movedTaskIds: ids,
          fromStepKey: deletedKey,
          toStepKey: to?.key,
        },
      });
    return { moved: ids.length };
  }

  /** Move the open tasks of a live step (e.g. one switched off) to another step. */
  async moveStepTasks(
    orgId: string,
    templateId: string,
    fromStepId: string,
    toStepId: string,
    actor: ChangeActor = SYSTEM_ACTOR,
  ) {
    const template = await this.getTemplate(orgId, templateId);
    const from = template.steps.find((s) => s.id === fromStepId);
    const to = template.steps.find((s) => s.id === toStepId);
    if (!from) throw new NotFoundException('Step not found');
    const ids = await this.engine.moveStepTasks(
      orgId,
      templateId,
      { stepId: fromStepId },
      toStepId,
      actor.userId,
    );
    if (ids.length)
      await this.logChange(orgId, templateId, actor, {
        action: 'tasks_moved',
        stepId: fromStepId,
        stepKey: from.key,
        effects: {
          movedTaskIds: ids,
          fromStepKey: from.key,
          toStepKey: to?.key,
        },
      });
    return { moved: ids.length };
  }

  /** Let forms taken off a step close the tasks that were open before now. */
  async retireForms(
    orgId: string,
    templateId: string,
    stepId: string,
    formIds: string[],
    actor: ChangeActor = SYSTEM_ACTOR,
  ) {
    const template = await this.getTemplate(orgId, templateId);
    const step = template.steps.find((s) => s.id === stepId);
    if (!step) throw new NotFoundException('Step not found');
    const now = new Date().toISOString();
    const list = [...(step.retiredForms ?? [])];
    for (const formId of formIds)
      if (
        !step.formIds.includes(formId) &&
        !list.some((r) => r.formId === formId)
      )
        list.push({ formId, at: now });
    await this.db
      .update(processSteps)
      .set({ retiredForms: list, updatedAt: new Date() })
      .where(eq(processSteps.id, stepId));
    await this.logChange(orgId, templateId, actor, {
      action: 'forms_retired',
      stepId,
      stepKey: step.key,
      before: { retiredForms: step.retiredForms ?? [] },
      after: { retiredForms: list },
    });
    return { ok: true };
  }

  retiredFormIds(step: { retiredForms?: ProcessRetiredForm[] | null }) {
    return (step.retiredForms ?? []).map((r) => r.formId);
  }

  /** Forms taken off a step in the last `days` days, from the change log. */
  async removedForms(orgId: string, templateId: string, days: number) {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const rows = await this.db
      .select()
      .from(processTemplateChanges)
      .where(
        and(
          eq(processTemplateChanges.organizationId, orgId),
          eq(processTemplateChanges.templateId, templateId),
          eq(processTemplateChanges.action, 'step_updated'),
          gte(processTemplateChanges.createdAt, since),
        ),
      )
      .orderBy(desc(processTemplateChanges.createdAt));
    const out: { stepId: string; formId: string; at: Date }[] = [];
    for (const r of rows) {
      const before = (r.before?.formIds as string[] | undefined) ?? null;
      const after = (r.after?.formIds as string[] | undefined) ?? null;
      if (!before || !after || !r.stepId) continue;
      for (const formId of before.filter((id) => !after.includes(id)))
        if (!out.some((o) => o.stepId === r.stepId && o.formId === formId))
          out.push({ stepId: r.stepId, formId, at: r.createdAt });
    }
    return out;
  }

  async reorderSteps(
    orgId: string,
    templateId: string,
    stepIds: string[],
    actor: ChangeActor = SYSTEM_ACTOR,
    effects: Record<string, unknown> = {},
  ) {
    const template = await this.getTemplate(orgId, templateId);
    const known = new Set(template.steps.map((s) => s.id));
    if (stepIds.length !== known.size || stepIds.some((id) => !known.has(id))) {
      throw new TeError('template.sendAllSteps');
    }
    await this.db.transaction(async (tx) => {
      for (const [i, id] of stepIds.entries()) {
        await tx
          .update(processSteps)
          .set({ seq: (i + 1) * 10, updatedAt: new Date() })
          .where(eq(processSteps.id, id));
      }
    });
    const before = template.steps.map((s) => s.id);
    if (JSON.stringify(before) !== JSON.stringify(stepIds))
      await this.logChange(orgId, templateId, actor, {
        action: 'steps_reordered',
        before: { order: before, keys: template.steps.map((s) => s.key) },
        after: {
          order: stepIds,
          keys: stepIds.map(
            (id) => template.steps.find((s) => s.id === id)!.key,
          ),
        },
        effects,
      });
    return this.getTemplate(orgId, templateId);
  }

  // -------------------------------------------------------------------------
  // Change history + undo (chain-safety plan §3.3, §3.4)
  // -------------------------------------------------------------------------

  /**
   * One row of the setup history. `templateId` null = a change outside a chain
   * (a group, org / group settings, a checklist…) with `scope` + `target`.
   */
  async logChange(
    orgId: string,
    templateId: string | null,
    actor: ChangeActor,
    row: {
      action: ProcessChangeAction;
      scope?: 'chain' | 'group' | 'settings' | 'checklist' | 'bulk';
      targetId?: string | null;
      targetName?: string | null;
      stepId?: string | null;
      stepKey?: string | null;
      before?: Record<string, unknown> | null;
      after?: Record<string, unknown> | null;
      effects?: Record<string, unknown>;
    },
  ) {
    await this.db.insert(processTemplateChanges).values({
      organizationId: orgId,
      templateId,
      scope: row.scope ?? 'chain',
      targetId: row.targetId ?? null,
      targetName: row.targetName ?? null,
      stepId: row.stepId ?? null,
      stepKey: row.stepKey ?? null,
      actorId: actor.userId,
      via: actor.via,
      action: row.action,
      before: row.before ?? null,
      after: row.after ?? null,
      effects: row.effects ?? {},
    });
  }

  async listChanges(
    orgId: string,
    templateId: string,
    opts: { limit?: number; stepKey?: string; since?: string } = {},
  ) {
    await this.getTemplate(orgId, templateId);
    const since = opts.since ? new Date(opts.since) : null;
    const rows = await this.db
      .select({ change: processTemplateChanges, actorName: users.name })
      .from(processTemplateChanges)
      .leftJoin(users, eq(users.id, processTemplateChanges.actorId))
      .where(
        and(
          eq(processTemplateChanges.organizationId, orgId),
          eq(processTemplateChanges.templateId, templateId),
          opts.stepKey
            ? eq(processTemplateChanges.stepKey, opts.stepKey)
            : undefined,
          since && !Number.isNaN(since.getTime())
            ? gte(processTemplateChanges.createdAt, since)
            : undefined,
        ),
      )
      .orderBy(desc(processTemplateChanges.createdAt))
      .limit(Math.min(Math.max(opts.limit ?? 50, 1), 200));
    const undoable = await this.undoableIds(orgId, templateId);
    return rows.map(({ change, actorName }) => ({
      ...change,
      actorName,
      canUndo: undoable.has(change.id),
    }));
  }

  /** The latest change per step (and the latest chain-wide one) that undo can reverse. */
  private async undoableIds(orgId: string, templateId: string) {
    const rows = await this.db
      .select({
        id: processTemplateChanges.id,
        action: processTemplateChanges.action,
        stepKey: processTemplateChanges.stepKey,
        undoneAt: processTemplateChanges.undoneAt,
      })
      .from(processTemplateChanges)
      .where(
        and(
          eq(processTemplateChanges.organizationId, orgId),
          eq(processTemplateChanges.templateId, templateId),
        ),
      )
      .orderBy(desc(processTemplateChanges.createdAt))
      .limit(500);
    const seen = new Set<string>();
    const out = new Set<string>();
    for (const r of rows) {
      if (!UNDOABLE.includes(r.action)) continue;
      const scope =
        r.action === 'steps_reordered' || r.action === 'chain_updated'
          ? `chain:${r.action}`
          : `step:${r.stepKey}`;
      if (seen.has(scope)) continue;
      seen.add(scope);
      if (!r.undoneAt) out.add(r.id);
    }
    return out;
  }

  /**
   * Reverse one configuration change: the latest one for its step (or the
   * latest reorder / chain edit). Moved tasks of a deleted step come back to
   * it when they are still open. Deadlines and moves made by a step edit are
   * not reversed — the history row lists those tasks.
   */
  async undoChange(
    orgId: string,
    templateId: string,
    changeId: string,
    actor: ChangeActor = SYSTEM_ACTOR,
    apply: ImpactApply = {},
  ) {
    const [change] = await this.db
      .select()
      .from(processTemplateChanges)
      .where(
        and(
          eq(processTemplateChanges.id, changeId),
          eq(processTemplateChanges.organizationId, orgId),
          eq(processTemplateChanges.templateId, templateId),
        ),
      )
      .limit(1);
    if (!change) throw new NotFoundException('Change not found');
    if (!(await this.undoableIds(orgId, templateId)).has(change.id))
      throw new TeError('history.notUndoable');
    const template = await this.getTemplate(orgId, templateId);
    const undo = { undoOf: change.id };
    const before = change.before ?? {};

    switch (change.action) {
      case 'step_updated': {
        const step = template.steps.find((s) => s.id === change.stepId);
        if (!step) throw new TeError('history.stepGone');
        const input = Object.fromEntries(
          Object.entries(before).filter(([k]) =>
            (STEP_FIELDS as readonly string[]).includes(k),
          ),
        ) as StepInput;
        await this.updateStep(orgId, templateId, step.id, input, {
          apply,
          actor,
          effects: undo,
        });
        break;
      }
      case 'step_created': {
        const step = template.steps.find((s) => s.id === change.stepId);
        if (!step) throw new TeError('history.stepGone');
        await this.deleteStep(orgId, templateId, step.id, {
          actor,
          effects: undo,
        });
        break;
      }
      case 'step_deleted': {
        const key =
          typeof before.key === 'string' ? before.key : (change.stepKey ?? '');
        if (template.steps.some((s) => s.key === key))
          throw new TeError('template.stepExists', { key });
        await this.createStep(orgId, templateId, before, actor, undo);
        const fresh = await this.getTemplate(orgId, templateId);
        const back = fresh.steps.find((s) => s.key === key);
        const movedIds = (change.effects?.movedTaskIds as string[]) ?? [];
        const toKey = change.effects?.toStepKey as string | undefined;
        const from = fresh.steps.find((s) => s.key === toKey);
        if (back && from && movedIds.length)
          await this.engine.moveStepTasks(
            orgId,
            templateId,
            { stepId: from.id },
            back.id,
            actor.userId,
            movedIds,
          );
        break;
      }
      case 'steps_reordered': {
        const order = (before.order as string[]) ?? [];
        const ids = template.steps.map((s) => s.id);
        const next = [
          ...order.filter((id) => ids.includes(id)),
          ...ids.filter((id) => !order.includes(id)),
        ];
        await this.reorderSteps(orgId, templateId, next, actor, undo);
        break;
      }
      case 'chain_updated':
        await this.updateTemplate(orgId, templateId, before, actor, undo);
        break;
      default:
        throw new TeError('history.notUndoable');
    }
    await this.db
      .update(processTemplateChanges)
      .set({ undoneAt: new Date() })
      .where(eq(processTemplateChanges.id, change.id));
    return this.getTemplate(orgId, templateId);
  }

  private async formNames(ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await this.db
      .select({ id: opsForms.id, name: opsForms.name })
      .from(opsForms)
      .where(inArray(opsForms.id, ids));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async renameStepKeyRefs(
    templateId: string,
    from: string,
    to: string,
  ) {
    const steps = await this.db
      .select()
      .from(processSteps)
      .where(eq(processSteps.templateId, templateId));
    for (const s of steps) {
      const rules = s.nextRules.map((r) =>
        r.go === from ? { ...r, go: to } : r,
      );
      const anchors = (s.slaAnchorStepKeys ?? []).map((k) =>
        k === from ? to : k,
      );
      const decision = s.decision
        ? {
            ...s.decision,
            options: (s.decision.options ?? []).map((k) =>
              k === from ? to : k,
            ),
          }
        : s.decision;
      const planning = s.planning
        ? {
            ...s.planning,
            options: (s.planning.options ?? []).map((k) =>
              k === from ? to : k,
            ),
          }
        : s.planning;
      const pickUp = s.pickUp
        ? {
            ...s.pickUp,
            fromStepKeys: (s.pickUp.fromStepKeys ?? []).map((k) =>
              k === from ? to : k,
            ),
          }
        : s.pickUp;
      if (
        JSON.stringify(pickUp) !== JSON.stringify(s.pickUp) ||
        JSON.stringify(rules) !== JSON.stringify(s.nextRules) ||
        JSON.stringify(anchors) !== JSON.stringify(s.slaAnchorStepKeys) ||
        JSON.stringify(decision) !== JSON.stringify(s.decision) ||
        JSON.stringify(planning) !== JSON.stringify(s.planning)
      ) {
        await this.db
          .update(processSteps)
          .set({
            nextRules: rules,
            slaAnchorStepKeys: anchors,
            decision,
            planning,
            pickUp,
          })
          .where(eq(processSteps.id, s.id));
      }
    }
  }

  private async assertTemplateRulesOrRollback(
    templateId: string,
    rollback: () => Promise<void>,
  ) {
    try {
      await this.assertTemplateRules(templateId);
    } catch (err) {
      await rollback();
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // Production seed
  // -------------------------------------------------------------------------

  /**
   * Resolve the spec's Production chain against this org. dryRun only reports
   * what it found; apply writes the template + steps (refuses if one exists).
   * Test fixture only (scripts/smoke-task-engine.ts): no API or MCP tool calls
   * it — every org makes its own chains; Stone eXpert's already exists.
   */
  async seedProduction(orgId: string, opts: { apply: boolean }) {
    const forms = await this.db
      .select({ id: opsForms.id, name: opsForms.name, status: opsForms.status })
      .from(opsForms)
      .where(
        and(eq(opsForms.organizationId, orgId), isNull(opsForms.deletedAt)),
      );

    const resolveForm = (f: SeedForm) => {
      const byId = f.id ? forms.find((x) => x.id === f.id) : undefined;
      if (byId)
        return {
          ...f,
          resolvedId: byId.id,
          formName: byId.name,
          how: 'id' as const,
        };
      const byName = forms.filter((x) => f.namePattern.test(x.name.trim()));
      if (byName.length === 1) {
        return {
          ...f,
          resolvedId: byName[0].id,
          formName: byName[0].name,
          how: 'name' as const,
        };
      }
      return {
        ...f,
        resolvedId: null,
        formName: null,
        how: byName.length > 1 ? ('ambiguous' as const) : ('missing' as const),
        candidates: byName.map((x) => ({ id: x.id, name: x.name })),
      };
    };

    const members = await this.db
      .select({
        id: users.id,
        name: users.name,
        role: organizationMemberships.role,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          isNull(users.deletedAt),
        ),
      );

    const resolvePerson = (first: string) => {
      const needle = first.trim().toLowerCase();
      const hits = members.filter((m) =>
        m.name
          .toLowerCase()
          .split(/\s+/)
          .some((part) => part === needle),
      );
      return {
        name: first,
        matches: hits.map((m) => ({ id: m.id, name: m.name })),
      };
    };

    const start = resolveForm(PRODUCTION_START_FORM);
    const steps = PRODUCTION_STEPS.map((step, i) => {
      const resolvedForms = step.forms.map(resolveForm);
      const people = step.people.map(resolvePerson);
      return { step, seq: (i + 1) * 10, resolvedForms, people };
    });

    const report = {
      startForm: {
        ref: start.ref,
        formId: start.resolvedId,
        formName: start.formName,
        how: start.how,
      },
      steps: steps.map(({ step, resolvedForms, people }) => ({
        key: step.key,
        name: step.name,
        forms: resolvedForms.map((f) => ({
          ref: f.ref,
          formId: f.resolvedId,
          formName: f.formName,
          how: f.how,
          ...('candidates' in f ? { candidates: f.candidates } : {}),
        })),
        people: people.map((p) => ({
          name: p.name,
          // Exactly one match is used; zero or several is left for the owner.
          userId: p.matches.length === 1 ? p.matches[0].id : null,
          matches: p.matches,
        })),
        slaHours: step.slaHours,
        slaFrom: step.slaFrom,
      })),
      warnings: [] as string[],
      applied: false,
      templateId: null as string | null,
    };

    if (!start.resolvedId)
      report.warnings.push(
        'Start form (BLOCK FORM) not found — the process cannot start',
      );
    for (const s of report.steps) {
      for (const f of s.forms) {
        if (!f.formId)
          report.warnings.push(
            `${s.name}: form "${f.ref}" not found (${f.how}) — link it in Settings`,
          );
      }
      for (const p of s.people) {
        if (!p.userId) {
          report.warnings.push(
            `${s.name}: "${p.name}" ${p.matches.length ? `matches ${p.matches.length} people` : 'is not in the team'} — choose in Settings`,
          );
        }
      }
      if (!s.people.some((p) => p.userId))
        report.warnings.push(`${s.name}: nobody is set`);
    }

    if (!opts.apply) return report;

    const [existing] = await this.db
      .select({ id: processTemplates.id })
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          isNull(processTemplates.deletedAt),
          sql`lower(${processTemplates.name}) = lower(${PRODUCTION_TEMPLATE.name})`,
        ),
      )
      .limit(1);
    if (existing) {
      throw new TeError('template.seedExists');
    }

    const templateId = await this.db.transaction(async (tx) => {
      const [template] = await tx
        .insert(processTemplates)
        .values({
          organizationId: orgId,
          name: PRODUCTION_TEMPLATE.name,
          kind: 'fms',
          subjectType: 'block',
          startFormId: start.resolvedId,
          subjectKeyField: PRODUCTION_TEMPLATE.subjectKeyField,
          subjectLabel: PRODUCTION_TEMPLATE.subjectLabel,
          infoFields: PRODUCTION_TEMPLATE.infoFields,
          // Stays off until the owner has checked people and forms.
          active: false,
        })
        .returning({ id: processTemplates.id });

      for (const { step, seq, resolvedForms, people } of steps) {
        const formIdByRef = new Map(
          resolvedForms.map((f) => [f.ref, f.resolvedId]),
        );
        const nextRules: ProcessNextRule[] = step.nextRules
          .map((r) => {
            if (!r.when) return { when: null, go: r.go };
            const { formRef, ...when } = r.when;
            if (formRef) {
              const formId = formIdByRef.get(formRef);
              // A rule on a missing form can never match — drop it.
              if (!formId) return null;
              return { when: { ...when, formId }, go: r.go };
            }
            return { when, go: r.go };
          })
          .filter((r): r is ProcessNextRule => r !== null);
        await tx.insert(processSteps).values({
          organizationId: orgId,
          templateId: template.id,
          key: step.key,
          name: step.name,
          seq,
          formIds: resolvedForms
            .map((f) => f.resolvedId)
            .filter((id): id is string => Boolean(id)),
          assigneeMode: step.assigneeMode ?? 'anyone',
          assigneeUserIds: people
            .map((p) => (p.matches.length === 1 ? p.matches[0].id : null))
            .filter((id): id is string => Boolean(id)),
          slaHours: step.slaHours,
          slaFrom: step.slaFrom,
          slaAnchorStepKeys: step.slaAnchorStepKeys ?? [],
          proof: step.proof,
          kittingItems: step.kittingItems ?? [],
          nextRules,
        });
      }
      return template.id;
    });

    await this.assertTemplateRules(templateId);
    report.applied = true;
    report.templateId = templateId;
    return report;
  }
}
