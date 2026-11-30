import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import { leadFollowups, leads } from '../../../core/database/schema/leads.js';
import { organizations } from '../../../core/database/schema/index.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';
import { tr } from '../../task-engine/i18n/translate.js';
import { FollowupsService } from '../followups.service.js';
import { followupMessageText } from '../utils/followup-silence.util.js';
import {
  SCAN_LOOKBACK_MINUTES,
  SCAN_PER_TICK,
  SCAN_QUIET_MINUTES,
  featureOn,
  type HotSignal,
} from './contracts.js';
import { realCustomerName } from './followup-context.util.js';
import { hotSignalsIn, parsePromisedTime } from './promised-time.util.js';
import { recordOnce } from './followups-v3-db.util.js';
import { resolveFollowupsV3Settings } from './followups-v3-settings.service.js';
import { LostReasonService } from './lost-reason.service.js';
import { WinbackService } from './winback.service.js';
import { dayKey } from './winback.util.js';

const TICK_MS = 5 * 60_000;
/** Win-back scan runs once a day at or after this org-local hour (IST default). */
const WINBACK_SCAN_HOUR = 10;

/**
 * P14 background job, every 5 minutes, only for orgs with followupsV3 on, never under
 * DISABLE_BACKGROUND_WORKERS. Reads recent messages for promised times and closing moments (regex, no model),
 * classifies newly lost leads, makes win-back proposals once a day and keeps their status in step.
 */
