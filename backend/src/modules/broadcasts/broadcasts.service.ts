import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  broadcasts,
  broadcastChannels,
  broadcastRecipients,
  broadcastEvents,
  type BroadcastType,
} from '../../core/database/schema/broadcasts.js';
import { leads } from '../../core/database/schema/leads.js';
import { conversations } from '../../core/database/schema/conversations.js';
import { isCustomerOptOutMessage } from '../ai/utils/customer-opt-out.util.js';
import { withNonSellSegmentsExcluded } from '../ai/services/segment-playbooks/customer-type-mode.query.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { products } from '../../core/database/schema/products.js';
import { LeadsService } from '../leads/leads.service.js';
import { campaignToLeadQueryDto } from '../followups/utils/campaign-lead-query.util.js';
import { FollowupRateLimiterService } from '../followups/followup-rate-limiter.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { WhatsappInstancesService } from '../evolution/services/whatsapp-instances.service.js';
import {
  inferTimezoneFromPhone,
  timezoneLabel,
} from './utils/phone-timezone.util.js';
import {
  firstProductImageUrl,
  normalizeBroadcastGap,
  normalizeBroadcastMaxPerDay,
  normalizeBroadcastWindow,
  broadcastChannelLimits,
  normalizeBroadcastVariants,
  assignShuffledVariantIndexes,
  MAX_BROADCAST_VARIANTS,
} from './utils/broadcast-normalize.util.js';
import {
  buildBroadcastInstanceLookup,
  firstMatchingBroadcastPid,
  pickBroadcastInstance,
} from './utils/broadcast-assign.util.js';
import {
  toEvolutionCustomerPhone,
  isPlatformSenderId,
} from '../leads/utils/phone.util.js';
import { isPgUniqueViolation } from '../leads/utils/conversation-lead-lock.util.js';
import { isMissingBroadcastsRelation } from './utils/broadcast-pg.util.js';
import type {
  CreateBroadcastDto,
  PreviewBroadcastDto,
  BroadcastChannelInputDto,
} from './dto/broadcast.dto.js';
import { currentOrgTimezone } from '../../shared/utils/request-timezone.context.js';
import { META_CLOUD_PROVIDER, isWabaProvider } from '../evolution/providers/meta-cloud-env.js';

export const BROADCASTS_QUEUE = 'broadcasts';
export const PROCESS_BROADCAST_INSTANCE = 'process-broadcast-instance';

const MAX_SNAPSHOT = 10000;

export type BroadcastInstanceJob = {
  organizationId: string;
  broadcastId: string;
  instanceId: string;
};

type EvolutionInstance = {
  id: string;
  name: string;
  providerInstanceId: string;
  status: string;
  provider: string;
  followupMaxPerHour: number | null;
  followupMinGapSeconds: number | null;
  followupMaxPerDay: number | null;
  followupStartTime: string | null;
  followupEndTime: string | null;
  followupTimezone: string | null;
};

export type SelectedBroadcastChannelInstance = {
  id: string;
  name: string;
  providerInstanceId: string;
  status: string;
  provider: string;
  metadata?: unknown;
  startTime: string | null;
  endTime: string | null;
  gapMinSeconds: number;
  gapMaxSeconds: number;
  maxPerDay: number | null;
};

