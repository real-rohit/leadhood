import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../core/database/database.service.js';
import { EventBusService } from '../../core/events/event-bus.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizationNameSql } from '../../shared/utils/business-profile.util.js';
import { eq, sql, and, inArray, isNull, desc, gt } from 'drizzle-orm';
import { InboxService } from '../inbox/inbox.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import {
  conversations,
  messages,
} from '../../core/database/schema/conversations.js';
import {
  leads,
  leadStages,
  leadActivities,
} from '../../core/database/schema/leads.js';
import { resolveEscalationSla } from '../escalations/escalation-sla.util.js';
import { notAutoReplySql } from '../ai/utils/auto-reply.util.js';
import { formatHumanDuration } from '../inbox/utils/agent-escalation-whatsapp.util.js';
import {
  pickTimezone,
} from '../../shared/utils/org-timezone.util.js';
import {
  GREETING_IMAGE_META_KEY,
  IMAGE_CHECK_META_KEY,
} from '../tasks/utils/paused-reply-gate.util.js';

/**
 * How many times one customer message may be re-kicked. The AI can decide on purpose not to
 * answer (greeting card, photo that is not a product, nothing to say): without a cap that same
 * message was re-run every 15 minutes until it aged out of the window (~12 AI turns, each with
 * a ~9 s photo search). A real failure gets a few retries; the AI's own retry/handoff covers
 * provider outages.
 */
export const STUCK_RESUME_MAX_ATTEMPTS = 3;
/** Kept on the customer message: how many times the scanner re-kicked it. */
export const STUCK_RESUME_COUNT_META_KEY = 'stuckResumeCount';

/**
 * InboundStuckScannerService
 *
 * Sprint 5 — Phase B, Task 5.5 & 5.6
 *
 * Scans for "stuck inbound" leads: conversations where:
 *   - ai_status = 'active'
 *   - Last message sender = 'customer' (customer has replied)
 *   - That customer message is older than STUCK_THRESHOLD_MINUTES (default 30)
 *   - The AI has not replied since that customer message
 *   - The instance is NOT passive or disabled (those leads are intentionally unhandled by AI)
 *   - Lead is not in Won / Lost stage
 *   - Conversation is not escalated / blocked / deleted
 *
 * For each matched lead, a `messages.aggregated` event with `isSystemResume: true`
 * is emitted, which re-kicks the AI processing pipeline without creating a duplicate
 * customer message in the DB.
 *
 * Safety guards:
 *   - Hard cap per run (default 25) to prevent thundering-herd
 *   - Dry-run mode for investigative queries
 *   - Feature flag: INBOUND_STUCK_SCAN_ENABLED (default true)
 *   - Minimum age guard: 30 min, so we don't re-kick conversations mid-flight
 */
@Injectable()
export class InboundStuckScannerService {
  private readonly logger = new Logger(InboundStuckScannerService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly eventBus: EventBusService,
    private readonly configService: ConfigService,
    @Inject(forwardRef(() => InboxService))
    private readonly inboxService: InboxService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly escalationTasks: EscalationTaskService,
  ) {}

