import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import { randomBytes } from 'crypto';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { instagramInstances } from '../../../core/database/schema/instagram.js';
import { messengerInstances } from '../../../core/database/schema/messenger.js';
import {
  metaAppId,
  metaAppSecret,
  metaGraphBaseUrl,
} from '../../evolution/providers/meta-cloud-env.js';
import { InstagramInstancesService } from '../../instagram/services/instagram-instances.service.js';
import { MessengerInstancesService } from '../../messenger/services/messenger-instances.service.js';
import { graphApiErrorMessage } from '../../instagram/utils/instagram-token.util.js';
import { isSocialApprover } from '../social.util.js';
import { decryptToken, encryptToken } from './social-crypto.util.js';
import { MetaConnectionStore } from '../../meta-connection/meta-connection.store.js';

const SESSION_TTL_SECONDS = 15 * 60;
const MAX_PAGES = 200;

/** What the combined Meta login asks for: publishing, inbox and reporting for Pages + Instagram. */
export const META_LOGIN_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'pages_manage_metadata',
  'pages_messaging',
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_messages',
  'instagram_manage_insights',
  // Read and answer comments on posts (comment lead capture).
  'pages_read_user_content',
  'pages_manage_engagement',
  'instagram_manage_comments',
  'business_management',
];

/** Without these a connected account cannot post, so the screen warns when they were declined. */
const ESSENTIAL_SCOPES = [
  'pages_show_list',
  'pages_manage_posts',
  'pages_messaging',
];

interface DiscoveredPage {
  pageId: string;
  name: string;
  avatarUrl: string | null;
  token: string;
  instagram: {
    id: string;
    username: string | null;
    name: string | null;
    avatarUrl: string | null;
  } | null;
}

interface MetaSession {
  organizationId: string;
  userId: string | null;
  pages: DiscoveredPage[];
}

export interface MetaPagePublic {
  pageId: string;
  name: string;
  avatarUrl: string | null;
  instagram: {
    id: string;
    username: string | null;
    name: string | null;
    avatarUrl: string | null;
  } | null;
  alreadyFacebook: boolean;
  alreadyInstagram: boolean;
}

/**
 * One Facebook login for Facebook Pages and their linked Instagram accounts: the person signs
 * in with Meta, picks the Pages / Instagram accounts to add, and both channels are saved with
 * the Page token (messages, publishing, insights) — no manual tokens or IDs.
 */
@Injectable()
export class MetaConnectService {
  private readonly logger = new Logger(MetaConnectService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly http: HttpService,
    private readonly messenger: MessengerInstancesService,
    private readonly instagram: InstagramInstancesService,
    @Optional() private readonly connections?: MetaConnectionStore,
  ) {}

  private get db() {
    return this.database.db;
  }

  private assertApprover(role: string) {
    if (!isSocialApprover(role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can connect Facebook and Instagram',
      );
    }
  }

  /** What the browser needs to open the Meta login (the app id is public). */
  status() {
    const appId = metaAppId();
    const configId = process.env.META_LOGIN_CONFIG_ID?.trim() || null;
    return {
      configured: Boolean(appId && metaAppSecret()),
      appId: appId ?? null,
      configId,
      graphVersion: process.env.META_GRAPH_VERSION?.trim() || 'v23.0',
      scopes: META_LOGIN_SCOPES,
    };
  }

  private async graphGet<T>(
    path: string,
    params: Record<string, string | number>,
  ): Promise<T> {
    try {
      const res = await lastValueFrom(
        this.http.get(`${metaGraphBaseUrl()}${path}`, {
          params,
          timeout: 30000,
        }),
      );
      return res.data as T;
    } catch (err) {
      throw new BadRequestException(
        `Facebook said: ${graphApiErrorMessage(err)}`,
      );
    }
  }