@Injectable()
export class BroadcastsService {
  private readonly logger = new Logger(BroadcastsService.name);

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => LeadsService))
    private readonly leadsService: LeadsService,
    private readonly rateLimiter: FollowupRateLimiterService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @InjectQueue(BROADCASTS_QUEUE)
    private readonly queue: Queue,
    @Inject(forwardRef(() => WhatsappInstancesService))
    private readonly whatsappInstancesService: WhatsappInstancesService,
  ) {}

  async getDoubletickTemplates(organizationId: string, instanceId: string) {
    return this.whatsappInstancesService.getTemplatesForInstance(
      organizationId,
      instanceId,
    );
  }

  isEvolutionProvider(provider?: string | null): boolean {
    return String(provider || '')
      .toLowerCase()
      .includes('evolution');
  }

  private rethrowBroadcastDb(err: unknown): never {
    if (isMissingBroadcastsRelation(err)) {
      this.logger.error(
        'Broadcasts tables are missing. Run npm run db:migrate and restart the API.',
      );
      throw new ServiceUnavailableException(
        'Broadcasts are not ready on this database yet. Run migrations and restart the API.',
      );
    }
    throw err;
  }

  instanceJobId(broadcastId: string, instanceId: string) {
    return `broadcast-${broadcastId}-${instanceId}`;
  }

  async listEvolutionInstances(
    organizationId: string,
  ): Promise<EvolutionInstance[]> {
    const rows = await this.db.db
      .select({
        id: whatsappInstances.id,
        name: whatsappInstances.name,
        providerInstanceId: whatsappInstances.providerInstanceId,
        status: whatsappInstances.status,
        provider: whatsappInstances.provider,
        followupMaxPerHour: whatsappInstances.followupMaxPerHour,
        followupMinGapSeconds: whatsappInstances.followupMinGapSeconds,
        followupMaxPerDay: whatsappInstances.followupMaxPerDay,
        followupStartTime: whatsappInstances.followupStartTime,
        followupEndTime: whatsappInstances.followupEndTime,
        followupTimezone: whatsappInstances.followupTimezone,
      })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.organizationId, organizationId));
    return rows.filter((row) => this.isEvolutionProvider(row.provider));
  }

  /** Official template numbers of this org: DoubleTick and WhatsApp Cloud API. */
  async listDoubletickInstances(organizationId: string) {
    const rows = await this.db.db
      .select({
        id: whatsappInstances.id,
        name: whatsappInstances.name,
        providerInstanceId: whatsappInstances.providerInstanceId,
        status: whatsappInstances.status,
        provider: whatsappInstances.provider,
        metadata: whatsappInstances.metadata,
        followupMaxPerDay: whatsappInstances.followupMaxPerDay,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          inArray(whatsappInstances.provider, ['doubletick', META_CLOUD_PROVIDER]),
        ),
      );
    // The key / token never leaves the server: callers only learn that it is there.
    return rows.map(({ metadata, ...row }) => ({
      ...row,
      metadata: row.provider === META_CLOUD_PROVIDER ? {} : metadata,
      hasApiKey:
        row.provider === META_CLOUD_PROVIDER
          ? !!(metadata as any)?.accessToken
          : !!(metadata as any)?.apiKey,
    }));
  }

  private async loadSelectedEvolution(
    organizationId: string,
    channels: BroadcastChannelInputDto[],
  ): Promise<
    Array<
      EvolutionInstance & {
        startTime: string | null;
        endTime: string | null;
        gapMinSeconds: number;
        gapMaxSeconds: number;
        maxPerDay: number | null;
      }
    >
  > {
    if (!channels?.length) {
      throw new BadRequestException(
        'Select at least one Unofficial WhatsApp API number',
      );
    }
    const ids = [...new Set(channels.map((c) => c.whatsappInstanceId))];
    const instances = await this.listEvolutionInstances(organizationId);
    const byId = new Map(instances.map((row) => [row.id, row]));
    const selected = ids.map((id) => {
      const inst = byId.get(id);
      if (!inst) {
        throw new BadRequestException(
          'One or more selected channels are not Unofficial WhatsApp API numbers',
        );
      }
      const input = channels.find((c) => c.whatsappInstanceId === id)!;
      const window = normalizeBroadcastWindow(
        input.startTime ?? inst.followupStartTime,
        input.endTime ?? inst.followupEndTime,
      );
      const gap = normalizeBroadcastGap(
        input.gapMinSeconds,
        input.gapMaxSeconds,
      );
      return {
        ...inst,
        startTime: window.startTime,
        endTime: window.endTime,
        ...gap,
        maxPerDay: normalizeBroadcastMaxPerDay(input.maxPerDay),
      };
    });
    return selected;
  }

  /**
   * Like loadSelectedEvolution but for DoubleTick (official WABA) instances.
   * No strict window or anti-ban gap required — Meta enforces rate limits.
   * Default gap is 2s-5s for polite pacing.
   */
  private async loadSelectedDoubletick(
    organizationId: string,
    channels: BroadcastChannelInputDto[],
  ): Promise<SelectedBroadcastChannelInstance[]> {
    if (!channels?.length) {
      throw new BadRequestException(
        'Select at least one official WhatsApp number (DoubleTick or WhatsApp Cloud API)',
      );
    }
    const ids = [...new Set(channels.map((c) => c.whatsappInstanceId))];
    const instances = await this.listDoubletickInstances(organizationId);
    const byId = new Map(instances.map((row) => [row.id, row]));
    const selected: SelectedBroadcastChannelInstance[] = ids.map((id) => {
      const inst = byId.get(id);
      if (!inst) {
        throw new BadRequestException(
          'One or more selected channels are not official WhatsApp numbers (DoubleTick or WhatsApp Cloud API)',
        );
      }
      if (!inst.hasApiKey) {
        throw new BadRequestException(
          inst.provider === META_CLOUD_PROVIDER
            ? `WhatsApp Cloud API number "${inst.name}" is not connected. Reconnect it.`
            : `DoubleTick number "${inst.name}" has no API key configured`,
        );
      }
      const input = channels.find((c) => c.whatsappInstanceId === id);
      const window = normalizeBroadcastWindow(input?.startTime, input?.endTime);
      if (
        (input?.startTime && !window.startTime) ||
        (input?.endTime && !window.endTime)
      ) {
        throw new BadRequestException(
          'Broadcast working hours must use valid 24-hour HH:MM times',
        );
      }
      return {
        id: inst.id,
        name: inst.name,
        providerInstanceId: inst.providerInstanceId,
        status: inst.status,
        provider: inst.provider,
        metadata: inst.metadata,
        startTime: window.startTime,
        endTime: window.endTime,
        gapMinSeconds: 0,
        gapMaxSeconds: 0,
        maxPerDay: normalizeBroadcastMaxPerDay(input?.maxPerDay),
      };
    });
    return selected;
  }

  async remainingQuota(
    instance: {
      providerInstanceId: string;
      startTime?: string | null;
      endTime?: string | null;
      gapMinSeconds?: number;
      gapMaxSeconds?: number;
      maxPerDay?: number | null;
    },
    isDoubletick = false,
  ): Promise<{
    capacity: number;
    used: number;
    remaining: number;
  }> {
    if (isDoubletick && !instance.maxPerDay) {
      const usage = await this.rateLimiter.peekUsage(
        instance.providerInstanceId,
        'broadcast',
      );
      return {
        capacity: 999_999,
        used: usage.dayCount,
        remaining: 999_999,
      };
    }
    const limits = broadcastChannelLimits(instance);
    const capacity = Math.max(1, limits.maxPerDay || 1);
    const usage = await this.rateLimiter.peekUsage(
      instance.providerInstanceId,
      'broadcast',
    );
    const remaining = Math.max(0, capacity - usage.dayCount);
    return { capacity, used: usage.dayCount, remaining };
  }

  private async conversationEvolutionPids(
    conversationIds: string[],
    evolutionKeys: string[],
    direction: 'last' | 'origin',
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!conversationIds.length || !evolutionKeys.length) return out;
    const orderBy =
      direction === 'last'
        ? sql`ORDER BY m.conversation_id, m.created_at DESC`
        : sql`ORDER BY m.conversation_id, m.created_at ASC`;
    const keyList = sql.join(
      evolutionKeys.map((key) => sql`${key}`),
      sql`, `,
    );
    for (let i = 0; i < conversationIds.length; i += 500) {
      const chunk = conversationIds.slice(i, i + 500);
      const result = await this.db.db.execute(sql`
        SELECT DISTINCT ON (m.conversation_id)
          m.conversation_id AS conversation_id,
          m.metadata->>'providerInstanceId' AS pid
        FROM messages m
        WHERE m.deleted_at IS NULL
          AND m.conversation_id IN (${sql.join(
            chunk.map((id) => sql`${id}`),
            sql`, `,
          )})
          AND m.metadata->>'providerInstanceId' IN (${keyList})
        ${orderBy}
      `);
      const rows = (
        Array.isArray(result)
          ? result
          : (result as { rows?: unknown[] }).rows || []
      ) as Array<{
        conversation_id?: string;
        pid?: string | null;
      }>;
      for (const row of rows) {
        const convId = String(
          row.conversation_id ||
            (row as { conversationId?: string }).conversationId ||
            '',
        );
        const pid = (row.pid || '').trim();
        if (convId && pid) out.set(convId, pid);
      }
    }
    return out;
  }

  private async loadAudienceRows<T>(
    ids: string[],
    load: (chunk: string[]) => PromiseLike<T[]>,
  ): Promise<T[]> {
    const rows: T[] = [];
    for (let i = 0; i < ids.length; i += 1000) {
      rows.push(...(await load(ids.slice(i, i + 1000))));
    }
    return rows;
  }

  private async buildAudience(
    organizationId: string,
    selected: SelectedBroadcastChannelInstance[],
    leadQuery: PreviewBroadcastDto['leadQuery'],
    filterSpec: PreviewBroadcastDto['filterSpec'],
    timezoneMode: 'strict' | 'customer_phone',
    strictTimezone: string,
  ) {
    const query = campaignToLeadQueryDto(leadQuery, filterSpec);
    // Vendors / suppliers (collect or ignore customer types) never receive sales broadcasts.
    query.excludeSegmentId = await withNonSellSegmentsExcluded(
      this.db,
      organizationId,
      query.excludeSegmentId,
    );
    const { ids, total } = await this.leadsService.listIds(
      organizationId,
      query,
      {
        max: selected.every((channel) => isWabaProvider(channel.provider))
          ? null
          : MAX_SNAPSHOT,
      },
    );
    const uniqueIds = [...new Set(ids)];
    const leadRows = await this.loadAudienceRows(uniqueIds, (chunk) =>
      this.db.db
        .select({
          id: leads.id,
          phone: leads.phone,
          conversationId: leads.conversationId,
        })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, organizationId),
            inArray(leads.id, chunk),
          ),
        ),
    );
    const convIds = [
      ...new Set(
        leadRows
          .map((row) => row.conversationId)
          .filter((id): id is string => !!id),
      ),
    ];
    const convRows = await this.loadAudienceRows(convIds, (chunk) =>
      this.db.db
        .select({
          id: conversations.id,
          customerPhone: conversations.customerPhone,
          blockedAt: conversations.blockedAt,
        })
        .from(conversations)
        .where(inArray(conversations.id, chunk)),
    );
    const convById = new Map(convRows.map((row) => [row.id, row]));

    const allEvolution = await this.listEvolutionInstances(organizationId);
    const evolutionKeys = [
      ...new Set(
        allEvolution.flatMap((row) =>
          [row.id, row.providerInstanceId].filter(Boolean),
        ),
      ),
    ];
    const convIdsForPid = [
      ...new Set(
        leadRows
          .map((row) => row.conversationId)
          .filter((id): id is string => !!id),
      ),
    ];
    const [lastEvoPid, originEvoPid] = await Promise.all([
      this.conversationEvolutionPids(convIdsForPid, evolutionKeys, 'last'),
      this.conversationEvolutionPids(convIdsForPid, evolutionKeys, 'origin'),
    ]);

    const selectedByPid = buildBroadcastInstanceLookup(selected);
    const rrOrder = selected.map((row) => row.id);
    let rr = 0;
    const skipReasons: Record<string, number> = {};
    const tzHistogram: Record<string, number> = {};
    const assignedCounts = new Map<string, number>(
      selected.map((row) => [row.id, 0]),
    );
    const assignedPreferred = new Map<string, number>(
      selected.map((row) => [row.id, 0]),
    );
    const assignedRoundRobin = new Map<string, number>(
      selected.map((row) => [row.id, 0]),
    );
    const recipients: Array<{
      leadId: string;
      conversationId: string | null;
      assignedInstanceId: string;
      phoneE164: string;
      inferredTimezone: string;
      timezoneSource: 'strict' | 'phone_country' | 'phone_overlap' | 'fallback';
      variantIndex: number;
      status: 'pending' | 'skipped';
      skipReason?: string;
    }> = [];

    const bumpSkip = (reason: string) => {
      skipReasons[reason] = (skipReasons[reason] || 0) + 1;
    };

    const seenLeadIds = new Set<string>();
    for (const lead of leadRows) {
      if (seenLeadIds.has(lead.id)) continue;
      seenLeadIds.add(lead.id);
      const conv = lead.conversationId
        ? convById.get(lead.conversationId)
        : undefined;
      if (conv?.blockedAt) {
        bumpSkip('blocked');
        recipients.push({
          leadId: lead.id,
          conversationId: lead.conversationId,
          assignedInstanceId: rrOrder[0],
          phoneE164: '',
          inferredTimezone: strictTimezone,
          timezoneSource: 'fallback',
          variantIndex: 0,
          status: 'skipped',
          skipReason: 'blocked',
        });
        continue;
      }
      const convPhone = conv?.customerPhone;
      const usableConv =
        conv && convPhone && !isPlatformSenderId(convPhone) ? conv : null;
      const phoneRaw = usableConv?.customerPhone || lead.phone;
      const tz = inferTimezoneFromPhone(phoneRaw, {
        fallbackTimezone: strictTimezone,
      });
      const phoneE164 =
        tz.e164Digits || toEvolutionCustomerPhone(phoneRaw || '') || '';
      if (!phoneE164) {
        bumpSkip('no_phone');
        recipients.push({
          leadId: lead.id,
          conversationId: usableConv?.id || null,
          assignedInstanceId: rrOrder[0],
          phoneE164: '',
          inferredTimezone: tz.inferredTimezone,
          timezoneSource: tz.source,
          variantIndex: 0,
          status: 'skipped',
          skipReason: 'no_phone',
        });
        continue;
      }

      const label =
        timezoneMode === 'strict'
          ? `strict:${strictTimezone}`
          : timezoneLabel(tz);
      tzHistogram[label] = (tzHistogram[label] || 0) + 1;

      const preferredPid = firstMatchingBroadcastPid(
        [
          lead.conversationId ? lastEvoPid.get(lead.conversationId) : null,
          lead.conversationId ? originEvoPid.get(lead.conversationId) : null,
        ],
        selectedByPid,
      );
      const pick = pickBroadcastInstance({
        preferredProviderInstanceId: preferredPid,
        selectedByPid,
        rrOrder,
        rrIndex: rr,
      });
      rr = pick.nextRr;
      const assignedInstanceId = pick.instanceId;
      assignedCounts.set(
        assignedInstanceId,
        (assignedCounts.get(assignedInstanceId) || 0) + 1,
      );
      if (pick.via === 'preferred') {
        assignedPreferred.set(
          assignedInstanceId,
          (assignedPreferred.get(assignedInstanceId) || 0) + 1,
        );
      } else {
        assignedRoundRobin.set(
          assignedInstanceId,
          (assignedRoundRobin.get(assignedInstanceId) || 0) + 1,
        );
      }
      recipients.push({
        leadId: lead.id,
        conversationId: usableConv?.id || null,
        assignedInstanceId,
        phoneE164,
        inferredTimezone:
          timezoneMode === 'strict' ? strictTimezone : tz.inferredTimezone,
        timezoneSource: timezoneMode === 'strict' ? 'strict' : tz.source,
        variantIndex: 0,
        status: 'pending',
      });
    }

    return {
      totalMatched: total,
      recipients,
      skipReasons,
      tzHistogram,
      assignedCounts,
      assignedPreferred,
      assignedRoundRobin,
    };
  }

  async preview(organizationId: string, body: PreviewBroadcastDto) {
    try {
      return await this.previewUnsafe(organizationId, body);
    } catch (err) {
      this.rethrowBroadcastDb(err);
    }
  }

  private async previewUnsafe(
    organizationId: string,
    body: PreviewBroadcastDto,
  ) {
    const isDoubletick = body.broadcastType === 'doubletick_template';
    const timezoneMode =
      body.timezoneMode === 'customer_phone' ? 'customer_phone' : 'strict';
    const strictTimezone =
      parseIana(body.strictTimezone) || currentOrgTimezone(); // request's org
    const selected = isDoubletick
      ? await this.loadSelectedDoubletick(organizationId, body.channels)
      : await this.loadSelectedEvolution(organizationId, body.channels);
    const audience = await this.buildAudience(
      organizationId,
      selected,
      body.leadQuery,
      body.filterSpec,
      timezoneMode,
      strictTimezone,
    );
    const byInstance = await Promise.all(
      selected.map(async (inst) => {
        const quota =
          isDoubletick && !inst.maxPerDay
            ? null
            : await this.remainingQuota(inst, isDoubletick);
        const assigned = audience.assignedCounts.get(inst.id) || 0;
        const preferred = audience.assignedPreferred.get(inst.id) || 0;
        const roundRobin = audience.assignedRoundRobin.get(inst.id) || 0;
        const overQuota = quota !== null && assigned > quota.remaining;
        return {
          instanceId: inst.id,
          instanceName: inst.name,
          status: inst.status,
          assigned,
          preferred,
          roundRobin,
          quota,
          overQuota,
          gapMinSeconds: inst.gapMinSeconds,
          gapMaxSeconds: inst.gapMaxSeconds,
          startTime: inst.startTime,
          endTime: inst.endTime,
        };
      }),
    );
    const overQuota = byInstance.some((row) => row.overQuota);
    return {
      totalMatched: audience.totalMatched,
      sendable: audience.recipients.filter((r) => r.status === 'pending')
        .length,
      skipped: audience.recipients.filter((r) => r.status === 'skipped').length,
      skipReasons: audience.skipReasons,
      tzHistogram: audience.tzHistogram,
      byInstance,
      overflowRecommended:
        !isDoubletick && overQuota && body.allowOverflow !== true,
      truncated: !isDoubletick && audience.totalMatched > MAX_SNAPSHOT,
    };
  }

  async create(
    organizationId: string,
    userId: string,
    body: CreateBroadcastDto,
  ) {
    try {
      return await this.createUnsafe(organizationId, userId, body);
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw new BadRequestException(
          'Could not freeze this lead list (duplicate recipient). Refresh and try again.',
        );
      }
      this.rethrowBroadcastDb(err);
    }
  }

  private async createUnsafe(
    organizationId: string,
    userId: string,
    body: CreateBroadcastDto,
  ) {
    const name = (body.name || '').trim();
    if (!name) throw new BadRequestException('Name is required');

    const isDoubletick = body.broadcastType === 'doubletick_template';
    if (isDoubletick) {
      const templateName = (body.templateName || '').trim();
      if (!templateName) {
        throw new BadRequestException(
          'Template name is required for a template broadcast',
        );
      }
      const timezoneMode =
        body.timezoneMode === 'customer_phone' ? 'customer_phone' : 'strict';
      const strictTimezone =
        parseIana(body.strictTimezone) || currentOrgTimezone();
      const selected = await this.loadSelectedDoubletick(
        organizationId,
        body.channels,
      );
      if (body.templateHeader) {
        const catalog = await this.getDoubletickTemplates(
          organizationId,
          selected[0].id,
        );
        const approved = catalog.templates.find(
          (template: any) =>
            template.name === templateName &&
            template.language === (body.templateLanguage || 'en'),
        );
        if (!approved || approved.headerType !== body.templateHeader.type) {
          throw new BadRequestException(
            'Header must match the selected approved template',
          );
        }
        if (
          body.templateHeader.type !== 'TEXT' &&
          !body.templateHeader.mediaUrl
        ) {
          throw new BadRequestException('A public HTTPS media URL is required');
        }
        if (
          body.templateHeader.type === 'TEXT' &&
          !approved.headerText?.includes('{{1}}')
        ) {
          throw new BadRequestException(
            'This template has no editable header variable',
          );
        }
      }
      const audience = await this.buildAudience(
        organizationId,
        selected,
        body.leadQuery,
        body.filterSpec,
        timezoneMode,
        strictTimezone,
      );

      const [created] = await this.db.db
        .insert(broadcasts)
        .values({
          organizationId,
          name,
          status: 'draft',
          leadQuery: body.leadQuery || {},
          filterSpec: body.filterSpec || null,
          productIds: [],
          messageBody: (body.messageBody || templateName).trim(),
          messageMode: 'same',
          variants: [],
          timezoneMode,
          strictTimezone,
          allowOverflow: false,
          broadcastType: 'doubletick_template',
          templateName,
          templateLanguage: body.templateLanguage || 'en',
          templatePlaceholders: body.templatePlaceholders || [],
          templateHeader: body.templateHeader || null,
          createdById: userId,
        })
        .returning();

      await this.db.db.insert(broadcastChannels).values(
        selected.map((inst) => ({
          broadcastId: created.id,
          whatsappInstanceId: inst.id,
          startTime: inst.startTime,
          endTime: inst.endTime,
          gapMinSeconds: inst.gapMinSeconds,
          gapMaxSeconds: inst.gapMaxSeconds,
          maxPerDay: inst.maxPerDay,
        })),
      );

      if (audience.recipients.length > 0) {
        const chunks: (typeof audience.recipients)[] = [];
        for (let i = 0; i < audience.recipients.length; i += 500) {
          chunks.push(audience.recipients.slice(i, i + 500));
        }
        for (const chunk of chunks) {
          await this.db.db.insert(broadcastRecipients).values(
            chunk.map((row) => ({
              organizationId,
              broadcastId: created.id,
              leadId: row.leadId,
              conversationId: row.conversationId,
              assignedInstanceId: row.assignedInstanceId,
              originalInstanceId: row.assignedInstanceId,
              phoneE164: row.phoneE164 || null,
              inferredTimezone: row.inferredTimezone,
              timezoneSource: row.timezoneSource,
              variantIndex: 0,
              status: row.status,
              skipReason: row.skipReason || null,
            })),
          );
        }
      }

      return this.get(organizationId, created.id);
    }
    const messageBody = (body.messageBody || '').trim();
    if (!messageBody) throw new BadRequestException('Message is required');
    const messageMode = body.messageMode === 'variants' ? 'variants' : 'same';
    const parsedVariants = normalizeBroadcastVariants(
      body.variants,
      messageBody,
    );
    const copyPool =
      messageMode === 'variants'
        ? parsedVariants
        : [
            {
              body: messageBody,
              productId:
                (body.productIds || []).find(Boolean) ||
                parsedVariants[0]?.productId ||
                null,
            },
          ];
    if (messageMode === 'variants' && copyPool.length < 2) {
      throw new BadRequestException(
        'Write or generate at least two message variants',
      );
    }
    if (copyPool.length > MAX_BROADCAST_VARIANTS) {
      throw new BadRequestException(
        `At most ${MAX_BROADCAST_VARIANTS} message variants`,
      );
    }
    const timezoneMode =
      body.timezoneMode === 'customer_phone' ? 'customer_phone' : 'strict';
    const strictTimezone =
      parseIana(body.strictTimezone) || currentOrgTimezone(); // request's org
    const selected = await this.loadSelectedEvolution(
      organizationId,
      body.channels,
    );
    const audience = await this.buildAudience(
      organizationId,
      selected,
      body.leadQuery,
      body.filterSpec,
      timezoneMode,
      strictTimezone,
    );
    const productIds = [
      ...new Set(
        copyPool
          .map((v) => v.productId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (productIds.length) {
      const found = await this.db.db
        .select({ id: products.id })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            inArray(products.id, productIds),
            isNull(products.deletedAt),
          ),
        );
      if (found.length !== productIds.length) {
        throw new BadRequestException('One or more products were not found');
      }
    }

    const pendingIndexes = assignShuffledVariantIndexes(
      audience.recipients.filter((row) => row.status === 'pending').length,
      copyPool.length,
    );
    let pendingCursor = 0;

    const [created] = await this.db.db
      .insert(broadcasts)
      .values({
        organizationId,
        name,
        status: 'draft',
        leadQuery: body.leadQuery || {},
        filterSpec: body.filterSpec || null,
        productIds,
        messageBody,
        messageMode,
        variants: copyPool,
        timezoneMode,
        strictTimezone,
        allowOverflow: body.allowOverflow === true,
        createdById: userId,
      })
      .returning();

    await this.db.db.insert(broadcastChannels).values(
      selected.map((inst) => ({
        broadcastId: created.id,
        whatsappInstanceId: inst.id,
        startTime: inst.startTime,
        endTime: inst.endTime,
        gapMinSeconds: inst.gapMinSeconds,
        gapMaxSeconds: inst.gapMaxSeconds,
        maxPerDay: inst.maxPerDay,
      })),
    );

    if (audience.recipients.length > 0) {
      const chunks: (typeof audience.recipients)[] = [];
      for (let i = 0; i < audience.recipients.length; i += 500) {
        chunks.push(audience.recipients.slice(i, i + 500));
      }
      for (const chunk of chunks) {
        await this.db.db.insert(broadcastRecipients).values(
          chunk.map((row) => ({
            organizationId,
            broadcastId: created.id,
            leadId: row.leadId,
            conversationId: row.conversationId,
            assignedInstanceId: row.assignedInstanceId,
            originalInstanceId: row.assignedInstanceId,
            phoneE164: row.phoneE164 || null,
            inferredTimezone: row.inferredTimezone,
            timezoneSource: row.timezoneSource,
            variantIndex:
              row.status === 'pending'
                ? pendingIndexes[pendingCursor++] || 0
                : 0,
            status: row.status,
            skipReason: row.skipReason || null,
          })),
        );
      }
    }

    return this.get(organizationId, created.id);
  }

  async list(organizationId: string) {
    try {
      return await this.listUnsafe(organizationId);
    } catch (err) {
      this.rethrowBroadcastDb(err);
    }
  }

  private async listUnsafe(organizationId: string) {
    let rows: any[];
    try {
      rows = await this.db.db
        .select()
        .from(broadcasts)
        .where(eq(broadcasts.organizationId, organizationId))
        .orderBy(desc(broadcasts.createdAt));
    } catch (err: any) {
      if (err?.code === '42703' || /broadcast_type/i.test(err?.message || '')) {
        this.logger.warn(
          'broadcast_type column missing in broadcasts table, falling back to legacy select',
        );
        const rawResult = await (this.db as any).client`
          SELECT id, organization_id, name, status, lead_query, filter_spec, product_ids,
                 message_body, message_mode, variants, timezone_mode, strict_timezone,
                 allow_overflow, created_by_id, started_at, completed_at, created_at, updated_at
          FROM broadcasts
          WHERE organization_id = ${organizationId}::uuid
          ORDER BY created_at DESC
        `;
        rows = rawResult.map((r: any) => ({
          id: r.id,
          organizationId: r.organization_id,
          name: r.name,
          status: r.status,
          leadQuery: r.lead_query,
          filterSpec: r.filter_spec,
          productIds: r.product_ids || [],
          messageBody: r.message_body || '',
          messageMode: r.message_mode || 'same',
          variants: r.variants || [],
          timezoneMode: r.timezone_mode || 'strict',
          strictTimezone: r.strict_timezone || 'Asia/Kolkata',
          allowOverflow: r.allow_overflow ?? false,
          createdById: r.created_by_id,
          startedAt: r.started_at,
          completedAt: r.completed_at,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          broadcastType: 'evolution' as const,
          templateName: null,
          templateLanguage: null,
          templatePlaceholders: [],
        }));
      } else {
        throw err;
      }
    }
    const ids = rows.map((row) => row.id);
    const stats = await this.statsFor(ids);
    const instanceRows =
      ids.length === 0
        ? []
        : await this.db.db
            .select({
              broadcastId: broadcastRecipients.broadcastId,
              instanceId: broadcastRecipients.assignedInstanceId,
              instanceName: whatsappInstances.name,
              status: broadcastRecipients.status,
              count: sql<number>`count(*)::int`,
            })
            .from(broadcastRecipients)
            .leftJoin(
              whatsappInstances,
              eq(whatsappInstances.id, broadcastRecipients.assignedInstanceId),
            )
            .where(inArray(broadcastRecipients.broadcastId, ids))
            .groupBy(
              broadcastRecipients.broadcastId,
              broadcastRecipients.assignedInstanceId,
              whatsappInstances.name,
              broadcastRecipients.status,
            );
    const byInstance = new Map<
      string,
      Array<{
        instanceId: string | null;
        instanceName: string;
        pending: number;
        sent: number;
        failed: number;
      }>
    >();
    for (const row of instanceRows) {
      const list = byInstance.get(row.broadcastId) || [];
      let entry = list.find((e) => e.instanceId === row.instanceId);
      if (!entry) {
        entry = {
          instanceId: row.instanceId,
          instanceName: row.instanceName || 'Unknown',
          pending: 0,
          sent: 0,
          failed: 0,
        };
        list.push(entry);
      }
      const n = Number(row.count) || 0;
      if (row.status === 'pending' || row.status === 'sending') {
        entry.pending += n;
      }
      if (row.status === 'sent') entry.sent += n;
      if (row.status === 'failed') entry.failed += n;
      byInstance.set(row.broadcastId, list);
    }
    return rows.map((row) => ({
      ...row,
      stats: stats.get(row.id) || emptyStats(),
      byInstance: byInstance.get(row.id) || [],
    }));
  }

  async get(organizationId: string, id: string) {
    try {
      return await this.getUnsafe(organizationId, id);
    } catch (err) {
      this.rethrowBroadcastDb(err);
    }
  }

  private async getUnsafe(organizationId: string, id: string) {
    let row: any;
    try {
      const result = await this.db.db
        .select()
        .from(broadcasts)
        .where(
          and(
            eq(broadcasts.id, id),
            eq(broadcasts.organizationId, organizationId),
          ),
        )
        .limit(1);
      row = result[0];
    } catch (err: any) {
      if (err?.code === '42703' || /broadcast_type/i.test(err?.message || '')) {
        const rawResult = await (this.db as any).client`
          SELECT id, organization_id, name, status, lead_query, filter_spec, product_ids,
                 message_body, message_mode, variants, timezone_mode, strict_timezone,
                 allow_overflow, created_by_id, started_at, completed_at, created_at, updated_at
          FROM broadcasts
          WHERE id = ${id}::uuid AND organization_id = ${organizationId}::uuid
          LIMIT 1
        `;
        if (rawResult[0]) {
          const r = rawResult[0];
          row = {
            id: r.id,
            organizationId: r.organization_id,
            name: r.name,
            status: r.status,
            leadQuery: r.lead_query,
            filterSpec: r.filter_spec,
            productIds: r.product_ids || [],
            messageBody: r.message_body || '',
            messageMode: r.message_mode || 'same',
            variants: r.variants || [],
            timezoneMode: r.timezone_mode || 'strict',
            strictTimezone: r.strict_timezone || 'Asia/Kolkata',
            allowOverflow: r.allow_overflow ?? false,
            createdById: r.created_by_id,
            startedAt: r.started_at,
            completedAt: r.completed_at,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
            broadcastType: 'evolution' as const,
            templateName: null,
            templateLanguage: null,
            templatePlaceholders: [],
          };
        }
      } else {
        throw err;
      }
    }
    if (!row) throw new NotFoundException('Broadcast not found');
    const channels = await this.db.db
      .select()
      .from(broadcastChannels)
      .where(eq(broadcastChannels.broadcastId, id));
    const isDoubletick = row.broadcastType === 'doubletick_template';
    const instances = isDoubletick
      ? await this.listDoubletickInstances(organizationId)
      : await this.listEvolutionInstances(organizationId);
    const byId = new Map(instances.map((i) => [i.id, i]));
    const stats = (await this.statsFor([id])).get(id) || emptyStats();
    const byInstance = await this.instanceStats(id, channels, byId);
    return {
      ...row,
      channels: channels.map((ch) => ({
        ...ch,
        instanceName: byId.get(ch.whatsappInstanceId)?.name || 'Unknown',
        instanceStatus: byId.get(ch.whatsappInstanceId)?.status || null,
        providerInstanceId:
          byId.get(ch.whatsappInstanceId)?.providerInstanceId || null,
      })),
      stats,
      byInstance,
    };
  }

  /** Up to 200 most-recently-updated recipients in a given status, with who they are and why. */
  async listRecipients(
    organizationId: string,
    id: string,
    status: 'failed' | 'skipped' | 'pending',
  ) {
    const rows = await this.db.db
      .select({
        leadId: broadcastRecipients.leadId,
        name: leads.name,
        phone: broadcastRecipients.phoneE164,
        error: broadcastRecipients.error,
        skipReason: broadcastRecipients.skipReason,
        updatedAt: broadcastRecipients.updatedAt,
      })
      .from(broadcastRecipients)
      .innerJoin(broadcasts, eq(broadcasts.id, broadcastRecipients.broadcastId))
      .leftJoin(leads, eq(leads.id, broadcastRecipients.leadId))
      .where(
        and(
          eq(broadcastRecipients.broadcastId, id),
          eq(broadcasts.organizationId, organizationId),
          eq(broadcastRecipients.status, status),
        ),
      )
      .orderBy(desc(broadcastRecipients.updatedAt))
      .limit(200);
    return rows;
  }

  /**
   * Actual sent-count per minute for the whole broadcast, from its first send to
   * now — reconstructed from `sentAt` rather than sampled client-side, so it
   * covers the whole run even if the dashboard was opened after it started.
   */
  /**
   * Grouped by deliveredAt (confirmed by DoubleTick's status webhook), not
   * sentAt (just "DoubleTick accepted the API call") — sentAt alone made this
   * look many times faster than messages were actually reaching WhatsApp.
   */
  async sendTimeline(organizationId: string, id: string) {
    const minute = sql<string>`date_trunc('minute', ${broadcastRecipients.deliveredAt})`;
    const rows = await this.db.db
      .select({ minute, count: sql<number>`count(*)::int` })
      .from(broadcastRecipients)
      .innerJoin(broadcasts, eq(broadcasts.id, broadcastRecipients.broadcastId))
      .where(
        and(
          eq(broadcastRecipients.broadcastId, id),
          eq(broadcasts.organizationId, organizationId),
          isNotNull(broadcastRecipients.deliveredAt),
        ),
      )
      .groupBy(minute)
      .orderBy(minute);
    return rows.map((row) => ({
      t: row.minute,
      count: Number(row.count) || 0,
    }));
  }

  /** Most recent live-log entries for a broadcast's dashboard panel. */
  async listEvents(organizationId: string, id: string, limit = 100) {
    const rows = await this.db.db
      .select({
        id: broadcastEvents.id,
        event: broadcastEvents.event,
        detail: broadcastEvents.detail,
        createdAt: broadcastEvents.createdAt,
      })
      .from(broadcastEvents)
      .where(
        and(
          eq(broadcastEvents.broadcastId, id),
          eq(broadcastEvents.organizationId, organizationId),
        ),
      )
      .orderBy(desc(broadcastEvents.createdAt))
      .limit(Math.min(500, Math.max(1, limit)));
    return rows.reverse();
  }

  /**
   * DoubleTick-report-style breakdown: sent/delivered/read/unread/failed come
   * straight from broadcastRecipients; replied/noResponse/stop are derived by
   * checking for a customer reply in the recipient's conversation after sentAt
   * (and, for stop, whether that reply is an opt-out message).
   */
  async deliveryBreakdown(organizationId: string, id: string) {
    const [agg] = await this.db.db
      .select({
        sent: sql<number>`count(*) filter (where ${broadcastRecipients.status} = 'sent')::int`,
        delivered: sql<number>`count(*) filter (where ${broadcastRecipients.deliveryStatus} in ('delivered', 'read'))::int`,
        read: sql<number>`count(*) filter (where ${broadcastRecipients.deliveryStatus} = 'read')::int`,
        failed: sql<number>`count(*) filter (where ${broadcastRecipients.status} = 'failed')::int`,
      })
      .from(broadcastRecipients)
      .innerJoin(broadcasts, eq(broadcasts.id, broadcastRecipients.broadcastId))
      .where(
        and(
          eq(broadcastRecipients.broadcastId, id),
          eq(broadcasts.organizationId, organizationId),
        ),
      );

    // One row per recipient who got at least one customer reply after their
    // sentAt, with that first reply's text — fetched (not just counted) so we
    // can classify opt-out ("STOP") messages in JS via the shared util.
    const firstReplies = (await this.db.db.execute(sql`
      select m.content
      from broadcast_recipients br
      join broadcasts b on b.id = br.broadcast_id
      join lateral (
        select content
        from messages m2
        where m2.conversation_id = br.conversation_id
          and m2.sender_type = 'customer'
          and m2.created_at > br.sent_at
          and m2.deleted_at is null
        order by m2.created_at asc
        limit 1
      ) m on true
      where br.broadcast_id = ${id}
        and b.organization_id = ${organizationId}
        and br.status = 'sent'
        and br.conversation_id is not null
    `)) as unknown as { content: string }[];

    const replied = firstReplies.length;
    const stop = firstReplies.filter((r) =>
      isCustomerOptOutMessage(r.content),
    ).length;
    const sent = Number(agg?.sent) || 0;
    const delivered = Number(agg?.delivered) || 0;
    const read = Number(agg?.read) || 0;

    return {
      sent,
      delivered,
      read,
      unread: Math.max(0, delivered - read),
      failed: Number(agg?.failed) || 0,
      replied,
      noResponse: Math.max(0, sent - replied),
      stop,
    };
  }

  private async statsFor(ids: string[]) {
    const map = new Map<string, ReturnType<typeof emptyStats>>();
    if (ids.length === 0) return map;
    const rows = await this.db.db
      .select({
        broadcastId: broadcastRecipients.broadcastId,
        status: broadcastRecipients.status,
        skipReason: broadcastRecipients.skipReason,
        error: broadcastRecipients.error,
        count: sql<number>`count(*)::int`,
      })
      .from(broadcastRecipients)
      .where(inArray(broadcastRecipients.broadcastId, ids))
      .groupBy(
        broadcastRecipients.broadcastId,
        broadcastRecipients.status,
        broadcastRecipients.skipReason,
        broadcastRecipients.error,
      );
    for (const id of ids) map.set(id, emptyStats());
    for (const row of rows) {
      const stats = map.get(row.broadcastId) || emptyStats();
      const n = Number(row.count) || 0;
      stats.total += n;
      if (row.status === 'pending' || row.status === 'sending') {
        stats.pending += n;
        // Only the throttle-retry path sets `error` while leaving status
        // pending (a freshly-queued recipient never has one) — so this is a
        // reliable "waiting on the provider's rate limit" signal.
        if (row.error?.trim()) stats.rateLimited += n;
      } else if (row.status === 'sent') stats.sent += n;
      else if (row.status === 'failed') {
        stats.failed += n;
        const reason = failureReasonLabel(row.error);
        stats.failedReasons[reason] = (stats.failedReasons[reason] || 0) + n;
      } else if (row.status === 'skipped') {
        stats.skipped += n;
        const reason = row.skipReason || 'unknown';
        stats.skipReasons[reason] = (stats.skipReasons[reason] || 0) + n;
      }
      map.set(row.broadcastId, stats);
    }
    return map;
  }

  private async instanceStats(
    broadcastId: string,
    channels: (typeof broadcastChannels.$inferSelect)[],
    instances: Map<string, { name?: string | null }>,
  ) {
    const rows = await this.db.db
      .select({
        instanceId: broadcastRecipients.assignedInstanceId,
        status: broadcastRecipients.status,
        count: sql<number>`count(*)::int`,
      })
      .from(broadcastRecipients)
      .where(eq(broadcastRecipients.broadcastId, broadcastId))
      .groupBy(
        broadcastRecipients.assignedInstanceId,
        broadcastRecipients.status,
      );
    return channels.map((ch) => {
      const inst = instances.get(ch.whatsappInstanceId);
      const sent = rows
        .filter(
          (r) => r.instanceId === ch.whatsappInstanceId && r.status === 'sent',
        )
        .reduce((s, r) => s + Number(r.count), 0);
      const pending = rows
        .filter(
          (r) =>
            r.instanceId === ch.whatsappInstanceId &&
            (r.status === 'pending' || r.status === 'sending'),
        )
        .reduce((s, r) => s + Number(r.count), 0);
      const failed = rows
        .filter(
          (r) =>
            r.instanceId === ch.whatsappInstanceId && r.status === 'failed',
        )
        .reduce((s, r) => s + Number(r.count), 0);
      return {
        instanceId: ch.whatsappInstanceId,
        instanceName: inst?.name || 'Unknown',
        pending,
        sent,
        failed,
      };
    });
  }

  async generateVariants(
    organizationId: string,
    body: { messageBody?: string; count?: number },
  ) {
    const message = (body.messageBody || '').trim();
    if (!message) throw new BadRequestException('Message is required');
    const count = Math.min(20, Math.max(2, Number(body.count) || 3));
    const prompt = `Paraphrase this WhatsApp broadcast into ${count} variants.
Keep the same meaning, language, offer, and facts. Do not add new claims, CTAs, prices, or emojis.
Return JSON only: {"variants":["..."] }

MESSAGE:
${message}`;
    try {
      const res = await this.aiCore.generateText(
        organizationId,
        'broadcast_variants',
        prompt,
        'You rewrite WhatsApp sales copy. Output JSON only.',
        false,
        'low',
        undefined,
        true,
      );
      const parsed = parseVariantJson(res.text, count);
      if (parsed.length >= 2) return { variants: parsed };
    } catch (err: any) {
      this.logger.warn(`Variant generation failed: ${err?.message || err}`);
    }
    return { variants: naiveVariants(message, count) };
  }

  async start(organizationId: string, id: string) {
    const broadcast = await this.get(organizationId, id);
    if (!['draft', 'paused', 'scheduled'].includes(broadcast.status)) {
      throw new BadRequestException(
        `Cannot start a ${broadcast.status} broadcast`,
      );
    }
    const pending = broadcast.stats.pending;
    if (
      broadcast.stats.total > 0 &&
      broadcast.stats.skipped === broadcast.stats.total
    ) {
      const reasons = Object.entries(broadcast.stats.skipReasons)
        .map(([reason, count]) => `${reason}: ${count}`)
        .join(', ');
      throw new BadRequestException(
        `All ${broadcast.stats.total} recipients were skipped (${reasons}). Review the audience before starting.`,
      );
    }
    if (pending <= 0) {
      await this.db.db
        .update(broadcasts)
        .set({
          status: 'completed',
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(broadcasts.id, id));
      return this.get(organizationId, id);
    }
    await this.db.db
      .update(broadcasts)
      .set({
        status: 'running',
        startedAt: broadcast.startedAt || new Date(),
        completedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(broadcasts.id, id));
    try {
      await this.enqueueAllInstances(organizationId, id, broadcast.channels);
    } catch (err) {
      await this.db.db
        .update(broadcasts)
        .set({
          status: broadcast.status === 'paused' ? 'paused' : 'draft',
          updatedAt: new Date(),
        })
        .where(eq(broadcasts.id, id));
      throw err;
    }
    return this.get(organizationId, id);
  }

  async pause(organizationId: string, id: string) {
    const broadcast = await this.get(organizationId, id);
    if (broadcast.status !== 'running') {
      throw new BadRequestException('Only a running broadcast can be paused');
    }
    await this.db.db
      .update(broadcasts)
      .set({ status: 'paused', updatedAt: new Date() })
      .where(eq(broadcasts.id, id));
    await this.removeInstanceJobs(id, broadcast.channels);
    return this.get(organizationId, id);
  }

  async resume(organizationId: string, id: string) {
    return this.start(organizationId, id);
  }

  /**
   * Puts failed recipients back in the queue — all of them, or only those
   * whose error contains `errorContains` — and restarts sending unless the
   * broadcast is paused (resume it to send) or cancelled.
   */
  async retryFailed(
    organizationId: string,
    id: string,
    errorContains?: string,
  ) {
    const broadcast = await this.get(organizationId, id);
    if (broadcast.status === 'cancelled') {
      throw new BadRequestException('A cancelled broadcast cannot be retried');
    }
    const match = errorContains?.trim();
    const rows = await this.db.db
      .update(broadcastRecipients)
      .set({
        status: 'pending',
        error: null,
        providerMessageId: null,
        deliveryStatus: null,
        deliveredAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(broadcastRecipients.broadcastId, id),
          eq(broadcastRecipients.organizationId, organizationId),
          eq(broadcastRecipients.status, 'failed'),
          match
            ? sql`${broadcastRecipients.error} ILIKE ${'%' + match.replace(/[%_\\]/g, (c) => '\\' + c) + '%'}`
            : undefined,
        ),
      )
      .returning({ id: broadcastRecipients.id });
    // start() refuses completed broadcasts, so reopen one directly. A paused
    // (or not yet started) broadcast waits for the user to resume/start it.
    if (rows.length && ['running', 'completed'].includes(broadcast.status)) {
      if (broadcast.status === 'completed') {
        await this.db.db
          .update(broadcasts)
          .set({ status: 'running', completedAt: null, updatedAt: new Date() })
          .where(
            and(
              eq(broadcasts.id, id),
              eq(broadcasts.organizationId, organizationId),
            ),
          );
      }
      await this.enqueueAllInstances(organizationId, id, broadcast.channels);
    }
    return { retried: rows.length, broadcast: await this.get(organizationId, id) };
  }

  async cancel(organizationId: string, id: string) {
    const broadcast = await this.get(organizationId, id);
    if (['completed', 'cancelled'].includes(broadcast.status)) {
      throw new BadRequestException('Broadcast already finished');
    }
    await this.db.db
      .update(broadcasts)
      .set({
        status: 'cancelled',
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(broadcasts.id, id));
    await this.db.db
      .update(broadcastRecipients)
      .set({
        status: 'skipped',
        skipReason: 'cancelled',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(broadcastRecipients.broadcastId, id),
          inArray(broadcastRecipients.status, ['pending', 'sending']),
        ),
      );
    await this.removeInstanceJobs(id, broadcast.channels);
    return this.get(organizationId, id);
  }

  async enqueueInstance(
    organizationId: string,
    broadcastId: string,
    instanceId: string,
    delayMs = 0,
  ) {
    const jobId = this.instanceJobId(broadcastId, instanceId);
    try {
      const existing = await this.queue.getJob(jobId);
      if (existing) {
        const state = await existing.getState();
        if (state === 'delayed' || state === 'waiting') {
          return;
        }
        if (state === 'active' || state === 'waiting-children') {
          await this.queue.add(
            PROCESS_BROADCAST_INSTANCE,
            {
              organizationId,
              broadcastId,
              instanceId,
            } satisfies BroadcastInstanceJob,
            {
              jobId: `${jobId}-${Date.now()}`,
              delay: Math.max(0, delayMs),
              removeOnComplete: 100,
              removeOnFail: 200,
            },
          );
          return;
        }
        await existing.remove();
      }
    } catch {
      // ignore missing job
    }
    await this.queue.add(
      PROCESS_BROADCAST_INSTANCE,
      {
        organizationId,
        broadcastId,
        instanceId,
      } satisfies BroadcastInstanceJob,
      {
        jobId,
        delay: Math.max(0, delayMs),
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    );
  }

  async enqueueAllInstances(
    organizationId: string,
    broadcastId: string,
    channels: Array<{ whatsappInstanceId: string }>,
  ) {
    let stagger = 0;
    for (const ch of channels) {
      await this.enqueueInstance(
        organizationId,
        broadcastId,
        ch.whatsappInstanceId,
        stagger,
      );
      stagger += 250;
    }
  }

  private async removeInstanceJobs(
    broadcastId: string,
    channels: Array<{ whatsappInstanceId: string }>,
  ) {
    for (const ch of channels) {
      try {
        const job = await this.queue.getJob(
          this.instanceJobId(broadcastId, ch.whatsappInstanceId),
        );
        if (job) await job.remove();
      } catch {
        // ignore
      }
    }
  }

  async maybeComplete(organizationId: string, broadcastId: string) {
    const [pending] = await this.db.db
      .select({ count: sql<number>`count(*)::int` })
      .from(broadcastRecipients)
      .where(
        and(
          eq(broadcastRecipients.broadcastId, broadcastId),
          inArray(broadcastRecipients.status, ['pending', 'sending']),
        ),
      );
    if ((Number(pending?.count) || 0) > 0) return;
    await this.db.db
      .update(broadcasts)
      .set({
        status: 'completed',
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(broadcasts.id, broadcastId),
          eq(broadcasts.organizationId, organizationId),
          eq(broadcasts.status, 'running'),
        ),
      );
  }

  async loadProductImages(organizationId: string, productIds: string[]) {
    if (!productIds.length) return [];
    const rows = await this.db.db
      .select({
        id: products.id,
        name: products.name,
        images: products.images,
      })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          inArray(products.id, productIds),
          isNull(products.deletedAt),
        ),
      );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const images: Array<{ url: string; caption?: string }> = [];
    for (const id of productIds) {
      const product = byId.get(id);
      if (!product) continue;
      const url = firstProductImageUrl(product.images);
      if (!url) continue;
      images.push({ url, caption: product.name });
      if (images.length >= 5) break;
    }
    return images;
  }

  async ensureConversation(
    organizationId: string,
    leadId: string,
    phoneE164: string,
    existingConversationId?: string | null,
  ): Promise<string> {
    if (existingConversationId) return existingConversationId;
    const phone = (phoneE164 || '').trim();
    if (!phone) {
      throw new BadRequestException(
        'Cannot open a conversation without a phone number',
      );
    }
    const [existing] = await this.db.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          eq(conversations.customerPhone, phone),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);
    if (existing?.id) {
      // Best-effort cache refresh — the conversation already exists either
      // way, so a failure here (e.g. a lock conflict with a concurrent
      // update on the same lead) must not fail the whole send.
      try {
        await this.db.db
          .update(leads)
          .set({ conversationId: existing.id, updatedAt: new Date() })
          .where(
            and(
              eq(leads.id, leadId),
              eq(leads.organizationId, organizationId),
              isNull(leads.conversationId),
            ),
          );
      } catch (err: any) {
        this.logger.warn(
          `Failed to backfill leads.conversationId for lead ${leadId}: ${err?.message || err}`,
        );
      }
      return existing.id;
    }
    try {
      const [created] = await this.db.db
        .insert(conversations)
        .values({
          organizationId,
          customerPhone: phone,
          status: 'open',
          unreadCount: 0,
          lastMessageAt: new Date(),
          activeLeadId: leadId,
        })
        .returning({ id: conversations.id });
      await this.db.db
        .update(leads)
        .set({ conversationId: created.id, updatedAt: new Date() })
        .where(
          and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
        );
      return created.id;
    } catch (err) {
      if (!isPgUniqueViolation(err)) throw err;
      const [winner] = await this.db.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, organizationId),
            eq(conversations.customerPhone, phone),
            isNull(conversations.deletedAt),
          ),
        )
        .limit(1);
      if (!winner?.id) throw err;
      await this.db.db
        .update(leads)
        .set({ conversationId: winner.id, updatedAt: new Date() })
        .where(
          and(
            eq(leads.id, leadId),
            eq(leads.organizationId, organizationId),
            isNull(leads.conversationId),
          ),
        );
      return winner.id;
    }
  }
}

