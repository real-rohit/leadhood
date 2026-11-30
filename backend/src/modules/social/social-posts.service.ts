import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  lt,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  socialAccounts,
  socialPosts,
  socialPostTargets,
  type SocialChannel,
  type SocialPlacement,
  type SocialPostMedia,
  type SocialPostStatus,
} from '../../core/database/schema/social.js';
import { instagramInstances } from '../../core/database/schema/instagram.js';
import { messengerInstances } from '../../core/database/schema/messenger.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { opsForms } from '../../core/database/schema/operations.js';
import { whatsappTemplates } from '../../core/database/schema/whatsapp_templates.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { MarketingLinksService } from './growth/marketing-links.service.js';
import {
  MarketingOffersService,
  isLiveAt,
} from './growth/marketing-offers.service.js';
import { waDigits, withTrackedLink } from './growth/marketing-link.util.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  CreateSocialPostDto,
  ListSocialPostsQueryDto,
  SocialPostTargetDto,
  UpdateSocialPostDto,
  UpdateSocialSettingsDto,
} from './dto/social-post.dto.js';
import { SocialInstagramJpegService } from './social-instagram-jpeg.service.js';
import {
  SocialPublisherService,
  SocialPublishError,
  type PublishResult,
  type InstagramProductTag,
} from './social-publisher.service.js';
import {
  SOCIAL_DAILY_CAP_PER_ACCOUNT,
  SOCIAL_MAX_ATTEMPTS,
  SOCIAL_STALE_PUBLISHING_MS,
  isEditableStatus,
  isJpegMedia,
  isPermanentPublishError,
  isSocialApprover,
  nextRetryAt,
  publishErrorHint,
  rollupPostStatus,
  validatePlacement,
  validatePostForChannels,
} from './social.util.js';
import { SocialAccountsService } from './accounts/social-accounts.service.js';
import {
  SocialOAuthPublisherService,
  type OAuthPublishProgress,
} from './accounts/oauth-publisher.service.js';

export interface SocialActor {
  userId: string | null;
  role: string;
}

export interface SocialSettings {
  /** Posts by members who aren't owner/admin wait for an owner/admin to approve them. */
  requireApproval: boolean;
  /** Add a tracked "chat on WhatsApp" link to every published post (G1 growth loop). */
  trackedLinks: boolean;
  /** Number tracked links open; empty = the website's or the connected WhatsApp number. */
  whatsappNumber: string | null;
  /** Operations forms whose submissions (with photos) become draft posts (G2.3). */
  opsDraftForms: string[];
  /** After a won deal, ask the customer for a photo and a few words (G2.4). Off by default. */
  reviewRequests: ReviewRequestSettings;
  /** Monday-morning WhatsApp + bell report to owners/admins: posts, Status, comments, enquiries. On by default. */
  weeklyReport: boolean;
}

export interface ReviewRequestSettings {
  enabled: boolean;
  /** Days after the deal is won. */
  delayDays: number;
  /** Sent inside WhatsApp's 24h window. {first_name}, {business} and {product} are filled in. */
  message: string;
  /** Approved template used when the window has closed; none = those customers are skipped. */
  templateId: string | null;
}

export const DEFAULT_REVIEW_MESSAGE =
  'Hi {first_name}, thank you for choosing {business}! Could you send us a photo of your {product} and a few words about how you like it? If you are happy for us to share it on our page, just add "yes, share".';

export function reviewRequestSettings(
  raw: Partial<ReviewRequestSettings> | undefined,
): ReviewRequestSettings {
  const delay = Math.round(Number(raw?.delayDays));
  return {
    enabled: raw?.enabled === true,
    delayDays: delay >= 1 && delay <= 30 ? delay : 3,
    message: raw?.message?.trim() || DEFAULT_REVIEW_MESSAGE,
    templateId: raw?.templateId || null,
  };
}

export interface SocialChannelAccount {
  channel: SocialChannel;
  instanceId: string;
  name: string;
  handle: string | null;
  status: string;
  connected: boolean;
}

type PostRow = Omit<typeof socialPosts.$inferSelect, 'embedding'>;

/** Feed, Story or Reel (metadata.placement; anything else = feed). */
function placementOf(post: {
  metadata?: Record<string, unknown> | null;
}): SocialPlacement {
  const p = post.metadata?.placement;
  return p === 'story' || p === 'reel' ? p : 'feed';
}

/** First comment to add after publishing (metadata.firstComment). */
function firstCommentOf(post: {
  metadata?: Record<string, unknown> | null;
}): string {
  const t = post.metadata?.firstComment;
  return typeof t === 'string' ? t.trim() : '';
}

/** Instagram shop products tagged on the post (metadata.productTags). */
function productTagsOf(post: {
  metadata?: Record<string, unknown> | null;
}): InstagramProductTag[] {
  const raw = post.metadata?.productTags;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (t): t is Record<string, unknown> => Boolean(t) && typeof t === 'object',
    )
    .filter((t) => typeof t.productId === 'string' && t.productId)
    .map((t) => ({
      productId: String(t.productId),
      ...(typeof t.x === 'number' ? { x: t.x } : {}),
      ...(typeof t.y === 'number' ? { y: t.y } : {}),
    }));
}