  /** Login code → long-lived user token (Page tokens made from it do not expire). */
  private async userToken(login: {
    code?: string;
    accessToken?: string;
  }): Promise<string> {
    const clientId = metaAppId();
    const clientSecret = metaAppSecret();
    if (!clientId || !clientSecret) {
      throw new BadRequestException(
        'Facebook login is not set up on this server yet',
      );
    }
    if (!login.code && !login.accessToken) {
      throw new BadRequestException('Facebook sign-in did not complete');
    }
    const short: { access_token?: string } = login.code
      ? await this.graphGet<{ access_token?: string }>('/oauth/access_token', {
          client_id: clientId,
          client_secret: clientSecret,
          code: login.code,
        })
      : { access_token: login.accessToken };
    if (!short.access_token) {
      throw new BadRequestException('Facebook did not return a sign-in token');
    }
    try {
      const long = await this.graphGet<{ access_token?: string }>(
        '/oauth/access_token',
        {
          grant_type: 'fb_exchange_token',
          client_id: clientId,
          client_secret: clientSecret,
          fb_exchange_token: short.access_token,
        },
      );
      return long.access_token || short.access_token;
    } catch (err) {
      // Business-login tokens may already be long-lived; the short one still works for now.
      this.logger.warn(
        `Long-lived token exchange failed: ${(err as Error).message}`,
      );
      return short.access_token;
    }
  }

  private async fetchPages(userToken: string): Promise<DiscoveredPage[]> {
    const pages: DiscoveredPage[] = [];
    let after: string | undefined;
    for (let i = 0; i < MAX_PAGES / 25 && pages.length < MAX_PAGES; i += 1) {
      const res = await this.graphGet<{
        data?: Array<{
          id: string;
          name?: string;
          access_token?: string;
          picture?: { data?: { url?: string } };
          instagram_business_account?: {
            id: string;
            username?: string;
            name?: string;
            profile_picture_url?: string;
          };
        }>;
        paging?: { cursors?: { after?: string }; next?: string };
      }>('/me/accounts', {
        access_token: userToken,
        limit: 25,
        fields:
          'id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}',
        ...(after ? { after } : {}),
      });
      for (const p of res.data ?? []) {
        if (!p.access_token) continue;
        const ig = p.instagram_business_account;
        pages.push({
          pageId: p.id,
          name: p.name || p.id,
          avatarUrl: p.picture?.data?.url ?? null,
          token: p.access_token,
          instagram: ig
            ? {
                id: ig.id,
                username: ig.username ?? null,
                name: ig.name ?? null,
                avatarUrl: ig.profile_picture_url ?? null,
              }
            : null,
        });
      }
      after = res.paging?.next ? res.paging.cursors?.after : undefined;
      if (!after) break;
    }
    return pages;
  }

  private async declinedScopes(userToken: string): Promise<string[]> {
    try {
      const res = await this.graphGet<{
        data?: Array<{ permission: string; status: string }>;
      }>('/me/permissions', { access_token: userToken });
      const granted = new Set(
        (res.data ?? [])
          .filter((p) => p.status === 'granted')
          .map((p) => p.permission),
      );
      return ESSENTIAL_SCOPES.filter((s) => !granted.has(s));
    } catch {
      return [];
    }
  }

  /**
   * Step 1: turn the login code into the list of Pages (and linked Instagram accounts) the
   * person manages. The tokens stay on the server, encrypted, for the next step.
   */
  async discover(
    organizationId: string,
    actor: { userId: string | null; role: string },
    login: { code?: string; accessToken?: string },
  ) {
    this.assertApprover(actor.role);
    const userToken = await this.userToken(login);
    const [pages, missingPermissions] = await Promise.all([
      this.fetchPages(userToken),
      this.declinedScopes(userToken),
    ]);

    const sessionId = randomBytes(24).toString('hex');
    const session: MetaSession = {
      organizationId,
      userId: actor.userId,
      pages,
    };
    await this.redis.set(
      `social:meta:session:${sessionId}`,
      encryptToken(JSON.stringify(session)),
      SESSION_TTL_SECONDS,
    );

    const [fb, ig] = await Promise.all([
      this.db
        .select({ pageId: messengerInstances.pageId })
        .from(messengerInstances)
        .where(eq(messengerInstances.organizationId, organizationId)),
      this.db
        .select({ accountId: instagramInstances.instagramAccountId })
        .from(instagramInstances)
        .where(eq(instagramInstances.organizationId, organizationId)),
    ]);
    const fbIds = new Set(fb.map((r) => r.pageId));
    const igIds = new Set(ig.map((r) => r.accountId).filter(Boolean));

    const publicPages: MetaPagePublic[] = pages.map((p) => ({
      pageId: p.pageId,
      name: p.name,
      avatarUrl: p.avatarUrl,
      instagram: p.instagram,
      alreadyFacebook: fbIds.has(p.pageId),
      alreadyInstagram: Boolean(p.instagram && igIds.has(p.instagram.id)),
    }));
    return { sessionId, pages: publicPages, missingPermissions };
  }

