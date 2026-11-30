import { BadRequestException, Inject, Injectable, forwardRef } from '@nestjs/common';
import { RedisService } from '../../../core/redis/redis.service.js';
import { CommentAssistService } from '../comment-assist/comment-assist.service.js';
import { SocialContentService } from '../content/social-content.service.js';
import { cleanUsername } from '../growth/social-competitors.service.js';
import { MetaGraphClient, MetaGraphError, facebookGraphBase } from './meta-graph.client.js';
import { MetaPageTokenService } from './meta-page-token.service.js';
import { cleanHashtag, hashtagCounts } from './social-insights.util.js';

export interface PublicPost {
  id: string;
  caption: string;
  likes: number | null;
  comments: number | null;
  mediaType: string | null;
  permalink: string | null;
  mediaUrl: string | null;
  postedAt: string | null;
}

export interface HashtagSearchResult {
  hashtag: string;
  kind: 'top' | 'recent';
  posts: PublicPost[];
  avgLikes: number | null;
  avgComments: number | null;
  /** Other hashtags these posts use, most used first. */
  relatedHashtags: { tag: string; count: number }[];
  cached: boolean;
}

export interface PublicAccountResult {
  username: string;
  name: string | null;
  biography: string | null;
  website: string | null;
  profilePictureUrl: string | null;
  followers: number | null;
  follows: number | null;
  mediaCount: number | null;
  posts: PublicPost[];
  avgLikes: number | null;
  avgComments: number | null;
  /** (avg likes + avg comments) / followers × 100 */
  engagementRate: number | null;
  postsPerWeek: number | null;
  topHashtags: { tag: string; count: number }[];
  cached: boolean;
}

const NO_ACCOUNT =
  'Connect the Facebook Page together with its Instagram business account first (Social Media → Settings → Continue with Facebook). Hashtag search and public account lookup read Instagram through that Page.';
// Hashtag ids never change; Meta counts every NEW hashtag searched against 30 per 7 days.
const hashtagIdKey = (org: string, tag: string) => `social:discover:hashtag-id:${org}:${tag}`;
const hashtagKey = (org: string, tag: string, kind: string) => `social:discover:hashtag:${org}:${tag}:${kind}`;
const accountKey = (org: string, username: string) => `social:discover:account:${org}:${username}`;

const avg = (list: (number | null)[]): number | null => {
  const nums = list.filter((x): x is number => typeof x === 'number');
  return nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length) : null;
};

const toPost = (m: any): PublicPost => ({
  id: String(m.id),
  caption: String(m.caption || '').slice(0, 1500),
  likes: typeof m.like_count === 'number' ? m.like_count : null,
  comments: typeof m.comments_count === 'number' ? m.comments_count : null,
  mediaType: m.media_type ?? null,
  permalink: m.permalink ?? null,
  mediaUrl: m.media_url ?? null,
  postedAt: m.timestamp ? new Date(m.timestamp).toISOString() : null,
});

