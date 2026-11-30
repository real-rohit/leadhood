import { firstFollowupGapMinutes } from './utils/followup-contact-guard.util.js';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../core/database/database.service.js';
import { describeDbError } from '../../core/database/pg-timeout.util.js';
import { FollowupsService } from './followups.service.js';
import { FollowupMessageGeneratorService } from './followup-message-generator.service.js';
import { leads } from '../../core/database/schema/leads.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizationNameSql } from '../../shared/utils/business-profile.util.js';
import { eq, sql } from 'drizzle-orm';
import {
  jitteredDueAtImmediate,
  jitteredDueAtEvolutionBridge,
} from './utils/followup-dispatch.util.js';
import {
  resolveInstanceAiMode,
  resolveWhatsappFollowupGate,
} from '../../shared/utils/instance-ai-mode.util.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { FollowupLifecycleService } from './followup-lifecycle.service.js';
import { resolveFollowupPolicy } from './utils/resolve-followup-policy.util.js';
import { followupBucketSql } from './followup-bucket.service.js';
import { resolveOrgTimezone } from '../../shared/utils/org-timezone.util.js';

@Injectable()
export class ColdLeadScannerService {
  private readonly logger = new Logger(ColdLeadScannerService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly followupsService: FollowupsService,
    private readonly messageGenerator: FollowupMessageGeneratorService,
    private readonly configService: ConfigService,
    private readonly followupLifecycle: FollowupLifecycleService,
  ) {}

  /**
   * Scans and processes cold leads for all organizations.
   * If forceRun is true, it ignores the 9 AM hour restriction.
   */
  async scanColdLeads(options?: {
    dryRun?: boolean;
    forceRun?: boolean;
  }): Promise<void> {
    const isEnabled =
      this.configService.get<string>('FOLLOWUP_SAFETY_NET_ENABLED') !== 'false';
    if (!isEnabled && !options?.forceRun) {
      this.logger.log('Cold lead safety net cron is disabled via config.');
      return;
    }

    // Phase 3N P0.1 — re-enqueue overdue scheduled FUs (do NOT cancel-heal chase away)
    try {
      const recovery =
        await this.followupsService.requeueOverdueScheduledFollowups({
          overdueMinutes: 60,
          perRunCap: 200,
        });
      if (recovery.scanned > 0) {
        this.logger.log(
          `Overdue FU recovery: scanned=${recovery.scanned} requeued=${recovery.requeued} cancelled_ineligible=${recovery.cancelled}`,
        );
      }
    } catch (err: any) {
      this.logger.error(
        `Failed to requeue overdue scheduled follow-ups: ${describeDbError(err)}`,
      );
    }

    const orgs = await this.db.db
      .select({
        id: organizations.id,
        name: organizationNameSql,
        settings: organizations.settings,
      })
      .from(organizations)
      .leftJoin(
        businessProfiles,
        eq(businessProfiles.organizationId, organizations.id),
      );
    this.logger.log(`Scanning cold leads for ${orgs.length} organizations...`);

    for (const org of orgs) {
      try {
        const orgTimezone = resolveOrgTimezone(org.settings);

        // Check if current hour in local timezone is 9 AM
        if (!options?.forceRun) {
          const localHourStr = new Intl.DateTimeFormat('en-US', {
            timeZone: orgTimezone,
            hour: 'numeric',
            hour12: false,
          }).format(new Date());
          const localHour = parseInt(localHourStr, 10);
          if (localHour !== 9) {
            this.logger.debug(
              `Skipping organization ${org.name} (${org.id}) - local time is hour ${localHour}, not 9.`,
            );
            continue;
          }
        }

        await this.scanColdLeadsForOrg(org.id, org.name, options);
      } catch (err: any) {
        this.logger.error(
          `Failed to scan cold leads for organization ${org.name} (${org.id}): ${describeDbError(err)}`,
        );
      }
    }
  }

