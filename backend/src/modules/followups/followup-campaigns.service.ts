import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { eq, and, desc, isNull, inArray, sql, ne, or, asc } from 'drizzle-orm';
import { emailTemplates } from '../../core/database/schema/email_marketing.js';
import { normalizeFollowupChannel } from './utils/followup-email-channel.util.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { swrCache } from '../../core/redis/swr-cache.util.js';
import {
  followupCampaigns,
  leadFollowups,
  leads,
  type FollowupAudience,
  type FollowupCampaignFilterSpec,
  type FollowupCampaignLeadQuery,
} from '../../core/database/schema/leads.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { products } from '../../core/database/schema/products.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { instagramInstances } from '../../core/database/schema/instagram.js';
import { messengerInstances } from '../../core/database/schema/messenger.js';
import { LeadsService } from '../leads/leads.service.js';
import { FollowupLifecycleService } from './followup-lifecycle.service.js';
import { FollowupsService } from './followups.service.js';
import { FollowupRateLimiterService } from './followup-rate-limiter.service.js';
import { instanceDailySendCapacity } from './utils/followup-send-window.util.js';
import { withNonSellSegmentsExcluded } from '../ai/services/segment-playbooks/customer-type-mode.query.js';
import {
  campaignToLeadQueryDto,
  resolveFollowupAudience,
} from './utils/campaign-lead-query.util.js';
import type {
  CreateFollowupCampaignDto,
  UpdateFollowupCampaignDto,
} from './dto/followup-campaign.dto.js';
import { normalizeCampaignGapMinutes } from './utils/followup-campaign-schedule.util.js';

export type FollowupCampaignRow = typeof followupCampaigns.$inferSelect;

export type CampaignProduct = {
  id: string;
  name: string;
  images: unknown[] | null;
  videos: unknown[] | null;
};

export type FollowupCampaignStats = {
  scheduled: number;
  sent: number;
  failed: number;
  replied: number;
};

export type FollowupCampaignInstanceStat = {
  instanceId: string | null;
  instanceName: string;
  leads: number;
  queued: number;
  sent: number;
  failed: number;
};

export type FollowupCampaignRoundStat = {
  followupsSent: number;
  leads: number;
};

export function normalizeMaxFollowupsPerLead(value?: number | null): number {
  const n = Number(value);
  if (!Number.isInteger(n)) return 1;
  return Math.min(20, Math.max(1, n));
}

const EMPTY_CAMPAIGN_STATS: FollowupCampaignStats = {
  scheduled: 0,
  sent: 0,
  failed: 0,
  replied: 0,
};

function lastProviderInstanceSql(conversationIdExpr: any) {
  return sql`(
    select m.metadata->>'providerInstanceId'
    from messages m
    where m.conversation_id = ${conversationIdExpr}
      and m.deleted_at is null
      and m.metadata->>'providerInstanceId' is not null
    order by m.created_at desc
    limit 1
  )`;
}

export function labelFollowupChannelInstance(opts: {
  waName?: string | null;
  waProvider?: string | null;
  igName?: string | null;
  messengerName?: string | null;
}): string {
  if (opts.waName) {
    const provider = String(opts.waProvider || '').toLowerCase();
    if (
      provider.includes('doubletick') &&
      !/double\s*tick/i.test(opts.waName)
    ) {
      return `${opts.waName} · Double Tick`;
    }
    if (provider === 'meta_cloud' && !/cloud\s*api/i.test(opts.waName)) {
      return `${opts.waName} · WhatsApp Cloud API`;
    }
    return opts.waName;
  }
  if (opts.igName) return `IG: ${opts.igName}`;
  if (opts.messengerName) return `Messenger: ${opts.messengerName}`;
  return 'Other channel';
}

type KickoffQuotaTracker = {
  hasRoom: (conversationId: string) => Promise<boolean>;
  commit: (conversationId: string) => Promise<void>;
};

