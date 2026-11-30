import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql, eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { FollowupsService } from './followups.service.js';
import { FollowupLifecycleService } from './followup-lifecycle.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizationNameSql } from '../../shared/utils/business-profile.util.js';
import { resolveInstanceAiMode, resolveWhatsappFollowupGate } from '../../shared/utils/instance-ai-mode.util.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';

export type OpenLeadBackfillLeadResult = {
  leadId: string;
  leadName: string | null;
  tagged: boolean;
  nfdSynced: boolean;
  followupScheduled: boolean;
  skippedReason?: string;
  error?: string;
};

export type OpenLeadBackfillRunResult = {
  dryRun: boolean;
  orgsScanned: number;
  leadsExamined: number;
  tagged: number;
  nfdSynced: number;
  followupsScheduled: number;
  skipped: number;
  errors: number;
  perLead: OpenLeadBackfillLeadResult[];
};

/**
 * Phase 3N — periodic lead-by-lead repair for open book:
 * NFD sync → schedule FU if silent + no pipeline.
 * Does not run nurture classify (inbound AI already tags; classify here wasted tokens).
 * Default ON. Disable via FOLLOWUP_OPEN_LEAD_BACKFILL_ENABLED=false.
 */
@Injectable()
export class OpenLeadBackfillService {
  private readonly logger = new Logger(OpenLeadBackfillService.name);

  /** Per-org cursor so each cron wave continues lead-by-lead instead of always oldest-only. */
  private readonly orgCursorCreatedAt = new Map<string, string>();

  constructor(
    private readonly db: DatabaseService,
    private readonly configService: ConfigService,
    private readonly followupsService: FollowupsService,
    private readonly followupLifecycle: FollowupLifecycleService,
  ) {}

