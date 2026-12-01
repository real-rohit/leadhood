import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { OnEvent } from '@nestjs/event-emitter';
import {
  TEAM_OUTBOUND_MESSAGE_EVENT,
  detectSendPromise,
  type TeamOutboundMessageEvent,
} from '../utils/promise-task.util.js';

export const ESCALATION_REMINDER_QUEUE = 'escalation-reminders';
export const URGENT_REMINDER_JOB = 'process-urgent-reminder';
export const STALE_REMINDER_JOB = 'process-stale-reminder';
/** Team late → AI takes the chat back (see utils/team-late-takeover.util.ts). */
export const TEAM_LATE_TAKEOVER_JOB = 'process-team-late-takeover';
/**
 * First check after a handoff / customer message; the job re-delays itself until it is due, so this
 * only sets how soon an already-late team is noticed (was 10 min: a customer on a chat the team left
 * since yesterday waited 10 min for an 8 s AI reply, 2026-11-25). Every new customer message restarts
 * it, which doubles as the wait for a burst of messages.
 */
export const TEAM_LATE_TAKEOVER_FIRST_CHECK_MS = 60 * 1000;
/** "Promise detected" check (see utils/promise-task.util.ts); re-delays itself until due. */
export const PROMISE_CHECK_JOB = 'process-promise-check';
/** First look after the promise; the worker counts business minutes from there. */
export const PROMISE_CHECK_FIRST_CHECK_MS = 30 * 60 * 1000;

export const URGENT_REMINDER_MS = 30 * 60 * 1000;
export const STALE_REMINDER_MS = 48 * 60 * 60 * 1000;

export interface EscalationReminderJobData {
  organizationId: string;
  conversationId: string;
  leadId: string;
  customSnoozeUntil?: string;
  /** PROMISE_CHECK_JOB only: the team member's promise. */
  promise?: {
    userId: string | null;
    messageId: string | null;
    text: string;
    /** ISO time of the promise message. */
    at: string;
  };
}

@Injectable()
export class EscalationReminderService {
  private readonly logger = new Logger(EscalationReminderService.name);

  constructor(
    @InjectQueue(ESCALATION_REMINDER_QUEUE)
    private readonly reminderQueue: Queue<EscalationReminderJobData>,
  ) {}

  urgentJobId(conversationId: string): string {
    return `escalation-urgent-${conversationId}`;
  }

  staleJobId(conversationId: string): string {
    return `escalation-stale-${conversationId}`;
  }

  takeoverJobId(conversationId: string): string {
    return `escalation-takeover-${conversationId}`;
  }

  promiseJobId(conversationId: string): string {
    return `escalation-promise-${conversationId}`;
  }

  /**
   * A team member's message that promises to send something schedules one check per chat.
   * A newer promise replaces the waiting check (its clock starts again from the new promise).
   * Org setting and delivery are checked by the worker, so this is cheap for every org.
   */
  @OnEvent(TEAM_OUTBOUND_MESSAGE_EVENT, { async: true })
  async onTeamOutboundMessage(evt: TeamOutboundMessageEvent): Promise<void> {
    try {
      if (!evt?.leadId || !evt.conversationId) return;
      const meta = (evt.metadata || {}) as Record<string, unknown>;
      if (meta.templateName || meta.isFollowup === true || meta.broadcast === true) return;
      const text = detectSendPromise(evt.content);
      if (!text) return;
      await this.schedulePromiseCheck({
        organizationId: evt.organizationId,
        conversationId: evt.conversationId,
        leadId: evt.leadId,
        promise: { userId: evt.userId, messageId: evt.messageId, text, at: evt.at },
      });
    } catch (err) {
      this.logger.warn(`Promise check schedule failed for ${evt?.conversationId}: ${err}`);
    }
  }

  async schedulePromiseCheck(
    data: EscalationReminderJobData,
    delayMs: number = PROMISE_CHECK_FIRST_CHECK_MS,
  ): Promise<void> {
    const jobId = this.promiseJobId(data.conversationId);
    await this.removeJob(jobId);
    await this.reminderQueue.add(PROMISE_CHECK_JOB, data, {
      jobId,
      delay: delayMs,
      removeOnComplete: true,
      removeOnFail: { age: 24 * 3600 },
    });
  }

