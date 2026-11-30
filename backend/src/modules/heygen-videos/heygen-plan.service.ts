import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  heygenVideoDrafts,
  heygenVideoPlans,
  type HeygenPlanApprovalMode,
  type HeygenPlanAspect,
  type HeygenPlanLanguage,
  type HeygenPlanTopicSource,
} from '../../core/database/schema/heygen_plans.js';
import { products, productCategories, productMedia } from '../../core/database/schema/products.js';
import { marketingOffers } from '../../core/database/schema/marketing_growth.js';
import { marketingVideos } from '../../core/database/schema/marketing_videos.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { users } from '../../core/database/schema/users.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { loadOrgTimezone, normalizeTimeZone } from '../../shared/utils/org-timezone.util.js';
import { HeygenVideosService, type HeygenActor } from './heygen-videos.service.js';
import { isSocialApprover } from '../social/social.util.js';
import { HEYGEN_ASPECTS, MAX_SCRIPT_CHARS, estimateSeconds } from './heygen-videos.util.js';
import { MAX_INSTRUCTIONS_CHARS, SCRIPT_LANGUAGES, SCRIPT_SECONDS } from './heygen-script.util.js';
import {
  MAX_MONTHLY_VIDEOS,
  MAX_PENDING_DRAFTS,
  MAX_TITLE_PREFIX_CHARS,
  MAX_VIDEOS_PER_RUN,
  PLAN_APPROVAL_MODES,
  PLAN_TOPIC_SOURCES,
  draftsAllowed,
  dueSlot,
  likeEscape,
  monthStartUtc,
  nextRunAt,
  nextTopics,
  normalizePlanDays,
  normalizePlanTime,
  normalizePlanTopics,
  offerIdea,
  planTitle,
} from './heygen-plan.util.js';

type Plan = typeof heygenVideoPlans.$inferSelect;
type Draft = typeof heygenVideoDrafts.$inferSelect;

export interface HeygenPlanPatch {
  enabled?: boolean;
  days?: number[];
  time?: string;
  timezone?: string | null;
  videosPerRun?: number;
  topicSource?: HeygenPlanTopicSource;
  tag?: string | null;
  topics?: string[];
  lookId?: string | null;
  voiceId?: string | null;
  language?: HeygenPlanLanguage;
  seconds?: number;
  aspect?: HeygenPlanAspect;
  titlePrefix?: string | null;
  instructions?: string | null;
  approvalMode?: HeygenPlanApprovalMode;
  monthlyMaxVideos?: number;
}

export interface HeygenDraftEdit {
  title?: string;
  script?: string;
  /** true = only check access, length and limits and return the estimate; nothing is made. */
  dryRun?: boolean;
}

type PlanTopic = { productId?: string; offerId?: string; topic: string; idea?: string };

/** What a new org's plan looks like before the first save (same as the column defaults). */
const DEFAULT_PLAN = {
  id: null as string | null,
  enabled: false,
  days: [1, 3, 5],
  time: '10:00',
  timezone: null as string | null,
  videosPerRun: 1,
  topicSource: 'new_products' as HeygenPlanTopicSource,
  tag: null as string | null,
  topics: [] as string[],
  topicCursor: 0,
  lookId: null as string | null,
  voiceId: null as string | null,
  language: 'hinglish' as HeygenPlanLanguage,
  seconds: 30,
  aspect: '9:16' as HeygenPlanAspect,
  titlePrefix: null as string | null,
  instructions: null as string | null,
  approvalMode: 'approve' as HeygenPlanApprovalMode,
  monthlyMaxVideos: 8,
  lastRunAt: null as Date | null,
  lastRunError: null as string | null,
};

const DRAFTS_LINK = '/dashboard/social?tab=videos&make=avatar';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const errText = (err: unknown) => ((err as Error)?.message || 'unknown error').slice(0, 500);