/** Meta's refusals for public-content reads, in plain words. */
export function discoveryErrorHint(err: unknown, what: 'hashtag' | 'account', subject: string): string {
  const e = err as MetaGraphError;
  const msg = e?.message || 'Meta refused the request';
  if (e instanceof MetaGraphError && e.code === 190) {
    return 'The Facebook connection has expired. Reconnect it in Social Media → Settings.';
  }
  if (what === 'hashtag') {
    if (/30 unique hashtags|hashtag.*limit|\(#18\)/i.test(msg) || e?.code === 18) {
      return `Instagram allows 30 different hashtags per week for one account; #${subject} has to wait a few days. Hashtags searched before still work.`;
    }
    if (e instanceof MetaGraphError && e.isPermission) {
      return 'Meta has not allowed hashtag search for this connection yet (feature "Instagram Public Content Access"). Reconnect with "Continue with Facebook"; if it still fails, the feature is waiting for Meta\'s app review.';
    }
    return msg;
  }
  if (/cannot be found|does not exist|invalid user|\(#110\)|\(#803\)/i.test(msg) || e?.code === 110 || e?.code === 803) {
    return `@${subject} was not found. Only public Instagram business or creator accounts can be looked up, not personal accounts.`;
  }
  if (e instanceof MetaGraphError && e.isPermission) {
    return 'This connection may not read other Instagram accounts yet (permission instagram_basic with a Facebook Page). Reconnect with "Continue with Facebook".';
  }
  return msg;
}

/**
 * Hashtag & public content: Instagram hashtag search (Instagram Public Content Access) and a
 * look at any public business account (Business Discovery). What is found can go to the comment
 * queue (a person comments) or become the brief for an AI post draft.
 */
@Injectable()
export class SocialDiscoveryService {
  constructor(
    private readonly tokens: MetaPageTokenService,
    private readonly graph: MetaGraphClient,
    private readonly redis: RedisService,
    @Inject(forwardRef(() => CommentAssistService))
    private readonly commentAssist: CommentAssistService,
    @Inject(forwardRef(() => SocialContentService))
    private readonly content: SocialContentService,
  ) {}

  private async source(organizationId: string) {
    const ig = await this.tokens.instagramWithPageToken(organizationId);
    if (!ig) throw new BadRequestException(NO_ACCOUNT);
    return ig;
  }

  private async cached<T>(key: string): Promise<T | null> {
    const hit = await this.redis.get(key).catch(() => null);
    if (!hit) return null;
    try {
      return JSON.parse(hit) as T;
    } catch {
      return null;
    }
  }

  /** Top or recent public posts for one hashtag. Cached for an hour to spare Meta's limits. */
  async searchHashtag(
    organizationId: string,
    input: { hashtag: unknown; kind?: unknown; refresh?: boolean },
  ): Promise<HashtagSearchResult> {
    const tag = cleanHashtag(input.hashtag);
    if (!tag) {
      throw new BadRequestException('Type one hashtag: letters and numbers only, no spaces (for example granite).');
    }
    const kind = input.kind === 'recent' ? 'recent' : 'top';
    const key = hashtagKey(organizationId, tag, kind);
    if (!input.refresh) {
      const hit = await this.cached<HashtagSearchResult>(key);
      if (hit) return { ...hit, cached: true };
    }
    const ig = await this.source(organizationId);
    let posts: PublicPost[];
    try {
      let hashtagId = await this.redis.get(hashtagIdKey(organizationId, tag)).catch(() => null);
      if (!hashtagId) {
        const found = await this.graph.get<{ data?: { id?: string }[] }>(
          `${facebookGraphBase()}/ig_hashtag_search`,
          ig.pageToken,
          { user_id: ig.igUserId, q: tag },
        );
        hashtagId = found.data?.[0]?.id ?? null;
        if (!hashtagId) {
          throw new BadRequestException(`Instagram has no hashtag #${tag}.`);
        }
        await this.redis.set(hashtagIdKey(organizationId, tag), hashtagId, 90 * 86400).catch(() => undefined);
      }
      const res = await this.graph.get<{ data?: any[] }>(
        `${facebookGraphBase()}/${hashtagId}/${kind === 'recent' ? 'recent_media' : 'top_media'}`,
        ig.pageToken,
        {
          user_id: ig.igUserId,
          fields: 'id,caption,comments_count,like_count,media_type,media_url,permalink,timestamp',
          limit: 30,
        },
      );
      posts = (res.data ?? []).filter((m) => m?.id).map(toPost);
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(discoveryErrorHint(err, 'hashtag', tag));
    }
    const out: HashtagSearchResult = {
      hashtag: tag,
      kind,
      posts,
      avgLikes: avg(posts.map((p) => p.likes)),
      avgComments: avg(posts.map((p) => p.comments)),
      relatedHashtags: hashtagCounts(posts.map((p) => p.caption)).filter((h) => h.tag !== tag),
      cached: false,
    };
    await this.redis.set(key, JSON.stringify(out), 3600).catch(() => undefined);
    return out;
  }

  /** A public Instagram business / creator account: profile, recent posts and how they do. */
  async lookupAccount(
    organizationId: string,
    input: { username: unknown; refresh?: boolean },
  ): Promise<PublicAccountResult> {
    const username = typeof input.username === 'string' ? cleanUsername(input.username) : null;
    if (!username) {
      throw new BadRequestException('Type an Instagram username (for example @stoneexpert) or paste the profile link.');
    }
    const key = accountKey(organizationId, username);
    if (!input.refresh) {
      const hit = await this.cached<PublicAccountResult>(key);
      if (hit) return { ...hit, cached: true };
    }
    const ig = await this.source(organizationId);
    let b: any;
    try {
      const res = await this.graph.get<any>(`${facebookGraphBase()}/${ig.igUserId}`, ig.pageToken, {
        fields: `business_discovery.username(${username}){username,name,biography,website,profile_picture_url,followers_count,follows_count,media_count,media.limit(24){id,caption,like_count,comments_count,media_type,media_url,permalink,timestamp}}`,
      });
      b = res?.business_discovery;
    } catch (err) {
      throw new BadRequestException(discoveryErrorHint(err, 'account', username));
    }
    if (!b) throw new BadRequestException(discoveryErrorHint(new Error('does not exist'), 'account', username));
    const posts: PublicPost[] = (b.media?.data ?? []).filter((m: any) => m?.id).map(toPost);
    const avgLikes = avg(posts.map((p) => p.likes));
    const avgComments = avg(posts.map((p) => p.comments));
    const followers = typeof b.followers_count === 'number' ? b.followers_count : null;
    const times = posts
      .map((p) => (p.postedAt ? new Date(p.postedAt).getTime() : NaN))
      .filter((t) => Number.isFinite(t));
    const spanWeeks = times.length > 1 ? (Math.max(...times) - Math.min(...times)) / (7 * 86400_000) : 0;
    const out: PublicAccountResult = {
      username: b.username || username,
      name: b.name ?? null,
      biography: b.biography ?? null,
      website: b.website ?? null,
      profilePictureUrl: b.profile_picture_url ?? null,
      followers,
      follows: typeof b.follows_count === 'number' ? b.follows_count : null,
      mediaCount: typeof b.media_count === 'number' ? b.media_count : null,
      posts,
      avgLikes,
      avgComments,
      engagementRate:
        followers && (avgLikes !== null || avgComments !== null)
          ? Math.round((((avgLikes ?? 0) + (avgComments ?? 0)) / followers) * 10000) / 100
          : null,
      postsPerWeek: spanWeeks >= 1 ? Math.round((times.length / spanWeeks) * 10) / 10 : null,
      topHashtags: hashtagCounts(posts.map((p) => p.caption), 10),
      cached: false,
    };
    await this.redis.set(key, JSON.stringify(out), 6 * 3600).catch(() => undefined);
    return out;
  }

  /** Put a found post in the comment queue: the AI drafts a comment, a person posts it. */
  queueForComment(
    organizationId: string,
    userId: string | null,
    input: { permalink: unknown; caption?: unknown; author?: unknown },
  ) {
    return this.commentAssist.add(organizationId, userId, {
      url: input.permalink,
      caption: input.caption,
      author: input.author,
    });
  }

  /** An AI post draft on the same subject as a found post, in the business's own voice (never a copy). */
  async draftFromPost(organizationId: string, input: { caption: unknown; author?: unknown }) {
    const caption = typeof input.caption === 'string' ? input.caption.trim().slice(0, 700) : '';
    if (!caption) throw new BadRequestException('This post has no caption to take an idea from.');
    const author = typeof input.author === 'string' && input.author.trim() ? ` by @${input.author.trim().replace(/^@/, '')}` : '';
    return this.content.draftOne(organizationId, {
      brief: `A public Instagram post${author} on this subject is doing well. Write OUR OWN post on the same subject with our products and facts. Do not copy its wording, claims, prices or hashtags. Their caption, for the subject only: "${caption}"`.slice(0, 1000),
    });
  }
}
