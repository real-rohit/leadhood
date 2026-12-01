import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  lt,
  ne,
  notInArray,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import { marketingVideos } from '../../core/database/schema/marketing_videos.js';
import {
  productCategories,
  products,
} from '../../core/database/schema/products.js';
import { VideosService } from '../videos/videos.service.js';
import {
  whatsappStatusPlans,
  whatsappStatusPosts,
  whatsappStatusReplies,
  type StatusCaptionMode,
} from '../../core/database/schema/whatsapp_status.js';
import { EvolutionApiClient } from '../evolution/providers/evolution-api.client.js';
import { SocialPostsService } from '../social/social-posts.service.js';
import { SocialContentService } from '../social/content/social-content.service.js';
import { isSocialApprover } from '../social/social.util.js';
import { extractProviderMessageId } from '../evolution/utils/message-delivery-status.util.js';
import {
  loadOrgTimezone,
  parseNaiveInZone,
} from '../../shared/utils/org-timezone.util.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import {
  MAX_STATUS_PER_DAY,
  NEW_STOCK_TAG,
  NEW_STOCK_WINDOW_HOURS,
  STATUS_GRACE_MINUTES,
  SPOKEN_VIDEO_TAGS,
  captionFor,
  captionModeFor,
  cleanProductName,
  newStockCaption,
  newStockCategoryTag,
  newStockDetails,
  normalizeStatusDays,
  normalizeStatusTimes,
  pickHeygenVideo,
  statusDayKey,
  upcomingPlanSlots,
} from './whatsapp-status.util.js';

type Plan = typeof whatsappStatusPlans.$inferSelect;
type Post = typeof whatsappStatusPosts.$inferSelect;

export interface StatusPlanPatch {
  enabled?: boolean;
  times?: string[];
  days?: number[];
  timezone?: string | null;
  materialTags?: string[];
  mediaTypes?: Array<'image' | 'video'>;
  captionMode?: StatusCaptionMode;
  prioritizeHeygen?: boolean;
  alsoInstagramStory?: boolean;
  alsoFacebookStory?: boolean;
  alsoReels?: boolean;
  autoNewStock?: boolean;
  newStockCategoryIds?: string[];
  newStockCaption?: string | null;
}

export interface StatusPostInput {
  whatsappInstanceId: string;
  /** ISO time; missing = now. */
  scheduledAt?: string;
  materialId?: string | null;
  type?: 'image' | 'video' | 'text';
  text?: string | null;
  backgroundColor?: string | null;
}

const CAPTION_MODES: StatusCaptionMode[] = ['none', 'name', 'description'];
/** Stories/Reels copied from Status per Instagram/Facebook account per 24 h (shared cap is 25). */
const AUTO_SOCIAL_DAILY_LIMIT = 10;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How often the new-stock sweep looks for products without a video. */
const NEW_STOCK_SWEEP_MS = 10 * 60 * 1000;
/** New-stock videos queued per organization per sweep (videos share a daily limit). */
const NEW_STOCK_PER_SWEEP = 5;

/**
 * WhatsApp Status planner: per Evolution number, N statuses a day at set times, rotating
 * through Marketing Materials, plus statuses added by hand. Replies are recorded by the
 * Evolution inbound pipeline (StatusRepliesService) and listed here.
 */
/**
 * A status goes to every contact, 1,000 people per send: WhatsApp refuses one huge list (error
 * 400 on a 23k-contact number) and a part this size finishes in a minute or two. Each contact
 * gets one copy; the sending phone sees one copy per part.
 */
const STATUS_CHUNK = 1000;
/** Parts after the first are sent within this many hours of the first (a status lasts 24 h). */
const CHUNK_WINDOW_HOURS = 12;
/** Tries per part before the rest of the audience is given up. */
const CHUNK_MAX_ATTEMPTS = 3;

@Injectable()
export class WhatsappStatusService {
  private readonly logger = new Logger(WhatsappStatusService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly evolution: EvolutionApiClient,
    private readonly social: SocialPostsService,
    @Inject(forwardRef(() => VideosService))
    private readonly videos: VideosService,
    @Optional()
    @Inject(forwardRef(() => SocialContentService))
    private readonly content?: SocialContentService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  private lastNewStockSweep = 0;

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- read

  private async evolutionNumbers(organizationId: string) {
    return this.db
      .select({
        id: whatsappInstances.id,
        name: whatsappInstances.name,
        phoneNumber: whatsappInstances.phoneNumber,
        status: whatsappInstances.status,
        purpose: whatsappInstances.purpose,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.provider, 'evolution'),
          ne(whatsappInstances.name, 'Playground Dummy Instance'),
          sql`coalesce(${whatsappInstances.providerInstanceId}, '') not like 'playground_instance_%'`,
        ),
      )
      .orderBy(asc(whatsappInstances.name));
  }

  /** Connected numbers a Status can be posted from (for callers that post to "all numbers"). */
  async statusNumbers(
    organizationId: string,
  ): Promise<{ id: string; name: string }[]> {
    const numbers = await this.evolutionNumbers(organizationId);
    return numbers
      .filter((n) => n.status === 'CONNECTED')
      .map((n) => ({ id: n.id, name: n.name }));
  }

  private async instanceOr404(organizationId: string, instanceId: string) {
    const [row] = await this.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.id, instanceId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('WhatsApp number not found');
    if (row.provider !== 'evolution') {
      throw new BadRequestException(
        'Status can only be posted from WhatsApp Web (Evolution) numbers',
      );
    }
    return row;
  }

  private defaultPlan(organizationId: string, instanceId: string) {
    return {
      id: null as string | null,
      organizationId,
      whatsappInstanceId: instanceId,
      enabled: false,
      times: [] as string[],
      days: [0, 1, 2, 3, 4, 5, 6],
      timezone: null as string | null,
      materialTags: [] as string[],
      mediaTypes: ['image', 'video'] as Array<'image' | 'video'>,
      captionMode: 'description' as StatusCaptionMode,
      prioritizeHeygen: true,
      alsoInstagramStory: false,
      alsoFacebookStory: false,
      alsoReels: false,
      autoNewStock: false,
      newStockCategoryIds: [] as string[],
      newStockCaption: null as string | null,
    };
  }