  /**
   * Entry point. Runs for all organizations.
   */
  async scanStuckInbound(options?: {
    dryRun?: boolean;
    forceRun?: boolean;
    thresholdMinutes?: number;
    perRunCap?: number;
  }): Promise<void> {
    const isEnabled =
      this.configService.get<string>('INBOUND_STUCK_SCAN_ENABLED') !== 'false';
    if (!isEnabled && !options?.forceRun) {
      this.logger.log(
        'Inbound-stuck scanner is disabled via config (INBOUND_STUCK_SCAN_ENABLED=false).',
      );
      return;
    }

    const orgs = await this.db.db.select({ id: organizations.id, name: organizationNameSql, settings: organizations.settings })
      .from(organizations)
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id));
    this.logger.log(`[InboundStuck] Scanning ${orgs.length} organizations...`);

    for (const org of orgs) {
      try {
        await this.scanForOrg(org.id, org.name, options);
      } catch (err: any) {
        this.logger.error(
          `[InboundStuck] Failed scan for org ${org.name} (${org.id}): ${err.message}`,
          err.stack,
        );
      }
    }

    // Scan passive instance leads where agent hasn't replied to customer in 2h
    try {
      await this.scanPassiveStaleAgents();
    } catch (err: any) {
      this.logger.error(
        `[InboundStuck] Failed passive stale agent scan: ${err.message}`,
        err.stack,
      );
    }
  }

  /**
   * Scan a single org. Returns counts for monitoring/tests.
   */
  async scanForOrg(
    orgId: string,
    orgName: string,
    options?: {
      dryRun?: boolean;
      thresholdMinutes?: number;
      perRunCap?: number;
    },
  ): Promise<{ matchedCount: number; requeuedCount: number }> {
    const thresholdMinutes = options?.thresholdMinutes ?? 30;
    const perRunCap = options?.perRunCap ?? 25;
    // §10bk: a customer message weeks old is not "stuck", it is lost — replying now is odd, and when
    // the reply can't be sent the same oldest conversations were re-run every 15 minutes forever
    // (5 AI calls each). Only recent ones, newest first.
    const maxAgeHours =
      Number(this.configService.get<string>('INBOUND_STUCK_MAX_AGE_HOURS')) || 72;

    /*
     * The SQL finds conversations where:
     *   1. ai_status = 'active', not escalated, not blocked, not deleted
     *   2. The most recent non-internal message is from 'customer' and is older
     *      than `thresholdMinutes` minutes
     *   3. There is no AI/user/system message AFTER that customer message
     *      (i.e. AI never replied)
     *   4. The lead is not in a Won/Lost stage
     *   5. The instance is NOT in passive or disabled mode — we check via the
     *      metadata stored on the last message's JSON, then join whatsapp_instances.
     *      If the instance is not found (e.g. IG/Messenger), we conservatively
     *      include the lead (Instagram/Messenger instances default to 'active').
     *
     * We store providerInstanceId in the last message's metadata JSONB field.
     */
    const stuckLeads = await this.db.db.execute(sql`
      SELECT
        l.id                AS "leadId",
        l.organization_id   AS "organizationId",
        l.conversation_id   AS "conversationId",
        l.name              AS "leadName",
        lm.id               AS "messageId",
        c.customer_phone    AS "customerPhone",
        lm.created_at       AS "stuckSince",
        lm.content          AS "lastContent",
        EXTRACT(EPOCH FROM (NOW() - lm.created_at)) / 60 AS "stuckMinutes",
        lm.metadata->>'providerInstanceId' AS "providerInstanceId",
        COALESCE(lm.metadata->>'channel', 'whatsapp') AS "channel",
        COALESCE(wi.ai_mode, 'active')     AS "instanceAiMode"
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id
      LEFT JOIN lead_stages ls ON ls.id = l.stage_id
      -- Most-recent non-internal message
      JOIN LATERAL (
        SELECT id, created_at, sender_type, metadata, content FROM messages m
        WHERE m.conversation_id = c.id
          AND NOT m.is_internal
          AND m.deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
      ) lm ON true
      -- Left-join the whatsapp instance for ai_mode (non-WA instances will be NULL → default 'active')
      LEFT JOIN whatsapp_instances wi
        ON wi.provider_instance_id = (lm.metadata->>'providerInstanceId')
        AND wi.organization_id = ${orgId}
      WHERE l.deleted_at IS NULL
        AND l.organization_id = ${orgId}
        AND c.ai_status = 'active'
        AND c.escalated_at IS NULL
        AND c.blocked_at IS NULL
        -- Last message is from customer (not their bot's auto-reply)
        AND lm.sender_type = 'customer'
        AND ${notAutoReplySql('lm')}
        -- A greeting card the AI deliberately left unanswered is not "stuck"
        AND COALESCE(lm.metadata->>${GREETING_IMAGE_META_KEY}::text, '') <> 'true'
        AND COALESCE(lm.metadata->>${IMAGE_CHECK_META_KEY}::text, '') <> 'greeting_or_forward'
        -- Re-kicked enough times already: the AI chose not to answer, don't pay for it again
        AND COALESCE((lm.metadata->>${STUCK_RESUME_COUNT_META_KEY}::text)::int, 0) < ${STUCK_RESUME_MAX_ATTEMPTS}::int
        -- Customer has been waiting longer than threshold
        AND lm.created_at < NOW() - (${thresholdMinutes} || ' minutes')::interval
        AND lm.created_at > NOW() - (${maxAgeHours} || ' hours')::interval
        -- The reply must be sendable: a WhatsApp thread's number has to exist and be connected
        AND (
          COALESCE(lm.metadata->>'channel', 'whatsapp') <> 'whatsapp'
          OR lm.metadata->>'providerInstanceId' IS NULL
          OR (lm.metadata->>'providerInstanceId') LIKE 'playground_instance_%'
          OR (wi.id IS NOT NULL AND wi.status = 'CONNECTED')
        )
        -- Lead not won/lost
        AND (ls.name IS NULL OR LOWER(ls.name) NOT IN ('won', 'lost'))
        -- Instance must not be passive or disabled
        AND COALESCE(wi.ai_mode, 'active') NOT IN ('passive', 'disabled')
      ORDER BY lm.created_at DESC
      LIMIT ${perRunCap}
    `);

    const leads = stuckLeads as any[];
    this.logger.log(
      `[InboundStuck] Org ${orgName} (${orgId}): found ${leads.length} stuck leads (threshold=${thresholdMinutes}m).`,
    );

    if (options?.dryRun) {
      this.logger.log(
        `[InboundStuck] Dry-run: skipping re-emit for ${leads.length} leads.`,
      );
      if (leads.length > 0) {
        this.logger.log(
          `[InboundStuck] Dry-run sample: ${JSON.stringify(
            leads.slice(0, 3).map((l) => ({
              leadId: l.leadId,
              leadName: l.leadName,
              stuckMinutes: Math.round(Number(l.stuckMinutes)),
              instanceAiMode: l.instanceAiMode,
            })),
          )}`,
        );
      }
      return { matchedCount: leads.length, requeuedCount: 0 };
    }

    let requeuedCount = 0;
    for (const lead of leads) {
      try {
        // Count the attempt on the message before the turn runs, so a turn that ends in silence
        // (or crashes) still uses up one of the few tries.
        if (lead.messageId) {
          await this.db.db
            .update(messages)
            .set({
              metadata: sql`coalesce(${messages.metadata}, '{}'::jsonb) || jsonb_build_object(
                ${STUCK_RESUME_COUNT_META_KEY}::text,
                coalesce((${messages.metadata}->>${STUCK_RESUME_COUNT_META_KEY}::text)::int, 0) + 1
              )`,
            })
            .where(eq(messages.id, lead.messageId));
        }
        await this.eventBus.dispatch('messages.aggregated', {
          organizationId: lead.organizationId,
          timestamp: new Date(),
          conversationId: lead.conversationId,
          contactId: lead.conversationId,
          content: lead.lastContent || '',
          channel: lead.channel || 'whatsapp',
          providerInstanceId: lead.providerInstanceId || undefined,
          isSystemResume: true,
        });
        requeuedCount++;
        this.logger.log(
          `[InboundStuck] Re-queued lead ${lead.leadName} (${lead.leadId}) stuck for ${Math.round(Number(lead.stuckMinutes))}m`,
        );
      } catch (err: any) {
        this.logger.error(
          `[InboundStuck] Failed to re-queue lead ${lead.leadId}: ${err.message}`,
        );
      }
    }

    this.logger.log(
      `[InboundStuck] Org ${orgName}: re-queued ${requeuedCount}/${leads.length} stuck leads.`,
    );
    return { matchedCount: leads.length, requeuedCount };
  }

  /**
   * Scans open human_owned_follow_up tasks where:
   *  - Last message in the conversation is from the customer
   *  - That customer message is older than 2 hours (agent has not replied)
   *  - Task is still open (todo / in_progress / blocked)
   *
   * Action:
   *  1. Bump task priority to 'urgent'
   *  2. Send a WhatsApp reminder to the assigned agent via sendAgentEscalationReminder
   *
   * This is intentionally separate from the escalation system — it only touches
   * human_owned_follow_up tasks and never creates or modifies escalation tasks.
   */
  private async scanPassiveStaleAgents(): Promise<void> {
    const STALE_HOURS = 2;

    // Find open human_owned tasks where the last conversation message is a
    // customer message older than STALE_HOURS and no agent reply came after it.
    const staleRows = await this.db.db.execute(sql`
      SELECT
        t.id              AS "taskId",
        t.organization_id AS "organizationId",
        t.lead_id         AS "leadId",
        t.conversation_id AS "conversationId",
        t.assigned_to_id  AS "assignedToId",
        t.priority        AS "priority",
        l.name            AS "leadName",
        lm.created_at     AS "stuckSince"
      FROM tasks t
      JOIN leads l ON l.id = t.lead_id AND l.deleted_at IS NULL
      JOIN conversations c ON c.id = t.conversation_id AND c.deleted_at IS NULL
      LEFT JOIN lead_stages ls ON ls.id = l.stage_id
      -- Most recent non-internal message in the conversation
      JOIN LATERAL (
        SELECT sender_type, created_at, metadata FROM messages m
        WHERE m.conversation_id = t.conversation_id
          AND NOT m.is_internal
          AND m.deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
      ) lm ON true
      WHERE t.task_type   = 'human_owned_follow_up'
        AND t.status      IN ('todo', 'in_progress', 'blocked')
        AND t.deleted_at  IS NULL
        AND t.assigned_to_id IS NOT NULL
        -- Last message is from customer (not their bot's auto-reply)
        AND lm.sender_type = 'customer'
        AND ${notAutoReplySql('lm')}
        -- Customer has been waiting more than STALE_HOURS
        AND lm.created_at < NOW() - (${STALE_HOURS} || ' hours')::interval
        -- Lead not won/lost
        AND (ls.name IS NULL OR LOWER(ls.name) NOT IN ('won', 'lost'))
        -- No agent message after that customer message
        AND NOT EXISTS (
          SELECT 1 FROM messages m2
          WHERE m2.conversation_id = t.conversation_id
            AND m2.sender_type     = 'user'
            AND NOT m2.is_internal
            AND m2.deleted_at      IS NULL
            AND m2.created_at      > lm.created_at
        )
    `);

    const rows = staleRows as any[];
    this.logger.log(
      `[PassiveStale] Found ${rows.length} human_owned tasks where agent silent 2h+ after customer reply.`,
    );

    for (const row of rows) {
      try {
        // 1. Bump task to urgent if not already
        if (row.priority !== 'urgent') {
          await this.db.db
            .update(tasks)
            .set({ priority: 'urgent', updatedAt: new Date() })
            .where(eq(tasks.id, row.taskId));
          // Priority chips + card colour on the Tasks screen follow live.
          this.escalationTasks.notifyTasksChanged(row.organizationId);
          this.logger.log(
            `[PassiveStale] Task ${row.taskId} bumped to urgent for lead ${row.leadName}`,
          );
        }

        // Load organization settings and SLA
        const [org] = await this.db.db
          .select({ settings: organizations.settings })
          .from(organizations)
          .where(eq(organizations.id, row.organizationId))
          .limit(1);

        const settings = (org?.settings as any) || {};
        const businessHours = settings.businessHours;

        // Check Business Hours
        let isBusinessHours = true;
        if (businessHours && businessHours.start && businessHours.end) {
          try {
            const tz = pickTimezone(businessHours.timezone, settings);
            const now = new Date();
            const localString = now.toLocaleString('en-US', { timeZone: tz });
            const localDate = new Date(localString);

            const day = localDate.getDay();
            const hour = localDate.getHours();
            const minute = localDate.getMinutes();

            const allowedDays = (businessHours.days || [1, 2, 3, 4, 5]).map(Number);
            const startParts = (businessHours.start || '').split(':');
            const endParts = (businessHours.end || '').split(':');
            const startH = parseInt(startParts[0], 10) || 0;
            const startM = parseInt(startParts[1], 10) || 0;
            const endH = parseInt(endParts[0], 10) || 0;
            const endM = parseInt(endParts[1], 10) || 0;

            const currentMins = hour * 60 + minute;
            const startMins = startH * 60 + startM;
            const endMins = endH * 60 + endM;

            isBusinessHours =
              allowedDays.includes(day) &&
              currentMins >= startMins &&
              currentMins < endMins;
          } catch (err) {
            this.logger.error(
              `[PassiveStale] Error checking business hours for org ${row.organizationId}:`,
              err,
            );
          }
        }

        if (!isBusinessHours) {
          this.logger.log(
            `[PassiveStale] Skipping reminder for lead ${row.leadId} outside business hours`,
          );
          continue;
        }

        // Cooldown Check (SLA-based)
        const [lastReminderActivity] = await this.db.db
          .select({ createdAt: leadActivities.createdAt })
          .from(leadActivities)
          .where(
            and(
              eq(leadActivities.leadId, row.leadId),
              eq(leadActivities.type, 'escalation_reminder_urgent'),
            ),
          )
          .orderBy(desc(leadActivities.createdAt))
          .limit(1);

        if (lastReminderActivity) {
          const sla = resolveEscalationSla(settings);
          const thresholdMs = sla.urgentReminderMinutes * 60 * 1000;
          const timeSinceLastReminder =
            Date.now() - new Date(lastReminderActivity.createdAt).getTime();

          if (timeSinceLastReminder < thresholdMs) {
            this.logger.log(
              `[PassiveStale] Skipping reminder for lead ${row.leadId} (cooldown: ${Math.round(timeSinceLastReminder / 60000)}m < ${sla.urgentReminderMinutes}m)`,
            );
            continue;
          }
        }

        const durationStr = formatHumanDuration(row.stuckSince ? new Date(row.stuckSince) : null);
        const oneLineReason = `Customer is waiting — no reply in ${durationStr}`;
        const reminderCount = await this.getReminderCountSinceLastCustomerMessage(
          row.conversationId,
          row.leadId,
        );

        // 2. Send WhatsApp reminder via existing inbox mechanism
        await this.inboxService.sendAgentEscalationReminder(
          row.organizationId,
          {
            type: 'urgent',
            conversationId: row.conversationId,
            leadId: row.leadId,
            leadName: row.leadName || 'Lead',
            oneLineReason,
            silentSince: row.stuckSince ? new Date(row.stuckSince) : null,
            reminderCount,
          },
        );
      } catch (err: any) {
        this.logger.error(
          `[PassiveStale] Failed to process stale task ${row.taskId}: ${err.message}`,
        );
      }
    }
  }

  private async getReminderCountSinceLastCustomerMessage(
    conversationId: string,
    leadId: string,
  ): Promise<number> {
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
      return 1;
    }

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

    return (countRow?.count || 0) + 1;
  }
}
