import {
  ledgerMonthlyRevenue,
  ledgerValueByUser,
  ledgerWonTotals,
  salesLedgerOn,
} from '../sales/sales-revenue.util.js';
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  leads,
  leadProducts,
  products,
  users,
  conversations,
  messages,
  productCategories,
  organizationMemberships,
  leadStages,
} from '../../core/database/schema';
import { eq, and, isNull, sql, inArray } from 'drizzle-orm';
import { createHash } from 'crypto';
import { RedisService } from '../../core/redis/redis.service.js';
import { swrCache } from '../../core/redis/swr-cache.util.js';
import { LeadFieldInsightsService } from '../leads/filter/lead-field-insights.service.js';
import { LeadQueryDto } from '../leads/dto/lead-query.dto.js';
import {
  assignedUserCondition,
  assignedUserSqlAnd,
  resolveTeamDataScope,
  type TeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import {
  loadOrgTimezone,
  zonedDayBounds,
} from '../../shared/utils/org-timezone.util.js';

/** Dashboard polls every 60s; SWR keeps every poll a Redis read. */
const DASHBOARD_SWR = { freshSeconds: 60, maxAgeSeconds: 120 };
const REDIS_KEY_PREFIX = 'analytics:v1:';

/** Results depend only on org + visible assignees, so users with the same scope share one entry. */
function scopeCacheKey(scope: TeamDataScope): string {
  if (scope.unrestricted) return 'org';
  const ids = [...scope.assignedUserIds].sort().join(',');
  return createHash('sha1')
    .update(`${scope.includeUnassigned ? 1 : 0}|${ids}`)
    .digest('hex')
    .slice(0, 16);
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly leadFieldInsightsService: LeadFieldInsightsService,
    private readonly redis: RedisService,
  ) {}

  private async cachedByScope<T>(
    kind: string,
    organizationId: string,
    userId: string,
    role: string,
    forceMine: boolean,
    compute: (scope: TeamDataScope) => Promise<T>,
  ): Promise<T> {
    const scope = await this.resolveScope(
      organizationId,
      userId,
      role,
      forceMine,
    );
    return swrCache(
      this.redis,
      `${REDIS_KEY_PREFIX}${kind}:${organizationId}:${scopeCacheKey(scope)}`,
      DASHBOARD_SWR,
      () => compute(scope),
    );
  }

  private async resolveScope(
    organizationId: string,
    userId: string,
    role: string,
    forceMine = false,
  ): Promise<TeamDataScope> {
    if (forceMine || role === 'agent') {
      return {
        unrestricted: false,
        assignedUserIds: [userId],
        includeUnassigned: false,
      };
    }
    return resolveTeamDataScope(this.databaseService.db, organizationId, {
      userId,
      role,
    });
  }

  /**
   * Helper to verify if role can access manager-level team aggregates
   */
  private isManager(role: string): boolean {
    return ['owner', 'admin', 'manager'].includes(role);
  }

  /**
   * 1. GET KEY KPI SUMMARY METRICS
   */
  async getSummary(
    organizationId: string,
    userId: string,
    role: string,
    forceMine = false,
  ) {
    return this.cachedByScope(
      'summary',
      organizationId,
      userId,
      role,
      forceMine,
      (scope) => this.computeSummary(organizationId, scope),
    );
  }

  private async computeSummary(
    organizationId: string,
    teamScope: TeamDataScope,
  ) {
    const leadConditions = [
      eq(leads.organizationId, organizationId),
      isNull(leads.deletedAt),
    ];
    const leadAssign = assignedUserCondition(leads.assignedUserId, teamScope);
    if (leadAssign) leadConditions.push(leadAssign);
    const leadWhere = and(...leadConditions);

    const messageConditions = [
      eq(messages.organizationId, organizationId),
      isNull(messages.deletedAt),
    ];
    const convAssign = assignedUserCondition(
      conversations.assignedUserId,
      teamScope,
    );
    if (convAssign) {
      const agentConvSubquery = this.databaseService.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, organizationId),
            isNull(conversations.deletedAt),
            convAssign,
          ),
        );
      messageConditions.push(
        sql`${messages.conversationId} in ${agentConvSubquery}`,
      );
    }
    const messageWhere = and(...messageConditions);

    const [leadAgg, msgAgg, responseTimeResult] = await Promise.all([
      this.databaseService.db
        .select({
          totalLeads: sql<number>`count(*)::int`,
          wonLeads: sql<number>`count(*) FILTER (WHERE ${leadStages.kind} = 'won')::int`,
          lostLeads: sql<number>`count(*) FILTER (WHERE ${leadStages.kind} = 'lost')::int`,
          totalWonValue: sql<number>`coalesce(sum(${leads.value}) FILTER (WHERE ${leadStages.kind} = 'won'), 0)::float`,
          totalPipelineValue: sql<number>`coalesce(sum(${leads.value}), 0)::float`,
        })
        .from(leads)
        .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
        .where(leadWhere)
        .then((rows) => rows[0]),
      this.databaseService.db
        .select({
          totalMessages: sql<number>`count(*)::int`,
          aiMessages: sql<number>`count(*) FILTER (WHERE ${messages.senderType} = 'ai')::int`,
        })
        .from(messages)
        .where(messageWhere)
        .then((rows) => rows[0]),
      this.databaseService.db.execute(sql`
        WITH message_pairs AS (
          SELECT
            m.sender_type,
            m.created_at,
            LEAD(m.sender_type) OVER (PARTITION BY m.conversation_id ORDER BY m.created_at ASC) as next_sender_type,
            LEAD(m.created_at) OVER (PARTITION BY m.conversation_id ORDER BY m.created_at ASC) as next_created_at
          FROM messages m
          INNER JOIN conversations c ON m.conversation_id = c.id
          WHERE m.organization_id = ${organizationId}
            AND c.organization_id = ${organizationId}
            AND c.deleted_at IS NULL
            AND m.deleted_at IS NULL
            AND COALESCE(m.is_internal, false) = false
            AND m.sender_type IN ('customer', 'user', 'ai')
            AND m.created_at >= NOW() - INTERVAL '7 days'
            ${assignedUserSqlAnd(sql`c.assigned_user_id`, teamScope)}
        )
        SELECT
          AVG(EXTRACT(EPOCH FROM (next_created_at - created_at)))::float as avg_seconds
        FROM message_pairs
        WHERE sender_type = 'customer'
          AND next_sender_type IN ('user', 'ai')
      `),
    ]);

    const totalLeads = leadAgg?.totalLeads || 0;
    const wonLeads = leadAgg?.wonLeads || 0;
    const lostLeads = leadAgg?.lostLeads || 0;
    // Sales ledger on (S1): revenue = the org's recorded sales, not the value of Won leads.
    const totalWonValue = (await salesLedgerOn(this.databaseService.db, organizationId))
      ? (await ledgerWonTotals(this.databaseService.db, organizationId, teamScope)).value
      : leadAgg?.totalWonValue || 0;
    const totalPipelineValue = leadAgg?.totalPipelineValue || 0;
    const closedCount = wonLeads + lostLeads;
    const conversionRate =
      closedCount > 0 ? Math.round((wonLeads / closedCount) * 100) : 0;
    const totalMessages = msgAgg?.totalMessages || 0;
    const aiMessages = msgAgg?.aiMessages || 0;
    const aiHandledRate =
      totalMessages > 0 ? Math.round((aiMessages / totalMessages) * 100) : 0;
    const responseRows = ((responseTimeResult as any)?.rows ||
      responseTimeResult ||
      []) as any[];
    const avgResponseTimeSeconds = Number(
      responseRows[0]?.avg_seconds || responseRows[0]?.AVG_SECONDS || 0,
    );
    const avgResponseTimeMinutes =
      Math.round((avgResponseTimeSeconds / 60) * 10) / 10;

    return {
      totalLeads,
      wonLeads,
      lostLeads,
      conversionRate,
      totalWonValue,
      totalPipelineValue,
      aiHandledRate,
      avgResponseTimeMinutes,
    };
  }

  /**
   * 2. GET LEAD OVERVIEW (Stages & Daily Creations)
   */
  async getLeadsOverview(
    organizationId: string,
    userId: string,
    role: string,
    forceMine = false,
  ) {
    return this.cachedByScope(
      'leads',
      organizationId,
      userId,
      role,
      forceMine,
      (scope) => this.computeLeadsOverview(organizationId, scope),
    );
  }

  private async computeLeadsOverview(
    organizationId: string,
    teamScope: TeamDataScope,
  ) {
    const conditions = [
      eq(leads.organizationId, organizationId),
      isNull(leads.deletedAt),
    ];
    const leadAssign = assignedUserCondition(leads.assignedUserId, teamScope);
    if (leadAssign) conditions.push(leadAssign);
    const whereClause = and(...conditions);

    // Count by stage
    const stageCounts = await this.databaseService.db
      .select({
        stage: leadStages.name,
        stageId: leads.stageId,
        count: sql<number>`count(*)::int`,
        value: sql<number>`coalesce(sum(${leads.value}), 0.00)::float`,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(whereClause)
      .groupBy(leadStages.name, leads.stageId);

    // Count created in last 30 days, grouped by the org's calendar day
    const tz = await loadOrgTimezone(this.databaseService.db, organizationId);
    const today = sql`(now() AT TIME ZONE ${tz})::date`;
    // Aggregate only leads from the displayed window (index range on created_at),
    // then pad the empty days from the series.
    const last30DaysQuery = sql`
      SELECT 
        d.day::date as date,
        COALESCE(c.count, 0)::int as count
      FROM generate_series(
        ${today} - INTERVAL '30 days',
        ${today},
        '1 day'
      ) d(day)
      LEFT JOIN (
        SELECT (l.created_at AT TIME ZONE ${tz})::date AS day, COUNT(*)::int AS count
        FROM leads l
        WHERE l.organization_id = ${organizationId}
          AND l.deleted_at IS NULL
          AND l.created_at >= ((${today} - INTERVAL '30 days') AT TIME ZONE ${tz})
          ${assignedUserSqlAnd(sql`l.assigned_user_id`, teamScope)}
        GROUP BY 1
      ) c ON c.day = d.day::date
      ORDER BY d.day ASC
    `;
    const dailyCreations: any =
      await this.databaseService.db.execute(last30DaysQuery);

    return {
      stageCounts,
      dailyCreations,
    };
  }

  /**
   * 3. SALES OVERVIEW
   */
  async getSalesOverview(organizationId: string, userId: string, role: string) {
    return this.cachedByScope(
      'sales',
      organizationId,
      userId,
      role,
      false,
      (scope) => this.computeSalesOverview(organizationId, scope),
    );
  }

  private async computeSalesOverview(
    organizationId: string,
    teamScope: TeamDataScope,
  ) {
    const conditions = [
      eq(leads.organizationId, organizationId),
      isNull(leads.deletedAt),
    ];
    const leadAssign = assignedUserCondition(leads.assignedUserId, teamScope);
    if (leadAssign) conditions.push(leadAssign);
    const whereClause = and(...conditions);

    // Revenue by month/week (last 6 months), in the org's calendar months
    const tz = await loadOrgTimezone(this.databaseService.db, organizationId);
    const today = sql`(now() AT TIME ZONE ${tz})::date`;
    // Same windowing as daily creations: only won leads created since the first displayed month.
    const monthlyRevenueQuery = sql`
      SELECT 
        to_char(d.month, 'Mon YYYY') as month,
        COALESCE(r.won_count, 0)::int as won_count,
        COALESCE(r.revenue, 0.00)::float as revenue
      FROM generate_series(
        date_trunc('month', ${today}) - INTERVAL '5 months',
        date_trunc('month', ${today}),
        '1 month'
      ) d(month)
      LEFT JOIN (
        SELECT
          date_trunc('month', l.created_at AT TIME ZONE ${tz})::date AS month,
          COUNT(*)::int AS won_count,
          SUM(l.value) AS revenue
        FROM leads l
        WHERE l.organization_id = ${organizationId}
          AND l.deleted_at IS NULL
          AND l.stage_id IN (SELECT id FROM lead_stages WHERE organization_id = ${organizationId} AND kind = 'won')
          AND l.created_at >= (
            (date_trunc('month', ${today}) - INTERVAL '5 months')::date::timestamp
            AT TIME ZONE ${tz}
          )
          ${assignedUserSqlAnd(sql`l.assigned_user_id`, teamScope)}
        GROUP BY 1
      ) r ON r.month = d.month::date
      ORDER BY d.month ASC
    `;
    const monthlyRevenue: any = (await salesLedgerOn(this.databaseService.db, organizationId))
      ? await ledgerMonthlyRevenue(this.databaseService.db, organizationId, teamScope, tz)
      : await this.databaseService.db.execute(monthlyRevenueQuery);

    // Sales Pipeline (values by stage)
    const pipelineValue = await this.databaseService.db
      .select({
        stage: leadStages.name,
        stageId: leads.stageId,
        totalValue: sql<number>`coalesce(sum(${leads.value}), 0.00)::float`,
        count: sql<number>`count(*)::int`,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(whereClause)
      .groupBy(leadStages.name, leads.stageId);

    return {
      monthlyRevenue,
      pipelineValue,
    };
  }

  /**
   * 5. PRODUCT PERFORMANCE & INQUIRIES
   */
  async getProductPerformance(
    organizationId: string,
    userId: string,
    role: string,
  ) {
    return this.cachedByScope(
      'products',
      organizationId,
      userId,
      role,
      false,
      (scope) => this.computeProductPerformance(organizationId, scope),
    );
  }

  private async computeProductPerformance(
    organizationId: string,
    teamScope: TeamDataScope,
  ) {
    const leadAssign = assignedUserCondition(leads.assignedUserId, teamScope);

    const results = await this.databaseService.db
      .select({
        productId: leadProducts.productId,
        productName: products.name,
        categoryName: productCategories.name,
        quantity: sql<number>`sum(${leadProducts.quantity})::int`,
        totalValue: sql<number>`sum(${leads.value})::float`,
        leadCount: sql<number>`count(distinct ${leads.id})::int`,
      })
      .from(leadProducts)
      .innerJoin(products, eq(leadProducts.productId, products.id))
      .innerJoin(leads, eq(leadProducts.leadId, leads.id))
      .leftJoin(
        productCategories,
        eq(products.categoryId, productCategories.id),
      )
      .where(
        and(
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
          leadAssign ?? sql`true`,
        ),
      )
      .groupBy(leadProducts.productId, products.name, productCategories.name)
      .orderBy(sql`sum(${leadProducts.quantity}) desc`)
      .limit(10);

    return results;
  }

  /**
   * 6. TEAM PERFORMANCE (MANAGER ONLY)
   */
  async getTeamPerformance(
    organizationId: string,
    userId: string,
    role: string,
    forceMine = false,
  ) {
    return this.cachedByScope(
      'team',
      organizationId,
      userId,
      role,
      forceMine,
      (scope) => this.computeTeamPerformance(organizationId, scope),
    );
  }

  private async computeTeamPerformance(
    organizationId: string,
    teamScope: TeamDataScope,
  ) {
    const queryConditions = [
      eq(organizationMemberships.organizationId, organizationId),
    ];
    if (!teamScope.unrestricted) {
      const ids = teamScope.assignedUserIds;
      queryConditions.push(ids.length ? inArray(users.id, ids) : sql`false`);
    }

    const teamStats = await this.databaseService.db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        role: organizationMemberships.role,
        totalLeads: sql<number>`count(distinct ${leads.id})::int`,
        wonLeads: sql<number>`count(distinct case when ${leadStages.kind} = 'won' then ${leads.id} end)::int`,
        lostLeads: sql<number>`count(distinct case when ${leadStages.kind} = 'lost' then ${leads.id} end)::int`,
        totalWonValue: sql<number>`coalesce(sum(case when ${leadStages.kind} = 'won' then ${leads.value} else 0 end), 0.00)::float`,
      })
      .from(users)
      .innerJoin(
        organizationMemberships,
        eq(organizationMemberships.userId, users.id),
      )
      .leftJoin(
        leads,
        and(eq(users.id, leads.assignedUserId), isNull(leads.deletedAt)),
      )
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(and(...queryConditions))
      .groupBy(users.id, users.name, users.email, organizationMemberships.role);

    // Response times per user
    const responseTimeQuery = sql`
      WITH message_pairs AS (
        SELECT
          m.conversation_id,
          c.assigned_user_id,
          m.sender_type,
          m.created_at,
          LEAD(m.sender_type) OVER (PARTITION BY m.conversation_id ORDER BY m.created_at ASC) as next_sender_type,
          LEAD(m.created_at) OVER (PARTITION BY m.conversation_id ORDER BY m.created_at ASC) as next_created_at
        FROM messages m
        INNER JOIN conversations c ON m.conversation_id = c.id
        WHERE m.organization_id = ${organizationId}
          AND c.organization_id = ${organizationId}
          AND c.deleted_at IS NULL
          AND m.deleted_at IS NULL
          AND COALESCE(m.is_internal, false) = false
          AND m.sender_type IN ('customer', 'user', 'ai')
          AND m.created_at >= NOW() - INTERVAL '7 days'
          ${assignedUserSqlAnd(sql`c.assigned_user_id`, teamScope)}
      )
      SELECT 
        assigned_user_id as user_id,
        AVG(EXTRACT(EPOCH FROM (next_created_at - created_at)))::float as avg_seconds
      FROM message_pairs
      WHERE sender_type = 'customer'
        AND next_sender_type IN ('user', 'ai')
        AND assigned_user_id IS NOT NULL
      GROUP BY assigned_user_id
    `;
    const responseTimeResult: any =
      await this.databaseService.db.execute(responseTimeQuery);
    const responseTimes: any[] = (responseTimeResult?.rows ||
      responseTimeResult ||
      []) as any[];

    // Map response times back to stats
    const responseTimeMap = new Map<string, number>();
    responseTimes.forEach((row: any) => {
      responseTimeMap.set(
        String(row.user_id || row.USER_ID || ''),
        Number(row.avg_seconds || row.AVG_SECONDS || 0),
      );
    });

    const ledgerByUser = (await salesLedgerOn(this.databaseService.db, organizationId))
      ? await ledgerValueByUser(this.databaseService.db, organizationId)
      : null;
    const enrichedStats = teamStats.map((rawStats) => {
      const userStats = ledgerByUser
        ? { ...rawStats, totalWonValue: ledgerByUser.get(rawStats.userId) ?? 0 }
        : rawStats;
      const avgSecs = responseTimeMap.get(userStats.userId) || 0;
      const closed = userStats.wonLeads + userStats.lostLeads;
      const conversionRate =
        closed > 0 ? Math.round((userStats.wonLeads / closed) * 100) : 0;
      return {
        ...userStats,
        conversionRate,
        avgResponseTimeMinutes: Math.round((avgSecs / 60) * 10) / 10,
      };
    });

    return enrichedStats;
  }

  /**
   * 7. GET RECENT CONVERSATIONS WITH LAST MESSAGE
   */
  async getRecentConversations(
    organizationId: string,
    userId: string,
    role: string,
    forceMine = false,
  ) {
    return this.cachedByScope(
      'recent',
      organizationId,
      userId,
      role,
      forceMine,
      (scope) => this.computeRecentConversations(organizationId, scope),
    );
  }

  private async computeRecentConversations(
    organizationId: string,
    teamScope: TeamDataScope,
  ) {
    const conditions = [
      eq(conversations.organizationId, organizationId),
      isNull(conversations.deletedAt),
    ];
    const convAssign = assignedUserCondition(
      conversations.assignedUserId,
      teamScope,
    );
    if (convAssign) conditions.push(convAssign);
    const whereClause = and(...conditions);

    const items = await this.databaseService.db
      .select({
        id: conversations.id,
        customerPhone: conversations.customerPhone,
        status: conversations.status,
        lastMessageAt: conversations.lastMessageAt,
        assignedUserId: conversations.assignedUserId,
        assignedUserName: users.name,
      })
      .from(conversations)
      .leftJoin(users, eq(conversations.assignedUserId, users.id))
      .where(whereClause)
      .orderBy(
        sql`${conversations.lastMessageAt} desc nulls last, ${conversations.createdAt} desc`,
      )
      .limit(5);

    if (items.length === 0) return [];

    const lastMsgs = await this.databaseService.db.execute(sql`
      SELECT DISTINCT ON (conversation_id)
        conversation_id, content, sender_type, created_at
      FROM messages
      WHERE conversation_id IN (${sql.join(
        items.map((c) => sql`${c.id}`),
        sql`, `,
      )})
        AND deleted_at IS NULL
      ORDER BY conversation_id, created_at DESC
    `);
    const lastByConv = new Map<string, any>();
    for (const row of ((lastMsgs as any)?.rows || lastMsgs || []) as any[]) {
      lastByConv.set(row.conversation_id, {
        content: row.content,
        senderType: row.sender_type,
        createdAt: row.created_at,
      });
    }

    return items.map((conv) => ({
      ...conv,
      lastMessage: lastByConv.get(conv.id) || null,
    }));
  }

  /**
   * Dynamic extraction-based insights from org filter catalog (goal schemas + custom intents).
   */
  async getLeadsExtractionInsights(
    organizationId: string,
    userId: string,
    role: string,
    full = false,
    query?: LeadQueryDto,
  ) {
    return this.leadFieldInsightsService.getInsights(
      organizationId,
      userId,
      role,
      { full, query },
    );
  }

  async getPhotoGalleryInsights(
    organizationId: string,
    userId: string,
    role: string,
    full = false,
  ) {
    return this.leadFieldInsightsService.getPhotoInsights(
      organizationId,
      userId,
      role,
      { full },
    );
  }

  /**
   * Ops dashboards pack for Performance hub (priority, follow-ups, broadcast, customers).
   * Agents are always scoped to their assigned leads/conversations.
   */
  async getOpsDashboards(
    organizationId: string,
    userId: string,
    role: string,
    forceMine = false,
  ) {
    const teamScope = await this.resolveScope(
      organizationId,
      userId,
      role,
      forceMine,
    );
    const leadConditions = [
      eq(leads.organizationId, organizationId),
      isNull(leads.deletedAt),
    ];
    const leadAssign = assignedUserCondition(leads.assignedUserId, teamScope);
    if (leadAssign) leadConditions.push(leadAssign);
    const leadWhere = and(...leadConditions);

    // Priority buckets
    const priorityRows = await this.databaseService.db
      .select({
        priority: leads.priority,
        count: sql<number>`count(*)::int`,
      })
      .from(leads)
      .where(leadWhere)
      .groupBy(leads.priority);

    const priorityCounts: Record<string, number> = {
      low: 0,
      medium: 0,
      high: 0,
      urgent: 0,
      unset: 0,
    };
    for (const row of priorityRows) {
      const key = (row.priority || 'unset').toString().toLowerCase();
      if (key in priorityCounts) priorityCounts[key] += row.count;
      else priorityCounts.unset += row.count;
    }

    // Lead tag counts (from leads.tags jsonb array when present)
    const tagRows = await this.databaseService.db.execute(sql`
      SELECT lower(tag) AS tag, count(*)::int AS count
      FROM ${leads} l
      CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(l.tags, '[]'::jsonb)) AS tag
      WHERE l.organization_id = ${organizationId}
        AND l.deleted_at IS NULL
        ${assignedUserSqlAnd(sql`l.assigned_user_id`, teamScope)}
      GROUP BY 1
      ORDER BY count DESC
      LIMIT 50
    `);

    // Follow-ups aggregates
    const { start: todayStart, end: tomorrow } = zonedDayBounds(
      new Date(),
      await loadOrgTimezone(this.databaseService.db, organizationId),
    );

    const followupBase = sql`
      FROM lead_followups f
      LEFT JOIN leads l ON l.id = f.lead_id
      WHERE f.organization_id = ${organizationId}
        AND l.deleted_at IS NULL
        ${assignedUserSqlAnd(sql`l.assigned_user_id`, teamScope)}
    `;

    const [fuTotals] = await this.databaseService.db.execute(sql`
      SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE f.status = 'scheduled')::int AS scheduled,
        count(*) FILTER (WHERE f.status = 'completed')::int AS completed,
        count(*) FILTER (WHERE f.status = 'scheduled' AND f.due_at >= ${todayStart.toISOString()} AND f.due_at < ${tomorrow.toISOString()})::int AS today,
        count(*) FILTER (WHERE f.status = 'scheduled' AND f.due_at < ${todayStart.toISOString()})::int AS overdue
      ${followupBase}
    `);

    const fuByUser = await this.databaseService.db.execute(sql`
      SELECT
        coalesce(u.name, 'Unassigned') AS name,
        coalesce(f.assigned_to_id::text, 'unassigned') AS user_id,
        count(*)::int AS count,
        count(*) FILTER (WHERE f.status = 'scheduled' AND f.due_at >= ${todayStart.toISOString()} AND f.due_at < ${tomorrow.toISOString()})::int AS today
      FROM lead_followups f
      LEFT JOIN leads l ON l.id = f.lead_id
      LEFT JOIN users u ON u.id = f.assigned_to_id
      WHERE f.organization_id = ${organizationId}
        AND l.deleted_at IS NULL
        ${assignedUserSqlAnd(sql`l.assigned_user_id`, teamScope)}
      GROUP BY 1, 2
      ORDER BY count DESC
      LIMIT 30
    `);

    // Broadcast: outbound messages tagged broadcast + customer replies after
    const [broadcastStats] = await this.databaseService.db.execute(sql`
      WITH b AS (
        SELECT m.id, m.conversation_id, m.created_at
        FROM messages m
        INNER JOIN conversations c ON c.id = m.conversation_id
        WHERE c.organization_id = ${organizationId}
          AND c.deleted_at IS NULL
          AND m.deleted_at IS NULL
          AND (m.metadata->>'broadcast') = 'true'
          ${assignedUserSqlAnd(sql`c.assigned_user_id`, teamScope)}
      ),
      replies AS (
        SELECT DISTINCT b.conversation_id
        FROM b
        INNER JOIN messages m2 ON m2.conversation_id = b.conversation_id
        WHERE m2.deleted_at IS NULL
          AND m2.sender_type = 'customer'
          AND m2.created_at > b.created_at
      )
      SELECT
        (SELECT count(*)::int FROM b) AS sent,
        (SELECT count(*)::int FROM replies) AS replied_conversations,
        (SELECT count(DISTINCT conversation_id)::int FROM b) AS conversations
    `);

    const broadcastPipeline = await this.databaseService.db.execute(sql`
      WITH b AS (
        SELECT DISTINCT m.conversation_id
        FROM messages m
        INNER JOIN conversations c ON c.id = m.conversation_id
        WHERE c.organization_id = ${organizationId}
          AND c.deleted_at IS NULL
          AND m.deleted_at IS NULL
          AND (m.metadata->>'broadcast') = 'true'
          ${assignedUserSqlAnd(sql`c.assigned_user_id`, teamScope)}
      ),
      replied AS (
        SELECT DISTINCT b.conversation_id
        FROM b
        INNER JOIN messages m2 ON m2.conversation_id = b.conversation_id
        WHERE m2.deleted_at IS NULL
          AND m2.sender_type = 'customer'
      )
      SELECT coalesce(ls.name, 'No stage') AS stage, count(*)::int AS count
      FROM replied r
      INNER JOIN conversations c ON c.id = r.conversation_id
      LEFT JOIN leads l ON l.id = c.active_lead_id AND l.deleted_at IS NULL
      LEFT JOIN lead_stages ls ON ls.id = l.stage_id
      GROUP BY 1
      ORDER BY count DESC
    `);

    // Follow-up reply pipeline: completed FUs with a customer reply vs not
    const fuReply = await this.databaseService.db.execute(sql`
      WITH sent AS (
        SELECT f.id, f.lead_id, f.conversation_id, f.completed_at, f.due_at
        FROM lead_followups f
        LEFT JOIN leads l ON l.id = f.lead_id
        WHERE f.organization_id = ${organizationId}
          AND l.deleted_at IS NULL
          AND f.status IN ('completed', 'scheduled')
          ${assignedUserSqlAnd(sql`l.assigned_user_id`, teamScope)}
      ),
      with_reply AS (
        SELECT s.id, s.lead_id
        FROM sent s
        INNER JOIN messages m ON m.conversation_id = s.conversation_id
        WHERE m.deleted_at IS NULL
          AND m.sender_type = 'customer'
          AND m.created_at >= coalesce(s.completed_at, s.due_at)
      )
      SELECT
        (SELECT count(*)::int FROM sent) AS followups,
        (SELECT count(DISTINCT id)::int FROM with_reply) AS replied,
        (SELECT count(*)::int FROM sent) - (SELECT count(DISTINCT id)::int FROM with_reply) AS not_replied
    `);

    const fuReplyPipeline = await this.databaseService.db.execute(sql`
      WITH sent AS (
        SELECT f.id, f.lead_id, f.conversation_id, f.completed_at, f.due_at
        FROM lead_followups f
        LEFT JOIN leads l ON l.id = f.lead_id
        WHERE f.organization_id = ${organizationId}
          AND l.deleted_at IS NULL
          AND f.status IN ('completed', 'scheduled')
          ${assignedUserSqlAnd(sql`l.assigned_user_id`, teamScope)}
      ),
      with_reply AS (
        SELECT DISTINCT s.lead_id
        FROM sent s
        INNER JOIN messages m ON m.conversation_id = s.conversation_id
        WHERE m.deleted_at IS NULL
          AND m.sender_type = 'customer'
          AND m.created_at >= coalesce(s.completed_at, s.due_at)
      )
      SELECT coalesce(ls.name, 'No stage') AS stage, count(*)::int AS count
      FROM with_reply wr
      INNER JOIN leads l ON l.id = wr.lead_id
      LEFT JOIN lead_stages ls ON ls.id = l.stage_id
      GROUP BY 1
      ORDER BY count DESC
    `);

    // Customers / leads
    const [customerLead] = await this.databaseService.db
      .select({
        leads: sql<number>`count(*)::int`,
        withPhone: sql<number>`count(*) FILTER (WHERE ${leads.phone} IS NOT NULL AND ${leads.phone} <> '')::int`,
      })
      .from(leads)
      .where(leadWhere);

    const rowsOf = (result: any): any[] =>
      Array.isArray(result) ? result : (result?.rows ?? []);

    return {
      priorityCounts,
      tagCounts: rowsOf(tagRows).map((r) => ({
        tag: r.tag,
        count: Number(r.count) || 0,
      })),
      followups: {
        ...(rowsOf(fuTotals)[0] || {}),
        byUser: rowsOf(fuByUser).map((r) => ({
          userId: r.user_id,
          name: r.name,
          count: Number(r.count) || 0,
          today: Number(r.today) || 0,
        })),
        replies: rowsOf(fuReply)[0] || {
          followups: 0,
          replied: 0,
          not_replied: 0,
        },
        replyPipeline: rowsOf(fuReplyPipeline).map((r) => ({
          stage: r.stage,
          count: Number(r.count) || 0,
        })),
      },
      broadcast: {
        ...(rowsOf(broadcastStats)[0] || {
          sent: 0,
          replied_conversations: 0,
          conversations: 0,
        }),
        replyPipeline: rowsOf(broadcastPipeline).map((r) => ({
          stage: r.stage,
          count: Number(r.count) || 0,
        })),
      },
      customers: {
        leads: Number(customerLead?.leads) || 0,
        withPhone: Number(customerLead?.withPhone) || 0,
      },
      scope: teamScope.unrestricted ? 'org' : 'team',
    };
  }
}
