import { Injectable, Logger, forwardRef, Inject, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../core/database/database.service.js';
import { FollowupLifecycleService } from './followup-lifecycle.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizationNameSql } from '../../shared/utils/business-profile.util.js';
import { eq, sql } from 'drizzle-orm';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { resolveFollowupPolicy } from './utils/resolve-followup-policy.util.js';
import { DomainEventsService } from '../ai-employees/events/domain-events.service.js';

@Injectable()
export class AutoLostScannerService {
  private readonly logger = new Logger(AutoLostScannerService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly lifecycleService: FollowupLifecycleService,
    private readonly configService: ConfigService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly escalationTasks: EscalationTaskService,
    /** AI Employees v2 outbox; a no-op unless aiEmployeesV2 is on. */
    @Optional() private readonly domainEvents?: DomainEventsService,
  ) {}

  /**
   * Scans leads past the follow-up cap with no reply and parks them to Future / nurture later.
   */
  async scanAutoLost(options?: {
    dryRun?: boolean;
    forceRun?: boolean;
  }): Promise<void> {
    const isEnabled =
      this.configService.get<string>('FOLLOWUP_AUTO_LOST_ENABLED') !== 'false';
    if (!isEnabled && !options?.forceRun) {
      this.logger.log('Auto-park (ex-auto-lost) scanner is disabled via config.');
      return;
    }

    const orgs = await this.db.db.select({ id: organizations.id, name: organizationNameSql, settings: organizations.settings })
      .from(organizations)
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id));
    this.logger.log(
      `Scanning follow-up-cap leads for Future park across ${orgs.length} organizations...`,
    );

    for (const org of orgs) {
      try {
        await this.scanAutoLostForOrg(org.id, org.name, options);
      } catch (err: any) {
        this.logger.error(
          `Failed to scan auto-park leads for organization ${org.name} (${org.id}): ${err.message}`,
        );
      }
      try {
        await this.scanSocialNoPhoneLostForOrg(org.id, org.name, options);
      } catch (err: any) {
        this.logger.error(
          `Failed to scan no-phone social leads for ${org.name} (${org.id}): ${err.message}`,
        );
      }
    }
  }

  /**
   * Instagram / Messenger leads we can no longer reach: no phone number anywhere (lead, chat, AI
   * facts), the chat never moved to WhatsApp, and the customer's last message is over 24 h old so the
   * Meta messaging window is closed. They go to Lost with a reason — the AI asks these leads for
   * their WhatsApp number first (social-phone-ask.util.ts), so this is what is left after that.
   */
  async scanSocialNoPhoneLostForOrg(
    orgId: string,
    orgName: string,
    options?: { dryRun?: boolean },
  ): Promise<{ lostCount: number }> {
    const realPhone = (expr: ReturnType<typeof sql>) =>
      sql`regexp_replace(coalesce(${expr}, ''), '[^0-9]', '', 'g') ~ '^[0-9]{10,13}$'`;
    const rows = (await this.db.db.execute(sql`
      SELECT l.id AS "leadId", l.conversation_id AS "conversationId", l.name AS "leadName", l.stage_id AS "fromStageId"
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      LEFT JOIN lead_states ls ON ls.lead_id = l.id
      WHERE l.organization_id = ${orgId}
        AND l.deleted_at IS NULL AND l.is_open
        AND c.deleted_at IS NULL AND c.blocked_at IS NULL AND c.merged_into_conversation_id IS NULL
        AND COALESCE(s.kind::text, 'open') NOT IN ('won', 'lost')
        AND l.created_at < now() - interval '24 hours'
        AND NOT ${realPhone(sql`l.phone`)}
        AND NOT ${realPhone(sql`c.customer_phone`)}
        AND NOT ${realPhone(sql`coalesce(ls.facts->>'phone', ls.extracted_data->>'phone', ls.extracted_data->>'mobileNumber', ls.extracted_data->>'whatsappNumber', l.customer_data->>'phone')`)}
        AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id
                      AND m.metadata->>'channel' IN ('instagram', 'messenger'))
        AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id
                          AND m.metadata->>'channel' = 'whatsapp')
        AND COALESCE((SELECT max(m.created_at) FROM messages m
                       WHERE m.conversation_id = c.id AND m.sender_type = 'customer' AND m.deleted_at IS NULL),
                     l.created_at) < now() - interval '24 hours'
    `)) as unknown as Array<{ leadId: string; conversationId: string; leadName: string; fromStageId: string | null }>;

    if (options?.dryRun || rows.length === 0) {
      if (rows.length) this.logger.log(`Org ${orgName}: ${rows.length} no-phone social leads would go to Lost (dry run).`);
      return { lostCount: 0 };
    }
    const [lostStage] = (await this.db.db.execute(sql`
      SELECT id FROM lead_stages WHERE organization_id = ${orgId} AND kind = 'lost' ORDER BY "order" NULLS LAST LIMIT 1
    `)) as unknown as Array<{ id: string }>;
    if (!lostStage) return { lostCount: 0 };

    const reason = 'No phone number and the Instagram/Messenger 24h window closed — cannot message this customer.';
    let lostCount = 0;
    for (const lead of rows) {
      try {
        await this.db.db.execute(sql`
          UPDATE leads SET stage_id = ${lostStage.id}, is_open = false, review_status = 'resolved',
            ai_memory = coalesce(ai_memory, '{}'::jsonb) || jsonb_build_object('lost_reason', ${reason}::text, 'lost_auto', 'social_no_phone'),
            updated_at = now()
          WHERE id = ${lead.leadId} AND is_open`);
        await this.db.db.execute(sql`
          INSERT INTO lead_activities (organization_id, lead_id, type, description, metadata)
          VALUES (${orgId}, ${lead.leadId}, 'stage_change', ${`Moved to Lost — ${reason}`},
                  jsonb_build_object('auto', 'social_no_phone', 'toStageId', ${lostStage.id}::text, 'fromStageId', ${lead.fromStageId}::text))`);
        void this.domainEvents?.leadStageChanged({ organizationId: orgId, leadId: lead.leadId, fromStageId: lead.fromStageId ?? null, toStageId: lostStage.id, toStageKind: 'lost', source: 'auto_lost' });
        await this.lifecycleService.onLeadClosed(lead.leadId, orgId, 'lost').catch(() => undefined);
        await this.escalationTasks.onLeadClosed(orgId, lead.leadId, 'lead_lost').catch(() => undefined);
        lostCount++;
      } catch (err: any) {
        this.logger.error(`No-phone social lead ${lead.leadId} → Lost failed: ${err.message}`);
      }
    }
    this.logger.log(`Org ${orgName}: moved ${lostCount} no-phone Instagram/Messenger leads to Lost.`);
    return { lostCount };
  }

  async scanAutoLostForOrg(
    orgId: string,
    orgName: string,
    options?: { dryRun?: boolean },
  ): Promise<{ closedCount: number }> {
    // AI orchestration redesign — per-org follow-up policy (§10i): maxAttempts + escalation
    // silence window, replacing the previously hardcoded 24h/5-attempt constants.
    const [orgRow] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const followupPolicy = resolveFollowupPolicy(orgRow?.settings as Record<string, unknown>);

    // Query leads that have reached follow-up limits and been silent since our last message
    const matchedLeads = await this.db.db.execute(sql`
      SELECT l.id AS "leadId", l.conversation_id AS "conversationId", l.name AS "leadName",
             c.assigned_user_id AS "assignedUserId",
             COALESCE(mc.cnt, 0) AS "customerMsgCount",
             COALESCE((l.ai_memory->>'followup_count')::int, 0) AS "followupCount"
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      LEFT JOIN LATERAL (
        SELECT sender_type, created_at FROM messages m
        WHERE m.conversation_id = l.conversation_id AND NOT m.is_internal AND m.deleted_at IS NULL
        ORDER BY created_at DESC LIMIT 1
      ) lm ON true
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS cnt FROM messages m
        WHERE m.conversation_id = l.conversation_id AND m.sender_type = 'customer' AND NOT m.is_internal AND m.deleted_at IS NULL
      ) mc ON true
      WHERE l.deleted_at IS NULL
        AND l.organization_id = ${orgId}
        AND c.ai_status = 'active'
        AND c.escalated_at IS NULL
        AND COALESCE(s.kind::text, 'open') NOT IN ('won', 'lost', 'future')
        AND (s.name IS NULL OR LOWER(s.name) NOT IN ('won', 'lost'))
        AND LOWER(COALESCE(s.name, '')) NOT LIKE '%future%'
        AND LOWER(COALESCE(s.name, '')) NOT LIKE '%nurture%'
        -- Our follow-up is the last message and the customer hasn't replied to it for the
        -- configured window (counted from our LAST follow-up, not the customer's last message)
        AND (lm.sender_type IS NULL OR lm.sender_type != 'customer')
        AND COALESCE(lm.created_at, l.created_at) < NOW() - (${followupPolicy.escalateAfterSilenceHours} || ' hours')::interval
        -- Exceeded the configured consecutive-followup attempt cap
        AND COALESCE((l.ai_memory->>'followup_count')::int, 0) >= ${followupPolicy.maxAttempts}
    `);

    const leadsList = matchedLeads as any[];
    this.logger.log(
      `Org ${orgName} (${orgId}): Found ${leadsList.length} leads at risk (${followupPolicy.maxAttempts}+ follow-ups, no reply ${followupPolicy.escalateAfterSilenceHours}h after the last one).`,
    );

    if (options?.dryRun) {
      this.logger.log(
        `Dry-run mode: Skipped Future park for ${leadsList.length} leads.`,
      );
      return { closedCount: 0 };
    }

    let closedCount = 0;
    for (const lead of leadsList) {
      try {
        this.logger.log(
          `Auto-park scanner: Moving lead ${lead.leadName} (${lead.leadId}) to Future / nurture later.`,
        );
        await this.lifecycleService.markLeadFutureNoResponse(
          lead.leadId,
          orgId,
          lead.conversationId,
        );
        if (followupPolicy.autoEscalateOnSilence) {
          try {
            await this.escalationTasks.onAutoFollowupExhausted({
              organizationId: orgId,
              leadId: lead.leadId,
              conversationId: lead.conversationId,
              assignedUserId: lead.assignedUserId,
              leadName: lead.leadName,
              followupCount: lead.followupCount,
            });
          } catch (taskErr: any) {
            this.logger.error(
              `Failed to open human task for exhausted lead ${lead.leadId}: ${taskErr.message}`,
            );
          }
        }
        closedCount++;
      } catch (err: any) {
        this.logger.error(
          `Failed to park lead ${lead.leadId} to Future: ${err.message}`,
        );
      }
    }

    this.logger.log(
      `Org ${orgName}: Successfully parked ${closedCount} leads to Future.`,
    );
    return { closedCount };
  }
}