  async scanColdLeadsForOrg(
    orgId: string,
    orgName: string,
    options?: { dryRun?: boolean },
  ): Promise<{ scheduledCount: number; matchedCount: number }> {
    const dailyCap =
      this.configService.get<number>('FOLLOWUP_SAFETY_NET_DAILY_CAP') ?? 200;

    // AI orchestration redesign — per-org follow-up policy (§10i), replacing the previously hardcoded
    // 48h/5-attempt safety-net constants with org-configurable settings.
    const [orgRow] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const followupPolicy = resolveFollowupPolicy(
      orgRow?.settings as Record<string, unknown>,
    );

    // §10bh follow-up buckets: cold leads (no customer message for coldAfterDays) get no 1:1 AI
    // follow-ups, and the daily cap is spent hot → warm → by most recent activity, instead of
    // oldest-lead-first (which spent the quota on leads silent for months).
    const bucketExpr = followupBucketSql(followupPolicy, sql`lc.created_at`);
    const bucketFilter = followupPolicy.bucketsEnabled
      ? sql`AND ${bucketExpr} <> 'cold'`
      : sql``;
    const orderBy = followupPolicy.bucketsEnabled
      ? sql`ORDER BY (${bucketExpr} = 'hot') DESC, COALESCE(lc.created_at, l.created_at) DESC`
      : sql`ORDER BY l.created_at ASC`;

    // Run query to find matching cold leads
    const matchedLeads = await this.db.db.execute(sql`
      SELECT l.id AS "leadId", l.conversation_id AS "conversationId", l.name AS "leadName",
             COALESCE(mc.cnt, 0) AS "customerMsgCount",
             COALESCE((l.ai_memory->>'followup_count')::int, 0) AS "followupCount",
             lm.metadata AS "lastMessageMetadata",
             -- A window-closed template follow-up was already tried and skipped (no fitting template,
             -- limit reached, send failed) since the customer last wrote: scheduling again would only
             -- repeat that skip every day. A new customer message resets it.
             EXISTS (
               SELECT 1 FROM lead_followups tf
               WHERE tf.lead_id = l.id AND tf.status = 'cancelled' AND tf.outcome LIKE 'template%'
                 AND tf.created_at > COALESCE(lc.created_at, l.created_at)
             ) AS "templateTriedSinceReply"
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      LEFT JOIN lead_followups f ON f.lead_id = l.id AND f.status = 'scheduled'
      LEFT JOIN LATERAL (
        SELECT sender_type, created_at, metadata FROM messages m
        WHERE m.conversation_id = l.conversation_id AND NOT m.is_internal AND m.deleted_at IS NULL
        ORDER BY created_at DESC LIMIT 1
      ) lm ON true
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS cnt FROM messages m
        WHERE m.conversation_id = l.conversation_id AND m.sender_type = 'customer' AND NOT m.is_internal AND m.deleted_at IS NULL
      ) mc ON true
      LEFT JOIN LATERAL (
        SELECT created_at FROM messages m
        WHERE m.conversation_id = l.conversation_id AND m.sender_type = 'customer' AND NOT m.is_internal AND m.deleted_at IS NULL
        ORDER BY created_at DESC LIMIT 1
      ) lc ON true
      WHERE l.deleted_at IS NULL
        AND l.organization_id = ${orgId}
        AND c.escalated_at IS NULL
        AND c.blocked_at IS NULL
        ${bucketFilter}
        AND COALESCE(s.kind::text, 'open') NOT IN ('won', 'lost', 'future')
        AND (s.name IS NULL OR LOWER(s.name) NOT IN ('won','lost'))
        AND LOWER(COALESCE(s.name, '')) NOT LIKE '%future%'
        AND LOWER(COALESCE(s.name, '')) NOT LIKE '%nurture%'
        AND f.id IS NULL
        -- §10bi: a follow-up needs a conversation to follow up on. A lead nobody has messaged yet (e.g.
        -- a bulk import — 3,993 on prod on 2026-09-26) is first contact = broadcast, never an AI
        -- "follow-up" from an Evolution number (ban risk).
        AND lm.sender_type IS NOT NULL AND lm.sender_type != 'customer'
        AND (
          -- Silence threshold: first gap of the follow-up ladder (default 3h) or old intervalMinutes
          COALESCE(lm.created_at, l.created_at) < NOW() - (${firstFollowupGapMinutes(followupPolicy)} || ' minutes')::interval
          AND COALESCE((l.ai_memory->>'followup_count')::int, 0) < ${followupPolicy.maxAttempts}
        )
      ${orderBy}
    `);

    const leadsList = (matchedLeads as any[]).filter((lead) => {
      const channel = lead.lastMessageMetadata?.channel || 'whatsapp';
      return followupPolicy.channels.includes(channel);
    });

    // Resolve instance AI mode and skip passive/disabled instances
    const leadsToProcess: any[] = [];
    for (const lead of leadsList) {
      const lastMsgMetadata = lead.lastMessageMetadata;
      const providerInstanceId = lastMsgMetadata?.providerInstanceId;
      let instanceAiMode = 'active';
      let fallbackFollowupsEnabled = true;
      if (providerInstanceId) {
        instanceAiMode = await resolveInstanceAiMode(
          this.db,
          providerInstanceId,
        );
      } else {
        const [fallbackInst] = await this.db.db
          .select({
            aiMode: whatsappInstances.aiMode,
            followupsEnabled: whatsappInstances.followupsEnabled,
          })
          .from(whatsappInstances)
          .where(eq(whatsappInstances.organizationId, orgId))
          .limit(1);
        if (fallbackInst) {
          instanceAiMode = fallbackInst.aiMode;
          fallbackFollowupsEnabled = fallbackInst.followupsEnabled !== false;
        }
      }
      if (instanceAiMode === 'disabled') {
        this.logger.debug(
          `Skipping lead ${lead.leadName} (${lead.leadId}) safety-net scan because instance AI mode is disabled.`,
        );
        continue;
      }
      const followupGate = providerInstanceId
        ? await resolveWhatsappFollowupGate(this.db, providerInstanceId)
        : { followupsEnabled: fallbackFollowupsEnabled };
      if (!followupGate.followupsEnabled) {
        this.logger.debug(
          `Skipping lead ${lead.leadName} (${lead.leadId}) safety-net scan because auto follow-ups are off on the instance.`,
        );
        continue;
      }
      leadsToProcess.push(lead);
    }

    this.logger.log(
      `Org ${orgName} (${orgId}): Found ${leadsList.length} matched (filtered to ${leadsToProcess.length} non-disabled) cold leads. Daily Cap: ${dailyCap}`,
    );

    if (options?.dryRun) {
      this.logger.log(
        `Dry-run mode: Skipped scheduling for ${leadsToProcess.length} leads.`,
      );
      return { scheduledCount: 0, matchedCount: leadsToProcess.length };
    }

    let scheduledCount = 0;
    for (let i = 0; i < leadsToProcess.length; i++) {
      if (scheduledCount >= dailyCap) {
        this.logger.log(
          `Daily cap of ${dailyCap} reached for org ${orgName}. Stopping schedule.`,
        );
        break;
      }

      const lead = leadsToProcess[i];

      try {
        const policy = await this.followupLifecycle.resolveMessagingPolicy(
          lead.leadId,
          lead.conversationId,
        );

        if (
          policy.decision !== 'AUTO_FOLLOWUP_FAST' &&
          policy.decision !== 'AUTO_FOLLOWUP_PLAYBOOK'
        ) {
          this.logger.log(
            `Safety net: Lead ${lead.leadId} policy check is ${policy.decision}. Snoozing/Escalating.`,
          );
          if (policy.decision === 'CONTINUE_ON_EVOLUTION') {
            const dueAt = jitteredDueAtEvolutionBridge(scheduledCount);
            const plannedMessage =
              await this.messageGenerator.generatePlannedMessage(
                orgId,
                lead.leadId,
                lead.conversationId,
              );
            await this.followupsService.createAiInitiatedFollowup({
              organizationId: orgId,
              leadId: lead.leadId,
              conversationId: lead.conversationId,
              subject: 'Safety net: Evolution bridge',
              aiRationale:
                'Safety net — official window closed; scheduled for Evolution bridge.',
              dueAt,
              plannedMessage,
            });
            await this.db.db
              .update(leads)
              .set({
                nurtureDeliveryState: 'bridged_evolution',
                updatedAt: new Date(),
              })
              .where(eq(leads.id, lead.leadId));
            scheduledCount++;
          } else if (policy.decision === 'ESCALATE_HUMAN') {
            await this.followupLifecycle.routeToWindowClosedEscalation(
              lead.leadId,
              orgId,
              lead.conversationId,
              policy.reason || 'Safety Net: WABA window closed',
            );
            await this.db.db
              .update(leads)
              .set({
                nurtureDeliveryState: 'human_required',
                updatedAt: new Date(),
              })
              .where(eq(leads.id, lead.leadId));
          } else if (
            policy.decision === 'TEMPLATE' &&
            !lead.templateTriedSinceReply
          ) {
            // Official (DoubleTick) window closed and the org sends approved templates: schedule a
            // follow-up and let the worker pick the template (purpose, paid-template limit and gap).
            // Before 2026-10-29 this only marked the lead window_blocked, so a chain that had ended
            // never got its template (111 leads parked 9–24 Oct stayed stuck after the switch).
            await this.followupsService.createAiInitiatedFollowup({
              organizationId: orgId,
              leadId: lead.leadId,
              conversationId: lead.conversationId,
              subject: 'Safety net: template follow-up',
              aiRationale:
                'Safety net — official window closed; approved template follow-up.',
              dueAt: jitteredDueAtImmediate(scheduledCount),
              // The worker sends an approved template, not this text — no AI draft needed.
              plannedMessage: null,
            });
            scheduledCount++;
          } else if (
            policy.decision === 'SNOOZE_UNTIL_WINDOW' ||
            policy.decision === 'TEMPLATE'
          ) {
            await this.db.db
              .update(leads)
              .set({
                nurtureDeliveryState: 'window_blocked',
                updatedAt: new Date(),
              })
              .where(eq(leads.id, lead.leadId));
          }
          continue;
        }

        const dueAt = jitteredDueAtImmediate(scheduledCount);

        const plannedMessage =
          await this.messageGenerator.generatePlannedMessage(
            orgId,
            lead.leadId,
            lead.conversationId,
          );

        await this.followupsService.createAiInitiatedFollowup({
          organizationId: orgId,
          leadId: lead.leadId,
          conversationId: lead.conversationId,
          subject: 'Safety net: status check',
          aiRationale: `Safety net triggered. Lead silent for ${firstFollowupGapMinutes(followupPolicy)}+ minutes.`,
          dueAt,
          plannedMessage,
        });
        scheduledCount++;
      } catch (err: any) {
        this.logger.error(
          `Failed to schedule safety-net followup for lead ${lead.leadId}: ${describeDbError(err)}`,
        );
      }
    }

    this.logger.log(
      `Org ${orgName}: Successfully scheduled ${scheduledCount} follow-ups.`,
    );
    return { scheduledCount, matchedCount: leadsToProcess.length };
  }
}