@Injectable()
export class FollowupCampaignsService {
  private readonly logger = new Logger(FollowupCampaignsService.name);
  private readonly kickoffInFlight = new Set<string>();

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => LeadsService))
    private readonly leadsService: LeadsService,
    @Inject(forwardRef(() => FollowupLifecycleService))
    private readonly followupLifecycle: FollowupLifecycleService,
    @Inject(forwardRef(() => FollowupsService))
    private readonly followupsService: FollowupsService,
    private readonly rateLimiter: FollowupRateLimiterService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  async list(organizationId: string) {
    const rows = await this.db.db
      .select()
      .from(followupCampaigns)
      .where(eq(followupCampaigns.organizationId, organizationId))
      .orderBy(desc(followupCampaigns.priority), desc(followupCampaigns.updatedAt));
    const campaignIds = rows.map((row) => row.id);
    const [statsById, byInstance, byRound, matchingEntries] = await Promise.all([
      this.getStatsForCampaigns(organizationId, campaignIds),
      this.getInstanceBreakdown(organizationId, campaignIds),
      this.getRoundBreakdown(organizationId, campaignIds),
      Promise.all(
        rows.map(async (row) => {
          try {
            return [row.id, await this.matchingCount(organizationId, row)] as const;
          } catch {
            return [row.id, 0] as const;
          }
        }),
      ),
    ]);
    const matchingById = new Map(matchingEntries);
    return rows.map((row) => ({
      ...row,
      matching: matchingById.get(row.id) || 0,
      stats: statsById.get(row.id) || { ...EMPTY_CAMPAIGN_STATS },
      byInstance: byInstance.get(row.id) || [],
      byRound: byRound.get(row.id) || [],
      kickoffInProgress: this.kickoffInFlight.has(row.id),
    }));
  }

  /**
   * Leads matching a campaign's audience: a full lead-list count per campaign (~1s each), so it is
   * served stale-while-revalidate. The key carries the audience, so an edit counts afresh.
   */
  private matchingCount(
    organizationId: string,
    row: {
      id: string;
      leadQuery?: FollowupCampaignLeadQuery | null;
      filterSpec?: FollowupCampaignFilterSpec | null;
    },
  ): Promise<number> {
    const compute = async () =>
      (await this.previewQuery(organizationId, row.leadQuery, row.filterSpec)).total;
    if (!this.redis) return compute();
    const audience = createHash('sha1')
      .update(JSON.stringify([row.leadQuery ?? null, row.filterSpec ?? null]))
      .digest('hex')
      .slice(0, 16);
    return swrCache(
      this.redis,
      `followup_campaign_matching:v1:${organizationId}:${row.id}:${audience}`,
      { freshSeconds: 5 * 60, maxAgeSeconds: 60 * 60 },
      compute,
    );
  }

  async get(organizationId: string, id: string) {
    const [row] = await this.db.db
      .select()
      .from(followupCampaigns)
      .where(
        and(
          eq(followupCampaigns.id, id),
          eq(followupCampaigns.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Follow-up campaign not found');
    return row;
  }

  async getAudience(organizationId: string): Promise<{
    followupAudience: FollowupAudience;
  }> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return {
      followupAudience: resolveFollowupAudience(org?.settings),
    };
  }

  async updateAudience(
    organizationId: string,
    followupAudience: FollowupAudience,
  ) {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!org) throw new NotFoundException('Organization not found');
    const current = org.settings || {};
    const aiSettings = {
      ...(current.aiSettings || {}),
      followupAudience,
    };
    await this.db.db
      .update(organizations)
      .set({
        settings: { ...current, aiSettings },
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));

    let cancelled = 0;
    if (followupAudience === 'campaign_only') {
      cancelled = await this.cancelNonCampaignAutoFollowups(organizationId);
    }
    return { followupAudience, cancelled };
  }

  async create(
    organizationId: string,
    dto: CreateFollowupCampaignDto,
    createdById?: string,
  ) {
    const channel = normalizeFollowupChannel(dto.channel);
    if (channel === 'whatsapp') this.assertProductSelection(dto.productSource, dto.productIds, dto.categoryId);
    const emailTemplateId = await this.assertEmailStep(organizationId, channel, dto.emailTemplateId);
    const [row] = await this.db.db
      .insert(followupCampaigns)
      .values({
        organizationId,
        name: dto.name.trim(),
        isActive: dto.isActive !== false,
        priority: dto.priority ?? 0,
        leadQuery: dto.leadQuery || {},
        filterSpec: dto.filterSpec ?? null,
        productSource: dto.productSource,
        productIds: dto.productSource === 'products' ? dto.productIds || [] : [],
        categoryId: dto.productSource === 'category' ? dto.categoryId || null : null,
        maxFollowupsPerLead: normalizeMaxFollowupsPerLead(dto.maxFollowupsPerLead),
        gapMinutes: normalizeCampaignGapMinutes(dto.gapMinutes),
        channel,
        emailTemplateId,
        createdById: createdById || null,
      })
      .returning();
    return row;
  }

  async update(
    organizationId: string,
    id: string,
    dto: UpdateFollowupCampaignDto,
  ) {
    const existing = await this.get(organizationId, id);
    const productSource = dto.productSource ?? existing.productSource;
    const productIds =
      dto.productIds !== undefined ? dto.productIds : existing.productIds;
    const categoryId =
      dto.categoryId !== undefined ? dto.categoryId : existing.categoryId;
    const channel = normalizeFollowupChannel(dto.channel ?? (existing as any).channel);
    if (channel === 'whatsapp') this.assertProductSelection(productSource, productIds, categoryId);
    const emailTemplateId = await this.assertEmailStep(
      organizationId,
      channel,
      dto.emailTemplateId !== undefined ? dto.emailTemplateId : (existing as any).emailTemplateId,
    );

    const [row] = await this.db.db
      .update(followupCampaigns)
      .set({
        channel,
        emailTemplateId,
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.leadQuery !== undefined ? { leadQuery: dto.leadQuery } : {}),
        ...(dto.filterSpec !== undefined ? { filterSpec: dto.filterSpec } : {}),
        productSource,
        productIds: productSource === 'products' ? productIds || [] : [],
        categoryId: productSource === 'category' ? categoryId || null : null,
        ...(dto.maxFollowupsPerLead !== undefined
          ? {
              maxFollowupsPerLead: normalizeMaxFollowupsPerLead(
                dto.maxFollowupsPerLead,
              ),
            }
          : {}),
        ...(dto.gapMinutes !== undefined
          ? { gapMinutes: normalizeCampaignGapMinutes(dto.gapMinutes) }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(followupCampaigns.id, id),
          eq(followupCampaigns.organizationId, organizationId),
        ),
      )
      .returning();
    return row;
  }

  async remove(organizationId: string, id: string) {
    await this.get(organizationId, id);
    await this.db.db
      .delete(followupCampaigns)
      .where(
        and(
          eq(followupCampaigns.id, id),
          eq(followupCampaigns.organizationId, organizationId),
        ),
      );
    return { deleted: true };
  }

  async preview(organizationId: string, id: string) {
    const campaign = await this.get(organizationId, id);
    const query = campaignToLeadQueryDto(
      campaign.leadQuery,
      campaign.filterSpec,
    );
    // Vendors / suppliers (collect or ignore customer types) never match a sales campaign.
    query.excludeSegmentId = await withNonSellSegmentsExcluded(
      this.db,
      organizationId,
      query.excludeSegmentId,
    );
    const { total } = await this.leadsService.listIds(organizationId, query, {
      max: 1,
    });
    return { total };
  }

  async previewQuery(
    organizationId: string,
    leadQuery?: FollowupCampaignLeadQuery | null,
    filterSpec?: FollowupCampaignFilterSpec | null,
  ) {
    const query = campaignToLeadQueryDto(leadQuery, filterSpec);
    query.excludeSegmentId = await withNonSellSegmentsExcluded(
      this.db,
      organizationId,
      query.excludeSegmentId,
    );
    const { total } = await this.leadsService.listIds(organizationId, query, {
      max: 1,
    });
    return { total };
  }

  async instanceQueuedCounts(organizationId: string): Promise<
    Array<{ instanceId: string; queued: number }>
  > {
    const lastPid = lastProviderInstanceSql(leadFollowups.conversationId);
    const rows = await this.db.db
      .select({
        instanceId: sql<string | null>`coalesce(
          ${whatsappInstances.id}::text,
          ${instagramInstances.id}::text,
          ${messengerInstances.id}::text
        )`,
        queued: sql<number>`count(distinct ${leadFollowups.leadId})::int`,
      })
      .from(leadFollowups)
      .leftJoin(
        whatsappInstances,
        and(
          eq(whatsappInstances.organizationId, organizationId),
          sql`${whatsappInstances.providerInstanceId} = ${lastPid}`,
        ),
      )
      .leftJoin(
        instagramInstances,
        and(
          eq(instagramInstances.organizationId, organizationId),
          sql`${instagramInstances.id}::text = ${lastPid}`,
        ),
      )
      .leftJoin(
        messengerInstances,
        and(
          eq(messengerInstances.organizationId, organizationId),
          sql`${messengerInstances.id}::text = ${lastPid}`,
        ),
      )
      .where(
        and(
          eq(leadFollowups.organizationId, organizationId),
          eq(leadFollowups.status, 'scheduled'),
          ne(leadFollowups.type, 'human_initiated'),
        ),
      )
      .groupBy(
        whatsappInstances.id,
        instagramInstances.id,
        messengerInstances.id,
      );
    return rows
      .filter((row) => row.instanceId)
      .map((row) => ({
        instanceId: row.instanceId as string,
        queued: Number(row.queued) || 0,
      }));
  }

  /** Queue matching leads without blocking the HTTP request. */
  startKickoff(organizationId: string, id: string, options?: { max?: number }) {
    if (this.kickoffInFlight.has(id)) {
      this.logger.log(`Campaign ${id} kickoff already running; skipping duplicate`);
      return { started: true, alreadyRunning: true };
    }
    this.kickoffInFlight.add(id);
    void this.kickoff(organizationId, id, options)
      .catch((err: any) => {
        this.logger.error(
          `Campaign ${id} background kickoff failed: ${err?.message || err}`,
        );
      })
      .finally(() => {
        this.kickoffInFlight.delete(id);
      });
    return { started: true, alreadyRunning: false };
  }

  startKickoffAllActive(organizationId: string) {
    void this.db.db
      .select({ id: followupCampaigns.id })
      .from(followupCampaigns)
      .where(
        and(
          eq(followupCampaigns.organizationId, organizationId),
          eq(followupCampaigns.isActive, true),
        ),
      )
      .then((rows) => {
        for (const row of rows) {
          this.startKickoff(organizationId, row.id);
        }
      })
      .catch((err: any) => {
        this.logger.warn(
          `Failed to refill campaign queues for org ${organizationId}: ${err?.message || err}`,
        );
      });
  }

  async kickoff(
    organizationId: string,
    id: string,
    options?: { max?: number },
  ): Promise<{
    matched: number;
    scheduled: number;
    skipped: number;
    reasons: Record<string, number>;
  }> {
    const campaign = await this.get(organizationId, id);
    if (!campaign.isActive) {
      throw new BadRequestException('Campaign is not active');
    }
    const query = campaignToLeadQueryDto(
      campaign.leadQuery,
      campaign.filterSpec,
    );
    // Vendors / suppliers (collect or ignore customer types) never match a sales campaign.
    query.excludeSegmentId = await withNonSellSegmentsExcluded(
      this.db,
      organizationId,
      query.excludeSegmentId,
    );
    const max = Math.min(options?.max ?? 10000, 10000);
    const { ids, total } = await this.leadsService.listIds(
      organizationId,
      query,
      { max },
    );
    const orderedIds = await this.orderLeadsForFairCoverage(
      organizationId,
      campaign.id,
      ids,
    );
    const quota = await this.createKickoffQuotaTracker(organizationId);
    const maxPerLead = normalizeMaxFollowupsPerLead(
      campaign.maxFollowupsPerLead,
    );
    const touchCounts = await this.campaignTouchCounts(
      organizationId,
      campaign.id,
      orderedIds,
    );

    const reasons: Record<string, number> = {};
    let scheduled = 0;
    let skipped = 0;
    let stagger = 0;

    for (const leadId of orderedIds) {
      const [lead] = await this.db.db
        .select({ conversationId: leads.conversationId })
        .from(leads)
        .where(eq(leads.id, leadId))
        .limit(1);
      const conversationId = lead?.conversationId;
      if (!conversationId) {
        skipped += 1;
        reasons.no_conversation = (reasons.no_conversation || 0) + 1;
        continue;
      }
      if (!(await quota.hasRoom(conversationId))) {
        skipped += 1;
        reasons.quota_full = (reasons.quota_full || 0) + 1;
        continue;
      }
      if ((touchCounts.get(leadId) || 0) >= maxPerLead) {
        skipped += 1;
        reasons.campaign_max_reached = (reasons.campaign_max_reached || 0) + 1;
        continue;
      }
      if (scheduled >= 500) {
        skipped += 1;
        reasons.quota_full = (reasons.quota_full || 0) + 1;
        continue;
      }
      const result = await this.followupLifecycle.ensureLeadHasFollowup(
        organizationId,
        leadId,
        conversationId,
        {
          staggerIndex: stagger,
          campaignId: campaign.id,
          skipCampaignResolve: true,
          skipPlannedMessageLlm: true,
        },
      );
      if (result.scheduled) {
        scheduled += 1;
        stagger += 1;
        await quota.commit(conversationId);
      } else {
        skipped += 1;
        const key = result.reason || 'skipped';
        reasons[key] = (reasons[key] || 0) + 1;
      }
    }

    this.logger.log(
      `Campaign ${id} kickoff org=${organizationId} matched=${total} attempted=${ids.length} scheduled=${scheduled} skipped=${skipped}`,
    );
    return { matched: total, scheduled, skipped, reasons };
  }

  async resolveCampaignForLead(
    organizationId: string,
    leadId: string,
    preferredCampaignId?: string | null,
  ): Promise<FollowupCampaignRow | null> {
    if (preferredCampaignId) {
      const [pinned] = await this.db.db
        .select()
        .from(followupCampaigns)
        .where(
          and(
            eq(followupCampaigns.id, preferredCampaignId),
            eq(followupCampaigns.organizationId, organizationId),
            eq(followupCampaigns.isActive, true),
          ),
        )
        .limit(1);
      if (pinned) {
        const matches = await this.leadMatchesCampaign(organizationId, leadId, pinned);
        if (matches) return pinned;
      }
    }

    const campaigns = await this.db.db
      .select()
      .from(followupCampaigns)
      .where(
        and(
          eq(followupCampaigns.organizationId, organizationId),
          eq(followupCampaigns.isActive, true),
        ),
      )
      .orderBy(desc(followupCampaigns.priority), desc(followupCampaigns.updatedAt));

    for (const campaign of campaigns) {
      if (await this.leadMatchesCampaign(organizationId, leadId, campaign)) {
        return campaign;
      }
    }
    return null;
  }

  async leadMatchesCampaign(
    organizationId: string,
    leadId: string,
    campaign: FollowupCampaignRow,
  ): Promise<boolean> {
    const query = campaignToLeadQueryDto(
      campaign.leadQuery,
      campaign.filterSpec,
    );
    // Vendors / suppliers (collect or ignore customer types) never match a sales campaign.
    query.excludeSegmentId = await withNonSellSegmentsExcluded(
      this.db,
      organizationId,
      query.excludeSegmentId,
    );
    return this.leadsService.leadMatchesQuery(organizationId, leadId, query);
  }

  async resolveCampaignProducts(
    organizationId: string,
    campaign: FollowupCampaignRow,
  ): Promise<CampaignProduct[]> {
    if (campaign.productSource === 'category' && campaign.categoryId) {
      const rows = await this.db.db
        .select({
          id: products.id,
          name: products.name,
          images: products.images,
          videos: products.videos,
        })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            eq(products.categoryId, campaign.categoryId),
            eq(products.isActive, true),
            isNull(products.deletedAt),
          ),
        )
        .limit(100);
      return rows;
    }

    const ids = (campaign.productIds || []).filter(Boolean);
    if (ids.length === 0) return [];
    const rows = await this.db.db
      .select({
        id: products.id,
        name: products.name,
        images: products.images,
        videos: products.videos,
      })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          inArray(products.id, ids),
          isNull(products.deletedAt),
        ),
      );
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id) => byId.get(id)).filter(Boolean) as CampaignProduct[];
  }

  /** An email step needs one of the org's email templates (Email Marketing → Templates). */
  private async assertEmailStep(
    organizationId: string,
    channel: 'whatsapp' | 'email',
    emailTemplateId?: string | null,
  ): Promise<string | null> {
    if (channel !== 'email') return emailTemplateId || null;
    if (!emailTemplateId) {
      throw new BadRequestException('An email follow-up campaign needs an email template (emailTemplateId)');
    }
    const [t] = await this.db.db
      .select({ id: emailTemplates.id })
      .from(emailTemplates)
      .where(and(eq(emailTemplates.id, emailTemplateId), eq(emailTemplates.organizationId, organizationId)))
      .limit(1);
    if (!t) throw new BadRequestException('Email template not found');
    return t.id;
  }

  private assertProductSelection(
    productSource: string,
    productIds?: string[] | null,
    categoryId?: string | null,
  ) {
    if (productSource === 'products') {
      if (!productIds?.length) {
        throw new BadRequestException('Select at least one product');
      }
      return;
    }
    if (productSource === 'category') {
      if (!categoryId) {
        throw new BadRequestException('Select a product category');
      }
      return;
    }
    throw new BadRequestException('Invalid product source');
  }

  private async getStatsForCampaigns(
    organizationId: string,
    campaignIds: string[],
  ): Promise<Map<string, FollowupCampaignStats>> {
    const byId = new Map<string, FollowupCampaignStats>();
    if (campaignIds.length === 0) return byId;

    const rows = await this.db.db
      .select({
        campaignId: leadFollowups.campaignId,
        scheduled: sql<number>`count(*) filter (where ${leadFollowups.status} = 'scheduled')::int`,
        sent: sql<number>`count(*) filter (where ${leadFollowups.status} in ('sent', 'completed', 'responded') or ${leadFollowups.completedAt} is not null)::int`,
        failed: sql<number>`count(*) filter (where ${leadFollowups.status} = 'cancelled')::int`,
        replied: sql<number>`count(distinct ${leadFollowups.leadId}) filter (
          where (
            ${leadFollowups.status} in ('sent', 'completed', 'responded')
            or ${leadFollowups.completedAt} is not null
          )
          and exists (
            select 1 from messages m
            where m.conversation_id = ${leadFollowups.conversationId}
              and m.sender_type = 'customer'
              and m.deleted_at is null
              and coalesce(m.is_internal, false) = false
              and m.created_at > coalesce(${leadFollowups.completedAt}, ${leadFollowups.updatedAt})
          )
        )::int`,
      })
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.organizationId, organizationId),
          inArray(leadFollowups.campaignId, campaignIds),
        ),
      )
      .groupBy(leadFollowups.campaignId);

    for (const row of rows) {
      if (!row.campaignId) continue;
      byId.set(row.campaignId, {
        scheduled: Number(row.scheduled) || 0,
        sent: Number(row.sent) || 0,
        failed: Number(row.failed) || 0,
        replied: Number(row.replied) || 0,
      });
    }
    return byId;
  }

  private async getInstanceBreakdown(
    organizationId: string,
    campaignIds: string[],
  ): Promise<Map<string, FollowupCampaignInstanceStat[]>> {
    const byCampaign = new Map<string, FollowupCampaignInstanceStat[]>();
    if (campaignIds.length === 0) return byCampaign;

    const lastPid = lastProviderInstanceSql(leadFollowups.conversationId);
    const rows = await this.db.db
      .select({
        campaignId: leadFollowups.campaignId,
        instanceId: sql<string | null>`coalesce(
          ${whatsappInstances.id}::text,
          ${instagramInstances.id}::text,
          ${messengerInstances.id}::text
        )`,
        waName: whatsappInstances.name,
        waProvider: whatsappInstances.provider,
        igName: instagramInstances.name,
        messengerName: messengerInstances.name,
        leads: sql<number>`count(distinct ${leadFollowups.leadId})::int`,
        queued: sql<number>`count(*) filter (where ${leadFollowups.status} = 'scheduled')::int`,
        sent: sql<number>`count(*) filter (where ${leadFollowups.status} in ('sent', 'completed', 'responded') or ${leadFollowups.completedAt} is not null)::int`,
        failed: sql<number>`count(*) filter (where ${leadFollowups.status} = 'cancelled')::int`,
      })
      .from(leadFollowups)
      .leftJoin(
        whatsappInstances,
        and(
          eq(whatsappInstances.organizationId, organizationId),
          sql`${whatsappInstances.providerInstanceId} = ${lastPid}`,
        ),
      )
      .leftJoin(
        instagramInstances,
        and(
          eq(instagramInstances.organizationId, organizationId),
          sql`${instagramInstances.id}::text = ${lastPid}`,
        ),
      )
      .leftJoin(
        messengerInstances,
        and(
          eq(messengerInstances.organizationId, organizationId),
          sql`${messengerInstances.id}::text = ${lastPid}`,
        ),
      )
      .where(
        and(
          eq(leadFollowups.organizationId, organizationId),
          inArray(leadFollowups.campaignId, campaignIds),
        ),
      )
      .groupBy(
        leadFollowups.campaignId,
        whatsappInstances.id,
        whatsappInstances.name,
        whatsappInstances.provider,
        instagramInstances.id,
        instagramInstances.name,
        messengerInstances.id,
        messengerInstances.name,
      );

    for (const row of rows) {
      if (!row.campaignId) continue;
      const list = byCampaign.get(row.campaignId) || [];
      list.push({
        instanceId: row.instanceId || null,
        instanceName: labelFollowupChannelInstance({
          waName: row.waName,
          waProvider: row.waProvider,
          igName: row.igName,
          messengerName: row.messengerName,
        }),
        leads: Number(row.leads) || 0,
        queued: Number(row.queued) || 0,
        sent: Number(row.sent) || 0,
        failed: Number(row.failed) || 0,
      });
      byCampaign.set(row.campaignId, list);
    }
    return byCampaign;
  }

  private async getRoundBreakdown(
    organizationId: string,
    campaignIds: string[],
  ): Promise<Map<string, FollowupCampaignRoundStat[]>> {
    const byCampaign = new Map<string, FollowupCampaignRoundStat[]>();
    if (campaignIds.length === 0) return byCampaign;

    const rows = await this.db.db
      .select({
        campaignId: leadFollowups.campaignId,
        followupsSent: sql<number>`count(*) filter (
          where ${leadFollowups.status} in ('sent', 'completed', 'responded')
            or ${leadFollowups.completedAt} is not null
        )::int`,
        leads: sql<number>`count(distinct ${leadFollowups.leadId})::int`,
      })
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.organizationId, organizationId),
          inArray(leadFollowups.campaignId, campaignIds),
          ne(leadFollowups.type, 'human_initiated'),
        ),
      )
      .groupBy(
        leadFollowups.campaignId,
        leadFollowups.leadId,
      );

    const grouped = new Map<string, Map<number, number>>();
    for (const row of rows) {
      if (!row.campaignId) continue;
      const sent = Number(row.followupsSent) || 0;
      if (sent <= 0) continue;
      const perCampaign = grouped.get(row.campaignId) || new Map<number, number>();
      perCampaign.set(sent, (perCampaign.get(sent) || 0) + 1);
      grouped.set(row.campaignId, perCampaign);
    }
    for (const [campaignId, counts] of grouped) {
      byCampaign.set(
        campaignId,
        [...counts.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([followupsSent, leads]) => ({ followupsSent, leads })),
      );
    }
    return byCampaign;
  }

  async campaignTouchCounts(
    organizationId: string,
    campaignId: string,
    leadIds: string[],
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (leadIds.length === 0) return counts;
    const rows = await this.db.db
      .select({
        leadId: leadFollowups.leadId,
        touches: sql<number>`count(*)::int`,
      })
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.organizationId, organizationId),
          eq(leadFollowups.campaignId, campaignId),
          inArray(leadFollowups.leadId, leadIds),
          ne(leadFollowups.type, 'human_initiated'),
          ne(leadFollowups.status, 'cancelled'),
        ),
      )
      .groupBy(leadFollowups.leadId);
    for (const row of rows) {
      counts.set(row.leadId, Number(row.touches) || 0);
    }
    return counts;
  }

  async leadReachedCampaignFollowupMax(
    organizationId: string,
    campaignId: string,
    leadId: string,
  ): Promise<boolean> {
    const [campaign] = await this.db.db
      .select({ maxFollowupsPerLead: followupCampaigns.maxFollowupsPerLead })
      .from(followupCampaigns)
      .where(
        and(
          eq(followupCampaigns.id, campaignId),
          eq(followupCampaigns.organizationId, organizationId),
        ),
      )
      .limit(1);
    const maxPerLead = normalizeMaxFollowupsPerLead(
      campaign?.maxFollowupsPerLead,
    );
    const counts = await this.campaignTouchCounts(
      organizationId,
      campaignId,
      [leadId],
    );
    return (counts.get(leadId) || 0) >= maxPerLead;
  }

  async getCampaignSchedule(
    organizationId: string,
    campaignId: string,
  ): Promise<{
    isActive: boolean;
    maxFollowupsPerLead: number;
    gapMinutes: number;
  } | null> {
    const [campaign] = await this.db.db
      .select({
        isActive: followupCampaigns.isActive,
        maxFollowupsPerLead: followupCampaigns.maxFollowupsPerLead,
        gapMinutes: followupCampaigns.gapMinutes,
      })
      .from(followupCampaigns)
      .where(
        and(
          eq(followupCampaigns.id, campaignId),
          eq(followupCampaigns.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!campaign) return null;
    return {
      isActive: campaign.isActive,
      maxFollowupsPerLead: normalizeMaxFollowupsPerLead(
        campaign.maxFollowupsPerLead,
      ),
      gapMinutes: normalizeCampaignGapMinutes(campaign.gapMinutes),
    };
  }

  async shouldAllowAutoSend(
    organizationId: string,
    followup: { type?: string | null; campaignId?: string | null },
  ): Promise<{ ok: true } | { ok: false; outcome: string }> {
    if (followup.type === 'human_initiated') return { ok: true };
    const { followupAudience } = await this.getAudience(organizationId);
    if (followupAudience !== 'campaign_only') return { ok: true };
    if (!followup.campaignId) {
      return { ok: false, outcome: 'campaign_only_audience' };
    }
    const [campaign] = await this.db.db
      .select({ isActive: followupCampaigns.isActive })
      .from(followupCampaigns)
      .where(
        and(
          eq(followupCampaigns.id, followup.campaignId),
          eq(followupCampaigns.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!campaign?.isActive) {
      return { ok: false, outcome: 'campaign_inactive' };
    }
    return { ok: true };
  }

  async cancelNonCampaignAutoFollowups(organizationId: string): Promise<number> {
    const rows = await this.db.db
      .select({ id: leadFollowups.id })
      .from(leadFollowups)
      .leftJoin(
        followupCampaigns,
        eq(followupCampaigns.id, leadFollowups.campaignId),
      )
      .where(
        and(
          eq(leadFollowups.organizationId, organizationId),
          eq(leadFollowups.status, 'scheduled'),
          ne(leadFollowups.type, 'human_initiated'),
          or(
            isNull(leadFollowups.campaignId),
            isNull(followupCampaigns.id),
            eq(followupCampaigns.isActive, false),
          ),
        ),
      );
    return this.followupsService.cancelScheduledFollowups(
      organizationId,
      rows.map((row) => row.id),
      'campaign_only_audience',
    );
  }

  async trimAndRefillInstanceQuota(payload: {
    organizationId: string;
    providerInstanceId: string;
    followupsEnabled: boolean;
  }): Promise<void> {
    const [wa] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, payload.organizationId),
          eq(whatsappInstances.providerInstanceId, payload.providerInstanceId),
        ),
      )
      .limit(1);
    const [ig] = wa
      ? [null]
      : await this.db.db
          .select()
          .from(instagramInstances)
          .where(
            and(
              eq(instagramInstances.organizationId, payload.organizationId),
              eq(instagramInstances.id, payload.providerInstanceId),
            ),
          )
          .limit(1);
    const [messenger] =
      wa || ig
        ? [null]
        : await this.db.db
            .select()
            .from(messengerInstances)
            .where(
              and(
                eq(messengerInstances.organizationId, payload.organizationId),
                eq(messengerInstances.id, payload.providerInstanceId),
              ),
            )
            .limit(1);
    const instance = wa || ig || messenger;
    if (!instance) return;

    const channel = String((wa as { provider?: string } | null)?.provider || '')
      .toLowerCase()
      .includes('evolution')
      ? 'evolution'
      : 'official';
    const limits = this.rateLimiter.resolveLimits(channel, {
      maxPerHour: instance.followupMaxPerHour,
      minGapSeconds: instance.followupMinGapSeconds,
      maxPerDay: instance.followupMaxPerDay,
    });
    const capacity = instanceDailySendCapacity({
      maxPerHour: limits.maxPerHour,
      maxPerDay: limits.maxPerDay,
      minGapSeconds: limits.minGapSeconds,
      startTime: instance.followupStartTime,
      endTime: instance.followupEndTime,
    });

    const queued = await this.scheduledAiFollowupIdsForProvider(
      payload.organizationId,
      payload.providerInstanceId,
    );

    if (capacity != null && queued.length > capacity) {
      const dropIds = queued.slice(capacity).map((row) => row.id);
      const dropped = await this.followupsService.cancelScheduledFollowups(
        payload.organizationId,
        dropIds,
        'quota_reduced',
      );
      this.logger.log(
        `Dropped ${dropped} queued follow-up(s) on ${instance.name} to fit capacity ${capacity}`,
      );
    }

    const remaining =
      capacity == null
        ? 1
        : Math.max(0, capacity - Math.min(queued.length, capacity));
    if (payload.followupsEnabled && remaining > 0) {
      this.startKickoffAllActive(payload.organizationId);
    }
  }

  async orderLeadsForFairCoverage(
    organizationId: string,
    campaignId: string,
    leadIds: string[],
  ): Promise<string[]> {
    if (leadIds.length === 0) return [];
    const rows = await this.db.db
      .select({
        id: leads.id,
      })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          inArray(leads.id, leadIds),
        ),
      )
      .orderBy(
        sql`exists (
          select 1 from lead_followups lf
          where lf.lead_id = ${leads.id}
            and lf.status = 'scheduled'
        )`,
        sql`(
          select count(*) from lead_followups lf
          where lf.lead_id = ${leads.id}
            and lf.campaign_id = ${campaignId}::uuid
            and lf.type <> 'human_initiated'
        )`,
        asc(leads.createdAt),
        asc(leads.id),
      );
    const ranked = rows.map((row) => row.id);
    const seen = new Set(ranked);
    for (const id of leadIds) {
      if (!seen.has(id)) ranked.push(id);
    }
    return ranked;
  }

  async createKickoffQuotaTracker(
    organizationId: string,
  ): Promise<KickoffQuotaTracker> {
    type QuotaInstance = {
      id: string;
      channel: 'evolution' | 'official';
      followupMaxPerHour: number | null;
      followupMinGapSeconds: number | null;
      followupMaxPerDay: number | null;
      followupStartTime: string | null;
      followupEndTime: string | null;
    };
    const [waRows, igRows, messengerRows] = await Promise.all([
      this.db.db
        .select()
        .from(whatsappInstances)
        .where(eq(whatsappInstances.organizationId, organizationId)),
      this.db.db
        .select()
        .from(instagramInstances)
        .where(eq(instagramInstances.organizationId, organizationId)),
      this.db.db
        .select()
        .from(messengerInstances)
        .where(eq(messengerInstances.organizationId, organizationId)),
    ]);
    const byPid = new Map<string, QuotaInstance>();
    for (const row of waRows) {
      byPid.set(row.providerInstanceId, {
        id: row.id,
        channel: String(row.provider || '')
          .toLowerCase()
          .includes('evolution')
          ? 'evolution'
          : 'official',
        followupMaxPerHour: row.followupMaxPerHour,
        followupMinGapSeconds: row.followupMinGapSeconds,
        followupMaxPerDay: row.followupMaxPerDay,
        followupStartTime: row.followupStartTime,
        followupEndTime: row.followupEndTime,
      });
    }
    for (const row of igRows) {
      byPid.set(row.id, {
        id: row.id,
        channel: 'official',
        followupMaxPerHour: row.followupMaxPerHour,
        followupMinGapSeconds: row.followupMinGapSeconds,
        followupMaxPerDay: row.followupMaxPerDay,
        followupStartTime: row.followupStartTime,
        followupEndTime: row.followupEndTime,
      });
    }
    for (const row of messengerRows) {
      byPid.set(row.id, {
        id: row.id,
        channel: 'official',
        followupMaxPerHour: row.followupMaxPerHour,
        followupMinGapSeconds: row.followupMinGapSeconds,
        followupMaxPerDay: row.followupMaxPerDay,
        followupStartTime: row.followupStartTime,
        followupEndTime: row.followupEndTime,
      });
    }
    const queuedRows = await this.instanceQueuedCounts(organizationId);
    const queued = new Map(
      queuedRows.map((row) => [row.instanceId, row.queued]),
    );
    const reserved = new Map<string, number>();
    const pidCache = new Map<string, string | null>();

    const capacityOf = (instance: QuotaInstance) => {
      const limits = this.rateLimiter.resolveLimits(instance.channel, {
        maxPerHour: instance.followupMaxPerHour,
        minGapSeconds: instance.followupMinGapSeconds,
        maxPerDay: instance.followupMaxPerDay,
      });
      return instanceDailySendCapacity({
        maxPerHour: limits.maxPerHour,
        maxPerDay: limits.maxPerDay,
        minGapSeconds: limits.minGapSeconds,
        startTime: instance.followupStartTime,
        endTime: instance.followupEndTime,
      });
    };

    const pidFor = async (conversationId: string) => {
      if (pidCache.has(conversationId)) return pidCache.get(conversationId);
      const rows: Array<{ pid?: string | null }> = Array.from(
        (await this.db.db.execute(sql`
        select m.metadata->>'providerInstanceId' as pid
        from messages m
        where m.conversation_id = ${conversationId}::uuid
          and m.deleted_at is null
          and m.metadata->>'providerInstanceId' is not null
        order by m.created_at desc
        limit 1
      `)) as unknown as Array<{ pid?: string | null }>,
      );
      const pid = rows[0]?.pid || null;
      pidCache.set(conversationId, pid);
      return pid;
    };

    return {
      hasRoom: async (conversationId: string) => {
        const pid = await pidFor(conversationId);
        if (!pid) return true;
        const instance = byPid.get(pid);
        if (!instance) return true;
        const capacity = capacityOf(instance);
        if (capacity == null) return true;
        const used =
          (queued.get(instance.id) || 0) + (reserved.get(instance.id) || 0);
        return used < capacity;
      },
      commit: async (conversationId: string) => {
        const pid = await pidFor(conversationId);
        if (!pid) return;
        const instance = byPid.get(pid);
        if (!instance) return;
        reserved.set(instance.id, (reserved.get(instance.id) || 0) + 1);
      },
    };
  }

  private async scheduledAiFollowupIdsForProvider(
    organizationId: string,
    providerInstanceId: string,
  ): Promise<Array<{ id: string }>> {
    const rows = await this.db.db.execute(sql`
      SELECT lf.id
      FROM lead_followups lf
      JOIN leads l ON l.id = lf.lead_id
      JOIN LATERAL (
        SELECT m.metadata->>'providerInstanceId' AS iid
        FROM messages m
        WHERE m.conversation_id = COALESCE(lf.conversation_id, l.conversation_id)
          AND m.deleted_at IS NULL
          AND m.metadata->>'providerInstanceId' IS NOT NULL
        ORDER BY m.created_at DESC
        LIMIT 1
      ) last_msg ON true
      WHERE lf.organization_id = ${organizationId}::uuid
        AND lf.status = 'scheduled'
        AND lf.type <> 'human_initiated'
        AND last_msg.iid = ${providerInstanceId}
      ORDER BY lf.due_at ASC
    `);
    return Array.from(rows as unknown as Array<{ id: string }>);
  }
}
