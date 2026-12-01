import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Inject, forwardRef } from '@nestjs/common';
import { DelayedError, Job } from 'bullmq';
import { and, desc, eq, gt, isNull, lt, or, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import { leads, leadStages, leadActivities } from '../../../core/database/schema/leads.js';
import { tasks } from '../../../core/database/schema/tasks.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { agentPhoneCallEvents } from '../../../core/database/schema/agent_phone_call_events.js';
import { nurtureSegments } from '../../../core/database/schema/nurture.js';
import { resolveFollowupPolicy } from '../../followups/utils/resolve-followup-policy.util.js';
import { cleanStopLabels, matchStopLabel } from '../ai-stop-labels/ai-stop-labels.service.js';
import { isMetaMessagingWindowClosed } from '../utils/inbox-social-wa-send.util.js';
import {
  PASSIVE_BACKUP_PAUSE_REASON,
  TAKEOVER_ACTIVITY,
  TAKEOVER_LABEL,
  TAKEOVER_NEEDS_HUMAN_ACTIVITY,
  TAKEOVER_NOTE,
  decideTeamLateTakeover,
  hasNoTakeoverMarker,
  isRealCustomerMessage,
  needsHumanTaskText,
  resolveTakeoverHours,
  type InstanceAiMode,
} from '../utils/team-late-takeover.util.js';
import { resolveInstanceAiMode } from '../../../shared/utils/instance-ai-mode.util.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { resolveEscalationSla } from '../../escalations/escalation-sla.util.js';
import { InboxService } from '../inbox.service.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';
import {
  ESCALATION_REMINDER_QUEUE,
  EscalationReminderJobData,
  EscalationReminderService,
  PROMISE_CHECK_JOB,
  STALE_REMINDER_JOB,
  TEAM_LATE_TAKEOVER_JOB,
  URGENT_REMINDER_JOB,
} from '../services/escalation-reminder.service.js';
import {
  decidePromiseCheck,
  isPromiseDelivery,
  promiseTaskTitle,
} from '../utils/promise-task.util.js';
import {
  decideStaleReminder,
  isRealAnswer,
  type StaleReminderDecision,
} from '../../tasks/utils/stale-reminder-priority.util.js';
import {
  pickTimezone,
} from '../../../shared/utils/org-timezone.util.js';
import { AWAITING_MEDIA } from '../../tasks/utils/paused-reply-gate.util.js';

interface TeamLateContext {
  decision: ReturnType<typeof decideTeamLateTakeover>;
  policy: ReturnType<typeof resolveFollowupPolicy>;
  tz: string;
  pausedAt: Date | null;
  conv: { aiStatus: string; aiPauseReason: string | null; assignedUserId: string | null };
  lead: { name: string | null; assignedUserId: string | null };
  customerMsg: { content: string | null; metadata: unknown; createdAt: Date } | null;
  instanceId: string | undefined;
  instanceMode: InstanceAiMode;
}

/** The running job asks to run itself again later (same job id, possibly new data). */
type Requeue = { data: EscalationReminderJobData; delayMs: number };

@Processor(ESCALATION_REMINDER_QUEUE)
export class EscalationReminderProcessor extends WorkerHost {
  private readonly logger = new Logger(EscalationReminderProcessor.name);

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => InboxService))
    private readonly inboxService: InboxService,
    private readonly reminderService: EscalationReminderService,
    private readonly escalationTasks: EscalationTaskService,
  ) {
    super();
  }

  async process(job: Job<EscalationReminderJobData>, token?: string): Promise<void> {
    let requeue: Requeue | null = null;
    if (job.name === URGENT_REMINDER_JOB) {
      requeue = await this.processUrgentReminder(job.data);
    } else if (job.name === STALE_REMINDER_JOB) {
      requeue = await this.processStaleReminder(job.data);
    } else if (job.name === TEAM_LATE_TAKEOVER_JOB) {
      requeue = await this.processTeamLateTakeover(job.data);
    } else if (job.name === PROMISE_CHECK_JOB) {
      requeue = await this.processPromiseCheck(job.data);
    }
    if (!requeue) return;
    // A job cannot remove-and-re-add itself while it runs: BullMQ refuses to remove a locked job,
    // the error failed the job and its 3 attempts re-ran it — 2–3 stale tasks and agent pings per
    // lead (224 of 263 stale reminders on prod, Sep–Oct 2026). Re-delay the same job instead.
    await job.updateData(requeue.data);
    await job.moveToDelayed(Date.now() + requeue.delayMs, token);
    throw new DelayedError();
  }

  private async processUrgentReminder(
    data: EscalationReminderJobData,
  ): Promise<Requeue | null> {
    const ctx = await this.loadContext(data);
    if (!ctx) return null;
    if (ctx.suppressProactive) return null;
    if (ctx.agentRepliedToLatestCustomer) return null;
    if (await this.nothingToDoForAgent(data)) return null;

    const isBusinessHours = await this.isOrgWithinBusinessHours(data.organizationId);
    if (isBusinessHours) {
      const reminderCount = await this.getReminderCountSinceLastCustomerMessage(
        data.conversationId,
        data.leadId,
      );
      await this.inboxService.sendAgentEscalationReminder(data.organizationId, {
        type: 'urgent',
        conversationId: data.conversationId,
        leadId: data.leadId,
        leadName: ctx.leadName,
        oneLineReason: ctx.oneLineReason,
        pausedAt: ctx.pausedAt,
        reminderCount,
      });
    } else {
      this.logger.log(
        `[UrgentReminder] Skipping reminder queueing outside business hours for org ${data.organizationId}`,
      );
    }

    if (await this.shouldContinueUrgent(ctx)) {
      const sla = await this.loadOrgSla(data.organizationId);
      return { data, delayMs: sla.urgentReminderMinutes * 60 * 1000 };
    }
    return null;
  }

  private async processStaleReminder(
    data: EscalationReminderJobData,
  ): Promise<Requeue | null> {
    const ctx = await this.loadContext(data);
    if (!ctx) return null;
    if (ctx.suppressProactive) return null;

    // A stop-labelled chat (Opted Out, Auto-Reply, Non-Stone Business…) gets no stale reminder.
    const staleDecision = await this.loadStaleDecision(data);
    if (!staleDecision.create) {
      this.logger.log(`[StaleReminder] ${data.conversationId}: skip (${staleDecision.reason})`);
      return null;
    }

    if (!ctx.lastAgentActionAt) {
      const sla = await this.loadOrgSla(data.organizationId);
      await this.reminderService.scheduleUrgentReminder(
        data,
        sla.urgentReminderMinutes * 60 * 1000,
      );
      return null;
    }

    if (ctx.customerRepliedAfterAgent) return null;

    // Agent-set NFD wins: do not nag with 48h stale tasks before that date.
    const [leadNfd] = await this.db.db
      .select({ nfdDueAt: leads.nfdDueAt, name: leads.name })
      .from(leads)
      .where(and(eq(leads.id, data.leadId), isNull(leads.deletedAt)))
      .limit(1);
    let nfdDueAt = leadNfd?.nfdDueAt ? new Date(leadNfd.nfdDueAt) : null;
    // An NFD the agent already worked past (they messaged / called after that date) has expired:
    // clear it instead of opening a task for an old date (a 1 Oct NFD opened a task on 29 Oct).
    if (nfdDueAt && ctx.lastAgentActionAt && nfdDueAt < ctx.lastAgentActionAt) {
      await this.db.db
        .update(leads)
        .set({ nfdDueAt: null, updatedAt: new Date() })
        .where(and(eq(leads.id, data.leadId), lt(leads.nfdDueAt, ctx.lastAgentActionAt)));
      nfdDueAt = null;
    }
    if (nfdDueAt && nfdDueAt.getTime() > Date.now() + 60_000) {
      const delayMs = Math.max(60_000, nfdDueAt.getTime() - Date.now());
      this.logger.log(
        `[StaleReminder] Deferring to NFD ${nfdDueAt.toISOString()} for lead ${data.leadId}`,
      );
      return {
        data: { ...data, customSnoozeUntil: nfdDueAt.toISOString() },
        delayMs,
      };
    }

    const sla = await this.loadOrgSla(data.organizationId);
    const staleReminderMs = sla.staleReminderHours * 60 * 60 * 1000;
    const silentMs = ctx.lastAgentActionAt
      ? Date.now() - ctx.lastAgentActionAt.getTime()
      : 0;
    const hasCustomSnooze = Boolean(data.customSnoozeUntil);
    const nfdIsDue = Boolean(nfdDueAt && nfdDueAt.getTime() <= Date.now() + 60_000);
    if (!hasCustomSnooze && !nfdIsDue && silentMs < staleReminderMs - 60_000) {
      return { data, delayMs: staleReminderMs };
    }

    const isBusinessHours = await this.isOrgWithinBusinessHours(data.organizationId);
    if (isBusinessHours) {
      await this.inboxService.sendAgentEscalationReminder(data.organizationId, {
        type: 'stale',
        conversationId: data.conversationId,
        leadId: data.leadId,
        leadName: ctx.leadName,
        silentSince: ctx.lastAgentActionAt,
      });
    } else {
      this.logger.log(
        `[StaleReminder] Skipping reminder queueing outside business hours for org ${data.organizationId}`,
      );
    }

    try {
      const [conv] = await this.db.db
        .select({ assignedUserId: conversations.assignedUserId })
        .from(conversations)
        .where(eq(conversations.id, data.conversationId))
        .limit(1);
      if (nfdIsDue) {
        await this.escalationTasks.onScheduledFollowupDue({
          organizationId: data.organizationId,
          leadId: data.leadId,
          conversationId: data.conversationId,
          assignedUserId: conv?.assignedUserId,
          leadName: leadNfd?.name || ctx.leadName,
          dueAt: nfdDueAt,
          subject: 'Next follow-up date reached',
        });
      } else {
        await this.escalationTasks.onStaleFollowUp({
          organizationId: data.organizationId,
          leadId: data.leadId,
          conversationId: data.conversationId,
          assignedUserId: conv?.assignedUserId,
          leadName: ctx.leadName,
          priority: staleDecision.priority,
          priorityReason: staleDecision.reason,
        });
      }
    } catch (err) {
      this.logger.warn(`Stale follow-up task create failed: ${err}`);
    }

    if (await this.shouldContinueStale(ctx)) {
      const { customSnoozeUntil, ...rest } = data;
      // After an NFD-due task, fall back to normal 48h cadence unless a new NFD is set.
      return { data: rest, delayMs: staleReminderMs };
    }
    return null;
  }

  /**
   * Team late → AI answers (owner rule 1 Nov 2026, first version 2026-10-30). Scheduled on every
   * real customer message while the AI is not answering the chat (and after a handoff); re-delays
   * itself until due. Decision rules: utils/team-late-takeover.util.ts. Only a team reply / call
   * after the customer's message cancels it.
   */
  /** Loads the chat's facts and runs the pure decision (split out so the actions can be tested). */
  private async loadTeamLateTakeover(data: EscalationReminderJobData): Promise<TeamLateContext | null> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, data.organizationId))
      .limit(1);
    const settings = ((org?.settings as Record<string, any>) || {}) as Record<string, any>;
    const policy = resolveFollowupPolicy(settings);
    if (!policy.teamLateTakeoverEnabled) return null;

    const [conv] = await this.db.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, data.conversationId),
          eq(conversations.organizationId, data.organizationId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);
    if (!conv) return null;

    const [lead] = await this.db.db
      .select({
        id: leads.id,
        name: leads.name,
        tags: leads.tags,
        segmentId: leads.segmentId,
        assignedUserId: leads.assignedUserId,
        stageName: leadStages.name,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(
        and(
          eq(leads.id, data.leadId),
          eq(leads.organizationId, data.organizationId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);
    if (!lead) return null;

    const now = new Date();
    const pausedAt = conv.aiPausedAt || conv.escalatedAt || null;
    const tz = pickTimezone(settings.businessHours?.timezone, settings);
    const hours = resolveTakeoverHours(settings.businessHours);
    const segmentSlug = await this.loadSegmentSlug(lead.segmentId as string | null);
    const stage = (lead.stageName || '').toLowerCase();
    const customerMsg = await this.lastRealCustomerMessage(data.conversationId);
    const customerAt = customerMsg?.createdAt ?? null;
    // The number the customer wrote to: the reply goes out there (resumeAi replays this message).
    const instanceId = (customerMsg?.metadata as Record<string, any> | undefined)?.providerInstanceId as
      | string
      | undefined;
    const instance = await this.loadInstanceTakeoverMode(instanceId, policy.teamLateTakeoverOnPassive);

    const decision = decideTeamLateTakeover(
      {
        enabled: true,
        minutes: policy.teamLateTakeoverMinutes,
        validateMinutes: policy.teamLateTakeoverValidateMinutes,
        newMessageMinutes: policy.teamLateTakeoverNewMessageMinutes,
        maxPerDay: policy.teamLateTakeoverMaxPerDay,
        businessHoursOnly: policy.teamLateTakeoverBusinessHoursOnly,
        passiveBackup: instance.passiveBackup,
      },
      {
        now,
        aiStatus: conv.aiStatus,
        aiAutoResumeAt: conv.aiAutoResumeAt ?? null,
        escalationCategory: conv.escalationCategory,
        pauseReason: conv.aiPauseReason,
        pausedAt,
        lastCustomerMessageAt: customerAt,
        humanAfterCustomerMessage: customerAt
          ? await this.teamActedSince(data.organizationId, data.conversationId, data.leadId, customerAt)
          : false,
        aiAnsweredCustomerMessage: customerAt
          ? await this.aiAnsweredSince(data.conversationId, customerAt)
          : false,
        alreadyHandled: customerAt ? await this.takeoverHandledSince(data.leadId, customerAt) : false,
        teamActedSincePause: pausedAt
          ? await this.teamActedSince(data.organizationId, data.conversationId, data.leadId, pausedAt)
          : false,
        instanceMode: instance.mode,
        stoppedByLabel: Boolean(matchStopLabel(conv.labels, cleanStopLabels(settings.aiStopLabels))),
        windowClosed: isMetaMessagingWindowClosed(
          await this.lastCustomerMessageAfter(data.conversationId, new Date(0)),
        ),
        noTakeoverMarker: hasNoTakeoverMarker(
          [...((conv.labels as string[]) || []), ...(((lead.tags as string[]) || []))],
          segmentSlug,
        ),
        closedStage: /lost|won|junk|do not contact/.test(stage),
        takeoversToday: await this.takeoversToday(data.leadId, tz),
        hours,
        timezone: tz,
      },
    );

    return {
      decision,
      policy,
      tz,
      pausedAt,
      conv: { aiStatus: conv.aiStatus, aiPauseReason: conv.aiPauseReason, assignedUserId: conv.assignedUserId },
      lead: { name: lead.name, assignedUserId: lead.assignedUserId },
      customerMsg,
      instanceId,
      instanceMode: instance.mode,
    };
  }

  private async processTeamLateTakeover(
    data: EscalationReminderJobData,
  ): Promise<Requeue | null> {
    const ctx = await this.loadTeamLateTakeover(data);
    if (!ctx) return null;
    const { decision, policy, tz, pausedAt, conv, lead, customerMsg, instanceId, instance } = {
      ...ctx,
      instance: { mode: ctx.instanceMode },
    };
    const customerAt = customerMsg?.createdAt ?? null;
    if (decision.action === 'wait') return { data, delayMs: decision.waitMs };
    if (decision.action === 'skip') {
      this.logger.log(`[TeamLateTakeover] ${data.conversationId}: skip (${decision.reason})`);
      return null;
    }

    const assignee = conv.assignedUserId || lead.assignedUserId || null;
    const leadName = lead.name || 'Lead';

    if (decision.action === 'needs_human') {
      const description = needsHumanTaskText({
        why: decision.why,
        customerMessage: customerMsg?.content || '',
        customerMessageAt: customerAt!,
        minutes: policy.teamLateTakeoverNewMessageMinutes,
        timezone: tz,
      });
      await this.escalationTasks.onTeamLateNeedsHuman({
        organizationId: data.organizationId,
        leadId: data.leadId,
        conversationId: data.conversationId,
        assignedUserId: assignee,
        leadName,
        description,
        reason: `${decision.why}:${decision.reason}`,
      });
      await this.markOpenTasksUrgent(data.organizationId, data.leadId);
      await this.db.db.insert(leadActivities).values({
        organizationId: data.organizationId,
        leadId: data.leadId,
        type: TAKEOVER_NEEDS_HUMAN_ACTIVITY,
        description: `Team did not reply in time — no AI reply (${decision.why}). Urgent task for the assignee.`,
        metadata: {
          reason: decision.reason,
          why: decision.why,
          instanceMode: instance.mode,
          customerMessageAt: customerAt?.toISOString() ?? null,
        },
      });
      await this.renotifyTeamLate(data, leadName, description, pausedAt);
      this.logger.log(
        `[TeamLateTakeover] ${data.conversationId}: urgent task, no AI reply (${decision.why}, ${decision.reason})`,
      );
      return null;
    }

    // The AI reads this as a team note before its reply; it is never sent to the customer.
    const [note] = await this.db.db.insert(messages).values({
      organizationId: data.organizationId,
      conversationId: data.conversationId,
      senderType: 'system',
      isInternal: true,
      content: TAKEOVER_NOTE,
      metadata: { source: 'team_late_takeover', reason: decision.reason },
    }).returning({ id: messages.id });

    const passiveOnce = decision.send === 'passive_once';
    const before = { aiStatus: conv.aiStatus };
    try {
      // Clears the 2099 auto-resume of an imported_historical chat too (this chat only): the
      // customer is talking again, so the AI behaves normally here from now on.
      await this.inboxService.resumeAi(data.organizationId, 'system', data.conversationId, {
        replayLastMessage: true,
        skipTaskComplete: true,
        allowPassive: passiveOnce,
      });
    } catch (err) {
      this.logger.warn(`[TeamLateTakeover] ${data.conversationId}: resume refused (${err})`);
      // No AI reply follows, so the note would only confuse the next real resume.
      if (note) await this.db.db.delete(messages).where(eq(messages.id, note.id)).catch(() => undefined);
      return null;
    }

    if (passiveOnce && before.aiStatus !== 'active') {
      // Extract Only number: one backup reply, then the chat is the team's again. The next
      // customer message waits teamLateTakeoverNewMessageMinutes for the team once more.
      await this.db.db
        .update(conversations)
        .set({
          aiStatus: 'paused_by_system',
          aiPausedAt: new Date(),
          aiPauseReason: PASSIVE_BACKUP_PAUSE_REASON,
          escalationCategory: null,
          aiAutoResumeAt: null,
          updatedAt: new Date(),
        })
        .where(and(eq(conversations.id, data.conversationId), eq(conversations.aiStatus, 'active')));
    }

    await this.db.db
      .update(conversations)
      .set({
        labels: sql`CASE WHEN coalesce(${conversations.labels}, '[]'::jsonb) @> jsonb_build_array(${TAKEOVER_LABEL}::text)
          THEN ${conversations.labels}
          ELSE coalesce(${conversations.labels}, '[]'::jsonb) || jsonb_build_array(${TAKEOVER_LABEL}::text) END`,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, data.conversationId));

    await this.markOpenTasksUrgent(data.organizationId, data.leadId);

    await this.db.db.insert(leadActivities).values({
      organizationId: data.organizationId,
      leadId: data.leadId,
      type: TAKEOVER_ACTIVITY,
      description: passiveOnce
        ? `Team did not reply in time — AI sent one backup reply from the Extract Only number (${decision.reason}). Chat stays with the team; task kept open as urgent.`
        : `Team did not reply in time — AI was asked to take the chat back (${decision.reason}). Task kept open as urgent.`,
      metadata: {
        reason: decision.reason,
        send: decision.send,
        instanceId: instanceId ?? null,
        pausedAt: pausedAt?.toISOString() ?? null,
        pauseReason: conv.aiPauseReason ?? null,
        customerMessageAt: customerAt?.toISOString() ?? null,
      },
    });

    await this.renotifyTeamLate(
      data,
      leadName,
      'Team was late, so the AI was asked to reply to the customer. Check the chat (reply yourself if the AI reply was held), then call them and take it forward.',
      pausedAt,
    );

    this.logger.log(
      `[TeamLateTakeover] ${data.conversationId}: AI took over (${decision.reason}, ${decision.send})`,
    );
    return null;
  }

  private async markOpenTasksUrgent(organizationId: string, leadId: string): Promise<void> {
    await this.db.db
      .update(tasks)
      .set({ priority: 'urgent', updatedAt: new Date() })
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.leadId, leadId),
          inArray(tasks.status, ['todo', 'in_progress']),
          isNull(tasks.deletedAt),
        ),
      );
  }

  private async renotifyTeamLate(
    data: EscalationReminderJobData,
    leadName: string,
    reason: string,
    pausedAt: Date | null,
  ): Promise<void> {
    try {
      await this.inboxService.sendAgentEscalationReminder(data.organizationId, {
        type: 'urgent',
        conversationId: data.conversationId,
        leadId: data.leadId,
        leadName,
        oneLineReason: reason,
        pausedAt: pausedAt || undefined,
      });
    } catch (err) {
      this.logger.warn(`[TeamLateTakeover] renotify failed: ${err}`);
    }
  }

  /** The customer's latest message that counts (no reaction, sticker-only or their own bot). */
  private async lastRealCustomerMessage(
    conversationId: string,
  ): Promise<{ content: string | null; metadata: unknown; createdAt: Date } | null> {
    const rows = await this.db.db
      .select({ content: messages.content, metadata: messages.metadata, createdAt: messages.createdAt })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(20);
    return (
      rows.find((r) => isRealCustomerMessage(r.content, r.metadata as Record<string, unknown>)) ?? null
    );
  }

  /** AI mode of the number + whether backup mode is on for it (number override, else org setting). */
  private async loadInstanceTakeoverMode(
    providerInstanceId: string | undefined,
    orgPassiveBackup: boolean,
  ): Promise<{ mode: InstanceAiMode; passiveBackup: boolean }> {
    const mode = await resolveInstanceAiMode(this.db, providerInstanceId);
    if (mode !== 'passive' || !providerInstanceId) return { mode, passiveBackup: orgPassiveBackup };
    const [wa] = await this.db.db
      .select({ metadata: whatsappInstances.metadata })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.providerInstanceId, providerInstanceId))
      .limit(1);
    const override = (wa?.metadata as Record<string, unknown> | null)?.teamLateTakeoverOnPassive;
    return { mode, passiveBackup: typeof override === 'boolean' ? override : orgPassiveBackup };
  }

  /** The AI's own real reply (not holding / follow-up / template) after `since`. */
  private async aiAnsweredSince(conversationId: string, since: Date): Promise<boolean> {
    const rows = await this.db.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'ai'),
          eq(messages.isInternal, false),
          gt(messages.createdAt, since),
          isNull(messages.deletedAt),
        ),
      )
      .limit(20);
    return rows.some((r) => isRealAnswer(r.metadata as Record<string, unknown>));
  }

  /** This worker already took over / opened the urgent task for a customer message after `since`. */
  private async takeoverHandledSince(leadId: string, since: Date): Promise<boolean> {
    const [row] = await this.db.db
      .select({ id: leadActivities.id })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.leadId, leadId),
          inArray(leadActivities.type, [TAKEOVER_ACTIVITY, TAKEOVER_NEEDS_HUMAN_ACTIVITY]),
          gt(leadActivities.createdAt, since),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /**
   * Stale task priority / skip (tasks/utils/stale-reminder-priority.util.ts): the chat's stop
   * labels, the customer's last message and whether we answered it with a real reply.
   */
  private async loadStaleDecision(data: EscalationReminderJobData): Promise<StaleReminderDecision> {
    try {
      const [[conv], [org]] = await Promise.all([
        this.db.db
          .select({ labels: conversations.labels })
          .from(conversations)
          .where(eq(conversations.id, data.conversationId))
          .limit(1),
        this.db.db
          .select({ settings: organizations.settings })
          .from(organizations)
          .where(eq(organizations.id, data.organizationId))
          .limit(1),
      ]);
      const settings = (org?.settings as Record<string, unknown>) || {};
      const [last] = await this.db.db
        .select({ content: messages.content, metadata: messages.metadata, createdAt: messages.createdAt })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, data.conversationId),
            eq(messages.senderType, 'customer'),
            eq(messages.isInternal, false),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
      let answered = false;
      if (last) {
        const after = await this.db.db
          .select({ metadata: messages.metadata })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, data.conversationId),
              // A person's or the AI's own reply answers the customer (isRealAnswer drops templates).
              inArray(messages.senderType, ['user', 'ai']),
              eq(messages.isInternal, false),
              gt(messages.createdAt, last.createdAt),
              isNull(messages.deletedAt),
            ),
          )
          .limit(50);
        answered = after.some((row) => isRealAnswer(row.metadata as Record<string, unknown>));
      }
      return decideStaleReminder({
        chatLabels: conv?.labels,
        stopLabels: cleanStopLabels(settings.aiStopLabels),
        lastCustomerMessage: last
          ? { content: last.content, metadata: last.metadata as Record<string, unknown> }
          : null,
        answeredAfterCustomer: answered,
      });
    } catch (err) {
      this.logger.warn(`[StaleReminder] priority check failed (medium): ${err}`);
      return { create: true, priority: 'medium', reason: 'check_failed' };
    }
  }

  /**
   * "Promise detected" (owner request 31 Oct 2026): a team member wrote "abhi bhejta hoon" /
   * "rate bhejta" / "will send" in the chat. After `promiseTaskMinutes` business minutes, if nobody
   * (team or AI) sent a photo / video / document or a price in that chat, open one high task.
   * Rules: inbox/utils/promise-task.util.ts.
   */
  private async processPromiseCheck(data: EscalationReminderJobData): Promise<Requeue | null> {
    const promise = data.promise;
    if (!promise) return null;
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, data.organizationId))
      .limit(1);
    const settings = ((org?.settings as Record<string, any>) || {}) as Record<string, any>;
    const policy = resolveFollowupPolicy(settings);
    if (!policy.promiseTaskEnabled) return null;

    const promiseAt = new Date(promise.at);
    const tz = pickTimezone(settings.businessHours?.timezone, settings);
    const hours = resolveTakeoverHours(settings.businessHours);
    const now = new Date();

    const [conv] = await this.db.db
      .select({ labels: conversations.labels, assignedUserId: conversations.assignedUserId })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, data.conversationId),
          eq(conversations.organizationId, data.organizationId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);
    if (!conv) return null;

    const sentSince = await this.db.db
      .select({ content: messages.content, metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, data.conversationId),
          // The customer got it either way: a photo / price from the team or from the AI.
          inArray(messages.senderType, ['user', 'ai']),
          eq(messages.isInternal, false),
          gt(messages.createdAt, promiseAt),
          isNull(messages.deletedAt),
        ),
      )
      .limit(200);

    const decision = decidePromiseCheck({
      minutes: policy.promiseTaskMinutes,
      promiseAt,
      now,
      hours,
      timezone: tz,
      delivered: sentSince.some((row) =>
        isPromiseDelivery(row.content, row.metadata as Record<string, unknown>),
      ),
      stoppedByLabel: Boolean(matchStopLabel(conv.labels, cleanStopLabels(settings.aiStopLabels))),
    });
    if (decision.action === 'wait') return { data, delayMs: decision.waitMs };
    if (decision.action === 'skip') {
      this.logger.log(`[PromiseCheck] ${data.conversationId}: skip (${decision.reason})`);
      return null;
    }

    const [lead] = await this.db.db
      .select({ name: leads.name, stageName: leadStages.name, assignedUserId: leads.assignedUserId })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(and(eq(leads.id, data.leadId), isNull(leads.deletedAt)))
      .limit(1);
    if (!lead) return null;
    const stage = (lead.stageName || '').toLowerCase();
    if (stage.includes('lost') || stage.includes('won')) return null;

    await this.escalationTasks.onPromiseNotKept({
      organizationId: data.organizationId,
      leadId: data.leadId,
      conversationId: data.conversationId,
      assignedUserId: promise.userId || conv.assignedUserId || lead.assignedUserId || null,
      leadName: lead.name || 'Lead',
      promiseText: promise.text,
      promiseAt,
      promiseMessageId: promise.messageId || null,
      title: promiseTaskTitle(promiseAt, promise.text, tz),
    });
    return null;
  }

  private async loadSegmentSlug(segmentId: string | null): Promise<string | null> {
    if (!segmentId) return null;
    const [row] = await this.db.db
      .select({ slug: nurtureSegments.slug })
      .from(nurtureSegments)
      .where(eq(nurtureSegments.id, segmentId))
      .limit(1);
    return row?.slug ?? null;
  }

  private async lastCustomerMessageAfter(conversationId: string, after: Date): Promise<Date | null> {
    const [row] = await this.db.db
      .select({ createdAt: messages.createdAt })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
          eq(messages.isInternal, false),
          gt(messages.createdAt, after),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    return row?.createdAt || null;
  }

  /**
   * A human on the team acted after the pause: a WhatsApp reply (not the AI, the holding message,
   * a follow-up or an API mirror of our own photos) or a logged call.
   */
  private async teamActedSince(
    organizationId: string,
    conversationId: string,
    leadId: string,
    since: Date,
  ): Promise<boolean> {
    const rows = await this.db.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'user'),
          eq(messages.isInternal, false),
          gt(messages.createdAt, since),
          isNull(messages.deletedAt),
        ),
      )
      .limit(50);
    const human = rows.some(({ metadata }) => {
      const m = (metadata || {}) as Record<string, unknown>;
      const sentBy = typeof m.sentBy === 'string' ? m.sentBy : '';
      if (sentBy === 'system' || sentBy === 'system_agent') return false;
      if (m.isEscalationHolding === true || m.isFollowup === true || m.decisionTrace) return false;
      if (m.sentByPhone === 'API') return false;
      return true;
    });
    if (human) return true;

    const [call] = await this.db.db
      .select({ id: agentPhoneCallEvents.id })
      .from(agentPhoneCallEvents)
      .where(
        and(
          eq(agentPhoneCallEvents.organizationId, organizationId),
          or(
            eq(agentPhoneCallEvents.conversationId, conversationId),
            eq(agentPhoneCallEvents.leadId, leadId),
          ),
          // A Date inside raw sql has no column type, so postgres-js cannot send it: every takeover
          // job failed here on prod (2–3 Nov 2026). Pass ISO text with an explicit cast.
          sql`coalesce(${agentPhoneCallEvents.startedAt}, ${agentPhoneCallEvents.calledAt}) > ${since.toISOString()}::timestamptz`,
        ),
      )
      .limit(1);
    if (call) return true;

    const [callActivity] = await this.db.db
      .select({ id: leadActivities.id })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.leadId, leadId),
          eq(leadActivities.type, 'call'),
          gt(leadActivities.createdAt, since),
        ),
      )
      .limit(1);
    return Boolean(callActivity);
  }

  private async takeoversToday(leadId: string, tz: string): Promise<number> {
    const rows = await this.db.db
      .select({ createdAt: leadActivities.createdAt })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.leadId, leadId),
          eq(leadActivities.type, TAKEOVER_ACTIVITY),
          gt(leadActivities.createdAt, new Date(Date.now() - 36 * 3600_000)),
        ),
      );
    const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: tz });
    const today = day(new Date());
    return rows.filter((r) => day(new Date(r.createdAt)) === today).length;
  }

  /**
   * Stop urgent reminders when the lead has no open task AND the customer's latest message gives
   * the agent nothing to do (stop label such as Vendor / Junk, ignored type, greeting card, bare
   * "🙏"). Before this a closed task kept "no customer-facing reply yet" firing every 30 minutes
   * all day on a supplier chat that only sends good-morning cards. An open task keeps reminding:
   * a real enquiry may sit behind the latest greeting.
   */
  private async nothingToDoForAgent(data: EscalationReminderJobData): Promise<boolean> {
    try {
      if (await this.escalationTasks.hasOpenTask(data.organizationId, data.leadId)) return false;
      const gate = await this.escalationTasks.evaluatePausedReply(
        data.organizationId,
        data.conversationId,
      );
      if (gate.create || gate.reason === AWAITING_MEDIA) return false;
      this.logger.log(
        `[UrgentReminder] Stopping for ${data.conversationId}: no open task, latest message needs nothing (${gate.reason})`,
      );
      return true;
    } catch (err) {
      this.logger.warn(`[UrgentReminder] Gate check failed (reminding as before): ${err}`);
      return false;
    }
  }

  private async loadOrgSla(organizationId: string) {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveEscalationSla(
      (org?.settings as Record<string, unknown>) || {},
    );
  }

  private async shouldContinueUrgent(ctx: ReminderContext): Promise<boolean> {
    if (!ctx.isPaused) return false;
    if (ctx.suppressProactive) return false;
    if (ctx.agentRepliedToLatestCustomer) return false;
    return true;
  }

  private async shouldContinueStale(ctx: ReminderContext): Promise<boolean> {
    if (!ctx.isPaused) return false;
    if (ctx.suppressProactive) return false;
    if (!ctx.lastAgentActionAt) return false;
    if (ctx.customerRepliedAfterAgent) return false;
    return true;
  }

  private async loadContext(
    data: EscalationReminderJobData,
  ): Promise<ReminderContext | null> {
    const [conversation] = await this.db.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, data.conversationId),
          eq(conversations.organizationId, data.organizationId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (!conversation) return null;

    const isPaused =
      conversation.aiStatus === 'paused_by_system' ||
      conversation.aiStatus === 'paused_by_human';

    if (!isPaused) {
      await this.reminderService.cancelReminders(data.conversationId);
      return null;
    }

    const pausedAt = conversation.aiPausedAt || conversation.escalatedAt;
    if (!pausedAt) return null;

    const [lead] = await this.db.db
      .select({
        id: leads.id,
        name: leads.name,
        stageName: leadStages.name,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(and(eq(leads.id, data.leadId), isNull(leads.deletedAt)))
      .limit(1);

    if (!lead) return null;

    const stageLower = (lead.stageName || '').toLowerCase();
    const suppressProactive =
      stageLower.includes('lost') || stageLower.includes('won');

    const lastCustomerAt = await this.findLastCustomerMessageAt(
      data.conversationId,
    );
    if (!lastCustomerAt) {
      return {
        isPaused,
        suppressProactive,
        agentRepliedToLatestCustomer: false,
        lastAgentActionAt: null,
        customerRepliedAfterAgent: false,
        leadName: lead.name || 'Lead',
        oneLineReason: conversation.aiPauseReason || 'Customer needs a reply',
        pausedAt,
      };
    }

    const agentReplyAfterCustomer = await this.findAgentActionAfter(
      data.conversationId,
      lastCustomerAt,
    );

    const agentActionBeforeCustomer =
      await this.findLastAgentCustomerFacingAction(
        data.conversationId,
        pausedAt,
      );

    let customerRepliedAfterAgent = false;
    if (agentActionBeforeCustomer) {
      const [customerAfter] = await this.db.db
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, data.conversationId),
            eq(messages.senderType, 'customer'),
            eq(messages.isInternal, false),
            gt(messages.createdAt, agentActionBeforeCustomer),
            isNull(messages.deletedAt),
          ),
        )
        .limit(1);
      customerRepliedAfterAgent = Boolean(customerAfter);
    }

    return {
      isPaused,
      suppressProactive,
      agentRepliedToLatestCustomer: Boolean(agentReplyAfterCustomer),
      lastAgentActionAt: agentActionBeforeCustomer,
      customerRepliedAfterAgent,
      leadName: lead.name || 'Lead',
      oneLineReason: conversation.aiPauseReason || 'Customer needs a reply',
      pausedAt,
    };
  }

  private async findLastCustomerMessageAt(
    conversationId: string,
  ): Promise<Date | null> {
    const [row] = await this.db.db
      .select({ createdAt: messages.createdAt })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    return row?.createdAt || null;
  }

  private async findAgentActionAfter(
    conversationId: string,
    after: Date,
  ): Promise<Date | null> {
    return this.findLastAgentCustomerFacingAction(conversationId, after);
  }

  private async findLastAgentCustomerFacingAction(
    conversationId: string,
    since: Date,
  ): Promise<Date | null> {
    const rows = await this.db.db
      .select({ createdAt: messages.createdAt, metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          gt(messages.createdAt, since),
          isNull(messages.deletedAt),
          or(
            and(
              eq(messages.senderType, 'user'),
              eq(messages.isInternal, false),
            ),
            and(
              eq(messages.senderType, 'system'),
              eq(messages.isInternal, true),
            ),
          ),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(20);

    for (const row of rows) {
      if (
        row.metadata &&
        (row.metadata as Record<string, unknown>).personalReply
      ) {
        return row.createdAt;
      }
      if (
        typeof row.metadata === 'object' &&
        row.metadata &&
        (row.metadata as Record<string, unknown>).sentBy
      ) {
        return row.createdAt;
      }
    }

    return null;
  }

  private async isOrgWithinBusinessHours(organizationId: string): Promise<boolean> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);

    const settings = (org?.settings as any) || {};
    const businessHours = settings.businessHours;

    if (!businessHours || !businessHours.start || !businessHours.end) {
      return true; // default to true if not configured
    }

    try {
      const tz = pickTimezone(businessHours.timezone, settings);
      const now = new Date();
      const localString = now.toLocaleString('en-US', { timeZone: tz });
      const localDate = new Date(localString);

      const day = localDate.getDay();
      const hour = localDate.getHours();
      const minute = localDate.getMinutes();

      const allowedDays = (businessHours.days || [1, 2, 3, 4, 5]).map(Number);
      if (!allowedDays.includes(day)) {
        return false;
      }

      const startParts = (businessHours.start || '').split(':');
      const endParts = (businessHours.end || '').split(':');
      const startH = parseInt(startParts[0], 10) || 0;
      const startM = parseInt(startParts[1], 10) || 0;
      const endH = parseInt(endParts[0], 10) || 0;
      const endM = parseInt(endParts[1], 10) || 0;

      const currentMins = hour * 60 + minute;
      const startMins = startH * 60 + startM;
      const endMins = endH * 60 + endM;

      return currentMins >= startMins && currentMins < endMins;
    } catch (err) {
      this.logger.error(`Error checking business hours in reminder processor:`, err);
      return true; // default to true on error so notifications aren't blocked
    }
  }

  private async getReminderCountSinceLastCustomerMessage(
    conversationId: string,
    leadId: string,
  ): Promise<number> {
    // 1. Find the last customer message timestamp
    const [lastCustomerMsg] = await this.db.db
      .select({ createdAt: messages.createdAt })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);

    if (!lastCustomerMsg) {
      return 1; // Default to first reminder if no customer message found
    }

    // 2. Count the number of reminders sent to the agent since that timestamp
    const [countRow] = await this.db.db
      .select({ count: sql<number>`count(*)::int` })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.leadId, leadId),
          inArray(leadActivities.type, [
            'escalation_reminder_urgent',
            'escalation_reminder_stale',
          ]),
          gt(leadActivities.createdAt, lastCustomerMsg.createdAt),
        ),
      );

    // Current reminder is the (existingCount + 1)-th reminder
    return (countRow?.count || 0) + 1;
  }
}

interface ReminderContext {
  isPaused: boolean;
  suppressProactive: boolean;
  agentRepliedToLatestCustomer: boolean;
  lastAgentActionAt: Date | null;
  customerRepliedAfterAgent: boolean;
  leadName: string;
  oneLineReason: string;
  pausedAt: Date;
}
