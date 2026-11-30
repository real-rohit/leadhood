import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { products } from '../../core/database/schema/products.js';
import {
  checklistTemplates,
  processSteps,
  processTemplates,
  workGroups,
  workTeams,
} from '../../core/database/schema/task_engine.js';
import { users } from '../../core/database/schema/users.js';
import { studioProjects } from '../../core/database/schema/video_studio.js';
import {
  resolveOrgTimezone,
  zonedDateKey,
} from '../../shared/utils/org-timezone.util.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { MarketingOffersService } from '../social/growth/marketing-offers.service.js';
import { SocialIdeasService } from '../social/growth/social-ideas.service.js';
import {
  BRIEF_NEW_STOCK_DAYS,
  BRIEF_RECENT_DAYS,
  MAX_BRIEF_PLANS,
  briefDaySeed,
  briefPlanDueDate,
  briefPlanModeFor,
  briefPlanNextRunAt,
  briefSubjectKey,
  briefSubjectSource,
  canManageBriefPlan,
  dailySourceOf,
  defaultBriefPlan,
  isBriefPlanAdmin,
  isBriefUuid,
  pickBriefSubjects,
  readBriefPlans,
  validateBriefPlanInput,
  type BriefSubject,
} from './studio-brief-plan.util.js';
import { resolveSettings } from './studio-settings.util.js';
import type {
  StudioBriefPlan,
  StudioBriefPlanRecipients,
  StudioScript,
} from './studio.types.js';
import { videoStudioEnabled } from './video-studio-flags.js';
import {
  VideoStudioService,
  type StudioActor,
} from './video-studio.service.js';

const TICK_MS = 10 * 60 * 1000;
/** First pass a little after boot, so a deploy does not start with AI calls. */
const FIRST_RUN_DELAY_MS = 2 * 60 * 1000;
const DAY_MS = 86_400_000;
const LOCK_SECONDS = 15 * 60;
const MAX_CANDIDATES = 40;
export const MORNING_BRIEF_LINK = '/dashboard/social/studio';

export interface BriefPlanMember {
  userId: string;
  name: string | null;
  role: string;
}

export interface BriefRunResult {
  userId: string;
  made: number;
  projectIds: string[];
  /** Why nothing (or less) was made, in plain English. */
  note?: string;
}

/**
 * Morning brief plans (docs/video-studio/scripts-wave.md §1): any number per org, each for a member,
 * team or work group. Every 10 minutes the runner makes each due plan's draft videos with ready
 * AI scripts for every recipient (createdBy = the member, source.daily = { planId, date }) and
 * leaves them in `draft` for that person to review. Off where background workers are off
 * (DISABLE_BACKGROUND_WORKERS=true) and in tests; runNow makes them on demand.
 */