  async onEscalationPaused(
    data: EscalationReminderJobData,
    urgentDelayMs?: number,
  ): Promise<void> {
    await this.cancelReminders(data.conversationId);
    await this.scheduleUrgentReminder(data, urgentDelayMs);
    await this.scheduleTeamLateTakeover(data);
  }

  async onAgentCustomerFacingAction(
    data: EscalationReminderJobData,
    staleDelayMs?: number,
  ): Promise<void> {
    await this.cancelUrgentReminder(data.conversationId);
    await this.removeJob(this.takeoverJobId(data.conversationId));
    await this.removeJob(this.staleJobId(data.conversationId));
    await this.scheduleStaleReminder(data, staleDelayMs);
  }

  async onCustomerMessageWhilePaused(
    data: EscalationReminderJobData,
    urgentDelayMs?: number,
  ): Promise<void> {
    await this.removeJob(this.staleJobId(data.conversationId));
    await this.scheduleUrgentReminder(data, urgentDelayMs);
    await this.scheduleTeamLateTakeover(data);
  }

  async onResumeAi(conversationId: string): Promise<void> {
    await this.cancelReminders(conversationId);
  }

  async scheduleUrgentReminder(
    data: EscalationReminderJobData,
    delayMs: number = URGENT_REMINDER_MS,
  ): Promise<void> {
    const jobId = this.urgentJobId(data.conversationId);
    await this.removeJob(jobId);

    await this.reminderQueue.add(URGENT_REMINDER_JOB, data, {
      jobId,
      delay: delayMs,
      removeOnComplete: true,
      removeOnFail: { age: 24 * 3600 },
    });

    this.logger.debug(
      `Scheduled urgent escalation reminder for conversation ${data.conversationId} in ${Math.round(delayMs / 60000)}m`,
    );
  }

  async scheduleStaleReminder(
    data: EscalationReminderJobData,
    delayMs: number = STALE_REMINDER_MS,
  ): Promise<void> {
    const jobId = this.staleJobId(data.conversationId);
    await this.removeJob(jobId);

    await this.reminderQueue.add(STALE_REMINDER_JOB, data, {
      jobId,
      delay: delayMs,
      removeOnComplete: true,
      removeOnFail: { age: 24 * 3600 },
    });

    this.logger.debug(
      `Scheduled stale follow-up reminder for conversation ${data.conversationId} in ${Math.round(delayMs / 3600000)}h`,
    );
  }

  /**
   * Checks whether the team is late on this handoff. The worker decides (setting off, team acted,
   * not yet due…) and re-delays itself, so scheduling it for every org is cheap and safe.
   */
  async scheduleTeamLateTakeover(
    data: EscalationReminderJobData,
    delayMs: number = TEAM_LATE_TAKEOVER_FIRST_CHECK_MS,
  ): Promise<void> {
    const jobId = this.takeoverJobId(data.conversationId);
    await this.removeJob(jobId);
    await this.reminderQueue.add(TEAM_LATE_TAKEOVER_JOB, data, {
      jobId,
      delay: delayMs,
      removeOnComplete: true,
      removeOnFail: { age: 24 * 3600 },
    });
  }

  async cancelUrgentReminder(conversationId: string): Promise<void> {
    await this.removeJob(this.urgentJobId(conversationId));
  }

  async cancelReminders(conversationId: string): Promise<void> {
    await this.cancelUrgentReminder(conversationId);
    await this.removeJob(this.takeoverJobId(conversationId));
    await this.removeJob(this.staleJobId(conversationId));
  }

  /**
   * A job that is running right now is left alone: BullMQ cannot remove a locked job, and the
   * throw used to fail the job, whose retries re-ran it (duplicate tasks / agent pings). A running
   * reminder re-checks the conversation itself and re-delays itself if it still applies.
   */
  private async removeJob(jobId: string): Promise<void> {
    const job = await this.reminderQueue.getJob(jobId);
    if (!job || (await job.isActive())) return;
    await job.remove();
  }
}