  /** Step 2: save the Pages / Instagram accounts the person ticked. */
  async save(
    organizationId: string,
    actor: { userId: string | null; role: string },
    sessionId: string,
    selections: Array<{
      pageId: string;
      facebook: boolean;
      instagram: boolean;
    }>,
  ) {
    this.assertApprover(actor.role);
    const key = `social:meta:session:${sessionId}`;
    const raw = await this.redis.get(key);
    const session: MetaSession | null = raw
      ? (JSON.parse(decryptToken(raw) || 'null') as MetaSession | null)
      : null;
    if (!session || session.organizationId !== organizationId) {
      throw new BadRequestException(
        'This sign-in has expired. Click Connect and sign in again.',
      );
    }
    const appId = metaAppId() ?? '';
    const byId = new Map(session.pages.map((p) => [p.pageId, p]));

    let facebook = 0;
    let instagramSaved = 0;
    const skipped: string[] = [];
    const savedPages: DiscoveredPage[] = [];
    const savedInstagram: DiscoveredPage[] = [];
    for (const sel of selections) {
      const page = byId.get(sel.pageId);
      if (!page) continue;
      if (sel.facebook) {
        // The platform app secret stays in the server env; rows keep only the app id.
        await this.messenger.createOrUpdateInstance(
          organizationId,
          page.name,
          appId,
          '',
          page.pageId,
          page.token,
        );
        facebook += 1;
        savedPages.push(page);
      }
      if (sel.instagram && page.instagram) {
        // Every ticked Instagram account is saved (the first one stays the default).
        await this.instagram.createOrUpdateInstance(
          organizationId,
          page.instagram.username
            ? `@${page.instagram.username}`
            : page.instagram.name || 'Instagram',
          appId,
          '',
          page.pageId,
          page.instagram.id,
          page.token,
          { additional: true },
        );
        instagramSaved += 1;
        savedInstagram.push(page);
      }
    }
    // The same accounts also show under the org's one Meta connection (Connect Meta card).
    if (this.connections && (savedPages.length || savedInstagram.length)) {
      const byPage = new Map<string, DiscoveredPage>();
      for (const p of [...savedPages, ...savedInstagram]) byPage.set(p.pageId, p);
      await this.connections
        .addAssets(
          organizationId,
          {
            pages: [...byPage.values()].map((p) => ({
              id: p.pageId,
              name: p.name,
              userToken: p.token,
            })),
            instagram: savedInstagram.map((p) => ({
              id: p.instagram!.id,
              name: p.instagram!.username
                ? `@${p.instagram!.username}`
                : p.instagram!.name || p.instagram!.id,
              pageId: p.pageId,
            })),
          },
          { connectedByUserId: actor.userId },
        )
        .catch((err) =>
          this.logger.warn(
            `Could not note Pages on the Meta connection: ${(err as Error).message}`,
          ),
        );
    }
    await this.redis.del(key);
    return { facebook, instagram: instagramSaved, skipped };
  }

  /** Remove a connected Page or Instagram account of this business. */
  async disconnect(
    organizationId: string,
    actor: { role: string },
    channel: 'facebook' | 'instagram',
    id: string,
  ) {
    this.assertApprover(actor.role);
    if (channel === 'facebook') {
      await this.messenger.deleteInstance(organizationId, id);
    } else {
      await this.instagram.deleteInstance(organizationId, id);
    }
    return { ok: true as const };
  }
}
