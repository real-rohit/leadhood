import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { whatsappGroups } from '../../core/database/schema/whatsapp_groups.js';
import {
  taskEvents,
  type TaskEngineAlertChannel,
  type TaskEngineLanguage,
  type TaskEngineSettings,
} from '../../core/database/schema/task_engine.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { TaskEngineLanguageService } from './task-engine-language.service.js';
import {
  zonedDateKey,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';

/** Fixed text, or text built in each reader's language. */
export type LocalizedText = string | ((lang: TaskEngineLanguage) => string);

export interface EngineMessage {
  title: LocalizedText;
  text: LocalizedText;
  channels: TaskEngineAlertChannel[];
  /** late | help_slip | new_task | morning_digest | evening_summary … */
  kind: string;
  taskId?: string | null;
  instanceId?: string | null;
}

/** Why a WhatsApp did not go to someone (or 'ready' / 'queued'). */
export type WhatsAppOutcome =
  | 'ready'
  | 'queued'
  | 'test_mode'
  | 'no_phone'
  | 'no_notifier'
  | 'daily_cap'
  | 'failed';

export interface NotifyContext {
  orgId: string;
  settings: TaskEngineSettings;
  timeZone: string;
  now?: Date;
}

/**
 * One way out for every Task Engine alert: the bell (+ FCM) and WhatsApp from the
 * owner-chosen number (or the org's default agent notifier). A member without a
 * WhatsApp number is logged as notify_skipped_no_phone; the UI shows
 * "Number not available". WhatsApp sends per person per day are capped.
 */
@Injectable()
export class TaskEngineNotifierService {
  private readonly logger = new Logger(TaskEngineNotifierService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly notifications: NotificationsService,
    private readonly language: TaskEngineLanguageService,
    @InjectQueue('outbound-messages') private readonly outboundQueue: Queue,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  async notify(
    ctx: NotifyContext,
    userIds: string[],
    msg: EngineMessage,
    /**
     * skipCap: a direct answer to the person's own WhatsApp message (S5).
     * skipTestMode: the owner named these people for this work (a task from a create_task group),
     * so the WhatsApp test list does not hold it back.
     */
    opts: { skipCap?: boolean; skipTestMode?: boolean } = {},
  ): Promise<Map<string, WhatsAppOutcome>> {
    const recipients = [...new Set(userIds.filter(Boolean))];
    if (!recipients.length || !msg.channels.length) return new Map();
    // Each person reads it in their own language (own choice → org default).
    const langs =
      typeof msg.title === 'function' || typeof msg.text === 'function'
        ? await this.language.forUsers(ctx.orgId, recipients)
        : new Map<string, TaskEngineLanguage>();
    const textFor = (userId: string) => {
      const lang = langs.get(userId) ?? ctx.settings.language;
      const pick = (t: LocalizedText) =>
        typeof t === 'function' ? t(lang) : t;
      return { title: pick(msg.title), text: pick(msg.text) };
    };

    if (msg.channels.includes('inapp')) {
      for (const userId of recipients) {
        try {
          const { title, text } = textFor(userId);
          await this.notifications.createNotification(
            ctx.orgId,
            userId,
            title,
            text.slice(0, 1000),
            'task_due',
            {
              taskId: msg.taskId ?? undefined,
              event: `task_engine.${msg.kind}`,
            },
          );
        } catch (err: any) {
          this.logger.warn(
            `Bell alert to ${userId} failed: ${err?.message || err}`,
          );
        }
      }
    }

    if (msg.channels.includes('whatsapp')) {
      return this.sendWhatsApp(
        ctx,
        recipients,
        msg,
        textFor,
        opts.skipCap === true,
        opts.skipTestMode === true,
      );
    }
    return new Map();
  }

  /**
   * Who a WhatsApp would reach right now, without sending: 'ready', or why not
   * (test mode, no number, no notifier number, daily cap). Missing users are left out.
   */
  async whatsAppReadiness(
    ctx: NotifyContext,
    userIds: string[],
    skipCap = false,
  ): Promise<Map<string, WhatsAppOutcome>> {
    const { plan } = await this.plan(ctx, [...new Set(userIds)], skipCap);
    return new Map([...plan].map(([id, p]) => [id, p.outcome]));
  }

  private async plan(
    ctx: NotifyContext,
    recipients: string[],
    skipCap: boolean,
    skipTestMode = false,
  ) {
    const plan = new Map<string, { outcome: WhatsAppOutcome; phone: string }>();
    const notifier = recipients.length
      ? await this.notifierInstance(ctx)
      : null;
    if (!recipients.length) return { plan, notifier };
    const people = await this.db
      .select({ id: users.id, profile: users.profile })
      .from(users)
      .where(inArray(users.id, recipients));
    const sentToday = await this.whatsAppSentToday(ctx, recipients);
    // Test mode (Rules setup → WhatsApp replies → test list): while the list is
    // not empty, Task Engine WhatsApp goes only to those people — digests, lists,
    // late alerts, delegations, answers. The in-app bell is not affected.
    const testOnly = skipTestMode ? [] : ctx.settings.whatsappReplies.testUserIds;
    for (const person of people) {
      const raw = (person.profile as Record<string, unknown>)?.whatsappNumber;
      const phone =
        typeof raw === 'string' || typeof raw === 'number'
          ? String(raw).trim()
          : '';
      const outcome: WhatsAppOutcome =
        testOnly.length && !testOnly.includes(person.id)
          ? 'test_mode'
          : !phone
            ? 'no_phone'
            : !notifier
              ? 'no_notifier'
              : !skipCap &&
                  !ctx.settings.alerts.exemptFromDailyLimit &&
                  (sentToday.get(person.id) ?? 0) >=
                    ctx.settings.alerts.maxPerUserPerDay
                ? 'daily_cap'
                : 'ready';
      plan.set(person.id, { outcome, phone });
    }
    return { plan, notifier };
  }

  private async sendWhatsApp(
    ctx: NotifyContext,
    recipients: string[],
    msg: EngineMessage,
    textFor: (userId: string) => { title: string; text: string },
    skipCap = false,
    skipTestMode = false,
  ): Promise<Map<string, WhatsAppOutcome>> {
    const { plan, notifier } = await this.plan(ctx, recipients, skipCap, skipTestMode);
    const result = new Map<string, WhatsAppOutcome>();
    for (const [userId, { outcome, phone }] of plan) {
      if (outcome !== 'ready' || !notifier) {
        result.set(userId, outcome);
        await this.log(
          ctx,
          outcome === 'no_phone' ? 'notify_skipped_no_phone' : 'notify_skipped',
          msg,
          { userId, reason: outcome },
        );
        continue;
      }
      try {
        await this.outboundQueue.add('send-message', {
          isAgentNotification: true,
          providerInstanceId: notifier.providerInstanceId,
          provider: notifier.provider,
          apiKey: notifier.metadata,
          to: phone,
          type: 'text',
          text: (({ title, text }) => `*${title}*\n${text}`)(textFor(userId)),
          organizationId: ctx.orgId,
        });
        result.set(userId, 'queued');
        await this.log(ctx, 'reminded', msg, {
          userId,
          channel: 'whatsapp',
        });
      } catch (err: any) {
        result.set(userId, 'failed');
        this.logger.warn(
          `WhatsApp alert to ${userId} not queued: ${err?.message || err}`,
        );
      }
    }
    return result;
  }

  /**
   * Post a text in one of the org's WhatsApp groups, from the number that is in it
   * (an owner button's notify). Same outbound queue and org switches as alerts.
   */
  async postToGroup(
    orgId: string,
    groupId: string,
    text: string,
  ): Promise<'queued' | 'no_group' | 'failed'> {
    const [g] = await this.db
      .select({
        groupJid: whatsappGroups.groupJid,
        providerInstanceId: whatsappInstances.providerInstanceId,
        provider: whatsappInstances.provider,
        metadata: whatsappInstances.metadata,
      })
      .from(whatsappGroups)
      .innerJoin(
        whatsappInstances,
        eq(whatsappInstances.id, whatsappGroups.whatsappInstanceId),
      )
      .where(
        and(
          eq(whatsappGroups.id, groupId),
          eq(whatsappGroups.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!g?.groupJid || !g.providerInstanceId) return 'no_group';
    try {
      await this.outboundQueue.add('send-message', {
        isAgentNotification: true,
        providerInstanceId: g.providerInstanceId,
        provider: g.provider,
        apiKey: g.metadata,
        to: g.groupJid,
        type: 'text',
        text: text.slice(0, 2000),
        organizationId: orgId,
      });
      return 'queued';
    } catch (err: any) {
      this.logger.warn(`Group post not queued: ${err?.message || err}`);
      return 'failed';
    }
  }

  /** Owner-chosen instance, else the org's default agent notifier. */
  private async notifierInstance(ctx: NotifyContext) {
    const pick = {
      providerInstanceId: whatsappInstances.providerInstanceId,
      provider: whatsappInstances.provider,
      metadata: whatsappInstances.metadata,
    };
    if (ctx.settings.notifierInstanceId) {
      const [chosen] = await this.db
        .select(pick)
        .from(whatsappInstances)
        .where(
          and(
            eq(whatsappInstances.id, ctx.settings.notifierInstanceId),
            eq(whatsappInstances.organizationId, ctx.orgId),
          ),
        )
        .limit(1);
      if (chosen) return chosen;
    }
    const [fallback] = await this.db
      .select(pick)
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, ctx.orgId),
          eq(whatsappInstances.isDefaultAgentNotifier, true),
        ),
      )
      .limit(1);
    return fallback ?? null;
  }

  private async whatsAppSentToday(
    ctx: NotifyContext,
    userIds: string[],
  ): Promise<Map<string, number>> {
    const now = ctx.now ?? new Date();
    const [y, m, d] = zonedDateKey(now, ctx.timeZone).split('-').map(Number);
    const startOfDay = zonedWallToUtc(y, m, d, 0, 0, ctx.timeZone);
    const rows = await this.db
      .select({
        userId: sql<string>`${taskEvents.data}->>'userId'`,
        n: sql<number>`count(*)::int`,
      })
      .from(taskEvents)
      .where(
        and(
          eq(taskEvents.organizationId, ctx.orgId),
          eq(taskEvents.event, 'reminded'),
          gte(taskEvents.createdAt, startOfDay),
          sql`${taskEvents.data}->>'channel' = 'whatsapp'`,
          inArray(sql`${taskEvents.data}->>'userId'`, userIds),
        ),
      )
      .groupBy(sql`${taskEvents.data}->>'userId'`);
    return new Map(rows.map((r) => [r.userId, r.n]));
  }

  private async log(
    ctx: NotifyContext,
    event: 'reminded' | 'notify_skipped_no_phone' | 'notify_skipped',
    msg: EngineMessage,
    data: Record<string, unknown>,
  ) {
    await this.db.insert(taskEvents).values({
      organizationId: ctx.orgId,
      taskId: msg.taskId ?? null,
      instanceId: msg.instanceId ?? null,
      event,
      data: { ...data, kind: msg.kind },
      createdAt: ctx.now ?? new Date(),
    });
  }
}