@Injectable()
export class StudioBriefPlansService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StudioBriefPlansService.name);
  private firstRun: ReturnType<typeof setTimeout> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  /** Runs in this process (plan:user:date), on top of the Redis lock. */
  private readonly busy = new Set<string>();

  constructor(
    private readonly database: DatabaseService,
    private readonly studio: VideoStudioService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly offers?: MarketingOffersService,
    @Optional() private readonly ideas?: SocialIdeasService,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit(): void {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    ) {
      return;
    }
    this.firstRun = setTimeout(() => void this.tick(), FIRST_RUN_DELAY_MS);
    this.firstRun.unref();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.timer) clearInterval(this.timer);
    this.firstRun = null;
    this.timer = null;
  }

  // ================================================================ plans

  /** Plans this member sees: every plan for owner / admin, else the plans that include them. */
  async list(orgId: string, actor: StudioActor) {
    const { plans, tz } = await this.org(orgId);
    const now = new Date();
    const admin = isBriefPlanAdmin(actor.role);
    const out = [];
    for (const plan of plans) {
      const members = await this.resolveRecipients(orgId, plan.recipients);
      const mine = members.some((m) => m.userId === actor.userId);
      if (!admin && !mine) continue;
      out.push(this.planView(plan, members, actor, now, tz));
    }
    return {
      plans: out,
      timezone: tz,
      today: zonedDateKey(now, tz),
      canManageAll: admin,
      maxPlans: MAX_BRIEF_PLANS,
    };
  }

  async get(orgId: string, actor: StudioActor, planId: string) {
    const { plans, tz } = await this.org(orgId);
    const plan = this.find(plans, planId);
    const members = await this.resolveRecipients(orgId, plan.recipients);
    if (
      !isBriefPlanAdmin(actor.role) &&
      !members.some((m) => m.userId === actor.userId)
    ) {
      throw new NotFoundException('Brief plan not found');
    }
    return this.planView(plan, members, actor, new Date(), tz);
  }

  async create(orgId: string, actor: StudioActor, input: unknown) {
    const { settings, plans, tz } = await this.org(orgId);
    if (plans.length >= MAX_BRIEF_PLANS) {
      throw new BadRequestException(
        `An organization can have up to ${MAX_BRIEF_PLANS} morning brief plans. Delete one first.`,
      );
    }
    const studio = resolveSettings(settings.videoStudio);
    const base = defaultBriefPlan({
      id: randomUUID(),
      createdBy: actor.userId,
      targetSeconds: studio.targetSeconds,
      aspect: studio.defaultAspect,
      language: studio.language,
    });
    const plan = this.checked(input, base);
    this.assertCanManage(plan, actor);
    await this.checkRecipients(orgId, plan.recipients);
    await this.save(orgId, (list) => {
      if (list.length >= MAX_BRIEF_PLANS) {
        throw new BadRequestException(
          `An organization can have up to ${MAX_BRIEF_PLANS} morning brief plans. Delete one first.`,
        );
      }
      return [...list, plan];
    });
    this.logger.log(
      `Studio brief plan ${plan.id} made in org ${orgId} by ${actor.userId ?? 'unknown'}`,
    );
    const members = await this.resolveRecipients(orgId, plan.recipients);
    return this.planView(plan, members, actor, new Date(), tz);
  }

  /** Only the sent keys change. */
  async update(
    orgId: string,
    actor: StudioActor,
    planId: string,
    input: unknown,
  ) {
    const { plans, tz } = await this.org(orgId);
    const saved = this.find(plans, planId);
    this.assertCanManage(saved, actor);
    const plan = this.checked(input, saved);
    this.assertCanManage(plan, actor);
    await this.checkRecipients(orgId, plan.recipients);
    plan.updatedAt = new Date().toISOString();
    await this.save(orgId, (list) => {
      if (!list.some((p) => p.id === saved.id)) {
        throw new NotFoundException('Brief plan not found');
      }
      return list.map((p) => (p.id === saved.id ? plan : p));
    });
    const members = await this.resolveRecipients(orgId, plan.recipients);
    return this.planView(plan, members, actor, new Date(), tz);
  }

  /** Drafts it already made stay (they are normal projects). */
  async remove(orgId: string, actor: StudioActor, planId: string) {
    const { plans } = await this.org(orgId);
    const saved = this.find(plans, planId);
    this.assertCanManage(saved, actor);
    await this.save(orgId, (list) => list.filter((p) => p.id !== saved.id));
    this.logger.log(
      `Studio brief plan ${saved.id} deleted in org ${orgId} by ${actor.userId ?? 'unknown'}`,
    );
    return { deleted: true, id: saved.id };
  }

  // ================================================================ run

  /**
   * Today's drafts of a plan now. A manager runs it for every recipient (or one `userId`); a member
   * who only receives the plan runs it for themself. Makes only what is missing for today.
   */
  async runNow(
    orgId: string,
    actor: StudioActor,
    planId: string,
    userId?: string | null,
  ) {
    const { settings, plans, tz } = await this.org(orgId);
    const plan = this.find(plans, planId);
    const members = await this.resolveRecipients(orgId, plan.recipients);
    const manager = canManageBriefPlan(plan, actor);
    let targets: BriefPlanMember[];
    if (userId) {
      if (!isBriefUuid(userId))
        throw new BadRequestException('userId must be a valid id (uuid)');
      const one = members.find((m) => m.userId === userId.toLowerCase());
      if (!one)
        throw new BadRequestException(
          'That member does not get this brief plan.',
        );
      if (!manager && one.userId !== actor.userId)
        throw new ForbiddenException(
          'Only an owner or admin can make morning scripts for another member.',
        );
      targets = [one];
    } else if (manager) {
      targets = members;
    } else {
      const me = members.find((m) => m.userId === actor.userId);
      if (!me) throw new NotFoundException('Brief plan not found');
      targets = [me];
    }
    if (!targets.length) {
      throw new BadRequestException(
        'Nobody gets this brief plan yet: its members, teams and work groups are empty.',
      );
    }
    const date = zonedDateKey(new Date(), tz);
    const candidates = await this.candidates(orgId, plan);
    const results: BriefRunResult[] = [];
    for (const [i, member] of targets.entries()) {
      results.push(
        await this.makeFor(orgId, settings, plan, member, date, {
          manual: true,
          candidates,
          seedOffset: i,
        }).catch((err) => this.failed(plan, member, err)),
      );
    }
    return {
      planId: plan.id,
      date,
      made: results.reduce((n, r) => n + r.made, 0),
      results,
    };
  }

  /** The caller's morning brief: today's drafts from all their plans. */
  async morningBrief(orgId: string, actor: StudioActor) {
    const { plans, tz } = await this.org(orgId);
    const now = new Date();
    const date = zonedDateKey(now, tz);
    const rows = actor.userId
      ? await this.db
          .select({
            id: studioProjects.id,
            title: studioProjects.title,
            status: studioProjects.status,
            mode: studioProjects.mode,
            aspect: studioProjects.aspect,
            language: studioProjects.language,
            source: studioProjects.source,
            script: studioProjects.script,
            error: studioProjects.error,
            createdAt: studioProjects.createdAt,
          })
          .from(studioProjects)
          .where(
            and(
              eq(studioProjects.organizationId, orgId),
              eq(studioProjects.createdBy, actor.userId),
              isNull(studioProjects.deletedAt),
              sql`${studioProjects.source}->'daily'->>'date' = ${date}`,
            ),
          )
          .orderBy(desc(studioProjects.createdAt))
          .limit(50)
      : [];
    const names = new Map(plans.map((p) => [p.id, p.name]));
    const items = rows.map((r) => {
      const daily = dailySourceOf(r.source);
      const script = r.script as StudioScript | null;
      return {
        id: r.id,
        title: r.title,
        status: r.status,
        mode: r.mode,
        aspect: r.aspect,
        language: r.language,
        planId: daily?.planId ?? null,
        planName: (daily && names.get(daily.planId)) || null,
        hook: script?.hook || script?.lines?.[0]?.text || null,
        estSeconds: script?.estSeconds ?? null,
        lines: script?.lines?.length ?? 0,
        error: r.error,
        createdAt: r.createdAt,
      };
    });
    // The member's own plans: when the next brief comes.
    const mine: StudioBriefPlan[] = [];
    for (const plan of plans) {
      if (!plan.enabled) continue;
      const members = await this.resolveRecipients(orgId, plan.recipients);
      if (members.some((m) => m.userId === actor.userId)) mine.push(plan);
    }
    const next = mine
      .map((p) => briefPlanNextRunAt(p, now, tz))
      .filter((d): d is Date => !!d)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    return {
      date,
      timezone: tz,
      items,
      plans: mine.map((p) => ({ id: p.id, name: p.name, time: p.time })),
      nextRunAt: next ? next.toISOString() : null,
    };
  }

  /** One pass of the runner over every org with brief plans. A second call while one runs is a no-op. */
  async tick(now: Date = new Date()): Promise<number> {
    if (this.ticking) return 0;
    this.ticking = true;
    let made = 0;
    try {
      const orgs = await this.db
        .select({ id: organizations.id, settings: organizations.settings })
        .from(organizations)
        .where(
          sql`jsonb_typeof(${organizations.settings}->'videoStudio'->'briefPlans') = 'array' and jsonb_array_length(${organizations.settings}->'videoStudio'->'briefPlans') > 0`,
        );
      for (const org of orgs) {
        try {
          made += await this.runOrg(
            org.id,
            (org.settings ?? {}) as Record<string, unknown>,
            now,
          );
        } catch (err) {
          this.logger.warn(
            `Studio morning briefs of org ${org.id} failed: ${(err as Error)?.message || err}`,
          );
        }
      }
      if (made) this.logger.log(`Studio morning briefs: made ${made} drafts`);
      return made;
    } catch (err) {
      this.logger.warn(
        `Studio morning briefs pass failed: ${(err as Error)?.message || err}`,
      );
      return made;
    } finally {
      this.ticking = false;
    }
  }

  /** Every due plan of one org; one plan or member failing never stops the others. */
  private async runOrg(
    orgId: string,
    settings: Record<string, unknown>,
    now: Date,
  ): Promise<number> {
    if (!videoStudioEnabled(settings)) return 0;
    const studio = (settings.videoStudio ?? {}) as Record<string, unknown>;
    const tz = resolveOrgTimezone(settings);
    let made = 0;
    for (const plan of readBriefPlans(studio.briefPlans)) {
      const date = briefPlanDueDate(plan, now, tz);
      if (!date) continue;
      try {
        const members = await this.resolveRecipients(orgId, plan.recipients);
        if (!members.length) continue;
        const candidates = await this.candidates(orgId, plan);
        for (const [i, member] of members.entries()) {
          const r = await this.makeFor(orgId, settings, plan, member, date, {
            manual: false,
            candidates,
            seedOffset: i,
          }).catch((err) => this.failed(plan, member, err));
          made += r.made;
        }
      } catch (err) {
        this.logger.warn(
          `Studio brief plan ${plan.id} (org ${orgId}) failed: ${(err as Error)?.message || err}`,
        );
      }
    }
    return made;
  }

  /**
   * The missing drafts of one plan for one member on `date`. The scheduled run also counts drafts
   * the member deleted (a deleted draft is not made again); "Run now" counts only live ones.
   */
  private async makeFor(
    orgId: string,
    settings: Record<string, unknown>,
    plan: StudioBriefPlan,
    member: BriefPlanMember,
    date: string,
    opts: { manual: boolean; candidates: BriefSubject[]; seedOffset: number },
  ): Promise<BriefRunResult> {
    const result: BriefRunResult = {
      userId: member.userId,
      made: 0,
      projectIds: [],
    };
    const lockKey = `studio:brief:${plan.id}:${member.userId}:${date}`;
    if (this.busy.has(lockKey)) {
      return { ...result, note: 'These scripts are being written already.' };
    }
    this.busy.add(lockKey);
    let locked = true;
    try {
      if (this.redis) {
        locked = await this.redis
          .setIfNotExists(lockKey, '1', LOCK_SECONDS)
          .catch(() => true);
        if (!locked) {
          return {
            ...result,
            note: 'These scripts are being written already.',
          };
        }
      }
      const [{ n }] = await this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(studioProjects)
        .where(
          and(
            eq(studioProjects.organizationId, orgId),
            eq(studioProjects.createdBy, member.userId),
            sql`${studioProjects.source}->'daily'->>'planId' = ${plan.id}`,
            sql`${studioProjects.source}->'daily'->>'date' = ${date}`,
            opts.manual ? isNull(studioProjects.deletedAt) : undefined,
          ),
        );
      const missing = plan.count - Number(n || 0);
      if (missing <= 0) {
        return { ...result, note: "Today's scripts of this plan are ready." };
      }
      const recentRows = await this.db
        .select({
          subject: sql<string | null>`${studioProjects.source}->>'subject'`,
        })
        .from(studioProjects)
        .where(
          and(
            eq(studioProjects.organizationId, orgId),
            eq(studioProjects.createdBy, member.userId),
            gte(
              studioProjects.createdAt,
              new Date(Date.now() - BRIEF_RECENT_DAYS * DAY_MS),
            ),
            sql`${studioProjects.source} ? 'daily'`,
          ),
        )
        .orderBy(desc(studioProjects.createdAt))
        .limit(200);
      const recent = recentRows
        .map((r) => r.subject)
        .filter((s): s is string => !!s);
      const subjects = pickBriefSubjects(
        opts.candidates,
        recent,
        missing,
        briefDaySeed(date) + opts.seedOffset,
      );
      const studio = resolveSettings(settings.videoStudio);
      const actor: StudioActor = { userId: member.userId, role: member.role };
      for (const [i, subject] of subjects.entries()) {
        const source = briefSubjectSource(subject, plan, date);
        const project = await this.studio.createProject(
          orgId,
          actor,
          {
            title: subject.title || undefined,
            aspect: plan.aspect,
            preset: briefPlanModeFor(
              plan.mode,
              plan.count - missing + i,
              studio.faceless.enabled,
            ),
            language: plan.language,
            source,
          },
          { daily: source.daily!, subject: subject.key },
        );
        result.made++;
        result.projectIds.push(project.id);
        try {
          await this.studio.generateScript(orgId, actor, project.id);
        } catch (err) {
          // The draft stays: the person can press "Write script" once the AI is back.
          const message = this.messageOf(err);
          await this.studio
            .setState(orgId, project.id, {
              error: `The morning script was not written: ${message}`.slice(
                0,
                500,
              ),
            })
            .catch(() => null);
          result.note = message;
          // Budget or AI settings: the next scripts would fail the same way.
          if (
            !(err instanceof HttpException) ||
            [402, 403, 429, 503].includes(err.getStatus())
          )
            break;
        }
      }
      if (result.made && plan.notify) {
        await this.notifications
          .createNotification(
            orgId,
            member.userId,
            'Your morning video scripts are ready',
            `${result.made} new video ${result.made === 1 ? 'script' : 'scripts'} from "${plan.name}" ${result.made === 1 ? 'is' : 'are'} waiting in the Video Studio for you to check.`,
            'workflow_alert',
            {
              event: 'studio_morning_brief',
              planId: plan.id,
              link: MORNING_BRIEF_LINK,
            },
          )
          .catch((err) =>
            this.logger.warn(
              `Studio morning brief notification failed: ${(err as Error).message}`,
            ),
          );
      }
      return result;
    } finally {
      this.busy.delete(lockKey);
      if (this.redis && locked)
        await this.redis.del(lockKey).catch(() => undefined);
    }
  }

  private failed(
    plan: StudioBriefPlan,
    member: BriefPlanMember,
    err: unknown,
  ): BriefRunResult {
    this.logger.warn(
      `Studio brief plan ${plan.id} for member ${member.userId} failed: ${(err as Error)?.message || err}`,
    );
    return {
      userId: member.userId,
      made: 0,
      projectIds: [],
      note: this.messageOf(err),
    };
  }

  private messageOf(err: unknown): string {
    if (err instanceof HttpException) {
      const body = err.getResponse();
      if (typeof body === 'string') return body;
      const msg = (body as { message?: unknown })?.message;
      const first: unknown = Array.isArray(msg) ? msg[0] : msg;
      return typeof first === 'string' && first ? first : err.message;
    }
    return 'Something went wrong while writing the script.';
  }

  // ================================================================ subjects

  /** What a plan's scripts may be about, by its focus (empty focus = everything). */
  async candidates(
    orgId: string,
    plan: StudioBriefPlan,
  ): Promise<BriefSubject[]> {
    const f = plan.focus;
    const all =
      !f.productIds.length &&
      !f.categoryIds.length &&
      !f.offerIds.length &&
      !f.useIdeas &&
      !f.useNewStock;
    const out: BriefSubject[] = [];
    const live = and(
      eq(products.organizationId, orgId),
      eq(products.isActive, true),
      isNull(products.deletedAt),
    );
    const withPhotosFirst = sql`case when jsonb_array_length(coalesce(${products.images}, '[]'::jsonb)) > 0 then 0 else 1 end`;
    const addProducts = (rows: Array<{ id: string; name: string }>) => {
      for (const p of rows) {
        out.push({
          key: briefSubjectKey('product', p.id),
          kind: 'product',
          title: p.name,
          productId: p.id,
        });
      }
    };
    const pick = { id: products.id, name: products.name };
    if (f.productIds.length) {
      addProducts(
        await this.db
          .select(pick)
          .from(products)
          .where(and(live, inArray(products.id, f.productIds)))
          .limit(MAX_CANDIDATES),
      );
    }
    if (f.categoryIds.length) {
      addProducts(
        await this.db
          .select(pick)
          .from(products)
          .where(and(live, inArray(products.categoryId, f.categoryIds)))
          .orderBy(withPhotosFirst, desc(products.updatedAt))
          .limit(MAX_CANDIDATES),
      );
    }
    if (f.useNewStock || all) {
      addProducts(
        await this.db
          .select(pick)
          .from(products)
          .where(
            and(
              live,
              f.useNewStock
                ? gte(
                    products.createdAt,
                    new Date(Date.now() - BRIEF_NEW_STOCK_DAYS * DAY_MS),
                  )
                : undefined,
            ),
          )
          .orderBy(withPhotosFirst, desc(products.updatedAt))
          .limit(MAX_CANDIDATES),
      );
    }
    if ((f.offerIds.length || all) && this.offers) {
      const offers = await this.offers.liveOffers(orgId).catch(() => []);
      for (const o of offers) {
        if (f.offerIds.length && !f.offerIds.includes(o.id)) continue;
        out.push({
          key: briefSubjectKey('offer', o.id),
          kind: 'offer',
          title: o.title,
          offerId: o.id,
        });
      }
    }
    if ((f.useIdeas || all) && this.ideas) {
      const view = await this.ideas.latest(orgId).catch(() => null);
      for (const t of view?.topics ?? []) {
        const title = String(t?.title ?? '').trim();
        if (!title) continue;
        out.push({
          key: briefSubjectKey('idea', title),
          kind: 'idea',
          title: title.slice(0, 200),
          postIdeaId: title.slice(0, 120),
        });
      }
    }
    return out;
  }

  // ================================================================ recipients

  /** Active (not blocked) members the plan reaches: its members, its teams' people, its groups' doers. */
  async resolveRecipients(
    orgId: string,
    r: StudioBriefPlanRecipients,
  ): Promise<BriefPlanMember[]> {
    const ids = new Set(r.userIds);
    if (r.teamIds.length) {
      const teams = await this.db
        .select({
          members: workTeams.memberUserIds,
          lead: workTeams.leadUserId,
        })
        .from(workTeams)
        .where(
          and(
            eq(workTeams.organizationId, orgId),
            inArray(workTeams.id, r.teamIds),
            isNull(workTeams.deletedAt),
          ),
        );
      for (const t of teams) {
        for (const id of Array.isArray(t.members) ? t.members : []) {
          if (isBriefUuid(id)) ids.add(id.toLowerCase());
        }
        if (t.lead) ids.add(t.lead);
      }
    }
    if (r.workGroupIds.length) {
      for (const id of await this.workGroupPeople(orgId, r.workGroupIds))
        ids.add(id);
    }
    if (!ids.size) return [];
    const rows = await this.db
      .select({
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
        name: users.name,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          inArray(organizationMemberships.userId, [...ids]),
          isNull(organizationMemberships.blockedAt),
        ),
      );
    return rows
      .map((m) => ({
        userId: m.userId,
        role: String(m.role),
        name: m.name ?? null,
      }))
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  }

  /**
   * The people of work groups (and their sub-groups): work groups hold work, not people, so they
   * are the assignees of the steps of the groups' chains and the doers of their checklists.
   */
  private async workGroupPeople(
    orgId: string,
    groupIds: string[],
  ): Promise<string[]> {
    const groups = await this.db
      .select({ id: workGroups.id, parentId: workGroups.parentId })
      .from(workGroups)
      .where(
        and(eq(workGroups.organizationId, orgId), isNull(workGroups.deletedAt)),
      );
    const wanted = new Set(
      groupIds.filter((id) => groups.some((g) => g.id === id)),
    );
    for (let grew = true; grew;) {
      grew = false;
      for (const g of groups) {
        if (g.parentId && wanted.has(g.parentId) && !wanted.has(g.id)) {
          wanted.add(g.id);
          grew = true;
        }
      }
    }
    if (!wanted.size) return [];
    const list = sql`array[${sql.join(
      [...wanted].map((id) => sql`${id}`),
      sql`, `,
    )}]::text[]`;
    const steps = await this.db
      .select({ ids: processSteps.assigneeUserIds })
      .from(processSteps)
      .innerJoin(
        processTemplates,
        eq(processTemplates.id, processSteps.templateId),
      )
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          eq(processTemplates.active, true),
          isNull(processTemplates.deletedAt),
          sql`${processTemplates.groupIds} ?| ${list}`,
        ),
      );
    const checklists = await this.db
      .select({ id: checklistTemplates.doerUserId })
      .from(checklistTemplates)
      .where(
        and(
          eq(checklistTemplates.organizationId, orgId),
          eq(checklistTemplates.active, true),
          isNull(checklistTemplates.deletedAt),
          sql`${checklistTemplates.groupIds} ?| ${list}`,
        ),
      );
    const out = new Set<string>();
    for (const s of steps) {
      for (const id of Array.isArray(s.ids) ? (s.ids as unknown[]) : []) {
        if (isBriefUuid(id)) out.add(id.toLowerCase());
      }
    }
    for (const c of checklists) if (c.id) out.add(c.id);
    return [...out];
  }

  /** Every member, team and work group of a plan must be in this org. */
  private async checkRecipients(orgId: string, r: StudioBriefPlanRecipients) {
    if (r.userIds.length) {
      const rows = await this.db
        .select({ id: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, orgId),
            inArray(organizationMemberships.userId, r.userIds),
          ),
        );
      if (rows.length !== r.userIds.length)
        throw new BadRequestException(
          'recipients.userIds has someone who is not a member of this organization.',
        );
    }
    if (r.teamIds.length) {
      const rows = await this.db
        .select({ id: workTeams.id })
        .from(workTeams)
        .where(
          and(
            eq(workTeams.organizationId, orgId),
            inArray(workTeams.id, r.teamIds),
            isNull(workTeams.deletedAt),
          ),
        );
      if (rows.length !== r.teamIds.length)
        throw new BadRequestException(
          'recipients.teamIds has a team that is not in this organization (see list_teams).',
        );
    }
    if (r.workGroupIds.length) {
      const rows = await this.db
        .select({ id: workGroups.id })
        .from(workGroups)
        .where(
          and(
            eq(workGroups.organizationId, orgId),
            inArray(workGroups.id, r.workGroupIds),
            isNull(workGroups.deletedAt),
          ),
        );
      if (rows.length !== r.workGroupIds.length)
        throw new BadRequestException(
          'recipients.workGroupIds has a work group that is not in this organization (see list_work_groups).',
        );
    }
  }

  // ================================================================ helpers

  private async org(orgId: string) {
    const settings = await this.studio.assertEnabled(orgId);
    const studio = (settings.videoStudio ?? {}) as Record<string, unknown>;
    return {
      settings,
      plans: readBriefPlans(studio.briefPlans),
      tz: resolveOrgTimezone(settings),
    };
  }

  private find(plans: StudioBriefPlan[], planId: string): StudioBriefPlan {
    const plan = isBriefUuid(planId)
      ? plans.find((p) => p.id === planId.toLowerCase())
      : undefined;
    if (!plan) throw new NotFoundException('Brief plan not found');
    return plan;
  }

  private checked(input: unknown, base: StudioBriefPlan): StudioBriefPlan {
    const v = validateBriefPlanInput(input, base);
    if (v.errors.length) {
      throw new BadRequestException({
        message: v.errors[0],
        errors: v.errors,
      });
    }
    return v.plan;
  }

  private assertCanManage(plan: StudioBriefPlan, actor: StudioActor) {
    if (!canManageBriefPlan(plan, actor)) {
      throw new ForbiddenException(
        'You can manage only your own morning brief (you as its only member). An owner or admin sets up briefs for other members, teams and work groups.',
      );
    }
  }

  private planView(
    plan: StudioBriefPlan,
    members: BriefPlanMember[],
    actor: StudioActor,
    now: Date,
    tz: string,
  ) {
    return {
      ...plan,
      members: members.map((m) => ({ userId: m.userId, name: m.name })),
      canEdit: canManageBriefPlan(plan, actor),
      nextRunAt: briefPlanNextRunAt(plan, now, tz)?.toISOString() ?? null,
    };
  }

  /** Re-reads the plans inside the write so two saves at once never drop each other's change. */
  private async save(
    orgId: string,
    change: (plans: StudioBriefPlan[]) => StudioBriefPlan[],
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [org] = await tx
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .for('update');
      const studio = {
        ...(((org?.settings ?? {}) as Record<string, unknown>).videoStudio ??
          {}),
      } as Record<string, unknown>;
      studio.briefPlans = change(readBriefPlans(studio.briefPlans));
      await tx
        .update(organizations)
        .set({
          settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{videoStudio}', ${JSON.stringify(studio)}::jsonb, true)`,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, orgId));
    });
  }
}
