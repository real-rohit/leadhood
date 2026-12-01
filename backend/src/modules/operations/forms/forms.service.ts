import { definedOnly } from '../../../shared/utils/defined-only.util.js';
import { readOpsAi, writeOpsAi, type OpsAiSettings } from '../ai/ops-ai-settings.js';
import { applyDefaults, brokenRules, duplicateKey, validateFormAiSettings } from '../ai/form-ai.util.js';
import {
  firstFilledExportValue,
  mergeSameLabelColumns,
} from './export-cell.util.js';
import { textOf } from '../../../shared/utils/text-of.util.js';
import { diffFormFields } from './form-field-diff.util.js';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DatabaseService } from '../../../core/database/database.service.js';
import { normalizeTaskEngineSettings } from '../../task-engine/task-engine-settings.service.js';
import { canAccess } from '../../task-engine/utils/access.util.js';
import {
  assertNotInOtherSlip,
  assertStepSlipAllowed,
} from '../../task-engine/utils/slip-guard.js';
import { inScope, scopeFor } from '../../task-engine/utils/group-scope.util.js';
import {
  processInstances,
  processTemplates,
  workGroups,
  workTeams,
} from '../../../core/database/schema/task_engine.js';
import { actionButtons } from '../../../core/database/schema/action_buttons.js';
import {
  audienceCovers,
  entryPointGrantsAll,
} from '../../task-engine/utils/entry-points.util.js';
import { buttonAudienceCovers } from '../../task-engine/utils/action-buttons.util.js';
import { tasks } from '../../../core/database/schema/tasks.js';
import { TeError, tr } from '../../task-engine/i18n/translate.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import {
  OPS_FORM_WIDGET_KEYS,
  opsFormDashboardWidgets,
  opsFormEvents,
  opsFormFillSessions,
  opsForms,
  opsFormSubmissions,
  opsFormSubmissionVersions,
  type OpsFieldDefinition,
  type OpsFormAudience,
  type OpsFormEventType,
  type OpsFormMaster,
  type OpsFormSettings,
  type OpsFormWidgetKey,
} from '../../../core/database/schema/operations.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { users } from '../../../core/database/schema/users.js';
import { OperationsService } from '../operations.service.js';
import {
  CreateOpsFormDto,
  SubmitOpsFormDto,
  UpdateOpsFormDto,
} from '../dto/forms.dto.js';

import {
  opsFormsCreatableSelectEnabled,
  opsFormsFeatureEnabled,
  opsFormsFlags,
  opsFormsGroupInheritEnabled,
  opsFormsLookupAnswerPullEnabled,
} from './ops-forms-flags.js';
import { loadItemProgress } from './item-progress.util.js';
import {
  FORMULA_PRESET_EDITOR_ROLES,
  FORMULA_PRESETS_SETTINGS_KEY,
  normalizeFormulaPresets,
  readFormulaPresets,
} from './formula-presets.util.js';
import {
  collectAnswerPullLoads,
  coerceLookupPayloadToSubmissionIds,
  finalizeLookupPayload,
  collectLookupSearchKeys,
  collectLookupShownAnswers,
  formatLookupOptionLabel,
  formatPulledAnswerForLabel,
  lookupFieldLabelMap,
  lookupOptionBounds,
  collectDefinedFieldKeys as collectLookupDefinedKeys,
  lookupAnswerStorageKeys,
  lookupSubmissionId,
  payloadMeetsSizeMins,
  payloadTextEquals,
  readPayloadAnswer,
  sanitizeLookupLabelKey,
  walkLookupFields,
  type LookupSourceRow,
} from './lookup-answer-pull.util.js';
import {
  LOOKUP_QUICK_ADD_MAX_LENGTH,
  buildQuickAddPayload,
  quickAddMatchKey,
  isSubmissionUuid,
  quickAddStorageKeys,
  readQuickAddValue,
  resolveLookupNameAnswer,
  type LookupNameCandidate,
} from './lookup-quick-add.util.js';
import { appendSelectOptions } from '../utils/select-options.util.js';
import { extractSubformRows } from '../utils/flatten-repeat-payload.util.js';
import {
  extractFormulaRefs,
  type FormulaUnitCatalog,
} from '../utils/formula.util.js';
import { applyPushToSubformRows } from './push-to-subform.util.js';
import {
  movedPayload,
  repeatedKeys,
  rowsWanted,
} from './move-to-current-form.util.js';
import {
  entryProblems,
  fieldsByKey,
  findOutliers,
  fixedPayload,
  onOldVersion,
  scaled,
  slotBase,
} from './data-health.util.js';
import { parseFormNumber } from '../utils/numeric-units.util.js';
import { expandGridCells } from '../utils/grid.util.js';
import {
  collectRepeatGroupRows,
  findFieldByKey,
  lookupSplitShouldRun,
  overlaySpawnPayload,
  autoSpawnFieldMap,
} from './lookup-split.util.js';
import {
  collectUniqueFieldDefs,
  collectDefinedFieldKeys,
  duplicateUniqueInPayload,
  normalizeUniqueValue,
  uniqueClashAcrossPayloads,
  uniqueKeyRegex,
  uniqueSlotKeyMatches,
  valuesForUniqueField,
} from './unique-field.util.js';
import {
  addNewName,
  applyMasterRules,
  DEFAULT_ALIAS_KEY,
  mergeMasterSetting,
  readMasterSetting,
  removeNewName,
} from './master-form.util.js';
import {
  answerSlotKeys,
  CONVERTIBLE_TYPES,
  countAnswers,
  CREATE_NEW_ITEM,
  previewRows,
  resolveTargets,
  rewriteSlip,
  toMasterLookup,
} from './master-convert.util.js';
import {
  formatMasterAliases,
  matchMasterName,
  normalizeMasterName,
  parseMasterAliases,
  type MasterMatch,
  type MasterMatchItem,
} from './master-match.util.js';
import {
  loadOrgTimezone,
  sqlTzLiteral,
  zonedDateKey,
} from '../../../shared/utils/org-timezone.util.js';
import {
  queryAnswers,
  type AnswerRow,
  type AnswersQuery,
} from '../utils/answers-query.util.js';
import { OpsStockService } from './stock.service.js';
import { RecordRollupService } from './record-rollup.service.js';
import { RecordLookupService, recordLookupKind } from './record-lookup.service.js';
import {
  keepComputedAnswers,
  rollupConfigProblem,
  stripComputedAnswers,
  topFieldsOfType,
} from './computed-fields.util.js';
import {
  answersOutsideFields,
  fieldsForViewer,
  hiddenAnswers,
  snapshotWithNewQuestions,
} from './field-audience.util.js';
import { validateAutoFillFields } from './auto-fill.util.js';
import {
  mergeEditedAnswers,
  storedSubformRows,
  subformRowLabel,
  type SubformRowsResult,
} from './submission-edit.util.js';
import {
  OPS_FORM_LEAD_LINK_CHANGED_EVENT,
  assertLeadLinkFields,
  leadLinkFieldKey,
  normalizeLeadLink,
} from './form-lead-link.util.js';

const MANAGER_ROLES = new Set(['owner', 'admin', 'manager']);
const FORM_ADMIN_ROLES = new Set(['owner', 'admin', 'manager', 'super_admin']);

type DbExecutor =
  | DatabaseService['db']
  | Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];

/**
 * Serializes "unique answer" checks against the submission insert/update for one
 * form, so two concurrent requests cannot both pass the pre-write duplicate check
 * and both persist the same "unique" value. Held via pg_advisory_xact_lock, keyed
 * per form id (same pattern as CONVERSATION_LEAD_LOCK_NS in inbox.service.ts).
 */
const OPS_FORM_UNIQUE_LOCK_NS = 7421396;

function walkSubformFields(
  fields: OpsFieldDefinition[] | undefined,
  visit: (field: OpsFieldDefinition) => void,
) {
  for (const field of fields ?? []) {
    if (field.type === 'subform') visit(field);
    if (field.fields?.length) walkSubformFields(field.fields, visit);
  }
}

function subformRowHasAnswers(row: Record<string, unknown>): boolean {
  return Object.entries(row).some(([key, value]) => {
    if (key === 'submissionId') return false;
    if (value === undefined || value === null || value === '') return false;
    if (Array.isArray(value) && value.length === 0) return false;
    return true;
  });
}

function sqlPayloadKey(key: string) {
  const k = key.replace(/[^a-zA-Z0-9_]/g, '');
  return k ? sql.raw(`'${k}'`) : null;
}

function parseSizeMins(raw?: string): { key: string; min: number }[] {
  if (!raw?.trim()) return [];
  const out: { key: string; min: number }[] = [];
  for (const part of raw.split(',')) {
    const [keyRaw, minRaw] = part.split(':');
    const key = sanitizeLookupLabelKey(keyRaw);
    const min = Number(String(minRaw ?? '').trim());
    if (!key || !Number.isFinite(min)) continue;
    out.push({ key, min });
  }
  return out;
}

function likeNeedle(raw: string) {
  return raw
    .replace(/[%_\\]/g, '')
    .trim()
    .slice(0, 200);
}

const LOOKUP_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseIsoDateOnly(raw?: string) {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) return null;
  return raw.trim();
}

function parseFieldFilters(raw?: string): Record<string, string> {
  if (!raw?.trim()) return {};
  try {
    const o = JSON.parse(raw) as unknown;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 200);
      else if (typeof v === 'number' || typeof v === 'boolean')
        out[k] = String(v);
    }
    return out;
  } catch {
    return {};
  }
}

export type ListOpsSubmissionsOpts = {
  page?: number;
  limit?: number;
  userId?: string;
  q?: string;
  from?: string;
  to?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  filtersJson?: string;
};

export const OPS_SUBMISSION_CREATED_EVENT = 'operations.form.submitted';
export const OPS_SUBMISSION_DELETED_EVENT =
  'operations.form.submission_deleted';
export const OPS_SUBMISSION_UPDATED_EVENT = 'operations.form.submission_edited';

export interface OpsSubmissionEvent {
  organizationId: string;
  formId: string;
  submissionId: string;
  actorId: string | null;
  at: Date;
  /** Register rows a subform wrote in the same submit (BLOCK ARRIVAL → BLOCK FORM). */
  nestedSubmissionIds?: string[];
  /** Edit only: answers before the edit, so listeners can see what moved. */
  previousPayload?: Record<string, unknown>;
}

/** Old name kept for callers; the logic lives in subject-refs.util (industry-neutral). */
export { collectSubjectRefs as collectBlockRefs } from './subject-refs.util.js';

/** A chain follows this entry and someone has already worked on it. */
async function subjectWorkStarted(
  exec: DbExecutor,
  orgId: string,
  submissionId: string,
) {
  const [hit] = await exec
    .select({ id: tasks.id })
    .from(tasks)
    .innerJoin(
      processInstances,
      eq(processInstances.id, tasks.processInstanceId),
    )
    .where(
      and(
        eq(processInstances.organizationId, orgId),
        eq(processInstances.subjectSubmissionId, submissionId),
        isNull(tasks.deletedAt),
        sql`(${tasks.status} <> 'todo' or ${tasks.completedAt} is not null)`,
      ),
    )
    .limit(1);
  return Boolean(hit);
}

function payloadFieldDiff(
  prev: Record<string, unknown>,
  next: Record<string, unknown>,
) {
  const keys = new Set([
    ...Object.keys(prev ?? {}),
    ...Object.keys(next ?? {}),
  ]);
  const from: Record<string, unknown> = {};
  const to: Record<string, unknown> = {};
  const fieldsChanged: string[] = [];
  for (const key of keys) {
    const a = JSON.stringify(prev?.[key] ?? null);
    const b = JSON.stringify(next?.[key] ?? null);
    if (a === b) continue;
    fieldsChanged.push(key);
    from[key] = prev?.[key] ?? null;
    to[key] = next?.[key] ?? null;
  }
  return { fieldsChanged, from, to };
}

@Injectable()
export class OpsFormsService {
  private readonly logger = new Logger(OpsFormsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly operations: OperationsService,
    private readonly stock: OpsStockService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() private readonly rollups?: RecordRollupService,
    @Optional() private readonly recordLookups?: RecordLookupService,
  ) {}

  /** Choices for a lookup to built-in records (vendors, customers, stock items). */
  async listRecordLookupOptions(
    orgId: string,
    userId: string,
    kind: string,
    q?: string,
    limit?: number,
  ) {
    if (!this.recordLookups) return { data: [], total: 0 };
    const role = await this.getMembershipRole(orgId, userId);
    return this.recordLookups.options(orgId, { userId, role }, kind, q, limit);
  }

  /** Fire-and-forget: listeners (Task Engine) must never break a submit. */
  private emitSubmissionEvent(name: string, payload: OpsSubmissionEvent) {
    try {
      this.events?.emit(name, payload);
    } catch {
      // listeners run async; a sync throw here is a listener bug, not the submit's
    }
  }

  private async getOrgSettings(orgId: string) {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    return (org?.settings ?? {}) as Record<string, unknown>;
  }

  private async liveGroups(orgId: string) {
    return this.db.db
      .select({ id: workGroups.id, parentId: workGroups.parentId })
      .from(workGroups)
      .where(
        and(eq(workGroups.organizationId, orgId), isNull(workGroups.deletedAt)),
      );
  }

  /** Only this org's live groups, each once. */
  private async cleanGroupIds(orgId: string, sent: unknown): Promise<string[]> {
    if (!Array.isArray(sent)) return [];
    const live = new Set((await this.liveGroups(orgId)).map((g) => g.id));
    return [
      ...new Set(
        sent.filter((x): x is string => typeof x === 'string' && live.has(x)),
      ),
    ];
  }

  /**
   * Making or changing a form's definition is the owner's permission "forms"
   * (Task Engine Settings → Permissions); the default is owner / admin, as before.
   */
  async assertCanEditForms(orgId: string, userId: string, role: string) {
    const settings = normalizeTaskEngineSettings(
      (await this.getOrgSettings(orgId)).taskEngine,
    );
    if (
      !canAccess(settings.access, 'forms', {
        userId,
        role,
        pcUserIds: settings.roles.pcUserIds,
      })
    )
      throw new TeError(
        'access.denied',
        { area: (lang) => tr(lang, 'access.area.forms') },
        'forbidden',
      );
  }

  private async appendSelectOptionsIfEnabled(
    orgId: string,
    formId: string,
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
    settings: Record<string, unknown>,
  ) {
    if (!opsFormsCreatableSelectEnabled(settings)) return;
    const appended = appendSelectOptions(fields ?? [], payload);
    if (!appended.changed) return;
    await this.db.db
      .update(opsForms)
      .set({ fields: appended.fields, updatedAt: new Date() })
      .where(and(eq(opsForms.id, formId), eq(opsForms.organizationId, orgId)));
  }

  async getFeatureFlags(orgId: string) {
    return opsFormsFlags(await this.getOrgSettings(orgId));
  }

  // --- audience helpers ---

  private async getMembershipRole(orgId: string, userId: string) {
    const [m] = await this.db.db
      .select({ role: organizationMemberships.role })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    if (m?.role) return m.role;
    // Platform super admin viewing a tenant has no membership row: act as owner.
    const [u] = await this.db.db
      .select({ isSuperAdmin: users.isSuperAdmin })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return u?.isSuperAdmin ? 'owner' : null;
  }

  private canManageAllSlips(role: string | null) {
    return !!role && FORM_ADMIN_ROLES.has(role);
  }

