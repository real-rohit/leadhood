import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { LeadFieldsService } from '../leads/lead-fields/lead-fields.service.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { swrCache } from '../../core/redis/swr-cache.util.js';
import {
  leadFollowups,
  leads,
  leadActivities,
  type AiMemory,
} from '../../core/database/schema/leads.js';
import { messages } from '../../core/database/schema/conversations.js';
import { eq, and, sql, desc, isNull } from 'drizzle-orm';
import {
  assignedUserSqlAnd,
  canAccessAssignedUser,
  RequestScope,
  resolveTeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import { FollowupsService } from './followups.service.js';
import {
  FollowupMessageGeneratorService,
  isGenericPlannedMessage,
} from './followup-message-generator.service.js';
import { formatActivityTitle } from '../../shared/activity-labels.util.js';
import { buildLeadSummary } from '../../shared/lead-summary.util.js';
import { resolveDisplayPhone } from '../leads/utils/phone.util.js';
import { jitteredDueAtImmediate } from './utils/followup-dispatch.util.js';
import {
  loadOrgTimezone,
  zonedDayStart,
} from '../../shared/utils/org-timezone.util.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { cleanStopLabels } from '../inbox/ai-stop-labels/ai-stop-labels.service.js';
import { resolveFollowupPolicy } from './utils/resolve-followup-policy.util.js';
import {
  CHAIN_REASONS,
  chainReasonSql,
  emptyReasonCounts,
  isBrokenReason,
  isChainReason,
} from './utils/followup-chain-state.util.js';

/** outcome of a lead's latest follow-up when the engine cancelled it (NULL when it was not cancelled). */
const LAST_CANCEL_OUTCOME_SQL = sql.raw(
  `(array_agg(CASE WHEN status = 'cancelled' THEN outcome END ORDER BY created_at DESC))[1]`,
);

@Injectable()
export class FollowupsMonitorService {
  constructor(
    private readonly db: DatabaseService,
    private readonly followupsService: FollowupsService,
    private readonly messageGenerator: FollowupMessageGeneratorService,
    @Optional() private readonly leadFields?: LeadFieldsService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  /**
   * Monitor tiles scan every message of the org (~10 s on prod), so they are served
   * stale-while-revalidate per viewer (team scope differs by user).
   */
  async getSummary(organizationId: string, scope?: RequestScope) {
    if (!this.redis) return this.computeSummary(organizationId, scope);
    return swrCache(
      this.redis,
      `followups_monitor_summary:v1:${organizationId}:${scope?.userId ?? 'all'}`,
      { freshSeconds: 120, maxAgeSeconds: 30 * 60 },
      () => this.computeSummary(organizationId, scope),
    );
  }

  private async computeSummary(organizationId: string, scope?: RequestScope) {
    const teamScope = await resolveTeamDataScope(
      this.db.db,
      organizationId,
      scope,
    );
    const leadAssignAnd = assignedUserSqlAnd(
      sql`l.assigned_user_id`,
      teamScope,
    );
    const followupLeadAssignAnd = assignedUserSqlAnd(
      sql`assigned_user_id`,
      teamScope,
    );

    // Last instant of today in the org's timezone (the server runs in UTC).
    const endOfToday = new Date(
      zonedDayStart(
        new Date(),
        await loadOrgTimezone(this.db.db, organizationId),
        1,
      ).getTime() - 1,
    );

    // 1. Get Scheduled Today and Overdue counts from leadFollowups (excluding passive/disabled instances)
    const followupsCountsResult = await this.db.db.execute(sql`
      SELECT
        COUNT(*) FILTER (WHERE f.status = 'scheduled' AND f.due_at <= ${endOfToday.toISOString()}) AS "scheduledToday",
        COUNT(*) FILTER (WHERE f.status = 'scheduled' AND f.due_at < NOW()) AS "overdue"
      FROM lead_followups f
      JOIN leads l ON l.id = f.lead_id
      JOIN conversations c ON c.id = l.conversation_id
      LEFT JOIN LATERAL (
        SELECT metadata->>'providerInstanceId' AS provider_instance_id
        FROM messages m
        WHERE m.conversation_id = c.id
          AND m.deleted_at IS NULL
          AND m.metadata->>'providerInstanceId' IS NOT NULL
        ORDER BY m.created_at DESC
        LIMIT 1
      ) lm ON true
      LEFT JOIN whatsapp_instances wi
        ON wi.provider_instance_id = lm.provider_instance_id
        AND wi.organization_id = ${organizationId}
      WHERE f.organization_id = ${organizationId}
        AND COALESCE(wi.ai_mode, 'active') NOT IN ('passive', 'disabled')
        ${leadAssignAnd}
    `);

    const scheduledToday =
      Number((followupsCountsResult[0] as any)?.scheduledToday) || 0;
    const overdue = Number((followupsCountsResult[0] as any)?.overdue) || 0;

    // 2. Get Cold Leads, At Risk, Waiting on AI, and Chain Healthy counts from leads + conversations + messages
    const classifiedCtes = sql`
      WITH open_leads AS (
        SELECT l.id, l.created_at, l.conversation_id, l.ai_memory,
               l.nurture_delivery_state,
               ls.kind::text AS stage_kind, ls.name AS stage_name
        FROM leads l
        LEFT JOIN lead_stages ls ON ls.id = l.stage_id
        WHERE l.deleted_at IS NULL
          AND l.organization_id = ${organizationId}
          AND (ls.name IS NULL OR LOWER(ls.name) NOT IN ('won', 'lost'))
          ${leadAssignAnd}
      ),
      conversations_active AS (
        SELECT c.id, c.ai_status, c.escalated_at, c.labels, c.blocked_at
        FROM conversations c
        WHERE c.deleted_at IS NULL
          AND c.organization_id = ${organizationId}
          AND c.ai_status = 'active'
          AND c.escalated_at IS NULL
      ),
      last_msg AS (
        SELECT DISTINCT ON (m.conversation_id)
          m.conversation_id,
          m.sender_type,
          m.metadata->>'channel' AS channel,
          m.created_at AS last_msg_at
        FROM messages m
        WHERE m.deleted_at IS NULL AND m.is_internal = false AND m.organization_id = ${organizationId}
        ORDER BY m.conversation_id, m.created_at DESC
      ),
      last_msg_with_inst AS (
        SELECT DISTINCT ON (m.conversation_id)
          m.conversation_id,
          m.metadata->>'providerInstanceId' AS provider_instance_id
        FROM messages m
        WHERE m.deleted_at IS NULL AND m.is_internal = false AND m.organization_id = ${organizationId}
          AND m.metadata->>'providerInstanceId' IS NOT NULL
        ORDER BY m.conversation_id, m.created_at DESC
      ),
      last_customer AS (
        SELECT m.conversation_id, max(m.created_at) AS last_customer_at
        FROM messages m
        WHERE m.deleted_at IS NULL AND m.is_internal = false AND m.organization_id = ${organizationId}
          AND m.sender_type = 'customer'
        GROUP BY m.conversation_id
      ),
      lead_fu AS (
        SELECT
          lead_id,
          COUNT(*) FILTER (WHERE status = 'scheduled') AS scheduled_cnt,
          COUNT(*) FILTER (WHERE status IN ('completed', 'sent', 'responded')) AS completed_cnt,
          ${LAST_CANCEL_OUTCOME_SQL} AS last_cancel_outcome
        FROM lead_followups
        WHERE organization_id = ${organizationId}
        GROUP BY lead_id
      ),
      classified AS (
        SELECT
          ol.id,
          COALESCE(lf.scheduled_cnt, 0) AS scheduled_cnt,
          COALESCE(lf.completed_cnt, 0) AS completed_cnt,
          COALESCE((ol.ai_memory->>'followup_count')::int, 0) AS followup_count,
          lm.sender_type AS last_sender,
          COALESCE(lm.last_msg_at, ol.created_at) AS last_activity_at,
          ol.created_at,
          ol.stage_kind,
          ol.stage_name,
          ol.nurture_delivery_state,
          ca.labels,
          ca.blocked_at,
          lm.channel,
          lf.last_cancel_outcome,
          lc.last_customer_at,
          wi.followups_enabled
        FROM open_leads ol
        JOIN conversations_active ca ON ca.id = ol.conversation_id
        LEFT JOIN last_msg lm ON lm.conversation_id = ol.conversation_id
        LEFT JOIN last_customer lc ON lc.conversation_id = ol.conversation_id
        LEFT JOIN last_msg_with_inst lmi ON lmi.conversation_id = ol.conversation_id
        LEFT JOIN whatsapp_instances wi
          ON wi.provider_instance_id = lmi.provider_instance_id
          AND wi.organization_id = ${organizationId}
        LEFT JOIN lead_fu lf ON lf.lead_id = ol.id
        WHERE COALESCE(wi.ai_mode, 'active') NOT IN ('passive', 'disabled')
      )
    `;
    // Silent leads whose follow-up chain ended — the list's chain_broke bucket: the customer wrote at
    // least once, ≥1 follow-up done, none scheduled, 24h+ quiet. Each gets one reason (see
    // followup-chain-state.util.ts); only "broken" reasons count as Chain Broke.
    const { policy, stopLabels } = await this.loadChainRules(organizationId);
    const reasonExpr = chainReasonSql(
      {
        stageKind: sql`stage_kind`,
        stageName: sql`stage_name`,
        labels: sql`labels`,
        followupCount: sql`followup_count`,
        lastCustomerAt: sql`last_customer_at`,
        createdAt: sql`created_at`,
        followupsEnabled: sql`followups_enabled`,
        nurtureDeliveryState: sql`nurture_delivery_state`,
        channel: sql`channel`,
        lastCancelOutcome: sql`last_cancel_outcome`,
        blockedAt: sql`blocked_at`,
      },
      policy,
      stopLabels,
    );
    const mainCountsResult = await this.db.db.execute(sql`
      ${classifiedCtes},
      with_reason AS (
        SELECT c.*,
          CASE
            WHEN scheduled_cnt = 0
              AND (last_sender IS NULL OR last_sender != 'customer')
              AND last_activity_at <= NOW() - interval '24 hours'
              AND completed_cnt > 0
              AND last_customer_at IS NOT NULL
            THEN ${reasonExpr}
          END AS chain_reason
        FROM classified c
      )
      SELECT
        COUNT(*) FILTER (
          WHERE scheduled_cnt = 0
            AND (last_sender IS NULL OR last_sender != 'customer')
            AND last_activity_at <= NOW() - interval '24 hours'
        ) AS "coldLeads",
        COUNT(*) FILTER (
          WHERE scheduled_cnt = 0
            AND (last_sender IS NULL OR last_sender != 'customer')
            AND last_activity_at <= NOW() - interval '24 hours'
            AND followup_count >= 4
        ) AS "atRiskAutoLost",
        COUNT(*) FILTER (
          WHERE last_sender = 'customer'
        ) AS "waitingOnAi",
        COUNT(*) FILTER (
          WHERE scheduled_cnt > 0
        ) AS "chainHealthy",
        COALESCE(
          (SELECT jsonb_object_agg(r.chain_reason, r.n)
           FROM (SELECT chain_reason, COUNT(*)::int AS n FROM with_reason
                 WHERE chain_reason IS NOT NULL GROUP BY chain_reason) r),
          '{}'::jsonb
        ) AS "chainReasons"
      FROM with_reason;
    `);

    const reasons = emptyReasonCounts();
    let chainBroke = 0;
    let chainStopped = 0;
    const reasonCounts =
      ((mainCountsResult[0] as any)?.chainReasons as Record<string, number>) ||
      {};
    for (const [reason, n] of Object.entries(reasonCounts)) {
      const count = Number(n) || 0;
      if (!isChainReason(reason)) continue;
      if (isBrokenReason(reason)) {
        reasons.broken[reason] += count;
        chainBroke += count;
      } else {
        reasons.stopped[reason] += count;
        chainStopped += count;
      }
    }

    const coldLeads = Number((mainCountsResult[0] as any)?.coldLeads) || 0;
    const atRiskAutoLost =
      Number((mainCountsResult[0] as any)?.atRiskAutoLost) || 0;
    const waitingOnAi = Number((mainCountsResult[0] as any)?.waitingOnAi) || 0;
    const chainHealthy =
      Number((mainCountsResult[0] as any)?.chainHealthy) || 0;

    // Phase 3N P2.2 + 3B owner quantity KPIs
    const phase3Kpis = await this.db.db.execute(sql`
      WITH open_eligible AS (
        SELECT
          l.id,
          l.nfd_due_at,
          l.nurture_delivery_state,
          l.stage_id,
          LOWER(COALESCE(ls.name, '')) AS stage_name
        FROM leads l
        LEFT JOIN lead_stages ls ON ls.id = l.stage_id
        LEFT JOIN conversations c ON c.id = l.conversation_id
        WHERE l.deleted_at IS NULL
          AND l.organization_id = ${organizationId}
          AND (c.blocked_at IS NULL)
          AND (c.deleted_at IS NULL OR c.id IS NULL)
          ${leadAssignAnd}
      ),
      scheduled AS (
        SELECT DISTINCT lead_id
        FROM lead_followups
        WHERE organization_id = ${organizationId}
          AND status = 'scheduled'
      )
      SELECT
        COUNT(*) FILTER (
          WHERE stage_name NOT IN ('won', 'lost')
        ) AS "eligibleOpen",
        COUNT(*) FILTER (
          WHERE stage_name NOT IN ('won', 'lost')
            AND id NOT IN (SELECT lead_id FROM scheduled)
            AND (nfd_due_at IS NULL OR nfd_due_at <= NOW())
        ) AS "eligibleSilentNoPipeline",
        COUNT(*) FILTER (
          WHERE stage_name NOT IN ('won', 'lost')
            AND nurture_delivery_state = 'window_blocked'
        ) AS "windowBlocked",
        COUNT(*) FILTER (
          WHERE stage_name LIKE '%qualif%' OR stage_name = 'qualified'
        ) AS "leadsQualified",
        COUNT(*) FILTER (
          WHERE stage_name IN ('won', 'lost') OR stage_name LIKE '%junk%'
        ) AS "leadsClosedOrJunk",
        (
          SELECT COUNT(*)::int
          FROM lead_followups f
          WHERE f.organization_id = ${organizationId}
            AND f.status = 'scheduled'
            AND f.lead_id IN (
              SELECT id FROM leads
              WHERE deleted_at IS NULL
                AND organization_id = ${organizationId}
                ${followupLeadAssignAnd}
            )
        ) AS "fusPending",
        (
          SELECT COUNT(*)::int
          FROM lead_followups f
          WHERE f.organization_id = ${organizationId}
            AND f.status = 'completed'
            AND f.completed_at >= NOW() - INTERVAL '7 days'
            AND f.lead_id IN (
              SELECT id FROM leads
              WHERE deleted_at IS NULL
                AND organization_id = ${organizationId}
                ${followupLeadAssignAnd}
            )
        ) AS "fusDone7d",
        (
          SELECT COUNT(*)::int
          FROM lead_followups f
          WHERE f.organization_id = ${organizationId}
            AND f.status = 'cancelled'
            AND (
              f.outcome ILIKE '%Auto-healed%'
              OR f.outcome ILIKE '%stuck in scheduled state past due%'
            )
            AND f.updated_at >= NOW() - INTERVAL '7 days'
        ) AS "safetyNetCancelledAutoHeal"
      FROM open_eligible;
    `);

    const k = (phase3Kpis[0] as any) || {};

    return {
      coldLeads,
      scheduledToday,
      overdue,
      atRiskAutoLost,
      waitingOnAi,
      chainHealthy,
      /** Leads that should still get follow-ups and have none scheduled (see chainBrokeReasons). */
      chainBroke,
      /** Leads whose chain ended on purpose (closed stage, stop label, ladder done, cold bucket). */
      chainStopped,
      chainBrokeReasons: reasons.broken,
      chainStoppedReasons: reasons.stopped,
      coldAfterDays: policy.coldAfterDays,
      eligibleOpen: Number(k.eligibleOpen) || 0,
      eligibleSilentNoPipeline: Number(k.eligibleSilentNoPipeline) || 0,
      windowBlocked: Number(k.windowBlocked) || 0,
      leadsQualified: Number(k.leadsQualified) || 0,
      leadsClosedOrJunk: Number(k.leadsClosedOrJunk) || 0,
      fusPending: Number(k.fusPending) || 0,
      fusDone7d: Number(k.fusDone7d) || 0,
      safetyNetCancelledAutoHeal: Number(k.safetyNetCancelledAutoHeal) || 0,
    };
  }

  /** Follow-up policy + AI stop labels — what decides whether an ended chain is stopped or broken. */
  private async loadChainRules(organizationId: string) {
    const [orgRow] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const orgSettings = (orgRow?.settings as Record<string, unknown>) || {};
    return {
      policy: resolveFollowupPolicy(orgSettings),
      stopLabels: cleanStopLabels(orgSettings.aiStopLabels),
    };
  }

  async getColdLeads(
    organizationId: string,
    filters: {
      page?: number;
      limit?: number;
      sort?: string;
      stage?: string;
      channel?: string;
      /** New engine (§10ay): leads with / without a customer type. */
      hasCustomerType?: boolean;
      silentMinHours?: number;
      followupCountMin?: number;
      followupCountMax?: number;
      bucket?: string;
      /** A chain reason, or 'broken' / 'stopped' for every reason of that kind (chain_broke bucket). */
      chainReason?: string;
      waitingOnAi?: boolean;
      search?: string;
    },
    scope?: RequestScope,
  ) {
    const page = Math.max(1, Number(filters.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(filters.limit) || 20));
    const offset = (page - 1) * limit;

    const teamScope = await resolveTeamDataScope(
      this.db.db,
      organizationId,
      scope,
    );
    const leadAssignAnd = assignedUserSqlAnd(
      sql`l.assigned_user_id`,
      teamScope,
    );

    let whereClause = '';
    if (filters.waitingOnAi) {
      whereClause = `WHERE lm.sender_type = 'customer'`;
    } else {
      whereClause = `WHERE COALESCE(lf.scheduled_cnt, 0) = 0
        AND (lm.sender_type IS NULL OR lm.sender_type != 'customer')
        AND COALESCE(lm.last_msg_at, ol.created_at) <= NOW() - interval '24 hours'`;
    }

    // Prepare filter clauses
    let filterClauses = '';

    if (filters.stage) {
      const isUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          filters.stage,
        );
      if (isUuid) {
        filterClauses += ` AND ol.stage_id = '${filters.stage}'`;
      } else {
        filterClauses += ` AND LOWER(ls.name) = LOWER('${filters.stage.replace(/'/g, "''")}')`;
      }
    }

    if (filters.channel) {
      filterClauses += ` AND rcl.channel = '${filters.channel.replace(/'/g, "''")}'`;
    }

    if (filters.hasCustomerType !== undefined) {
      filterClauses += filters.hasCustomerType
        ? ` AND rcl.customer_type IS NOT NULL`
        : ` AND rcl.customer_type IS NULL`;
    }

    if (filters.silentMinHours !== undefined) {
      filterClauses += ` AND rcl.silent_hours >= ${Number(filters.silentMinHours)}`;
    }

    if (filters.followupCountMin !== undefined) {
      filterClauses += ` AND rcl.followup_count >= ${Number(filters.followupCountMin)}`;
    }

    if (filters.followupCountMax !== undefined) {
      filterClauses += ` AND rcl.followup_count <= ${Number(filters.followupCountMax)}`;
    }

    if (filters.bucket) {
      filterClauses += ` AND rcl.bucket = '${filters.bucket.replace(/'/g, "''")}'`;
    }

    const reasonFilter =
      filters.chainReason === 'broken'
        ? CHAIN_REASONS.filter((r) => isBrokenReason(r))
        : filters.chainReason === 'stopped'
          ? CHAIN_REASONS.filter((r) => !isBrokenReason(r))
          : isChainReason(filters.chainReason)
            ? [filters.chainReason]
            : [];
    if (reasonFilter.length) {
      // Values come from CHAIN_REASONS only — never from the request text.
      filterClauses += ` AND rcl.chain_reason IN (${reasonFilter.map((r) => `'${r}'`).join(', ')})`;
    }

    const searchTerm = (filters.search || '').trim().replace(/[%_']/g, '');
    if (searchTerm) {
      filterClauses += ` AND (
        rcl.lead_name ILIKE '%${searchTerm}%'
        OR COALESCE(rcl.customer_phone, '') ILIKE '%${searchTerm}%'
        OR COALESCE(rcl.lead_phone, '') ILIKE '%${searchTerm}%'
      )`;
    }

    // Prepare sort clauses
    let sortClause = 'rcl.silent_hours DESC'; // silent_longest default
    if (filters.sort === 'followup_count_desc') {
      sortClause = 'rcl.followup_count DESC, rcl.silent_hours DESC';
    } else if (filters.sort === 'value_desc') {
      sortClause = 'rcl.lead_value DESC, rcl.silent_hours DESC';
    } else if (filters.sort === 'newest_silent') {
      sortClause = 'rcl.silent_hours ASC';
    } else if (filters.sort === 'no_type_first') {
      sortClause =
        '(CASE WHEN rcl.customer_type IS NULL THEN 0 ELSE 1 END) ASC, rcl.silent_hours DESC';
    }

    const chainRules = await this.loadChainRules(organizationId);
    const query = sql`
      WITH open_leads AS (
        SELECT l.id AS lead_id, l.name AS lead_name, l.phone, l.conversation_id, l.ai_memory, l.value AS lead_value, l.created_at, l.assigned_user_id, l.stage_id, l.customer_data, l.segment_id, l.nurture_delivery_state
        FROM leads l
        LEFT JOIN lead_stages ls ON ls.id = l.stage_id
        WHERE l.deleted_at IS NULL
          AND l.organization_id = ${organizationId}
          AND (ls.name IS NULL OR LOWER(ls.name) NOT IN ('won', 'lost'))
          ${leadAssignAnd}
      ),
      conversations_active AS (
        SELECT c.id AS conversation_id, c.customer_phone, c.ai_status, c.escalated_at, c.labels, c.blocked_at
        FROM conversations c
        WHERE c.deleted_at IS NULL
          AND c.organization_id = ${organizationId}
          AND c.ai_status = 'active'
          AND c.escalated_at IS NULL
      ),
      last_msg AS (
        SELECT DISTINCT ON (m.conversation_id)
          m.conversation_id,
          m.sender_type,
          m.content,
          m.metadata->>'channel' AS channel,
          m.created_at AS last_msg_at
        FROM messages m
        WHERE m.deleted_at IS NULL AND m.is_internal = false AND m.organization_id = ${organizationId}
        ORDER BY m.conversation_id, m.created_at DESC
      ),
      lead_fu AS (
        SELECT
          lead_id,
          COUNT(*) FILTER (WHERE status = 'scheduled') AS scheduled_cnt,
          COUNT(*) FILTER (WHERE status IN ('completed', 'sent', 'responded')) AS completed_cnt,
          ${LAST_CANCEL_OUTCOME_SQL} AS last_cancel_outcome
        FROM lead_followups
        WHERE organization_id = ${organizationId}
        GROUP BY lead_id
      ),
      lead_proc AS (
        SELECT
          lst.lead_id,
          lst.extracted_data,
          lst.facts
        FROM lead_states lst
      ),
      customer_msg_cnt AS (
        SELECT
          m.conversation_id,
          COUNT(*)::int AS cnt,
          MAX(m.created_at) AS last_customer_at
        FROM messages m
        WHERE m.deleted_at IS NULL AND m.is_internal = false AND m.sender_type = 'customer' AND m.organization_id = ${organizationId}
        GROUP BY m.conversation_id
      ),
      last_msg_with_inst AS (
        SELECT DISTINCT ON (m.conversation_id)
          m.conversation_id,
          m.metadata->>'providerInstanceId' AS provider_instance_id
        FROM messages m
        WHERE m.deleted_at IS NULL AND m.is_internal = false AND m.organization_id = ${organizationId}
          AND m.metadata->>'providerInstanceId' IS NOT NULL
        ORDER BY m.conversation_id, m.created_at DESC
      ),
      raw_cold_leads AS (
        SELECT
          ol.lead_id,
          ol.conversation_id,
          ol.lead_name,
          ca.customer_phone,
          ol.phone AS lead_phone,
          ls.name AS stage_name,
          ca.ai_status,
          EXTRACT(EPOCH FROM (NOW() - COALESCE(lm.last_msg_at, ol.created_at))) / 3600 AS silent_hours,
          COALESCE((ol.ai_memory->>'followup_count')::int, 0) AS followup_count,
          COALESCE(lf.completed_cnt, 0) AS completed_cnt,
          COALESCE(lf.scheduled_cnt, 0) AS scheduled_cnt,
          COALESCE(cmc.cnt, 0) AS customer_msg_count,
          lm.content AS last_message_content,
          lm.last_msg_at,
          lm.sender_type AS last_sender_type,
          ol.lead_value,
          COALESCE(
            (
              SELECT m.metadata->>'channel'
              FROM messages m
              WHERE m.conversation_id = ol.conversation_id
                AND m.metadata->>'channel' IN ('whatsapp', 'instagram', 'messenger')
              ORDER BY m.created_at DESC
              LIMIT 1
            ),
            CASE
              WHEN LENGTH(REGEXP_REPLACE(ol.phone, '\D', '', 'g')) >= 15 THEN 'instagram'
              ELSE 'whatsapp'
            END
          ) AS channel,
          seg.label AS customer_type,
          -- 'no_process' bucket removed (§10ay): the new engine has no processes, so every lead
          -- would land there. Silence causes are about the conversation, not a process.
          CASE
            WHEN COALESCE(cmc.cnt, 0) = 0 THEN 'outbound_only'
            WHEN COALESCE(lf.completed_cnt, 0) = 0 THEN 'never_scheduled'
            ELSE 'chain_broke'
          END AS bucket,
          ol.ai_memory,
          ol.customer_data,
          lp.extracted_data,
          lp.facts,
          -- Why an ended chain has no next follow-up (chain_broke bucket only); see followup-chain-state.util.ts.
          CASE
            WHEN COALESCE(cmc.cnt, 0) > 0 AND COALESCE(lf.completed_cnt, 0) > 0 THEN ${chainReasonSql(
              {
                stageKind: sql`ls.kind::text`,
                stageName: sql`ls.name`,
                labels: sql`ca.labels`,
                followupCount: sql`COALESCE((ol.ai_memory->>'followup_count')::int, 0)`,
                lastCustomerAt: sql`cmc.last_customer_at`,
                createdAt: sql`ol.created_at`,
                followupsEnabled: sql`wi.followups_enabled`,
                nurtureDeliveryState: sql`ol.nurture_delivery_state`,
                channel: sql`lm.channel`,
                lastCancelOutcome: sql`lf.last_cancel_outcome`,
                blockedAt: sql`ca.blocked_at`,
              },
              chainRules.policy,
              chainRules.stopLabels,
            )}
          END AS chain_reason
        FROM open_leads ol
        JOIN conversations_active ca ON ca.conversation_id = ol.conversation_id
        LEFT JOIN lead_stages ls ON ls.id = ol.stage_id
        LEFT JOIN last_msg lm ON lm.conversation_id = ol.conversation_id
        LEFT JOIN lead_fu lf ON lf.lead_id = ol.lead_id
        LEFT JOIN lead_proc lp ON lp.lead_id = ol.lead_id
        LEFT JOIN nurture_segments seg ON seg.id = ol.segment_id
        LEFT JOIN customer_msg_cnt cmc ON cmc.conversation_id = ol.conversation_id
        LEFT JOIN last_msg_with_inst lmi ON lmi.conversation_id = ol.conversation_id
        LEFT JOIN whatsapp_instances wi
          ON wi.provider_instance_id = lmi.provider_instance_id
          AND wi.organization_id = ${organizationId}
        ${sql.raw(whereClause)}
          AND COALESCE(wi.ai_mode, 'active') NOT IN ('passive', 'disabled')
      ),
      filtered_cold_leads AS (
        SELECT rcl.*, COUNT(*) OVER() AS total_count
        FROM raw_cold_leads rcl
        LEFT JOIN lead_stages ls ON LOWER(rcl.stage_name) = LOWER(ls.name) AND ls.organization_id = ${organizationId}
        LEFT JOIN open_leads ol ON rcl.lead_id = ol.lead_id
        WHERE 1 = 1
          ${sql.raw(filterClauses)}
      )
      SELECT rcl.lead_id, rcl.conversation_id, rcl.lead_name, rcl.customer_phone, rcl.lead_phone,
        rcl.stage_name, rcl.ai_status, rcl.silent_hours, rcl.followup_count, rcl.completed_cnt,
        rcl.scheduled_cnt, rcl.customer_type,
        rcl.customer_msg_count, rcl.last_message_content, rcl.last_msg_at, rcl.last_sender_type,
        rcl.lead_value, rcl.channel, rcl.bucket, rcl.ai_memory, rcl.customer_data, rcl.extracted_data,
        rcl.facts, rcl.chain_reason, rcl.total_count
      FROM filtered_cold_leads rcl
      ORDER BY ${sql.raw(sortClause)}
      LIMIT ${limit} OFFSET ${offset};
    `;

    const rawRows = await this.db.db.execute(query);
    const itemsList = rawRows as any[];

    const total = Number(itemsList[0]?.total_count) || 0;

    const leadFieldIndex = this.leadFields
      ? await this.leadFields.index(organizationId)
      : undefined;
    const items = itemsList.map((row) => {
      const extracted = (row.extracted_data as Record<string, unknown>) || {};
      const displayPhone = resolveDisplayPhone({
        leadPhone: row.lead_phone,
        conversationCustomerPhone: row.customer_phone,
        extractedData: extracted,
      });
      const leadSummary = buildLeadSummary({
        facts: (row.facts as Record<string, unknown>) || {},
        leadStateData: extracted,
        customerData: (row.customer_data as Record<string, unknown>) || {},
        aiMemory: (row.ai_memory as Partial<AiMemory>) || {},
        phone: row.lead_phone,
        stageName: row.stage_name,
        leadName: row.lead_name,
        index: leadFieldIndex,
      });

      return {
        leadId: row.lead_id,
        conversationId: row.conversation_id,
        leadName: row.lead_name,
        customerPhone: displayPhone || '',
        channel: row.channel as 'whatsapp' | 'instagram' | 'messenger',
        stageName: row.stage_name,
        aiStatus: row.ai_status,
        silentHours: Math.round(Number(row.silent_hours) || 0),
        followupCount: Number(row.followup_count) || 0,
        followupCompleted: Number(row.completed_cnt) || 0,
        hasScheduledFollowup: false,
        customerType: row.customer_type || null,
        lastMessagePreview: row.last_message_content || '',
        lastMessageAt: row.last_msg_at
          ? new Date(row.last_msg_at).toISOString()
          : null,
        lastSenderType: row.last_sender_type || '',
        leadSummary,
        bucket: row.bucket as
          'never_scheduled' | 'chain_broke' | 'outbound_only',
        /** Why an ended chain has no next follow-up (chain_broke bucket only); see followup-chain-state.util.ts. */
        chainReason: isChainReason(row.chain_reason) ? row.chain_reason : null,
        leadValue: Number(row.lead_value) || 0,
      };
    });

    return {
      items,
      filterMeta: {
        total,
        page,
        limit,
        hasMore: offset + limit < total,
      },
    };
  }

  async getColdLeadTimeline(
    organizationId: string,
    leadId: string,
    scope?: RequestScope,
  ) {
    // 1. Load lead and verify access
    const [lead] = await this.db.db
      .select({
        id: leads.id,
        name: leads.name,
        conversationId: leads.conversationId,
        assignedUserId: leads.assignedUserId,
      })
      .from(leads)
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
      )
      .limit(1);

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    const teamScope = await resolveTeamDataScope(
      this.db.db,
      organizationId,
      scope,
    );
    if (!canAccessAssignedUser(teamScope, lead.assignedUserId)) {
      throw new ForbiddenException('You do not have access to this lead');
    }

    const conversationId = lead.conversationId;

    // 2. Fetch lead followups
    const followupsList = await this.db.db
      .select()
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.leadId, leadId),
          eq(leadFollowups.organizationId, organizationId),
        ),
      )
      .orderBy(desc(leadFollowups.createdAt))
      .limit(50);

    // 3. Fetch lead activities
    const activitiesList = await this.db.db
      .select()
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.leadId, leadId),
          eq(leadActivities.organizationId, organizationId),
        ),
      )
      .orderBy(desc(leadActivities.createdAt))
      .limit(50);

    // 4. Fetch messages
    const msgEvents = conversationId
      ? await this.db.db
          .select({
            senderType: messages.senderType,
            content: messages.content,
            createdAt: messages.createdAt,
            isInternal: messages.isInternal,
          })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, conversationId),
              isNull(messages.deletedAt),
            ),
          )
          .orderBy(desc(messages.createdAt))
          .limit(30)
      : [];

    // 5. Build timeline events
    const timeline: any[] = [];

    // Add follow-ups to timeline
    for (const f of followupsList) {
      if (
        f.status === 'completed' ||
        f.status === 'sent' ||
        f.status === 'responded'
      ) {
        timeline.push({
          type: 'followup_sent',
          at: (f.completedAt || f.updatedAt || new Date()).toISOString(),
          title: 'Follow-up Sent',
          detail: f.outcome || f.subject,
        });
      } else if (f.status === 'scheduled') {
        timeline.push({
          type: 'followup_scheduled',
          at: f.dueAt.toISOString(),
          title: 'Follow-up Scheduled',
          detail:
            f.subject + (f.plannedMessage ? ` ("${f.plannedMessage}")` : ''),
        });
      } else if (f.status === 'cancelled') {
        timeline.push({
          type: 'followup_cancelled',
          at: (f.updatedAt || new Date()).toISOString(),
          title: 'Follow-up Cancelled',
          detail: f.subject,
        });
      } else if (f.status === 'snoozed') {
        timeline.push({
          type: 'followup_snoozed',
          at: (f.updatedAt || new Date()).toISOString(),
          title: 'Follow-up Snoozed',
          detail: `Snoozed until: ${f.snoozedUntil ? f.snoozedUntil.toLocaleString() : 'next window'}`,
        });
      }
    }

    // Add activities to timeline
    for (const act of activitiesList) {
      timeline.push({
        type: act.type,
        at: act.createdAt.toISOString(),
        title: formatActivityTitle(act.type),
        detail: act.description,
      });
    }

    // Add messages to timeline
    for (const msg of msgEvents) {
      let title = 'Message';
      let type = 'message';
      if (msg.senderType === 'customer') {
        title = 'Customer message';
        type = 'customer_message';
      } else if (msg.senderType === 'user') {
        title = 'Agent reply';
        type = 'agent_reply';
      } else if (msg.senderType === 'ai') {
        title = 'AI reply';
        type = 'ai_reply';
      } else if (msg.isInternal) {
        title = 'System Guidance';
        type = 'hint';
      }

      timeline.push({
        type,
        at: msg.createdAt.toISOString(),
        title,
        detail: msg.content,
      });
    }

    // Sort timeline events by date descending
    timeline.sort(
      (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
    );

    return {
      leadId,
      leadName: lead.name,
      conversationId,
      timeline,
    };
  }

  async forceFollowup(
    organizationId: string,
    leadId: string,
    body: { subject?: string; plannedMessage?: string; dueAt?: Date },
    scope?: RequestScope,
  ) {
    // 1. Fetch lead to ensure organization matching and access
    const [lead] = await this.db.db
      .select({
        id: leads.id,
        name: leads.name,
        conversationId: leads.conversationId,
        aiMemory: leads.aiMemory,
        assignedUserId: leads.assignedUserId,
      })
      .from(leads)
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
      )
      .limit(1);

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    const teamScope = await resolveTeamDataScope(
      this.db.db,
      organizationId,
      scope,
    );
    if (!canAccessAssignedUser(teamScope, lead.assignedUserId)) {
      throw new ForbiddenException('You do not have access to this lead');
    }

    const aiMemory = lead.aiMemory || {};
    const subject =
      body.subject || aiMemory.next_action || 'Manual Force Follow-up';

    let plannedMessage =
      body.plannedMessage !== undefined
        ? body.plannedMessage
        : aiMemory.planned_message || null;

    if (!plannedMessage || isGenericPlannedMessage(plannedMessage)) {
      plannedMessage = await this.messageGenerator.generatePlannedMessage(
        organizationId,
        leadId,
        lead.conversationId || '',
      );
    }

    // Create followup and queue job
    return this.followupsService.createFollowup(
      organizationId,
      {
        leadId,
        type: 'human_initiated',
        subject,
        plannedMessage,
        aiRationale:
          'Force Follow-up triggered by owner/agent from monitor board',
        dueAt: body.dueAt ?? new Date(),
      },
      scope,
    );
  }

  /**
   * Phase 3B — bulk nudge (force FU) for up to 25 leads.
   * Spreads due times with WhatsApp-safe jitter so we don't blast the instance.
   */
  async bulkNudge(
    organizationId: string,
    leadIds: string[],
    scope?: RequestScope,
  ): Promise<{
    nudged: number;
    failed: Array<{ leadId: string; error: string }>;
  }> {
    const ids = [...new Set((leadIds || []).filter(Boolean))].slice(0, 25);
    let nudged = 0;
    const failed: Array<{ leadId: string; error: string }> = [];
    for (let i = 0; i < ids.length; i++) {
      const leadId = ids[i];
      try {
        await this.forceFollowup(
          organizationId,
          leadId,
          { dueAt: jitteredDueAtImmediate(i) },
          scope,
        );
        nudged++;
      } catch (err: any) {
        failed.push({ leadId, error: err?.message || 'nudge failed' });
      }
    }
    return { nudged, failed };
  }
}
