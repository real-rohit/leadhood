import { Injectable, Logger } from '@nestjs/common';
import { and, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  approvalRequests,
  businessProfiles,
  conversations,
  leadFollowups,
  leads,
  notifications,
  organizationMemberships,
  organizations,
  whatsappInstances,
} from '../../core/database/schema/index.js';
import { organizationNameSql } from '../../shared/utils/business-profile.util.js';
import {
  resolveOrgTimezone,
  zonedParts,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';
import { resolveSubscription } from '../onboarding/subscription.util.js';
import { EscalationsService } from '../escalations/escalations.service.js';

const PORTFOLIO_ROLES = ['owner', 'admin'] as const;
const CACHE_TTL_MS = 60_000;

type OrgMetrics = {
  leadsToday: number;
  leadsLast7Days: number;
  unreadConversations: number;
  needsAgentEscalations: number;
  pendingApprovals: number;
  followupsDueToday: number;
  overdueFollowups: number;
  unreadNotifications: number;
  whatsapp: { total: number; connected: number };
};

/**
 * Portfolio view for people who run several orgs: one card of headline
 * numbers per org where they are owner or admin. Cached per user for a minute.
 */
@Injectable()
export class PortfolioService {
  private readonly logger = new Logger(PortfolioService.name);
  private readonly cache = new Map<string, { at: number; value: unknown }>();

  constructor(
    private readonly dbService: DatabaseService,
    private readonly escalations: EscalationsService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  async overview(userId: string) {
    const hit = this.cache.get(userId);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

    const orgs = await this.db
      .select({
        id: organizations.id,
        name: organizationNameSql,
        slug: organizations.slug,
        settings: organizations.settings,
        role: organizationMemberships.role,
      })
      .from(organizationMemberships)
      .innerJoin(
        organizations,
        eq(organizations.id, organizationMemberships.organizationId),
      )
      .leftJoin(
        businessProfiles,
        eq(businessProfiles.organizationId, organizations.id),
      )
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          inArray(organizationMemberships.role, [...PORTFOLIO_ROLES]),
          isNull(organizations.deletedAt),
        ),
      )
      .orderBy(organizationNameSql);

    const cards = await Promise.all(
      orgs.map(async (org) => {
        const settings = org.settings || {};
        const timezone = resolveOrgTimezone(settings);
        return {
          id: org.id,
          name: org.name || org.slug,
          slug: org.slug,
          role: org.role,
          timezone,
          subscription: resolveSubscription(settings),
          metrics: await this.metrics(org.id, userId, org.role, timezone),
        };
      }),
    );

    const value = {
      generatedAt: new Date().toISOString(),
      organizations: cards,
    };
    this.cache.set(userId, { at: Date.now(), value });
    return value;
  }

  private async metrics(
    organizationId: string,
    userId: string,
    role: string,
    timezone: string,
  ): Promise<OrgMetrics> {
    const now = new Date();
    const p = zonedParts(now, timezone);
    const startOfToday = zonedWallToUtc(p.year, p.month, p.day, 0, 0, timezone);
    const startOfTomorrow = new Date(startOfToday.getTime() + 86_400_000);
    const sevenDaysAgo = new Date(startOfToday.getTime() - 6 * 86_400_000);
    const n = sql<number>`count(*)::int`;

    const [
      [leadRow],
      [convRow],
      [approvalRow],
      [followupRow],
      [notificationRow],
      [whatsappRow],
      escalationCounts,
    ] = await Promise.all([
      this.db
        .select({
          today: sql<number>`count(*) filter (where ${leads.createdAt} >= ${startOfToday.toISOString()}::timestamptz)::int`,
          week: n,
        })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, organizationId),
            isNull(leads.deletedAt),
            gte(leads.createdAt, sevenDaysAgo),
          ),
        ),
      this.db
        .select({ unread: n })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, organizationId),
            isNull(conversations.deletedAt),
            sql`${conversations.unreadCount} > 0`,
          ),
        ),
      this.db
        .select({ pending: n })
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.organizationId, organizationId),
            eq(approvalRequests.status, 'pending'),
          ),
        ),
      this.db
        .select({
          dueToday: sql<number>`count(*) filter (where ${leadFollowups.dueAt} >= ${startOfToday.toISOString()}::timestamptz)::int`,
          overdue: sql<number>`count(*) filter (where ${leadFollowups.dueAt} < ${now.toISOString()}::timestamptz)::int`,
        })
        .from(leadFollowups)
        .where(
          and(
            eq(leadFollowups.organizationId, organizationId),
            inArray(leadFollowups.status, ['scheduled', 'snoozed']),
            lt(leadFollowups.dueAt, startOfTomorrow),
          ),
        ),
      this.db
        .select({ unread: n })
        .from(notifications)
        .where(
          and(
            eq(notifications.organizationId, organizationId),
            eq(notifications.userId, userId),
            isNull(notifications.readAt),
            isNull(notifications.deletedAt),
          ),
        ),
      this.db
        .select({
          total: n,
          connected: sql<number>`count(*) filter (where ${whatsappInstances.status} = 'CONNECTED')::int`,
        })
        .from(whatsappInstances)
        .where(eq(whatsappInstances.organizationId, organizationId)),
      // Same numbers (and visibility) as this person's escalation badge in that org.
      this.escalations
        .getCounts(organizationId, { userId, role })
        .catch((err) => {
          this.logger.warn(
            `portfolio escalation counts failed for ${organizationId}: ${String(err)}`,
          );
          return { needs_agent: 0, agent_engaged: 0, all_paused: 0 };
        }),
    ]);

    return {
      leadsToday: Number(leadRow?.today) || 0,
      leadsLast7Days: Number(leadRow?.week) || 0,
      unreadConversations: Number(convRow?.unread) || 0,
      needsAgentEscalations:
        Number((escalationCounts as { needs_agent?: number })?.needs_agent) ||
        0,
      pendingApprovals: Number(approvalRow?.pending) || 0,
      followupsDueToday: Number(followupRow?.dueToday) || 0,
      overdueFollowups: Number(followupRow?.overdue) || 0,
      unreadNotifications: Number(notificationRow?.unread) || 0,
      whatsapp: {
        total: Number(whatsappRow?.total) || 0,
        connected: Number(whatsappRow?.connected) || 0,
      },
    };
  }
}
