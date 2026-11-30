/**
 * Group action create_task (docs/task-engine-phase2-plan.md S7, "Kaam pakdo" from a group).
 *
 * In a group whose action is create_task, every allowlisted member's text or voice note is read
 * once by the AI:
 *  - work for someone → one delegation per job, assigned to the person named (else the group's
 *    default person, else the sender), with an office category (new ones join the org's list),
 *    due date only when said; the doer gets the usual bell + WhatsApp; one reply in the group;
 *    "undo" within 10 minutes cancels them.
 *  - "ye nahi ho raha / approval chahiye" about an open task from this group → a Help Slip on that
 *    task, routed to whoever gave it.
 *  - anything else → nothing.
 * Auto only: the group's mode is ignored here (owner's call, 17 Oct). A message is read once —
 * group_action_runs.message_ids plus a Redis claim stop a re-delivered webhook making a second task.
 */
import { isGroupSilent } from './group-silence.js';
import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { EvolutionApiClient } from '../evolution/providers/evolution-api.client.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { TaskEngineDelegationService } from '../task-engine/task-engine-delegation.service.js';
import { TaskEngineHelpSlipService } from '../task-engine/task-engine-help-slip.service.js';
import { TaskEngineSettingsService } from '../task-engine/task-engine-settings.service.js';
import {
  loadOrgTimezone,
  zonedDateKey,
} from '../../shared/utils/org-timezone.util.js';
import { resolveGroupActionConfig } from '../evolution/utils/group-action.util.js';
import {
  normalizeGroupJid,
  type GroupBotJobPayload,
} from './block-bot.types.js';
import { quotedMessageId } from './group-entry-change.util.js';
import {
  CAPTURE_SCHEMA,
  CAPTURE_SYSTEM_PROMPT,
  cleanCapture,
  createdReplyText,
  unmatchedNamesText,
  isChatter,
  isUndoMessage,
  newCategories,
  openTasksBlock,
  type AiCapture,
  type CaptureMember,
  type CleanCapture,
} from './group-task-capture.util.js';
import { profileHasPhoneTail } from '../../shared/utils/member-phones.util.js';
import { bt } from './group-bot-lang.js';

const UNDO_TTL = 10 * 60;
const CLAIM_TTL = 7 * 24 * 60 * 60;
const OPEN_TASK_DAYS = 30;
const OPEN_TASK_LIMIT = 30;

type UndoEntry = {
  runId: string;
  giverUserId: string;
  giverRole: string;
  taskIds: string[];
};

export type CaptureInput = { senderKey: string; text: string; voice: boolean };