/** The post options kept on social_posts.metadata; only the fields the request names. */
export function postOptionsMetadata(dto: {
  trackedLink?: boolean;
  placement?: 'feed' | 'story' | 'reel';
  firstComment?: string | null;
  productTags?: { productId: string; name?: string; x?: number; y?: number }[];
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (dto.trackedLink !== undefined) out.trackedLink = dto.trackedLink;
  if (dto.placement !== undefined) out.placement = dto.placement;
  if (dto.firstComment !== undefined)
    out.firstComment = (dto.firstComment || '').trim();
  if (dto.productTags !== undefined) {
    out.productTags = dto.productTags.slice(0, 5).map((t) => ({
      productId: String(t.productId),
      ...(t.name ? { name: String(t.name).slice(0, 255) } : {}),
      ...(typeof t.x === 'number' ? { x: t.x } : {}),
      ...(typeof t.y === 'number' ? { y: t.y } : {}),
    }));
  }
  return out;
}

/** Every post column except the embedding (3072 floats nobody on the client needs). */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
/** A just-picked time may be this far behind the clock (a slow form) and still mean "now". */
const PAST_SCHEDULE_GRACE_MS = 5 * 60_000;

const { embedding: _embedding, ...POST_COLUMNS } = getTableColumns(socialPosts);
type TargetRow = typeof socialPostTargets.$inferSelect;

const TARGET_PUBLIC_COLUMNS = {
  id: socialPostTargets.id,
  postId: socialPostTargets.postId,
  channel: socialPostTargets.channel,
  instanceId: socialPostTargets.instanceId,
  captionOverride: socialPostTargets.captionOverride,
  status: socialPostTargets.status,
  externalId: socialPostTargets.externalId,
  permalink: socialPostTargets.permalink,
  error: socialPostTargets.error,
  attempts: socialPostTargets.attempts,
  publishedAt: socialPostTargets.publishedAt,
  /** The post is live but its first comment was refused (shown next to the post). */
  firstCommentError: sql<
    string | null
  >`${socialPostTargets.metadata}->>'firstCommentError'`,
};

@Injectable()
export class SocialPostsService {
  private readonly logger = new Logger(SocialPostsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly publisher: SocialPublisherService,
    private readonly notifications: NotificationsService,
    private readonly accounts: SocialAccountsService,
    private readonly oauthPublisher: SocialOAuthPublisherService,
    @Optional() private readonly marketingLinks?: MarketingLinksService,
    @Optional() private readonly offers?: MarketingOffersService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
    @Optional() private readonly igJpeg?: SocialInstagramJpegService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- settings / channels

  async getSettings(organizationId: string): Promise<SocialSettings> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const social = (org?.settings?.social || {}) as Partial<SocialSettings>;
    return {
      requireApproval: social.requireApproval !== false,
      trackedLinks: social.trackedLinks !== false,
      whatsappNumber: social.whatsappNumber?.trim() || null,
      opsDraftForms: Array.isArray(social.opsDraftForms)
        ? social.opsDraftForms
        : [],
      reviewRequests: reviewRequestSettings(social.reviewRequests),
      weeklyReport: social.weeklyReport !== false,
    };
  }

  async updateSettings(
    organizationId: string,
    actor: SocialActor,
    dto: UpdateSocialSettingsDto,
  ): Promise<SocialSettings> {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can change social settings',
      );
    }
    const next = { ...(await this.getSettings(organizationId)) };
    if (dto.requireApproval !== undefined)
      next.requireApproval = dto.requireApproval;
    if (dto.trackedLinks !== undefined) next.trackedLinks = dto.trackedLinks;
    if (dto.weeklyReport !== undefined) next.weeklyReport = dto.weeklyReport;
    if (dto.opsDraftForms !== undefined) {
      const ids = [...new Set(dto.opsDraftForms)];
      const owned = ids.length
        ? await this.db
            .select({ id: opsForms.id })
            .from(opsForms)
            .where(
              and(
                eq(opsForms.organizationId, organizationId),
                inArray(opsForms.id, ids),
              ),
            )
        : [];
      if (owned.length !== ids.length) {
        throw new BadRequestException('Unknown operations form');
      }
      next.opsDraftForms = ids;
    }
    if (dto.reviewRequests !== undefined) {
      // Validated DTOs carry undefined for fields that weren't sent: keep the saved ones.
      const sent = Object.fromEntries(
        Object.entries(dto.reviewRequests).filter(([, v]) => v !== undefined),
      ) as Partial<ReviewRequestSettings>;
      const merged = reviewRequestSettings({ ...next.reviewRequests, ...sent });
      if (merged.templateId) {
        const [template] = await this.db
          .select({ status: whatsappTemplates.status })
          .from(whatsappTemplates)
          .where(
            and(
              eq(whatsappTemplates.organizationId, organizationId),
              eq(whatsappTemplates.id, merged.templateId),
            ),
          );
        if (template?.status !== 'APPROVED') {
          throw new BadRequestException(
            'Pick an approved WhatsApp template for customers whose chat window has closed',
          );
        }
      }
      next.reviewRequests = merged;
    }
    if (dto.whatsappNumber !== undefined) {
      const raw = (dto.whatsappNumber || '').trim();
      if (raw && !waDigits(raw)) {
        throw new BadRequestException(
          'Enter the WhatsApp number with country code, e.g. 91 98765 43210',
        );
      }
      next.whatsappNumber = raw || null;
    }
    await this.db
      .update(organizations)
      .set({
        // Merge into the saved object: keys this page doesn't manage (competitors…) stay.
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{social}', coalesce(${organizations.settings}->'social', '{}'::jsonb) || ${JSON.stringify(next)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    return next;
  }

  /**
   * Facebook Pages (Messenger connections), Instagram accounts, and LinkedIn profiles/pages
   * and YouTube channels (social_accounts) the org can post to.
   */
  async listChannels(organizationId: string): Promise<SocialChannelAccount[]> {
    const [ig, fb, oauth] = await Promise.all([
      this.db
        .select({
          id: instagramInstances.id,
          name: instagramInstances.name,
          status: instagramInstances.status,
          metadata: instagramInstances.metadata,
          hasToken: sql<boolean>`${instagramInstances.pageAccessToken} IS NOT NULL`,
        })
        .from(instagramInstances)
        .where(eq(instagramInstances.organizationId, organizationId)),
      this.db
        .select({
          id: messengerInstances.id,
          name: messengerInstances.name,
          status: messengerInstances.status,
          pageId: messengerInstances.pageId,
          hasToken: sql<boolean>`${messengerInstances.pageAccessToken} IS NOT NULL`,
        })
        .from(messengerInstances)
        .where(eq(messengerInstances.organizationId, organizationId)),
      this.db
        .select({
          id: socialAccounts.id,
          provider: socialAccounts.provider,
          name: socialAccounts.name,
          handle: socialAccounts.handle,
          status: socialAccounts.status,
        })
        .from(socialAccounts)
        .where(
          and(
            eq(socialAccounts.organizationId, organizationId),
            inArray(socialAccounts.status, ['connected', 'expired']),
          ),
        ),
    ]);
    return [
      ...fb.map((row) => ({
        channel: 'facebook' as const,
        instanceId: row.id,
        name: row.name,
        handle: row.pageId,
        status: row.status,
        connected: row.status === 'CONNECTED' && Boolean(row.hasToken),
      })),
      ...ig.map((row) => ({
        channel: 'instagram' as const,
        instanceId: row.id,
        name: row.name,
        handle: (row.metadata?.igUsername as string | undefined) ?? null,
        status: row.status,
        connected: row.status === 'CONNECTED' && Boolean(row.hasToken),
      })),
      ...oauth.map((row) => ({
        channel: row.provider,
        instanceId: row.id,
        name: row.name,
        handle: row.handle,
        status: row.status,
        connected: row.status === 'connected',
      })),
    ];
  }

  // ---------------------------------------------------------------- reads

  async list(organizationId: string, query: ListSocialPostsQueryDto) {
    const conditions = [eq(socialPosts.organizationId, organizationId)];
    if (query.status) {
      const statuses = query.status
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (statuses.length)
        conditions.push(
          inArray(socialPosts.status, statuses as SocialPostStatus[]),
        );
    }
    // Calendar ranges match on the scheduled time, or published time once live.
    const when = sql`coalesce(${socialPosts.publishedAt}, ${socialPosts.scheduledAt}, ${socialPosts.createdAt})`;
    // Raw sql: postgres-js can't bind a Date here, so pass ISO text and cast.
    if (query.from) {
      conditions.push(
        sql`${when} >= ${new Date(query.from).toISOString()}::timestamptz`,
      );
    }
    if (query.to) {
      conditions.push(
        sql`${when} <= ${new Date(query.to).toISOString()}::timestamptz`,
      );
    }

    const posts = await this.db
      .select(POST_COLUMNS)
      .from(socialPosts)
      .where(and(...conditions))
      .orderBy(desc(when))
      .limit(query.limit ?? 500);
    return this.withTargets(posts);
  }

  async get(organizationId: string, id: string) {
    const post = await this.findPost(organizationId, id);
    const [withTargets] = await this.withTargets([post]);
    return withTargets;
  }

  private async findPost(organizationId: string, id: string): Promise<PostRow> {
    const [post] = await this.db
      .select(POST_COLUMNS)
      .from(socialPosts)
      .where(
        and(
          eq(socialPosts.organizationId, organizationId),
          eq(socialPosts.id, id),
        ),
      );
    if (!post) throw new NotFoundException('Post not found');
    return post;
  }

  private async withTargets(posts: PostRow[]) {
    if (!posts.length) return [];
    const targets = await this.db
      .select(TARGET_PUBLIC_COLUMNS)
      .from(socialPostTargets)
      .where(
        inArray(
          socialPostTargets.postId,
          posts.map((p) => p.id),
        ),
      )
      .orderBy(asc(socialPostTargets.createdAt));
    return posts.map((post) => ({
      ...post,
      targets: targets.filter((t) => t.postId === post.id),
    }));
  }

  // ---------------------------------------------------------------- writes

  async create(
    organizationId: string,
    actor: SocialActor,
    dto: CreateSocialPostDto,
  ) {
    const media = await this.resolveMedia(organizationId, dto.media);
    const targets = await this.resolveTargets(organizationId, dto.targets);
    const placement: SocialPlacement = dto.placement ?? 'feed';
    await this.assertPlacement(placement, media, targets, true);
    const id = await this.db.transaction(async (tx) => {
      const [post] = await tx
        .insert(socialPosts)
        .values({
          organizationId,
          caption: (dto.caption || '').trim(),
          media,
          scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
          createdBy: actor.userId,
          metadata: postOptionsMetadata({
            ...dto,
            // "tracked link on" is the default and is not stored.
            trackedLink: dto.trackedLink === false ? false : undefined,
          }),
        })
        .returning({ id: socialPosts.id });
      if (targets.length) {
        await tx
          .insert(socialPostTargets)
          .values(
            targets.map((t) => ({ ...t, organizationId, postId: post.id })),
          );
      }
      return post.id;
    });
    this.eventEmitter?.emit('social.post.updated', {
      organizationId,
      postId: id,
      action: 'created',
    });
    return this.get(organizationId, id);
  }

  /**
   * Editing a post that was waiting (for approval or its time) puts it back to draft, so a
   * changed post is always submitted — and, where required, approved — again.
   */
  async update(organizationId: string, id: string, dto: UpdateSocialPostDto) {
    const post = await this.findPost(organizationId, id);
    this.assertEditable(post);
    const media = dto.media
      ? await this.resolveMedia(organizationId, dto.media)
      : undefined;
    const targets = dto.targets
      ? await this.resolveTargets(organizationId, dto.targets)
      : undefined;
    // A Reel or Story is checked again whenever its placement, file or accounts change.
    const placement = dto.placement ?? placementOf(post);
    if (
      placement !== 'feed' &&
      (dto.placement !== undefined || media || targets)
    ) {
      await this.assertPlacement(
        placement,
        media ?? post.media,
        targets ?? (await this.targetChannels(id)),
        true,
      );
    }
    await this.db.transaction(async (tx) => {
      await tx
        .update(socialPosts)
        .set({
          ...(dto.caption !== undefined ? { caption: dto.caption.trim() } : {}),
          ...(media ? { media } : {}),
          ...(Object.keys(postOptionsMetadata(dto)).length
            ? {
                metadata: sql`coalesce(${socialPosts.metadata}, '{}'::jsonb) || ${JSON.stringify(postOptionsMetadata(dto))}::jsonb`,
              }
            : {}),
          ...(dto.scheduledAt !== undefined
            ? {
                scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
              }
            : {}),
          status: 'draft',
          approvedBy: null,
          approvedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(socialPosts.id, id));
      if (targets) {
        await tx
          .delete(socialPostTargets)
          .where(eq(socialPostTargets.postId, id));
        if (targets.length) {
          await tx
            .insert(socialPostTargets)
            .values(targets.map((t) => ({ ...t, organizationId, postId: id })));
        }
      } else {
        // Same accounts, fresh publish state.
        await tx
          .update(socialPostTargets)
          .set({
            status: 'pending',
            error: null,
            attempts: 0,
            metadata: {},
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(socialPostTargets.postId, id),
              sql`${socialPostTargets.status} <> 'published'`,
            ),
          );
      }
    });
    this.eventEmitter?.emit('social.post.updated', {
      organizationId,
      postId: id,
      action: 'updated',
    });
    return this.get(organizationId, id);
  }

  async remove(organizationId: string, id: string) {
    const post = await this.findPost(organizationId, id);
    if (post.status === 'publishing') {
      throw new BadRequestException(
        'This post is being published right now; try again in a minute',
      );
    }
    await this.db.delete(socialPosts).where(eq(socialPosts.id, id));
    return { success: true };
  }

  /**
   * Send a draft on its way: straight to the schedule for owner/admin (or when approval is
   * off), otherwise into the approval queue.
   */
  async submit(
    organizationId: string,
    actor: SocialActor,
    id: string,
    scheduledAt?: string | null,
  ) {
    const post = await this.findPost(organizationId, id);
    if (!['draft', 'failed', 'cancelled'].includes(post.status)) {
      throw new BadRequestException(
        `A ${post.status.replace('_', ' ')} post can't be submitted`,
      );
    }
    await this.assertPublishable(post);

    const when =
      scheduledAt !== undefined
        ? scheduledAt
          ? new Date(scheduledAt)
          : null
        : post.scheduledAt;
    // A time picked just now that has already passed (7:00 meant as 7 PM) is a slip, not
    // "publish now": it used to go out immediately. A stored old time still means "now".
    if (
      scheduledAt &&
      when &&
      !(when.getTime() >= Date.now() - PAST_SCHEDULE_GRACE_MS)
    ) {
      throw new BadRequestException('Pick a time in the future');
    }
    const { requireApproval } = await this.getSettings(organizationId);
    const needsApproval = requireApproval && !isSocialApprover(actor.role);

    if (needsApproval) {
      await this.db
        .update(socialPosts)
        .set({
          status: 'pending_approval',
          scheduledAt: when,
          rejectionReason: null,
          updatedAt: new Date(),
        })
        .where(eq(socialPosts.id, id));
      await this.notifyApprovers(organizationId, id, actor.userId);
    } else {
      await this.schedule(id, when, actor.userId);
    }
    return this.get(organizationId, id);
  }

  async approve(organizationId: string, actor: SocialActor, id: string) {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can approve posts',
      );
    }
    const post = await this.findPost(organizationId, id);
    if (post.status !== 'pending_approval') {
      throw new BadRequestException(
        'Only posts waiting for approval can be approved',
      );
    }
    await this.assertPublishable(post);
    await this.schedule(id, post.scheduledAt, actor.userId);
    return this.get(organizationId, id);
  }

  async reject(
    organizationId: string,
    actor: SocialActor,
    id: string,
    reason?: string,
  ) {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can reject posts',
      );
    }
    const post = await this.findPost(organizationId, id);
    if (post.status !== 'pending_approval') {
      throw new BadRequestException(
        'Only posts waiting for approval can be rejected',
      );
    }
    await this.db
      .update(socialPosts)
      .set({
        status: 'draft',
        rejectionReason: reason?.trim() || 'Changes requested',
        updatedAt: new Date(),
      })
      .where(eq(socialPosts.id, id));
    if (post.createdBy && post.createdBy !== actor.userId) {
      await this.notify(
        organizationId,
        [post.createdBy],
        'Social post sent back',
        reason?.trim() || 'An approver asked for changes to your post.',
        id,
        'social_post_rejected',
      );
    }
    return this.get(organizationId, id);
  }

  /** Take a waiting post off the schedule / out of the approval queue, back to draft. */
  async unschedule(organizationId: string, id: string) {
    const post = await this.findPost(organizationId, id);
    if (!['scheduled', 'pending_approval'].includes(post.status)) {
      throw new BadRequestException(
        'Only scheduled or pending posts can be moved back to draft',
      );
    }
    const [updated] = await this.db
      .update(socialPosts)
      .set({
        status: 'draft',
        approvedBy: null,
        approvedAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(socialPosts.id, id),
          inArray(socialPosts.status, ['scheduled', 'pending_approval']),
        ),
      )
      .returning({ id: socialPosts.id });
    if (!updated)
      throw new BadRequestException('This post just started publishing');
    return this.get(organizationId, id);
  }

  /** Retry the accounts that failed; accounts already posted to are left alone. */
  async retry(organizationId: string, id: string) {
    const post = await this.findPost(organizationId, id);
    if (!['failed', 'partially_published'].includes(post.status)) {
      throw new BadRequestException('Only failed posts can be retried');
    }
    await this.db
      .update(socialPostTargets)
      .set({
        status: 'pending',
        error: null,
        attempts: 0,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(socialPostTargets.postId, id),
          eq(socialPostTargets.status, 'failed'),
        ),
      );
    await this.db
      .update(socialPosts)
      .set({
        status: 'scheduled',
        scheduledAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(socialPosts.id, id));
    return this.get(organizationId, id);
  }

  private async schedule(
    id: string,
    when: Date | null,
    approverId: string | null,
  ) {
    const now = new Date();
    await this.db
      .update(socialPosts)
      .set({
        status: 'scheduled',
        scheduledAt: when && when > now ? when : now,
        approvedBy: approverId,
        approvedAt: now,
        rejectionReason: null,
        updatedAt: now,
      })
      .where(eq(socialPosts.id, id));
  }

  private assertEditable(post: PostRow) {
    if (!isEditableStatus(post.status)) {
      throw new BadRequestException(
        post.status === 'publishing'
          ? 'This post is being published right now'
          : 'Published posts can’t be edited here; edit them on Facebook/Instagram',
      );
    }
  }

  private async assertPublishable(post: PostRow) {
    const targets = await this.db
      .select({
        channel: socialPostTargets.channel,
        captionOverride: socialPostTargets.captionOverride,
      })
      .from(socialPostTargets)
      .where(eq(socialPostTargets.postId, post.id));
    const errors = validatePostForChannels(post.caption, post.media, targets);
    if (errors.length) throw new BadRequestException(errors.join(' '));
    await this.assertPlacement(placementOf(post), post.media, targets, false);
  }

  private async targetChannels(
    postId: string,
  ): Promise<{ channel: SocialChannel }[]> {
    return this.db
      .select({ channel: socialPostTargets.channel })
      .from(socialPostTargets)
      .where(eq(socialPostTargets.postId, postId));
  }

  /**
   * Meta's Reel / Story rules for a post a person made (validatePlacement has them). `draft`
   * lets a post be saved before its video is picked; submitting checks everything.
   */
  private async assertPlacement(
    placement: SocialPlacement,
    media: SocialPostMedia[],
    targets: { channel: SocialChannel }[],
    draft: boolean,
  ): Promise<void> {
    if (placement === 'feed') return;
    const materialId =
      media.length === 1 ? media[0].marketingMaterialId : undefined;
    const [facts] = materialId
      ? await this.db
          .select({
            fileSize: marketingMaterials.fileSize,
            tags: marketingMaterials.tags,
            seconds: sql<
              number | null
            >`(select max(v.duration_seconds)::float from marketing_videos v where v.material_id = ${sql.raw('"marketing_materials"."id"')})`,
          })
          .from(marketingMaterials)
          .where(eq(marketingMaterials.id, materialId))
          .limit(1)
      : [];
    const errors = validatePlacement(placement, media, targets, facts, {
      draft,
    });
    if (errors.length) throw new BadRequestException(errors.join(' '));
  }

  /**
   * A Story or Reel created by an automation the owner set up (the WhatsApp Status plan's
   * "also post to" switches): goes straight to scheduled, no approval step. Accounts that
   * can't take this media are left out (e.g. Instagram with a PNG photo); returns null when
   * nothing is left. Always one photo/video from the marketing library.
   */
  async createAutoPost(
    organizationId: string,
    input: {
      placement: 'story' | 'reel';
      marketingMaterialId: string;
      caption: string;
      targets: { channel: 'facebook' | 'instagram'; instanceId: string }[];
      origin: Record<string, unknown>;
    },
  ): Promise<{ postId: string; targets: number } | null> {
    const media = await this.resolveMedia(organizationId, [
      { marketingMaterialId: input.marketingMaterialId },
    ]);
    const item = media[0];
    if (!item) return null;
    if (input.placement === 'reel' && item.mediaType !== 'video') return null;
    // Meta's Story/Reel limits we can check up front (anything else fails once in the Posts list).
    const [facts] = await this.db
      .select({
        fileSize: marketingMaterials.fileSize,
        tags: marketingMaterials.tags,
        seconds: sql<
          number | null
        >`(select max(v.duration_seconds)::float from marketing_videos v where v.material_id = ${sql.raw('"marketing_materials"."id"')})`,
      })
      .from(marketingMaterials)
      .where(eq(marketingMaterials.id, input.marketingMaterialId))
      .limit(1);
    if (item.mediaType === 'image' && (facts?.fileSize ?? 0) > 8 * 1024 * 1024)
      return null;
    if (item.mediaType === 'video') {
      const secs = facts?.seconds ?? null;
      if (input.placement === 'story' && secs != null && secs > 60) return null;
      if (input.placement === 'reel') {
        // Reels must be vertical and 3–90 s: only videos we know are 9:16.
        if (!(facts?.tags ?? []).includes('9:16')) return null;
        if (secs != null && (secs < 3 || secs > 90)) return null;
      }
    }
    const channels = await this.listChannels(organizationId);
    const targets = input.targets.filter((t) => {
      const known = channels.find(
        (c) =>
          c.channel === t.channel &&
          c.instanceId === t.instanceId &&
          c.connected,
      );
      if (!known) return false;
      // Non-JPEG photos are converted for Instagram on publish (SocialInstagramJpegService).
      if (t.channel === 'instagram' && item.mediaType === 'image' && !isJpegMedia(item) && !this.igJpeg)
        return false;
      return true;
    });
    if (!targets.length) return null;
    const caption = (input.caption || '').trim().slice(0, 2000);
    const id = await this.db.transaction(async (tx) => {
      const [post] = await tx
        .insert(socialPosts)
        .values({
          organizationId,
          status: 'scheduled',
          caption,
          media,
          scheduledAt: new Date(),
          approvedAt: new Date(),
          metadata: {
            placement: input.placement,
            trackedLink: false,
            ...input.origin,
          },
        })
        .returning({ id: socialPosts.id });
      await tx.insert(socialPostTargets).values(
        targets.map((t) => ({
          organizationId,
          postId: post.id,
          channel: t.channel,
          instanceId: t.instanceId,
        })),
      );
      return post.id;
    });
    return { postId: id, targets: targets.length };
  }

  /** Media ids → library rows (org-scoped), keeping the composer's order. */
  private async resolveMedia(
    organizationId: string,
    input: { marketingMaterialId: string }[] | undefined,
  ): Promise<SocialPostMedia[]> {
    if (!input?.length) return [];
    const ids = input.map((m) => m.marketingMaterialId);
    const rows = await this.db
      .select({
        id: marketingMaterials.id,
        url: marketingMaterials.url,
        mediaType: marketingMaterials.mediaType,
        mimeType: marketingMaterials.mimeType,
      })
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          inArray(marketingMaterials.id, ids),
        ),
      );
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id) => {
      const row = byId.get(id);
      if (!row)
        throw new BadRequestException(
          'A selected photo/video is no longer in the marketing library',
        );
      return {
        url: row.url,
        mediaType: row.mediaType,
        mimeType: row.mimeType,
        marketingMaterialId: row.id,
      };
    });
  }

  /** Accounts must belong to this org; duplicates collapse. */
  private async resolveTargets(
    organizationId: string,
    input: SocialPostTargetDto[] | undefined,
  ) {
    if (!input?.length) return [];
    const channels = await this.listChannels(organizationId);
    const seen = new Set<string>();
    const out: {
      channel: SocialChannel;
      instanceId: string;
      captionOverride: string | null;
    }[] = [];
    for (const t of input) {
      const key = `${t.channel}:${t.instanceId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (
        !channels.some(
          (c) => c.channel === t.channel && c.instanceId === t.instanceId,
        )
      ) {
        throw new BadRequestException(`Unknown ${t.channel} account`);
      }
      const override = t.captionOverride?.trim();
      out.push({
        channel: t.channel,
        instanceId: t.instanceId,
        captionOverride: override || null,
      });
    }
    return out;
  }

  // ---------------------------------------------------------------- publishing (worker)

  /**
   * Atomically claim posts whose time has come. The status flip is the lock: two scanners
   * can't both move the same row from 'scheduled' to 'publishing'.
   */
  async claimDuePosts(limit = 20): Promise<string[]> {
    const rows = (await this.db.execute(sql`
      UPDATE ${socialPosts} SET status = 'publishing', updated_at = now()
      WHERE id IN (
        SELECT id FROM ${socialPosts}
        WHERE status = 'scheduled' AND scheduled_at <= now()
        ORDER BY scheduled_at ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id
    `)) as unknown as { id: string }[];
    return Array.from(rows).map((r) => r.id);
  }

  /**
   * Two kinds of stuck work, told apart by the target rows:
   * - a target left 'publishing' past the cutoff means a worker died mid-call. We can't know
   *   whether it went live, so it is failed with a note rather than retried blindly;
   * - a post left 'publishing' with no target in flight was claimed but its job never ran
   *   (lost, or a long queue). It goes back on the schedule; target claims are atomic, so a
   *   late duplicate job can't post twice.
   */
  async recoverStalePublishing(): Promise<number> {
    const cutoff = new Date(Date.now() - SOCIAL_STALE_PUBLISHING_MS);
    const interrupted = await this.db
      .update(socialPostTargets)
      .set({
        status: 'failed',
        error:
          'Publishing was interrupted. Check the page before retrying so it isn\u2019t posted twice.',
        attempts: SOCIAL_MAX_ATTEMPTS,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(socialPostTargets.status, 'publishing'),
          lt(socialPostTargets.updatedAt, cutoff),
        ),
      )
      .returning({ postId: socialPostTargets.postId });

    const requeued = (await this.db.execute(sql`
      UPDATE ${socialPosts} p SET status = 'scheduled', scheduled_at = now(), updated_at = now()
      WHERE p.status = 'publishing' AND p.updated_at < ${cutoff.toISOString()}::timestamptz
        AND NOT EXISTS (
          SELECT 1 FROM ${socialPostTargets} t WHERE t.post_id = p.id AND t.status = 'publishing'
        )
        AND EXISTS (
          SELECT 1 FROM ${socialPostTargets} t WHERE t.post_id = p.id AND t.status = 'pending'
        )
      RETURNING p.id
    `)) as unknown as { id: string }[];

    const toSettle = new Set(interrupted.map((r) => r.postId));
    for (const { id } of Array.from(requeued)) toSettle.delete(id);
    // Posts whose remaining targets are all finished (or just failed above).
    const stuck = await this.db
      .select({ id: socialPosts.id })
      .from(socialPosts)
      .where(
        and(
          eq(socialPosts.status, 'publishing'),
          lt(socialPosts.updatedAt, cutoff),
        ),
      );
    for (const { id } of stuck) toSettle.add(id);
    for (const id of toSettle) await this.settlePost(id, { allowRetry: true });
    return toSettle.size + Array.from(requeued).length;
  }

  async publishPost(postId: string): Promise<{ status: SocialPostStatus }> {
    const [post] = await this.db
      .select(POST_COLUMNS)
      .from(socialPosts)
      .where(eq(socialPosts.id, postId));
    if (!post || post.status !== 'publishing')
      return { status: post?.status ?? 'failed' };

    this.eventEmitter?.emit('social.post.updated', {
      organizationId: post.organizationId,
      postId,
      status: 'publishing',
      action: 'publishing',
    });

    const targets = await this.db
      .select()
      .from(socialPostTargets)
      .where(eq(socialPostTargets.postId, postId));

    for (const target of targets) {
      if (target.status === 'published' || target.status === 'skipped')
        continue;
      if (target.attempts >= SOCIAL_MAX_ATTEMPTS) continue;
      await this.publishTarget(post, target);
    }
    return { status: await this.settlePost(postId, { allowRetry: true }) };
  }

  private async publishTarget(post: PostRow, target: TargetRow): Promise<void> {
    // Atomic claim: if another job already took (or finished) this target, leave it alone.
    const [claimed] = await this.db
      .update(socialPostTargets)
      .set({
        status: 'publishing',
        attempts: sql`${socialPostTargets.attempts} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(socialPostTargets.id, target.id),
          inArray(socialPostTargets.status, ['pending', 'failed']),
          lt(socialPostTargets.attempts, SOCIAL_MAX_ATTEMPTS),
        ),
      )
      .returning({ id: socialPostTargets.id });
    if (!claimed) return;

    try {
      await this.assertOffersStillOn(post);
      const caption = await this.captionWithLink(
        post,
        target,
        target.captionOverride ?? post.caption,
      );
      const result = await this.publishToChannel(post, target, caption);
      await this.db
        .update(socialPostTargets)
        .set({
          status: 'published',
          externalId: result.externalId,
          permalink: result.permalink,
          error: null,
          publishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(socialPostTargets.id, target.id));
    } catch (err) {
      const raw = (err as Error).message || 'Publishing failed';
      const permanent =
        (err instanceof SocialPublishError && !err.retryable) ||
        isPermanentPublishError(raw);
      this.logger.warn(
        `Social post ${post.id} → ${target.channel} ${target.instanceId} failed: ${raw}`,
      );
      await this.db
        .update(socialPostTargets)
        .set({
          status: 'failed',
          error: publishErrorHint(target.channel, raw),
          // A permanent error burns the remaining attempts so it isn't retried pointlessly.
          ...(permanent ? { attempts: SOCIAL_MAX_ATTEMPTS } : {}),
          updatedAt: new Date(),
        })
        .where(eq(socialPostTargets.id, target.id));
    }
  }

  /**
   * A post that announces an offer (G2.1) must never go out after the offer ended or was
   * stopped: the business would be advertising a price it no longer gives.
   */
  private async assertOffersStillOn(post: PostRow): Promise<void> {
    const offerIds = (post.metadata as { offerIds?: string[] } | null)
      ?.offerIds;
    if (!offerIds?.length || !this.offers) return;
    const offers = await this.offers.byIds(post.organizationId, offerIds);
    const now = new Date();
    const over = offers.find((o) => !isLiveAt(o, now));
    if (over || offers.length < offerIds.length) {
      throw new SocialPublishError(
        `Not posted: the offer "${over?.title ?? 'in this post'}" has ended or was stopped. Edit the post or delete it.`,
        false,
      );
    }
  }

  /**
   * Add the tracked "chat on WhatsApp" line (G1 growth loop) unless the org or the post turned
   * it off, or there's no WhatsApp number to send people to. A failure here never blocks the
   * post: it goes out without the link.
   */
  private async captionWithLink(
    post: PostRow,
    target: TargetRow,
    caption: string,
  ): Promise<string> {
    if (!this.marketingLinks) return caption;
    if (
      (post.metadata as { trackedLink?: boolean } | null)?.trackedLink === false
    ) {
      return caption;
    }
    try {
      const settings = await this.getSettings(post.organizationId);
      if (!settings.trackedLinks) return caption;
      const [profile] = await this.db
        .select({ name: businessProfiles.companyName })
        .from(businessProfiles)
        .where(eq(businessProfiles.organizationId, post.organizationId));
      const channelName =
        target.channel === 'youtube'
          ? 'YouTube video'
          : `${target.channel[0].toUpperCase()}${target.channel.slice(1)} post`;
      const link = await this.marketingLinks.linkForPostTarget({
        organizationId: post.organizationId,
        socialPostId: post.id,
        socialPostTargetId: target.id,
        channel: target.channel,
        message: profile?.name
          ? `Hi ${profile.name}, I saw your ${channelName} and would like to know more`
          : `Hi, I saw your ${channelName} and would like to know more`,
        label: caption.split('\n')[0].slice(0, 120) || null,
      });
      return link ? withTrackedLink(caption, target.channel, link) : caption;
    } catch (err) {
      this.logger.warn(
        `Tracked link skipped for post ${post.id}: ${(err as Error).message}`,
      );
      return caption;
    }
  }

  private async publishToChannel(
    post: PostRow,
    target: TargetRow,
    caption: string,
  ): Promise<PublishResult> {
    await this.assertUnderDailyCap(target.instanceId);

    if (target.channel === 'linkedin' || target.channel === 'youtube') {
      return this.publishOAuthChannel(post, target, caption);
    }

    if (target.channel === 'facebook') {
      const [page] = await this.db
        .select({
          pageId: messengerInstances.pageId,
          token: messengerInstances.pageAccessToken,
        })
        .from(messengerInstances)
        .where(
          and(
            eq(messengerInstances.id, target.instanceId),
            eq(messengerInstances.organizationId, post.organizationId),
          ),
        );
      if (!page?.token)
        throw new SocialPublishError('Facebook Page is not connected', false);
      const fbResult = await this.publisher.publishFacebook(
        { pageId: page.pageId, accessToken: page.token },
        caption,
        post.media,
        {
          placement: placementOf(post),
          progress: { ...(target.metadata || {}) },
          saveProgress: async (progress) => {
            await this.db
              .update(socialPostTargets)
              .set({
                metadata: { ...(target.metadata || {}), ...progress },
                updatedAt: new Date(),
              })
              .where(eq(socialPostTargets.id, target.id));
          },
        },
      );
      await this.addFirstComment(
        post,
        target,
        'facebook',
        page.token,
        fbResult,
      );
      return fbResult;
    }

    const [ig] = await this.db
      .select({
        token: instagramInstances.pageAccessToken,
        accountId: instagramInstances.instagramAccountId,
        metadata: instagramInstances.metadata,
      })
      .from(instagramInstances)
      .where(
        and(
          eq(instagramInstances.id, target.instanceId),
          eq(instagramInstances.organizationId, post.organizationId),
        ),
      );
    if (!ig?.token)
      throw new SocialPublishError('Instagram account is not connected', false);
    const igUserId =
      ig.accountId || (ig.metadata?.igUserId as string | undefined) || 'me';
    // Instagram takes JPEG only: PNG / WebP photos are converted on the way out.
    const igMedia = this.igJpeg ? await this.igJpeg.forInstagram(post.organizationId, post.media) : post.media;
    const igResult = await this.publisher.publishInstagram(
      { igUserId, accessToken: ig.token },
      caption,
      igMedia,
      target.metadata || {},
      async (progress) => {
        await this.db
          .update(socialPostTargets)
          .set({
            metadata: { ...(target.metadata || {}), ...progress },
            updatedAt: new Date(),
          })
          .where(eq(socialPostTargets.id, target.id));
      },
      placementOf(post),
      { productTags: productTagsOf(post) },
    );
    await this.addFirstComment(post, target, 'instagram', ig.token, igResult);
    return igResult;
  }

  /**
   * The first comment goes up right after the post. It never fails the post: a refusal is kept on
   * the target (firstCommentError) and shown next to it. A retry does not comment twice.
   */
  private async addFirstComment(
    post: PostRow,
    target: TargetRow,
    channel: 'facebook' | 'instagram',
    token: string,
    result: PublishResult,
  ): Promise<void> {
    const text = firstCommentOf(post);
    if (!text || !result.externalId || placementOf(post) === 'story') return;
    const [fresh] = await this.db
      .select({ metadata: socialPostTargets.metadata })
      .from(socialPostTargets)
      .where(eq(socialPostTargets.id, target.id));
    const metadata = {
      ...(fresh?.metadata || target.metadata || {}),
    } as Record<string, unknown>;
    if (metadata.firstCommentId) return;
    try {
      const id = await this.publisher.postFirstComment(
        channel,
        token,
        result.externalId,
        text,
      );
      metadata.firstCommentId = id ?? 'posted';
      delete metadata.firstCommentError;
    } catch (err) {
      metadata.firstCommentError = (
        (err as Error).message || 'First comment failed'
      ).slice(0, 300);
      this.logger.warn(
        `Social post ${post.id}: first comment on ${channel} failed: ${metadata.firstCommentError as string}`,
      );
    }
    await this.db
      .update(socialPostTargets)
      .set({ metadata, updatedAt: new Date() })
      .where(eq(socialPostTargets.id, target.id));
  }

  private async publishOAuthChannel(
    post: PostRow,
    target: TargetRow,
    caption: string,
  ): Promise<PublishResult> {
    const channel = target.channel as 'linkedin' | 'youtube';
    const { account, accessToken } = await this.accounts.accessTokenFor(
      post.organizationId,
      target.instanceId,
      channel,
    );
    // Each save merges into what earlier saves in this attempt kept.
    let metadata: Record<string, unknown> = { ...(target.metadata || {}) };
    const progress = metadata as OAuthPublishProgress;
    const saveProgress = async (next: OAuthPublishProgress) => {
      metadata = { ...metadata, ...next };
      await this.db
        .update(socialPostTargets)
        .set({ metadata, updatedAt: new Date() })
        .where(eq(socialPostTargets.id, target.id));
    };

    if (channel === 'linkedin') {
      return this.oauthPublisher.publishLinkedIn(
        {
          authorUrn: account.externalId,
          accessToken,
          apiVersion: this.accounts.linkedInApiVersion(),
        },
        caption,
        post.media,
        progress,
        saveProgress,
      );
    }

    const settings = this.accounts.youtubeSettings();
    if (progress.youtubeVideoId) {
      return this.oauthPublisher.publishYouTube(
        { accessToken, ...settings },
        caption,
        post.media,
        progress,
        saveProgress,
      );
    }
    const release = await this.accounts.reserveYouTubeUpload(
      post.organizationId,
      account.clientSource,
    );
    try {
      return await this.oauthPublisher.publishYouTube(
        { accessToken, ...settings },
        caption,
        post.media,
        progress,
        saveProgress,
      );
    } catch (err) {
      await release();
      throw err;
    }
  }

  private async assertUnderDailyCap(instanceId: string): Promise<void> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(socialPostTargets)
      .where(
        and(
          eq(socialPostTargets.instanceId, instanceId),
          eq(socialPostTargets.status, 'published'),
          gte(socialPostTargets.publishedAt, since),
        ),
      );
    if ((row?.n ?? 0) >= SOCIAL_DAILY_CAP_PER_ACCOUNT) {
      throw new SocialPublishError(
        `Daily limit reached: this account already published ${SOCIAL_DAILY_CAP_PER_ACCOUNT} posts in the last 24 hours`,
        false,
      );
    }
  }

  /**
   * Work out the post status from its targets. Failed targets with attempts left put the
   * post back on the schedule a few minutes out; the scanner picks it up again.
   */
  private async settlePost(
    postId: string,
    opts: { allowRetry: boolean },
  ): Promise<SocialPostStatus> {
    const [post] = await this.db
      .select(POST_COLUMNS)
      .from(socialPosts)
      .where(eq(socialPosts.id, postId));
    if (!post) return 'failed';
    const targets = await this.db
      .select()
      .from(socialPostTargets)
      .where(eq(socialPostTargets.postId, postId));

    // Failed targets with attempts left, and targets never tried (e.g. their job was lost).
    const retryable = targets.filter(
      (t) =>
        (t.status === 'failed' && t.attempts < SOCIAL_MAX_ATTEMPTS) ||
        t.status === 'pending',
    );
    if (opts.allowRetry && retryable.length) {
      const retryAt =
        nextRetryAt(Math.max(...retryable.map((t) => t.attempts))) ??
        new Date();
      await this.db
        .update(socialPosts)
        .set({
          status: 'scheduled',
          scheduledAt: retryAt,
          updatedAt: new Date(),
        })
        .where(eq(socialPosts.id, postId));
      return 'scheduled';
    }

    const status = rollupPostStatus(targets);
    const anyPublished = targets.some((t) => t.status === 'published');
    await this.db
      .update(socialPosts)
      .set({
        status,
        ...(anyPublished && !post.publishedAt
          ? { publishedAt: new Date() }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(socialPosts.id, postId));

    this.eventEmitter?.emit('social.post.updated', {
      organizationId: post.organizationId,
      postId,
      status,
      action: 'settled',
    });

    if (status === 'failed' || status === 'partially_published') {
      const failed = targets.filter((t) => t.status === 'failed');
      const detail = failed.map((t) => `${t.channel}: ${t.error}`).join(' | ');
      const recipients = await this.approverIds(post.organizationId);
      if (post.createdBy) recipients.push(post.createdBy);
      await this.notify(
        post.organizationId,
        [...new Set(recipients)],
        status === 'failed'
          ? 'Social post failed to publish'
          : 'Social post published on some accounts only',
        detail.slice(0, 500),
        postId,
        'social_post_failed',
      );
    }
    return status;
  }

  // ---------------------------------------------------------------- notifications

  private async approverIds(organizationId: string): Promise<string[]> {
    const rows = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
        ),
      );
    return rows.map((r) => r.userId);
  }

  /** After the AI planner saves drafts: one notification per approver, not one per post. */
  async notifyApproversOfDrafts(organizationId: string, count: number) {
    const ids = await this.approverIds(organizationId);
    for (const userId of ids) {
      try {
        await this.notifications.createNotification(
          organizationId,
          userId,
          'AI drafted social posts',
          `${count} new post${count === 1 ? ' is' : 's are'} waiting for your approval.`,
          'workflow_alert',
          { event: 'social_ai_drafts', link: '/dashboard/social' },
        );
      } catch (err) {
        this.logger.warn(
          `Social notification to ${userId} failed: ${(err as Error).message}`,
        );
      }
    }
  }

  private async notifyApprovers(
    organizationId: string,
    postId: string,
    submittedBy: string | null,
  ) {
    const ids = (await this.approverIds(organizationId)).filter(
      (id) => id !== submittedBy,
    );
    await this.notify(
      organizationId,
      ids,
      'Social post waiting for approval',
      'A new post is ready for your review.',
      postId,
      'social_post_pending',
    );
  }

  private async notify(
    organizationId: string,
    userIds: string[],
    title: string,
    content: string,
    postId: string,
    event: string,
  ) {
    for (const userId of userIds) {
      try {
        await this.notifications.createNotification(
          organizationId,
          userId,
          title,
          content,
          'workflow_alert',
          {
            event,
            socialPostId: postId,
            link: `/dashboard/social?post=${postId}`,
          },
        );
      } catch (err) {
        this.logger.warn(
          `Social notification to ${userId} failed: ${(err as Error).message}`,
        );
      }
    }
  }
}