  /**
   * Whose entries of this form the person may list, open and fix: everyone's for the
   * admin roles, and for anyone an owner-set entry point of an active chain says `all`
   * to (task-engine-entry-points-plan.md). Everyone else: their own.
   */
  private async seesAllEntries(
    orgId: string,
    userId: string,
    role: string | null,
    form: { id: string; audience: OpsFormAudience | null },
  ): Promise<boolean> {
    if (this.canManageAllSlips(role)) return true;
    const chains = await this.db.db
      .select({ entryPoints: processTemplates.entryPoints })
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          eq(processTemplates.active, true),
        ),
      );
    if (
      chains.some((c) =>
        (c.entryPoints ?? []).some(
          (e) =>
            e.formId === form.id &&
            entryPointGrantsAll(e, form.audience, role, userId),
        ),
      )
    )
      return true;
    return this.buttonGrantsAllEntries(orgId, userId, role, form);
  }

  /**
   * An owner button (open_form with entriesScope all) that covers this person: they may
   * list, open and fix every entry of the form, when the form's own audience lets them in.
   */
  private async buttonGrantsAllEntries(
    orgId: string,
    userId: string,
    role: string | null,
    form: { id: string; audience: OpsFormAudience | null },
  ): Promise<boolean> {
    if (!audienceCovers(form.audience, role, userId)) return false;
    const rows = await this.db.db
      .select({ audience: actionButtons.audience, actions: actionButtons.actions, chainId: actionButtons.chainId })
      .from(actionButtons)
      .where(
        and(
          eq(actionButtons.organizationId, orgId),
          eq(actionButtons.active, true),
          isNull(actionButtons.deletedAt),
          sql`${actionButtons.actions} @> ${JSON.stringify([{ type: 'open_form', formId: form.id, entriesScope: 'all' }])}::jsonb`,
        ),
      );
    if (!rows.length) return false;
    const offChains = new Set(
      (
        await this.db.db
          .select({ id: processTemplates.id })
          .from(processTemplates)
          .where(and(eq(processTemplates.organizationId, orgId), eq(processTemplates.active, false)))
      ).map((c) => c.id),
    );
    const teamIds = (
      await this.db.db
        .select({ id: workTeams.id })
        .from(workTeams)
        .where(
          and(
            eq(workTeams.organizationId, orgId),
            isNull(workTeams.deletedAt),
            sql`${workTeams.memberUserIds} @> ${JSON.stringify([userId])}::jsonb`,
          ),
        )
    ).map((t) => t.id);
    return rows.some(
      (r) =>
        (!r.chainId || !offChains.has(r.chainId)) &&
        buttonAudienceCovers(r.audience, { userId, role, teamIds }),
    );
  }

  private audienceAllows(
    audience: OpsFormAudience | null | undefined,
    role: string | null,
    userId: string,
  ): boolean {
    if (role && MANAGER_ROLES.has(role)) return true; // managers/owner always allowed
    const mode = audience?.mode ?? 'all';
    if (mode === 'all') return true;
    if (mode === 'roles') {
      return (
        !!role && (audience?.roles ?? []).includes(role as 'agent' | 'manager')
      );
    }
    if (mode === 'users') {
      return (audience?.userIds ?? []).includes(userId);
    }
    return false;
  }

  private async logEvent(
    orgId: string,
    formId: string | null,
    event: OpsFormEventType,
    actorId: string | null,
    changes: Record<string, unknown> = {},
    exec: DbExecutor = this.db.db,
  ) {
    await exec.insert(opsFormEvents).values({
      organizationId: orgId,
      formId,
      event,
      changes,
      actorId,
    });
  }

  // --- CRUD ---

  /** Fields with the master's name question kept unique; refuses a bad setup. */
  private masterFields(
    fields: OpsFieldDefinition[],
    master: OpsFormMaster | null,
  ): OpsFieldDefinition[] {
    const out = applyMasterRules(fields, master);
    if (out.error) throw new BadRequestException(out.error);
    return out.fields;
  }

  async createForm(orgId: string, userId: string, dto: CreateOpsFormDto) {
    const master = readMasterSetting(dto.settings);
    const fields = this.masterFields(dto.fields ?? [], master);
    this.operations.validateFieldTree(fields, 'form');
    assertLeadLinkFields(fields);
    await this.assertSubformTargets(orgId, null, fields);
    await this.assertFormulaExpressions(orgId, fields);
    await this.assertCrossFormRefs(orgId, null, fields);
    validateFormAiSettings(dto.settings, fields);
    if (dto.settings && 'leadLink' in dto.settings) {
      dto = {
        ...dto,
        settings: {
          ...dto.settings,
          leadLink: normalizeLeadLink(dto.settings.leadLink),
        },
      };
    }
    const [form] = await this.db.db
      .insert(opsForms)
      .values({
        organizationId: orgId,
        name: dto.name.trim(),
        description: dto.description ?? null,
        fields,
        audience: dto.audience ?? { mode: 'all' },
        settings: {
          autoTimestamp: true,
          ...(dto.settings ?? {}),
          ...(dto.settings && 'master' in dto.settings ? { master } : {}),
        },
        groupIds: await this.cleanGroupIds(orgId, dto.groupIds),
        folder: dto.folder?.trim() || null,
        status: 'draft',
        createdBy: userId,
      })
      .returning();
    await this.logEvent(orgId, form.id, 'created', userId, {
      name: form.name,
      fieldsCount: fields.length,
      audience: form.audience,
    });
    return form;
  }

  /** Settings → duplicate check: same answers on the chosen questions within the window. */
  private async assertNotDuplicate(
    orgId: string,
    form: { id: string; settings?: OpsFormSettings | null },
    values: Record<string, unknown>,
  ) {
    const check = form.settings?.duplicateCheck;
    const key = duplicateKey(check, values);
    if (!check || !key) return;
    const since = new Date(Date.now() - (check.windowDays ?? 30) * 86400000);
    const conds = check.keys.map(
      (k) => sql`lower(trim(coalesce(${opsFormSubmissions.payload}->>${k}, ''))) = ${String(values[k] ?? '').trim().toLowerCase().replace(/\s+/g, ' ')}`,
    );
    const [hit] = await this.db.db
      .select({ id: opsFormSubmissions.id })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          eq(opsFormSubmissions.formId, form.id),
          isNull(opsFormSubmissions.deletedAt),
          gte(opsFormSubmissions.createdAt, since),
          ...conds,
        ),
      )
      .limit(1);
    if (hit) throw new BadRequestException('An entry with the same answers was saved recently. Send again with allow duplicate to save it anyway.');
  }

  async listForms(orgId: string, userId: string, groupId?: string | null) {
    const role = await this.getMembershipRole(orgId, userId);
    const all = await this.db.db
      .select()
      .from(opsForms)
      .where(
        and(eq(opsForms.organizationId, orgId), isNull(opsForms.deletedAt)),
      )
      .orderBy(desc(opsForms.updatedAt));
    // Group filter (Task Engine G3): the group with its sub-groups, or "none".
    let forms = all;
    if (groupId) {
      const scope = scopeFor(await this.liveGroups(orgId), groupId);
      if (!scope) throw new NotFoundException('Group not found');
      forms = all.filter((f) => inScope(f.groupIds, scope));
    }

    const countRows = await this.db.db
      .select({
        formId: opsFormSubmissions.formId,
        count: sql<number>`count(*)::int`,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      )
      .groupBy(opsFormSubmissions.formId);

    const countByForm = new Map(
      countRows.map((row) => [row.formId, Number(row.count) || 0]),
    );

    const isManager = !!role && MANAGER_ROLES.has(role);
    return forms
      .filter((form) => {
        if (isManager) return true;
        if (form.status !== 'published') return false;
        return this.audienceAllows(form.audience, role, userId);
      })
      .map((form) => ({
        ...form,
        fields: isManager
          ? form.fields
          : fieldsForViewer(form.fields, role, userId),
        submissionsCount: countByForm.get(form.id) ?? 0,
        viewerRole: role,
      }));
  }

  async getForm(
    orgId: string,
    formId: string,
    opts: { includeDeleted?: boolean; userId?: string } = {},
  ) {
    const [form] = await this.db.db
      .select()
      .from(opsForms)
      .where(and(eq(opsForms.id, formId), eq(opsForms.organizationId, orgId)))
      .limit(1);
    if (!form) throw new NotFoundException('Form not found');
    if (form.deletedAt) {
      if (!opts.includeDeleted) throw new NotFoundException('Form not found');
      // Deleted forms are visible only to managers/owner (Activity read-only view)
      if (opts.userId) {
        const role = await this.getMembershipRole(orgId, opts.userId);
        if (!role || !MANAGER_ROLES.has(role)) {
          throw new NotFoundException('Form not found');
        }
      }
    }
    return form;
  }

  /** getForm for the fill screens: workers only get the questions meant for them. */
  async getFormForViewer(
    orgId: string,
    formId: string,
    userId: string,
    opts: { includeDeleted?: boolean } = {},
  ) {
    const form = await this.getForm(orgId, formId, { ...opts, userId });
    const role = await this.getMembershipRole(orgId, userId);
    return {
      ...form,
      fields: fieldsForViewer(form.fields, role, userId),
    };
  }

  /**
   * Dry run of a field edit: which questions go or change key, how many saved
   * slips hold answers under those keys, and the chain steps (with open tasks)
   * this form closes. Writes nothing.
   */
  async fieldChangeImpact(
    orgId: string,
    formId: string,
    fields: OpsFieldDefinition[],
  ) {
    const form = await this.getForm(orgId, formId);
    const diff = diffFormFields(form.fields, fields);
    const lostKeys = [
      ...diff.removed.map((f) => f.key),
      ...diff.keyChanged.map((k) => k.from),
    ];
    const slipsWithAnswers: Record<string, number> = {};
    for (const key of lostKeys) {
      const [row] = await this.db.db
        .select({ n: sql<number>`count(*)::int` })
        .from(opsFormSubmissions)
        .where(
          and(
            eq(opsFormSubmissions.organizationId, orgId),
            eq(opsFormSubmissions.formId, formId),
            isNull(opsFormSubmissions.deletedAt),
            sql`${opsFormSubmissions.payload} ? ${key}`,
          ),
        );
      slipsWithAnswers[key] = row?.n ?? 0;
    }
    const steps = (await this.db.db.execute(sql`
      select s.key, s.name, t.name as chain,
        (select count(*)::int from tasks k
           where k.organization_id = ${orgId} and k.process_step_id = s.id
             and k.deleted_at is null
             and k.status in ('todo','in_progress','blocked','on_hold')) as open_tasks
      from process_steps s join process_templates t on t.id = s.template_id
      where t.organization_id = ${orgId} and s.form_ids @> ${JSON.stringify([formId])}::jsonb
    `)) as unknown as { rows?: any[] } | any[];
    const stepRows = (Array.isArray(steps) ? steps : (steps.rows ?? [])).map(
      (r: any) => ({
        chain: r.chain as string,
        stepKey: r.key as string,
        stepName: r.name as string,
        openTasks: Number(r.open_tasks ?? 0),
      }),
    );
    // A question turned into a number: how many saved answers read as a number
    // (Form data health converts them) and which are text a person must fix.
    const oldByKey = fieldsByKey(form.fields);
    const toNumber = [...fieldsByKey(fields).values()].filter((f) => {
      const old = oldByKey.get(f.key);
      return (
        old &&
        (f.type === 'number' || f.type === 'integer') &&
        old.type !== 'number' &&
        old.type !== 'integer'
      );
    });
    const retypedToNumber: {
      key: string;
      label: string;
      convertible: number;
      notNumbers: { submissionId: string; value: string }[];
    }[] = [];
    for (const f of toNumber) {
      const rows = await this.db.db
        .select({
          id: opsFormSubmissions.id,
          v: sql<unknown>`${opsFormSubmissions.payload} -> ${f.key}`,
        })
        .from(opsFormSubmissions)
        .where(
          and(
            eq(opsFormSubmissions.organizationId, orgId),
            eq(opsFormSubmissions.formId, formId),
            isNull(opsFormSubmissions.deletedAt),
            sql`${opsFormSubmissions.payload} ? ${f.key}`,
          ),
        );
      let convertible = 0;
      const notNumbers: { submissionId: string; value: string }[] = [];
      for (const r of rows) {
        if (r.v === null || r.v === undefined || r.v === '') continue;
        if (Number.isFinite(parseFormNumber(r.v))) convertible += 1;
        else notNumbers.push({ submissionId: r.id, value: String(r.v) });
      }
      retypedToNumber.push({ key: f.key, label: f.label, convertible, notNumbers: notNumbers.slice(0, 50) });
    }
    return {
      formId,
      ...diff,
      slipsWithAnswers,
      retypedToNumber,
      steps: stepRows,
      openTasks: stepRows.reduce((n, s) => n + s.openTasks, 0),
      whatHappens: diff.breaking
        ? 'Old slips keep their answers (each slip keeps the questions it was filled with), but the removed or re-keyed questions drop out of lists, exports, lookups, formulas, chain rules and dashboards that read them by key. Open tasks on these steps stay open and close with the new form.'
        : 'No question is removed or re-keyed; old slips and open tasks are not affected.',
    };
  }

  async updateForm(
    orgId: string,
    userId: string,
    formId: string,
    dto: UpdateOpsFormDto,
  ) {
    const form = await this.getForm(orgId, formId);
    if (form.status === 'archived') {
      throw new BadRequestException('Archived forms cannot be edited');
    }
    if (dto.fields) {
      this.operations.validateFieldTree(dto.fields, 'form');
      assertLeadLinkFields(dto.fields);
      await this.assertSubformTargets(orgId, formId, dto.fields);
      await this.assertFormulaExpressions(orgId, dto.fields);
      await this.assertCrossFormRefs(orgId, formId, dto.fields);
    }
    if (dto.settings && 'leadLink' in dto.settings) {
      dto = {
        ...dto,
        settings: {
          ...dto.settings,
          leadLink: normalizeLeadLink(dto.settings.leadLink),
        },
      };
    }

    // Master list: the name question must stay a top-level text question, unique.
    const masterAfter =
      dto.settings && 'master' in dto.settings
        ? mergeMasterSetting(readMasterSetting(form.settings), readMasterSetting(dto.settings))
        : readMasterSetting(form.settings);
    if (masterAfter || (dto.settings && 'master' in dto.settings)) {
      const masterFields = this.masterFields(dto.fields ?? form.fields, masterAfter);
      if (dto.fields || masterFields !== form.fields) {
        dto = { ...dto, fields: masterFields };
      }
      if (dto.settings && 'master' in dto.settings) {
        dto = { ...dto, settings: { ...dto.settings, master: masterAfter } };
      }
    }

    const changes: Record<string, unknown> = {};
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.name !== undefined && dto.name.trim() !== form.name) {
      changes.name = { from: form.name, to: dto.name.trim() };
      patch.name = dto.name.trim();
    }
    if (dto.description !== undefined && dto.description !== form.description) {
      changes.description = { from: form.description, to: dto.description };
      patch.description = dto.description;
    }
    if (dto.groupIds !== undefined) {
      const groupIds = await this.cleanGroupIds(orgId, dto.groupIds);
      if (JSON.stringify(groupIds) !== JSON.stringify(form.groupIds ?? [])) {
        changes.groups = { from: form.groupIds ?? [], to: groupIds };
        patch.groupIds = groupIds;
      }
    }
    if (dto.folder !== undefined) {
      const folder = dto.folder?.trim() || null;
      if (folder !== (form.folder ?? null)) {
        changes.folder = { from: form.folder ?? null, to: folder };
        patch.folder = folder;
      }
    }
    if (dto.fields !== undefined) {
      const lbl = (f: any) => String(f.label || f.key);
      const oldByLabel = new Map(
        (form.fields ?? []).map((f: any) => [lbl(f), f]),
      );
      const newByLabel = new Map(dto.fields.map((f: any) => [lbl(f), f]));
      const added = dto.fields.filter((f: any) => !oldByLabel.has(lbl(f)));
      const removed = (form.fields ?? []).filter(
        (f: any) => !newByLabel.has(lbl(f)),
      );
      const retyped = dto.fields.filter((f: any) => {
        const old = oldByLabel.get(lbl(f));
        return old && old.type !== f.type;
      });
      const changed =
        added.length > 0 ||
        removed.length > 0 ||
        retyped.length > 0 ||
        JSON.stringify(form.fields) !== JSON.stringify(dto.fields);
      if (changed) {
        changes.fields = {
          from: form.fields.length,
          to: dto.fields.length,
          added: added.map(lbl),
          removed: removed.map(lbl),
          retyped: retyped.map(
            (f: any) =>
              `${lbl(f)} (${oldByLabel.get(lbl(f))?.type} → ${f.type})`,
          ),
        };
      }
      patch.fields = dto.fields;
    }
    if (
      dto.audience !== undefined &&
      JSON.stringify(dto.audience) !== JSON.stringify(form.audience)
    ) {
      changes.audience = { from: form.audience, to: dto.audience };
      patch.audience = dto.audience;
    }
    if (dto.settings !== undefined) {
      const merged = { ...form.settings, ...definedOnly(dto.settings) };
      validateFormAiSettings(merged, (patch.fields as OpsFieldDefinition[] | undefined) ?? dto.fields ?? form.fields);
      if (JSON.stringify(merged) !== JSON.stringify(form.settings)) {
        changes.settings = { from: form.settings, to: merged };
        patch.settings = merged;
      }
    }

    const [updated] = await this.db.db
      .update(opsForms)
      .set(patch)
      .where(eq(opsForms.id, form.id))
      .returning();
    if (Object.keys(changes).length > 0) {
      await this.logEvent(orgId, form.id, 'updated', userId, changes);
    }
    // New / moved phone link: match the slips already on this form.
    const linkKey = leadLinkFieldKey(updated.fields);
    if (linkKey && linkKey !== leadLinkFieldKey(form.fields)) {
      this.events?.emit(OPS_FORM_LEAD_LINK_CHANGED_EVENT, {
        organizationId: orgId,
        formId: form.id,
      });
    }
    // Questions changed: say how many saved entries are still on the old ones,
    // so the owner is offered to move them (Form data health).
    const oldVersionEntries = dto.fields
      ? await this.entriesOnOldVersion(orgId, form.id, updated.fields)
      : undefined;
    return oldVersionEntries === undefined ? updated : { ...updated, oldVersionEntries };
  }

  private async setStatus(
    orgId: string,
    userId: string,
    formId: string,
    status: 'published' | 'archived',
  ) {
    const form = await this.getForm(orgId, formId);
    if (status === 'published' && form.fields.length === 0) {
      throw new BadRequestException('Cannot publish a form without fields');
    }
    const [updated] = await this.db.db
      .update(opsForms)
      .set({
        status,
        updatedAt: new Date(),
        ...(status === 'published' ? { publishedAt: new Date() } : {}),
      })
      .where(eq(opsForms.id, form.id))
      .returning();
    await this.logEvent(
      orgId,
      form.id,
      status === 'published' ? 'published' : 'archived',
      userId,
      {
        name: form.name,
      },
    );
    return updated;
  }

  publishForm(orgId: string, userId: string, formId: string) {
    return this.setStatus(orgId, userId, formId, 'published');
  }

  archiveForm(orgId: string, userId: string, formId: string) {
    return this.setStatus(orgId, userId, formId, 'archived');
  }

  // --- submissions ---

  /** The entry an earlier send with this app id already saved (deleted ones too). */
  private async findByClientSubmissionId(
    orgId: string,
    formId: string,
    clientSubmissionId: string,
    tx: Pick<typeof this.db.db, 'select'> = this.db.db,
  ) {
    const [row] = await tx
      .select()
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          eq(opsFormSubmissions.formId, formId),
          eq(opsFormSubmissions.clientSubmissionId, clientSubmissionId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async submitForm(
    orgId: string,
    userId: string,
    formId: string,
    dto: SubmitOpsFormDto,
  ) {
    // Offline resend: the first send was saved but its reply never reached the app.
    const clientSubmissionId = dto.clientSubmissionId?.trim() || null;
    if (clientSubmissionId) {
      const already = await this.findByClientSubmissionId(
        orgId,
        formId,
        clientSubmissionId,
      );
      if (already) return already;
    }
    const fullForm = await this.getForm(orgId, formId);
    let form = fullForm;
    if (form.deletedAt) {
      throw new BadRequestException('Form has been deleted');
    }
    if (form.status !== 'published') {
      throw new BadRequestException('Form is not published');
    }
    const role = await this.getMembershipRole(orgId, userId);
    if (!this.audienceAllows(form.audience, role, userId)) {
      throw new ForbiddenException('You are not allowed to submit this form');
    }
    // Questions hidden from this person are validated as if absent and stay blank.
    form = { ...form, fields: fieldsForViewer(form.fields, role, userId) };
    const settings = await this.getOrgSettings(orgId);
    const quickAdds = await this.createLookupQuickAdds(
      orgId,
      userId,
      role,
      form,
      await this.resolveLookupNameAnswers(
        orgId,
        form.fields,
        coerceLookupPayloadToSubmissionIds(form.fields, dto.payload ?? {}),
      ),
      settings,
    );
    const incoming = this.recordLookups
      ? await this.recordLookups.resolveNames(
          orgId,
          form.fields,
          quickAdds.payload,
        )
      : quickAdds.payload;
    let linkedSubmissionIds: string[] | null | undefined;
    let payloadToSave: Record<string, unknown> | undefined;
    let submission: typeof opsFormSubmissions.$inferSelect;
    let nestedSubmissionIds: string[] = [];
    /** Set when a parallel resend saved this entry first; that row is returned as is. */
    let alreadySaved: typeof opsFormSubmissions.$inferSelect | null = null;
    try {
      const filled = {
        ...stripComputedAnswers(
          form.fields,
          applyDefaults(form.fields, await this.applyLookupFill(orgId, form.fields, incoming)),
        ),
        ...(this.rollups?.emptyRollups(form.fields) ?? {}),
      };
      const cleaned = this.operations.validatePayload(
        form.fields,
        filled,
        'next_assignee_',
        orgId,
        {
          ...this.operations.payloadValidationOpts(settings),
          groupInherit: opsFormsGroupInheritEnabled(settings),
          ...(await this.formulaContext(orgId, form.fields, filled, settings)),
        },
      );
      if (this.recordLookups) {
        Object.assign(
          cleaned,
          await this.recordLookups.withRecordLabels(
            orgId,
            form.fields,
            cleaned,
          ),
        );
      }
      const lookupOn = opsFormsFeatureEnabled('lookup', settings);
      const broken = brokenRules(form.settings?.rules, cleaned);
      if (broken.length) throw new BadRequestException(broken[0]);
      if (!dto.allowDuplicate) await this.assertNotDuplicate(orgId, form, cleaned);

      // The uniqueness check, subform-row persistence, and the submission insert all
      // happen inside one locked transaction, so a concurrent request cannot slip a
      // duplicate "unique" value in between the check and the write. If the insert
      // fails (e.g. an older DB lacking linked_submission_ids), the whole transaction
      // rolls back — including any subform rows — so the retry below re-runs the same
      // sequence from scratch rather than re-inserting only the parent row.
      const runInTx = (includeLinkedIds: boolean) =>
        this.db.db.transaction(async (tx) => {
          await tx.execute(
            sql`select pg_advisory_xact_lock(${OPS_FORM_UNIQUE_LOCK_NS}, hashtext(${form.id}::text))`,
          );
          if (clientSubmissionId) {
            alreadySaved = await this.findByClientSubmissionId(
              orgId,
              form.id,
              clientSubmissionId,
              tx,
            );
            if (alreadySaved) return alreadySaved;
          }
          await this.assertUniqueAnswers(
            orgId,
            form.id,
            form.fields,
            cleaned,
            undefined,
            tx,
          );
          if (this.rollups) {
            Object.assign(
              cleaned,
              await this.rollups.nextAutoNumbers(
                tx,
                orgId,
                form.id,
                fullForm.fields,
              ),
            );
          }
          const nested = await this.persistSubformRows(
            orgId,
            userId,
            form.id,
            form.fields,
            incoming,
            cleaned,
            settings,
            tx,
          );
          Object.assign(cleaned, nested.patch);
          nestedSubmissionIds = nested.ids;
          // Full field list: this writes the form back, so hidden questions must stay in it.
          await this.appendSelectOptionsIfEnabled(
            orgId,
            formId,
            fullForm.fields,
            cleaned,
            settings,
          );
          if (lookupOn) {
            linkedSubmissionIds =
              (await this.resolveLinkedSubmissionIds(
                orgId,
                form.fields,
                cleaned,
              )) ?? undefined;
          }
          if (nested.ids.length) {
            linkedSubmissionIds = [
              ...new Set([...(linkedSubmissionIds ?? []), ...nested.ids]),
            ];
          }
          const pulledPayload = await this.withLookupAnswerPulls(
            orgId,
            settings,
            form.fields,
            cleaned,
          );
          payloadToSave = lookupOn
            ? await this.rememberLookupAnswers(
                orgId,
                form.fields,
                pulledPayload,
              )
            : pulledPayload;
          // One entry per item per chain step: a step already filled by someone is refused.
          await assertStepSlipAllowed(
            tx,
            orgId,
            form.id,
            fullForm.fields,
            payloadToSave ?? {},
            userId,
            await loadOrgTimezone(this.db.db, orgId),
          );
          // Not in another slip of this step already: one slip per item per step.
          await assertNotInOtherSlip(
            tx,
            orgId,
            form.id,
            fullForm.fields,
            payloadToSave ?? {},
            null,
          );
          const [created] = await tx
            .insert(opsFormSubmissions)
            .values({
              organizationId: orgId,
              formId: form.id,
              formSnapshot: fullForm.fields,
              payload: payloadToSave,
              submittedBy: userId,
              ...(clientSubmissionId ? { clientSubmissionId } : {}),
              ...(includeLinkedIds && linkedSubmissionIds
                ? { linkedSubmissionIds }
                : {}),
            })
            .returning();
          return created;
        });

      try {
        submission = await runInTx(true);
      } catch (err: any) {
        const msg = String(err?.message || err || '');
        // Older DBs may lack linked_submission_ids — retry the whole thing without it.
        if (linkedSubmissionIds && /linked_submission_ids/i.test(msg)) {
          submission = await runInTx(false);
        } else {
          throw err;
        }
      }
    } catch (err) {
      await this.discardLookupQuickAdds(orgId, quickAdds.created);
      throw err;
    }
    if (alreadySaved) {
      await this.discardLookupQuickAdds(orgId, quickAdds.created);
      return alreadySaved;
    }
    for (const row of quickAdds.created) {
      await this.logEvent(orgId, row.formId, 'submission_created', userId, {
        summary: `Lookup se nayi entry (${form.name})`,
        submissionId: row.id,
        fromFormId: form.id,
        fromSubmissionId: submission.id,
      });
    }

    if (opsFormsFeatureEnabled('health', settings) && dto.sessionId) {
      await this.completeFillSession(orgId, dto.sessionId, submission.id);
    }
    try {
      await this.applyLookupSplit(
        orgId,
        userId,
        form.fields,
        payloadToSave!,
        submission.id,
      );
    } catch (splitErr) {
      await this.db.db
        .update(opsFormSubmissions)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(opsFormSubmissions.id, submission.id));
      throw splitErr;
    }
    if ((form.settings as { stockReceipt?: boolean } | null)?.stockReceipt) {
      await this.stock.receiveFromPayload(
        orgId,
        payloadToSave!,
        userId,
        form.id,
      );
    } else {
      await this.stock.applyUse(
        orgId,
        form.id,
        form.fields,
        payloadToSave!,
        submission.id,
        userId,
      );
    }
    // Totals on the entries this slip links to (sourced, dispatched…) follow it now,
    // before the chain engine reads them for a step's "done when" rule.
    await this.rollups?.refreshFromChild(orgId, form.id, [payloadToSave]);
    await this.logEvent(orgId, form.id, 'submission_created', userId, {
      summary: 'New entry',
      submissionId: submission.id,
    });
    this.emitSubmissionEvent(OPS_SUBMISSION_CREATED_EVENT, {
      organizationId: orgId,
      formId: form.id,
      submissionId: submission.id,
      actorId: userId,
      at: submission.createdAt,
      // Blocks added with "+ new" inside a lookup start their chain like nested register rows;
      // without this the slip that created them closed nothing.
      nestedSubmissionIds: [
        ...nestedSubmissionIds,
        ...quickAdds.created.map((r) => r.id),
      ],
    });
    return submission;
  }

  /** Past slips whose chosen field matches. Capped so a one-letter search cannot dump the whole form. */
  async searchPriorEntries(orgId: string, formId: string, q: string) {
    const needle = q.trim().slice(0, 80);
    if (needle.length < 2) return [];
    const form = await this.getForm(orgId, formId);
    const key = String(form.settings?.priorEntryKey ?? '').trim();
    if (!key) return [];
    const leaves = this.collectAnalyticsLeaves(form.fields).filter(
      (leaf) => !leaf.slotted,
    );
    if (!leaves.some((leaf) => leaf.key === key)) return [];
    const match = this.payloadFieldMatches(key, needle);
    const rows = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
        createdAt: opsFormSubmissions.createdAt,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.formId, form.id),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
          match,
        ),
      )
      .orderBy(desc(opsFormSubmissions.createdAt))
      .limit(200);
    const wanted = (form.settings?.priorEntryShowKeys ?? []).filter((k) =>
      leaves.some((leaf) => leaf.key === k),
    );
    const showKeys = (wanted.length ? wanted : [key]).slice(0, 6);
    const show = showKeys
      .map((k) => leaves.find((leaf) => leaf.key === k))
      .filter((leaf): leaf is NonNullable<typeof leaf> => !!leaf);
    return rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      line: show
        .map((leaf) => {
          const value = row.payload?.[leaf.key];
          if (value == null || value === '') return '';
          return `${leaf.label}: ${textOf(value).slice(0, 48)}`;
        })
        .filter(Boolean)
        .join(' · '),
    }));
  }

  async listSubmissions(
    orgId: string,
    formId: string,
    opts: ListOpsSubmissionsOpts = {},
  ) {
    const form = await this.getForm(orgId, formId, { includeDeleted: true });
    const page = Math.max(
      1,
      Number.isFinite(opts.page) ? Math.trunc(opts.page as number) : 1,
    );
    const limit = Math.min(
      2000,
      Math.max(
        1,
        Number.isFinite(opts.limit) ? Math.trunc(opts.limit as number) : 50,
      ),
    );
    const role = opts.userId
      ? await this.getMembershipRole(orgId, opts.userId)
      : null;
    const seeAll =
      this.canManageAllSlips(role) ||
      (!!opts.userId &&
        (await this.seesAllEntries(orgId, opts.userId, role, form)));
    const leaves = this.collectAnalyticsLeaves(form.fields);
    const filterLeaves = this.collectFilterLeaves(form.fields);
    const typeByKey = new Map([
      ...leaves.map((l) => [l.key, l.type] as const),
      ...filterLeaves.map((l) => [l.key, l.type] as const),
    ]);
    const allowedKeys = new Set(leaves.map((l) => l.key));
    const filterKeys = new Set(filterLeaves.map((l) => l.key));

    const clauses: SQL[] = [
      eq(opsFormSubmissions.formId, formId),
      eq(opsFormSubmissions.organizationId, orgId),
      isNull(opsFormSubmissions.deletedAt),
    ];
    if (!seeAll && opts.userId) {
      clauses.push(eq(opsFormSubmissions.submittedBy, opts.userId));
    }

    const fromDay = parseIsoDateOnly(opts.from);
    const toDay = parseIsoDateOnly(opts.to);
    if (fromDay || toDay) {
      // Calendar days in the org's timezone.
      const tz = await loadOrgTimezone(this.db.db, orgId);
      if (fromDay) {
        clauses.push(
          sql`${opsFormSubmissions.createdAt} >= (${fromDay}::date::timestamp AT TIME ZONE ${tz})`,
        );
      }
      if (toDay) {
        clauses.push(
          sql`${opsFormSubmissions.createdAt} < ((${toDay}::date + 1)::timestamp AT TIME ZONE ${tz})`,
        );
      }
    }

    const q = likeNeedle(opts.q ?? '');
    if (q) {
      const pattern = `%${q}%`;
      const fieldMatch = [...allowedKeys]
        .slice(0, 24)
        .map((key) => this.payloadScalarIlike(key, pattern))
        .filter((part): part is SQL => !!part);
      for (const key of [...allowedKeys].slice(0, 24)) {
        if (typeByKey.get(key) !== 'lookup') continue;
        const ref = this.lookupRefMatches(orgId, key, pattern);
        if (ref) fieldMatch.push(ref);
      }
      clauses.push(
        fieldMatch.length
          ? sql`(
              coalesce(${users.name}, '') ILIKE ${pattern}
              OR coalesce(${users.email}, '') ILIKE ${pattern}
              OR ${sql.join(fieldMatch, sql` OR `)}
            )`
          : sql`(
              coalesce(${users.name}, '') ILIKE ${pattern}
              OR coalesce(${users.email}, '') ILIKE ${pattern}
            )`,
      );
    }

    const fieldFilters = parseFieldFilters(opts.filtersJson);
    for (const [key, raw] of Object.entries(fieldFilters).slice(0, 8)) {
      if (key === '__all') {
        const needle = likeNeedle(raw);
        if (!needle) continue;
        const pattern = `%${needle}%`;
        const viaLookup = [...allowedKeys]
          .filter((k) => typeByKey.get(k) === 'lookup')
          .map((k) => this.lookupRefMatches(orgId, k, pattern))
          .filter((part): part is SQL => !!part);
        clauses.push(
          sql`(${opsFormSubmissions.payload}::text ILIKE ${pattern}
            OR coalesce(${users.name}, '') ILIKE ${pattern}
            OR coalesce(${users.email}, '') ILIKE ${pattern}
            ${viaLookup.length ? sql`OR ${sql.join(viaLookup, sql` OR `)}` : sql``})`,
        );
        continue;
      }
      if (key === 'submittedBy') {
        const needle = likeNeedle(raw);
        if (!needle) continue;
        const pattern = `%${needle}%`;
        clauses.push(
          sql`(coalesce(${users.name}, '') ILIKE ${pattern} OR coalesce(${users.email}, '') ILIKE ${pattern})`,
        );
        continue;
      }
      if (!filterKeys.has(key)) continue;
      const pk = sqlPayloadKey(key);
      if (!pk) continue;
      const type = typeByKey.get(key) ?? 'text';
      const needle = likeNeedle(raw);
      if (!needle) continue;
      if (type === 'boolean') {
        const truthy = ['yes', 'true', '1', 'haan'].includes(
          needle.toLowerCase(),
        );
        const falsy = ['no', 'false', '0', 'na'].includes(needle.toLowerCase());
        if (truthy) {
          clauses.push(
            sql`lower(coalesce(payload->>${pk}, '')) IN ('true', 'yes', '1')`,
          );
        } else if (falsy) {
          clauses.push(
            sql`lower(coalesce(payload->>${pk}, '')) IN ('false', 'no', '0', '')`,
          );
        } else {
          clauses.push(this.payloadFieldMatches(key, needle));
        }
      } else if (
        (type === 'number' || type === 'integer') &&
        /^-?\d+(\.\d+)?$/.test(needle)
      ) {
        clauses.push(
          sql`(payload->>${pk}) ~ '^-?\\d+(\\.\\d+)?$' AND (payload->>${pk})::numeric = ${Number(needle)}`,
        );
      } else if (type === 'lookup') {
        const own = this.payloadFieldMatches(key, needle);
        const ref = this.lookupRefMatches(orgId, key, `%${needle}%`);
        clauses.push(ref ? sql`(${own} OR ${ref})` : own);
      } else if (type === 'select' || type === 'text') {
        clauses.push(this.payloadFieldMatches(key, needle));
      } else {
        clauses.push(this.payloadFieldMatches(key, needle));
      }
    }

    const where = and(...clauses);
    const sortDir = opts.sortDir === 'asc' ? 'asc' : 'desc';
    const sortBy = (opts.sortBy ?? 'createdAt').trim();
    let orderExpr: SQL;
    if (sortBy === 'submittedBy') {
      orderExpr =
        sortDir === 'asc'
          ? sql`${users.name} ASC NULLS LAST`
          : sql`${users.name} DESC NULLS LAST`;
    } else if (sortBy !== 'createdAt' && allowedKeys.has(sortBy)) {
      const pk = sqlPayloadKey(sortBy);
      const type = typeByKey.get(sortBy) ?? 'text';
      if (pk && (type === 'number' || type === 'integer')) {
        orderExpr =
          sortDir === 'asc'
            ? sql`NULLIF(payload->>${pk}, '')::numeric ASC NULLS LAST`
            : sql`NULLIF(payload->>${pk}, '')::numeric DESC NULLS LAST`;
      } else if (pk) {
        orderExpr =
          sortDir === 'asc'
            ? sql`payload->>${pk} ASC NULLS LAST`
            : sql`payload->>${pk} DESC NULLS LAST`;
      } else {
        orderExpr =
          sortDir === 'asc'
            ? sql`${opsFormSubmissions.createdAt} ASC`
            : sql`${opsFormSubmissions.createdAt} DESC`;
      }
    } else {
      orderExpr =
        sortDir === 'asc'
          ? sql`${opsFormSubmissions.createdAt} ASC`
          : sql`${opsFormSubmissions.createdAt} DESC`;
    }

    const rows = await this.db.db
      .select({
        submission: opsFormSubmissions,
        submitterName: users.name,
        submitterEmail: users.email,
      })
      .from(opsFormSubmissions)
      .leftJoin(users, eq(users.id, opsFormSubmissions.submittedBy))
      .where(where)
      // id breaks ties: slips saved together share createdAt, and without it a
      // page edge could show one twice and skip the other (CSV export, pages).
      .orderBy(orderExpr, asc(opsFormSubmissions.id))
      .limit(limit)
      .offset((page - 1) * limit);

    const [{ count }] = await this.db.db
      .select({ count: sql<number>`count(*)::int` })
      .from(opsFormSubmissions)
      .leftJoin(users, eq(users.id, opsFormSubmissions.submittedBy))
      .where(where);

    return {
      data: rows.map(({ submission, submitterName, submitterEmail }) => ({
        ...submission,
        submitterName,
        submitterEmail,
      })),
      page,
      limit,
      total: Number(count) || 0,
    };
  }

  async exportSubmissionsCsv(
    orgId: string,
    formId: string,
    userId: string,
  ): Promise<{ filename: string; csv: string; truncated: boolean }> {
    const form = await this.getForm(orgId, formId, {
      includeDeleted: true,
      userId,
    });
    const leaves = this.collectAnalyticsLeaves(form.fields);
    const pageSize = 500;
    const maxPages = 40;
    let page = 1;
    let truncated = false;
    const subs: Awaited<ReturnType<typeof this.listSubmissions>>['data'] = [];
    for (;;) {
      const batch = await this.listSubmissions(orgId, formId, {
        page,
        limit: pageSize,
        userId,
        sortBy: 'createdAt',
        sortDir: 'asc',
      });
      subs.push(...batch.data);
      if (batch.data.length < pageSize) break;
      if (page * pageSize >= (batch.total || 0)) break;
      page += 1;
      if (page > maxPages) {
        truncated = true;
        break;
      }
    }
    // Repeated (per-block) answers are saved as `<key>_<n>`: one column per slot used.
    const slotCount = new Map<string, number>();
    for (const sub of subs) {
      for (const k of Object.keys(sub.payload || {})) {
        const m = /^(.+)_(\d+)$/.exec(k);
        if (!m) continue;
        const n = Number(m[2]);
        if (n > (slotCount.get(m[1]) ?? 0)) slotCount.set(m[1], n);
      }
    }
    const columns: { key: string; label: string }[] = [];
    for (const leaf of leaves) {
      const label = leaf.label || leaf.key;
      const slots = leaf.slotted ? (slotCount.get(leaf.key) ?? 0) : 0;
      if (!slots) {
        columns.push({ key: leaf.key, label });
        continue;
      }
      for (let n = 1; n <= slots; n++) {
        columns.push({ key: `${leaf.key}_${n}`, label: `${label} (${n})` });
      }
    }
    const merged = mergeSameLabelColumns(columns);
    const headers = [
      'Submitted At',
      'Submitted By',
      'Submitter Email',
      ...merged.map((c) => c.label),
    ];
    const rows: string[] = [headers.map((h) => this.csvCell(h)).join(',')];
    for (const sub of subs) {
      const payload = sub.payload || {};
      const cells = [
        sub.createdAt ? new Date(sub.createdAt).toISOString() : '',
        sub.submitterName || '',
        sub.submitterEmail || '',
        ...merged.map((c) => firstFilledExportValue(payload, c.keys)),
      ];
      rows.push(cells.map((c) => this.csvCell(c)).join(','));
    }
    const slug = (form.name || 'form')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40);
    return {
      filename: `${slug || 'form'}-submissions.csv`,
      csv: rows.join('\r\n'),
      truncated,
    };
  }

  private csvCell(value: unknown): string {
    const s = value == null ? '' : textOf(value);
    if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  async getSubmission(
    orgId: string,
    userId: string,
    formId: string,
    submissionId: string,
    opts: { raw?: boolean; skipAccess?: boolean } = {},
  ) {
    const form = await this.getForm(orgId, formId, {
      includeDeleted: true,
      userId,
    });
    const [row] = await this.db.db
      .select({
        submission: opsFormSubmissions,
        submitterName: users.name,
        submitterEmail: users.email,
      })
      .from(opsFormSubmissions)
      .leftJoin(users, eq(users.id, opsFormSubmissions.submittedBy))
      .where(
        and(
          eq(opsFormSubmissions.id, submissionId),
          eq(opsFormSubmissions.formId, form.id),
          eq(opsFormSubmissions.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!row || row.submission.deletedAt) {
      throw new NotFoundException('Submission not found');
    }
    const role = await this.getMembershipRole(orgId, userId);
    if (
      !opts.skipAccess &&
      row.submission.submittedBy !== userId &&
      !(await this.seesAllEntries(orgId, userId, role, form))
    ) {
      throw new ForbiddenException('You can only open your own submission');
    }
    const submission = opts.raw
      ? row.submission
      : {
          ...row.submission,
          payload: await this.withLiveSubformRows(
            orgId,
            row.submission,
            row.submission.formSnapshot?.length
              ? row.submission.formSnapshot
              : form.fields,
          ),
        };
    return {
      ...submission,
      submitterName: row.submitterName,
      submitterEmail: row.submitterEmail,
    };
  }

  /**
   * Subform rows as their own entries hold them now (a row's entry may have been
   * edited on its own form since), so an edit opens with today's answers.
   */
  private async withLiveSubformRows(
    orgId: string,
    sub: typeof opsFormSubmissions.$inferSelect,
    formFields: OpsFieldDefinition[],
  ): Promise<Record<string, unknown>> {
    const payload = { ...(sub.payload ?? {}) };
    const fields: OpsFieldDefinition[] = [];
    walkSubformFields(formFields, (f) => fields.push(f));
    const ids = fields.flatMap((f) =>
      storedSubformRows(payload[f.key]).map((r) => r.submissionId),
    );
    if (!ids.length) return payload;
    const live = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          inArray(opsFormSubmissions.id, ids),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      );
    const byId = new Map(live.map((r) => [r.id, r.payload ?? {}]));
    for (const f of fields) {
      if (!Array.isArray(payload[f.key])) continue;
      payload[f.key] = storedSubformRows(payload[f.key])
        .filter((r) => byId.has(r.submissionId))
        .map((r) => ({
          submissionId: r.submissionId,
          payload: byId.get(r.submissionId)!,
        }));
    }
    return payload;
  }

  async updateSubmission(
    orgId: string,
    userId: string,
    formId: string,
    submissionId: string,
    dto: SubmitOpsFormDto,
    /** The chain already checked this person may fix the slip (a doer of its step). */
    opts: { checkedByChain?: boolean } = {},
  ) {
    const form = await this.getForm(orgId, formId);
    if (form.status !== 'published') {
      throw new BadRequestException('Form is not published');
    }
    const sub = await this.getSubmission(orgId, userId, formId, submissionId, {
      raw: true,
      skipAccess: opts.checkedByChain === true,
    });
    const settings = await this.getOrgSettings(orgId);
    const role = await this.getMembershipRole(orgId, userId);
    // Managers fix anyone's entry; everyone else their own, while the form is still theirs to fill.
    if (
      !opts.checkedByChain &&
      !this.canManageAllSlips(role) &&
      !this.audienceAllows(form.audience, role, userId)
    ) {
      throw new ForbiddenException(
        'You are not allowed to edit entries of this form',
      );
    }
    // useCurrentForm: judge the slip by today's form, so answers under questions the
    // form no longer has are dropped. That is the only way an old slip moves onto a
    // renamed key — a merged snapshot keeps the old question, and a required one then
    // has to be answered forever. Managers and the owner only, since it drops answers.
    if (dto.useCurrentForm && !this.canManageAllSlips(role)) {
      throw new ForbiddenException(
        'Only a manager or the owner can move an entry onto the current form',
      );
    }
    const fullSnapshot = dto.useCurrentForm
      ? form.fields
      : sub.formSnapshot?.length
        ? snapshotWithNewQuestions(sub.formSnapshot, form.fields)
        : form.fields;
    const snapshotFields = fieldsForViewer(fullSnapshot, role, userId);
    const quickAdds = await this.createLookupQuickAdds(
      orgId,
      userId,
      role,
      // Today's settings decide quick-add, so an owner can switch it on for old slips too.
      form,
      await this.resolveLookupNameAnswers(
        orgId,
        snapshotFields,
        coerceLookupPayloadToSubmissionIds(snapshotFields, dto.payload ?? {}),
      ),
      settings,
      sub.id,
    );
    const incoming = this.recordLookups
      ? await this.recordLookups.resolveNames(
          orgId,
          snapshotFields,
          quickAdds.payload,
        )
      : quickAdds.payload;
    try {
      const cleaned = this.operations.validatePayload(
        snapshotFields,
        incoming,
        'next_assignee_',
        orgId,
        {
          ...this.operations.payloadValidationOpts(settings),
          ...(await this.formulaContext(
            orgId,
            snapshotFields,
            incoming,
            settings,
            sub.payload ?? {},
          )),
        },
      );
      if (this.recordLookups) {
        Object.assign(
          cleaned,
          await this.recordLookups.withRecordLabels(
            orgId,
            snapshotFields,
            cleaned,
          ),
        );
      }
      const lookupOn = opsFormsFeatureEnabled('lookup', settings);

      // Same locked-transaction pattern as submitForm: the uniqueness check, subform
      // rows, and the submission update happen atomically so a concurrent edit/submit
      // cannot slip a duplicate "unique" value in between the check and the write.
      const prev = sub.payload ?? {};
      let rowsDone: SubformRowsResult | null = null;
      let answersChanged = false;
      const result = await this.db.db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(${OPS_FORM_UNIQUE_LOCK_NS}, hashtext(${form.id}::text))`,
        );
        await this.assertUniqueAnswers(
          orgId,
          form.id,
          snapshotFields,
          cleaned,
          sub.id,
          tx,
        );
        const nested = await this.persistSubformRows(
          orgId,
          userId,
          form.id,
          snapshotFields,
          incoming,
          cleaned,
          settings,
          tx,
          prev,
        );
        rowsDone = nested;
        Object.assign(cleaned, nested.patch);
        await this.appendSelectOptionsIfEnabled(
          orgId,
          formId,
          form.fields,
          cleaned,
          settings,
        );
        let linkedSubmissionIds = lookupOn
          ? await this.resolveLinkedSubmissionIds(
              orgId,
              snapshotFields,
              cleaned,
            )
          : undefined;
        if (nested.ids.length) {
          linkedSubmissionIds = [
            ...new Set([...(linkedSubmissionIds ?? []), ...nested.ids]),
          ];
        }
        const pulledPayload = await this.withLookupAnswerPulls(
          orgId,
          settings,
          snapshotFields,
          cleaned,
        );
        const payloadToSave = {
          // Answers under old keys no question owns any more stay as they were —
          // except when the slip is being moved onto today's form, which is exactly
          // the request to let those go.
          ...(dto.useCurrentForm ? {} : answersOutsideFields(fullSnapshot, prev)),
          // Answers to questions this person cannot see are kept as they were.
          ...hiddenAnswers(fullSnapshot, prev, role, userId),
          ...(lookupOn
            ? await this.rememberLookupAnswers(
                orgId,
                snapshotFields,
                pulledPayload,
                form.fields,
              )
            : pulledPayload),
          // Running numbers and totals are the server's; an edit never changes them.
          ...keepComputedAnswers(fullSnapshot, prev),
        };
        const diff = payloadFieldDiff(prev, payloadToSave);
        // Moving onto today's form still has to be written even when no answer moved,
        // since the slip's questions themselves change.
        if (diff.fieldsChanged.length === 0 && !lookupOn && !dto.useCurrentForm) {
          return sub;
        }
        // An item added to this slip must not already be in another slip of the step.
        if (diff.fieldsChanged.length) {
          await assertNotInOtherSlip(
            tx,
            orgId,
            form.id,
            fullSnapshot,
            payloadToSave,
            { submissionId: sub.id, previousPayload: prev },
          );
        }
        if (diff.fieldsChanged.length) {
          await this.saveVersion(
            tx,
            orgId,
            form.id,
            sub.id,
            userId,
            diff.fieldsChanged,
          );
        }
        const [updated] = await tx
          .update(opsFormSubmissions)
          .set({
            payload: payloadToSave,
            // Moved onto today's form: the slip now carries today's questions, so it
            // opens and exports like a fresh one.
            ...(dto.useCurrentForm ? { formSnapshot: form.fields } : {}),
            // A save that changed no answer only refreshes links; it is not an edit.
            ...(diff.fieldsChanged.length
              ? { updatedAt: new Date(), updatedBy: userId }
              : {}),
            ...(lookupOn || nested.ids.length
              ? { linkedSubmissionIds: linkedSubmissionIds ?? [] }
              : {}),
          })
          .where(eq(opsFormSubmissions.id, sub.id))
          .returning();
        if (diff.fieldsChanged.length) {
          await this.logEvent(
            orgId,
            form.id,
            'submission_edited',
            userId,
            {
              submissionId: sub.id,
              fieldsChanged: diff.fieldsChanged,
              from: diff.from,
              to: diff.to,
            },
            tx,
          );
        }
        answersChanged = diff.fieldsChanged.length > 0;
        return updated;
      });
      // A hissa added while editing becomes its own block slip, like at submit.
      if (result !== sub && answersChanged) {
        await this.applyLookupSplit(
          orgId,
          userId,
          form.fields,
          result.payload ?? {},
          sub.id,
          true,
        );
      }
      if (result !== sub && answersChanged && this.rollups) {
        await this.rollups.refreshFromChild(orgId, form.id, [
          result.payload,
          prev,
        ]);
        await this.rollups.refreshRecord(orgId, sub.id);
      }
      if (result !== sub && answersChanged) {
        if (
          !(form.settings as { stockReceipt?: boolean } | null)?.stockReceipt
        ) {
          try {
            await this.stock.reapplyUse(
              orgId,
              form.id,
              // Every question, not just the editor's: hidden stock fields keep their booking.
              fullSnapshot,
              result.payload ?? {},
              sub.id,
              userId,
            );
          } catch (err: any) {
            this.logger.warn(
              `Stock not re-booked for edited ${sub.id}: ${err?.message || err}`,
            );
          }
        }
        this.emitSubmissionEvent(OPS_SUBMISSION_UPDATED_EVENT, {
          organizationId: orgId,
          formId: form.id,
          submissionId: sub.id,
          actorId: userId,
          at: new Date(),
          previousPayload: sub.payload ?? {},
        });
      }
      this.emitRowEvents(orgId, userId, rowsDone);
      // An edit can add a block with "+ new" too: it starts its own chain.
      for (const row of quickAdds.created) {
        this.emitSubmissionEvent(OPS_SUBMISSION_CREATED_EVENT, {
          organizationId: orgId,
          formId: row.formId,
          submissionId: row.id,
          actorId: userId,
          at: new Date(),
          nestedSubmissionIds: [],
        });
      }
      return result;
    } catch (err) {
      await this.discardLookupQuickAdds(orgId, quickAdds.created);
      throw err;
    }
  }

  /** Keep the answers an edit is about to replace. */
  private async saveVersion(
    exec: DbExecutor,
    orgId: string,
    formId: string,
    submissionId: string,
    replacedBy: string,
    fieldsChanged: string[],
  ) {
    const [row] = await exec
      .select()
      .from(opsFormSubmissions)
      .where(eq(opsFormSubmissions.id, submissionId))
      .limit(1);
    if (!row) return;
    const [{ last }] = await exec
      .select({
        last: sql<number>`coalesce(max(${opsFormSubmissionVersions.version}), 0)::int`,
      })
      .from(opsFormSubmissionVersions)
      .where(eq(opsFormSubmissionVersions.submissionId, submissionId));
    await exec.insert(opsFormSubmissionVersions).values({
      organizationId: orgId,
      formId,
      submissionId,
      version: Number(last) + 1,
      payload: row.payload ?? {},
      savedBy: row.updatedBy ?? row.submittedBy,
      savedAt: row.updatedAt ?? row.createdAt,
      replacedBy,
      fieldsChanged,
    });
  }

  /** Subform rows an edit added, changed or took out count like their own entries. */
  private emitRowEvents(
    orgId: string,
    userId: string,
    rows: SubformRowsResult | null,
  ) {
    if (!rows) return;
    const at = new Date();
    for (const row of rows.created) {
      this.emitSubmissionEvent(OPS_SUBMISSION_CREATED_EVENT, {
        organizationId: orgId,
        formId: row.formId,
        submissionId: row.submissionId,
        actorId: userId,
        at,
        nestedSubmissionIds: [],
      });
    }
    for (const row of rows.changed) {
      this.emitSubmissionEvent(OPS_SUBMISSION_UPDATED_EVENT, {
        organizationId: orgId,
        formId: row.formId,
        submissionId: row.submissionId,
        actorId: userId,
        at,
        previousPayload: row.previousPayload,
      });
    }
    for (const row of rows.removed) {
      this.emitSubmissionEvent(OPS_SUBMISSION_DELETED_EVENT, {
        organizationId: orgId,
        formId: row.formId,
        submissionId: row.submissionId,
        actorId: userId,
        at,
      });
    }
  }

  /** Earlier answers of one entry, newest first, plus who changed them. */
  /**
   * Move every saved entry of a form onto the form as it is today: answers under renamed
   * questions go to their new key, answers to questions that now sit in a repeat group go
   * to the first row's slot, and answers to questions the form no longer has are let go.
   * One call instead of editing hundreds of entries by hand; every entry keeps its id and
   * its replaced answers as a version, and no chain is moved.
   */
  async moveEntriesToCurrentForm(
    orgId: string,
    userId: string,
    formId: string,
    keyMap: Record<string, string>,
    opts: { dryRun?: boolean; refreshLinks?: boolean } = {},
  ) {
    const form = await this.getForm(orgId, formId);
    const role = await this.getMembershipRole(orgId, userId);
    if (!this.canManageAllSlips(role)) {
      throw new ForbiddenException(
        'Only a manager or the owner can move entries onto the current form',
      );
    }
    const repeated = repeatedKeys(form.fields);
    const rows = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          eq(opsFormSubmissions.formId, formId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      );

    const moved: string[] = [];
    const unchanged: string[] = [];
    const failed: { id: string; why: string }[] = [];
    let relinked = 0;
    for (const row of rows) {
      const before = row.payload ?? {};
      const after = movedPayload(before, keyMap, repeated);
      if (JSON.stringify(before) === JSON.stringify(after)) {
        unchanged.push(row.id);
        // Already on today's form: saving it again as it is only rebuilds its lookup
        // links (entries moved before repeat-row lookups were counted have none).
        if (opts.refreshLinks && !opts.dryRun) {
          try {
            await this.updateSubmission(orgId, userId, formId, row.id, {
              payload: before,
              useCurrentForm: true,
            });
            relinked += 1;
          } catch (e) {
            failed.push({ id: row.id, why: (e as Error).message });
          }
        }
        continue;
      }
      const wanted = rowsWanted(after, form.fields);
      if (wanted > 1) {
        failed.push({
          id: row.id,
          why: `asks for ${wanted} rows but only the first row's answers are there — fix this entry by hand`,
        });
        continue;
      }
      if (opts.dryRun) {
        moved.push(row.id);
        continue;
      }
      try {
        await this.updateSubmission(orgId, userId, formId, row.id, {
          payload: after,
          useCurrentForm: true,
        });
        moved.push(row.id);
      } catch (e) {
        failed.push({ id: row.id, why: (e as Error).message });
      }
    }
    return {
      dryRun: Boolean(opts.dryRun),
      total: rows.length,
      moved: moved.length,
      unchanged: unchanged.length,
      ...(opts.refreshLinks ? { relinked } : {}),
      failed,
      hint: opts.dryRun
        ? 'Nothing was saved. Call again with confirm=true to move them.'
        : undefined,
    };
  }

  /**
   * Form data health: what is wrong with the saved entries after the form
   * changed — entries on an old version of the questions, numbers saved as
   * text, numbers without a unit, answers under questions the form no longer
   * has, and numbers far off the usual (a kg value in a ton question).
   * Managers and the owner only. Reads only.
   */
  async dataHealth(orgId: string, userId: string, formId: string) {
    const { form, rows } = await this.healthRows(orgId, userId, formId);
    const label = this.entryLabeler(form.fields);
    let oldVersion = 0;
    let convertible = 0;
    let missingUnits = 0;
    const notNumbers: { submissionId: string; label: string; key: string; value: string }[] = [];
    const orphans = new Map<string, number>();
    let fixable = 0;
    for (const r of rows) {
      const old = onOldVersion(r.snapshot, form.fields);
      const p = entryProblems(r.payload, form.fields);
      if (old) oldVersion += 1;
      convertible += p.textNumbers.filter((t) => t.number !== null).length;
      missingUnits += p.missingUnits.length;
      for (const t of p.textNumbers)
        if (t.number === null)
          notNumbers.push({ submissionId: r.id, label: label(r.payload), key: t.key, value: t.value });
      for (const k of p.orphanKeys) orphans.set(k, (orphans.get(k) ?? 0) + 1);
      const changes =
        old || p.missingUnits.length > 0 || p.textNumbers.some((t) => t.number !== null);
      if (changes && !p.orphanKeys.length && !p.textNumbers.some((t) => t.number === null))
        fixable += 1;
    }
    const outliers = findOutliers(rows, form.fields).map((o) => {
      const row = rows.find((r) => r.id === o.submissionId);
      return { ...o, label: row ? label(row.payload) : '' };
    });
    const fieldLabel = (key: string) =>
      fieldsByKey(form.fields).get(key)?.label ??
      fieldsByKey(form.fields).get(slotBase(key))?.label ??
      key;
    return {
      formId,
      total: rows.length,
      oldVersion,
      textNumbers: { convertible, notNumbers: notNumbers.slice(0, 50), notNumbersCount: notNumbers.length },
      missingUnits,
      orphanAnswers: [...orphans.entries()]
        .map(([key, entries]) => ({ key, entries }))
        .sort((a, b) => b.entries - a.entries),
      outliers: outliers.slice(0, 100).map((o) => ({ ...o, question: fieldLabel(o.key) })),
      outliersCount: outliers.length,
      /** Entries "Fix" puts right without asking anything more. */
      fixable,
      healthy:
        oldVersion === 0 &&
        convertible === 0 &&
        missingUnits === 0 &&
        notNumbers.length === 0 &&
        orphans.size === 0 &&
        outliers.length === 0,
    };
  }

  /**
   * Put the entries right in one go: each one moves onto today's questions,
   * number text becomes a number and a missing unit gets the question's first
   * unit. `outliers` (from dataHealth, the owner's pick) divides those answers
   * by their factor. An entry with answers under removed questions is skipped
   * unless `dropRemoved` (those answers would be let go), and one with text
   * that is not a number is left for a hand fix. Every entry keeps its id and
   * its old answers as a version; no chain moves.
   */
  async fixDataHealth(
    orgId: string,
    userId: string,
    formId: string,
    opts: {
      dryRun?: boolean;
      dropRemoved?: boolean;
      outliers?: { submissionId: string; key: string; factor: number }[];
    } = {},
  ) {
    const { form, rows } = await this.healthRows(orgId, userId, formId);
    const scale = new Map<string, { key: string; factor: number }[]>();
    for (const o of opts.outliers ?? []) {
      const factor = Number(o?.factor);
      if (!o?.submissionId || !o?.key || !Number.isFinite(factor) || factor <= 0) continue;
      scale.set(o.submissionId, [...(scale.get(o.submissionId) ?? []), { key: o.key, factor }]);
    }
    let fixed = 0;
    let unchanged = 0;
    const skipped: { submissionId: string; why: string }[] = [];
    const failed: { submissionId: string; why: string }[] = [];
    for (const r of rows) {
      const p = entryProblems(r.payload, form.fields);
      let after = fixedPayload(r.payload, form.fields);
      for (const s of scale.get(r.id) ?? []) {
        const n = parseFormNumber(after[s.key]);
        if (Number.isFinite(n)) after = { ...after, [s.key]: scaled(n, s.factor) };
      }
      const changed =
        onOldVersion(r.snapshot, form.fields) ||
        JSON.stringify(after) !== JSON.stringify(r.payload);
      if (!changed) {
        unchanged += 1;
        continue;
      }
      if (p.orphanKeys.length && !opts.dropRemoved) {
        skipped.push({
          submissionId: r.id,
          why: `has answers under questions the form no longer has: ${p.orphanKeys.join(', ')}`,
        });
        continue;
      }
      const bad = p.textNumbers.filter((t) => t.number === null);
      if (bad.length) {
        skipped.push({
          submissionId: r.id,
          why: `text that is not a number: ${bad.map((b) => `${b.key} = "${b.value}"`).join(', ')}`,
        });
        continue;
      }
      if (opts.dryRun) {
        fixed += 1;
        continue;
      }
      try {
        await this.updateSubmission(orgId, userId, formId, r.id, {
          payload: after,
          useCurrentForm: true,
        });
        fixed += 1;
      } catch (e) {
        failed.push({ submissionId: r.id, why: (e as Error).message });
      }
    }
    return {
      dryRun: Boolean(opts.dryRun),
      total: rows.length,
      fixed,
      unchanged,
      skipped,
      failed,
    };
  }

  private async healthRows(orgId: string, userId: string, formId: string) {
    const form = await this.getForm(orgId, formId);
    const role = await this.getMembershipRole(orgId, userId);
    if (!this.canManageAllSlips(role)) {
      throw new ForbiddenException(
        "Only a manager or the owner can check or fix a form's data",
      );
    }
    const rows = (
      await this.db.db
        .select({
          id: opsFormSubmissions.id,
          payload: opsFormSubmissions.payload,
          snapshot: opsFormSubmissions.formSnapshot,
        })
        .from(opsFormSubmissions)
        .where(
          and(
            eq(opsFormSubmissions.organizationId, orgId),
            eq(opsFormSubmissions.formId, formId),
            isNull(opsFormSubmissions.deletedAt),
          ),
        )
        .orderBy(desc(opsFormSubmissions.createdAt))
    ).map((r) => ({
      id: r.id,
      payload: (r.payload ?? {}) as Record<string, unknown>,
      snapshot: (r.snapshot ?? []) as OpsFieldDefinition[],
    }));
    return { form, rows };
  }

  /** A short name for an entry: its first text answer (e.g. the block number). */
  private entryLabeler(fields: OpsFieldDefinition[]) {
    const keys = (fields ?? [])
      .filter((f) => f.type === 'text' && f.required)
      .concat((fields ?? []).filter((f) => f.type === 'text'))
      .map((f) => f.key);
    return (payload: Record<string, unknown>) => {
      for (const k of keys) {
        const v = payload?.[k];
        if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 60);
        if (typeof v === 'number') return String(v);
      }
      return '';
    };
  }

  /** How many entries are still on another version of the questions (after a form save). */
  private async entriesOnOldVersion(orgId: string, formId: string, fields: OpsFieldDefinition[]) {
    const rows = await this.db.db
      .select({ snapshot: opsFormSubmissions.formSnapshot })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          eq(opsFormSubmissions.formId, formId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      );
    return rows.filter((r) => onOldVersion((r.snapshot ?? []) as OpsFieldDefinition[], fields))
      .length;
  }

  /**
   * Remove the earlier answers kept for every entry of a form (the versions an edit or a
   * move onto today's form leaves behind). The entries themselves stay as they are; only
   * their history goes, for good. Managers and the owner only.
   */
  async clearEntryHistory(
    orgId: string,
    userId: string,
    formId: string,
    opts: { dryRun?: boolean } = {},
  ) {
    const form = await this.getForm(orgId, formId);
    const role = await this.getMembershipRole(orgId, userId);
    if (!this.canManageAllSlips(role)) {
      throw new ForbiddenException(
        'Only a manager or the owner can remove the earlier answers of a form',
      );
    }
    const scope = and(
      eq(opsFormSubmissionVersions.organizationId, orgId),
      eq(opsFormSubmissionVersions.formId, form.id),
    );
    const [{ versions, entries }] = await this.db.db
      .select({
        versions: sql<number>`count(*)::int`,
        entries: sql<number>`count(distinct ${opsFormSubmissionVersions.submissionId})::int`,
      })
      .from(opsFormSubmissionVersions)
      .where(scope);
    if (opts.dryRun) {
      return {
        dryRun: true,
        versions: Number(versions),
        entries: Number(entries),
        hint: 'Nothing was removed. Call again with confirm=true; this cannot be undone.',
      };
    }
    await this.db.db.delete(opsFormSubmissionVersions).where(scope);
    this.logger.warn(
      `Entry history cleared for form ${form.id} by ${userId}: ${versions} version(s) of ${entries} entr(ies)`,
    );
    return {
      dryRun: false,
      versions: Number(versions),
      entries: Number(entries),
    };
  }

  async listSubmissionVersions(
    orgId: string,
    userId: string,
    formId: string,
    submissionId: string,
  ) {
    const sub = await this.getSubmission(orgId, userId, formId, submissionId, {
      raw: true,
    });
    const saver = alias(users, 'saver');
    const replacer = alias(users, 'replacer');
    const rows = await this.db.db
      .select({
        version: opsFormSubmissionVersions.version,
        payload: opsFormSubmissionVersions.payload,
        savedBy: opsFormSubmissionVersions.savedBy,
        savedByName: saver.name,
        savedAt: opsFormSubmissionVersions.savedAt,
        replacedBy: opsFormSubmissionVersions.replacedBy,
        replacedByName: replacer.name,
        replacedAt: opsFormSubmissionVersions.replacedAt,
        fieldsChanged: opsFormSubmissionVersions.fieldsChanged,
      })
      .from(opsFormSubmissionVersions)
      .leftJoin(saver, eq(saver.id, opsFormSubmissionVersions.savedBy))
      .leftJoin(replacer, eq(replacer.id, opsFormSubmissionVersions.replacedBy))
      .where(
        and(
          eq(opsFormSubmissionVersions.submissionId, sub.id),
          eq(opsFormSubmissionVersions.organizationId, orgId),
        ),
      )
      .orderBy(desc(opsFormSubmissionVersions.version));
    return {
      current: {
        payload: sub.payload ?? {},
        savedBy: sub.updatedBy ?? sub.submittedBy,
        savedAt: sub.updatedAt ?? sub.createdAt,
      },
      data: rows,
    };
  }

  async listEvents(orgId: string, formId: string) {
    await this.getForm(orgId, formId, { includeDeleted: true });
    const rows = await this.db.db
      .select({
        event: opsFormEvents,
        actorName: users.name,
      })
      .from(opsFormEvents)
      .leftJoin(users, eq(users.id, opsFormEvents.actorId))
      .where(
        and(
          eq(opsFormEvents.formId, formId),
          eq(opsFormEvents.organizationId, orgId),
        ),
      )
      .orderBy(desc(opsFormEvents.createdAt))
      .limit(100);
    return rows.map(({ event, actorName }) => ({ ...event, actorName }));
  }

  /** Soft delete: form hidden everywhere, submissions + history preserved. */
  async deleteForm(orgId: string, userId: string, formId: string) {
    const form = await this.getForm(orgId, formId);
    const [{ count }] = await this.db.db
      .select({ count: sql<number>`count(*)::int` })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.formId, form.id),
          isNull(opsFormSubmissions.deletedAt),
        ),
      );
    await this.db.db
      .update(opsForms)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(opsForms.id, form.id));
    await this.logEvent(orgId, form.id, 'deleted', userId, {
      name: form.name,
      submissionsCount: count,
    });
    return { ok: true };
  }

  /** Put a soft-deleted form back on the list. History and submissions stay. */
  async restoreForm(orgId: string, userId: string, formId: string) {
    const form = await this.getForm(orgId, formId, {
      includeDeleted: true,
      userId,
    });
    if (!form.deletedAt) {
      throw new BadRequestException('This form is already on the list');
    }
    await this.db.db
      .update(opsForms)
      .set({ deletedAt: null, updatedAt: new Date() })
      .where(eq(opsForms.id, form.id));
    await this.logEvent(orgId, form.id, 'restored', userId, {
      name: form.name,
    });
    return { ok: true };
  }

  /** Soft-deleted forms, managers only — used by the Deleted tab. */
  async listDeletedForms(orgId: string, userId: string) {
    const role = await this.getMembershipRole(orgId, userId);
    if (!role || !MANAGER_ROLES.has(role)) {
      throw new BadRequestException('Only managers can view deleted forms');
    }
    const forms = await this.db.db
      .select()
      .from(opsForms)
      .where(
        and(eq(opsForms.organizationId, orgId), isNotNull(opsForms.deletedAt)),
      )
      .orderBy(desc(opsForms.deletedAt));
    return forms;
  }

  /** Last 7 days of submissions across every form, newest first. */
  async listWorkerLog(orgId: string) {
    const rows = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        formId: opsFormSubmissions.formId,
        formName: opsForms.name,
        payload: opsFormSubmissions.payload,
        formSnapshot: opsFormSubmissions.formSnapshot,
        submittedBy: opsFormSubmissions.submittedBy,
        submitterName: users.name,
        createdAt: opsFormSubmissions.createdAt,
      })
      .from(opsFormSubmissions)
      .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
      .leftJoin(users, eq(users.id, opsFormSubmissions.submittedBy))
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
          isNull(opsForms.deletedAt),
          sql`${opsFormSubmissions.createdAt} >= now() - interval '7 days'`,
        ),
      )
      .orderBy(desc(opsFormSubmissions.createdAt))
      .limit(300);

    const lastFilled = await this.db.db
      .select({
        userId: opsFormSubmissions.submittedBy,
        formId: opsFormSubmissions.formId,
        at: sql<Date>`max(${opsFormSubmissions.createdAt})`,
      })
      .from(opsFormSubmissions)
      .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
          isNull(opsForms.deletedAt),
        ),
      )
      .groupBy(opsFormSubmissions.submittedBy, opsFormSubmissions.formId);

    return { entries: rows, lastFilled };
  }

  /** Org-wide activity feed (all form events, incl. deleted forms). */
  async listActivity(orgId: string) {
    const rows = await this.db.db
      .select({
        event: opsFormEvents,
        actorName: users.name,
        formName: opsForms.name,
        formDeletedAt: opsForms.deletedAt,
      })
      .from(opsFormEvents)
      .leftJoin(opsForms, eq(opsForms.id, opsFormEvents.formId))
      .leftJoin(users, eq(users.id, opsFormEvents.actorId))
      .where(eq(opsFormEvents.organizationId, orgId))
      .orderBy(desc(opsFormEvents.createdAt))
      .limit(100);
    return rows.map(({ event, actorName, formName, formDeletedAt }) => ({
      ...event,
      actorName,
      formName: formName ?? 'Stock',
      formDeleted: !!formDeletedAt,
    }));
  }

  /** Delete a single submission (test/bad entries) — manage only, logged in events. */
  async deleteSubmission(
    orgId: string,
    userId: string,
    formId: string,
    submissionId: string,
  ) {
    const form = await this.getForm(orgId, formId, { includeDeleted: true });
    const [sub] = await this.db.db
      .select()
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.id, submissionId),
          eq(opsFormSubmissions.formId, form.id),
          eq(opsFormSubmissions.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!sub || sub.deletedAt)
      throw new NotFoundException('Submission not found');
    await this.db.db
      .update(opsFormSubmissions)
      .set({ deletedAt: new Date(), updatedAt: new Date(), updatedBy: userId })
      .where(eq(opsFormSubmissions.id, sub.id));
    await this.logEvent(orgId, form.id, 'submission_removed', userId, {
      formName: form.name,
      submissionId: sub.id,
      submittedAt: sub.createdAt,
      submittedBy: sub.submittedBy,
      payload: sub.payload,
    });
    await this.rollups?.refreshFromChild(orgId, form.id, [sub.payload]);
    this.emitSubmissionEvent(OPS_SUBMISSION_DELETED_EVENT, {
      organizationId: orgId,
      formId: form.id,
      submissionId: sub.id,
      actorId: userId,
      at: new Date(),
    });
    return { ok: true };
  }

  /** Put a removed slip back on the submissions list. The removal log stays. */
  async restoreSubmission(
    orgId: string,
    userId: string,
    formId: string,
    submissionId: string,
  ) {
    const form = await this.getForm(orgId, formId, { includeDeleted: true });
    const [sub] = await this.db.db
      .select()
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.id, submissionId),
          eq(opsFormSubmissions.formId, form.id),
          eq(opsFormSubmissions.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!sub) throw new NotFoundException('Submission not found');
    if (!sub.deletedAt) {
      throw new BadRequestException('This entry is already on the list');
    }
    await this.db.db
      .update(opsFormSubmissions)
      .set({ deletedAt: null, updatedAt: new Date(), updatedBy: userId })
      .where(eq(opsFormSubmissions.id, sub.id));
    await this.logEvent(orgId, form.id, 'submission_restored', userId, {
      formName: form.name,
      submissionId: sub.id,
      submittedAt: sub.createdAt,
      payload: sub.payload,
    });
    await this.rollups?.refreshFromChild(orgId, form.id, [sub.payload]);
    // A restored slip counts again, as if it had just been submitted.
    this.emitSubmissionEvent(OPS_SUBMISSION_CREATED_EVENT, {
      organizationId: orgId,
      formId: form.id,
      submissionId: sub.id,
      actorId: sub.submittedBy ?? userId,
      at: sub.createdAt,
      nestedSubmissionIds: [],
    });
    return { ok: true };
  }

  /** Dashboard summary for the Forms tab. */
  async getSummary(orgId: string) {
    const [formsCount] = await this.db.db
      .select({
        total: sql<number>`count(*)::int`,
        published: sql<number>`count(*) filter (where status = 'published')::int`,
      })
      .from(opsForms)
      .where(
        and(eq(opsForms.organizationId, orgId), isNull(opsForms.deletedAt)),
      );

    const visibleForm = and(
      eq(opsFormSubmissions.organizationId, orgId),
      isNull(opsFormSubmissions.deletedAt),
      isNull(opsForms.deletedAt),
    );

    const tz = await loadOrgTimezone(this.db.db, orgId);
    const [subCount] = await this.db.db
      .select({
        total: sql<number>`count(*)::int`,
        today: sql<number>`count(*) filter (where ${opsFormSubmissions.createdAt} >= date_trunc('day', now() AT TIME ZONE ${tz}) AT TIME ZONE ${tz})::int`,
      })
      .from(opsFormSubmissions)
      .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
      .where(visibleForm);

    const perForm = await this.db.db
      .select({
        formId: opsFormSubmissions.formId,
        formName: opsForms.name,
        count: sql<number>`count(*)::int`,
        lastAt: sql<string>`max(${opsFormSubmissions.createdAt})`,
      })
      .from(opsFormSubmissions)
      .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
      .where(visibleForm)
      .groupBy(opsFormSubmissions.formId, opsForms.name)
      .orderBy(desc(sql`count(*)`))
      .limit(10);

    return {
      totalForms: Number(formsCount.total) || 0,
      publishedForms: Number(formsCount.published) || 0,
      totalSubmissions: Number(subCount.total) || 0,
      todaySubmissions: Number(subCount.today) || 0,
      perForm: perForm.map((row) => ({
        ...row,
        count: Number(row.count) || 0,
      })),
    };
  }

  /**
   * Work progress: one row per start-form entry of the org's active FMS chain, one
   * column per chain step (done = a slip on that step's forms points at the entry).
   * Built from the chain config only; no chain = empty table.
   */
  async blockWorkProgress(orgId: string, templateId?: string | null) {
    return loadItemProgress(this.db.db, orgId, templateId);
  }

  /** The org's saved formula presets (Form builder → Formula field). */
  async getFormulaPresets(orgId: string) {
    return { presets: readFormulaPresets(await this.getOrgSettings(orgId)) };
  }

  /** Replace the org's formula presets. Owner / admin only. */
  async getOpsAiSettings(orgId: string) {
    return readOpsAi(this.db.db, orgId);
  }

  async saveOpsAiSettings(orgId: string, role: string, body: Record<string, unknown>) {
    if (!FORMULA_PRESET_EDITOR_ROLES.has(role)) {
      throw new ForbiddenException('Only the owner or an admin can change Operations AI settings');
    }
    const patch: Partial<OpsAiSettings> = {};
    if (body.mcpToolMode === 'full' || body.mcpToolMode === 'compact') patch.mcpToolMode = body.mcpToolMode;
    await writeOpsAi(this.db.db, orgId, patch);
    return this.getOpsAiSettings(orgId);
  }

  async saveFormulaPresets(orgId: string, role: string, presets: unknown) {
    if (!FORMULA_PRESET_EDITOR_ROLES.has(role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can change formula presets',
      );
    }
    const clean = normalizeFormulaPresets(presets);
    const settings = await this.getOrgSettings(orgId);
    await this.db.db
      .update(organizations)
      .set({
        settings: { ...settings, [FORMULA_PRESETS_SETTINGS_KEY]: clean },
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId));
    return { presets: clean };
  }

  /** Per-form analytics for the owner Dashboard tab. */
  /**
   * Filter / group / count / sum one form's answers (read only) — for owners'
   * dashboards and Claude, so they need not page through every entry. `rowsOf`
   * = a subform / repeat key: each of its rows is counted, with the entry's answers.
   */
  async queryFormAnswers(
    orgId: string,
    formId: string,
    q: AnswersQuery & { from?: string; to?: string; rowsOf?: string | null },
  ) {
    const form = await this.getForm(orgId, formId, { includeDeleted: true });
    const tz = await loadOrgTimezone(this.db.db, orgId);
    const day = (d: string | undefined, end: boolean) =>
      d && /^\d{4}-\d{2}-\d{2}$/.test(d)
        ? new Date(`${d}T${end ? '23:59:59' : '00:00:00'}Z`)
        : null;
    const from = day(q.from, false);
    const to = day(q.to, true);
    const subs = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
        submittedBy: opsFormSubmissions.submittedBy,
        createdAt: opsFormSubmissions.createdAt,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          eq(opsFormSubmissions.formId, form.id),
          isNull(opsFormSubmissions.deletedAt),
          from ? gte(opsFormSubmissions.createdAt, from) : undefined,
          to ? lte(opsFormSubmissions.createdAt, to) : undefined,
        ),
      )
      .orderBy(desc(opsFormSubmissions.createdAt))
      .limit(20000);
    const rows: AnswerRow[] = [];
    for (const s of subs) {
      const p = s.payload ?? {};
      const base = {
        submissionId: s.id,
        submittedBy: s.submittedBy,
        createdAt: s.createdAt,
      };
      const list = q.rowsOf ? p[q.rowsOf] : null;
      if (q.rowsOf && Array.isArray(list)) {
        for (const item of list) {
          const r = (item ?? {}) as Record<string, unknown>;
          rows.push({
            ...base,
            answers: { ...p, ...((r.payload ?? r) as Record<string, unknown>) },
          });
        }
      } else if (!q.rowsOf) rows.push({ ...base, answers: p });
    }
    return {
      formId: form.id,
      formName: form.name,
      scanned: subs.length,
      ...queryAnswers(rows, q, (d) => zonedDateKey(d, tz)),
    };
  }

  async getFormAnalytics(orgId: string, formId: string, days = 30) {
    const form = await this.getForm(orgId, formId, { includeDeleted: true });
    const tz = await loadOrgTimezone(this.db.db, orgId);
    const safeDays = [7, 30, 90].includes(days) ? days : 30;
    const activeOnForm = and(
      eq(opsFormSubmissions.formId, form.id),
      isNull(opsFormSubmissions.deletedAt),
    );
    const inPeriod = this.submissionCreatedWithinDays(safeDays);
    const activeInPeriod = and(activeOnForm, inPeriod);

    const leaves = this.collectAnalyticsLeaves(form.fields);

    const [totals, trend, topSubmitters, numericTotals, selectBreakdowns] =
      await Promise.all([
        this.querySubmissionTotals(activeOnForm, tz),
        this.queryTrend(activeOnForm, safeDays, tz),
        this.queryTopSubmitters(activeOnForm),
        this.queryNumericTotals(leaves, activeOnForm),
        this.querySelectBreakdowns(leaves, activeOnForm),
      ]);

    const [periodTotals, periodTop, periodNumeric, periodSelect] =
      await Promise.all([
        this.querySubmissionTotals(activeInPeriod, tz),
        this.queryTopSubmitters(activeInPeriod),
        this.queryNumericTotals(leaves, activeInPeriod),
        this.querySelectBreakdowns(leaves, activeInPeriod),
      ]);

    const settings = await this.getOrgSettings(orgId);
    const healthOn = opsFormsFeatureEnabled('health', settings);
    const health = healthOn
      ? await this.queryFillHealth(form.id, safeDays)
      : undefined;

    return {
      formId: form.id,
      formName: form.name,
      formDeleted: !!form.deletedAt,
      days: safeDays,
      totals,
      trend,
      topSubmitters,
      numericTotals,
      selectBreakdowns,
      period: {
        days: safeDays,
        totals: periodTotals,
        numericTotals: periodNumeric,
        selectBreakdowns: periodSelect,
        topSubmitters: periodTop,
      },
      ...(health ? { health } : {}),
    };
  }

  async listLookupOptions(
    orgId: string,
    formId: string,
    q?: string,
    opts?: {
      limit?: number;
      labelKey?: string;
      extraLabelKeys?: string[];
      usedOnFormId?: string;
      usedFieldKey?: string;
      exceptSubmissionId?: string;
      filterKey?: string;
      filterValue?: string;
      sizeMins?: { key: string; min: number }[];
    },
  ) {
    const settings = await this.getOrgSettings(orgId);
    if (!opsFormsFeatureEnabled('lookup', settings)) {
      throw new ForbiddenException('Lookup is not enabled');
    }
    const form = await this.getForm(orgId, formId);
    const answerPullOn = opsFormsLookupAnswerPullEnabled(settings);
    const bounds = lookupOptionBounds(answerPullOn, opts?.limit);
    const labelKey = answerPullOn
      ? sanitizeLookupLabelKey(opts?.labelKey)
      : null;
    const extraLabelKeys = (opts?.extraLabelKeys ?? [])
      .map((k) => sanitizeLookupLabelKey(k))
      .filter((k): k is string => !!k && k !== labelKey);
    const fieldLabels = lookupFieldLabelMap(form.fields);
    const filterKey = sanitizeLookupLabelKey(opts?.filterKey);
    const filterValue = (opts?.filterValue ?? '').trim();
    const sizeMins = (opts?.sizeMins ?? []).filter(
      (item) => item?.key && Number.isFinite(item.min),
    );
    const needles = (q ?? '').trim().toLowerCase();
    const searchNeedle = needles ? likeNeedle(needles) : '';
    const searchById = LOOKUP_ID_RE.test(needles);
    if (filterKey && !filterValue && !searchById) {
      return { data: [], total: 0 };
    }
    const filterKeySql = filterKey ? sqlPayloadKey(filterKey) : null;
    const searchKeys = collectLookupSearchKeys(form.fields, [
      labelKey,
      ...extraLabelKeys,
    ]);
    const searchPattern = searchNeedle ? `%${searchNeedle}%` : '';
    const keyMatchSql =
      searchNeedle && !searchById
        ? searchKeys
            .map((key) => this.payloadScalarIlike(key, searchPattern))
            .filter((part): part is SQL => !!part)
        : [];
    const searchClause = searchNeedle
      ? searchById
        ? eq(opsFormSubmissions.id, needles)
        : keyMatchSql.length
          ? sql`(${sql.join(keyMatchSql, sql` OR `)})`
          : undefined
      : undefined;
    let query = this.db.db
      .select()
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.formId, form.id),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
          isNull(opsFormSubmissions.consumedAt),
          filterKeySql && filterValue
            ? sql`lower(btrim(coalesce(${opsFormSubmissions.payload} ->> ${filterKeySql}, ''))) = ${filterValue.toLowerCase()}`
            : undefined,
          searchClause,
        ),
      )
      .orderBy(desc(opsFormSubmissions.createdAt))
      .$dynamic();

    if (bounds.fetch != null) {
      query = query.limit(bounds.fetch);
    }
    const rows = await query;

    // A master item is known by its name alone (no date or other answers).
    const masterNameKey = readMasterSetting(form.settings)?.nameKey ?? null;
    const mapped = rows
      .map((row) => {
        const masterName = masterNameKey
          ? String((row.payload ?? {})[masterNameKey] ?? '').trim()
          : '';
        const existing =
          masterName ||
          this.lookupLabel(form.fields, row.payload, row.createdAt);
        const payload = row.payload ?? {};
        const label = labelKey
          ? formatLookupOptionLabel({
              payload,
              primaryKey: labelKey,
              fallback: existing,
            })
          : existing;
        return {
          id: row.id,
          createdAt: row.createdAt,
          label,
          payload,
          shownAnswers: collectLookupShownAnswers({
            payload,
            keys: extraLabelKeys,
            fieldLabels,
          }),
        };
      })
      .filter((row) => {
        if (
          filterKey &&
          filterValue &&
          !payloadTextEquals(row.payload, filterKey, filterValue)
        ) {
          return false;
        }
        if (sizeMins.length && !payloadMeetsSizeMins(row.payload, sizeMins))
          return false;
        return true;
      });
    const used = await this.usedLookupSubmissionIds(
      orgId,
      form.id,
      opts?.usedOnFormId,
      opts?.usedFieldKey,
      opts?.exceptSubmissionId,
    );
    const available = mapped.filter((row) => !used.has(row.id.toLowerCase()));
    const data = (
      bounds.shown != null ? available.slice(0, bounds.shown) : available
    ).map(({ payload: _p, ...rest }) => rest);

    return { data, total: available.length };
  }

  // --- Masters (dynamic master lists: quality, factory, machine…) -------------

  /** Every master form, its item counts and the forms that pick from it. */
  async listMasters(orgId: string) {
    const forms = await this.db.db
      .select({
        id: opsForms.id,
        name: opsForms.name,
        description: opsForms.description,
        status: opsForms.status,
        fields: opsForms.fields,
        settings: opsForms.settings,
        updatedAt: opsForms.updatedAt,
      })
      .from(opsForms)
      .where(and(eq(opsForms.organizationId, orgId), isNull(opsForms.deletedAt)));
    const masters = forms.filter((f) => readMasterSetting(f.settings));
    if (!masters.length) return { data: [] };
    const ids = masters.map((f) => f.id);
    const counts = await this.db.db
      .select({
        formId: opsFormSubmissions.formId,
        active: sql<number>`count(*) filter (where ${opsFormSubmissions.consumedAt} is null)::int`,
        inactive: sql<number>`count(*) filter (where ${opsFormSubmissions.consumedAt} is not null)::int`,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
          inArray(opsFormSubmissions.formId, ids),
        ),
      )
      .groupBy(opsFormSubmissions.formId);
    const countBy = new Map(counts.map((c) => [c.formId, c]));
    const usedBy = new Map<string, { formId: string; formName: string; question: string }[]>();
    for (const f of forms) {
      walkLookupFields(f.fields, (q) => {
        const ref = q.referenceFormId;
        if (!ref || !ids.includes(ref) || (q.referenceKind && q.referenceKind !== 'form')) return;
        const list = usedBy.get(ref) ?? [];
        list.push({ formId: f.id, formName: f.name, question: q.label || q.key });
        usedBy.set(ref, list);
      });
    }
    return {
      data: masters
        .map((f) => {
          const master = readMasterSetting(f.settings)!;
          const c = countBy.get(f.id);
          return {
            id: f.id,
            name: f.name,
            description: f.description,
            status: f.status,
            nameKey: master.nameKey,
            questions: (f.fields ?? []).length,
            activeItems: Number(c?.active) || 0,
            inactiveItems: Number(c?.inactive) || 0,
            usedBy: usedBy.get(f.id) ?? [],
            updatedAt: f.updatedAt,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  /** A master's items (A–Z by name), its questions and setup. */
  async getMaster(
    orgId: string,
    formId: string,
    opts: { q?: string; includeInactive?: boolean; limit?: number } = {},
  ) {
    const form = await this.getForm(orgId, formId);
    const master = readMasterSetting(form.settings);
    if (!master) throw new BadRequestException('This form is not a master list');
    const aliasKey = master.aliasKey || DEFAULT_ALIAS_KEY;
    const keySql = sqlPayloadKey(master.nameKey) ?? sql.raw(`''`);
    const needle = (opts.q ?? '').trim().toLowerCase();
    const limit = Math.min(Math.max(Number(opts.limit) || 2000, 1), 5000);
    const rows = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
        consumedAt: opsFormSubmissions.consumedAt,
        createdAt: opsFormSubmissions.createdAt,
        updatedAt: opsFormSubmissions.updatedAt,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.formId, form.id),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
          opts.includeInactive ? undefined : isNull(opsFormSubmissions.consumedAt),
          needle
            ? sql`lower(${opsFormSubmissions.payload}::text) like ${`%${likeNeedle(needle)}%`}`
            : undefined,
        ),
      )
      .orderBy(
        sql`lower(btrim(coalesce(${opsFormSubmissions.payload} ->> ${keySql}, '')))`,
      )
      .limit(limit);
    return {
      form: {
        id: form.id,
        name: form.name,
        description: form.description,
        status: form.status,
        fields: form.fields,
      },
      nameKey: master.nameKey,
      aliasKey,
      newNames: master.newNames ?? [],
      items: rows.map((r) => ({
        id: r.id,
        name: String((r.payload ?? {})[master.nameKey] ?? '').trim(),
        aliases: parseMasterAliases((r.payload ?? {})[aliasKey]),
        payload: r.payload ?? {},
        active: !r.consumedAt,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })),
    };
  }

  /**
   * Add a master item (no itemId) or change one: `answers` are merged over the item's
   * current answers, so callers send only what changes.
   */
  async saveMasterItem(
    orgId: string,
    userId: string,
    formId: string,
    input: { itemId?: string | null; answers: Record<string, unknown> },
  ) {
    const form = await this.getForm(orgId, formId);
    if (!readMasterSetting(form.settings)) {
      throw new BadRequestException('This form is not a master list');
    }
    const answers = input.answers ?? {};
    if (!input.itemId) {
      const created = await this.submitForm(orgId, userId, formId, { payload: answers });
      await this.clearMasterNewNames(orgId, form.id, answers);
      return created;
    }
    const [row] = await this.db.db
      .select({ payload: opsFormSubmissions.payload })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.id, input.itemId),
          eq(opsFormSubmissions.formId, form.id),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Item not found');
    const updated = await this.updateSubmission(orgId, userId, formId, input.itemId, {
      payload: { ...(row.payload ?? {}), ...answers },
    });
    await this.clearMasterNewNames(orgId, form.id, answers);
    return updated;
  }

  /** Names now covered by an item (its name or also-called answer) leave the "new names" list. */
  private async clearMasterNewNames(
    orgId: string,
    formId: string,
    answers: Record<string, unknown>,
  ) {
    const form = await this.getForm(orgId, formId);
    const master = readMasterSetting(form.settings);
    if (!master?.newNames?.length) return;
    const covered = new Set(
      [answers[master.nameKey], ...parseMasterAliases(answers[master.aliasKey || DEFAULT_ALIAS_KEY])]
        .map(normalizeMasterName)
        .filter(Boolean),
    );
    if (!covered.size) return;
    const next = removeNewName(master.newNames, (n) => covered.has(normalizeMasterName(n)));
    if (next.length !== master.newNames.length) await this.saveMasterNewNames(form, master, next);
  }

  private async saveMasterNewNames(
    form: { id: string; settings: unknown },
    master: { nameKey: string },
    newNames: NonNullable<ReturnType<typeof readMasterSetting>>['newNames'],
  ) {
    const current = readMasterSetting(form.settings) ?? { nameKey: master.nameKey };
    await this.db.db
      .update(opsForms)
      .set({
        settings: { ...(form.settings as object), master: { ...current, newNames } } as any,
      })
      .where(eq(opsForms.id, form.id));
  }

  /** Every item of a master with its also-called names, for matching. */
  private async masterMatchItems(
    orgId: string,
    form: { id: string; settings: unknown },
  ): Promise<MasterMatchItem[]> {
    const master = readMasterSetting(form.settings);
    if (!master) throw new BadRequestException('This form is not a master list');
    const aliasKey = master.aliasKey || DEFAULT_ALIAS_KEY;
    const rows = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
        consumedAt: opsFormSubmissions.consumedAt,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.formId, form.id),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      )
      .limit(5000);
    return rows
      .map((r) => ({
        id: r.id,
        name: String((r.payload ?? {})[master.nameKey] ?? '').trim(),
        aliases: parseMasterAliases((r.payload ?? {})[aliasKey]),
        active: !r.consumedAt,
      }))
      .filter((i) => i.name);
  }

  /**
   * Match names against a master. exact / alias are safe to accept; spelling is a
   * suggestion to confirm. With `record`, names that match nothing (or only by
   * spelling) go on the master's "New names to check" list.
   */
  async matchMasterNames(
    orgId: string,
    formId: string,
    names: string[],
    opts: { record?: boolean; source?: string } = {},
  ): Promise<{ results: MasterMatch[] }> {
    const form = await this.getForm(orgId, formId);
    const master = readMasterSetting(form.settings);
    if (!master) throw new BadRequestException('This form is not a master list');
    const items = await this.masterMatchItems(orgId, form);
    const results = names
      .slice(0, 500)
      .map((n) => String(n ?? '').trim())
      .filter(Boolean)
      .map((n) => matchMasterName(n, items));
    if (opts.record) {
      const now = new Date();
      let list = master.newNames;
      for (const r of results) {
        if (r.kind === 'none' || r.kind === 'spelling') {
          list = addNewName(list, r.input, now, opts.source);
        }
      }
      if (list !== master.newNames) await this.saveMasterNewNames(form, master, list);
    }
    return { results };
  }

  /** Add one more spelling to an item. Refused when another item already uses it. */
  async addMasterAlias(
    orgId: string,
    userId: string,
    formId: string,
    itemId: string,
    alias: string,
  ) {
    const form = await this.getForm(orgId, formId);
    const master = readMasterSetting(form.settings);
    if (!master) throw new BadRequestException('This form is not a master list');
    const aliasKey = master.aliasKey || DEFAULT_ALIAS_KEY;
    const clean = alias.trim().replace(/\s+/g, ' ');
    const key = normalizeMasterName(clean);
    if (!key) throw new BadRequestException('The spelling is empty');
    const items = await this.masterMatchItems(orgId, form);
    const target = items.find((i) => i.id === itemId);
    if (!target) throw new NotFoundException('Item not found');
    const clash = items.find(
      (i) =>
        i.id !== itemId &&
        [i.name, ...i.aliases].some((label) => normalizeMasterName(label) === key),
    );
    if (clash) {
      throw new BadRequestException(`"${clean}" is already used by "${clash.name}"`);
    }
    if (normalizeMasterName(target.name) !== key) {
      const aliases = parseMasterAliases([...target.aliases, clean]);
      await this.saveMasterItem(orgId, userId, formId, {
        itemId,
        answers: { [aliasKey]: formatMasterAliases(aliases) },
      });
    }
    await this.clearMasterNewNames(orgId, form.id, { [aliasKey]: clean });
    return { id: itemId, name: target.name, aliases: parseMasterAliases([...target.aliases, clean]) };
  }

  /** Remove a name from the "New names to check" list without adding it anywhere. */
  async dismissMasterNewName(orgId: string, formId: string, name: string) {
    const form = await this.getForm(orgId, formId);
    const master = readMasterSetting(form.settings);
    if (!master) throw new BadRequestException('This form is not a master list');
    const key = normalizeMasterName(name);
    const next = removeNewName(master.newNames, (n) => normalizeMasterName(n) === key);
    if (next.length !== (master.newNames ?? []).length) {
      await this.saveMasterNewNames(form, master, next);
    }
    return { newNames: next };
  }

  /** Take a master item out of the lookups (inactive) or put it back. Old slips keep it. */
  async setMasterItemActive(
    orgId: string,
    userId: string,
    formId: string,
    itemId: string,
    active: boolean,
  ) {
    const form = await this.getForm(orgId, formId);
    const master = readMasterSetting(form.settings);
    if (!master) throw new BadRequestException('This form is not a master list');
    const [row] = await this.db.db
      .update(opsFormSubmissions)
      .set({ consumedAt: active ? null : new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(opsFormSubmissions.id, itemId),
          eq(opsFormSubmissions.formId, form.id),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      )
      .returning({ id: opsFormSubmissions.id, payload: opsFormSubmissions.payload });
    if (!row) throw new NotFoundException('Item not found');
    const name = String((row.payload ?? {})[master.nameKey] ?? '');
    await this.logEvent(
      orgId,
      form.id,
      active ? 'master_item_active' : 'master_item_inactive',
      userId,
      { submissionId: row.id, name },
    );
    return { id: row.id, name, active };
  }

  // --- Masters M3: turn a typed question into a master lookup ----------------

  /** A question anywhere in the form's tree (groups included, subforms not). */
  private findQuestion(fields: OpsFieldDefinition[], key: string): OpsFieldDefinition | null {
    for (const f of fields ?? []) {
      if (f.key === key && f.type !== 'group' && f.type !== 'subform') return f;
      if (f.type === 'group' && f.fields?.length) {
        const hit = this.findQuestion(f.fields, key);
        if (hit) return hit;
      }
    }
    return null;
  }

  private replaceQuestion(
    fields: OpsFieldDefinition[],
    key: string,
    next: OpsFieldDefinition,
  ): OpsFieldDefinition[] {
    return (fields ?? []).map((f) => {
      if (f.key === key && f.type !== 'group' && f.type !== 'subform') return next;
      if (f.type === 'group' && f.fields?.length) {
        return { ...f, fields: this.replaceQuestion(f.fields, key, next) };
      }
      return f;
    });
  }

  /** Every item of a master with its answers (inactive too), for conversion. */
  private async masterItemsFull(orgId: string, formId: string) {
    const rows = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
        consumedAt: opsFormSubmissions.consumedAt,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.formId, formId),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      )
      .limit(5000);
    return rows.map((r) => ({ id: r.id, payload: r.payload ?? {}, active: !r.consumedAt }));
  }

  private async conversionContext(orgId: string, formId: string, fieldKey: string, masterId: string) {
    const form = await this.getForm(orgId, formId);
    const masterForm = await this.getForm(orgId, masterId);
    const master = readMasterSetting(masterForm.settings);
    if (!master) throw new BadRequestException('The chosen list is not a master');
    if (form.id === masterForm.id) {
      throw new BadRequestException('A master cannot pick from itself');
    }
    const field = this.findQuestion(form.fields, fieldKey);
    if (!field) throw new NotFoundException(`Question "${fieldKey}" not found on this form`);
    if (!CONVERTIBLE_TYPES.has(field.type)) {
      throw new BadRequestException(
        `Only dropdown or short text questions can be turned into a master lookup ("${field.label || field.key}" is ${field.type})`,
      );
    }
    const aliasKey = master.aliasKey || DEFAULT_ALIAS_KEY;
    const full = await this.masterItemsFull(orgId, masterForm.id);
    const items: MasterMatchItem[] = full
      .map((r) => ({
        id: r.id,
        name: String(r.payload[master.nameKey] ?? '').trim(),
        aliases: parseMasterAliases(r.payload[aliasKey]),
        active: r.active,
      }))
      .filter((i) => i.name);
    const subs = await this.db.db
      .select({ id: opsFormSubmissions.id, payload: opsFormSubmissions.payload })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.formId, form.id),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      )
      .limit(50000);
    const defined = collectDefinedFieldKeys(form.fields);
    return { form, masterForm, master, field, full, items, subs, defined };
  }

  /**
   * Every old typed answer of a question against a master: exact, also-called, close
   * spelling or unknown, with counts. Changes nothing.
   */
  async previewMasterConversion(orgId: string, formId: string, fieldKey: string, masterId: string) {
    const c = await this.conversionContext(orgId, formId, fieldKey, masterId);
    const counts = countAnswers(
      c.subs.map((s) => s.payload ?? {}),
      fieldKey,
      c.defined,
    );
    const rows = previewRows(counts, c.items);
    const tally = { exact: 0, alias: 0, spelling: 0, none: 0 };
    for (const r of rows) tally[r.kind] += r.count;
    return {
      form: { id: c.form.id, name: c.form.name },
      question: { key: c.field.key, label: c.field.label, type: c.field.type },
      master: {
        id: c.masterForm.id,
        name: c.masterForm.name,
        nameKey: c.master.nameKey,
        fields: c.masterForm.fields,
      },
      slips: c.subs.length,
      answers: rows.reduce((n, r) => n + r.count, 0),
      tally,
      rows,
    };
  }

  /**
   * Turn the question into a master lookup and every old answer into a link. Needs
   * confirm=true. Every distinct answer must be matched or mapped (existing item, or
   * CREATE_NEW_ITEM to add it to the master). Old slips keep their typed text in the
   * version history and in the returned undo id.
   */
  async applyMasterConversion(
    orgId: string,
    userId: string,
    formId: string,
    fieldKey: string,
    masterId: string,
    opts: {
      mappings?: Record<string, string>;
      acceptSpelling?: boolean;
      fillMap?: Record<string, string>;
      overwriteFill?: boolean;
    } = {},
  ) {
    const c = await this.conversionContext(orgId, formId, fieldKey, masterId);
    const rows = previewRows(
      countAnswers(c.subs.map((s) => s.payload ?? {}), fieldKey, c.defined),
      c.items,
    );
    const mappings = opts.mappings ?? {};
    const { targets, unresolved } = resolveTargets(rows, mappings, opts.acceptSpelling === true);
    if (unresolved.length) {
      throw new BadRequestException(
        `${unresolved.length} typed answers still need a master item (map them, or create them): ` +
          unresolved.slice(0, 20).join(', '),
      );
    }
    const knownIds = new Set(c.full.map((i) => i.id));
    for (const [value, id] of targets) {
      if (id !== CREATE_NEW_ITEM && !knownIds.has(id)) {
        throw new BadRequestException(`"${value}" is mapped to an item that is not in this master`);
      }
    }
    const fillMap = opts.fillMap ?? {};
    const masterKeys = new Set((c.masterForm.fields ?? []).map((f) => f.key));
    for (const [formKey, masterKey] of Object.entries(fillMap)) {
      if (!this.findQuestion(c.form.fields, formKey) || !masterKeys.has(masterKey)) {
        throw new BadRequestException(`Detail fill "${formKey} ← ${masterKey}" uses a question that does not exist`);
      }
    }

    // Answers the owner wants as new master items are created first.
    const nameKey = c.master.nameKey;
    const created: string[] = [];
    for (const [value, id] of [...targets]) {
      if (id !== CREATE_NEW_ITEM) continue;
      const out = (await this.saveMasterItem(orgId, userId, masterId, {
        answers: { [nameKey]: value },
      })) as { id: string };
      targets.set(value, out.id);
      created.push(value);
    }

    const settings = await this.getOrgSettings(orgId);
    const storeName =
      opsFormsFeatureEnabled('lookup', settings) && opsFormsLookupAnswerPullEnabled(settings);
    const itemsById = new Map<string, { name: string; payload: Record<string, unknown> }>();
    for (const i of await this.masterItemsFull(orgId, masterId)) {
      itemsById.set(i.id, { name: String(i.payload[nameKey] ?? '').trim(), payload: i.payload });
    }

    const undo: { submissionId: string; before: Record<string, unknown> }[] = [];
    const nextField = toMasterLookup(c.field, { id: masterId, nameKey }, fillMap);
    await this.db.db.transaction(async (tx) => {
      for (const sub of c.subs) {
        const payload = sub.payload ?? {};
        const slots = answerSlotKeys(payload, fieldKey, c.defined);
        if (!slots.length) continue;
        const out = rewriteSlip(payload, slots, targets, itemsById, {
          storeName,
          fillMap,
          overwriteFill: opts.overwriteFill === true,
        });
        if (!out) continue;
        await this.saveVersion(tx, orgId, c.form.id, sub.id, userId, Object.keys(out.before));
        await tx
          .update(opsFormSubmissions)
          .set({ payload: out.payload, updatedAt: new Date(), updatedBy: userId })
          .where(eq(opsFormSubmissions.id, sub.id));
        undo.push({ submissionId: sub.id, before: out.before });
      }
      await tx
        .update(opsForms)
        .set({
          fields: this.replaceQuestion(c.form.fields, fieldKey, nextField),
          updatedAt: new Date(),
        })
        .where(eq(opsForms.id, c.form.id));
      await this.logEvent(
        orgId,
        c.form.id,
        'master_conversion',
        userId,
        { fieldKey, masterId, before: c.field, created, slips: undo.length, undo },
        tx,
      );
    });
    const [event] = await this.db.db
      .select({ id: opsFormEvents.id })
      .from(opsFormEvents)
      .where(and(eq(opsFormEvents.formId, c.form.id), eq(opsFormEvents.event, 'master_conversion')))
      .orderBy(desc(opsFormEvents.createdAt))
      .limit(1);
    return {
      form: c.form.name,
      question: c.field.label || c.field.key,
      master: c.masterForm.name,
      slipsChanged: undo.length,
      itemsCreated: created,
      undoId: event?.id ?? null,
    };
  }

  /** Put the typed answers and the original question back (from the conversion's own record). */
  async undoMasterConversion(orgId: string, userId: string, eventId: string) {
    const [ev] = await this.db.db
      .select()
      .from(opsFormEvents)
      .where(and(eq(opsFormEvents.id, eventId), eq(opsFormEvents.organizationId, orgId)))
      .limit(1);
    if (!ev || ev.event !== 'master_conversion' || !ev.formId) {
      throw new NotFoundException('Conversion not found');
    }
    const ch = ev.changes as {
      fieldKey: string;
      before: OpsFieldDefinition;
      undo: { submissionId: string; before: Record<string, unknown> }[];
    };
    const [done] = await this.db.db
      .select({ id: opsFormEvents.id })
      .from(opsFormEvents)
      .where(
        and(
          eq(opsFormEvents.formId, ev.formId),
          eq(opsFormEvents.event, 'master_conversion_undone'),
          sql`${opsFormEvents.changes} ->> 'eventId' = ${ev.id}`,
        ),
      )
      .limit(1);
    if (done) throw new BadRequestException('This conversion was already undone');
    const form = await this.getForm(orgId, ev.formId);
    let restored = 0;
    await this.db.db.transaction(async (tx) => {
      for (const u of ch.undo ?? []) {
        const [row] = await tx
          .select({ payload: opsFormSubmissions.payload })
          .from(opsFormSubmissions)
          .where(eq(opsFormSubmissions.id, u.submissionId))
          .limit(1);
        if (!row) continue;
        const next = { ...(row.payload ?? {}) };
        for (const [k, v] of Object.entries(u.before)) {
          if (v === null) delete next[k];
          else next[k] = v;
        }
        await this.saveVersion(tx, orgId, form.id, u.submissionId, userId, Object.keys(u.before));
        await tx
          .update(opsFormSubmissions)
          .set({ payload: next, updatedAt: new Date(), updatedBy: userId })
          .where(eq(opsFormSubmissions.id, u.submissionId));
        restored++;
      }
      await tx
        .update(opsForms)
        .set({
          fields: this.replaceQuestion(form.fields, ch.fieldKey, ch.before),
          updatedAt: new Date(),
        })
        .where(eq(opsForms.id, form.id));
      await this.logEvent(orgId, form.id, 'master_conversion_undone', userId, { eventId: ev.id, restored }, tx);
    });
    return { restored, question: ch.before.label || ch.before.key };
  }

  // --- Masters M4: merge two items ------------------------------------------

  /** Slips of every form whose lookup points at this master item. */
  private async slipsPointingAtMasterItem(orgId: string, masterId: string, itemId: string) {
    const forms = await this.db.db
      .select({ id: opsForms.id, name: opsForms.name, fields: opsForms.fields })
      .from(opsForms)
      .where(and(eq(opsForms.organizationId, orgId), isNull(opsForms.deletedAt)));
    const out: {
      formId: string;
      formName: string;
      submissionId: string;
      payload: Record<string, unknown>;
      keys: string[];
    }[] = [];
    for (const form of forms) {
      const lookupKeys: string[] = [];
      walkLookupFields(form.fields, (q) => {
        if (q.key && q.referenceFormId === masterId && (!q.referenceKind || q.referenceKind === 'form')) {
          lookupKeys.push(q.key);
        }
      });
      if (!lookupKeys.length) continue;
      const defined = collectDefinedFieldKeys(form.fields);
      const rows = await this.db.db
        .select({ id: opsFormSubmissions.id, payload: opsFormSubmissions.payload })
        .from(opsFormSubmissions)
        .where(
          and(
            eq(opsFormSubmissions.formId, form.id),
            eq(opsFormSubmissions.organizationId, orgId),
            isNull(opsFormSubmissions.deletedAt),
            sql`${opsFormSubmissions.payload}::text like ${`%${itemId}%`}`,
          ),
        );
      for (const row of rows) {
        const payload = row.payload ?? {};
        const keys = lookupKeys.flatMap((k) =>
          lookupAnswerStorageKeys(k, payload, defined).filter(
            (sk) => lookupSubmissionId(payload[sk]) === itemId,
          ),
        );
        if (keys.length) {
          out.push({ formId: form.id, formName: form.name, submissionId: row.id, payload, keys });
        }
      }
    }
    return out;
  }

  /**
   * Merge `fromItemId` into `intoItemId` of a master: every slip that points at the first now
   * points at the second, the first one's name and spellings become spellings of the second,
   * and the first item is removed. Without confirm it only counts what would change.
   */
  async mergeMasterItems(
    orgId: string,
    userId: string,
    masterId: string,
    fromItemId: string,
    intoItemId: string,
    confirm: boolean,
  ) {
    if (fromItemId === intoItemId) throw new BadRequestException('Pick two different items');
    const masterForm = await this.getForm(orgId, masterId);
    const master = readMasterSetting(masterForm.settings);
    if (!master) throw new BadRequestException('This form is not a master list');
    const aliasKey = master.aliasKey || DEFAULT_ALIAS_KEY;
    const full = await this.masterItemsFull(orgId, masterId);
    const from = full.find((i) => i.id === fromItemId);
    const into = full.find((i) => i.id === intoItemId);
    if (!from || !into) throw new NotFoundException('Item not found');
    const fromName = String(from.payload[master.nameKey] ?? '').trim();
    const intoName = String(into.payload[master.nameKey] ?? '').trim();
    const slips = await this.slipsPointingAtMasterItem(orgId, masterId, fromItemId);
    const byForm = new Map<string, { formName: string; slips: number }>();
    for (const s of slips) {
      const cur = byForm.get(s.formId) ?? { formName: s.formName, slips: 0 };
      cur.slips++;
      byForm.set(s.formId, cur);
    }
    const summary = {
      from: fromName,
      into: intoName,
      slips: slips.length,
      forms: [...byForm.values()],
    };
    if (!confirm) return { ...summary, merged: false };

    await this.db.db.transaction(async (tx) => {
      for (const s of slips) {
        const next = { ...s.payload };
        for (const k of s.keys) {
          const raw = s.payload[k];
          next[k] =
            raw && typeof raw === 'object'
              ? { ...(raw as object), submissionId: intoItemId, value: intoName }
              : intoItemId;
        }
        await this.saveVersion(tx, orgId, s.formId, s.submissionId, userId, s.keys);
        await tx
          .update(opsFormSubmissions)
          .set({ payload: next, updatedAt: new Date(), updatedBy: userId })
          .where(eq(opsFormSubmissions.id, s.submissionId));
      }
      await tx.execute(sql`
        update ops_form_submissions
        set linked_submission_ids = (
          select coalesce(jsonb_agg(distinct case when v = ${fromItemId} then ${intoItemId} else v end), '[]'::jsonb)
          from jsonb_array_elements_text(linked_submission_ids) v
        )
        where organization_id = ${orgId}
          and deleted_at is null
          and linked_submission_ids is not null
          and linked_submission_ids ? ${fromItemId}
      `);
      await tx
        .update(opsFormSubmissions)
        .set({ deletedAt: new Date(), updatedAt: new Date(), updatedBy: userId })
        .where(eq(opsFormSubmissions.id, fromItemId));
      await this.logEvent(
        orgId,
        masterId,
        'master_merge',
        userId,
        {
          from: { id: fromItemId, name: fromName, payload: from.payload },
          into: { id: intoItemId, name: intoName },
          slips: slips.map((s) => ({ formId: s.formId, submissionId: s.submissionId, keys: s.keys })),
        },
        tx,
      );
    });

    // The merged item's name and spellings now belong to the one that stays.
    const spellings = parseMasterAliases([
      ...parseMasterAliases(into.payload[aliasKey]),
      fromName,
      ...parseMasterAliases(from.payload[aliasKey]),
    ]).filter((a) => normalizeMasterName(a) !== normalizeMasterName(intoName));
    await this.saveMasterItem(orgId, userId, masterId, {
      itemId: intoItemId,
      answers: { [aliasKey]: formatMasterAliases(spellings) },
    });
    return { ...summary, merged: true };
  }

  async listLookupFilterValues(orgId: string, formId: string, keyRaw: string) {
    const settings = await this.getOrgSettings(orgId);
    if (!opsFormsFeatureEnabled('lookup', settings)) {
      throw new ForbiddenException('Lookup is not enabled');
    }
    const key = sanitizeLookupLabelKey(keyRaw);
    if (!key) return { values: [] as { value: string; count: number }[] };
    await this.getForm(orgId, formId);
    const keySql = sqlPayloadKey(key);
    if (!keySql) return { values: [] as { value: string; count: number }[] };
    const rows = await this.db.db
      .select({
        value: sql<string>`btrim(coalesce(${opsFormSubmissions.payload} ->> ${keySql}, ''))`,
        count: sql<number>`count(*)::int`,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.formId, formId),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
          isNull(opsFormSubmissions.consumedAt),
          sql`btrim(coalesce(${opsFormSubmissions.payload} ->> ${keySql}, '')) <> ''`,
        ),
      )
      .groupBy(
        sql`btrim(coalesce(${opsFormSubmissions.payload} ->> ${keySql}, ''))`,
      )
      .orderBy(sql`count(*) desc`);
    return {
      values: rows
        .map((row) => ({
          value: String(row.value ?? '').trim(),
          count: Number(row.count) || 0,
        }))
        .filter((row) => row.value),
    };
  }

  async listLinkedSubmissions(orgId: string, formIdA: string, formIdB: string) {
    const settings = await this.getOrgSettings(orgId);
    if (!opsFormsFeatureEnabled('lookup', settings)) {
      throw new ForbiddenException('Lookup is not enabled');
    }
    await this.getForm(orgId, formIdA, { includeDeleted: true });
    await this.getForm(orgId, formIdB, { includeDeleted: true });

    const aRows = await this.db.db
      .select()
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.formId, formIdA),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      );

    const pairs: { submission: (typeof aRows)[0]; linked: typeof aRows }[] = [];
    const bIds = new Set<string>();
    for (const row of aRows) {
      const ids = Array.isArray(row.linkedSubmissionIds)
        ? row.linkedSubmissionIds
        : [];
      for (const id of ids) bIds.add(id);
    }
    if (bIds.size === 0) return { data: [] as typeof pairs };

    const bRows = await this.db.db
      .select()
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.formId, formIdB),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
          inArray(opsFormSubmissions.id, [...bIds]),
        ),
      );
    const bById = new Map(bRows.map((r) => [r.id, r]));

    for (const row of aRows) {
      const ids = Array.isArray(row.linkedSubmissionIds)
        ? row.linkedSubmissionIds
        : [];
      const linked = ids
        .map((id) => bById.get(id))
        .filter(Boolean) as typeof bRows;
      if (linked.length) pairs.push({ submission: row, linked });
    }
    return { data: pairs };
  }

  async openFillSession(orgId: string, userId: string, formId: string) {
    const settings = await this.getOrgSettings(orgId);
    if (!opsFormsFeatureEnabled('health', settings)) {
      throw new ForbiddenException('Health tracking is not enabled');
    }
    const form = await this.getForm(orgId, formId);
    if (form.status !== 'published') {
      throw new BadRequestException('Form is not published');
    }
    const [session] = await this.db.db
      .insert(opsFormFillSessions)
      .values({
        organizationId: orgId,
        formId: form.id,
        userId,
      })
      .returning();
    return { sessionId: session.id };
  }

  async getDashboardWidgets(orgId: string, formId: string) {
    await this.getForm(orgId, formId, { includeDeleted: true });
    const settings = await this.getOrgSettings(orgId);
    const widgetsOn = opsFormsFeatureEnabled('widgets', settings);
    const rows = widgetsOn
      ? await this.db.db
          .select()
          .from(opsFormDashboardWidgets)
          .where(
            and(
              eq(opsFormDashboardWidgets.formId, formId),
              eq(opsFormDashboardWidgets.organizationId, orgId),
            ),
          )
      : [];
    const byKey = new Map(rows.map((r) => [r.widgetKey, r.enabled]));
    const widgets = OPS_FORM_WIDGET_KEYS.map((key) => ({
      widgetKey: key,
      enabled: widgetsOn
        ? byKey.has(key)
          ? Boolean(byKey.get(key))
          : true
        : true,
    }));
    return { widgets, customizationEnabled: widgetsOn };
  }

  async upsertDashboardWidgets(
    orgId: string,
    formId: string,
    updates: { widgetKey: string; enabled: boolean }[],
    actorId?: string | null,
  ) {
    const settings = await this.getOrgSettings(orgId);
    if (!opsFormsFeatureEnabled('widgets', settings)) {
      throw new ForbiddenException('Widget customization is not enabled');
    }
    await this.getForm(orgId, formId);
    const allowed = new Set<string>(OPS_FORM_WIDGET_KEYS);
    for (const u of updates ?? []) {
      if (!allowed.has(u.widgetKey)) continue;
      const key = u.widgetKey as OpsFormWidgetKey;
      const [existing] = await this.db.db
        .select()
        .from(opsFormDashboardWidgets)
        .where(
          and(
            eq(opsFormDashboardWidgets.formId, formId),
            eq(opsFormDashboardWidgets.widgetKey, key),
          ),
        )
        .limit(1);
      if (existing) {
        await this.db.db
          .update(opsFormDashboardWidgets)
          .set({ enabled: u.enabled, updatedAt: new Date() })
          .where(eq(opsFormDashboardWidgets.id, existing.id));
      } else {
        await this.db.db.insert(opsFormDashboardWidgets).values({
          organizationId: orgId,
          formId,
          widgetKey: key,
          enabled: u.enabled,
        });
      }
    }
    const summary = (updates ?? [])
      .filter((u) => allowed.has(u.widgetKey))
      .map((u) => `${u.widgetKey} ${u.enabled ? 'on' : 'off'}`)
      .join(', ');
    if (summary) {
      await this.logEvent(orgId, formId, 'widgets_updated', actorId ?? null, {
        summary,
      });
    }
    return this.getDashboardWidgets(orgId, formId);
  }

  /** One JSON key + nested lookup `.value` + first repeat slot — no full-payload scan. */
  private payloadScalarIlike(key: string, pattern: string): SQL | null {
    const pk = sqlPayloadKey(key);
    const slot = sqlPayloadKey(`${key.replace(/[^a-zA-Z0-9_]/g, '')}_1`);
    if (!pk) return null;
    return sql`(
      coalesce(${opsFormSubmissions.payload}->>${pk}, '') ILIKE ${pattern}
      OR coalesce(${opsFormSubmissions.payload}->${pk}->>'value', '') ILIKE ${pattern}
      ${
        slot
          ? sql`OR coalesce(${opsFormSubmissions.payload}->>${slot}, '') ILIKE ${pattern}
      OR coalesce(${opsFormSubmissions.payload}->${slot}->>'value', '') ILIKE ${pattern}`
          : sql``
      }
    )`;
  }

  /**
   * A lookup answer is stored as the chosen slip's id, so match what that slip says
   * (the block number typed in the register), or "10/2496" never finds its Dressing slip.
   */
  private lookupRefMatches(
    orgId: string,
    key: string,
    pattern: string,
  ): SQL | null {
    const pk = sqlPayloadKey(key);
    if (!pk) return null;
    return sql`EXISTS (
      SELECT 1 FROM ops_form_submissions ref
      WHERE ref.organization_id = ${orgId}
        AND ref.id::text = coalesce(
          ${opsFormSubmissions.payload}->>${pk},
          ${opsFormSubmissions.payload}->${pk}->>'submissionId'
        )
        AND ref.payload::text ILIKE ${pattern}
    )`;
  }

  /** payload key / lookup object / first repeat slot (block_number_1) */
  private payloadFieldMatches(key: string, needle: string): SQL {
    const pattern = `%${needle}%`;
    return this.payloadScalarIlike(key, pattern) ?? sql`false`;
  }

  private collectFilterLeaves(fields: OpsFieldDefinition[]) {
    const leaves: { key: string; type: string }[] = [];
    const walk = (list: OpsFieldDefinition[]) => {
      for (const f of list ?? []) {
        if (f.type === 'group') {
          walk(f.fields ?? []);
          continue;
        }
        if (f.type === 'subform') continue;
        if (['heading', 'description', 'divider'].includes(f.type)) continue;
        if (f.key) leaves.push({ key: f.key, type: f.type });
        if (f.fields?.length) walk(f.fields);
      }
    };
    walk(fields);
    return leaves;
  }

  private collectAnalyticsLeaves(fields: OpsFieldDefinition[]) {
    const leaves: {
      key: string;
      label: string;
      type: string;
      slotted?: boolean;
      repeatGroupKey?: string;
    }[] = [];
    const walk = (
      list: OpsFieldDefinition[],
      slotted = false,
      repeatGroupKey?: string,
    ) => {
      for (const f of list ?? []) {
        if (f.type === 'group') {
          const nested =
            slotted || Boolean(f.repeatFromField || f.repeatMode === 'manual');
          walk(
            f.fields ?? [],
            nested,
            nested ? f.key || repeatGroupKey : repeatGroupKey,
          );
          continue;
        }
        if (f.type === 'subform') continue;
        if (['heading', 'description', 'divider'].includes(f.type)) continue;
        if (!f.key) continue;
        if (f.type === 'grid') {
          for (const cell of expandGridCells(f)) {
            leaves.push({
              key: cell.key,
              label: cell.label,
              type: cell.type,
              slotted,
              repeatGroupKey,
            });
          }
          continue;
        }
        leaves.push({
          key: f.key,
          label: f.label || f.key,
          type: f.type,
          slotted,
          repeatGroupKey,
        });
        if (f.fields?.length) walk(f.fields, slotted, repeatGroupKey);
      }
    };
    walk(fields);
    return leaves;
  }

  /** `tz`: org timezone — "today" is the org's calendar day. */
  private async querySubmissionTotals(where: SQL | undefined, tz: string) {
    const [totals] = await this.db.db
      .select({
        total: sql<number>`count(*)::int`,
        today: sql<number>`count(*) filter (where ${opsFormSubmissions.createdAt} >= date_trunc('day', now() AT TIME ZONE ${tz}) AT TIME ZONE ${tz})::int`,
        last7d: sql<number>`count(*) filter (where ${opsFormSubmissions.createdAt} >= now() - interval '7 days')::int`,
        last30d: sql<number>`count(*) filter (where ${opsFormSubmissions.createdAt} >= now() - interval '30 days')::int`,
      })
      .from(opsFormSubmissions)
      .where(where);
    return totals;
  }

  private submissionCreatedWithinDays(safeDays: number) {
    const n = [7, 30, 90].includes(safeDays) ? safeDays : 30;
    return sql`${opsFormSubmissions.createdAt} >= now() - (${sql.raw(String(n))} * interval '1 day')`;
  }

  private async queryTrend(
    activeOnForm: SQL | undefined,
    safeDays: number,
    tz: string,
  ) {
    const localDay = sql`date_trunc('day', ${opsFormSubmissions.createdAt} AT TIME ZONE ${sqlTzLiteral(tz)})`;
    return this.db.db
      .select({
        day: sql<string>`to_char(${localDay}, 'YYYY-MM-DD')`,
        count: sql<number>`count(*)::int`,
      })
      .from(opsFormSubmissions)
      .where(and(activeOnForm, this.submissionCreatedWithinDays(safeDays)))
      .groupBy(localDay)
      .orderBy(localDay);
  }

  private async queryTopSubmitters(where: SQL | undefined) {
    return this.db.db
      .select({
        userId: opsFormSubmissions.submittedBy,
        name: users.name,
        count: sql<number>`count(*)::int`,
      })
      .from(opsFormSubmissions)
      .leftJoin(users, eq(users.id, opsFormSubmissions.submittedBy))
      .where(where)
      .groupBy(opsFormSubmissions.submittedBy, users.name)
      .orderBy(desc(sql`count(*)`))
      .limit(5);
  }

  private async queryNumericTotals(
    leaves: { key: string; label: string; type: string }[],
    where: SQL | undefined,
  ) {
    const numericTotals: {
      key: string;
      label: string;
      sum: number;
      avg: number;
      count: number;
    }[] = [];
    const safeKey = (k: string) => k.replace(/[^a-zA-Z0-9_]/g, '');
    for (const f of leaves.filter(
      (l) => l.type === 'number' || l.type === 'integer',
    )) {
      const k = safeKey(f.key);
      const [row] = await this.db.db
        .select({
          sum: sql<number>`coalesce(sum((payload->>${sql.raw(`'${k}'`)})::numeric), 0)::float`,
          avg: sql<number>`coalesce(avg((payload->>${sql.raw(`'${k}'`)})::numeric), 0)::float`,
          count: sql<number>`count(*)::int`,
        })
        .from(opsFormSubmissions)
        .where(
          and(
            where,
            sql`payload->>${sql.raw(`'${k}'`)} ~ '^-?\\d+(\\.\\d+)?$'`,
          ),
        );
      if (row.count > 0) {
        numericTotals.push({ key: f.key, label: f.label, ...row });
      }
    }
    return numericTotals;
  }

  private async querySelectBreakdowns(
    leaves: {
      key: string;
      label: string;
      type: string;
      slotted?: boolean;
      repeatGroupKey?: string;
    }[],
    where: SQL | undefined,
  ) {
    const selectBreakdowns: {
      key: string;
      label: string;
      values: { value: string; count: number }[];
    }[] = [];
    const skipBreakdown = new Set(['file']);
    const seen = new Set<string>();
    for (const f of leaves.filter((l) => !skipBreakdown.has(l.type))) {
      const k = f.key.replace(/[^a-zA-Z0-9_]/g, '');
      if (!k) continue;
      const id = `${k}:${f.slotted ? 's' : 'p'}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const pk = sql.raw(`'${k}'`);
      const pk1 = sql.raw(`'${k}_1'`);
      const slotRe = `^${k}_[0-9]+$`;
      const repeatKey = (f.repeatGroupKey ?? '').replace(/[^a-zA-Z0-9_]/g, '');
      const repeatPk = repeatKey ? sql.raw(`'__repeat_${repeatKey}'`) : null;
      const slotKey = sql.raw(`('${k}_' || slot_n::text)`);
      const labelExpr = sql<string>`coalesce(nullif(trim(src.v), ''), '(khali)')`;
      const rows = f.slotted
        ? await this.db.db
            .select({
              value: labelExpr,
              count: sql<number>`count(*)::int`,
            })
            .from(opsFormSubmissions)
            .innerJoin(
              sql`LATERAL generate_series(
                1,
                greatest(
                  1,
                  coalesce(${repeatPk ? sql`nullif(${opsFormSubmissions.payload}->>${repeatPk}, '')::int` : sql`0`}, 0),
                  coalesce((
                    SELECT max(substring(e from '_([0-9]+)$')::int)
                    FROM jsonb_object_keys(${opsFormSubmissions.payload}) e
                    WHERE e ~ ${slotRe}
                  ), 0)
                )
              ) slot_n`,
              sql`true`,
            )
            .innerJoin(
              sql`LATERAL (
                SELECT CASE
                  WHEN jsonb_typeof(${opsFormSubmissions.payload}->${slotKey}) = 'object'
                    THEN ${opsFormSubmissions.payload}->${slotKey}->>'value'
                  ELSE ${opsFormSubmissions.payload}->>${slotKey}
                END AS v
              ) src`,
              sql`true`,
            )
            .where(where)
            .groupBy(labelExpr)
            .orderBy(desc(sql`count(*)`))
            .limit(12)
        : await this.db.db
            .select({
              value: sql<string>`coalesce(${sql`nullif(trim(coalesce(
                nullif(${opsFormSubmissions.payload}->>${pk}, ''),
                nullif(${opsFormSubmissions.payload}->${pk}->>'value', ''),
                nullif(${opsFormSubmissions.payload}->>${pk1}, ''),
                ${opsFormSubmissions.payload}->${pk1}->>'value',
                ''
              )), '')`}, '(khali)')`,
              count: sql<number>`count(*)::int`,
            })
            .from(opsFormSubmissions)
            .where(where)
            .groupBy(
              sql`coalesce(${sql`nullif(trim(coalesce(
                nullif(${opsFormSubmissions.payload}->>${pk}, ''),
                nullif(${opsFormSubmissions.payload}->${pk}->>'value', ''),
                nullif(${opsFormSubmissions.payload}->>${pk1}, ''),
                ${opsFormSubmissions.payload}->${pk1}->>'value',
                ''
              )), '')`}, '(khali)')`,
            )
            .orderBy(desc(sql`count(*)`))
            .limit(12);
      const values = rows
        .map((row) => ({
          value: String(row.value ?? '').trim() || '(khali)',
          count: Number(row.count) || 0,
        }))
        .filter((row) => row.count > 0);
      if (values.length > 0) {
        selectBreakdowns.push({
          key: f.slotted ? `${f.key}__slots` : f.key,
          label: f.label,
          values,
        });
      }
    }
    return selectBreakdowns;
  }

  private async queryFillHealth(formId: string, safeDays: number) {
    const n = [7, 30, 90].includes(safeDays) ? safeDays : 30;
    const inPeriod = sql`${opsFormFillSessions.openedAt} >= now() - (${sql.raw(String(n))} * interval '1 day')`;
    const [row] = await this.db.db
      .select({
        opens: sql<number>`count(*)::int`,
        completes: sql<number>`count(*) filter (where ${opsFormFillSessions.submittedAt} is not null)::int`,
        avgFillSeconds: sql<number | null>`
          avg(extract(epoch from (${opsFormFillSessions.submittedAt} - ${opsFormFillSessions.openedAt})))
          filter (where ${opsFormFillSessions.submittedAt} is not null)
        `,
      })
      .from(opsFormFillSessions)
      .where(and(eq(opsFormFillSessions.formId, formId), inPeriod));

    const opens = Number(row?.opens) || 0;
    const completes = Number(row?.completes) || 0;
    if (opens === 0) {
      return {
        available: false,
        opens: 0,
        completes: 0,
        avgFillSeconds: null as number | null,
        dropOffRate: null as number | null,
      };
    }
    return {
      available: true,
      opens,
      completes,
      avgFillSeconds:
        row?.avgFillSeconds == null ? null : Number(row.avgFillSeconds),
      dropOffRate: (opens - completes) / opens,
    };
  }

  private lookupLabel(
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown> | null,
    createdAt: Date,
  ) {
    const date = createdAt ? new Date(createdAt).toLocaleString() : '';
    const parts: string[] = [];
    const walk = (list: OpsFieldDefinition[]) => {
      for (const f of list ?? []) {
        if (parts.length >= 2) return;
        if (f.type === 'group') {
          walk(f.fields ?? []);
          continue;
        }
        if (
          ['text', 'number', 'integer', 'phone', 'select', 'lookup'].includes(
            f.type,
          )
        ) {
          const v = payload?.[f.key];
          const shown = formatPulledAnswerForLabel(v);
          if (shown) {
            const unit = payload?.[`${f.key}__unit`];
            parts.push(
              typeof unit === 'string' && unit.trim()
                ? `${shown} ${unit.trim()}`
                : shown,
            );
          }
        }
      }
    };
    walk(fields);
    return (
      [parts.join(' — '), date].filter(Boolean).join(' · ') ||
      date ||
      'Submission'
    );
  }

  /** Dropdown text without the submission timestamp. */
  private lookupChosenText(
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown> | null,
  ): string {
    const labeled = this.lookupLabel(fields, payload, new Date(0));
    const date = new Date(0).toLocaleString();
    return labeled
      .replace(
        new RegExp(`\\s*·\\s*${date.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
        '',
      )
      .trim();
  }

  /**
   * A lookup stores the other slip's id. Copy the answer the owner picked
   * (pull question, or the same text the dropdown showed) so submissions and
   * later reports can read the block number without opening the other form.
   */
  private async rememberLookupAnswers(
    orgId: string,
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
    snapshot?: OpsFieldDefinition[] | null,
  ): Promise<Record<string, unknown>> {
    const jobs: {
      storageKey: string;
      id: string;
      refId: string;
      pullKey: string;
    }[] = [];
    const seen = new Set<string>();
    const previousKey = (cid?: string) => {
      if (!cid || !snapshot?.length) return undefined;
      const walk = (
        list?: OpsFieldDefinition[],
      ): OpsFieldDefinition | undefined => {
        for (const item of list ?? []) {
          if (item.cid === cid) return item;
          const nested = walk(item.fields);
          if (nested) return nested;
        }
        return undefined;
      };
      return walk(snapshot)?.key;
    };
    const definedKeys = collectLookupDefinedKeys(fields);
    walkLookupFields(fields, (field) => {
      if (!field.key || !field.referenceFormId) return;
      const aliases = [field.key];
      const older = previousKey(field.cid);
      if (older && older !== field.key) aliases.push(older);
      const pullKey = field.pullAnswerFromKey?.trim() || '';
      for (const alias of aliases) {
        for (const storageKey of lookupAnswerStorageKeys(
          alias,
          payload,
          definedKeys,
        )) {
          if (seen.has(storageKey)) continue;
          if (typeof payload[storageKey] !== 'string') continue;
          const id = lookupSubmissionId(payload[storageKey]);
          if (!id) continue;
          seen.add(storageKey);
          jobs.push({ storageKey, id, refId: field.referenceFormId, pullKey });
        }
      }
    });
    if (!jobs.length) return payload;
    const ids = [...new Set(jobs.map((job) => job.id))].filter(isSubmissionUuid);
    if (!ids.length) return payload;
    const rows = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        formId: opsFormSubmissions.formId,
        payload: opsFormSubmissions.payload,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
          inArray(opsFormSubmissions.id, ids),
        ),
      );
    const byId = new Map(rows.map((row) => [row.id, row]));
    const formIds = [...new Set(rows.map((row) => row.formId))];
    const forms = formIds.length
      ? await this.db.db
          .select({ id: opsForms.id, fields: opsForms.fields })
          .from(opsForms)
          .where(
            and(
              eq(opsForms.organizationId, orgId),
              inArray(opsForms.id, formIds),
            ),
          )
      : [];
    const fieldsByForm = new Map(forms.map((form) => [form.id, form.fields]));
    const patches: Record<string, unknown> = {};
    for (const job of jobs) {
      const source = byId.get(job.id);
      if (!source || source.formId !== job.refId) continue;
      const sourcePayload = source.payload ?? {};
      const pulled = job.pullKey
        ? formatPulledAnswerForLabel(
            readPayloadAnswer(sourcePayload, job.pullKey),
          )
        : null;
      const value =
        pulled ||
        this.lookupChosenText(fieldsByForm.get(job.refId) ?? [], sourcePayload);
      if (!value) continue;
      patches[job.storageKey] = {
        submissionId: job.id,
        value,
        pullStatus: 'ok',
      };
    }
    if (!Object.keys(patches).length) return payload;
    return { ...payload, ...patches };
  }

  /**
   * Flag off, or no pull question configured: returns `payload` unchanged.
   * Flag on: copies the referenced answer into each configured lookup field
   * without removing the submission id. Never throws — a missing source or
   * renamed question is stored as a clear pullStatus.
   */
  private async withLookupAnswerPulls(
    orgId: string,
    settings: Record<string, unknown>,
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (
      !opsFormsFeatureEnabled('lookup', settings) ||
      !opsFormsLookupAnswerPullEnabled(settings)
    ) {
      return payload;
    }
    const loads = collectAnswerPullLoads(fields, payload);
    if (!loads.length) return payload;
    const ids = [...new Set(loads.map((load) => load.submissionId))].filter(
      isSubmissionUuid,
    );
    let sources = new Map<string, LookupSourceRow | null>();
    try {
      const rows = await this.db.db
        .select({
          id: opsFormSubmissions.id,
          formId: opsFormSubmissions.formId,
          payload: opsFormSubmissions.payload,
        })
        .from(opsFormSubmissions)
        .where(
          and(
            eq(opsFormSubmissions.organizationId, orgId),
            isNull(opsFormSubmissions.deletedAt),
            ids.length ? inArray(opsFormSubmissions.id, ids) : sql`false`,
          ),
        );
      sources = new Map(
        rows.map((row) => [
          row.id,
          { formId: row.formId, payload: row.payload ?? {} },
        ]),
      );
    } catch (err) {
      this.logger.warn(
        `Lookup answer pull could not load source submissions: ${String(err)}`,
      );
      sources = new Map();
    }
    return finalizeLookupPayload({
      answerPullOn: true,
      fields,
      validatedPayload: payload,
      sources,
    });
  }

  private async resolveLinkedSubmissionIds(
    orgId: string,
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
  ): Promise<string[] | null> {
    const found: { id: string; referenceFormId: string }[] = [];
    const definedKeys = collectLookupDefinedKeys(fields);
    const walk = (list: OpsFieldDefinition[]) => {
      for (const f of list ?? []) {
        if (f.type === 'group' || f.type === 'subform') {
          walk(f.fields ?? []);
          continue;
        }
        if (f.type === 'lookup' && f.referenceFormId) {
          // A lookup inside a repeat row is saved one slot per row (block_number_1,
          // block_number_2…): every row links its own entry.
          for (const storageKey of lookupAnswerStorageKeys(
            f.key,
            payload,
            definedKeys,
          )) {
            const id = lookupSubmissionId(payload[storageKey]);
            if (id) found.push({ id, referenceFormId: f.referenceFormId });
          }
        }
        if (f.fields?.length) walk(f.fields);
      }
    };
    walk(fields);
    if (!found.length) return null;

    const ids = [...new Set(found.map((f) => f.id))].filter(isSubmissionUuid);
    const rows = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        formId: opsFormSubmissions.formId,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
          ids.length ? inArray(opsFormSubmissions.id, ids) : sql`false`,
        ),
      );
    const byId = new Map(rows.map((r) => [r.id, r.formId]));
    for (const item of found) {
      if (byId.get(item.id) !== item.referenceFormId) {
        throw new BadRequestException(
          'Lookup value is not a valid submission of the referenced form',
        );
      }
    }
    return ids;
  }

  private async assertSubformTargets(
    orgId: string,
    selfFormId: string | null,
    fields: OpsFieldDefinition[],
  ) {
    const refs: OpsFieldDefinition[] = [];
    walkSubformFields(fields, (field) => refs.push(field));
    for (const field of refs) {
      const refId = field.referenceFormId?.trim();
      if (!refId) {
        throw new BadRequestException(
          `Subform "${field.label}" must pick another form`,
        );
      }
      if (selfFormId && refId === selfFormId) {
        throw new BadRequestException(
          'A form cannot embed itself as a subform',
        );
      }
      const child = await this.getForm(orgId, refId);
      let nested = false;
      walkSubformFields(child.fields, () => {
        nested = true;
      });
      if (nested) {
        throw new BadRequestException(
          `"${child.name}" already has a subform. Pick a form without nested subforms.`,
        );
      }
    }
  }

  /**
   * Lookups to forms and rollups must point at forms of this org, and a rollup's
   * link / value / filter must be questions of that form (the link a lookup back here).
   */
  private async assertCrossFormRefs(
    orgId: string,
    selfFormId: string | null,
    fields: OpsFieldDefinition[],
  ) {
    const all: OpsFieldDefinition[] = [];
    const scan = (list: OpsFieldDefinition[]) => {
      for (const f of list ?? []) {
        all.push(f);
        if (f.type === 'group' && f.fields?.length) scan(f.fields);
      }
    };
    scan(fields);
    const cache = new Map<string, OpsFieldDefinition[] | null>();
    const fieldsOf = async (id: string) => {
      if (selfFormId && id === selfFormId) return fields;
      if (!cache.has(id)) {
        const f = await this.getForm(orgId, id).catch(() => null);
        cache.set(id, f && !f.deletedAt ? f.fields : null);
      }
      return cache.get(id)!;
    };
    for (const f of all) {
      if (
        f.type === 'lookup' &&
        (f.referenceKind ?? 'form') === 'form' &&
        f.referenceFormId?.trim() &&
        !(await fieldsOf(f.referenceFormId.trim()))
      ) {
        throw new BadRequestException(
          `Lookup "${f.label}" points at a form that does not exist`,
        );
      }
      if (f.type !== 'rollup' || !f.rollup?.formId) continue;
      const src = await fieldsOf(f.rollup.formId);
      if (!src)
        throw new BadRequestException(
          `Total "${f.label}" reads a form that does not exist`,
        );
      const has = (k?: string) => !!k && src.some((x) => x.key === k);
      const link = src.find((x) => x.key === f.rollup!.linkKey);
      if (!link) {
        throw new BadRequestException(
          `Total "${f.label}": the other form has no question "${f.rollup.linkKey}"`,
        );
      }
      if (
        selfFormId &&
        (link.type !== 'lookup' || link.referenceFormId !== selfFormId)
      ) {
        throw new BadRequestException(
          `Total "${f.label}": "${f.rollup.linkKey}" on the other form must be a lookup to this form`,
        );
      }
      if (f.rollup.op !== 'count' && !has(f.rollup.valueKey)) {
        throw new BadRequestException(
          `Total "${f.label}": the other form has no question "${f.rollup.valueKey}"`,
        );
      }
      if (f.rollup.filter?.field && !has(f.rollup.filter.field)) {
        throw new BadRequestException(
          `Total "${f.label}": the other form has no question "${f.rollup.filter.field}"`,
        );
      }
    }
  }

  /** Formula fields must parse and read only questions this form (or its subforms) has. */
  private async assertFormulaExpressions(
    orgId: string,
    fields: OpsFieldDefinition[],
  ) {
    validateAutoFillFields(fields);
    for (const f of topFieldsOfType(fields, 'rollup')) {
      const problem = rollupConfigProblem(f);
      if (problem) throw new BadRequestException(problem);
    }
    let hasFormula = false;
    const scan = (list: OpsFieldDefinition[]) => {
      for (const f of list ?? []) {
        if (f.type === 'formula') hasFormula = true;
        if (f.fields?.length) scan(f.fields);
      }
    };
    scan(fields);
    if (!hasFormula) return;
    const subformFields: Record<string, OpsFieldDefinition[]> = {};
    const refs: OpsFieldDefinition[] = [];
    walkSubformFields(fields, (field) => refs.push(field));
    for (const field of refs) {
      const refId = field.referenceFormId?.trim();
      if (!refId) continue;
      const child = await this.getForm(orgId, refId);
      subformFields[field.key] = child.fields;
    }
    this.operations.validateFormulaFields(fields, subformFields);
  }

  /**
   * Formula inputs for one entry: the org unit catalog and, for each subform a formula
   * totals (`SUM({rows.volume})`), the rows' answers with the rows' own formulas worked
   * out. Row formulas that read `{parent.*}` cannot calculate yet here; persistSubformRows
   * works them out again once the parent's answers are known. Nothing loads when formulas are off.
   */
  private async formulaContext(
    orgId: string,
    fields: OpsFieldDefinition[],
    incoming: Record<string, unknown>,
    settings: Record<string, unknown>,
    /** On edit: the saved answers, so unsent or id-only rows count as they are. */
    previous?: Record<string, unknown>,
  ): Promise<{
    unitCatalog?: FormulaUnitCatalog;
    subformRows?: Record<string, Record<string, unknown>[]>;
    subformFields?: Record<string, OpsFieldDefinition[]>;
  }> {
    const opts = this.operations.payloadValidationOpts(settings);
    if (!opts.formula) return {};
    const unitCatalog = await this.operations.formulaUnitCatalog(orgId);
    const listed = new Set<string>();
    const scan = (list: OpsFieldDefinition[]) => {
      for (const f of list ?? []) {
        if (f.type === 'formula') {
          for (const ref of extractFormulaRefs(f.expression)) {
            if (ref.kind === 'list') listed.add(ref.group);
          }
        }
        if (f.fields?.length) scan(f.fields);
      }
    };
    scan(fields);
    const subforms: OpsFieldDefinition[] = [];
    walkSubformFields(fields, (field) => {
      if (listed.has(field.key)) subforms.push(field);
    });
    if (!subforms.length) return { unitCatalog };

    const subformRows: Record<string, Record<string, unknown>[]> = {};
    const subformFields: Record<string, OpsFieldDefinition[]> = {};
    const rowOpts = { ...opts, unitCatalog, formulaLenient: true };
    const rowId = (r: Record<string, unknown>) =>
      typeof r.submissionId === 'string' ? r.submissionId.trim() : '';
    for (const field of subforms) {
      const refId = field.referenceFormId?.trim();
      if (!refId) continue;
      let child: Awaited<ReturnType<OpsFormsService['getForm']>>;
      try {
        child = await this.getForm(orgId, refId);
      } catch {
        // persistSubformRows reports a missing subform form.
        continue;
      }
      const childFields = child.fields;
      subformFields[field.key] = childFields;
      const prevRows = previous ? storedSubformRows(previous[field.key]) : [];
      if (previous && !(field.key in incoming)) {
        subformRows[field.key] = prevRows.map((r) => r.payload ?? {});
        continue;
      }
      // Same rows persistSubformRows will save: capped, pushed answers, empty rows dropped.
      const cap = field.repeatMax ?? 50;
      let rows = extractSubformRows(incoming[field.key]);
      const count = field.repeatFromField
        ? Math.min(
            Math.max(Number(incoming[field.repeatFromField]) || 0, 0),
            cap,
          )
        : cap;
      rows = applyPushToSubformRows(
        fields,
        incoming,
        field.key,
        rows.slice(0, count),
      );
      const ids = previous ? rows.map(rowId).filter(Boolean) : [];
      const live = new Map<string, Record<string, unknown>>();
      if (ids.length) {
        const found = await this.db.db
          .select({
            id: opsFormSubmissions.id,
            payload: opsFormSubmissions.payload,
          })
          .from(opsFormSubmissions)
          .where(
            and(
              inArray(opsFormSubmissions.id, ids),
              eq(opsFormSubmissions.formId, child.id),
              eq(opsFormSubmissions.organizationId, orgId),
              isNull(opsFormSubmissions.deletedAt),
            ),
          );
        for (const r of found) live.set(r.id, r.payload ?? {});
      }
      const out: Record<string, unknown>[] = [];
      for (const row of rows) {
        const id = rowId(row);
        const current = id ? live.get(id) : undefined;
        if (!subformRowHasAnswers(row)) {
          // On edit, a row sent by id alone counts as it is saved.
          if (current) out.push(current);
          continue;
        }
        const answers = { ...row };
        delete answers.submissionId;
        try {
          let clean = this.operations.validatePayload(
            childFields,
            answers,
            'next_assignee_',
            orgId,
            rowOpts,
          );
          if (current) {
            const before = prevRows.find((r) => r.submissionId === id)?.payload;
            clean = this.operations.validatePayload(
              childFields,
              mergeEditedAnswers(current, before, clean),
              'next_assignee_',
              orgId,
              rowOpts,
            );
          }
          out.push(clean);
        } catch {
          // A bad row fails in persistSubformRows with its own message.
          out.push(answers);
        }
      }
      subformRows[field.key] = out;
    }
    return { unitCatalog, subformRows, subformFields };
  }

  async applyLookupFill(
    orgId: string,
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const jobs: { dest: string; src: string; parentId: string }[] = [];
    walkLookupFields(fields, (field) => {
      const map = field.lookupFillMap;
      if (!map || !Object.keys(map).length) return;
      const parentId = lookupSubmissionId(payload[field.key]);
      if (!parentId) return;
      for (const [dest, src] of Object.entries(map)) {
        if (!dest?.trim() || !src?.trim() || dest === field.key) continue;
        jobs.push({ dest: dest.trim(), src: src.trim(), parentId });
      }
    });
    if (!jobs.length) return payload;
    const ids = [...new Set(jobs.map((j) => j.parentId))].filter(isSubmissionUuid);
    if (!ids.length) return payload;
    const rows = await this.db.db
      .select()
      .from(opsFormSubmissions)
      .where(
        and(
          inArray(opsFormSubmissions.id, ids),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      );
    const byId = new Map(rows.map((row) => [row.id, row]));
    const patch: Record<string, unknown> = {};
    for (const job of jobs) {
      const parent = byId.get(job.parentId);
      if (!parent) continue;
      const raw = readPayloadAnswer(parent.payload ?? {}, job.src);
      if (raw === undefined || raw === null || raw === '') continue;
      patch[job.dest] = raw;
    }
    if (!Object.keys(patch).length) return payload;
    return { ...payload, ...patch };
  }

  /**
   * A lookup answer sent as a name ("Akash") instead of a submission id is
   * matched to the reference form's entry by its pulled answer or an "also
   * called" spelling. A name with no entry becomes `{ newValue }` when
   * quick-add is on (createLookupQuickAdds then adds it), else it is refused.
   * Text never reaches an `id in (…)` query on the uuid column.
   */
  private async resolveLookupNameAnswers(
    orgId: string,
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const definedKeys = collectLookupDefinedKeys(fields);
    const jobs: { field: OpsFieldDefinition; storageKey: string; name: string }[] = [];
    walkLookupFields(fields, (field) => {
      if (!field.key || !field.referenceFormId || recordLookupKind(field)) return;
      for (const storageKey of lookupAnswerStorageKeys(
        field.key,
        payload,
        definedKeys,
      )) {
        const raw = payload[storageKey];
        if (typeof raw !== 'string' || isSubmissionUuid(raw)) continue;
        jobs.push({ field, storageKey, name: raw.trim() });
      }
    });
    if (!jobs.length) return payload;

    const next = { ...payload };
    const registers = new Map<string, Awaited<ReturnType<OpsFormsService['getForm']>> | null>();
    for (const { field, storageKey, name } of jobs) {
      const refId = field.referenceFormId!;
      if (!registers.has(refId)) {
        registers.set(
          refId,
          isSubmissionUuid(refId)
            ? await this.getForm(orgId, refId).catch(() => null)
            : null,
        );
      }
      const register = registers.get(refId) ?? null;
      const candidates = register
        ? await this.lookupNameCandidates(orgId, register, field, name)
        : [];
      const outcome = resolveLookupNameAnswer(field, name, candidates);
      if (outcome.kind === 'id' || outcome.kind === 'match') {
        next[storageKey] = outcome.id;
      } else if (outcome.kind === 'new' && register) {
        next[storageKey] = { newValue: outcome.value };
      } else {
        throw new BadRequestException(
          'Pick a value from the list for this question.',
          { description: field.label || field.key },
        );
      }
    }
    return next;
  }

  /** Entries of the reference form whose pulled answer or alias may equal `name`. */
  private async lookupNameCandidates(
    orgId: string,
    register: { id: string; settings: unknown },
    field: OpsFieldDefinition,
    name: string,
  ): Promise<LookupNameCandidate[]> {
    const master = readMasterSetting(register.settings);
    const nameKeys = [
      ...new Set(
        [field.pullAnswerFromKey?.trim(), master?.nameKey]
          .filter((k): k is string => !!k)
          .filter((k) => !!sqlPayloadKey(k)),
      ),
    ];
    if (!nameKeys.length) return [];
    const aliasKey = master ? master.aliasKey || DEFAULT_ALIAS_KEY : null;
    const aliasSql = aliasKey ? sqlPayloadKey(aliasKey) : null;
    const match = quickAddMatchKey(name);
    const conditions = nameKeys.map(
      (k) =>
        sql`lower(regexp_replace(btrim(coalesce(${opsFormSubmissions.payload} ->> ${sqlPayloadKey(k)!}, '')), '[[:space:]]+', ' ', 'g')) = ${match}`,
    );
    if (aliasSql) {
      conditions.push(
        sql`lower(coalesce(${opsFormSubmissions.payload} ->> ${aliasSql}, '')) like ${`%${likeNeedle(match)}%`}`,
      );
    }
    const rows = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
        consumedAt: opsFormSubmissions.consumedAt,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.formId, register.id),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
          or(...conditions),
        ),
      )
      .orderBy(desc(opsFormSubmissions.createdAt))
      .limit(50);
    return rows.map((r) => {
      const payload = (r.payload ?? {}) as Record<string, unknown>;
      const names = nameKeys.map((k) => String(payload[k] ?? '').trim()).filter(Boolean);
      return {
        id: r.id,
        name: names[0] ?? '',
        aliases: [...names.slice(1), ...(aliasKey ? parseMasterAliases(payload[aliasKey]) : [])],
        active: !r.consumedAt,
      };
    });
  }

  /**
   * Lookup "not in the list" entries (`{ newValue }`) become real slips on the
   * reference form before this slip is validated. An entry that already exists
   * is linked instead of saved twice; one that is retired or already used is
   * refused, since it would have shown in the list otherwise.
   */
  private async createLookupQuickAdds(
    orgId: string,
    userId: string,
    role: string | null,
    form: { id: string; fields: unknown },
    payload: Record<string, unknown>,
    settings: Awaited<ReturnType<OpsFormsService['getOrgSettings']>>,
    exceptSubmissionId?: string,
  ): Promise<{
    payload: Record<string, unknown>;
    created: { formId: string; id: string }[];
  }> {
    const fields = form.fields as OpsFieldDefinition[];
    const definedKeys = collectLookupDefinedKeys(fields);
    const jobs: {
      field: OpsFieldDefinition;
      storageKey: string;
      value: string;
    }[] = [];
    walkLookupFields(fields, (field) => {
      for (const storageKey of quickAddStorageKeys(
        field.key,
        payload,
        definedKeys,
      )) {
        jobs.push({
          field,
          storageKey,
          value: readQuickAddValue(payload[storageKey])!,
        });
      }
    });
    if (!jobs.length) return { payload, created: [] };
    if (!opsFormsFeatureEnabled('lookup', settings)) {
      throw new ForbiddenException('Lookup is not enabled');
    }

    const next = { ...payload };
    const created: { formId: string; id: string }[] = [];
    try {
      for (const { field, storageKey, value } of jobs) {
        const quick = field.lookupQuickAdd;
        if (!quick?.enabled) {
          throw new BadRequestException(
            `"${field.label}": choose from the list; adding new values is turned off`,
          );
        }
        if (quick.managersOnly && !this.canManageAllSlips(role)) {
          throw new ForbiddenException(
            `"${field.label}": only managers can add new values`,
          );
        }
        if (value.length > LOOKUP_QUICK_ADD_MAX_LENGTH) {
          throw new BadRequestException(
            `"${field.label}": the new value is too long`,
          );
        }
        const numberKey = field.pullAnswerFromKey?.trim();
        if (!numberKey || !field.referenceFormId) {
          throw new BadRequestException(
            `"${field.label}": select "Pull answer from question" in the builder to allow new values`,
          );
        }
        const register = await this.getForm(orgId, field.referenceFormId);
        const registerFields = register.fields;
        const registerKeys = collectLookupDefinedKeys(registerFields);
        const keySql = sqlPayloadKey(numberKey);
        if (!keySql || !registerKeys.has(numberKey)) {
          throw new BadRequestException(
            `"${field.label}": question "${numberKey}" was not found on the ${register.name} form`,
          );
        }
        const match = quickAddMatchKey(value);
        const outcome = await this.db.db.transaction(async (tx) => {
          await tx.execute(
            sql`select pg_advisory_xact_lock(${OPS_FORM_UNIQUE_LOCK_NS}, hashtext(${register.id}::text))`,
          );
          const [existing] = await tx
            .select({
              id: opsFormSubmissions.id,
              consumedAt: opsFormSubmissions.consumedAt,
            })
            .from(opsFormSubmissions)
            .where(
              and(
                eq(opsFormSubmissions.formId, register.id),
                eq(opsFormSubmissions.organizationId, orgId),
                isNull(opsFormSubmissions.deletedAt),
                sql`lower(regexp_replace(btrim(coalesce(${opsFormSubmissions.payload} ->> ${keySql}, '')), '[[:space:]]+', ' ', 'g')) = ${match}`,
              ),
            )
            .orderBy(desc(opsFormSubmissions.createdAt))
            .limit(1);
          if (existing)
            return {
              id: existing.id,
              consumedAt: existing.consumedAt,
              isNew: false,
            };
          const quickPayload = buildQuickAddPayload(
            field,
            value,
            next,
            registerKeys,
          );
          const parentPayload = this.operations.validatePayload(
            registerFields,
            quickPayload,
            'next_assignee_',
            orgId,
            {
              ...this.operations.payloadValidationOpts(settings),
              ...(await this.formulaContext(
                orgId,
                registerFields,
                quickPayload,
                settings,
              )),
            },
          );
          await this.assertUniqueAnswers(
            orgId,
            register.id,
            registerFields,
            parentPayload,
            undefined,
            tx,
          );
          // A copied pick (e.g. the quality's id) is stored with its text, as a normal save stores it.
          const pulledParent = await this.withLookupAnswerPulls(
            orgId,
            settings as Record<string, unknown>,
            registerFields,
            parentPayload,
          );
          const [row] = await tx
            .insert(opsFormSubmissions)
            .values({
              organizationId: orgId,
              formId: register.id,
              formSnapshot: register.fields,
              payload: pulledParent,
              submittedBy: userId,
            })
            .returning({ id: opsFormSubmissions.id });
          return { id: row.id, consumedAt: null, isNew: true };
        });
        if (outcome.isNew) {
          created.push({ formId: register.id, id: outcome.id });
        } else if (outcome.consumedAt) {
          throw new BadRequestException(
            `"${value}" already exists in ${register.name} but has been cut/retired`,
          );
        } else if (field.unique) {
          const used = await this.usedLookupSubmissionIds(
            orgId,
            register.id,
            form.id,
            field.key,
            exceptSubmissionId,
          );
          if (used.has(outcome.id.toLowerCase())) {
            throw new BadRequestException(
              `"${value}" has already been used in this form`,
            );
          }
        }
        next[storageKey] = outcome.id;
      }
    } catch (err) {
      await this.discardLookupQuickAdds(orgId, created);
      throw err;
    }
    return { payload: next, created };
  }

  /** Undo quick-add slips when the slip that needed them is not saved. */
  private async discardLookupQuickAdds(
    orgId: string,
    created: { formId: string; id: string }[],
  ) {
    if (!created.length) return;
    await this.db.db.delete(opsFormSubmissions).where(
      and(
        eq(opsFormSubmissions.organizationId, orgId),
        inArray(
          opsFormSubmissions.id,
          created.map((row) => row.id),
        ),
      ),
    );
  }

  private async applyLookupSplit(
    orgId: string,
    userId: string,
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
    cuttingId: string,
    /** An edit adds only the pieces this slip has not spawned yet; the block is already retired. */
    editing = false,
  ): Promise<string[]> {
    const jobs: OpsFieldDefinition[] = [];
    walkLookupFields(fields, (field) => {
      if (field.lookupRetireOnSubmit || field.lookupSpawnPieces)
        jobs.push(field);
    });
    if (!jobs.length) return [];
    const newPieceIds: string[] = [];

    // Runs as one transaction: each spawned piece's uniqueness check and insert
    // into the register form are serialized with the same advisory lock used for
    // ordinary submissions, so two concurrent cuttings cannot both pass the
    // check and both create a piece with the same "unique" block number.
    await this.db.db.transaction(async (tx) => {
      const extraLinks: string[] = [];
      for (const field of jobs) {
        const splitNow = lookupSplitShouldRun(field, payload, fields);
        let spawnNow = field.lookupSpawnPieces === true && splitNow;
        let retireNow = field.lookupRetireOnSubmit === true && splitNow;
        const group = spawnNow
          ? findFieldByKey(fields, field.lookupSpawnGroupKey || '')
          : undefined;
        const numberFrom = field.lookupSpawnNumberKey?.trim();
        const numberTo = field.pullAnswerFromKey?.trim();
        const pieceRows = spawnNow
          ? collectRepeatGroupRows(group, payload)
          : [];
        let usablePieces = pieceRows.filter((row) =>
          textOf(row[numberFrom ?? '']).trim(),
        );
        if (editing) {
          retireNow = false;
          if (spawnNow && numberTo) {
            const made = await tx
              .select({ payload: opsFormSubmissions.payload })
              .from(opsFormSubmissions)
              .where(
                and(
                  eq(opsFormSubmissions.organizationId, orgId),
                  isNull(opsFormSubmissions.deletedAt),
                  sql`${opsFormSubmissions.linkedSubmissionIds} @> ${JSON.stringify([cuttingId])}::jsonb`,
                  field.referenceFormId
                    ? eq(opsFormSubmissions.formId, field.referenceFormId)
                    : undefined,
                ),
              );
            const have = new Set(
              made.map((m) =>
                textOf(
                  (m.payload as Record<string, unknown> | null)?.[numberTo],
                )
                  .trim()
                  .toLowerCase(),
              ),
            );
            usablePieces = usablePieces.filter(
              (row) =>
                !have.has(
                  textOf(row[numberFrom ?? ''])
                    .trim()
                    .toLowerCase(),
                ),
            );
          }
        }
        if (spawnNow && !usablePieces.length) {
          spawnNow = false;
          retireNow = false;
        }
        if (!spawnNow && !retireNow) continue;
        let parentId = lookupSubmissionId(payload[field.key]);
        // Older slips kept the block under a question since removed: the first split
        // linked the block itself, so an edit can still find it there.
        if (!parentId && editing && field.referenceFormId) {
          const [self] = await tx
            .select({ linked: opsFormSubmissions.linkedSubmissionIds })
            .from(opsFormSubmissions)
            .where(eq(opsFormSubmissions.id, cuttingId))
            .limit(1);
          const linked = self?.linked ?? [];
          if (linked.length) {
            const registered = await tx
              .select({
                id: opsFormSubmissions.id,
                linked: opsFormSubmissions.linkedSubmissionIds,
              })
              .from(opsFormSubmissions)
              .where(
                and(
                  eq(opsFormSubmissions.organizationId, orgId),
                  eq(opsFormSubmissions.formId, field.referenceFormId),
                  inArray(opsFormSubmissions.id, linked),
                ),
              );
            parentId =
              registered.find((row) => !(row.linked ?? []).includes(cuttingId))
                ?.id ?? null;
          }
        }
        if (!parentId) continue;
        const [parent] = await tx
          .select()
          .from(opsFormSubmissions)
          .where(
            and(
              eq(opsFormSubmissions.id, parentId),
              eq(opsFormSubmissions.organizationId, orgId),
              isNull(opsFormSubmissions.deletedAt),
            ),
          )
          .limit(1);
        if (!parent) continue;
        extraLinks.push(parent.id);
        if (spawnNow) {
          if (!group || !numberFrom || !numberTo || !field.referenceFormId) {
            throw new BadRequestException(
              'Lookup spawn needs a piece group, new-number field, and pull question on the register',
            );
          }
          const register = await this.getForm(orgId, field.referenceFormId);
          await tx.execute(
            sql`select pg_advisory_xact_lock(${OPS_FORM_UNIQUE_LOCK_NS}, hashtext(${register.id}::text))`,
          );
          const sizeKeys: string[] = [...(field.lookupSizeKeys ?? [])];
          const collectNums = (list: OpsFieldDefinition[] | undefined) => {
            for (const item of list ?? []) {
              if (item.type === 'number' || item.type === 'integer')
                sizeKeys.push(item.key);
              if (item.fields?.length) collectNums(item.fields);
            }
          };
          collectNums(register.fields);
          const seen = new Set<string>();
          const spawned: string[] = [];
          for (const row of usablePieces) {
            const num = textOf(row[numberFrom]).trim();
            if (!num) {
              throw new BadRequestException(
                'Each part needs a new block number',
              );
            }
            const key = num.toLowerCase();
            if (seen.has(key)) {
              throw new BadRequestException(`Duplicate piece number: ${num}`);
            }
            seen.add(key);
            const childPayload = overlaySpawnPayload(
              parent.payload ?? {},
              row,
              {
                numberFromKey: numberFrom,
                numberToKey: numberTo,
                fieldMap: {
                  ...autoSpawnFieldMap(group?.fields, register.fields, [
                    numberFrom,
                    numberTo,
                  ]),
                  ...(field.lookupSpawnFieldMap ?? {}),
                },
                clearKeys: sizeKeys,
              },
            );
            await this.assertUniqueAnswers(
              orgId,
              register.id,
              register.fields,
              childPayload,
              undefined,
              tx,
            );
            const [child] = await tx
              .insert(opsFormSubmissions)
              .values({
                organizationId: orgId,
                formId: register.id,
                formSnapshot: register.fields,
                payload: childPayload,
                submittedBy: userId,
                linkedSubmissionIds: [parent.id, cuttingId],
              })
              .returning();
            spawned.push(child.id);
          }
          extraLinks.push(...spawned);
          newPieceIds.push(...spawned);
        }
        if (retireNow) {
          await tx
            .update(opsFormSubmissions)
            .set({ consumedAt: new Date(), updatedAt: new Date() })
            .where(
              and(
                eq(opsFormSubmissions.id, parent.id),
                eq(opsFormSubmissions.organizationId, orgId),
              ),
            );
        }
      }
      if (!extraLinks.length) return;
      const [row] = await tx
        .select({ linked: opsFormSubmissions.linkedSubmissionIds })
        .from(opsFormSubmissions)
        .where(eq(opsFormSubmissions.id, cuttingId))
        .limit(1);
      const merged = [...new Set([...(row?.linked ?? []), ...extraLinks])];
      await tx
        .update(opsFormSubmissions)
        .set({ linkedSubmissionIds: merged, updatedAt: new Date() })
        .where(eq(opsFormSubmissions.id, cuttingId));
    });
    return newPieceIds;
  }

  private async usedLookupSubmissionIds(
    orgId: string,
    sourceFormId: string,
    usedOnFormId?: string,
    usedFieldKey?: string,
    exceptSubmissionId?: string,
  ): Promise<Set<string>> {
    const consumerId = usedOnFormId?.trim();
    if (!consumerId || consumerId === sourceFormId) return new Set();
    const consumer = await this.getForm(orgId, consumerId);
    const definedKeys = collectDefinedFieldKeys(consumer.fields);
    const lookupUniques = collectUniqueFieldDefs(consumer.fields).filter(
      (field) =>
        field.type === 'lookup' &&
        field.referenceFormId === sourceFormId &&
        (!usedFieldKey ||
          field.key === usedFieldKey ||
          uniqueSlotKeyMatches(field.key, usedFieldKey, definedKeys)),
    );
    if (!lookupUniques.length) return new Set();
    const rows = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.formId, consumer.id),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      );
    const used = new Set<string>();
    for (const row of rows) {
      if (exceptSubmissionId && row.id === exceptSubmissionId) continue;
      const payload = row.payload ?? {};
      for (const field of lookupUniques) {
        for (const value of valuesForUniqueField(
          payload,
          field.key,
          field.uniqueMode,
          definedKeys,
        )) {
          used.add(value);
        }
      }
    }
    return used;
  }

  async uniqueValueTaken(
    orgId: string,
    formId: string,
    key: string,
    value: string,
    exceptSubmissionId?: string,
  ) {
    const form = await this.getForm(orgId, formId);
    const definedKeys = collectDefinedFieldKeys(form.fields);
    const field = collectUniqueFieldDefs(form.fields).find(
      (item) =>
        item.key === key || uniqueSlotKeyMatches(item.key, key, definedKeys),
    );
    const norm = normalizeUniqueValue(value);
    if (!field || field.type === 'lookup' || !norm) {
      return { taken: false };
    }
    const pattern = uniqueKeyRegex(field.key, field.uniqueMode);
    const clauses = [
      eq(opsFormSubmissions.formId, form.id),
      eq(opsFormSubmissions.organizationId, orgId),
      isNull(opsFormSubmissions.deletedAt),
      sql`exists (
        select 1
        from jsonb_each_text(${opsFormSubmissions.payload}) as kv
        where kv.key ~ ${pattern}
          and lower(btrim(kv.value)) = ${norm}
      )`,
    ];
    if (exceptSubmissionId) {
      clauses.push(ne(opsFormSubmissions.id, exceptSubmissionId));
    }
    const [hit] = await this.db.db
      .select({ id: opsFormSubmissions.id })
      .from(opsFormSubmissions)
      .where(and(...clauses))
      .limit(1);
    return { taken: !!hit };
  }

  private uniqueConflictMessage(label: string, value: string, type?: string) {
    if (type === 'lookup') {
      return `"${label}" is already selected on another submission of this form`;
    }
    return `"${label}" value "${value}" is already used on this form`;
  }

  private async assertUniqueAnswers(
    orgId: string,
    formId: string,
    fields: OpsFieldDefinition[] | undefined,
    payload: Record<string, unknown>,
    excludeSubmissionId?: string,
    exec: DbExecutor = this.db.db,
  ) {
    const sameSlip = duplicateUniqueInPayload(fields, payload);
    if (sameSlip && sameSlip.type !== 'lookup') {
      throw new BadRequestException(
        this.uniqueConflictMessage(
          sameSlip.label,
          sameSlip.value,
          sameSlip.type,
        ),
      );
    }
    const uniqueFields = collectUniqueFieldDefs(fields).filter(
      (field) => field.type !== 'lookup',
    );
    if (!uniqueFields.length) return;

    for (const field of uniqueFields) {
      const values = [
        ...new Set(valuesForUniqueField(payload, field.key, field.uniqueMode)),
      ];
      for (const value of values) {
        const pattern = uniqueKeyRegex(field.key, field.uniqueMode);
        const clauses = [
          eq(opsFormSubmissions.formId, formId),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
          sql`exists (
            select 1
            from jsonb_each(${opsFormSubmissions.payload}) as kv
            where kv.key ~ ${pattern}
              and lower(btrim(
                case
                  when jsonb_typeof(kv.value) = 'object'
                    then coalesce(kv.value->>'submissionId', '')
                  else kv.value #>> '{}'
                end
              )) = ${value}
          )`,
        ];
        if (excludeSubmissionId) {
          clauses.push(ne(opsFormSubmissions.id, excludeSubmissionId));
        }
        const [hit] = await exec
          .select({ id: opsFormSubmissions.id })
          .from(opsFormSubmissions)
          .where(and(...clauses))
          .limit(1);
        if (hit) {
          throw new BadRequestException(
            this.uniqueConflictMessage(
              field.label || field.key,
              value,
              field.type,
            ),
          );
        }
      }
    }
  }

  private async persistSubformRows(
    orgId: string,
    userId: string,
    parentFormId: string,
    fields: OpsFieldDefinition[],
    incoming: Record<string, unknown>,
    cleaned: Record<string, unknown>,
    settings: Record<string, unknown>,
    exec: DbExecutor = this.db.db,
    /** On edit: the parent's saved answers, so rows change only where the editor changed them. */
    previous?: Record<string, unknown>,
  ): Promise<SubformRowsResult> {
    const patch: Record<string, unknown> = {};
    const ids: string[] = [];
    const createdIds: SubformRowsResult['created'] = [];
    const changed: SubformRowsResult['changed'] = [];
    const removed: SubformRowsResult['removed'] = [];
    const targets: OpsFieldDefinition[] = [];
    walkSubformFields(fields, (field) => targets.push(field));
    if (!targets.length)
      return { patch, ids, created: createdIds, changed, removed };

    const baseOpts = this.operations.payloadValidationOpts(settings);
    // Row formulas see the parent's saved answers as {parent.*} (e.g. a row's share of a total).
    const opts = baseOpts.formula
      ? {
          ...baseOpts,
          unitCatalog: await this.operations.formulaUnitCatalog(orgId),
          parent: cleaned,
          parentFields: fields,
        }
      : baseOpts;
    for (const field of targets) {
      const refId = field.referenceFormId?.trim();
      if (!refId) {
        throw new BadRequestException(
          `Subform "${field.label}" must pick another form`,
        );
      }
      if (refId === parentFormId) {
        throw new BadRequestException(
          'A form cannot embed itself as a subform',
        );
      }
      const child = await this.getForm(orgId, refId);
      if (child.status !== 'published') {
        throw new BadRequestException(
          `Referenced form "${child.name}" is not published`,
        );
      }
      let nested = false;
      walkSubformFields(child.fields, () => {
        nested = true;
      });
      if (nested) {
        throw new BadRequestException(
          `"${child.name}" cannot be used as a subform because it embeds another form`,
        );
      }
      // Serializes this child form's unique-answer check with its own insert/update,
      // same as the parent-form lock in submitForm/updateSubmission.
      await exec.execute(
        sql`select pg_advisory_xact_lock(${OPS_FORM_UNIQUE_LOCK_NS}, hashtext(${child.id}::text))`,
      );

      const prevRows = previous ? storedSubformRows(previous[field.key]) : [];
      if (previous && !(field.key in incoming)) {
        // An edit that does not send this list leaves its rows as they are.
        if (field.key in previous) patch[field.key] = previous[field.key];
        ids.push(...prevRows.map((r) => r.submissionId));
        continue;
      }

      const cap = field.repeatMax ?? 50;
      let rows = extractSubformRows(incoming[field.key]);
      const rowId = (r: Record<string, unknown>) =>
        typeof r.submissionId === 'string' ? r.submissionId.trim() : '';
      // On edit, a row sent by id alone stays exactly as it is.
      const idOnly = new Set(
        previous
          ? rows
              .filter((r) => !subformRowHasAnswers(r))
              .map(rowId)
              .filter(Boolean)
          : [],
      );
      if (field.repeatFromField) {
        const n = Math.min(
          Math.max(
            Number(
              cleaned[field.repeatFromField] ?? incoming[field.repeatFromField],
            ) || 0,
            0,
          ),
          cap,
        );
        rows = rows.slice(0, n);
      } else {
        rows = rows.slice(0, cap);
      }
      rows = applyPushToSubformRows(
        fields,
        { ...incoming, ...cleaned },
        field.key,
        rows,
      );
      rows = rows.filter(
        (r) => subformRowHasAnswers(r) || idOnly.has(rowId(r)),
      );
      if (field.required && rows.length === 0) {
        const noun = field.repeatItemLabel?.trim() || 'entry';
        throw new BadRequestException(
          `"${field.label}" needs at least one ${noun}`,
        );
      }

      const stored: Array<{
        submissionId: string;
        payload: Record<string, unknown>;
      }> = [];
      for (const row of rows) {
        const existingId = rowId(row);
        let current:
          { id: string; payload: Record<string, unknown> | null } | undefined;
        if (existingId) {
          [current] = await exec
            .select({
              id: opsFormSubmissions.id,
              payload: opsFormSubmissions.payload,
            })
            .from(opsFormSubmissions)
            .where(
              and(
                eq(opsFormSubmissions.id, existingId),
                eq(opsFormSubmissions.formId, child.id),
                eq(opsFormSubmissions.organizationId, orgId),
                isNull(opsFormSubmissions.deletedAt),
              ),
            )
            .limit(1);
        }
        if (idOnly.has(existingId)) {
          // Kept as it is; an id that no longer points at a live row is dropped.
          if (current) {
            ids.push(current.id);
            stored.push({
              submissionId: current.id,
              payload: current.payload ?? {},
            });
          }
          continue;
        }
        const answers = { ...row };
        delete answers.submissionId;
        let childClean = this.operations.validatePayload(
          child.fields,
          answers,
          'next_assignee_',
          orgId,
          opts,
        );
        if (current && previous) {
          // The row may have been edited on its own form since: keep those answers and
          // apply only what this edit changed in the row.
          const before = prevRows.find(
            (r) => r.submissionId === current.id,
          )?.payload;
          const merged = mergeEditedAnswers(
            current.payload ?? {},
            before,
            childClean,
          );
          childClean = this.operations.validatePayload(
            child.fields,
            merged,
            'next_assignee_',
            orgId,
            opts,
          );
        }
        await this.assertUniqueAnswers(
          orgId,
          child.id,
          child.fields,
          childClean,
          existingId || undefined,
          exec,
        );
        for (const prev of stored) {
          const clash = uniqueClashAcrossPayloads(
            child.fields,
            prev.payload,
            childClean,
          );
          if (clash) {
            throw new BadRequestException(
              this.uniqueConflictMessage(clash.label, clash.value, clash.type),
            );
          }
        }
        let submissionId = current?.id ?? '';
        if (current) {
          const diff = payloadFieldDiff(current.payload ?? {}, childClean);
          if (diff.fieldsChanged.length) {
            await this.saveVersion(
              exec,
              orgId,
              child.id,
              current.id,
              userId,
              diff.fieldsChanged,
            );
            await exec
              .update(opsFormSubmissions)
              .set({
                payload: childClean,
                updatedAt: new Date(),
                updatedBy: userId,
              })
              .where(eq(opsFormSubmissions.id, current.id));
            changed.push({
              formId: child.id,
              submissionId: current.id,
              previousPayload: current.payload ?? {},
            });
          }
        }
        if (!submissionId) {
          const [created] = await exec
            .insert(opsFormSubmissions)
            .values({
              organizationId: orgId,
              formId: child.id,
              formSnapshot: child.fields,
              payload: childClean,
              submittedBy: userId,
            })
            .returning({ id: opsFormSubmissions.id });
          submissionId = created.id;
          if (previous) createdIds.push({ formId: child.id, submissionId });
        }
        ids.push(submissionId);
        stored.push({ submissionId, payload: childClean });
      }
      // On edit, rows taken out of the list leave with it, unless their work has begun.
      // (Rows cut off by the row count or cap count as taken out too.)
      for (const gone of prevRows) {
        if (stored.some((r) => r.submissionId === gone.submissionId)) continue;
        const [live] = await exec
          .select({
            id: opsFormSubmissions.id,
            payload: opsFormSubmissions.payload,
            createdAt: opsFormSubmissions.createdAt,
            submittedBy: opsFormSubmissions.submittedBy,
          })
          .from(opsFormSubmissions)
          .where(
            and(
              eq(opsFormSubmissions.id, gone.submissionId),
              eq(opsFormSubmissions.formId, child.id),
              eq(opsFormSubmissions.organizationId, orgId),
              isNull(opsFormSubmissions.deletedAt),
            ),
          )
          .limit(1);
        // Already removed on its own form: nothing left to take out.
        if (!live) continue;
        if (await subjectWorkStarted(exec, orgId, live.id)) {
          const label = subformRowLabel(
            child.fields,
            live.payload ?? gone.payload,
          );
          throw new BadRequestException(
            `Work on "${label}" has already started, so it cannot be removed from "${field.label}"`,
          );
        }
        await exec
          .update(opsFormSubmissions)
          .set({
            deletedAt: new Date(),
            updatedAt: new Date(),
            updatedBy: userId,
          })
          .where(eq(opsFormSubmissions.id, live.id));
        await this.logEvent(
          orgId,
          child.id,
          'submission_removed',
          userId,
          {
            formName: child.name,
            submissionId: live.id,
            submittedAt: live.createdAt,
            submittedBy: live.submittedBy,
            payload: live.payload,
            removedWithParent: parentFormId,
          },
          exec,
        );
        removed.push({ formId: child.id, submissionId: live.id });
      }
      patch[field.key] = stored;
    }
    return { patch, ids, created: createdIds, changed, removed };
  }

  private async completeFillSession(
    orgId: string,
    sessionId: string,
    submissionId: string,
  ) {
    await this.db.db
      .update(opsFormFillSessions)
      .set({ submittedAt: new Date(), submissionId })
      .where(
        and(
          eq(opsFormFillSessions.id, sessionId),
          eq(opsFormFillSessions.organizationId, orgId),
        ),
      );
  }
}