@Injectable()
export class GroupTaskCaptureService {
  private readonly logger = new Logger(GroupTaskCaptureService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly evolution: EvolutionApiClient,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => TaskEngineDelegationService))
    private readonly delegations: TaskEngineDelegationService,
    @Inject(forwardRef(() => TaskEngineHelpSlipService))
    private readonly helpSlips: TaskEngineHelpSlipService,
    @Inject(forwardRef(() => TaskEngineSettingsService))
    private readonly teSettings: TaskEngineSettingsService,
  ) {}

  async handle(job: GroupBotJobPayload, input: CaptureInput): Promise<unknown> {
    const text = input.text.trim();
    if (!text || !job.messageId) return;
    const org = job.organizationId;

    if (isUndoMessage(text)) return this.undo(job, input.senderKey);
    if (isChatter(text)) return;
    // One read per message, even when the webhook comes twice.
    const claimKey = `group-task:claim:${org}:${job.messageId}`;
    if (!(await this.redis.setIfNotExists(claimKey, '1', CLAIM_TTL))) return;

    const runId = randomUUID();
    let groupId: string | null = null;
    let senderName = input.senderKey ? `+91 ${input.senderKey}` : 'Team';
    let read: CleanCapture;
    let raw: AiCapture | null = null;
    let ctx: {
      giver: { id: string; role: string };
      alsoTellUserIds: string[];
      sender: { id: string; name: string; role: string } | null;
      members: CaptureMember[];
      categories: string[];
      timeZone: string;
      quotedTaskIds: string[];
    };

    // Reading the message. Anything failing here made nothing yet: free the claim so a retry of
    // this message reads it again, and tell the sender.
    try {
      groupId = await this.groupIdFor(job);
      const config = await this.groupConfig(groupId);
      const sender = await this.userByPhone(org, input.senderKey);
      if (sender?.name) senderName = sender.name;
      const giver = sender ?? (await this.fallbackGiver(org, job.instanceDbId));
      const [timeZone, settings, members, categories] = await Promise.all([
        this.orgTimeZone(org),
        this.teSettings.get(org),
        this.members(org),
        this.categories(org),
      ]);
      const quoted = quotedMessageId(job.rawMessage);
      const quotedTaskIds = quoted
        ? await this.taskIdsForMessage(org, groupId, quoted)
        : [];
      const open = await this.openGroupTasks(org, groupId);
      const today = zonedDateKey(new Date(), timeZone);
      const weekday = new Intl.DateTimeFormat('en-IN', {
        timeZone,
        weekday: 'long',
      }).format(new Date());

      const prompt = [
        `Today: ${today} (${weekday}), time zone ${timeZone}.`,
        `Sender: ${senderName}${sender ? ` (team id ${sender.id}, role ${sender.role})` : ' (not in the team list)'}.`,
        `Team list (id | name):\n${members.map((m) => `- ${m.id} | ${m.name}`).join('\n')}`,
        `Org task categories: ${categories.length ? categories.join(', ') : '(none yet)'}.`,
        openTasksBlock(open),
        quotedTaskIds.length
          ? `The message replies to the bot's message about task(s): ${quotedTaskIds.join(', ')}.`
          : '',
        config.instructions
          ? `Group notes from the manager: ${config.instructions}`
          : '',
        `Message (${input.voice ? 'voice-note transcript' : 'text'}): ${JSON.stringify(text.slice(0, 4000))}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      raw = await this.aiCore.generateStructured<AiCapture>(
        org,
        'group_task_capture',
        prompt,
        CAPTURE_SCHEMA,
        CAPTURE_SYSTEM_PROMPT,
        'high',
      );
      read = cleanCapture(raw, {
        members,
        defaultAssigneeUserId: config.defaultAssigneeUserId,
        senderUserId: sender?.id ?? null,
        categories,
        openTaskIds: [...new Set([...open.map((t) => t.id), ...quotedTaskIds])],
        defaultTime: settings.delegation?.defaultTime || '18:00',
        timeZone,
      });
      ctx = {
        giver,
        alsoTellUserIds: config.alsoTellUserIds,
        sender,
        members,
        categories,
        timeZone,
        quotedTaskIds,
      };
    } catch (err: any) {
      return this.failBeforeCreate(
        job,
        claimKey,
        runId,
        groupId,
        senderName,
        input,
        err,
      );
    }

    if (read.kind === 'none') {
      await this.logRun(runId, job, groupId, senderName, input, 'ignored', {
        reading: raw ?? null,
      });
      return;
    }

    if (read.kind === 'blocker') {
      const taskId =
        read.taskId ??
        (ctx.quotedTaskIds.length === 1 ? ctx.quotedTaskIds[0] : null);
      if (!taskId) {
        await this.logRun(runId, job, groupId, senderName, input, 'ignored', {
          reading: raw ?? null,
          note: 'blocker without a task',
        });
        return this.reply(
          job,
          bt('gb.task.whichTask'),
          true,
        );
      }
      return this.raiseSlip(
        job,
        groupId,
        runId,
        senderName,
        input,
        ctx.sender,
        taskId,
        read,
      );
    }

    const unmatchedNote = unmatchedNamesText(read.unmatchedNames);
    if (!read.tasks.length) {
      await this.logRun(runId, job, groupId, senderName, input, 'ignored', {
        reading: raw ?? null,
        unmatchedNames: read.unmatchedNames,
      });
      return this.reply(job, unmatchedNote, true);
    }

    // New tasks.
    let taskIds: string[];
    try {
      const res = await this.delegations.createFromGroup(org, ctx.giver.id, {
        tasks: read.tasks.map((t) => ({
          title: t.title,
          description: t.description,
          assigneeUserId: t.assigneeUserId,
          dueAt: t.dueAt ? t.dueAt.toISOString() : null,
          category: t.category,
        })),
        whatsapp: true,
        source: {
          groupId,
          messageId: job.messageId,
          senderName,
          alsoTellUserIds: ctx.alsoTellUserIds,
        },
      });
      taskIds = res.created.map((c) => c.id);
    } catch (err: any) {
      return this.failBeforeCreate(
        job,
        claimKey,
        runId,
        groupId,
        senderName,
        input,
        err,
      );
    }

    // The tasks exist from here on. Nothing below may say "nahi bana" or free the claim — a resend
    // would make them twice. Failures are only logged.
    const added = newCategories(read.tasks, ctx.categories);
    if (added.length) {
      try {
        await this.addCategories(org, added);
      } catch (err: any) {
        this.logger.warn(
          `group task categories not added: ${err?.message || err}`,
        );
      }
    }
    const names = new Map(ctx.members.map((m) => [m.id, m.name]));
    const replyText = [
      createdReplyText(
        read.tasks.map((t) => ({
          title: t.title,
          assigneeName: names.get(t.assigneeUserId) ?? 'Team',
          category: t.category,
          dueAt: t.dueAt,
        })),
        ctx.timeZone,
        UNDO_TTL / 60,
      ),
      unmatchedNote,
    ]
      .filter(Boolean)
      .join('\n');
    const botMessageId = await this.reply(job, replyText, true);
    try {
      await this.redis.set(
        this.undoKey(org, job.groupJid, input.senderKey),
        JSON.stringify({
          runId,
          giverUserId: ctx.giver.id,
          giverRole: ctx.giver.role,
          taskIds,
        } satisfies UndoEntry),
        UNDO_TTL,
      );
    } catch (err: any) {
      this.logger.warn(`group task undo not saved: ${err?.message || err}`);
    }
    await this.logRun(runId, job, groupId, senderName, input, 'saved', {
      taskIds,
      botMessageIds: botMessageId ? [botMessageId] : [],
      categoriesAdded: added,
      unmatchedNames: read.unmatchedNames,
      reading: raw ?? null,
    });
  }

  /** Nothing was made: free the claim (a retry reads the message again) and tell the sender. */
  private async failBeforeCreate(
    job: GroupBotJobPayload,
    claimKey: string,
    runId: string,
    groupId: string | null,
    senderName: string,
    input: CaptureInput,
    err: any,
  ) {
    this.logger.warn(`group task capture failed: ${err?.message || err}`);
    await this.redis.del(claimKey).catch(() => undefined);
    await this.logRun(runId, job, groupId, senderName, input, 'failed', {
      error: String(err?.message || err).slice(0, 500),
    });
    return this.reply(
      job,
      bt('gb.task.failed'),
      true,
    );
  }

  // ── Help slip ────────────────────────────────────────────────────────────────────────────────

  private async raiseSlip(
    job: GroupBotJobPayload,
    groupId: string | null,
    runId: string,
    senderName: string,
    input: CaptureInput,
    sender: { id: string; name: string; role: string } | null,
    taskId: string,
    read: { problem: string; needsApproval: boolean; solutions: string[] },
  ) {
    const org = job.organizationId;
    const task = await this.taskRow(org, taskId);
    if (!task) return;
    // The doer is usually the one writing; anyone else on the allowlist is raising it for them.
    const raiserId = sender?.id ?? task.assignedToId;
    const raiserRole = sender?.role ?? 'agent';
    if (!raiserId) return;
    let alreadyOpen = false;
    const problem =
      `${read.needsApproval ? 'Approval chahiye: ' : ''}${read.problem}`.slice(
        0,
        1000,
      );
    const base = { problem, routeToUserId: task.createdById ?? null };
    let res: { helpSlipId: string } | null = null;
    let error = '';
    for (const attempt of [
      { ...base, solutions: read.solutions },
      { ...base, solutions: [], noIdea: true },
    ]) {
      try {
        res = await this.helpSlips.raise(
          org,
          raiserId,
          raiserRole,
          taskId,
          attempt,
        );
        break;
      } catch (err: any) {
        error = String(err?.key || err?.message || err);
        // Only a missing-solutions refusal is worth the "Pata nahi" retry.
        if (err?.key === 'helpSlip.alreadyOpen') {
          alreadyOpen = true;
          break;
        }
        if (
          !/^helpSlip\.(oneSolution|nSolutions)$/.test(String(err?.key || ''))
        )
          break;
      }
    }
    if (!res) {
      await this.logRun(runId, job, groupId, senderName, input, 'failed', {
        taskId,
        error: error.slice(0, 500),
      });
      return this.reply(
        job,
        alreadyOpen
          ? bt('gb.task.slipOpen', { title: task.title })
          : bt('gb.task.slipFailed'),
        true,
      );
    }
    await this.logRun(runId, job, groupId, senderName, input, 'saved', {
      helpSlipId: res.helpSlipId,
      taskId,
    });
    return this.reply(
      job,
      bt('gb.task.slipMade', { title: task.title, to: task.createdByName ? ` → ${task.createdByName}` : '' }),
      true,
    );
  }

  // ── Undo ─────────────────────────────────────────────────────────────────────────────────────

  private async undo(job: GroupBotJobPayload, senderKey: string) {
    const key = this.undoKey(job.organizationId, job.groupJid, senderKey);
    const raw = await this.redis.get(key);
    if (!raw) return;
    let entry: UndoEntry | null = null;
    try {
      entry = JSON.parse(raw) as UndoEntry;
    } catch {
      entry = null;
    }
    if (!entry?.taskIds?.length) return;
    let removed = 0;
    for (const id of entry.taskIds) {
      try {
        await this.delegations.cancel(
          job.organizationId,
          entry.giverUserId,
          entry.giverRole,
          id,
          { reason: 'Undo in group' },
        );
        removed++;
      } catch (err: any) {
        this.logger.warn(
          `group task undo ${id} failed: ${err?.message || err}`,
        );
      }
    }
    await this.redis.del(key);
    await this.db.db
      .execute(
        sql`UPDATE group_action_runs SET status = 'undone', updated_at = now() WHERE id = ${entry.runId}`,
      )
      .catch(() => undefined);
    return this.reply(
      job,
      removed ? bt('gb.task.undone', { n: removed }) : bt('gb.task.undoFailed'),
      true,
    );
  }

  // ── Data ─────────────────────────────────────────────────────────────────────────────────────

  private async members(org: string): Promise<CaptureMember[]> {
    const rows = (await this.db.db.execute(sql`
      SELECT u.id, u.name FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = ${org} AND coalesce(u.name, '') <> ''
        AND u.deleted_at IS NULL AND u.status = 'active'
      ORDER BY u.name`)) as unknown as CaptureMember[];
    return rows;
  }

  private async categories(org: string): Promise<string[]> {
    const [row] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, org))
      .limit(1);
    const list = (row?.settings as any)?.taskCategoryCatalog;
    return Array.isArray(list)
      ? list.filter(
          (c: unknown): c is string => typeof c === 'string' && !!c.trim(),
        )
      : [];
  }

  /**
   * New (seed) categories join the org's list (Tasks → Office filter shows them). Appended in one
   * statement, skipping any already there, so an edit made meanwhile in the app is not overwritten.
   */
  private async addCategories(org: string, added: string[]) {
    await this.db.db.execute(sql`
      UPDATE organizations
      SET settings = jsonb_set(
            coalesce(settings, '{}'::jsonb),
            '{taskCategoryCatalog}',
            (CASE WHEN jsonb_typeof(settings->'taskCategoryCatalog') = 'array'
                  THEN settings->'taskCategoryCatalog' ELSE '[]'::jsonb END)
              || coalesce((
                SELECT jsonb_agg(c) FROM jsonb_array_elements_text(${JSON.stringify(added)}::jsonb) AS c
                WHERE NOT EXISTS (
                  SELECT 1 FROM jsonb_array_elements_text(
                    CASE WHEN jsonb_typeof(settings->'taskCategoryCatalog') = 'array'
                         THEN settings->'taskCategoryCatalog' ELSE '[]'::jsonb END) AS e
                  WHERE lower(e) = lower(c))
              ), '[]'::jsonb),
            true),
          updated_at = now()
      WHERE id = ${org}`);
  }

  private async openGroupTasks(org: string, groupId: string | null) {
    if (!groupId) return [];
    return (await this.db.db.execute(sql`
      SELECT t.id, t.title, u.name AS "assigneeName", t.created_at AS "createdAt"
      FROM tasks t LEFT JOIN users u ON u.id = t.assigned_to_id
      WHERE t.organization_id = ${org} AND t.deleted_at IS NULL
        AND t.status IN ('todo', 'in_progress')
        AND t.metadata->>'groupId' = ${groupId}
        AND t.created_at > now() - make_interval(days => ${OPEN_TASK_DAYS})
      ORDER BY t.created_at DESC LIMIT ${OPEN_TASK_LIMIT}`)) as unknown as Array<{
      id: string;
      title: string;
      assigneeName: string | null;
      createdAt: Date;
    }>;
  }

  /** Tasks made from (or announced in) a group message — the sender's message or the bot's reply. */
  private async taskIdsForMessage(
    org: string,
    groupId: string | null,
    messageId: string,
  ): Promise<string[]> {
    if (!groupId) return [];
    const rows = (await this.db.db.execute(sql`
      SELECT result FROM group_action_runs
      WHERE organization_id = ${org} AND group_id = ${groupId} AND action_type = 'create_task'
        AND (message_ids @> ${JSON.stringify([messageId])}::jsonb OR result->'botMessageIds' @> ${JSON.stringify([messageId])}::jsonb)
      ORDER BY created_at DESC LIMIT 1`)) as unknown as Array<{
      result: { taskIds?: string[] } | null;
    }>;
    return Array.isArray(rows[0]?.result?.taskIds)
      ? rows[0].result.taskIds
      : [];
  }

  private async taskRow(org: string, taskId: string) {
    const rows = (await this.db.db.execute(sql`
      SELECT t.id, t.title, t.assigned_to_id AS "assignedToId",
        t.metadata->>'createdById' AS "createdById", g.name AS "createdByName"
      FROM tasks t LEFT JOIN users g ON g.id::text = t.metadata->>'createdById'
      WHERE t.id = ${taskId} AND t.organization_id = ${org} AND t.deleted_at IS NULL LIMIT 1`)) as unknown as Array<{
      id: string;
      title: string;
      assignedToId: string | null;
      createdById: string | null;
      createdByName: string | null;
    }>;
    return rows[0] ?? null;
  }

  private async userByPhone(
    org: string,
    phone: string,
  ): Promise<{ id: string; name: string; role: string } | null> {
    if (!phone || !/^\d{10}$/.test(phone)) return null;
    const rows = (await this.db.db.execute(sql`
      SELECT u.id, u.name, m.role FROM organization_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = ${org} AND u.deleted_at IS NULL AND u.status = 'active'
        AND ${profileHasPhoneTail(sql`u.profile`, phone)}
      LIMIT 1`)) as unknown as Array<{
      id: string;
      name: string;
      role: string;
    }>;
    return rows[0] ?? null;
  }

  /** Sender not in the team: the task is given by the group number's owner, else the org owner. */
  private async fallbackGiver(
    org: string,
    instanceDbId: string,
  ): Promise<{ id: string; role: string }> {
    const rows = (await this.db.db.execute(sql`
      SELECT m.user_id AS id, m.role FROM organization_memberships m
      WHERE m.organization_id = ${org} AND m.user_id = coalesce(
        (SELECT owned_by_user_id FROM whatsapp_instances WHERE id = ${instanceDbId}),
        (SELECT user_id FROM organization_memberships WHERE organization_id = ${org} AND role = 'owner' LIMIT 1))
      LIMIT 1`)) as unknown as Array<{ id: string; role: string }>;
    if (!rows[0]) throw new Error('No owner to give the task');
    return rows[0];
  }

  private async groupIdFor(job: GroupBotJobPayload): Promise<string | null> {
    const rows = (await this.db.db.execute(sql`
      SELECT id FROM whatsapp_groups
      WHERE organization_id = ${job.organizationId} AND whatsapp_instance_id = ${job.instanceDbId}
        AND group_jid = ${job.groupJid} LIMIT 1`)) as unknown as Array<{
      id: string;
    }>;
    return rows[0]?.id ?? null;
  }

  private async groupConfig(groupId: string | null) {
    if (!groupId) return resolveGroupActionConfig(null);
    const rows = (await this.db.db.execute(sql`
      SELECT action_config FROM whatsapp_groups WHERE id = ${groupId}`)) as unknown as Array<{
      action_config: unknown;
    }>;
    return resolveGroupActionConfig(rows[0]?.action_config);
  }

  private orgTimeZone(org: string): Promise<string> {
    return loadOrgTimezone(this.db.db, org);
  }

  private undoKey(org: string, groupJid: string, sender: string) {
    return `group-task:undo:${org}:${normalizeGroupJid(groupJid)}:${sender}`;
  }

  private async reply(
    job: GroupBotJobPayload,
    text: string,
    quote: boolean,
  ): Promise<string | null> {
    const quoted =
      quote && job.messageId
        ? { id: job.messageId, participant: job.participantJid || undefined }
        : undefined;
    if (await isGroupSilent(this.db, job.providerInstanceId, job.groupJid)) return null;
    try {
      let res: any;
      try {
        res = await this.evolution.sendText(
          job.providerInstanceId,
          job.groupJid,
          text,
          quoted,
        );
      } catch (err) {
        if (!quoted) throw err;
        res = await this.evolution.sendText(
          job.providerInstanceId,
          job.groupJid,
          text,
        );
      }
      return typeof res?.key?.id === 'string' ? res.key.id : null;
    } catch (err: any) {
      this.logger.error(`group task reply failed: ${err?.message || err}`);
      return null;
    }
  }

  private async logRun(
    runId: string,
    job: GroupBotJobPayload,
    groupId: string | null,
    senderName: string,
    input: CaptureInput,
    status: string,
    result: Record<string, unknown>,
  ) {
    await this.db.db
      .execute(
        sql`
        INSERT INTO group_action_runs (id, organization_id, group_id, sender_phone, sender_name, action_type, form_id, status, fields, result, error, message_ids)
        VALUES (${runId}, ${job.organizationId}, ${groupId}, ${input.senderKey}, ${senderName}, 'create_task', NULL,
          ${status}, ${JSON.stringify({ texts: [input.text.slice(0, 4000)], voice: input.voice })}::jsonb,
          ${JSON.stringify(result)}::jsonb, ${typeof result.error === 'string' ? result.error : null}, ${JSON.stringify([job.messageId])}::jsonb)
        ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, result = group_action_runs.result || EXCLUDED.result,
          error = EXCLUDED.error, updated_at = now()`,
      )
      .catch((err) =>
        this.logger.warn(`group task run log failed: ${err?.message || err}`),
      );
  }
}
