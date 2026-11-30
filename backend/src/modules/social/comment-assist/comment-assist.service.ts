import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { and, desc, eq, gte, isNotNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { organizations, users } from '../../../core/database/schema/index.js';
import {
  socialCommentTargets,
  type CommentTargetStatus,
} from '../../../core/database/schema/social.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { ContextBuilderService } from '../../ai/services/context-builder.service.js';
import { SocialCompetitorsService } from '../growth/social-competitors.service.js';
import { isSocialApprover } from '../social.util.js';
import {
  COMMENT_ASSIST_SCHEMA,
  type CommentAssistRaw,
  type CommentAssistSettings,
  cleanCommentDrafts,
  cleanPostLink,
  commentAssistSystemPrompt,
  commentAssistUserPrompt,
  mergeCommentAssistSettings,
  argText,
  readCommentAssistSettings,
  startOfIndiaDay,
} from './comment-assist.util.js';

import { metaGraphBaseUrl } from '../../evolution/providers/meta-cloud-env.js';

const AI_OP = 'marketing_comment_assist';
/** A claimed post nobody finished goes back to the queue after this. */
const CLAIM_TTL_MIN = 30;
/** One comment per author in this many days (several comments on one account look like spam). */
const SAME_AUTHOR_DAYS = 7;
/** Posts older than this are not worth a comment. */
const MAX_POST_AGE_DAYS = 10;
/** Queued posts nobody used are dropped after this. */
const QUEUE_KEEP_DAYS = 14;
const MAX_NEW_PER_RUN = 40;
const MAX_QUEUED = 300;
const TICK_MS = 6 * 60 * 60 * 1000;
const lastRunKey = (org: string) => `social:comment-assist:last:${org}`;
const hashtagIdKey = (org: string, tag: string) =>
  `social:comment-assist:tag:${org}:${tag}`;

type Row = typeof socialCommentTargets.$inferSelect;

export interface CommentTargetView {
  id: string;
  platform: Row['platform'];
  source: Row['source'];
  permalink: string;
  author: string | null;
  caption: string | null;
  hashtag: string | null;
  likes: number | null;
  comments: number | null;
  postedAt: string | null;
  drafts: string[];
  status: CommentTargetStatus;
  finalText: string | null;
  doneAt: string | null;
  doneByName?: string | null;
  skipReason: string | null;
}

export interface DiscoveryRun {
  at: string;
  added: number;
  /** Plain words: why some posts could not be looked for. */
  errors: string[];
}

const view = (r: Row, doneByName?: string | null): CommentTargetView => ({
  id: r.id,
  platform: r.platform,
  source: r.source,
  permalink: r.permalink,
  author: r.authorUsername,
  caption: r.caption ? r.caption.slice(0, 600) : null,
  hashtag: r.hashtag,
  likes: r.likes,
  comments: r.comments,
  postedAt: r.postedAt?.toISOString() ?? null,
  drafts: Array.isArray(r.drafts) ? r.drafts : [],
  status: r.status,
  finalText: r.finalText,
  doneAt: r.doneAt?.toISOString() ?? null,
  ...(doneByName !== undefined ? { doneByName } : {}),
  skipReason: r.skipReason,
});

const cleanAuthor = (s: unknown) => {
  const v = argText(s).trim().replace(/^@/, '').slice(0, 255);
  return v || null;
};

/**
 * Comment Assist: finds other people's public posts worth a comment (Instagram hashtags, the
 * competitors' latest posts, and posts a person adds from the extension), drafts comments with the
 * AI, and keeps the queue a team member works through. Leadhood never posts the comment: the
 * extension fills the comment box and the person presses the platform's own Post button.
 */
@Injectable()
export class CommentAssistService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CommentAssistService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly aiCore: AiCoreService,
    private readonly contextBuilder: ContextBuilderService,
    private readonly competitors: SocialCompetitorsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ── Settings ──

  private async orgSettings(
    organizationId: string,
  ): Promise<Record<string, any>> {
    const [o] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!o) throw new NotFoundException('Organization not found');
    return o.settings ?? {};
  }

  async getSettings(organizationId: string): Promise<CommentAssistSettings> {
    const s = await this.orgSettings(organizationId);
    return readCommentAssistSettings(s.social?.commentAssist);
  }

  async updateSettings(
    organizationId: string,
    role: string,
    patch: Record<string, unknown>,
  ): Promise<CommentAssistSettings> {
    if (!isSocialApprover(role))
      throw new ForbiddenException(
        'Only the owner or an admin can change Comment Assist settings',
      );
    const s = await this.orgSettings(organizationId);
    const next = mergeCommentAssistSettings(
      s.social?.commentAssist,
      patch ?? {},
    );
    await this.db
      .update(organizations)
      .set({
        settings: {
          ...s,
          social: { ...(s.social ?? {}), commentAssist: next },
        },
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    return next;
  }

  /** Settings, queue counts, today's work per person and the last search for posts. */
  async overview(organizationId: string) {
    const settings = await this.getSettings(organizationId);
    const today = startOfIndiaDay();
    const counts = (await this.db.execute(sql`
      select status, count(*)::int as n from social_comment_targets
      where organization_id = ${organizationId} group by status
    `)) as unknown as { status: string; n: number }[];
    const people = (await this.db.execute(sql`
      select u.id::text as "userId", u.name, count(*)::int as posted
      from social_comment_targets t join users u on u.id = t.done_by
      where t.organization_id = ${organizationId} and t.status = 'posted' and t.done_at >= ${today.toISOString()}::timestamptz
      group by u.id, u.name order by posted desc
    `)) as unknown as { userId: string; name: string; posted: number }[];
    const week = (await this.db.execute(sql`
      select count(*)::int as n from social_comment_targets
      where organization_id = ${organizationId} and status = 'posted' and done_at >= now() - interval '7 days'
    `)) as unknown as { n: number }[];
    const raw = await this.redis
      .get(lastRunKey(organizationId))
      .catch(() => null);
    const byStatus = Object.fromEntries(
      Array.from(counts).map((c) => [c.status, c.n]),
    );
    return {
      settings,
      queue: {
        new: byStatus.new ?? 0,
        claimed: byStatus.claimed ?? 0,
        posted: byStatus.posted ?? 0,
        skipped: byStatus.skipped ?? 0,
      },
      postedThisWeek: Array.from(week)[0]?.n ?? 0,
      today: Array.from(people),
      lastRun: raw ? (JSON.parse(raw) as DiscoveryRun) : null,
    };
  }

  async list(
    organizationId: string,
    opts: { status?: string; limit?: number },
  ) {
    const limit = Math.max(
      1,
      Math.min(200, Math.round(Number(opts.limit) || 50)),
    );
    const status = ['new', 'claimed', 'posted', 'skipped'].includes(
      String(opts.status),
    )
      ? (opts.status as CommentTargetStatus)
      : null;
    const rows = await this.db
      .select({ t: socialCommentTargets, doneByName: users.name })
      .from(socialCommentTargets)
      .leftJoin(users, eq(users.id, socialCommentTargets.doneBy))
      .where(
        and(
          eq(socialCommentTargets.organizationId, organizationId),
          status ? eq(socialCommentTargets.status, status) : undefined,
        ),
      )
      .orderBy(
        status === 'posted' || status === 'skipped'
          ? desc(socialCommentTargets.doneAt)
          : desc(socialCommentTargets.createdAt),
      )
      .limit(limit);
    return { items: rows.map((r) => view(r.t, r.doneByName ?? null)) };
  }

  // ── Adding posts ──

  /** A post a person found (extension "Add this post", or a link pasted on the web page). */
  async add(
    organizationId: string,
    userId: string | null,
    input: { url: unknown; caption?: unknown; author?: unknown },
  ) {
    const link = cleanPostLink(input.url);
    if (!link)
      throw new BadRequestException(
        'Give a link to one Instagram or Facebook post.',
      );
    const caption =
      typeof input.caption === 'string'
        ? input.caption.trim().slice(0, 3000) || null
        : null;
    const author = cleanAuthor(input.author);
    const [inserted] = await this.db
      .insert(socialCommentTargets)
      .values({
        organizationId,
        platform: link.platform,
        source: 'manual',
        permalink: link.permalink,
        externalId: link.code,
        caption,
        authorUsername: author,
        addedBy: userId,
      })
      .onConflictDoNothing()
      .returning();
    if (inserted) return { added: true, item: view(inserted) };
    const [existing] = await this.db
      .select()
      .from(socialCommentTargets)
      .where(
        and(
          eq(socialCommentTargets.organizationId, organizationId),
          eq(socialCommentTargets.permalink, link.permalink),
        ),
      )
      .limit(1);
    // Fill what the page told us when the queued copy had nothing.
    if (
      existing &&
      ((caption && !existing.caption) || (author && !existing.authorUsername))
    ) {
      await this.db
        .update(socialCommentTargets)
        .set({
          caption: existing.caption ?? caption,
          authorUsername: existing.authorUsername ?? author,
          updatedAt: new Date(),
        })
        .where(eq(socialCommentTargets.id, existing.id));
    }
    return {
      added: false,
      alreadyCommented: existing?.status === 'posted',
      item: existing
        ? view({
            ...existing,
            caption: existing.caption ?? caption,
            authorUsername: existing.authorUsername ?? author,
          })
        : null,
    };
  }

  // ── A person's session ──

  private async postedToday(
    organizationId: string,
    userId: string,
  ): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(socialCommentTargets)
      .where(
        and(
          eq(socialCommentTargets.organizationId, organizationId),
          eq(socialCommentTargets.doneBy, userId),
          eq(socialCommentTargets.status, 'posted'),
          gte(socialCommentTargets.doneAt, startOfIndiaDay()),
        ),
      );
    return r?.n ?? 0;
  }

  private async recentTexts(organizationId: string): Promise<string[]> {
    const rows = await this.db
      .select({ text: socialCommentTargets.finalText })
      .from(socialCommentTargets)
      .where(
        and(
          eq(socialCommentTargets.organizationId, organizationId),
          eq(socialCommentTargets.status, 'posted'),
          isNotNull(socialCommentTargets.finalText),
        ),
      )
      .orderBy(desc(socialCommentTargets.doneAt))
      .limit(15);
    return rows.map((r) => String(r.text)).filter(Boolean);
  }

  private async business(organizationId: string) {
    const ctx = await this.contextBuilder.buildContext(organizationId);
    return {
      companyName: ctx.businessProfile?.companyName || 'our company',
      industry: ctx.businessProfile?.industry,
      description: ctx.businessProfile?.description,
      toneOfVoice: ctx.agentIdentity?.toneOfVoice,
    };
  }

  /** The AI's drafts for one post: string[] to show, null = the AI says no comment fits. */
  private async draft(row: Row): Promise<string[] | null> {
    const [settings, business, recent] = await Promise.all([
      this.getSettings(row.organizationId),
      this.business(row.organizationId),
      this.recentTexts(row.organizationId),
    ]);
    const raw = await this.aiCore.generateStructured<CommentAssistRaw>(
      row.organizationId,
      AI_OP,
      commentAssistUserPrompt({
        platform: row.platform,
        author: row.authorUsername,
        caption: row.caption,
        mediaType: row.mediaType,
        recent,
      }),
      COMMENT_ASSIST_SCHEMA,
      commentAssistSystemPrompt(business, settings.guidance),
      'low',
    );
    const drafts = cleanCommentDrafts(raw, recent);
    if (!drafts)
      this.logger.log(
        `Comment Assist: no comment for ${row.permalink}: ${raw?.reason || 'nothing usable'}`,
      );
    return drafts;
  }

  /**
   * The next post for this person: their own unfinished one, or a new one claimed for them, with the
   * AI's drafts. Stops at the daily limit. A post the AI says does not fit is skipped and the next
   * one is tried. When the AI fails the post still comes back (drafts empty, draftError set) so the
   * person can write their own comment.
   */
  async next(
    organizationId: string,
    userId: string,
    opts: { platform?: string } = {},
  ) {
    const settings = await this.getSettings(organizationId);
    const today = await this.postedToday(organizationId, userId);
    const base = { today, limit: settings.dailyLimit };
    if (today >= settings.dailyLimit) {
      return {
        ...base,
        item: null,
        reason: 'limit',
        message: `You posted ${today} comments today, the daily limit. More tomorrow.`,
      };
    }
    const platform =
      opts.platform === 'instagram' || opts.platform === 'facebook'
        ? opts.platform
        : null;

    // Posts someone opened and left: back to the queue.
    await this.db.execute(sql`
      update social_comment_targets set status = 'new', claimed_by = null, claimed_at = null, updated_at = now()
      where organization_id = ${organizationId} and status = 'claimed' and claimed_at < now() - make_interval(mins => ${CLAIM_TTL_MIN})
    `);

    for (let attempt = 0; attempt < 6; attempt++) {
      let [row] = await this.db
        .select()
        .from(socialCommentTargets)
        .where(
          and(
            eq(socialCommentTargets.organizationId, organizationId),
            eq(socialCommentTargets.status, 'claimed'),
            eq(socialCommentTargets.claimedBy, userId),
            platform ? eq(socialCommentTargets.platform, platform) : undefined,
          ),
        )
        .orderBy(desc(socialCommentTargets.claimedAt))
        .limit(1);
      if (!row) {
        const claimed = (await this.db.execute(sql`
          update social_comment_targets set status = 'claimed', claimed_by = ${userId}, claimed_at = now(), updated_at = now()
          where id = (
            select t.id from social_comment_targets t
            where t.organization_id = ${organizationId} and t.status = 'new'
              ${platform ? sql`and t.platform = ${platform}` : sql``}
              and (t.posted_at is null or t.posted_at > now() - make_interval(days => ${MAX_POST_AGE_DAYS}))
              and (t.author_username is null or not exists (
                select 1 from social_comment_targets p
                where p.organization_id = t.organization_id and p.status = 'posted'
                  and lower(p.author_username) = lower(t.author_username)
                  and p.done_at > now() - make_interval(days => ${SAME_AUTHOR_DAYS})
              ))
            order by (t.source = 'manual') desc, coalesce(t.posted_at, t.created_at) desc
            limit 1 for update skip locked
          )
          returning id::text as id
        `)) as unknown as { id: string }[];
        const id = Array.from(claimed)[0]?.id;
        if (!id)
          return {
            ...base,
            item: null,
            reason: 'empty',
            message:
              'No posts in the queue right now. Add one from the extension, or wait for the next search.',
          };
        [row] = await this.db
          .select()
          .from(socialCommentTargets)
          .where(eq(socialCommentTargets.id, id))
          .limit(1);
      }
      if (!row) continue;
      if (row.drafts?.length) return { ...base, item: view(row) };
      try {
        const drafts = await this.draft(row);
        if (!drafts) {
          await this.finish(row.id, userId, 'skipped', {
            skipReason: 'ai_not_fit',
          });
          continue;
        }
        const [saved] = await this.db
          .update(socialCommentTargets)
          .set({ drafts, updatedAt: new Date() })
          .where(eq(socialCommentTargets.id, row.id))
          .returning();
        return { ...base, item: view(saved ?? { ...row, drafts }) };
      } catch (err) {
        return {
          ...base,
          item: view(row),
          draftError:
            `The AI could not write a comment: ${(err as Error).message}`.slice(
              0,
              300,
            ),
        };
      }
    }
    return {
      ...base,
      item: null,
      reason: 'empty',
      message:
        'The next posts in the queue did not suit a comment. Try again later.',
    };
  }

  private async mine(organizationId: string, id: string): Promise<Row> {
    const [row] = await this.db
      .select()
      .from(socialCommentTargets)
      .where(
        and(
          eq(socialCommentTargets.organizationId, organizationId),
          eq(socialCommentTargets.id, id),
        ),
      )
      .limit(1);
    if (!row)
      throw new NotFoundException('Post not found in the comment queue');
    return row;
  }

  /** Open one queued post now (e.g. "Comment here" in the extension on a post just added). */
  async claim(organizationId: string, userId: string, id: string) {
    const row = await this.mine(organizationId, id);
    if (row.status === 'posted')
      throw new BadRequestException('Someone already commented on this post.');
    if (row.status === 'claimed' && row.claimedBy && row.claimedBy !== userId) {
      throw new BadRequestException(
        'A teammate is commenting on this post right now.',
      );
    }
    const settings = await this.getSettings(organizationId);
    const today = await this.postedToday(organizationId, userId);
    if (today >= settings.dailyLimit)
      throw new BadRequestException(
        `You posted ${today} comments today, the daily limit. More tomorrow.`,
      );
    await this.db
      .update(socialCommentTargets)
      .set({
        status: 'claimed',
        claimedBy: userId,
        claimedAt: new Date(),
        skipReason: null,
        updatedAt: new Date(),
      })
      .where(eq(socialCommentTargets.id, id));
    const fresh = await this.mine(organizationId, id);
    if (fresh.drafts?.length)
      return { today, limit: settings.dailyLimit, item: view(fresh) };
    return this.redraft(organizationId, userId, id).then((r) => ({
      today,
      limit: settings.dailyLimit,
      ...r,
    }));
  }

  /** New drafts for a post (the person did not like the first ones). */
  async redraft(organizationId: string, _userId: string, id: string) {
    const row = await this.mine(organizationId, id);
    try {
      const drafts = await this.draft({ ...row, drafts: [] });
      if (!drafts)
        return {
          item: view(row),
          draftError:
            'The AI thinks no comment fits this post. Skip it or write your own.',
        };
      const [saved] = await this.db
        .update(socialCommentTargets)
        .set({ drafts, updatedAt: new Date() })
        .where(eq(socialCommentTargets.id, id))
        .returning();
      return { item: view(saved ?? row) };
    } catch (err) {
      return {
        item: view(row),
        draftError:
          `The AI could not write a comment: ${(err as Error).message}`.slice(
            0,
            300,
          ),
      };
    }
  }

  private async finish(
    id: string,
    userId: string | null,
    status: 'posted' | 'skipped',
    extra: Partial<Row>,
  ) {
    await this.db
      .update(socialCommentTargets)
      .set({
        ...extra,
        status,
        doneBy: userId,
        doneAt: new Date(),
        claimedBy: null,
        claimedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(socialCommentTargets.id, id));
  }

  /** The person posted the comment (text = what they posted) or skipped the post. */
  async mark(
    organizationId: string,
    userId: string,
    id: string,
    input: { result: unknown; text?: unknown; author?: unknown },
  ) {
    const row = await this.mine(organizationId, id);
    const result =
      input.result === 'posted'
        ? 'posted'
        : input.result === 'skipped'
          ? 'skipped'
          : null;
    if (!result)
      throw new BadRequestException('result must be posted or skipped');
    if (row.status === 'posted') return { ok: true, item: view(row) };
    const author = cleanAuthor(input.author);
    const text =
      typeof input.text === 'string' ? input.text.trim().slice(0, 1000) : '';
    if (result === 'posted' && !text)
      throw new BadRequestException('Give the text that was posted.');
    await this.finish(id, userId, result, {
      finalText: result === 'posted' ? text : null,
      skipReason: result === 'skipped' ? 'person' : null,
      authorUsername: row.authorUsername ?? author,
    });
    const today = await this.postedToday(organizationId, userId);
    return {
      ok: true,
      today,
      limit: (await this.getSettings(organizationId)).dailyLimit,
      item: view(await this.mine(organizationId, id)),
    };
  }

  // ── Finding posts ──

  private async graph(path: string, token: string): Promise<any> {
    const res = await fetch(
      `${metaGraphBaseUrl()}/${path}${path.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`,
    );
    const j: any = await res.json().catch(() => ({}));
    if (j?.error) {
      const err = new Error(
        String(j.error.message || 'Meta refused'),
      ) as Error & { code?: number };
      err.code = Number(j.error.code);
      throw err;
    }
    return j;
  }

  private async hashtagId(
    organizationId: string,
    igUserId: string,
    token: string,
    tag: string,
  ): Promise<string | null> {
    const cached = await this.redis
      .get(hashtagIdKey(organizationId, tag))
      .catch(() => null);
    if (cached) return cached;
    const j = await this.graph(
      `ig_hashtag_search?user_id=${igUserId}&q=${encodeURIComponent(tag)}`,
      token,
    );
    const id = j?.data?.[0]?.id ? String(j.data[0].id) : null;
    // Hashtag ids never change; Meta counts each new search against 30 hashtags a week.
    if (id)
      await this.redis
        .set(hashtagIdKey(organizationId, tag), id, 90 * 86400)
        .catch(() => undefined);
    return id;
  }

  /** Look for posts now (hashtags + competitors) and queue the new ones. */
  async discover(organizationId: string, role?: string): Promise<DiscoveryRun> {
    if (role !== undefined && !isSocialApprover(role))
      throw new ForbiddenException(
        'Only the owner or an admin can run the search',
      );
    const settings = await this.getSettings(organizationId);
    const errors: string[] = [];
    type Found = {
      platform: 'instagram';
      source: 'hashtag' | 'competitor';
      permalink: string;
      externalId: string | null;
      author: string | null;
      caption: string | null;
      mediaType: string | null;
      likes: number;
      comments: number;
      postedAt: Date | null;
      hashtag: string | null;
    };
    const found: Found[] = [];
    const fresh = (d: Date | null) =>
      !d || Date.now() - d.getTime() < MAX_POST_AGE_DAYS * 86400_000;

    if (settings.hashtags.length) {
      const src = await this.competitors.source(organizationId);
      if (!src) {
        errors.push(
          'Connect the Facebook Page with its Instagram account first (Social Media → Settings) to search hashtags.',
        );
      } else {
        for (const tag of settings.hashtags) {
          try {
            const hid = await this.hashtagId(
              organizationId,
              src.igUserId,
              src.token,
              tag,
            );
            if (!hid) continue;
            const j = await this.graph(
              `${hid}/top_media?user_id=${src.igUserId}&fields=id,caption,media_type,permalink,like_count,comments_count,timestamp&limit=25`,
              src.token,
            );
            const items = (j?.data ?? []) as any[];
            const picked = items
              .map((m) => ({
                m,
                link: cleanPostLink(m.permalink),
                at: m.timestamp ? new Date(m.timestamp) : null,
              }))
              .filter((x) => x.link && fresh(x.at))
              .sort(
                (a, b) =>
                  Number(b.m.like_count || 0) +
                  3 * Number(b.m.comments_count || 0) -
                  (Number(a.m.like_count || 0) +
                    3 * Number(a.m.comments_count || 0)),
              )
              .slice(0, 10);
            for (const { m, link, at } of picked) {
              found.push({
                platform: 'instagram',
                source: 'hashtag',
                permalink: link!.permalink,
                externalId: String(m.id),
                author: null,
                caption: m.caption ? String(m.caption).slice(0, 3000) : null,
                mediaType: m.media_type ?? null,
                likes: Number(m.like_count || 0),
                comments: Number(m.comments_count || 0),
                postedAt: at,
                hashtag: tag,
              });
            }
          } catch (err) {
            const e = err as Error & { code?: number };
            if (
              e.code === 10 ||
              e.code === 200 ||
              /permission|public content/i.test(e.message)
            ) {
              errors.push(
                'Meta has not allowed hashtag search for this app yet (Instagram Public Content Access). Competitor posts and posts added from the extension still work.',
              );
              break;
            }
            if (e.code === 24 || /limit/i.test(e.message)) {
              errors.push(
                `Instagram allows 30 different hashtags a week; #${tag} has to wait.`,
              );
              continue;
            }
            errors.push(`#${tag}: ${e.message.slice(0, 160)}`);
          }
        }
      }
    }

    if (settings.includeCompetitors) {
      const comp = await this.competitors.get(organizationId);
      if (comp.error) errors.push(`Competitors: ${comp.error}`);
      for (const c of comp.competitors) {
        for (const p of c.posts) {
          const link = cleanPostLink(p.permalink);
          const at = p.postedAt ? new Date(p.postedAt) : null;
          if (!link || !fresh(at)) continue;
          found.push({
            platform: 'instagram',
            source: 'competitor',
            permalink: link.permalink,
            externalId: link.code,
            author: c.username,
            caption: p.caption || null,
            mediaType: p.mediaType,
            likes: p.likes,
            comments: p.comments,
            postedAt: at,
            hashtag: null,
          });
        }
      }
    }

    // Old unused posts leave the queue; the queue never grows without end.
    await this.db.execute(sql`
      update social_comment_targets set status = 'skipped', skip_reason = 'expired', done_at = now(), updated_at = now()
      where organization_id = ${organizationId} and status = 'new' and source <> 'manual'
        and created_at < now() - make_interval(days => ${QUEUE_KEEP_DAYS})
    `);
    const [q] = (await this.db.execute(sql`
      select count(*)::int as n from social_comment_targets where organization_id = ${organizationId} and status = 'new'
    `)) as unknown as { n: number }[];
    const room = Math.max(
      0,
      Math.min(MAX_NEW_PER_RUN, MAX_QUEUED - (q?.n ?? 0)),
    );

    let added = 0;
    const seen = new Set<string>();
    for (const f of found) {
      if (added >= room) break;
      if (seen.has(f.permalink)) continue;
      seen.add(f.permalink);
      const ins = await this.db
        .insert(socialCommentTargets)
        .values({
          organizationId,
          platform: f.platform,
          source: f.source,
          permalink: f.permalink,
          externalId: f.externalId,
          authorUsername: f.author,
          caption: f.caption,
          mediaType: f.mediaType,
          likes: f.likes,
          comments: f.comments,
          postedAt: f.postedAt,
          hashtag: f.hashtag,
        })
        .onConflictDoNothing()
        .returning({ id: socialCommentTargets.id });
      added += ins.length;
    }
    const run: DiscoveryRun = {
      at: new Date().toISOString(),
      added,
      errors: [...new Set(errors)],
    };
    await this.redis
      .set(lastRunKey(organizationId), JSON.stringify(run), 30 * 86400)
      .catch(() => undefined);
    return run;
  }

  async tick(): Promise<void> {
    const claimed = await this.redis
      .setIfNotExists(
        'social:comment-assist:tick',
        String(process.pid),
        TICK_MS / 1000 - 60,
      )
      .catch(() => false);
    if (!claimed) return;
    const rows = (await this.db.execute(sql`
      select id::text as id from organizations where coalesce((settings->'social'->'commentAssist'->>'enabled')::boolean, false)
    `)) as unknown as { id: string }[];
    for (const { id } of Array.from(rows)) {
      await this.discover(id).catch((err) =>
        this.logger.warn(
          `Comment Assist search failed for ${id}: ${(err as Error).message}`,
        ),
      );
    }
  }
}