function emptyStats() {
  return {
    total: 0,
    pending: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    skipReasons: {} as Record<string, number>,
    /** Of `pending`, how many are actually waiting on a provider rate-limit retry. */
    rateLimited: 0,
    failedReasons: {} as Record<string, number>,
  };
}

/** Short, stable label for a failed-send error. No per-recipient dynamic bits to strip. */
function failureReasonLabel(error: string | null | undefined): string {
  const trimmed = (error || '').trim();
  if (!trimmed) return 'Unknown error';
  return trimmed.length > 160 ? `${trimmed.slice(0, 160)}…` : trimmed;
}

function parseIana(value?: string | null): string | null {
  const tz = (value || '').trim();
  if (!tz) return null;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return tz === 'Asia/Calcutta' ? 'Asia/Kolkata' : tz;
  } catch {
    return null;
  }
}

function parseVariantJson(text: string, count: number): string[] {
  const raw = String(text || '').trim();
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]);
    const list = Array.isArray(parsed?.variants) ? parsed.variants : [];
    return list
      .map((v: unknown) => String(v || '').trim())
      .filter(Boolean)
      .slice(0, count);
  } catch {
    return [];
  }
}

function naiveVariants(message: string, count: number): string[] {
  const extras = [
    message,
    message.replace(/\.$/, '') + '.',
    `Hi, ${message.charAt(0).toLowerCase()}${message.slice(1)}`,
  ];
  const unique = [...new Set(extras.map((v) => v.trim()).filter(Boolean))];
  while (unique.length < count) unique.push(message);
  return unique.slice(0, count);
}