@Injectable()
export class FollowupsV3ScannerService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(FollowupsV3ScannerService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly lost: LostReasonService,
    private readonly winback: WinbackService,
    private readonly moduleRef: ModuleRef,
    @Inject(forwardRef(() => FollowupsService))
    private readonly followups: FollowupsService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly tasks: EscalationTaskService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  onModuleInit() {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async enabledOrgs(): Promise<{ id: string; settings: any }[]> {
    const rows = await this.database.db
      .select({ id: organizations.id, settings: organizations.settings })
      .from(organizations)
      .where(
        sql`${organizations.settings}->'followupsV3'->>'enabled' = 'true'`,
      );
    return rows;
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const lock = this.redis
        ? await this.redis
            .setIfNotExists('p14:scanner:lock', '1', 240)
            .catch(() => true)
        : true;
      if (!lock) return;
      for (const org of await this.enabledOrgs()) {
        const s = resolveFollowupsV3Settings(org.settings?.followupsV3);
        try {
          if (featureOn(s, 'promisedTimes') || featureOn(s, 'hotLeadAlert'))
            await this.scanMessages(org.id, s);
          if (featureOn(s, 'lostReasons')) await this.lost.sweep(org.id);
          if (featureOn(s, 'winBack')) {
            await this.winback.housekeeping(org.id);
            const hour = Number(
              new Intl.DateTimeFormat('en-GB', {
                timeZone: 'Asia/Kolkata',
                hour: '2-digit',
                hourCycle: 'h23',
              }).format(new Date()),
            );
            if (
              hour >= WINBACK_SCAN_HOUR &&
              (await recordOnce(this.database.db, {
                organizationId: org.id,
                kind: 'winback_scan',
                dedupeKey: `winback_scan:${dayKey(new Date())}`,
              }))
            ) {
              const r = await this.winback.scan(org.id);
              this.logger.log(
                `win-back scan ${org.id}: ${r.proposed} proposed${r.reason ? ` (${r.reason})` : ''}`,
              );
            }
          }
        } catch (err) {
          this.logger.warn(
            `P14 scan failed for ${org.id}: ${String((err as Error)?.message || err)}`,
          );
        }
      }
    } finally {
      this.running = false;
    }
  }

  /** Recent customer / seller messages in chats that have gone quiet for a few minutes. */
  async scanMessages(
    organizationId: string,
    s: ReturnType<typeof resolveFollowupsV3Settings>,
  ) {
    const since = new Date(Date.now() - SCAN_LOOKBACK_MINUTES * 60_000);
    const quietBefore = new Date(Date.now() - SCAN_QUIET_MINUTES * 60_000);
    const rows = await this.database.db
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        senderType: messages.senderType,
        content: messages.content,
        metadata: messages.metadata,
        createdAt: messages.createdAt,
        leadId: conversations.activeLeadId,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(
          eq(messages.organizationId, organizationId),
          eq(conversations.organizationId, organizationId),
          gt(messages.createdAt, since),
          sql`${messages.createdAt} < ${quietBefore.toISOString()}::timestamptz`,
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
          inArray(messages.senderType, ['customer', 'user', 'ai'] as any),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(SCAN_PER_TICK * 3);
    let handled = 0;
    for (const m of rows) {
      if (handled >= SCAN_PER_TICK || !m.leadId) continue;
      const text = followupMessageText(m.content);
      if (!text) continue;
      if (featureOn(s, 'hotLeadAlert') && m.senderType === 'customer') {
        const signals: HotSignal[] = hotSignalsIn(text);
        if (signals.length) {
          handled++;
          await this.hotAlert(
            organizationId,
            m.leadId,
            m.conversationId,
            signals,
            m.id,
          );
        }
      }
      if (featureOn(s, 'promisedTimes')) {
        const by = m.senderType === 'customer' ? 'customer' : 'seller';
        const p = parsePromisedTime(text, m.createdAt, by);
        if (
          p &&
          (await recordOnce(this.database.db, {
            organizationId,
            kind: 'promised_time',
            dedupeKey: `promise:${m.id}`,
            leadId: m.leadId,
            conversationId: m.conversationId,
            payload: {
              at: p.at.toISOString(),
              kind: p.kind,
              by: p.by,
              phrase: p.phrase,
            },
          }))
        ) {
          handled++;
          const sentBy = String((m.metadata as any)?.sentBy || '');
          await this.actOnPromise(
            organizationId,
            m.leadId,
            m.conversationId,
            p,
            m.senderType === 'user' && /^[0-9a-f-]{36}$/i.test(sentBy)
              ? sentBy
              : null,
          );
        }
      }
    }
    return handled;
  }

  private async hotAlert(
    organizationId: string,
    leadId: string,
    conversationId: string,
    signals: HotSignal[],
    messageId: string,
  ) {
    try {
      const { HandoverContextService } =
        await import('../../escalations/handover-context/handover-context.service.js');
      const svc = this.moduleRef.get(HandoverContextService, { strict: false });
      await svc.hotAlert(
        organizationId,
        leadId,
        conversationId,
        signals,
        messageId,
      );
    } catch (err) {
      this.logger.warn(
        `hot-lead alert failed for ${leadId}: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  /**
   * A call / visit → a task for the right person at that time (the seller who promised, else the lead
   * owner). The customer "will tell you tomorrow" → a dated AI follow-up instead, unless one is already
   * planned within 12 hours of it.
   */
  async actOnPromise(
    organizationId: string,
    leadId: string,
    conversationId: string,
    p: NonNullable<ReturnType<typeof parsePromisedTime>>,
    promisedByUserId: string | null,
  ) {
    const [lead] = await this.database.db
      .select({ name: leads.name, assignedUserId: leads.assignedUserId })
      .from(leads)
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
      )
      .limit(1);
    if (!lead) return 'no_lead';
    const name = realCustomerName(lead.name) || 'customer';
    if (p.kind === 'call' || p.kind === 'visit' || p.by === 'seller') {
      const key =
        p.kind === 'call'
          ? 'followupsV3.promise.call'
          : p.kind === 'visit'
            ? 'followupsV3.promise.visit'
            : 'followupsV3.promise.any';
      await this.tasks.createAiInitiatedTask({
        organizationId,
        leadId,
        conversationId,
        assignedUserId: promisedByUserId || lead.assignedUserId || null,
        title: tr('english', key, { name, phrase: p.phrase }),
        description: `Promised in the chat (${p.by === 'customer' ? 'the customer asked' : 'we said'}): "${p.phrase}".`,
        dueAt: p.at,
      });
      return 'task';
    }
    const near = await this.database.db
      .select({ id: leadFollowups.id })
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.organizationId, organizationId),
          eq(leadFollowups.leadId, leadId),
          eq(leadFollowups.status, 'scheduled'),
          sql`abs(extract(epoch from (${leadFollowups.dueAt} - ${p.at.toISOString()}::timestamptz))) < 43200`,
        ),
      )
      .limit(1);
    if (near.length) return 'already_planned';
    await this.followups
      .createFollowup(organizationId, {
        leadId,
        conversationId,
        dueAt: p.at.toISOString(),
        type: 'ai_initiated',
        subject: `Promised: ${p.phrase}`.slice(0, 200),
        aiRationale: `P14: the customer said "${p.phrase}"`,
      })
      .catch((err: any) =>
        this.logger.log(
          `promised follow-up not scheduled for ${leadId}: ${err?.message || err}`,
        ),
      );
    return 'followup';
  }
}