/**
 * HeyGen auto video plan: on the plan's days and time, picks topics (new products, products
 * with a tag, the owner's own topics or live offers), writes scripts with the owner's
 * instructions and saves drafts. 'approve' mode notifies owners/admins to approve each draft;
 * 'auto' mode makes the video right away with the plan creator's HeyGen access. Videos go
 * through HeygenVideosService.create, so the monthly minute cap and the start lock still apply.
 */
@Injectable()
export class HeygenPlanService {
  private readonly logger = new Logger(HeygenPlanService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
    private readonly heygen: HeygenVideosService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- plan

  private async planRow(organizationId: string): Promise<Plan | null> {
    const [row] = await this.db
      .select()
      .from(heygenVideoPlans)
      .where(eq(heygenVideoPlans.organizationId, organizationId))
      .limit(1);
    return row ?? null;
  }

  /** Videos made from the plan this month (org time zone) and drafts waiting for a decision. */
  private async usage(organizationId: string, monthlyMaxVideos: number) {
    const tz = await loadOrgTimezone(this.db, organizationId);
    const monthStart = monthStartUtc(new Date(), tz);
    const [row] = await this.db
      .select({
        made: sql<number>`count(*) filter (where ${heygenVideoDrafts.status} in ('approved', 'made') and ${heygenVideoDrafts.decidedAt} >= ${monthStart.toISOString()}::timestamptz)::int`,
        pending: sql<number>`count(*) filter (where ${heygenVideoDrafts.status} = 'pending')::int`,
      })
      .from(heygenVideoDrafts)
      .where(eq(heygenVideoDrafts.organizationId, organizationId));
    return { madeThisMonth: row?.made ?? 0, pending: row?.pending ?? 0, monthlyMaxVideos };
  }

  /** The org's plan (defaults before the first save), its next run and this month's count. */
  async getPlan(organizationId: string) {
    const row = await this.planRow(organizationId);
    // Before the first save the plan writes in the org's content language.
    const plan = row ?? { ...DEFAULT_PLAN, organizationId, language: await this.heygen.contentLanguage(organizationId) };
    const orgTimezone = await loadOrgTimezone(this.db, organizationId);
    const tz = plan.timezone || orgTimezone;
    return {
      plan,
      orgTimezone,
      nextRunAt: plan.enabled ? nextRunAt(plan, new Date(), tz) : null,
      usage: await this.usage(organizationId, plan.monthlyMaxVideos),
      maxPendingDrafts: MAX_PENDING_DRAFTS,
    };
  }

  /** Saves the plan; only the given fields change. */
  async savePlan(organizationId: string, actor: HeygenActor, patch: HeygenPlanPatch) {
    const given = definedOnly(patch);
    const set: Partial<typeof heygenVideoPlans.$inferInsert> = {};
    try {
      if (given.days !== undefined) set.days = normalizePlanDays(given.days);
      if (given.time !== undefined) set.time = normalizePlanTime(given.time);
      if (given.topics !== undefined) set.topics = normalizePlanTopics(given.topics);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    if (given.enabled !== undefined) set.enabled = !!given.enabled;
    if (given.timezone !== undefined) {
      const raw = given.timezone ? String(given.timezone).trim() : '';
      const tz = raw ? normalizeTimeZone(raw) : null;
      if (raw && !tz) throw new BadRequestException(`Unknown time zone "${raw}"`);
      set.timezone = tz;
    }
    if (given.videosPerRun !== undefined) {
      const n = Number(given.videosPerRun);
      if (!Number.isInteger(n) || n < 1 || n > MAX_VIDEOS_PER_RUN) {
        throw new BadRequestException(`videosPerRun must be 1 to ${MAX_VIDEOS_PER_RUN}`);
      }
      set.videosPerRun = n;
    }
    if (given.topicSource !== undefined) {
      if (!PLAN_TOPIC_SOURCES.includes(given.topicSource)) {
        throw new BadRequestException(`topicSource must be one of: ${PLAN_TOPIC_SOURCES.join(', ')}`);
      }
      set.topicSource = given.topicSource;
    }
    if (given.tag !== undefined) set.tag = String(given.tag ?? '').trim().slice(0, 80) || null;
    if (given.lookId !== undefined) set.lookId = String(given.lookId ?? '').trim().slice(0, 200) || null;
    if (given.voiceId !== undefined) set.voiceId = String(given.voiceId ?? '').trim().slice(0, 200) || null;
    if (given.language !== undefined) {
      if (!SCRIPT_LANGUAGES.includes(given.language)) {
        throw new BadRequestException(`language must be one of: ${SCRIPT_LANGUAGES.join(', ')}`);
      }
      set.language = given.language;
    }
    if (given.seconds !== undefined) {
      const s = Number(given.seconds);
      if (!(SCRIPT_SECONDS as readonly number[]).includes(s)) {
        throw new BadRequestException(`seconds must be one of: ${SCRIPT_SECONDS.join(', ')}`);
      }
      set.seconds = s;
    }
    if (given.aspect !== undefined) {
      if (!HEYGEN_ASPECTS.includes(given.aspect)) {
        throw new BadRequestException(`aspect must be one of: ${HEYGEN_ASPECTS.join(', ')}`);
      }
      set.aspect = given.aspect;
    }
    if (given.titlePrefix !== undefined) {
      set.titlePrefix = String(given.titlePrefix ?? '').trim().slice(0, MAX_TITLE_PREFIX_CHARS) || null;
    }
    if (given.instructions !== undefined) {
      const text = String(given.instructions ?? '').trim();
      if (text.length > MAX_INSTRUCTIONS_CHARS) {
        throw new BadRequestException(`Keep the instructions under ${MAX_INSTRUCTIONS_CHARS} characters`);
      }
      set.instructions = text || null;
    }
    if (given.approvalMode !== undefined) {
      if (!PLAN_APPROVAL_MODES.includes(given.approvalMode)) {
        throw new BadRequestException(`approvalMode must be one of: ${PLAN_APPROVAL_MODES.join(', ')}`);
      }
      // Owner rule: a HeyGen video is only made after an owner or admin approves its draft.
      if (given.approvalMode === 'auto') {
        throw new BadRequestException('HeyGen videos always wait for an owner or admin to approve the draft');
      }
      set.approvalMode = given.approvalMode;
    }
    if (given.monthlyMaxVideos !== undefined) {
      const n = Number(given.monthlyMaxVideos);
      if (!Number.isInteger(n) || n < 1 || n > MAX_MONTHLY_VIDEOS) {
        throw new BadRequestException(`monthlyMaxVideos must be 1 to ${MAX_MONTHLY_VIDEOS}`);
      }
      set.monthlyMaxVideos = n;
    }

    // Check the plan as it will be after this change, before writing anything.
    const current = await this.planRow(organizationId);
    // A changed topic list starts from its first topic again (the screen resends the same list).
    if (set.topics && set.topics.join('\n') !== (current?.topics ?? []).join('\n')) set.topicCursor = 0;
    const next = { ...DEFAULT_PLAN, ...(current ?? {}), ...set };
    if (next.enabled) {
      if (!next.lookId) throw new BadRequestException('Pick the avatar before switching the plan on');
      if (!next.days.length) throw new BadRequestException('Pick at least one day before switching the plan on');
      if (next.topicSource === 'tag' && !next.tag) {
        throw new BadRequestException('Write the tag before switching the plan on');
      }
      if (next.topicSource === 'topics' && !next.topics.length) {
        throw new BadRequestException('Add at least one topic before switching the plan on');
      }
      // The saver must be able to make HeyGen videos (connection on, "who can make videos").
      const turnsOn = set.enabled === true && !current?.enabled;
      if (turnsOn) await this.heygen.assertCanUse(organizationId, actor);
    }
    // A slot already past today does not run right after a save (no surprise run while editing).
    // The screen sends every field on each save, so compare with what is saved.
    const scheduleChanged =
      !!current &&
      ((set.time !== undefined && set.time !== current.time) ||
        (set.days !== undefined && set.days.join(',') !== current.days.join(',')) ||
        (set.timezone !== undefined && set.timezone !== current.timezone));
    if ((set.enabled === true && !current?.enabled) || (current?.enabled && scheduleChanged)) {
      set.lastRunAt = new Date();
    }
    // The creator left the team: whoever saves now becomes the member 'auto' videos run as.
    if (current && actor.userId && !(await this.creatorActor(current))) set.createdBy = actor.userId;
    await this.db
      .insert(heygenVideoPlans)
      .values({ organizationId, ...set, createdBy: actor.userId, updatedBy: actor.userId })
      .onConflictDoUpdate({
        target: heygenVideoPlans.organizationId,
        set: {
          ...set,
          updatedBy: actor.userId,
          // 'auto' videos use the creator's access; keep the first saver unless they left.
          createdBy: set.createdBy ?? sql`coalesce(${heygenVideoPlans.createdBy}, excluded.created_by)`,
          updatedAt: new Date(),
        },
      });
    return this.getPlan(organizationId);
  }

  // ---------------------------------------------------------------- drafts

  /** Drafts, newest first, with the state of the video made from each. */
  async listDrafts(organizationId: string, opts: { status?: string; limit?: number } = {}) {
    const statuses = ['pending', 'approved', 'rejected', 'made', 'failed'];
    if (opts.status && !statuses.includes(opts.status)) {
      throw new BadRequestException(`status must be one of: ${statuses.join(', ')}`);
    }
    const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
    return this.db
      .select({
        id: heygenVideoDrafts.id,
        topicSource: heygenVideoDrafts.topicSource,
        productId: heygenVideoDrafts.productId,
        offerId: heygenVideoDrafts.offerId,
        topic: heygenVideoDrafts.topic,
        title: heygenVideoDrafts.title,
        script: heygenVideoDrafts.script,
        estimatedSeconds: heygenVideoDrafts.estimatedSeconds,
        unverifiedNumbers: heygenVideoDrafts.unverifiedNumbers,
        status: heygenVideoDrafts.status,
        error: heygenVideoDrafts.error,
        marketingVideoId: heygenVideoDrafts.marketingVideoId,
        videoStatus: marketingVideos.status,
        videoError: marketingVideos.error,
        materialId: marketingVideos.materialId,
        createdBy: heygenVideoDrafts.createdBy,
        decidedBy: heygenVideoDrafts.decidedBy,
        decidedAt: heygenVideoDrafts.decidedAt,
        createdAt: heygenVideoDrafts.createdAt,
      })
      .from(heygenVideoDrafts)
      .leftJoin(marketingVideos, eq(marketingVideos.id, heygenVideoDrafts.marketingVideoId))
      .where(
        and(
          eq(heygenVideoDrafts.organizationId, organizationId),
          opts.status ? eq(heygenVideoDrafts.status, opts.status as Draft['status']) : undefined,
        ),
      )
      .orderBy(desc(heygenVideoDrafts.createdAt))
      .limit(limit);
  }

  /** Only an owner or admin decides on a draft: approving spends HeyGen credits and the video can go public. */
  private assertApprover(actor: HeygenActor) {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException('Only an owner or admin can approve or reject HeyGen video drafts');
    }
  }

  private async draftOr404(organizationId: string, draftId: string): Promise<Draft> {
    // MCP ids are free text; a malformed one is "not found", not a database error.
    if (!UUID_RE.test(draftId)) throw new NotFoundException('Draft not found');
    const [d] = await this.db
      .select()
      .from(heygenVideoDrafts)
      .where(and(eq(heygenVideoDrafts.organizationId, organizationId), eq(heygenVideoDrafts.id, draftId)))
      .limit(1);
    if (!d) throw new NotFoundException('Draft not found');
    return d;
  }

  /**
   * Approves a draft (optionally with an edited title/script) and makes the HeyGen video now.
   * A failed draft can be approved again. The approver's HeyGen access is checked by create().
   */
  async approveDraft(organizationId: string, actor: HeygenActor, draftId: string, edit: HeygenDraftEdit = {}) {
    if (!edit.dryRun) this.assertApprover(actor);
    const draft = await this.draftOr404(organizationId, draftId);
    if (draft.status !== 'pending' && draft.status !== 'failed') {
      throw new BadRequestException(`This draft is already ${draft.status}`);
    }
    const plan = await this.planRow(organizationId);
    if (!plan?.lookId) throw new BadRequestException('Pick the avatar in the auto plan first');
    const given = definedOnly(edit);
    const script = given.script !== undefined ? String(given.script).trim() : draft.script;
    if (!script) throw new BadRequestException('Write the script the avatar should say');
    if (script.length > MAX_SCRIPT_CHARS) {
      throw new BadRequestException(`Keep the script under ${MAX_SCRIPT_CHARS} characters`);
    }
    const title = (given.title !== undefined ? String(given.title).trim() : draft.title).slice(0, 120) || draft.title;
    await this.heygen.assertCanUse(organizationId, actor);
    if (given.dryRun) {
      const usage = await this.usage(organizationId, plan.monthlyMaxVideos);
      const estimate = await this.heygen.create(organizationId, actor, {
        lookId: plan.lookId,
        voiceId: plan.voiceId,
        script,
        aspect: plan.aspect,
        title,
        dryRun: true,
      });
      return { ...estimate, draftId: draft.id, planLimitReached: usage.madeThisMonth >= plan.monthlyMaxVideos, usage };
    }
    const made = await this.make(plan, draft, actor, { title, script });
    return { ...made, usage: await this.usage(organizationId, plan.monthlyMaxVideos) };
  }

  async rejectDraft(organizationId: string, actor: HeygenActor, draftId: string) {
    this.assertApprover(actor);
    if (!UUID_RE.test(draftId)) throw new NotFoundException('Draft not found');
    const [d] = await this.db
      .update(heygenVideoDrafts)
      .set({ status: 'rejected', decidedBy: actor.userId, decidedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(heygenVideoDrafts.organizationId, organizationId),
          eq(heygenVideoDrafts.id, draftId),
          inArray(heygenVideoDrafts.status, ['pending', 'failed']),
        ),
      )
      .returning();
    if (!d) {
      const existing = await this.draftOr404(organizationId, draftId);
      throw new BadRequestException(`This draft is already ${existing.status}`);
    }
    return d;
  }

  /**
   * Claims the draft and asks HeyGen to make it. One make per org at a time, so parallel
   * approvals can't pass the plan's monthly video limit.
   */
  private async make(plan: Plan, draft: Draft, actor: HeygenActor, edit: { title: string; script: string }) {
    const lockKey = `heygen:plan-make:${plan.organizationId}`;
    if (!(await this.redis.setIfNotExists(lockKey, '1', 180))) {
      throw new BadRequestException('Another video from the plan is being started — try again in a moment');
    }
    try {
      const { madeThisMonth } = await this.usage(plan.organizationId, plan.monthlyMaxVideos);
      if (madeThisMonth >= plan.monthlyMaxVideos) {
        throw new BadRequestException(
          `The auto plan already made ${madeThisMonth} videos this month (limit ${plan.monthlyMaxVideos}). Raise the monthly limit in the plan to make more.`,
        );
      }
      const edited = edit.script !== draft.script;
      const [claimed] = await this.db
        .update(heygenVideoDrafts)
        .set({
          status: 'approved',
          title: edit.title,
          script: edit.script,
          estimatedSeconds: estimateSeconds(edit.script),
          // Keep a flagged number only while it is still in the script.
          unverifiedNumbers: edited
            ? draft.unverifiedNumbers.filter((n) => edit.script.toLowerCase().includes(n.toLowerCase()))
            : draft.unverifiedNumbers,
          decidedBy: actor.userId,
          decidedAt: new Date(),
          error: null,
          updatedAt: new Date(),
        })
        .where(and(eq(heygenVideoDrafts.id, draft.id), inArray(heygenVideoDrafts.status, ['pending', 'failed'])))
        .returning();
      if (!claimed) throw new BadRequestException('This draft was already decided');
      try {
        const res = await this.heygen.create(plan.organizationId, actor, {
          lookId: plan.lookId!,
          voiceId: plan.voiceId,
          script: claimed.script,
          aspect: plan.aspect,
          title: claimed.title,
          dryRun: false,
        });
        const videoId = 'video' in res && res.video ? res.video.id : null;
        const [madeDraft] = await this.db
          .update(heygenVideoDrafts)
          .set({ status: 'made', marketingVideoId: videoId, updatedAt: new Date() })
          .where(eq(heygenVideoDrafts.id, draft.id))
          .returning();
        return { draft: madeDraft, estimatedMinutes: res.estimatedMinutes };
      } catch (err) {
        await this.db
          .update(heygenVideoDrafts)
          .set({ status: 'failed', error: errText(err), updatedAt: new Date() })
          .where(eq(heygenVideoDrafts.id, draft.id));
        throw err;
      }
    } finally {
      await this.redis.del(lockKey);
    }
  }

  // ---------------------------------------------------------------- writing drafts

  /** Writes drafts now (whatever the day and time); they wait for approval in every mode. */
  async runNow(organizationId: string, actor: HeygenActor) {
    const plan = await this.planRow(organizationId);
    if (!plan) throw new BadRequestException('Save the auto plan first');
    if (plan.topicSource === 'tag' && !plan.tag) throw new BadRequestException('Write the tag in the plan first');
    if (plan.topicSource === 'topics' && !plan.topics.length) {
      throw new BadRequestException('Add at least one topic in the plan first');
    }
    await this.heygen.assertCanUse(organizationId, actor);
    const result = await this.withRunLock(plan, () => this.writeDrafts(plan, actor.userId));
    if (!result) throw new BadRequestException('The plan is already writing drafts — try again in a minute');
    await this.db
      .update(heygenVideoPlans)
      .set({ lastRunError: result.note, updatedAt: new Date() })
      .where(eq(heygenVideoPlans.id, plan.id));
    return { ...result, usage: await this.usage(organizationId, plan.monthlyMaxVideos) };
  }

  private async withRunLock<T>(plan: Plan, fn: () => Promise<T>): Promise<T | null> {
    const key = `heygen:plan-run:${plan.id}`;
    if (!(await this.redis.setIfNotExists(key, '1', 600))) return null;
    try {
      return await fn();
    } finally {
      await this.redis.del(key);
    }
  }

  /** The next topics for a run, by the plan's topic source. */
  private async pickTopics(plan: Plan, count: number): Promise<PlanTopic[]> {
    const org = plan.organizationId;
    const live = and(eq(products.organizationId, org), eq(products.isActive, true), isNull(products.deletedAt));
    if (plan.topicSource === 'new_products') {
      // Newest products that never had a draft (whatever happened to it).
      const rows = await this.db
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(
          and(
            live,
            sql`not exists (select 1 from ${heygenVideoDrafts} d where d.organization_id = ${org} and d.product_id = ${products.id})`,
          ),
        )
        .orderBy(desc(products.createdAt))
        .limit(count);
      return rows.map((p) => ({ productId: p.id, topic: p.name }));
    }
    if (plan.topicSource === 'tag') {
      const tag = (plan.tag || '').trim();
      if (!tag) return [];
      // Category name, product name or a photo tag; never-used products first, then the oldest used.
      const rows = await this.db
        .select({ id: products.id, name: products.name })
        .from(products)
        .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
        .where(
          and(
            live,
            or(
              sql`lower(${productCategories.name}) = lower(${tag})`,
              sql`${products.name} ilike ${`%${likeEscape(tag)}%`}`,
              sql`exists (select 1 from ${productMedia} pm where pm.product_id = ${products.id} and pm.tags ? ${tag.toLowerCase()})`,
            ),
          ),
        )
        .orderBy(
          sql`(select max(d.created_at) from ${heygenVideoDrafts} d where d.organization_id = ${org} and d.product_id = ${products.id}) asc nulls first`,
          desc(products.createdAt),
        )
        .limit(count);
      return rows.map((p) => ({ productId: p.id, topic: p.name }));
    }
    if (plan.topicSource === 'topics') {
      return nextTopics(plan.topics, plan.topicCursor, count).picked.map((t) => ({ topic: t, idea: t }));
    }
    // Live offers that have no draft yet, newest first.
    const now = new Date();
    const rows = await this.db
      .select({
        id: marketingOffers.id,
        title: marketingOffers.title,
        details: marketingOffers.details,
        occasion: marketingOffers.occasion,
        productIds: marketingOffers.productIds,
      })
      .from(marketingOffers)
      .where(
        and(
          eq(marketingOffers.organizationId, org),
          eq(marketingOffers.status, 'active'),
          lte(marketingOffers.startsAt, now),
          or(isNull(marketingOffers.endsAt), gte(marketingOffers.endsAt, now)),
          sql`not exists (select 1 from ${heygenVideoDrafts} d where d.organization_id = ${org} and d.offer_id = ${marketingOffers.id})`,
        ),
      )
      .orderBy(desc(marketingOffers.startsAt))
      .limit(count);
    return rows.map((o) => ({
      offerId: o.id,
      // An offer on exactly one product also gets that product's facts.
      productId: o.productIds?.length === 1 ? o.productIds[0] : undefined,
      topic: o.title,
      idea: offerIdea(o),
    }));
  }

  /**
   * Writes up to videosPerRun drafts (less when the monthly limit or the waiting drafts say so).
   * `note` explains a run that wrote fewer drafts than asked.
   */
  private async writeDrafts(plan: Plan, createdBy: string | null): Promise<{ drafts: Draft[]; note: string | null }> {
    const usage = await this.usage(plan.organizationId, plan.monthlyMaxVideos);
    const count = draftsAllowed({ videosPerRun: plan.videosPerRun, ...usage });
    if (count <= 0) {
      return {
        drafts: [],
        note:
          usage.pending >= MAX_PENDING_DRAFTS
            ? `${usage.pending} drafts are waiting — approve or reject them first`
            : `This month's limit of ${plan.monthlyMaxVideos} plan videos is reached`,
      };
    }
    const topics = await this.pickTopics(plan, count);
    if (!topics.length) {
      const why: Record<HeygenPlanTopicSource, string> = {
        new_products: 'Every product already has a video draft — add new products or pick another topic source',
        tag: `No active product matches the tag "${plan.tag ?? ''}"`,
        topics: 'Add topics to the plan',
        offers: 'No live offer without a video — add an offer in Social Media → AI planner',
      };
      return { drafts: [], note: why[plan.topicSource] };
    }
    const drafts: Draft[] = [];
    let note: string | null = null;
    for (const t of topics) {
      let out: Awaited<ReturnType<HeygenVideosService['writeScript']>>;
      try {
        out = await this.heygen.writeScript(plan.organizationId, {
          productId: t.productId ?? null,
          idea: t.idea ?? null,
          language: plan.language,
          seconds: plan.seconds,
          mentionPrice: false,
          instructions: plan.instructions,
        });
      } catch (err) {
        // AI budget or provider trouble: keep what was written, stop this run.
        if (!drafts.length) throw err;
        note = `Wrote ${drafts.length} of ${topics.length} drafts: ${errText(err)}`;
        break;
      }
      const [d] = await this.db
        .insert(heygenVideoDrafts)
        .values({
          organizationId: plan.organizationId,
          planId: plan.id,
          topicSource: plan.topicSource,
          productId: t.productId ?? null,
          offerId: t.offerId ?? null,
          topic: t.topic.slice(0, 500),
          title: planTitle(plan.titlePrefix, out.title),
          script: out.script,
          estimatedSeconds: out.estimatedSeconds,
          unverifiedNumbers: out.unverifiedNumbers,
          createdBy,
        })
        .returning();
      drafts.push(d);
    }
    if (plan.topicSource === 'topics' && drafts.length) {
      await this.db
        .update(heygenVideoPlans)
        .set({ topicCursor: nextTopics(plan.topics, plan.topicCursor, drafts.length).cursor })
        .where(eq(heygenVideoPlans.id, plan.id));
    }
    return { drafts, note };
  }

  // ---------------------------------------------------------------- worker

  /** The member whose HeyGen access 'auto' videos use (super admin viewing a tenant = owner). */
  private async creatorActor(plan: Plan): Promise<HeygenActor | null> {
    const userId = plan.createdBy ?? plan.updatedBy;
    if (!userId) return null;
    const [m] = await this.db
      .select({ role: organizationMemberships.role })
      .from(organizationMemberships)
      .where(
        and(eq(organizationMemberships.organizationId, plan.organizationId), eq(organizationMemberships.userId, userId)),
      )
      .limit(1);
    if (m) return { userId, role: String(m.role) };
    const [u] = await this.db.select({ isSuperAdmin: users.isSuperAdmin }).from(users).where(eq(users.id, userId)).limit(1);
    return u?.isSuperAdmin ? { userId, role: 'owner' } : null;
  }

  private async notifyManagers(organizationId: string, title: string, content: string) {
    const managers = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
        ),
      );
    for (const { userId } of managers) {
      await this.notifications
        .createNotification(organizationId, userId, title, content, 'workflow_alert', {
          event: 'heygen_plan_drafts',
          link: DRAFTS_LINK,
        })
        .catch((err) => this.logger.warn(`HeyGen plan notification failed: ${(err as Error).message}`));
    }
  }

  private async setRunNote(planId: string, note: string | null) {
    await this.db
      .update(heygenVideoPlans)
      .set({ lastRunError: note ? note.slice(0, 500) : null, updatedAt: new Date() })
      .where(eq(heygenVideoPlans.id, planId));
  }

  /** Worker (every 15 minutes): runs each switched-on plan whose slot has come. */
  async runDuePlans(): Promise<void> {
    const plans = await this.db.select().from(heygenVideoPlans).where(eq(heygenVideoPlans.enabled, true));
    const now = new Date();
    for (const plan of plans) {
      try {
        const tz = plan.timezone || (await loadOrgTimezone(this.db, plan.organizationId));
        const slot = dueSlot(plan, now, tz);
        if (!slot) continue;
        // Claim the slot in SQL so two scans (or two servers) never run it twice.
        const [claimed] = await this.db
          .update(heygenVideoPlans)
          .set({ lastRunAt: now })
          .where(
            and(
              eq(heygenVideoPlans.id, plan.id),
              eq(heygenVideoPlans.enabled, true),
              or(isNull(heygenVideoPlans.lastRunAt), lt(heygenVideoPlans.lastRunAt, slot)),
            ),
          )
          .returning();
        if (!claimed) continue;
        const ran = await this.withRunLock(claimed, () => this.runScheduled(claimed));
        if (ran === null) this.logger.warn(`HeyGen plan ${plan.id}: a run was already going, slot skipped`);
      } catch (err) {
        this.logger.warn(`HeyGen plan ${plan.id} run failed: ${(err as Error).message}`);
        await this.setRunNote(plan.id, errText(err)).catch(() => undefined);
      }
    }
  }

  private async runScheduled(plan: Plan): Promise<void> {
    // Drafts only: an owner or admin approves each one before anything is made on HeyGen.
    const actor: HeygenActor = { userId: null, role: 'owner' };
    try {
      await this.heygen.assertCanUse(plan.organizationId, actor);
    } catch (err) {
      const note = `HeyGen auto plan did not run: ${errText(err)}`;
      await this.setRunNote(plan.id, note);
      if (plan.lastRunError !== note.slice(0, 500)) await this.notifyManagers(plan.organizationId, 'HeyGen auto plan did not run', note);
      return;
    }
    const { drafts, note } = await this.writeDrafts(plan, null);
    await this.setRunNote(plan.id, note);
    if (!drafts.length) return;
    await this.notifyManagers(
      plan.organizationId,
      drafts.length === 1 ? 'A HeyGen video draft is ready to approve' : `${drafts.length} HeyGen video drafts are ready to approve`,
      'The auto plan wrote new avatar video scripts. Open Social Media → Videos → Avatar video → Auto plan (or Social → Approvals in the app) to approve or reject them.',
    );
  }
}
