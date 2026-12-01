import { ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { organizations } from '../../../core/database/schema/index.js';
import { isSocialApprover } from '../social.util.js';
import { openStoredToken } from '../accounts/social-crypto.util.js';
import { metaGraphBaseUrl } from '../../evolution/providers/meta-cloud-env.js';

const MAX_COMPETITORS = 8;
const POSTS_EACH = 12;
const REFRESH_MS = 7 * 86400_000;
const TICK_MS = 6 * 60 * 60 * 1000;
const cacheKey = (org: string) => `social:competitors:${org}`;

export interface CompetitorPost {
  caption: string;
  likes: number;
  comments: number;
  mediaType: string | null;
  permalink: string | null;
  postedAt: string | null;
}

export interface CompetitorSnapshot {
  username: string;
  name: string | null;
  followers: number | null;
  posts: CompetitorPost[];
  error: string | null;
}

export interface CompetitorsView {
  usernames: string[];
  fetchedAt: string | null;
  competitors: CompetitorSnapshot[];
  /** Why nothing could be read (usually: the Page token needs instagram_basic). */
  error: string | null;
}

/** "@shop.name" / instagram.com/shop.name/ → "shop.name". */
export function cleanUsername(raw: string): string | null {
  const s = String(raw || '')
    .trim()
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
    .replace(/^@/, '')
    .replace(/[/?#].*$/, '')
    .toLowerCase();
  return /^[a-z0-9._]{1,30}$/.test(s) ? s : null;
}

/**
 * Competitors' Instagram (Business Discovery): the owner lists public business accounts; once a
 * week their latest posts (caption, likes, comments) are read with the Page token, so the AI
 * planner and the Monday report can say what is working for them. Meta's Ad Library API only
 * covers political ads in India, so their ads themselves can't be read.
 */
@Injectable()
export class SocialCompetitorsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SocialCompetitorsService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async usernames(organizationId: string): Promise<string[]> {
    const [o] = await this.db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, organizationId)).limit(1);
    const list = (o?.settings as any)?.social?.competitors;
    return Array.isArray(list) ? list.filter((x: unknown) => typeof x === 'string') : [];
  }

  async get(organizationId: string): Promise<CompetitorsView> {
    const usernames = await this.usernames(organizationId);
    const cached = await this.redis.get(cacheKey(organizationId)).catch(() => null);
    const data = cached ? (JSON.parse(cached) as Omit<CompetitorsView, 'usernames'>) : { fetchedAt: null, competitors: [], error: null };
    return { usernames, ...data, competitors: data.competitors.filter((c) => usernames.includes(c.username)) };
  }

  async setUsernames(organizationId: string, role: string, raw: string[]) {
    if (!isSocialApprover(role)) throw new ForbiddenException('Only the owner or an admin can change competitors');
    const list = [...new Set((raw ?? []).map(cleanUsername).filter((x): x is string => Boolean(x)))].slice(0, MAX_COMPETITORS);
    const [o] = await this.db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, organizationId)).limit(1);
    const settings = (o?.settings ?? {}) as Record<string, any>;
    // Read-modify-write: drizzle writes the jsonb object itself.
    await this.db
      .update(organizations)
      .set({ settings: { ...settings, social: { ...(settings.social ?? {}), competitors: list } }, updatedAt: new Date() })
      .where(eq(organizations.id, organizationId));
    return this.refresh(organizationId);
  }

  /** The Page token + Instagram business account id the business's own account uses. */
  async source(organizationId: string): Promise<{ token: string; igUserId: string } | null> {
    const rows = (await this.db.execute(sql`
      select coalesce(m.page_access_token, i.page_access_token) as token,
             coalesce(i.instagram_account_id, i.metadata->>'igUserId') as ig
      from instagram_instances i
      left join messenger_instances m on m.organization_id = i.organization_id and m.page_id = i.page_id
      where i.organization_id = ${organizationId}
        and coalesce(i.instagram_account_id, i.metadata->>'igUserId') is not null
      -- The Instagram account with its own Page's Facebook token first (Business Discovery needs a Page token).
      order by (m.page_access_token is not null) desc, i.is_default desc, i.created_at asc limit 1
    `)) as unknown as { token: string | null; ig: string | null }[];
    const r = Array.from(rows)[0];
    // Raw SQL: the saved token may be encrypted.
    const token = r?.token ? openStoredToken(r.token) : '';
    return token && r?.ig ? { token, igUserId: r.ig } : null;
  }

  async refresh(organizationId: string): Promise<CompetitorsView> {
    const usernames = await this.usernames(organizationId);
    const src = await this.source(organizationId);
    let error: string | null = null;
    const competitors: CompetitorSnapshot[] = [];
    if (!usernames.length) {
      error = null;
    } else if (!src) {
      error = 'Connect the Facebook Page (with its Instagram account) first.';
    } else {
      for (const u of usernames) {
        const fields = `business_discovery.username(${u}){username,name,followers_count,media.limit(${POSTS_EACH}){caption,like_count,comments_count,media_type,permalink,timestamp}}`;
        try {
          const res = await fetch(
            `${metaGraphBaseUrl()}/${src.igUserId}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(src.token)}`,
          );
          const j: any = await res.json();
          if (j?.error) {
            const msg = String(j.error.message || 'Meta refused');
            if (/\(#10\)|permission/i.test(msg)) {
              error = 'The Facebook Page token needs the instagram_basic permission to read other Instagram accounts. Add it to the token (same way as pages_manage_posts) and paste it in Social Media → Facebook.';
              break;
            }
            competitors.push({ username: u, name: null, followers: null, posts: [], error: msg.slice(0, 200) });
            continue;
          }
          const b = j.business_discovery ?? {};
          competitors.push({
            username: u,
            name: b.name ?? null,
            followers: b.followers_count ?? null,
            posts: (b.media?.data ?? []).map((m: any) => ({
              caption: String(m.caption || '').slice(0, 500),
              likes: Number(m.like_count || 0),
              comments: Number(m.comments_count || 0),
              mediaType: m.media_type ?? null,
              permalink: m.permalink ?? null,
              postedAt: m.timestamp ?? null,
            })),
            error: null,
          });
        } catch (err) {
          competitors.push({ username: u, name: null, followers: null, posts: [], error: (err as Error).message.slice(0, 200) });
        }
      }
    }
    const data = { fetchedAt: new Date().toISOString(), competitors, error };
    await this.redis.set(cacheKey(organizationId), JSON.stringify(data), 8 * 86400).catch(() => undefined);
    return { usernames, ...data };
  }

  /** Their best posts lately, for the AI planner prompt ("@shop: caption — 320 likes, 41 comments"). */
  async topPosts(organizationId: string, limit = 5): Promise<string[]> {
    const view = await this.get(organizationId);
    const since = Date.now() - 45 * 86400_000;
    return view.competitors
      .flatMap((c) => c.posts.filter((p) => !p.postedAt || new Date(p.postedAt).getTime() > since).map((p) => ({ c, p })))
      .sort((a, b) => b.p.likes + 3 * b.p.comments - (a.p.likes + 3 * a.p.comments))
      .slice(0, limit)
      .map(({ c, p }) => `@${c.username}: ${p.caption.replace(/\s+/g, ' ').slice(0, 160)} — ${p.likes} likes, ${p.comments} comments`);
  }

  async tick(): Promise<void> {
    const claimed = await this.redis.setIfNotExists('social:competitors:tick', String(process.pid), TICK_MS / 1000 - 60).catch(() => false);
    if (!claimed) return;
    const rows = (await this.db.execute(sql`
      select id::text as id from organizations where jsonb_array_length(coalesce(settings->'social'->'competitors', '[]'::jsonb)) > 0
    `)) as unknown as { id: string }[];
    for (const { id } of Array.from(rows)) {
      const view = await this.get(id);
      if (view.fetchedAt && Date.now() - new Date(view.fetchedAt).getTime() < REFRESH_MS) continue;
      await this.refresh(id).catch((err) => this.logger.warn(`Competitor refresh failed for ${id}: ${(err as Error).message}`));
    }
  }
}
