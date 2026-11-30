import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { mcpGivenTaskSql } from './utils/mcp-given.util.js';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  ilike,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks, type WorkKind } from '../../core/database/schema/tasks.js';
import { cleanFormPrefill, orgFormIds } from './utils/worker-form.util.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  taskEvents,
  type TaskEngineLanguage,
  type TaskEngineSettings,
} from '../../core/database/schema/task_engine.js';
import {
  loadOrgTimezone,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import {
  TaskEngineNotifierService,
  type WhatsAppOutcome,
} from './task-engine-notifier.service.js';
import { TaskEngineLanguageService } from './task-engine-language.service.js';
import { TeError, joinLinesIn, lateLabelIn, tr } from './i18n/translate.js';
import { canAccess } from './utils/access.util.js';
import { taskInScope, type GroupScope } from './utils/group-scope.util.js';
import { hoursLate } from './utils/sla.util.js';
import {
  delegationColour,
  delegationTally,
  overdueByDoer,
} from './utils/delegation.util.js';
import { readDelegationFlow } from './utils/delegation-flow.util.js';
import {
  readNotRequired,
  isNotRequiredOpen,
} from './utils/not-required.util.js';
import { languageLocale } from '../../shared/i18n/app-languages.js';
import { groupTaskLines } from './utils/group-task-alert.util.js';

export const DELEGATION_TASK_TYPE = 'delegation';
const OPEN = ['todo', 'in_progress', 'blocked'] as const;
const PROOF_TYPES = ['none', 'photo', 'number'] as const;
const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
type Priority = (typeof PRIORITIES)[number];
const MAX_ATTACHMENTS = 5;
/** Kinds the PC follows up on the board (sales leads have their own pages). */
const FOLLOW_UP_KINDS: WorkKind[] = [
  'fms',
  'checklist',
  'delegation',
  'material',
];
const MAX_TASKS = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Tasks listed in one overdue reminder; the rest are "…and N more". */
const REMIND_LINES = 10;

export interface DelegationListQuery {
  doerUserId?: string;
  givenByUserId?: string;
  /** open | done | all (default all) */
  status?: string;
  /** Done work only: on_time (done by its date, or no date) | late. */
  timing?: string;
  colour?: string;
  /** Which date from / to look at: given (default) | done | due. */
  dateField?: string;
  /** YYYY-MM-DD, in the org's time zone, both days included. */
  from?: string;
  to?: string;
  /** Group filter (G3) — set by the caller from ?groupId=, never from the body. */
  scope?: GroupScope | null;
  q?: string;
  /** waiting: Done waiting for a check or more time asked (giver side). */
  needs?: string;
  limit?: number;
}

export interface DelegationPatch {
  title?: string;
  description?: string | null;
  assigneeUserId?: string;
  proofType?: string;
  priority?: string;
  /** Owner groups (G3); the caller has checked they are the org's. */
  groupIds?: string[];
  whatsapp?: boolean;
  /** Done = fill this form (null takes it off). */
  formId?: string | null;
  formPrefill?: Record<string, unknown> | null;
}

export interface DelegationDraft {
  title?: string;
  description?: string | null;
  assigneeUserId?: string;
  dueAt?: string | null;
  proofType?: 'none' | 'photo' | 'number';
  priority?: 'low' | 'medium' | 'high' | 'urgent';
  /** Photo / voice / file the giver adds (already uploaded to Ops media). */
  attachments?: DelegationAttachment[];
  /** Owner groups (G3); the caller has checked they are the org's. */
  groupIds?: string[];
  /** Done = fill this Ops Form; its answers open with formPrefill. */
  formId?: string | null;
  formPrefill?: Record<string, unknown> | null;
}

export interface DelegationAttachment {
  storageKey: string;
  kind?: 'photo' | 'voice' | 'file';
  mimeType?: string | null;
  fileName?: string | null;
}

/** Only this org's uploaded Ops media, at most MAX_ATTACHMENTS. */
export function cleanAttachments(
  orgId: string,
  raw: unknown,
): DelegationAttachment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (a): a is Record<string, unknown> =>
        !!a &&
        typeof a === 'object' &&
        typeof (a as Record<string, unknown>).storageKey === 'string' &&
        String((a as Record<string, unknown>).storageKey).includes(orgId),
    )
    .slice(0, MAX_ATTACHMENTS)
    .map((a) => {
      const mime = typeof a.mimeType === 'string' ? a.mimeType : null;
      const kind =
        a.kind === 'photo' || a.kind === 'voice' || a.kind === 'file'
          ? a.kind
          : mime?.startsWith('image/')
            ? 'photo'
            : mime?.startsWith('audio/')
              ? 'voice'
              : 'file';
      return {
        storageKey: String(a.storageKey),
        kind,
        mimeType: mime,
        fileName:
          typeof a.fileName === 'string' ? a.fileName.slice(0, 200) : null,
      };
    });
}

/**
 * Delegation (docs/task-engine-phase2-plan.md S3): "Kaam do" — the owner fills
 * the tasks in (or their own Claude does over MCP) and sends; due-date moves
 * are counted for the colour; and the PC's follow-up board (overdue to call,
 * delegation sheet). No Leadhood AI tokens are spent here.
 */