  /** Every Evolution number with its plan, today's numbers and what's coming next. */
  async overview(organizationId: string) {
    const numbers = await this.evolutionNumbers(organizationId);
    const ids = numbers.map((n) => n.id);
    const orgTz = await loadOrgTimezone(this.db, organizationId);
    const plans = ids.length
      ? await this.db
          .select()
          .from(whatsappStatusPlans)
          .where(inArray(whatsappStatusPlans.whatsappInstanceId, ids))
      : [];
    const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
    const stats = ids.length
      ? await this.db
          .select({
            instanceId: whatsappStatusPosts.whatsappInstanceId,
            posted: sql<number>`count(*) filter (where ${whatsappStatusPosts.status} = 'posted')::int`,
            failed: sql<number>`count(*) filter (where ${whatsappStatusPosts.status} = 'failed')::int`,
            replies: sql<number>`coalesce(sum(${whatsappStatusPosts.replyCount}), 0)::int`,
          })
          .from(whatsappStatusPosts)
          .where(
            and(
              inArray(whatsappStatusPosts.whatsappInstanceId, ids),
              gte(whatsappStatusPosts.scheduledAt, since),
            ),
          )
          .groupBy(whatsappStatusPosts.whatsappInstanceId)
      : [];
    const tagRows = await this.db
      .select({ tags: marketingMaterials.tags })
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          eq(marketingMaterials.isActive, true),
        ),
      );
    const tags = [...new Set(tagRows.flatMap((r) => r.tags ?? []))].sort();
    // Which Meta accounts the "also post as Story / Reel" switches would use.
    const social = await this.social
      .listChannels(organizationId)
      .then((cs) =>
        cs
          .filter((c) => c.channel === 'instagram' || c.channel === 'facebook')
          .map((c) => ({
            channel: c.channel,
            instanceId: c.instanceId,
            name: c.name,
            connected: c.connected,
          })),
      )
      .catch(() => []);
    // Accounts Meta refuses to post to until they are reconnected (shown as a fix-it banner).
    const blocked = await this.permissionBlocked(organizationId).catch(
      () => new Map<string, string>(),
    );
    const socialWithBlock = social.map((a) => ({
      ...a,
      blockedReason: blocked.get(a.instanceId) ?? null,
    }));
    // Categories the "new stock first" switch can be limited to.
    const categories = await this.db
      .select({ id: productCategories.id, name: productCategories.name })
      .from(productCategories)
      .where(eq(productCategories.organizationId, organizationId))
      .orderBy(asc(productCategories.name));
    return {
      orgTimezone: orgTz,
      socialAccounts: socialWithBlock,
      materialTags: tags,
      categories,
      numbers: await Promise.all(
        numbers.map(async (n) => {
          const saved = plans.find((p) => p.whatsappInstanceId === n.id);
          return {
            ...n,
            plan: saved ?? this.defaultPlan(organizationId, n.id),
            last7Days: stats.find((s) => s.instanceId === n.id) ?? {
              posted: 0,
              failed: 0,
              replies: 0,
            },
            // What the planner page previews: the next status and how much there is to post.
            preview: saved
              ? await this.previewFor(saved).catch(() => null)
              : null,
          };
        }),
      ),
    };
  }

  /**
   * The next status this plan will post (time, photo/video, caption) and how many library items
   * it can rotate through. Read-only: nothing is picked or saved.
   */
  private async previewFor(plan: Plan) {
    const allowsVideo =
      !plan.mediaTypes.length || plan.mediaTypes.includes('video');
    const allowsImage =
      !plan.mediaTypes.length || plan.mediaTypes.includes('image');
    const types = [
      ...(allowsImage ? ['image'] : []),
      ...(allowsVideo ? ['video'] : []),
    ];
    const tagCond = plan.materialTags.length
      ? sql`and ${marketingMaterials.tags} ?| array[${sql.join(
          plan.materialTags.map((t) => sql`${t}`),
          sql`, `,
        )}]::text[]`
      : sql``;
    const [{ n }] = (await this.db.execute(sql`
      select count(*)::int as n from ${marketingMaterials}
      where ${marketingMaterials.organizationId} = ${plan.organizationId}
        and ${marketingMaterials.isActive} = true
        and ${marketingMaterials.mediaType} in (${sql.join(
          types.map((t) => sql`${t}`),
          sql`, `,
        )})
        ${tagCond}
    `)) as unknown as { n: number }[];
    const [next] = await this.db
      .select()
      .from(whatsappStatusPosts)
      .where(
        and(
          eq(whatsappStatusPosts.planId, plan.id),
          eq(whatsappStatusPosts.status, 'scheduled'),
          gte(whatsappStatusPosts.scheduledAt, new Date()),
        ),
      )
      .orderBy(asc(whatsappStatusPosts.scheduledAt))
      .limit(1);
    let material: typeof marketingMaterials.$inferSelect | null = null;
    if (next?.materialId) {
      [material] = await this.db
        .select()
        .from(marketingMaterials)
        .where(eq(marketingMaterials.id, next.materialId))
        .limit(1);
    } else if (plan.enabled) {
      material = await this.pickMaterial(plan);
    }
    const mode = captionModeFor(plan.captionMode, material?.tags);
    return {
      contentCount: n ?? 0,
      nextAt: next?.scheduledAt ?? null,
      nextMaterial: material
        ? {
            id: material.id,
            name: material.name,
            mediaType: material.mediaType,
            url: material.url,
            caption:
              next?.text ??
              (mode ? (captionFor(mode, material) ?? null) : null),
          }
        : null,
    };
  }

  /** Planned and past statuses, newest first unless `upcoming`. */
  async listPosts(
    organizationId: string,
    opts: {
      whatsappInstanceId?: string;
      upcoming?: boolean;
      limit?: number;
    } = {},
  ) {
    const where = [eq(whatsappStatusPosts.organizationId, organizationId)];
    if (opts.whatsappInstanceId) {
      where.push(
        eq(whatsappStatusPosts.whatsappInstanceId, opts.whatsappInstanceId),
      );
    }
    where.push(
      opts.upcoming
        ? inArray(whatsappStatusPosts.status, ['scheduled', 'posting'])
        : notInArray(whatsappStatusPosts.status, ['scheduled', 'posting']),
    );
    const rows = await this.db
      .select({
        post: whatsappStatusPosts,
        materialName: marketingMaterials.name,
        materialType: marketingMaterials.mediaType,
        materialUrl: marketingMaterials.url,
        numberName: whatsappInstances.name,
        // Status-only numbers' replies are never read, so the page says "not tracked".
        numberPurpose: whatsappInstances.purpose,
      })
      .from(whatsappStatusPosts)
      .leftJoin(
        marketingMaterials,
        eq(marketingMaterials.id, whatsappStatusPosts.materialId),
      )
      .leftJoin(
        whatsappInstances,
        eq(whatsappInstances.id, whatsappStatusPosts.whatsappInstanceId),
      )
      .where(and(...where))
      .orderBy(
        opts.upcoming
          ? asc(whatsappStatusPosts.scheduledAt)
          : desc(whatsappStatusPosts.scheduledAt),
      )
      .limit(Math.min(Math.max(Number(opts.limit) || 50, 1), 200));

    const plansCache = new Map<string, Plan>();
    if (opts.upcoming) {
      const planRows = await this.db
        .select()
        .from(whatsappStatusPlans)
        .where(eq(whatsappStatusPlans.organizationId, organizationId));
      for (const p of planRows) plansCache.set(p.id, p);
    }

    const items = [];
    for (const r of rows) {
      let materialName = r.materialName;
      let materialType = r.materialType || r.post.type;
      let materialUrl = r.materialUrl;
      let text = r.post.text;

      if (!materialUrl && r.post.source === 'plan' && r.post.planId) {
        const plan = plansCache.get(r.post.planId);
        if (plan) {
          const picked = await this.pickMaterial(plan);
          if (picked) {
            materialName = picked.name;
            materialType = picked.mediaType;
            materialUrl = picked.url;
            if (!text) {
              const mode = captionModeFor(plan.captionMode, picked.tags);
              if (mode) text = captionFor(mode, picked) ?? null;
            }
          }
        }
      }

      items.push({
        ...r.post,
        text,
        materialName,
        materialType,
        materialUrl,
        numberName: r.numberName,
        numberPurpose: r.numberPurpose,
      });
    }
    return items;
  }

  async listReplies(
    organizationId: string,
    opts: {
      whatsappInstanceId?: string;
      statusPostId?: string;
      limit?: number;
    } = {},
  ) {
    const where = [eq(whatsappStatusReplies.organizationId, organizationId)];
    if (opts.whatsappInstanceId) {
      where.push(
        eq(whatsappStatusReplies.whatsappInstanceId, opts.whatsappInstanceId),
      );
    }
    if (opts.statusPostId)
      where.push(eq(whatsappStatusReplies.statusPostId, opts.statusPostId));
    return this.db
      .select({
        reply: whatsappStatusReplies,
        materialName: marketingMaterials.name,
        postedAt: whatsappStatusPosts.postedAt,
        numberName: whatsappInstances.name,
      })
      .from(whatsappStatusReplies)
      .leftJoin(
        whatsappStatusPosts,
        eq(whatsappStatusPosts.id, whatsappStatusReplies.statusPostId),
      )
      .leftJoin(
        marketingMaterials,
        eq(marketingMaterials.id, whatsappStatusPosts.materialId),
      )
      .leftJoin(
        whatsappInstances,
        eq(whatsappInstances.id, whatsappStatusReplies.whatsappInstanceId),
      )
      .where(and(...where))
      .orderBy(desc(whatsappStatusReplies.createdAt))
      .limit(Math.min(Math.max(Number(opts.limit) || 50, 1), 200))
      .then((rows) =>
        rows.map((r) => ({
          ...r.reply,
          materialName: r.materialName,
          statusPostedAt: r.postedAt,
          numberName: r.numberName,
        })),
      );
  }

  // ---------------------------------------------------------------- plan

  /** Saves a number's plan (only the given fields change) and refreshes its upcoming slots. */
  async savePlan(
    organizationId: string,
    userId: string | null,
    instanceId: string,
    patch: StatusPlanPatch,
    role = 'owner',
  ) {
    await this.instanceOr404(organizationId, instanceId);
    const given = definedOnly(patch);
    // Status copies to Instagram/Facebook skip Social approval, so only an approver may switch
    // them on while the org requires approval.
    if (
      given.alsoInstagramStory ||
      given.alsoFacebookStory ||
      given.alsoReels
    ) {
      const { requireApproval } = await this.social.getSettings(organizationId);
      if (requireApproval && !isSocialApprover(role)) {
        throw new ForbiddenException(
          'Only the owner or an admin can turn on posting to Instagram/Facebook while Social approval is on',
        );
      }
    }
    const set: Partial<typeof whatsappStatusPlans.$inferInsert> = {};
    try {
      if (given.times !== undefined)
        set.times = normalizeStatusTimes(given.times);
      if (given.days !== undefined) set.days = normalizeStatusDays(given.days);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    if (given.enabled !== undefined) set.enabled = !!given.enabled;
    if (given.timezone !== undefined) {
      const tz = given.timezone ? String(given.timezone).trim() : null;
      if (tz) {
        try {
          new Intl.DateTimeFormat('en-US', { timeZone: tz });
        } catch {
          throw new BadRequestException(`Unknown time zone "${tz}"`);
        }
      }
      set.timezone = tz;
    }
    if (given.materialTags !== undefined) {
      if (!Array.isArray(given.materialTags))
        throw new BadRequestException('materialTags must be a list');
      set.materialTags = [
        ...new Set(
          given.materialTags.map((t) => String(t).trim()).filter(Boolean),
        ),
      ].slice(0, 30);
    }
    if (given.mediaTypes !== undefined) {
      const types = Array.isArray(given.mediaTypes)
        ? given.mediaTypes.filter(
            (t): t is 'image' | 'video' => t === 'image' || t === 'video',
          )
        : [];
      if (!types.length)
        throw new BadRequestException('Pick photos, videos or both');
      set.mediaTypes = [...new Set(types)];
    }
    if (given.prioritizeHeygen !== undefined)
      set.prioritizeHeygen = !!given.prioritizeHeygen;
    if (given.alsoInstagramStory !== undefined)
      set.alsoInstagramStory = !!given.alsoInstagramStory;
    if (given.alsoFacebookStory !== undefined)
      set.alsoFacebookStory = !!given.alsoFacebookStory;
    if (given.alsoReels !== undefined) set.alsoReels = !!given.alsoReels;
    if (given.autoNewStock !== undefined)
      set.autoNewStock = !!given.autoNewStock;
    if (given.newStockCategoryIds !== undefined) {
      if (!Array.isArray(given.newStockCategoryIds)) {
        throw new BadRequestException('newStockCategoryIds must be a list');
      }
      const wanted = [
        ...new Set(given.newStockCategoryIds.map((id) => String(id).trim())),
      ];
      const bad = wanted.find((id) => !UUID_RE.test(id));
      if (bad) throw new BadRequestException(`"${bad}" is not a category id`);
      const found = wanted.length
        ? await this.db
            .select({ id: productCategories.id })
            .from(productCategories)
            .where(
              and(
                eq(productCategories.organizationId, organizationId),
                inArray(productCategories.id, wanted),
              ),
            )
        : [];
      const known = new Set(found.map((c) => c.id));
      const missing = wanted.find((id) => !known.has(id));
      if (missing)
        throw new BadRequestException(`Category ${missing} not found`);
      set.newStockCategoryIds = wanted.slice(0, 50);
    }
    if (given.newStockCaption !== undefined) {
      const caption =
        given.newStockCaption === null
          ? ''
          : String(given.newStockCaption).trim();
      if (caption.length > 255)
        throw new BadRequestException(
          'Keep the new-stock caption under 255 characters',
        );
      set.newStockCaption = caption || null;
    }
    if (given.captionMode !== undefined) {
      if (!CAPTION_MODES.includes(given.captionMode)) {
        throw new BadRequestException(
          `captionMode must be one of: ${CAPTION_MODES.join(', ')}`,
        );
      }
      set.captionMode = given.captionMode;
    }
    // Check the plan as it will be after this change, before writing anything.
    const [current] = await this.db
      .select({
        enabled: whatsappStatusPlans.enabled,
        times: whatsappStatusPlans.times,
        days: whatsappStatusPlans.days,
      })
      .from(whatsappStatusPlans)
      .where(eq(whatsappStatusPlans.whatsappInstanceId, instanceId))
      .limit(1);
    const nextEnabled = set.enabled ?? current?.enabled ?? false;
    const nextTimes = set.times ?? current?.times ?? [];
    if (nextEnabled && !nextTimes.length) {
      throw new BadRequestException(
        'Add at least one time before switching the plan on',
      );
    }
    const nextDays = set.days ?? current?.days ?? [0, 1, 2, 3, 4, 5, 6];
    if (nextEnabled && !nextDays.length) {
      throw new BadRequestException(
        'Pick at least one day before switching the plan on',
      );
    }
    const [plan] = await this.db
      .insert(whatsappStatusPlans)
      .values({
        organizationId,
        whatsappInstanceId: instanceId,
        ...set,
        updatedBy: userId,
      })
      .onConflictDoUpdate({
        target: whatsappStatusPlans.whatsappInstanceId,
        set: { ...set, updatedBy: userId, updatedAt: new Date() },
      })
      .returning();
    await this.syncPlanSlots(plan.id);
    return plan;
  }

  /**
   * Makes the plan's future slots match its times: removes slots that are gone and adds missing
   * ones for today and tomorrow, moving kept slots when the time zone changed. Runs in a
   * transaction on a freshly locked plan row, so a save and the worker never apply stale times.
   * A switched-off plan keeps slots someone already picked content for (posting skips them).
   */
  private async syncPlanSlots(planId: string) {
    await this.db.transaction(async (tx) => {
      const [plan] = await tx
        .select()
        .from(whatsappStatusPlans)
        .where(eq(whatsappStatusPlans.id, planId))
        .for('update');
      if (!plan) return;
      const tz =
        plan.timezone || (await loadOrgTimezone(this.db, plan.organizationId));
      const slots = plan.enabled ? upcomingPlanSlots(plan, tz) : [];
      const keep = new Set(slots.map((s) => s.slotKey));
      const future = await tx
        .select({
          id: whatsappStatusPosts.id,
          slotKey: whatsappStatusPosts.slotKey,
          materialId: whatsappStatusPosts.materialId,
          text: whatsappStatusPosts.text,
        })
        .from(whatsappStatusPosts)
        .where(
          and(
            eq(whatsappStatusPosts.planId, plan.id),
            eq(whatsappStatusPosts.status, 'scheduled'),
            gte(whatsappStatusPosts.scheduledAt, new Date()),
          ),
        );
      const stale = future
        .filter((f) => !f.slotKey || !keep.has(f.slotKey))
        .filter((f) => plan.enabled || !(f.materialId || f.text))
        .map((f) => f.id);
      if (stale.length) {
        await tx
          .delete(whatsappStatusPosts)
          .where(inArray(whatsappStatusPosts.id, stale));
      }
      if (!slots.length) return;
      await tx
        .insert(whatsappStatusPosts)
        .values(
          slots.map((s) => ({
            organizationId: plan.organizationId,
            whatsappInstanceId: plan.whatsappInstanceId,
            planId: plan.id,
            slotKey: s.slotKey,
            source: 'plan' as const,
            scheduledAt: s.at,
          })),
        )
        .onConflictDoUpdate({
          target: [whatsappStatusPosts.planId, whatsappStatusPosts.slotKey],
          // Same wall time, new zone: move the waiting slot to its new instant.
          set: {
            scheduledAt: sql`excluded.scheduled_at`,
            updatedAt: new Date(),
          },
          where: eq(whatsappStatusPosts.status, 'scheduled'),
        });
    });
  }

  /** Worker: keeps every switched-on plan's next two days of slots in place. */
  async syncAllPlans(): Promise<void> {
    const plans = await this.db
      .select({ id: whatsappStatusPlans.id })
      .from(whatsappStatusPlans)
      .innerJoin(
        whatsappInstances,
        eq(whatsappInstances.id, whatsappStatusPlans.whatsappInstanceId),
      )
      .where(
        and(
          eq(whatsappStatusPlans.enabled, true),
          eq(whatsappInstances.provider, 'evolution'),
        ),
      );
    for (const { id } of plans) {
      await this.syncPlanSlots(id).catch((err) =>
        this.logger.warn(
          `Status plan ${id} sync failed: ${(err as Error).message}`,
        ),
      );
    }
  }

  // ---------------------------------------------------------------- posts by hand

  private async assertDayCap(
    organizationId: string,
    instanceId: string,
    at: Date,
    ignoreId?: string,
  ) {
    const tz = await loadOrgTimezone(this.db, organizationId);
    const day = statusDayKey(at, tz);
    const rows = await this.db
      .select({
        id: whatsappStatusPosts.id,
        at: whatsappStatusPosts.scheduledAt,
      })
      .from(whatsappStatusPosts)
      .where(
        and(
          eq(whatsappStatusPosts.whatsappInstanceId, instanceId),
          inArray(whatsappStatusPosts.status, [
            'scheduled',
            'posting',
            'posted',
          ]),
          gte(
            whatsappStatusPosts.scheduledAt,
            new Date(at.getTime() - 36 * 3600 * 1000),
          ),
          lt(
            whatsappStatusPosts.scheduledAt,
            new Date(at.getTime() + 36 * 3600 * 1000),
          ),
        ),
      );
    const same = rows.filter(
      (r) => r.id !== ignoreId && statusDayKey(r.at, tz) === day,
    ).length;
    if (same >= MAX_STATUS_PER_DAY) {
      throw new BadRequestException(
        `At most ${MAX_STATUS_PER_DAY} statuses a day on one number`,
      );
    }
  }

  private async materialOr404(organizationId: string, materialId: string) {
    const [m] = await this.db
      .select()
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          eq(marketingMaterials.id, materialId),
        ),
      )
      .limit(1);
    if (!m) throw new NotFoundException('Marketing material not found');
    return m;
  }

  /**
   * A time from the API or MCP. With an offset (Z, +05:30) it is exact; without one it is read
   * as wall time in the org's time zone, not in the server's UTC.
   */
  private async parseWhen(organizationId: string, raw: string): Promise<Date> {
    const value = String(raw).trim();
    if (/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) return new Date(value);
    const tz = await loadOrgTimezone(this.db, organizationId);
    return parseNaiveInZone(value, tz) ?? new Date(NaN);
  }

  /** A status added by hand: a library photo/video or a text status, now or later. */
  async addPost(
    organizationId: string,
    userId: string | null,
    input: StatusPostInput,
  ) {
    await this.instanceOr404(organizationId, input.whatsappInstanceId);
    const at = input.scheduledAt
      ? await this.parseWhen(organizationId, input.scheduledAt)
      : new Date();
    if (Number.isNaN(at.getTime()))
      throw new BadRequestException('scheduledAt is not a valid time');
    if (at.getTime() < Date.now() - 60_000)
      throw new BadRequestException('Pick a time in the future');
    let type = input.type;
    const text = input.text?.trim() || null;
    if (input.materialId) {
      const m = await this.materialOr404(organizationId, input.materialId);
      type = m.mediaType === 'video' ? 'video' : 'image';
    } else {
      if (type && type !== 'text')
        throw new BadRequestException(
          'Pick a photo or video from Marketing Materials',
        );
      if (!text)
        throw new BadRequestException(
          'Write the status text or pick a photo/video',
        );
      type = 'text';
    }
    if (input.backgroundColor && !COLOR_RE.test(input.backgroundColor)) {
      throw new BadRequestException('backgroundColor must look like #2d6a4f');
    }
    await this.assertDayCap(organizationId, input.whatsappInstanceId, at);
    const [post] = await this.db
      .insert(whatsappStatusPosts)
      .values({
        organizationId,
        whatsappInstanceId: input.whatsappInstanceId,
        source: 'manual',
        materialId: input.materialId || null,
        type,
        text: text ? text.slice(0, 700) : null,
        backgroundColor: input.backgroundColor || null,
        scheduledAt: at,
        createdBy: userId,
      })
      .returning();

    // Due now (or within 30 seconds): send it right away, but in line behind the other "now"
    // statuses. A composer post to 11 numbers used to fire 11 sends at once and every one timed out.
    const isNow = !input.scheduledAt || at.getTime() <= Date.now() + 30_000;
    if (isNow) this.sendInLine(post.id);
    this.eventEmitter?.emit('social.status.updated', {
      organizationId,
      postId: post.id,
      status: post.status,
      action: 'created',
      scheduledAt: post.scheduledAt,
    });
    return post;
  }

  /** Sends wait here: "post now" and the scanner go out one after another, never side by side. */
  private line: Promise<unknown> = Promise.resolve();

  private inLine<T>(work: () => Promise<T>): Promise<T> {
    const run = this.line.then(work, work);
    this.line = run.catch(() => undefined);
    return run;
  }

  /**
   * Sends a due status as soon as the ones before it are done. The row stays `scheduled` until
   * its turn (the claim is the lock), so the every-minute scanner picks it up if this server
   * restarts first, and it is never sent twice.
   */
  private sendInLine(postId: string): void {
    void this.inLine(async () => {
      const [claimed] = await this.db
        .update(whatsappStatusPosts)
        .set({ status: 'posting', updatedAt: new Date() })
        .where(
          and(
            eq(whatsappStatusPosts.id, postId),
            eq(whatsappStatusPosts.status, 'scheduled'),
          ),
        )
        .returning();
      if (!claimed) return;
      this.eventEmitter?.emit('social.status.updated', {
        organizationId: claimed.organizationId,
        postId: claimed.id,
        status: 'posting',
        action: 'posting',
      });
      await this.postOne(claimed.id);
    }).catch((err) =>
      this.logger.error(
        `Immediate post failed for status ${postId}: ${(err as Error).message}`,
      ),
    );
  }

  /**
   * Scanner step: claim the next due status at its turn and send it. False when nothing is due.
   * One row is claimed at a time, so a restart leaves the rest `scheduled` (not "stopped while
   * posting"), and rows that waited behind a long send are still sent, not marked missed.
   */
  async postNextDue(): Promise<boolean> {
    return this.inLine(async () => {
      const [id] = await this.claimDue(1, { skipMissed: false });
      if (!id) return false;
      await this.postOne(id);
      return true;
    });
  }

  /** Resolves when every send queued so far is done (tests). */
  async immediateLineIdle(): Promise<void> {
    await this.line;
  }

  /** Post a waiting status right now instead of waiting for its scheduled time. */
  async postNow(organizationId: string, postId: string): Promise<Post> {
    const post = await this.scheduledPostOr404(organizationId, postId);
    const [claimed] = await this.db
      .update(whatsappStatusPosts)
      .set({
        status: 'posting',
        scheduledAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(whatsappStatusPosts.id, post.id),
          eq(whatsappStatusPosts.status, 'scheduled'),
        ),
      )
      .returning();
    if (claimed) {
      this.eventEmitter?.emit('social.status.updated', {
        organizationId,
        postId: claimed.id,
        status: 'posting',
        action: 'posting',
      });
      await this.postOne(claimed.id);
      return claimed;
    }
    return post;
  }

  private async scheduledPostOr404(
    organizationId: string,
    postId: string,
  ): Promise<Post> {
    const [post] = await this.db
      .select()
      .from(whatsappStatusPosts)
      .where(
        and(
          eq(whatsappStatusPosts.organizationId, organizationId),
          eq(whatsappStatusPosts.id, postId),
        ),
      )
      .limit(1);
    if (!post) throw new NotFoundException('Status not found');
    if (post.status !== 'scheduled')
      throw new BadRequestException(
        'Only statuses that are still waiting can be changed',
      );
    return post;
  }

  /** Pick the photo/video or caption for a waiting status, or move a hand-added one. */
  async updatePost(
    organizationId: string,
    postId: string,
    patch: {
      materialId?: string | null;
      text?: string | null;
      scheduledAt?: string;
    },
  ) {
    const post = await this.scheduledPostOr404(organizationId, postId);
    const given = definedOnly(patch);
    const set: Partial<typeof whatsappStatusPosts.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (given.materialId !== undefined) {
      if (given.materialId) {
        const m = await this.materialOr404(organizationId, given.materialId);
        set.materialId = m.id;
        set.type = m.mediaType === 'video' ? 'video' : 'image';
      } else {
        if (post.source === 'manual' && !(given.text ?? post.text)) {
          throw new BadRequestException('A status needs a photo/video or text');
        }
        set.materialId = null;
        set.type = post.source === 'manual' ? 'text' : null;
      }
    }
    if (given.text !== undefined)
      set.text = given.text?.trim() ? given.text.trim().slice(0, 700) : null;
    if (given.scheduledAt !== undefined) {
      if (post.source === 'plan')
        throw new BadRequestException(
          'Change plan times in the plan; this slot follows it',
        );
      const at = await this.parseWhen(organizationId, given.scheduledAt);
      if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() - 60_000) {
        throw new BadRequestException('Pick a time in the future');
      }
      await this.assertDayCap(
        organizationId,
        post.whatsappInstanceId,
        at,
        post.id,
      );
      set.scheduledAt = at;
    }
    const [updated] = await this.db
      .update(whatsappStatusPosts)
      .set(set)
      .where(eq(whatsappStatusPosts.id, post.id))
      .returning();
    return updated;
  }

  /** Skip one waiting status (a plan slot stays skipped; the plan goes on). */
  async skipPost(organizationId: string, postId: string) {
    const post = await this.scheduledPostOr404(organizationId, postId);
    const [updated] = await this.db
      .update(whatsappStatusPosts)
      .set({
        status: 'skipped',
        error: 'Skipped by a team member',
        updatedAt: new Date(),
      })
      .where(eq(whatsappStatusPosts.id, post.id))
      .returning();
    this.eventEmitter?.emit('social.status.updated', {
      organizationId,
      postId: post.id,
      status: 'skipped',
      action: 'skipped',
    });
    return updated;
  }

  // ---------------------------------------------------------------- worker

  /** Statuses whose time passed long ago while nothing was sending (an outage) are not posted late. */
  async skipMissed(): Promise<void> {
    await this.db.execute(sql`
      UPDATE ${whatsappStatusPosts}
      SET status = 'skipped', error = 'Missed — the server was not running at this time', updated_at = now()
      WHERE status = 'scheduled' AND scheduled_at < now() - make_interval(mins => ${STATUS_GRACE_MINUTES})
    `);
  }

  /** Claims due statuses (status flip is the lock) and skips ones far past their time. */
  async claimDue(
    limit = 50,
    opts: { skipMissed?: boolean } = {},
  ): Promise<string[]> {
    if (opts.skipMissed !== false) await this.skipMissed();
    const rows = (await this.db.execute(sql`
      UPDATE ${whatsappStatusPosts} SET status = 'posting', updated_at = now()
      WHERE id IN (
        SELECT id FROM ${whatsappStatusPosts}
        WHERE status = 'scheduled' AND scheduled_at <= now()
        ORDER BY scheduled_at ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id
    `)) as unknown as { id: string }[];
    return Array.from(rows).map((r) => r.id);
  }

  /** Statuses stuck in 'posting' (worker died mid-call) are marked failed, never re-posted. */
  async failStuck(): Promise<void> {
    await this.db.execute(sql`
      UPDATE ${whatsappStatusPosts}
      SET status = 'failed', error = 'Stopped while posting; check the phone before posting again', updated_at = now()
      WHERE status = 'posting' AND updated_at < now() - interval '15 minutes'
    `);
  }

  private async fail(post: Post, error: string) {
    await this.db
      .update(whatsappStatusPosts)
      .set({
        status: 'failed',
        error: error.slice(0, 1000),
        updatedAt: new Date(),
      })
      .where(eq(whatsappStatusPosts.id, post.id));
    this.eventEmitter?.emit('social.status.updated', {
      organizationId: post.organizationId,
      postId: post.id,
      status: 'failed',
      action: 'failed',
      error: error.slice(0, 1000),
    });
  }

  /**
   * A HeyGen avatar video or a studio video (AI + Human Video Studio) made in the last 24 hours
   * that this number hasn't posted yet (oldest first). Plans give it the next slot before the photo rotation (owner rule 2026-11-03). A video
   * and its captioned copy are one video: the copy is posted (pickHeygenVideo has the rules).
   */
  private async freshHeygenVideo(plan: Plan) {
    const candidates = await this.db
      .select()
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, plan.organizationId),
          eq(marketingMaterials.isActive, true),
          eq(marketingMaterials.mediaType, 'video'),
          // HeyGen avatar videos and AI + Human Video Studio videos.
          sql`${marketingMaterials.tags} ?| array[${sql.join(
            SPOKEN_VIDEO_TAGS.map((t) => sql`${t}`),
            sql`, `,
          )}]::text[]`,
          gte(
            marketingMaterials.createdAt,
            new Date(Date.now() - 24 * 3600 * 1000),
          ),
        ),
      )
      .orderBy(asc(marketingMaterials.createdAt))
      .limit(50);
    if (!candidates.length) return null;
    const copyRows = await this.db
      .select({
        materialId: marketingVideos.materialId,
        sourceMaterialId: sql<string>`${marketingVideos.options}->'captions'->>'sourceMaterialId'`,
        status: marketingVideos.status,
        createdAt: marketingVideos.createdAt,
      })
      .from(marketingVideos)
      .where(
        and(
          eq(marketingVideos.organizationId, plan.organizationId),
          eq(marketingVideos.template, 'heygen_captions'),
          gte(
            marketingVideos.createdAt,
            new Date(Date.now() - 72 * 3600 * 1000),
          ),
        ),
      );
    const copies = copyRows.filter((c) => c.sourceMaterialId);
    const ids = [
      ...new Set([
        ...candidates.map((m) => m.id),
        ...copies.flatMap((c) =>
          [c.sourceMaterialId, c.materialId].filter((x): x is string => !!x),
        ),
      ]),
    ];
    const posted = await this.db
      .select({ materialId: whatsappStatusPosts.materialId })
      .from(whatsappStatusPosts)
      .where(
        and(
          eq(whatsappStatusPosts.whatsappInstanceId, plan.whatsappInstanceId),
          inArray(whatsappStatusPosts.status, ['posting', 'posted', 'failed']),
          inArray(whatsappStatusPosts.materialId, ids),
        ),
      );
    const pickedId = pickHeygenVideo(
      candidates.map((m) => ({ id: m.id, createdAt: m.createdAt })),
      copies,
      new Set(posted.map((p) => p.materialId).filter((x): x is string => !!x)),
    );
    return candidates.find((m) => m.id === pickedId) ?? null;
  }

  /** A new-stock video that fits this plan's categories (SQL condition on marketing_materials). */
  private newStockMatch(plan: Plan) {
    const isNew = sql`${marketingMaterials.tags} ? ${NEW_STOCK_TAG}`;
    if (!plan.newStockCategoryIds?.length) return isNew;
    const cats = sql.join(
      plan.newStockCategoryIds.map((id) => sql`${newStockCategoryTag(id)}`),
      sql`, `,
    );
    return sql`(${isNew} and ${marketingMaterials.tags} ?| array[${cats}]::text[])`;
  }

  /**
   * The oldest new-stock video (made for a product added in the last 48 hours) that this number
   * hasn't posted yet. Plans with "new stock first" give it the next slot (owner rule 2026-11-04).
   */
  private async freshNewStockVideo(plan: Plan) {
    const [m] = await this.db
      .select()
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, plan.organizationId),
          eq(marketingMaterials.isActive, true),
          eq(marketingMaterials.mediaType, 'video'),
          this.newStockMatch(plan),
          gte(
            marketingMaterials.createdAt,
            new Date(Date.now() - NEW_STOCK_WINDOW_HOURS * 3600 * 1000),
          ),
          sql`not exists (
            select 1 from ${whatsappStatusPosts} p
            where p.whatsapp_instance_id = ${plan.whatsappInstanceId}
              and p.material_id = ${marketingMaterials.id}
              and p.status in ('posting', 'posted', 'failed')
          )`,
        ),
      )
      .orderBy(asc(marketingMaterials.createdAt))
      .limit(1);
    return m ?? null;
  }

  /**
   * New stock → video: for every organization with a "new stock first" plan, products added in
   * the last 48 hours (active, with a photo, in the plans' categories) that have no product video
   * yet get a branded 9:16 video queued. The finished video carries the new-stock tag, so the
   * plans post it next. Runs at most every 10 minutes; videos share the daily video limit.
   */
  async sweepNewStock(): Promise<void> {
    if (Date.now() - this.lastNewStockSweep < NEW_STOCK_SWEEP_MS) return;
    this.lastNewStockSweep = Date.now();
    const plans = await this.db
      .select({
        organizationId: whatsappStatusPlans.organizationId,
        categoryIds: whatsappStatusPlans.newStockCategoryIds,
        caption: whatsappStatusPlans.newStockCaption,
      })
      .from(whatsappStatusPlans)
      .where(
        and(
          eq(whatsappStatusPlans.enabled, true),
          eq(whatsappStatusPlans.autoNewStock, true),
        ),
      );
    const byOrg = new Map<
      string,
      { categoryIds: Set<string> | null; caption: string | null }
    >();
    for (const p of plans) {
      const cur = byOrg.get(p.organizationId) ?? {
        categoryIds: new Set<string>(),
        caption: null,
      };
      // One plan without a category limit means every category.
      if (!p.categoryIds?.length) cur.categoryIds = null;
      else if (cur.categoryIds)
        for (const id of p.categoryIds) cur.categoryIds.add(id);
      cur.caption = cur.caption ?? p.caption ?? null;
      byOrg.set(p.organizationId, cur);
    }
    for (const [organizationId, cfg] of byOrg) {
      try {
        await this.queueNewStockVideos(
          organizationId,
          cfg.categoryIds ? [...cfg.categoryIds] : null,
          cfg.caption,
        );
      } catch (err) {
        this.logger.warn(
          `New-stock videos for org ${organizationId}: ${(err as Error).message}`,
        );
      }
    }
  }

  private async queueNewStockVideos(
    organizationId: string,
    categoryIds: string[] | null,
    caption: string | null,
  ) {
    const since = new Date(Date.now() - NEW_STOCK_WINDOW_HOURS * 3600 * 1000);
    const conds = [
      eq(products.organizationId, organizationId),
      eq(products.isActive, true),
      gte(products.createdAt, since),
      sql`jsonb_array_length(coalesce(${products.images}, '[]'::jsonb)) > 0`,
    ];
    if (categoryIds) {
      if (!categoryIds.length) return;
      conds.push(inArray(products.categoryId, categoryIds));
    }
    const fresh = await this.db
      .select({
        id: products.id,
        name: products.name,
        description: products.description,
        categoryId: products.categoryId,
        categoryName: productCategories.name,
      })
      .from(products)
      .leftJoin(
        productCategories,
        eq(productCategories.id, products.categoryId),
      )
      .where(and(...conds))
      .orderBy(asc(products.createdAt))
      .limit(50);
    if (!fresh.length) return;
    // A product that already has a product video (made by hand or by an earlier sweep, even a
    // failed one) is left alone; a failed one can be retried from Marketing → Videos.
    const made = await this.db
      .select({
        productIds: sql<
          string[] | null
        >`${marketingVideos.options}->'productIds'`,
      })
      .from(marketingVideos)
      .where(
        and(
          eq(marketingVideos.organizationId, organizationId),
          // Avatar and studio videos are not product videos.
          notInArray(marketingVideos.template, ['heygen', 'studio']),
          gte(
            marketingVideos.createdAt,
            new Date(since.getTime() - 24 * 3600 * 1000),
          ),
        ),
      );
    const covered = new Set(
      made.flatMap((v) => (Array.isArray(v.productIds) ? v.productIds : [])),
    );
    const todo = fresh
      .filter((p) => !covered.has(p.id))
      .slice(0, NEW_STOCK_PER_SWEEP);
    for (const p of todo) {
      const details = newStockDetails(p.description);
      const name = cleanProductName(p.name);
      const statusCaption = newStockCaption(caption, {
        name: p.name,
        category: p.categoryName,
        details,
      });
      try {
        await this.videos.create(organizationId, null, {
          template: 'product_spotlight',
          aspect: '9:16',
          options: {
            productIds: [p.id],
            headline: `New stock: ${name}`.slice(0, 120),
            text:
              [p.categoryName, details]
                .filter(Boolean)
                .join(' | ')
                .slice(0, 200) || undefined,
            ctaText: 'Reply for the price',
            showPrice: false,
            showLogo: true,
            secondsPerScene: 3,
            // No look / style: the org's Video design setting picks it (rotating looks by default).
            extraTags: [
              NEW_STOCK_TAG,
              ...(p.categoryId ? [newStockCategoryTag(p.categoryId)] : []),
            ],
            materialName: statusCaption,
            // Plans in "description" caption mode post the description: keep it the same caption.
            materialDescription: statusCaption,
          },
        });
      } catch (err) {
        const message = (err as Error).message || '';
        this.logger.warn(`New-stock video for product ${p.id}: ${message}`);
        // The daily video limit is reached: the next sweep (or tomorrow) picks the rest up.
        if (/videos a day/i.test(message)) return;
      }
    }
  }

  /** Next library item for a plan slot: a fresh HeyGen video first, else the one posted longest ago. */
  private async pickMaterial(plan: Plan) {
    // Honour a photos-only plan; tags are skipped on purpose (HeyGen videos carry no product tags).
    const allowsVideo =
      !plan.mediaTypes.length || plan.mediaTypes.includes('video');
    if (plan.prioritizeHeygen && allowsVideo) {
      const fresh = await this.freshHeygenVideo(plan);
      if (fresh) return fresh;
    }
    if (plan.autoNewStock && allowsVideo) {
      const fresh = await this.freshNewStockVideo(plan);
      if (fresh) return fresh;
    }
    const conds = [
      eq(marketingMaterials.organizationId, plan.organizationId),
      eq(marketingMaterials.isActive, true),
      inArray(
        marketingMaterials.mediaType,
        plan.mediaTypes.length ? plan.mediaTypes : ['image', 'video'],
      ),
    ];
    if (plan.materialTags.length) {
      const tagList = sql.join(
        plan.materialTags.map((t) => sql`${t}`),
        sql`, `,
      );
      const tagged = sql`${marketingMaterials.tags} ?| array[${tagList}]::text[]`;
      // New-stock videos stay in this plan's rotation after their first 48 hours.
      conds.push(
        plan.autoNewStock
          ? sql`(${tagged} or ${this.newStockMatch(plan)})`
          : tagged,
      );
    }
    // A HeyGen video and its captioned copy are one video: the original leaves the rotation once
    // its copy is ready, and a post of either counts as posting both.
    conds.push(sql`not exists (
      select 1 from ${marketingVideos} v
      where v.template = 'heygen_captions' and v.status = 'done'
        and v.options->'captions'->>'sourceMaterialId' = ${marketingMaterials.id}::text
    )`);
    const lastPosted = sql<Date | null>`(
      select max(coalesce(p.posted_at, p.updated_at)) from ${whatsappStatusPosts} p
      where p.whatsapp_instance_id = ${plan.whatsappInstanceId}
        and p.status in ('posted', 'failed')
        and (
          p.material_id = ${marketingMaterials.id}
          or p.material_id in (
            select v.material_id from ${marketingVideos} v
            where v.template = 'heygen_captions' and v.material_id is not null
              and v.options->'captions'->>'sourceMaterialId' = ${marketingMaterials.id}::text
          )
          or p.material_id::text in (
            select v.options->'captions'->>'sourceMaterialId' from ${marketingVideos} v
            where v.template = 'heygen_captions' and v.material_id = ${marketingMaterials.id}
          )
        )
    )`;
    const [m] = await this.db
      .select()
      .from(marketingMaterials)
      .where(and(...conds))
      .orderBy(
        sql`${lastPosted} asc nulls first`,
        asc(marketingMaterials.createdAt),
      )
      .limit(1);
    return m ?? null;
  }

  /**
   * The plan's "also post to" switches: the same photo/video as an Instagram / Facebook Story,
   * and a video once as a Reel per account. Goes through Social Media (Posts list, retries).
   * Never fails the status itself.
   */
  /**
   * Instagram / Facebook accounts whose latest post (last 7 days) Meta refused for a missing
   * permission, and that were not reconnected since → the error to show.
   */
  private async permissionBlocked(
    organizationId: string,
  ): Promise<Map<string, string>> {
    const rows = (await this.db.execute(sql`
      select distinct on (t.instance_id) t.instance_id::text as id, t.status, t.error, t.updated_at
      from social_post_targets t
      join social_posts s on s.id = t.post_id
      where s.organization_id = ${organizationId}
        and t.updated_at > now() - interval '7 days'
        and t.status in ('published', 'failed')
      order by t.instance_id, t.updated_at desc
    `)) as unknown as {
      id: string;
      status: string;
      error: string | null;
      updated_at: string;
    }[];
    const out = new Map<string, string>();
    for (const r of Array.from(rows)) {
      const e = (r.error || '').toLowerCase();
      if (
        r.status !== 'failed' ||
        !(
          e.includes('permission') ||
          e.includes('(#10)') ||
          e.includes('(#200)') ||
          e.includes('(#3)')
        )
      )
        continue;
      const [re] = (await this.db.execute(sql`
        select 1 as ok from messenger_instances where id::text = ${r.id} and updated_at > ${new Date(r.updated_at).toISOString()}::timestamptz
        union all
        select 1 from instagram_instances where id::text = ${r.id} and updated_at > ${new Date(r.updated_at).toISOString()}::timestamptz
        union all
        select 1 from social_accounts where id::text = ${r.id} and updated_at > ${new Date(r.updated_at).toISOString()}::timestamptz
        limit 1
      `)) as unknown as { ok: number }[];
      if (!re) out.set(r.id, r.error || 'Missing permission');
    }
    return out;
  }

  private async mirrorToSocial(
    post: Post,
    plan: Plan | null,
    material: typeof marketingMaterials.$inferSelect,
    caption: string | undefined,
  ) {
    const p =
      plan ??
      (
        await this.db
          .select()
          .from(whatsappStatusPlans)
          .where(
            eq(whatsappStatusPlans.whatsappInstanceId, post.whatsappInstanceId),
          )
          .limit(1)
      )[0];
    if (!p || !(p.alsoInstagramStory || p.alsoFacebookStory || p.alsoReels))
      return;
    const accounts = (
      await this.social.listChannels(post.organizationId)
    ).filter(
      (c) =>
        c.connected && (c.channel === 'instagram' || c.channel === 'facebook'),
    ) as Array<{ channel: 'instagram' | 'facebook'; instanceId: string }>;
    const origin = { origin: 'whatsapp_status', statusPostId: post.id };

    // Per account, last 24 h: what this material already got, and how many Status copies in all.
    const recent = (await this.db.execute(sql`
      select t.instance_id::text as id,
        bool_or(s.metadata->>'placement' = 'story'
          and s.media @> jsonb_build_array(jsonb_build_object('marketingMaterialId', ${material.id}::text))) as same_story,
        count(*)::int as copies
      from social_post_targets t join social_posts s on s.id = t.post_id
      where s.organization_id = ${post.organizationId}
        and s.metadata->>'origin' = 'whatsapp_status'
        and s.created_at > now() - interval '24 hours'
      group by t.instance_id
    `)) as unknown as { id: string; same_story: boolean; copies: number }[];
    const byAccount = new Map(Array.from(recent).map((r) => [r.id, r]));
    // A Page whose last post Meta refused for a missing permission gets nothing until it is
    // reconnected: every copy would fail the same way (Facebook #3 / #10 / #200).
    const blocked = await this.permissionBlocked(post.organizationId);
    const roomFor = (a: { instanceId: string }) =>
      !blocked.has(a.instanceId) &&
      (byAccount.get(a.instanceId)?.copies ?? 0) < AUTO_SOCIAL_DAILY_LIMIT;

    const storyTargets = accounts.filter(
      (a) =>
        ((a.channel === 'instagram' && p.alsoInstagramStory) ||
          (a.channel === 'facebook' && p.alsoFacebookStory)) &&
        !byAccount.get(a.instanceId)?.same_story &&
        roomFor(a),
    );
    if (storyTargets.length) {
      await this.social.createAutoPost(post.organizationId, {
        placement: 'story',
        marketingMaterialId: material.id,
        // Stories show no caption on Meta; kept so the Posts list says what went out.
        caption: caption || captionFor('name', material) || '',
        targets: storyTargets.map((a) => ({
          channel: a.channel,
          instanceId: a.instanceId,
        })),
        origin,
      });
    }

    if (p.alsoReels && material.mediaType === 'video') {
      // A video gets one Reel attempt per account, ever (a failed one isn't retried at every slot).
      const already = (await this.db.execute(sql`
        select distinct t.instance_id::text as id
        from social_post_targets t join social_posts s on s.id = t.post_id
        where s.organization_id = ${post.organizationId}
          and s.metadata->>'placement' = 'reel'
          and s.media @> jsonb_build_array(jsonb_build_object('marketingMaterialId', ${material.id}::text))
      `)) as unknown as { id: string }[];
      const done = new Set(Array.from(already).map((r) => r.id));
      const reelTargets = accounts.filter(
        (a) => !done.has(a.instanceId) && roomFor(a),
      );
      if (reelTargets.length) {
        await this.social.createAutoPost(post.organizationId, {
          placement: 'reel',
          marketingMaterialId: material.id,
          caption: await this.reelCaption(
            post.organizationId,
            material,
            caption,
          ),
          targets: reelTargets.map((a) => ({
            channel: a.channel,
            instanceId: a.instanceId,
          })),
          origin,
        });
      }
    }
  }

  /**
   * The Reel copy's caption. A Status caption the owner wrote (not just the file name) is used
   * as it is; otherwise the AI writes 2–3 lines from the video's name and description, and the
   * cleaned-up name is the last fallback, so a Reel never goes out blank.
   */
  private async reelCaption(
    organizationId: string,
    material: typeof marketingMaterials.$inferSelect,
    caption: string | undefined,
  ): Promise<string> {
    const name = captionFor('name', material) || '';
    const own = (caption || '').trim();
    if (own && own !== name && own.length > 25) return own;
    const ai = await this.content
      ?.mediaCaption(organizationId, {
        name,
        description: material.description,
        kind: 'reel',
      })
      .catch(() => null);
    return ai || own || name;
  }

  /** Posts one claimed status through Evolution and records the WhatsApp id. */
  async postOne(postId: string): Promise<void> {
    const [post] = await this.db
      .select()
      .from(whatsappStatusPosts)
      .where(eq(whatsappStatusPosts.id, postId))
      .limit(1);
    if (!post || post.status !== 'posting') return;
    try {
      const [instance] = await this.db
        .select()
        .from(whatsappInstances)
        .where(eq(whatsappInstances.id, post.whatsappInstanceId))
        .limit(1);
      if (!instance || instance.provider !== 'evolution') {
        return this.fail(
          post,
          'Number is no longer a WhatsApp Web (Evolution) number',
        );
      }
      if (instance.status !== 'CONNECTED') {
        return this.fail(
          post,
          `Number not connected (${instance.status}) — scan the QR again`,
        );
      }
      let plan: Plan | null = null;
      if (post.planId) {
        [plan] = await this.db
          .select()
          .from(whatsappStatusPlans)
          .where(eq(whatsappStatusPlans.id, post.planId))
          .limit(1);
        if (!plan?.enabled) {
          await this.db
            .update(whatsappStatusPosts)
            .set({
              status: 'skipped',
              error: 'Plan is switched off',
              updatedAt: new Date(),
            })
            .where(eq(whatsappStatusPosts.id, post.id));
          return;
        }
      }

      let material = post.materialId
        ? ((
            await this.db
              .select()
              .from(marketingMaterials)
              .where(eq(marketingMaterials.id, post.materialId))
              .limit(1)
          )[0] ?? null)
        : null;
      if (!material && post.source === 'plan' && plan) {
        material = await this.pickMaterial(plan);
        // Keep the pick on the row even if posting fails, so a bad item isn't picked every slot.
        if (material) {
          await this.db
            .update(whatsappStatusPosts)
            .set({ materialId: material.id, updatedAt: new Date() })
            .where(eq(whatsappStatusPosts.id, post.id));
        }
      }

      const payload = await this.statusPayload(post, plan, material);
      if (!payload) {
        return this.fail(
          post,
          'Nothing to post — add photos or videos in Marketing Materials (check the plan tags)',
        );
      }

      // Every contact, in parts: the first part goes now, the scanner sends the rest.
      const audience = await this.audienceFor(instance);
      const first = audience.slice(0, STATUS_CHUNK);
      const result = await this.evolution.sendStatus(
        instance.providerInstanceId,
        first.length
          ? { ...payload, allContacts: false, statusJidList: first }
          : payload,
      );
      const messageId = extractProviderMessageId(result);
      await this.db
        .update(whatsappStatusPosts)
        .set({
          status: 'posted',
          postedAt: new Date(),
          materialId: material?.id ?? post.materialId,
          type: payload.type,
          providerMessageId: messageId,
          providerMessageIds: messageId ? [messageId] : [],
          audienceTotal: first.length ? audience.length : null,
          audienceSent: first.length || null,
          audienceCursor: first.length ? first[first.length - 1] : null,
          chunkAttempts: 0,
          error: null,
          updatedAt: new Date(),
        })
        .where(eq(whatsappStatusPosts.id, post.id));
      this.eventEmitter?.emit('social.status.updated', {
        organizationId: post.organizationId,
        postId: post.id,
        status: 'posted',
        action: 'posted',
        audienceSent: first.length || null,
        audienceTotal: first.length ? audience.length : null,
      });
      if (material) {
        await this.mirrorToSocial(post, plan, material, payload.caption).catch(
          (err) =>
            this.logger.warn(
              `Status ${post.id}: Story/Reel copy failed: ${(err as Error).message}`,
            ),
        );
      }
    } catch (err: any) {
      // A timeout may still have posted: never re-queue, ask the team to look at the phone.
      const timedOut =
        err?.code === 'ECONNABORTED' ||
        err?.code === 'ETIMEDOUT' ||
        /timeout/i.test(err?.message || '');
      if (timedOut) {
        await this.fail(
          post,
          'No answer from WhatsApp in time — check the phone before posting again',
        );
        return;
      }
      const detail = err?.response?.data
        ? JSON.stringify(err.response.data).slice(0, 300)
        : '';
      await this.fail(
        post,
        `${err?.message || 'Posting failed'}${detail ? ` — ${detail}` : ''}`,
      );
    }
  }

  /** What a post sends (photo / video / text), or null when there is nothing to send. */
  private async statusPayload(
    post: typeof whatsappStatusPosts.$inferSelect,
    plan: Plan | null,
    material: typeof marketingMaterials.$inferSelect | null,
  ): Promise<Parameters<EvolutionApiClient['sendStatus']>[1] | null> {
    if (material) {
      const type = material.mediaType === 'video' ? 'video' : 'image';
      const link =
        (material.storageKey &&
          (await this.storage.signedDownloadUrl(material.storageKey, {
            fileName:
              material.fileName ||
              `${material.name}.${type === 'video' ? 'mp4' : 'jpg'}`,
            contentType:
              material.mimeType ||
              (type === 'video' ? 'video/mp4' : 'image/jpeg'),
            expiresInSeconds: 3600,
          }))) ||
        material.url;
      // A HeyGen video's description is its whole script (and a studio video's is a file note):
      // caption it with the title instead.
      const mode = captionModeFor(plan?.captionMode, material.tags);
      const caption =
        post.text ?? (plan && mode ? captionFor(mode, material) : undefined);
      return {
        type,
        content: link,
        caption: caption || undefined,
        allContacts: true,
      };
    } else if (post.type === 'text' && post.text) {
      return {
        type: 'text',
        content: post.text,
        backgroundColor: post.backgroundColor || undefined,
        allContacts: true,
      };
    }
    return null;
  }

  /** Everyone a status goes to: the number's personal contacts, minus the number itself. */
  private async audienceFor(
    instance: typeof whatsappInstances.$inferSelect,
  ): Promise<string[]> {
    const own = (instance.phoneNumber || '').replace(/\D/g, '');
    const jids = await this.evolution.contactJids(instance.providerInstanceId);
    return own ? jids.filter((j) => !j.startsWith(`${own}@`)) : jids;
  }

  /**
   * Scanner: send the next 1,000 people of one status that went out in parts. Contacts are read
   * again (sorted) and continue after the last one sent, so nobody gets it twice. A timeout counts
   * as sent (WhatsApp often posts anyway); after 3 failed tries the rest is given up.
   */
  async continueChunks(): Promise<void> {
    const [post] = await this.db
      .update(whatsappStatusPosts)
      .set({ updatedAt: new Date() })
      .where(
        sql`${whatsappStatusPosts.id} = (
          select id from ${whatsappStatusPosts}
          where status = 'posted'
            and audience_total is not null
            and audience_sent < audience_total
            and chunk_attempts < ${CHUNK_MAX_ATTEMPTS}
            and posted_at > now() - make_interval(hours => ${CHUNK_WINDOW_HOURS})
            and updated_at < now() - interval '30 seconds'
          order by posted_at
          limit 1
          for update skip locked
        )`,
      )
      .returning();
    if (!post) return;
    const done = (set: Partial<typeof whatsappStatusPosts.$inferInsert>) =>
      this.db
        .update(whatsappStatusPosts)
        .set({ ...set, updatedAt: new Date() })
        .where(eq(whatsappStatusPosts.id, post.id));
    const [instance] = await this.db
      .select()
      .from(whatsappInstances)
      .where(eq(whatsappInstances.id, post.whatsappInstanceId))
      .limit(1);
    if (!instance || instance.status !== 'CONNECTED') {
      await done({
        chunkAttempts: post.chunkAttempts + 1,
        error:
          'Number not connected — the rest of the contacts did not get this status',
      });
      return;
    }
    const plan = post.planId
      ? ((
          await this.db
            .select()
            .from(whatsappStatusPlans)
            .where(eq(whatsappStatusPlans.id, post.planId))
            .limit(1)
        )[0] ?? null)
      : null;
    const material = post.materialId
      ? ((
          await this.db
            .select()
            .from(marketingMaterials)
            .where(eq(marketingMaterials.id, post.materialId))
            .limit(1)
        )[0] ?? null)
      : null;
    const payload = await this.statusPayload(post, plan, material);
    const audience = await this.audienceFor(instance);
    const rest = audience.filter((j) => j > (post.audienceCursor || ''));
    const part = rest.slice(0, STATUS_CHUNK);
    const sent = post.audienceSent ?? 0;
    if (!payload || !part.length) {
      // Nothing left (or the photo is gone): close the parts.
      await done({
        audienceTotal: sent,
        ...(payload
          ? {}
          : {
              error:
                'The photo/video was removed — the rest of the contacts did not get this status',
            }),
      });
      return;
    }
    const advance = async (messageId: string | null, note: string | null) => {
      await done({
        providerMessageIds: messageId
          ? [...(post.providerMessageIds ?? []), messageId]
          : post.providerMessageIds,
        audienceSent: sent + part.length,
        audienceTotal: sent + rest.length,
        audienceCursor: part[part.length - 1],
        chunkAttempts: 0,
        error: note,
      });
      this.eventEmitter?.emit('social.status.updated', {
        organizationId: post.organizationId,
        postId: post.id,
        status: 'posted',
        action: 'progress',
        audienceSent: sent + part.length,
        audienceTotal: sent + rest.length,
      });
    };
    try {
      const result = await this.evolution.sendStatus(
        instance.providerInstanceId,
        {
          ...payload,
          allContacts: false,
          statusJidList: part,
        },
      );
      await advance(extractProviderMessageId(result), null);
    } catch (err: any) {
      const timedOut =
        err?.code === 'ECONNABORTED' ||
        err?.code === 'ETIMEDOUT' ||
        /timeout/i.test(err?.message || '');
      if (timedOut) {
        await advance(
          null,
          `No answer from WhatsApp for people ${sent + 1}–${sent + part.length} — it may still have gone out`,
        );
        return;
      }
      await done({
        chunkAttempts: post.chunkAttempts + 1,
        error: `Sending to people ${sent + 1}–${sent + part.length} failed: ${(err?.message || 'error').slice(0, 200)}`,
      });
    }
  }
}