  async runBackfill(options?: {
    dryRun?: boolean;
    forceRun?: boolean;
    organizationId?: string;
    batchSize?: number;
  }): Promise<OpenLeadBackfillRunResult> {
    const enabled =
      this.configService.get<string>('FOLLOWUP_OPEN_LEAD_BACKFILL_ENABLED') ===
      'true';
    if (!enabled && !options?.forceRun) {
      this.logger.log(
        'Open-lead backfill disabled (FOLLOWUP_OPEN_LEAD_BACKFILL_ENABLED!=true). Pass forceRun to override.',
      );
      return this.emptyResult(!!options?.dryRun);
    }

    const dryRun = options?.dryRun === true;
    const batchSize =
      options?.batchSize ??
      this.configService.get<number>('FOLLOWUP_OPEN_LEAD_BACKFILL_BATCH') ??
      5;

    const result: OpenLeadBackfillRunResult = {
      dryRun,
      orgsScanned: 0,
      leadsExamined: 0,
      tagged: 0,
      nfdSynced: 0,
      followupsScheduled: 0,
      skipped: 0,
      errors: 0,
      perLead: [],
    };

    let orgs = await this.db.db.select({ id: organizations.id, name: organizationNameSql, settings: organizations.settings })
      .from(organizations)
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id));
    if (options?.organizationId) {
      orgs = orgs.filter((o) => o.id === options.organizationId);
    }

    for (const org of orgs) {
      result.orgsScanned++;
      try {
        const orgResult = await this.runBackfillForOrg(org.id, org.name, {
          dryRun,
          batchSize,
        });
        result.leadsExamined += orgResult.leadsExamined;
        result.tagged += orgResult.tagged;
        result.nfdSynced += orgResult.nfdSynced;
        result.followupsScheduled += orgResult.followupsScheduled;
        result.skipped += orgResult.skipped;
        result.errors += orgResult.errors;
        result.perLead.push(...orgResult.perLead);
      } catch (err: any) {
        result.errors++;
        this.logger.error(
          `Open-lead backfill failed for org ${org.name}: ${err?.message || err}`,
        );
      }
    }

    this.logger.log(
      `Open-lead backfill done dryRun=${dryRun} examined=${result.leadsExamined} tagged=${result.tagged} nfd=${result.nfdSynced} fus=${result.followupsScheduled} skipped=${result.skipped} errors=${result.errors}`,
    );
    return result;
  }

  async runBackfillForOrg(
    orgId: string,
    orgName: string,
    options: { dryRun: boolean; batchSize: number },
  ): Promise<Omit<OpenLeadBackfillRunResult, 'orgsScanned' | 'dryRun'>> {
    const cursorIso = this.orgCursorCreatedAt.get(orgId) || null;

    const matched = await this.db.db.execute(sql`
      SELECT
        l.id AS "leadId",
        l.name AS "leadName",
        l.conversation_id AS "conversationId",
        l.nfd_due_at AS "nfdDueAt",
        l.created_at AS "createdAt",
        c.ai_status AS "aiStatus",
        c.escalated_at AS "escalatedAt",
        lm.metadata AS "lastMessageMetadata",
        lm.sender_type AS "lastSenderType",
        COALESCE(lm.created_at, l.created_at) AS "lastActivityAt",
        EXISTS (
          SELECT 1 FROM lead_followups f
          WHERE f.lead_id = l.id AND f.status = 'scheduled'
        ) AS "hasScheduledFu"
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      LEFT JOIN LATERAL (
        SELECT sender_type, created_at, metadata FROM messages m
        WHERE m.conversation_id = l.conversation_id
          AND NOT m.is_internal AND m.deleted_at IS NULL
        ORDER BY created_at DESC LIMIT 1
      ) lm ON true
      WHERE l.deleted_at IS NULL
        AND l.organization_id = ${orgId}
        AND c.blocked_at IS NULL
        AND (s.name IS NULL OR LOWER(s.name) NOT IN ('won', 'lost'))
        AND (
          l.nfd_due_at IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM lead_followups f
            WHERE f.lead_id = l.id AND f.status = 'scheduled'
          )
        )
        ${
          cursorIso
            ? sql`AND l.created_at > ${cursorIso}::timestamptz`
            : sql``
        }
      ORDER BY l.created_at ASC
      LIMIT ${options.batchSize}
    `);

    const rows = matched as any[];
    this.logger.log(
      `Org ${orgName}: open-lead backfill batch size=${rows.length} cursor=${cursorIso || 'start'} dryRun=${options.dryRun}`,
    );

    const out = {
      leadsExamined: 0,
      tagged: 0,
      nfdSynced: 0,
      followupsScheduled: 0,
      skipped: 0,
      errors: 0,
      perLead: [] as OpenLeadBackfillLeadResult[],
    };

    if (rows.length === 0) {
      // Wrap cursor so next wave restarts from oldest needing repair
      this.orgCursorCreatedAt.delete(orgId);
      return out;
    }

    let scheduledInBatch = 0;

    for (const row of rows) {
      out.leadsExamined++;
      const leadResult: OpenLeadBackfillLeadResult = {
        leadId: row.leadId,
        leadName: row.leadName,
        tagged: false,
        nfdSynced: false,
        followupScheduled: false,
      };

      try {
        const instanceOk = await this.isInstanceAiChaseAllowed(
          orgId,
          row.lastMessageMetadata,
        );
        if (!instanceOk) {
          leadResult.skippedReason = 'instance_disabled';
          out.skipped++;
          out.perLead.push(leadResult);
          continue;
        }

        // 1) Sync NFD from scheduled stack
        if (options.dryRun) {
          leadResult.nfdSynced = true;
          out.nfdSynced++;
        } else {
          await this.followupsService.refreshNfdCache(row.leadId);
          leadResult.nfdSynced = true;
          out.nfdSynced++;
        }

        // 2) Coverage guarantee: every eligible open lead must have a scheduled FU.
        // Due time respects playbook silence (≈2h); skips won/lost/blocked inside helper.
        const hasScheduled = row.hasScheduledFu === true || row.hasScheduledFu === 't';
        const notEscalated = !row.escalatedAt;

        const followupGate = await resolveWhatsappFollowupGate(
          this.db,
          row.lastMessageMetadata?.providerInstanceId,
        );

        if (notEscalated && !hasScheduled) {
          if (!followupGate.followupsEnabled) {
            leadResult.skippedReason = 'followups_disabled_on_instance';
            out.skipped++;
          } else if (options.dryRun) {
            leadResult.followupScheduled = true;
            out.followupsScheduled++;
          } else {
            const kick = await this.followupLifecycle.ensureLeadHasFollowup(
              orgId,
              row.leadId,
              row.conversationId,
              { staggerIndex: scheduledInBatch },
            );
            if (kick.scheduled) {
              scheduledInBatch++;
              leadResult.followupScheduled = true;
              out.followupsScheduled++;
            } else {
              leadResult.skippedReason = `coverage:${kick.reason}`;
              out.skipped++;
            }
          }
        } else if (!leadResult.tagged && !leadResult.followupScheduled) {
          leadResult.skippedReason = hasScheduled
            ? 'already_scheduled_nfd_synced'
            : !notEscalated
              ? 'escalated'
              : 'no_fu_needed';
          out.skipped++;
        }
      } catch (err: any) {
        out.errors++;
        leadResult.error = err?.message || String(err);
        this.logger.warn(
          `Open-lead backfill lead ${row.leadId} failed: ${leadResult.error}`,
        );
      }

      out.perLead.push(leadResult);
      if (row.createdAt) {
        this.orgCursorCreatedAt.set(
          orgId,
          new Date(row.createdAt).toISOString(),
        );
      }
    }

    return out;
  }

  private emptyResult(dryRun: boolean): OpenLeadBackfillRunResult {
    return {
      dryRun,
      orgsScanned: 0,
      leadsExamined: 0,
      tagged: 0,
      nfdSynced: 0,
      followupsScheduled: 0,
      skipped: 0,
      errors: 0,
      perLead: [],
    };
  }

  private async isInstanceAiChaseAllowed(
    orgId: string,
    lastMessageMetadata: any,
  ): Promise<boolean> {
    const providerInstanceId = lastMessageMetadata?.providerInstanceId;
    let instanceAiMode = 'active';
    if (providerInstanceId) {
      instanceAiMode = await resolveInstanceAiMode(this.db, providerInstanceId);
    } else {
      const [fallbackInst] = await this.db.db
        .select({ aiMode: whatsappInstances.aiMode })
        .from(whatsappInstances)
        .where(eq(whatsappInstances.organizationId, orgId))
        .limit(1);
      if (fallbackInst) instanceAiMode = fallbackInst.aiMode;
    }
    return instanceAiMode !== 'disabled';
  }
}