@Injectable()
export class TaskEngineDelegationService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
    private readonly notifier: TaskEngineNotifierService,
    private readonly language: TaskEngineLanguageService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // -------------------------------------------------------------------------
  // Kaam do
  // -------------------------------------------------------------------------

  /** Send checked tasks: one task each, a bell (and WhatsApp if asked) to the doer. */
  async create(
    orgId: string,
    userId: string,
    role: string,
    body: {
      tasks?: DelegationDraft[];
      whatsapp?: boolean;
      via?: 'app' | 'mcp';
    },
  ) {
    const settings = await this.settingsService.get(orgId);
    this.assertCanDelegate(settings, userId, role);
    return this.insertDelegations(orgId, userId, settings, body?.tasks, {
      whatsapp: !!body?.whatsapp,
      via: body?.via ?? 'app',
    });
  }

  /**
   * An owner button's give_task: the owner who made the button decided who may give
   * this task (its audience), so the presser's own delegate right is not checked.
   */
  async createFromButton(
    orgId: string,
    giverUserId: string,
    tasks: DelegationDraft[],
    opts: { whatsapp?: boolean } = {},
  ) {
    const settings = await this.settingsService.get(orgId);
    return this.insertDelegations(orgId, giverUserId, settings, tasks, {
      whatsapp: !!opts.whatsapp,
      via: 'app',
    });
  }

  /**
   * Group capture (plan S7): tasks read from a WhatsApp group message (group action
   * create_task). The group's allowlist — set by a manager — is the permission, so the
   * giver's role is not checked here. Each task keeps its office category and the group
   * message it came from (dedupe / undo / help slips find it by that).
   */
  async createFromGroup(
    orgId: string,
    giverUserId: string,
    body: {
      tasks: Array<DelegationDraft & { category?: string | null }>;
      whatsapp?: boolean;
      source: {
        groupId: string | null;
        messageId: string;
        senderName?: string | null;
        /** People the group also tells about every task (the manager who gets it done). */
        alsoTellUserIds?: string[];
      };
    },
  ) {
    const settings = await this.settingsService.get(orgId);
    return this.insertDelegations(orgId, giverUserId, settings, body?.tasks, {
      whatsapp: body?.whatsapp !== false,
      via: 'group',
      group: body.source,
    });
  }

  /** Work the owner planned on the calendar (a form to fill, a one-off job), made on its day. */
  async createFromPlan(
    orgId: string,
    giverUserId: string,
    drafts: DelegationDraft[],
  ) {
    const settings = await this.settingsService.get(orgId);
    return this.insertDelegations(orgId, giverUserId, settings, drafts, {
      whatsapp: false,
      via: 'app',
    });
  }

  /**
   * Done with a next follow-up: the same work again on the new date, given by
   * who gave the first one, to the same doer. No bell — the doer just set it.
   */
  async createFollowUp(
    orgId: string,
    giverUserId: string,
    draft: DelegationDraft,
    followUpOf: string,
  ) {
    const settings = await this.settingsService.get(orgId);
    const out = await this.insertDelegations(
      orgId,
      giverUserId,
      settings,
      [draft],
      { whatsapp: false, via: 'app', followUpOf, quiet: true },
    );
    return out.created[0];
  }

  private async insertDelegations(
    orgId: string,
    userId: string,
    settings: TaskEngineSettings,
    rawDrafts:
      Array<DelegationDraft & { category?: string | null }> | undefined,
    opts: {
      whatsapp: boolean;
      via: 'app' | 'mcp' | 'group';
      group?: {
        groupId: string | null;
        messageId: string;
        senderName?: string | null;
        alsoTellUserIds?: string[];
      };
      /** The delegation this one follows up (Done → next date). */
      followUpOf?: string;
      /** Skip the doer's bell. */
      quiet?: boolean;
    },
  ) {
    const body = opts;
    const drafts = Array.isArray(rawDrafts) ? rawDrafts : [];
    if (!drafts.length) throw new TeError('delegation.noTasks');
    if (drafts.length > MAX_TASKS)
      throw new TeError('delegation.tooMany', { n: MAX_TASKS });
    const memberIds = new Set((await this.members(orgId)).map((m) => m.id));
    // People of this org the group also tells (someone who left is skipped).
    const alsoTell = [
      ...new Set(
        (body.group?.alsoTellUserIds ?? []).filter((id) => memberIds.has(id)),
      ),
    ];
    const formOk = await orgFormIds(
      this.db,
      orgId,
      drafts.map((d) => d.formId),
    );
    const now = new Date();
    const clean = drafts.map((d, i) => {
      if (d.formId && !formOk.has(d.formId))
        throw new TeError('delegation.badForm', { n: i + 1 });
      const title = String(d.title ?? '').trim();
      if (!title) throw new TeError('delegation.itemTitle', { n: i + 1 });
      if (!d.assigneeUserId || !memberIds.has(d.assigneeUserId))
        throw new TeError('delegation.itemAssignee', { n: i + 1 });
      let dueAt: Date | null = null;
      if (d.dueAt) {
        dueAt = new Date(d.dueAt);
        if (
          Number.isNaN(dueAt.getTime()) ||
          dueAt.getTime() < now.getTime() - 60 * 60 * 1000
        )
          throw new TeError('delegation.itemDue', { n: i + 1 });
      }
      // Owner's rule: every delegation given here needs a date.
      if (
        !dueAt &&
        settings.delegation.dueRequired &&
        (body.via === 'app' || body.via === 'mcp') &&
        !body.followUpOf
      )
        throw new TeError('delegation.itemNeedsDate', { n: i + 1 });
      const proofType = d.proofType ?? 'none';
      if (!(PROOF_TYPES as readonly string[]).includes(proofType))
        throw new TeError('delegation.itemProof', { n: i + 1 });
      const priority = (d.priority ?? 'medium') as Priority;
      if (!(PRIORITIES as readonly string[]).includes(priority))
        throw new TeError('delegation.badPriority');
      const category =
        typeof d.category === 'string' && d.category.trim()
          ? d.category.trim().slice(0, 64)
          : 'delegation';
      return {
        title: title.slice(0, 255),
        description: d.description
          ? String(d.description).trim().slice(0, 2000)
          : null,
        assigneeUserId: d.assigneeUserId,
        dueAt,
        proofType,
        priority,
        attachments: cleanAttachments(orgId, d.attachments),
        category,
        groupIds: Array.isArray(d.groupIds)
          ? [...new Set(d.groupIds.filter((x) => typeof x === 'string'))]
          : [],
        formId: d.formId || null,
        formPrefill: d.formId ? cleanFormPrefill(d.formPrefill) : null,
      };
    });

    const rows = await this.db.transaction(async (tx) => {
      const made = await tx
        .insert(tasks)
        .values(
          clean.map((c) => ({
            organizationId: orgId,
            title: c.title,
            description: c.description,
            status: 'todo' as const,
            priority: c.priority,
            assignedToId: c.assigneeUserId,
            taskType: DELEGATION_TASK_TYPE,
            source: 'owner_created',
            dueAt: c.dueAt,
            proofType: c.proofType,
            formId: c.formId,
            formPrefill: c.formPrefill,
            metadata: {
              createdById: userId,
              category: c.category,
              via: body.via ?? 'app',
              ...(c.groupIds.length ? { groupIds: c.groupIds } : {}),
              ...(c.attachments.length ? { attachments: c.attachments } : {}),
              ...(body.followUpOf ? { followUpOf: body.followUpOf } : {}),
              ...(body.group
                ? {
                    groupId: body.group.groupId,
                    groupMessageId: body.group.messageId,
                    groupSenderName: body.group.senderName ?? null,
                    ...(alsoTell.length ? { alsoTellUserIds: alsoTell } : {}),
                  }
                : {}),
            },
          })),
        )
        .returning({
          id: tasks.id,
          title: tasks.title,
          assignedToId: tasks.assignedToId,
          dueAt: tasks.dueAt,
        });
      await tx.insert(taskEvents).values(
        made.map((t) => ({
          organizationId: orgId,
          taskId: t.id,
          actorId: userId,
          event: 'created' as const,
          data: { kind: 'delegation', assignedToId: t.assignedToId },
        })),
      );
      return made;
    });

    const timeZone = await loadOrgTimezone(this.db, orgId);
    const giver = (await this.names([userId]))[userId] ?? 'Owner';
    if (body.group && body.whatsapp && !body.quiet) {
      await this.tellGroupTask(
        { orgId, settings, timeZone, now },
        rows,
        userId,
        alsoTell,
      );
      return { created: rows.map((r) => ({ id: r.id, title: r.title })) };
    }
    for (const t of body.quiet ? [] : rows) {
      await this.notifier.notify(
        { orgId, settings, timeZone, now },
        [t.assignedToId!],
        {
          title: (lang) => tr(lang, 'notify.newTask'),
          text: (lang) =>
            `${giver}: ${t.title}${t.dueAt ? ` · ${tr(lang, 'common.by', { when: this.whenText(t.dueAt, timeZone, lang) })}` : ''}`,
          channels: body.whatsapp ? ['inapp', 'whatsapp'] : ['inapp'],
          kind: 'new_task',
          taskId: t.id,
        },
      );
    }
    return { created: rows.map((r) => ({ id: r.id, title: r.title })) };
  }

  /**
   * Work given in a create_task group: the doer gets each task on WhatsApp with who gave it, who
   * gets it done and by when; the people the group also tells get one message with all of them.
   * The owner named these people, so the WhatsApp test list does not hold it back.
   */
  private async tellGroupTask(
    ctx: { orgId: string; settings: TaskEngineSettings; timeZone: string; now: Date },
    rows: Array<{ id: string; title: string; assignedToId: string | null; dueAt: Date | null }>,
    giverId: string,
    alsoTell: string[],
  ) {
    const names = await this.names([
      giverId,
      ...alsoTell,
      ...rows.map((r) => r.assignedToId),
    ].filter((x): x is string => !!x));
    const input = (t: (typeof rows)[number], lang: TaskEngineLanguage) => ({
      title: t.title,
      doerName: names[t.assignedToId ?? ''] ?? 'Team',
      giverName: names[giverId] ?? null,
      alsoTellNames: alsoTell
        .filter((id) => id !== t.assignedToId)
        .map((id) => names[id] ?? 'Team'),
      dueText: t.dueAt ? this.whenText(t.dueAt, ctx.timeZone, lang) : null,
    });
    for (const t of rows) {
      if (!t.assignedToId) continue;
      await this.notifier.notify(
        ctx,
        [t.assignedToId],
        {
          title: (lang) => tr(lang, 'notify.newTask'),
          text: (lang) => groupTaskLines(lang, input(t, lang)).join('\n'),
          channels: ['inapp', 'whatsapp'],
          kind: 'new_task',
          taskId: t.id,
        },
        { skipTestMode: true },
      );
    }
    // The doer of a task is not told twice; the giver already knows.
    for (const watcher of alsoTell.filter((id) => id !== giverId)) {
      const theirs = rows.filter((t) => t.assignedToId !== watcher);
      if (!theirs.length) continue;
      await this.notifier.notify(
        ctx,
        [watcher],
        {
          title: (lang) => tr(lang, 'groupTask.teamTitle'),
          text: (lang) =>
            theirs
              .map((t) => groupTaskLines(lang, input(t, lang)).join('\n'))
              .join('\n\n'),
          channels: ['inapp', 'whatsapp'],
          kind: 'new_task_team',
          taskId: theirs.length === 1 ? theirs[0].id : null,
        },
        { skipTestMode: true },
      );
    }
  }

  // -------------------------------------------------------------------------
  // Due date moves (the colour)
  // -------------------------------------------------------------------------

  /** Who gave it, the PC, or a manager may move a due date; each move is counted. */
  async changeDue(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: { dueAt?: string; note?: string },
    /** allowed: the caller already checked this person may (a chain's "new date" decider). */
    opts: { allowed?: boolean } = {},
  ) {
    // The task's own settings: a chain's PC may move its steps' dates.
    const { settings } = await this.settingsService.settingsForTask(orgId, taskId);
    const [task] = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.id, taskId),
          eq(tasks.organizationId, orgId),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (!task) throw new TeError('task.notFound', {}, 'notFound');
    const giver = task.metadata?.createdById;
    if (
      !opts.allowed &&
      !canAccess(settings.access, 'delegate', {
        userId,
        role,
        pcUserIds: settings.roles.pcUserIds,
      }) &&
      giver !== userId
    )
      throw new TeError('delegation.dueNotAllowed', {}, 'forbidden');
    if (!(OPEN as readonly string[]).includes(task.status))
      throw new TeError('task.closed');
    const next = new Date(String(body?.dueAt ?? ''));
    if (Number.isNaN(next.getTime())) throw new TeError('delegation.pickDate');
    if (next.getTime() < Date.now() - 60 * 60 * 1000)
      throw new TeError('delegation.dateInPast');
    if (task.dueAt && task.dueAt.getTime() === next.getTime())
      throw new TeError('delegation.sameDate');
    const note = String(body?.note ?? '')
      .trim()
      .slice(0, 500);

    const [saved] = await this.db
      .update(tasks)
      .set({
        originalDueAt: task.originalDueAt ?? task.dueAt,
        dueAt: next,
        dueChangeCount: sql`${tasks.dueChangeCount} + 1`,
        // A new promise starts the late ladder again.
        escalationLevel: 0,
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, task.id))
      .returning();
    await this.db.insert(taskEvents).values({
      organizationId: orgId,
      taskId: task.id,
      instanceId: task.processInstanceId,
      actorId: userId,
      event: 'due_changed',
      note: note || null,
      data: {
        from: task.dueAt?.toISOString() ?? null,
        to: next.toISOString(),
        count: saved.dueChangeCount,
      },
    });
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const people = task.candidateUserIds?.length
      ? task.candidateUserIds
      : task.assignedToId
        ? [task.assignedToId]
        : [];
    await this.notifier.notify({ orgId, settings, timeZone }, people, {
      title: (lang) => tr(lang, 'delegation.newDateTitle'),
      text: (lang) =>
        `${task.title}: ${tr(lang, 'delegation.nowBy', { when: this.whenText(next, timeZone, lang) })}${note ? ` — ${note}` : ''}`,
      channels: ['inapp'],
      kind: 'due_changed',
      taskId: task.id,
    });
    return {
      ok: true,
      dueAt: next,
      dueChangeCount: saved.dueChangeCount,
      colour: delegationColour(
        {
          status: saved.status,
          dueAt: next,
          completedAt: saved.completedAt,
          dueChangeCount: saved.dueChangeCount,
        },
        settings.delegation,
        new Date(),
      ),
    };
  }

  // -------------------------------------------------------------------------
  // PC follow-up board (screen 5)
  // -------------------------------------------------------------------------

  async followUp(
    orgId: string,
    userId: string,
    role: string,
    now = new Date(),
    scope: GroupScope | null = null,
  ) {
    const inGroup = scope ? taskInScope(scope) : undefined;
    const settings = await this.settingsService.get(orgId);
    if (
      !canAccess(settings.access, 'followUp', {
        userId,
        role,
        pcUserIds: settings.roles.pcUserIds,
      })
    )
      throw new TeError('delegation.boardNotAllowed', {}, 'forbidden');
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const lang = await this.language.forUser(orgId, userId);

    const overdue = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          inArray(tasks.workKind, FOLLOW_UP_KINDS),
          lt(tasks.dueAt, now),
          inGroup,
        ),
      )
      .orderBy(asc(tasks.dueAt))
      .limit(100);
    const delegations = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          isNull(tasks.deletedAt),
          eq(tasks.workKind, 'delegation'),
          or(
            inArray(tasks.status, [...OPEN]),
            and(
              eq(tasks.status, 'done'),
              gte(tasks.completedAt, new Date(now.getTime() - 7 * DAY_MS)),
            ),
          ),
          inGroup,
        ),
      )
      .orderBy(desc(tasks.createdAt))
      .limit(200);
    const allSlips = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.workKind, 'help_slip'),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
        ),
      )
      .orderBy(asc(tasks.createdAt))
      .limit(200);
    // A help slip is in the group of the task it was raised on.
    let slipRows = allSlips;
    if (scope && allSlips.length) {
      const parentIds = [
        ...new Set(
          allSlips
            .map((t) => (t.metadata as Record<string, unknown>)?.parentTaskId)
            .filter((x): x is string => typeof x === 'string'),
        ),
      ];
      const inside = parentIds.length
        ? new Set(
            (
              await this.db
                .select({ id: tasks.id })
                .from(tasks)
                .where(and(inArray(tasks.id, parentIds), taskInScope(scope)))
            ).map((r) => r.id),
          )
        : new Set<string>();
      slipRows = allSlips.filter((t) => {
        const parent = (t.metadata as Record<string, unknown>)?.parentTaskId;
        return typeof parent === 'string' && inside.has(parent);
      });
    }
    const nrRows = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        assignedToId: tasks.assignedToId,
        metadata: tasks.metadata,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.workKind, 'fms'),
          isNull(tasks.deletedAt),
          sql`${tasks.metadata}->'notRequired'->>'status' IN ('pending', 'escalated')`,
          inGroup,
        ),
      );

    const nrOpen = nrRows
      .map((r) => ({ ...r, nr: readNotRequired(r.metadata) }))
      .filter((r) => isNotRequiredOpen(r.nr));
    const slipSolvers = (t: (typeof slipRows)[number]) =>
      t.candidateUserIds?.length
        ? t.candidateUserIds
        : t.assignedToId
          ? [t.assignedToId]
          : [];
    const people = await this.people([
      ...overdue.map((t) => t.assignedToId),
      ...delegations.map((t) => t.assignedToId),
      ...delegations.map((t) => t.metadata?.createdById as string),
      ...slipRows.flatMap(slipSolvers),
      ...slipRows.map((t) => t.metadata?.raisedBy as string),
      ...nrOpen.map((r) => r.assignedToId),
      ...nrOpen.map((r) => r.nr?.by),
    ]);
    const colourOf = (t: (typeof delegations)[number]) =>
      delegationColour(
        {
          status: t.status,
          dueAt: t.dueAt,
          completedAt: t.completedAt,
          dueChangeCount: t.dueChangeCount,
        },
        settings.delegation,
        now,
      );
    const rank = { red: 0, yellow: 1, green: 2 } as const;
    const sheet = delegations
      .map((t) => {
        const giverId = t.metadata?.createdById as string | undefined;
        return {
          taskId: t.id,
          title: t.title,
          status: t.status,
          colour: colourOf(t),
          dueChangeCount: t.dueChangeCount,
          dueAt: t.dueAt,
          doneAt: t.status === 'done' ? t.completedAt : null,
          doer: t.assignedToId ? (people[t.assignedToId]?.name ?? null) : null,
          doerUserId: t.assignedToId,
          givenBy: giverId ? (people[giverId]?.name ?? null) : null,
        };
      })
      .sort(
        (a, b) =>
          rank[a.colour] - rank[b.colour] ||
          (a.dueAt ? new Date(a.dueAt).getTime() : Infinity) -
            (b.dueAt ? new Date(b.dueAt).getTime() : Infinity),
      );

    return {
      counts: {
        overdue: overdue.length,
        delegationRed: sheet.filter(
          (d) => d.status !== 'done' && d.colour === 'red',
        ).length,
        helpSlipsOpen: slipRows.length,
        notRequiredPending: nrOpen.length,
        blocked: overdue.filter((t) => t.status === 'blocked').length,
      },
      overdue: overdue.map((t) => {
        const person = t.assignedToId ? people[t.assignedToId] : undefined;
        return {
          taskId: t.id,
          kind: t.workKind,
          title: t.title,
          doer:
            person?.name ??
            (t.candidateUserIds?.length ? tr(lang, 'work.everyone') : null),
          doerUserId: t.assignedToId,
          phone: person?.phone ?? null,
          dueAt: t.dueAt,
          lateLabel: lateLabelIn(lang, hoursLate(t.dueAt, now)),
          dueChangeCount: t.dueChangeCount,
          status: t.status,
        };
      }),
      delegations: sheet,
      helpSlips: slipRows.map((t) => {
        const raisedBy = t.metadata?.raisedBy as string | undefined;
        const parentTaskId = t.metadata?.parentTaskId;
        return {
          slipId: t.id,
          taskId: typeof parentTaskId === 'string' ? parentTaskId : null,
          title: t.title.replace(/^Help: /, ''),
          problem:
            (t.metadata?.helpSlip as { problem?: string } | undefined)
              ?.problem ?? t.description,
          raisedBy: raisedBy ? (people[raisedBy]?.name ?? null) : null,
          solvers: slipSolvers(t).map((id) => people[id]?.name ?? '—'),
          raisedAt: t.createdAt,
          waiting: lateLabelIn(lang, hoursLate(t.createdAt, now)),
        };
      }),
      notRequired: nrOpen.map((r) => ({
        taskId: r.id,
        title: r.title,
        doer: r.assignedToId ? (people[r.assignedToId]?.name ?? null) : null,
        reason: r.nr!.reason,
        note: r.nr!.note ?? null,
        askedBy: r.nr!.by ? (people[r.nr!.by]?.name ?? null) : null,
        askedAt: r.nr!.at,
        status: r.nr!.status,
      })),
      timeZone,
    };
  }

  // -------------------------------------------------------------------------
  // Delegation register (done and open, any period)
  // -------------------------------------------------------------------------

  /**
   * Every delegation, done or open, with who gave it, colour and date moves.
   * Owner / manager / PC see all; anyone else only work given by or to them.
   * The tally covers every match; rows are capped by limit.
   */
  async list(
    orgId: string,
    userId: string,
    role: string,
    query: DelegationListQuery = {},
    now = new Date(),
  ) {
    const settings = await this.settingsService.get(orgId);
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const conds: SQL[] = [
      eq(tasks.organizationId, orgId),
      isNull(tasks.deletedAt),
      // MCP-given tasks show here only while the doer waits for more time.
      or(
        eq(tasks.workKind, 'delegation'),
        and(
          mcpGivenTaskSql,
          sql`${tasks.metadata}->'timeAsk'->>'state' = 'pending'`,
        ),
      )!,
    ];
    const givenBy = sql`${tasks.metadata}->>'createdById'`;
    if (
      !canAccess(settings.access, 'followUp', {
        userId,
        role,
        pcUserIds: settings.roles.pcUserIds,
      })
    )
      conds.push(
        or(eq(tasks.assignedToId, userId), sql`${givenBy} = ${userId}`)!,
      );
    if (query.scope) conds.push(taskInScope(query.scope));
    if (query.doerUserId) conds.push(eq(tasks.assignedToId, query.doerUserId));
    if (query.givenByUserId)
      conds.push(sql`${givenBy} = ${query.givenByUserId}`);
    const status = query.status ?? 'all';
    if (status === 'open') conds.push(inArray(tasks.status, [...OPEN]));
    else if (status === 'done') conds.push(eq(tasks.status, 'done'));
    else if (status !== 'all')
      throw new BadRequestException('status: open | done | all');
    if (query.timing === 'late')
      conds.push(
        eq(tasks.status, 'done'),
        sql`${tasks.completedAt} > ${tasks.dueAt}`,
      );
    else if (query.timing === 'on_time')
      conds.push(
        eq(tasks.status, 'done'),
        sql`(${tasks.dueAt} IS NULL OR ${tasks.completedAt} <= ${tasks.dueAt})`,
      );
    else if (query.timing)
      throw new BadRequestException('timing: on_time | late');
    if (query.needs === 'waiting')
      conds.push(
        or(
          sql`${tasks.metadata}->'doneCheck'->>'state' = 'pending'`,
          sql`${tasks.metadata}->'timeAsk'->>'state' = 'pending'`,
        )!,
      );
    const q = query.q?.trim();
    if (q) conds.push(ilike(tasks.title, `%${q.replace(/[%_\\]/g, '\\$&')}%`));
    const dateCol =
      query.dateField === 'done'
        ? tasks.completedAt
        : query.dateField === 'due'
          ? tasks.dueAt
          : tasks.createdAt;
    if (query.from)
      conds.push(gte(dateCol, this.dayStart(query.from, timeZone, 0)));
    if (query.to) conds.push(lt(dateCol, this.dayStart(query.to, timeZone, 1)));

    const found = await this.db
      .select()
      .from(tasks)
      .where(and(...conds))
      .orderBy(desc(tasks.createdAt))
      .limit(2000);
    const colourOf = (t: (typeof found)[number]) =>
      delegationColour(
        {
          status: t.status,
          dueAt: t.dueAt,
          completedAt: t.completedAt,
          dueChangeCount: t.dueChangeCount,
        },
        settings.delegation,
        now,
      );
    let rows = found;
    if (query.colour) {
      if (!['red', 'yellow', 'green'].includes(query.colour))
        throw new BadRequestException('colour: red | yellow | green');
      rows = rows.filter((t) => colourOf(t) === query.colour);
    }
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    const shown = rows.slice(0, limit);
    const people = await this.people([
      ...shown.map((t) => t.assignedToId),
      ...shown.map((t) => t.metadata?.createdById as string),
    ]);
    return {
      tally: delegationTally(
        rows.map((t) => ({
          status: t.status,
          dueAt: t.dueAt,
          completedAt: t.completedAt,
          dueChangeCount: t.dueChangeCount,
        })),
        settings.delegation,
        now,
      ),
      rows: shown.map((t) => {
        const giverId = t.metadata?.createdById as string | undefined;
        const done = t.status === 'done';
        return {
          taskId: t.id,
          title: t.title,
          status: t.status,
          colour: colourOf(t),
          doer: t.assignedToId ? (people[t.assignedToId]?.name ?? null) : null,
          doerUserId: t.assignedToId,
          givenBy: giverId ? (people[giverId]?.name ?? null) : null,
          givenAt: t.createdAt,
          dueAt: t.dueAt,
          firstDueAt: t.originalDueAt ?? t.dueAt,
          dueChangeCount: t.dueChangeCount,
          doneAt: done ? t.completedAt : null,
          doneLate: Boolean(
            done &&
            t.dueAt &&
            t.completedAt &&
            t.completedAt.getTime() > t.dueAt.getTime(),
          ),
          proofType: t.proofType,
          formId: t.formId ?? null,
          priority: t.priority,
          ...(() => {
            const f = readDelegationFlow(t.metadata);
            return {
              remark: f.remark,
              check: f.doneCheck?.state ?? null,
              timeAsk:
                f.timeAsk?.state === 'pending'
                  ? { dueAt: f.timeAsk.dueAt, reason: f.timeAsk.reason }
                  : null,
              lastUpdate: f.lastUpdate
                ? { note: f.lastUpdate.note, at: f.lastUpdate.at }
                : null,
              followUpOf: f.followUpOf,
              nextTaskId: f.nextTaskId,
            };
          })(),
        };
      }),
      more: rows.length > shown.length,
      timeZone,
    };
  }

  // -------------------------------------------------------------------------
  // Remind everyone who is late (one message each)
  // -------------------------------------------------------------------------

  /**
   * One bell + WhatsApp per late doer, listing their overdue work. send=false
   * (default) only shows who would get what and whether WhatsApp reaches them.
   * Owner / manager / PC only. Counts toward the per-person daily WhatsApp cap.
   */
  async remindOverdue(
    orgId: string,
    userId: string,
    role: string,
    body: { userIds?: string[]; send?: boolean } = {},
    now = new Date(),
  ) {
    const settings = await this.settingsService.get(orgId);
    if (
      !canAccess(settings.access, 'followUp', {
        userId,
        role,
        pcUserIds: settings.roles.pcUserIds,
      })
    )
      throw new TeError('delegation.boardNotAllowed', {}, 'forbidden');
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const overdue = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        workKind: tasks.workKind,
        assignedToId: tasks.assignedToId,
        dueAt: tasks.dueAt,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          inArray(tasks.workKind, FOLLOW_UP_KINDS),
          lt(tasks.dueAt, now),
        ),
      )
      .orderBy(asc(tasks.dueAt))
      .limit(1000);
    const only = body.userIds?.length ? new Set(body.userIds) : null;
    const groups = overdueByDoer(overdue).filter(
      (g) => !only || only.has(g.userId),
    );
    const sharedLeftOut = overdue.filter((t) => !t.assignedToId).length;
    const ctx = { orgId, settings, timeZone, now };
    const people = await this.people(groups.map((g) => g.userId));
    const lines = (g: (typeof groups)[number], lang: TaskEngineLanguage) =>
      g.tasks.map(
        (t, i) =>
          `${i + 1}. ${t.title} — ${tr(lang, 'alert.lateBy', { late: lateLabelIn(lang, hoursLate(t.dueAt, now)) })}`,
      );
    const describe = (
      g: (typeof groups)[number],
      whatsapp: WhatsAppOutcome | undefined,
    ) => ({
      userId: g.userId,
      name: people[g.userId]?.name ?? null,
      overdue: g.tasks.length,
      tasks: g.tasks.slice(0, REMIND_LINES).map((t) => ({
        taskId: t.id,
        kind: t.workKind,
        title: t.title,
        late: lateLabelIn(settings.language, hoursLate(t.dueAt, now)),
      })),
      whatsapp: whatsapp ?? 'no_phone',
    });

    if (body.send !== true) {
      const ready = await this.notifier.whatsAppReadiness(
        ctx,
        groups.map((g) => g.userId),
      );
      const list = groups.map((g) => describe(g, ready.get(g.userId)));
      return {
        sent: false,
        people: list,
        whatsappReady: list.filter((p) => p.whatsapp === 'ready').length,
        sharedLeftOut,
      };
    }

    const out = [];
    for (const g of groups) {
      const result = await this.notifier.notify(ctx, [g.userId], {
        title: (lang) => tr(lang, 'remind.title'),
        text: (lang) =>
          [
            tr(lang, 'remind.intro', { n: g.tasks.length }),
            joinLinesIn(lang, lines(g, lang), REMIND_LINES),
            tr(lang, 'remind.outro'),
          ].join('\n'),
        channels: ['inapp', 'whatsapp'],
        kind: 'overdue_reminder',
      });
      out.push(describe(g, result.get(g.userId)));
    }
    return {
      sent: true,
      people: out,
      whatsappQueued: out.filter((p) => p.whatsapp === 'queued').length,
      sharedLeftOut,
    };
  }

  // -------------------------------------------------------------------------
  // Change / cancel a delegation
  // -------------------------------------------------------------------------

  /**
   * Change an open delegation's title, description, doer or proof. The date is
   * not changed here — changeDue counts every move.
   */
  async update(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    patch: DelegationPatch,
  ) {
    const { task, settings } = await this.openDelegation(
      orgId,
      userId,
      role,
      taskId,
    );
    const set: Partial<typeof tasks.$inferInsert> = {};
    const changed: string[] = [];
    if (patch.title !== undefined) {
      const title = String(patch.title).trim().slice(0, 255);
      if (!title) throw new TeError('delegation.emptyTitle');
      if (title !== task.title) {
        set.title = title;
        changed.push('title');
      }
    }
    if (patch.description !== undefined) {
      const description = patch.description
        ? String(patch.description).trim().slice(0, 2000) || null
        : null;
      if (description !== task.description) {
        set.description = description;
        changed.push('description');
      }
    }
    if (
      patch.assigneeUserId !== undefined &&
      patch.assigneeUserId !== task.assignedToId
    ) {
      const memberIds = new Set((await this.members(orgId)).map((m) => m.id));
      if (!memberIds.has(patch.assigneeUserId))
        throw new TeError('delegation.badAssignee');
      set.assignedToId = patch.assigneeUserId;
      changed.push('assignee');
    }
    if (patch.proofType !== undefined && patch.proofType !== task.proofType) {
      if (!(PROOF_TYPES as readonly string[]).includes(patch.proofType))
        throw new TeError('delegation.badProof');
      set.proofType = patch.proofType as (typeof PROOF_TYPES)[number];
      changed.push('proof');
    }
    if (patch.formId !== undefined && patch.formId !== task.formId) {
      if (patch.formId) {
        const ok = await orgFormIds(this.db, orgId, [patch.formId]);
        if (!ok.has(patch.formId)) throw new TeError('delegation.badForm', { n: 1 });
      }
      set.formId = patch.formId || null;
      if (!patch.formId) set.formPrefill = null;
      changed.push('form');
    }
    if (patch.formPrefill !== undefined && (patch.formId ?? task.formId)) {
      set.formPrefill = cleanFormPrefill(patch.formPrefill);
      if (!changed.includes('form')) changed.push('form');
    }
    if (patch.priority !== undefined && patch.priority !== task.priority) {
      if (!(PRIORITIES as readonly string[]).includes(patch.priority))
        throw new TeError('delegation.badPriority');
      set.priority = patch.priority as Priority;
      changed.push('priority');
    }
    if (patch.groupIds !== undefined) {
      const next = [...new Set(patch.groupIds)];
      const meta = (task.metadata as Record<string, unknown>) ?? {};
      const before = Array.isArray(meta.groupIds) ? meta.groupIds : [];
      if (JSON.stringify(next) !== JSON.stringify(before)) {
        set.metadata = { ...meta, groupIds: next };
        changed.push('groups');
      }
    }
    if (!changed.length) throw new TeError('delegation.nothingToChange');

    await this.db
      .update(tasks)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(tasks.id, task.id));
    await this.db.insert(taskEvents).values({
      organizationId: orgId,
      taskId: task.id,
      actorId: userId,
      event: changed.includes('assignee') ? 'reassigned' : 'edited',
      data: {
        changed,
        ...(set.assignedToId
          ? { from: task.assignedToId, to: set.assignedToId }
          : {}),
      },
    });

    const timeZone = await loadOrgTimezone(this.db, orgId);
    const ctx = { orgId, settings, timeZone };
    const title = set.title ?? task.title;
    const channels: ('inapp' | 'whatsapp')[] = patch.whatsapp
      ? ['inapp', 'whatsapp']
      : ['inapp'];
    if (set.assignedToId) {
      const giver = (await this.names([userId]))[userId] ?? 'Owner';
      await this.notifier.notify(ctx, [set.assignedToId], {
        title: (lang) => tr(lang, 'notify.newTask'),
        text: (lang) =>
          `${giver}: ${title}${task.dueAt ? ` · ${tr(lang, 'common.by', { when: this.whenText(task.dueAt, timeZone, lang) })}` : ''}`,
        channels,
        kind: 'new_task',
        taskId: task.id,
      });
      if (task.assignedToId)
        await this.notifier.notify(ctx, [task.assignedToId], {
          title: (lang) => tr(lang, 'notify.taskMovedAway'),
          text: task.title,
          channels: ['inapp'],
          kind: 'task_moved_away',
          taskId: task.id,
        });
    } else if (task.assignedToId) {
      await this.notifier.notify(ctx, [task.assignedToId], {
        title: (lang) => tr(lang, 'notify.taskChanged'),
        text: title,
        channels,
        kind: 'task_changed',
        taskId: task.id,
      });
    }
    return { ok: true, taskId: task.id, changed };
  }

  /** Call off an open delegation: it leaves the doer's list and the score. */
  async cancel(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: { reason?: string } = {},
  ) {
    const { task, settings } = await this.openDelegation(
      orgId,
      userId,
      role,
      taskId,
    );
    const reason = String(body.reason ?? '')
      .trim()
      .slice(0, 500);
    await this.db
      .update(tasks)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(tasks.id, task.id));
    await this.db.insert(taskEvents).values({
      organizationId: orgId,
      taskId: task.id,
      actorId: userId,
      event: 'cancelled',
      note: reason || null,
      data: { status: task.status },
    });
    if (task.assignedToId) {
      const timeZone = await loadOrgTimezone(this.db, orgId);
      await this.notifier.notify(
        { orgId, settings, timeZone },
        [task.assignedToId],
        {
          title: (lang) => tr(lang, 'notify.taskCancelled'),
          text: `${task.title}${reason ? ` — ${reason}` : ''}`,
          channels: ['inapp'],
          kind: 'task_cancelled',
          taskId: task.id,
        },
      );
    }
    return { ok: true, taskId: task.id, title: task.title };
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /** An open delegation the caller may change: who gave it, the PC or a manager. */
  private async openDelegation(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
  ) {
    const settings = await this.settingsService.get(orgId);
    const [task] = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.id, taskId),
          eq(tasks.organizationId, orgId),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (!task) throw new TeError('task.notFound', {}, 'notFound');
    if (task.workKind !== 'delegation')
      throw new TeError('delegation.notDelegation');
    if (
      !canAccess(settings.access, 'delegate', {
        userId,
        role,
        pcUserIds: settings.roles.pcUserIds,
      }) &&
      task.metadata?.createdById !== userId
    )
      throw new TeError('delegation.editNotAllowed', {}, 'forbidden');
    if (!(OPEN as readonly string[]).includes(task.status))
      throw new TeError('task.closed');
    return { task, settings };
  }

  /** Midnight of a YYYY-MM-DD day (plus `addDays`) in the org's time zone. */
  private dayStart(day: string, timeZone: string, addDays: number) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.trim());
    if (!m) throw new BadRequestException('Dates are YYYY-MM-DD');
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + addDays));
    return zonedWallToUtc(
      d.getUTCFullYear(),
      d.getUTCMonth() + 1,
      d.getUTCDate(),
      0,
      0,
      timeZone,
    );
  }

  private assertCanDelegate(
    settings: TaskEngineSettings,
    userId: string,
    role: string,
  ) {
    if (
      !canAccess(settings.access, 'delegate', {
        userId,
        role,
        pcUserIds: settings.roles.pcUserIds,
      })
    )
      throw new TeError('delegation.notAllowed', {}, 'forbidden');
  }

  private async members(orgId: string) {
    return this.db
      .select({ id: users.id, name: users.name })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(eq(organizationMemberships.organizationId, orgId));
  }

  private async names(ids: string[]): Promise<Record<string, string>> {
    const p = await this.people(ids);
    return Object.fromEntries(
      Object.entries(p).map(([id, v]) => [id, v.name ?? 'Team']),
    );
  }

  private async people(
    ids: (string | null | undefined)[],
  ): Promise<Record<string, { name: string | null; phone: string | null }>> {
    const unique = [
      ...new Set(ids.filter((x): x is string => typeof x === 'string' && !!x)),
    ];
    if (!unique.length) return {};
    const rows = await this.db
      .select({ id: users.id, name: users.name, profile: users.profile })
      .from(users)
      .where(inArray(users.id, unique));
    return Object.fromEntries(
      rows.map((u) => {
        const phone = (u.profile as Record<string, unknown> | null)
          ?.whatsappNumber;
        return [
          u.id,
          {
            name: u.name,
            phone:
              typeof phone === 'string' && phone.trim() ? phone.trim() : null,
          },
        ];
      }),
    );
  }

  private whenText(at: Date, timeZone: string, lang: TaskEngineLanguage) {
    return at.toLocaleString(languageLocale(lang), {
      timeZone,
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
}
