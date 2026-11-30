import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import { and, eq, inArray, max } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  instagramInstances,
  instagramWebhookLogs,
} from '../../../core/database/schema/instagram.js';
import {
  messengerInstances,
  messengerWebhookLogs,
} from '../../../core/database/schema/messenger.js';
import { socialComments } from '../../../core/database/schema/social.js';
import {
  metaAppId,
  metaAppSecret,
  metaGraphBaseUrl,
  metaWebhookVerifyToken,
} from '../../evolution/providers/meta-cloud-env.js';
import {
  graphApiErrorMessage,
  isInstagramLoginToken,
} from '../../instagram/utils/instagram-token.util.js';
import { isSocialApprover } from '../social.util.js';
import { SocialAccountsService } from './social-accounts.service.js';
import {
  FACEBOOK_REQUIRED_SCOPES,
  INSTAGRAM_REQUIRED_SCOPES,
  REQUIRED_PAGE_FIELDS,
  buildLiveChecks,
  buildSetupChecks,
  summarize,
  type LiveAccountResult,
} from './social-setup-status.util.js';

/**
 * Owner-facing "is social set up?" report: which keys exist, whether Facebook / Instagram events
 * are arriving, and (on request) what permissions and webhook fields each connected account has.
 * Secrets are never returned, only whether they are set.
 */
@Injectable()
export class SocialSetupStatusService {
  private readonly logger = new Logger(SocialSetupStatusService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly http: HttpService,
    private readonly accounts: SocialAccountsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private assertApprover(role: string) {
    if (!isSocialApprover(role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can see the setup status',
      );
    }
  }

  private isSet(name: string): boolean {
    return Boolean((process.env[name] || '').trim());
  }

  async status(organizationId: string, actor: { role: string }) {
    this.assertApprover(actor.role);

    const [pages, instagram, providers, social, commentRows] =
      await Promise.all([
        this.db
          .select({
            id: messengerInstances.id,
            name: messengerInstances.name,
            pageId: messengerInstances.pageId,
            status: messengerInstances.status,
          })
          .from(messengerInstances)
          .where(eq(messengerInstances.organizationId, organizationId)),
        this.db
          .select({
            id: instagramInstances.id,
            name: instagramInstances.name,
            pageId: instagramInstances.pageId,
            accountId: instagramInstances.instagramAccountId,
            status: instagramInstances.status,
          })
          .from(instagramInstances)
          .where(eq(instagramInstances.organizationId, organizationId)),
        this.accounts.providers(organizationId),
        this.accounts.list(organizationId),
        this.db
          .select({
            channel: socialComments.channel,
            last: max(socialComments.createdAt),
          })
          .from(socialComments)
          .where(eq(socialComments.organizationId, organizationId))
          .groupBy(socialComments.channel),
      ]);

    const pageIds = pages.map((p) => p.pageId).filter(Boolean);
    const igIds = instagram
      .flatMap((i) => [i.pageId, i.accountId])
      .filter((v): v is string => Boolean(v));
    const [pageHook, igHook] = await Promise.all([
      pageIds.length
        ? this.db
            .select({ last: max(messengerWebhookLogs.createdAt) })
            .from(messengerWebhookLogs)
            .where(inArray(messengerWebhookLogs.pageId, pageIds))
        : Promise.resolve([{ last: null as Date | null }]),
      igIds.length
        ? this.db
            .select({ last: max(instagramWebhookLogs.createdAt) })
            .from(instagramWebhookLogs)
            .where(inArray(instagramWebhookLogs.pageId, igIds))
        : Promise.resolve([{ last: null as Date | null }]),
    ]);
    const lastComment = (channel: string) =>
      commentRows.find((r) => r.channel === channel)?.last ?? null;
    const count = (provider: string, status: string) =>
      social.filter((a) => a.provider === provider && a.status === status)
        .length;

    const checks = buildSetupChecks({
      now: new Date(),
      env: {
        metaAppId: Boolean(metaAppId()),
        metaAppSecret: Boolean(metaAppSecret()),
        metaLoginConfig: this.isSet('META_LOGIN_CONFIG_ID'),
        metaVerifyToken: Boolean(metaWebhookVerifyToken()),
        encryptionKey: this.isSet('SOCIAL_TOKEN_ENCRYPTION_KEY'),
        publicApiUrl: this.isSet('API_PUBLIC_URL') || this.isSet('BACKEND_URL'),
      },
      meta: {
        pages: pages.map((p) => ({
          id: p.id,
          name: p.name,
          connected: p.status === 'CONNECTED',
        })),
        instagram: instagram.map((i) => ({
          id: i.id,
          name: i.name,
          connected: i.status === 'CONNECTED',
        })),
        lastPageWebhookAt: pageHook[0]?.last ?? null,
        lastInstagramWebhookAt: igHook[0]?.last ?? null,
        lastFacebookCommentAt: lastComment('facebook'),
        lastInstagramCommentAt: lastComment('instagram'),
      },
      linkedin: {
        configured: providers.linkedin.configured,
        source: providers.linkedin.source,
        companyPages: providers.linkedin.companyPages,
        connected: count('linkedin', 'connected'),
        expired: count('linkedin', 'expired'),
      },
      youtube: {
        configured: providers.youtube.configured,
        source: providers.youtube.source,
        privacyStatus: providers.youtube.privacyStatus,
        connected: count('youtube', 'connected'),
        expired: count('youtube', 'expired'),
      },
    });

    const { api, frontend } = this.accounts.urls();
    return {
      checks,
      summary: summarize(checks),
      /** Exact addresses to paste into the LinkedIn, Google and Meta consoles. */
      urls: {
        linkedinRedirect: this.accounts.redirectUri('linkedin'),
        youtubeRedirect: this.accounts.redirectUri('youtube'),
        pageWebhook: `${api}/api/webhooks/messenger`,
        instagramWebhook: `${api}/api/webhooks/instagram`,
        loginDomain: frontend,
      },
      requiredScopes: {
        facebook: FACEBOOK_REQUIRED_SCOPES,
        instagram: INSTAGRAM_REQUIRED_SCOPES,
      },
    };
  }

  private async graph<T>(
    path: string,
    params: Record<string, string>,
  ): Promise<T> {
    const res = await lastValueFrom(
      this.http.get(`${metaGraphBaseUrl()}${path}`, {
        params,
        timeout: 20000,
      }),
    );
    return res.data as T;
  }

  /**
   * Asks Meta about each connected account: is the token still valid, which permissions it
   * holds, and which webhook fields the Page is subscribed to. Slower, so only on request.
   */
  async liveMetaCheck(organizationId: string, actor: { role: string }) {
    this.assertApprover(actor.role);
    const appId = metaAppId();
    const secret = metaAppSecret();
    if (!appId || !secret) {
      return { checks: buildLiveChecks([]), accounts: [] };
    }
    const appToken = `${appId}|${secret}`;

    const [pages, instagram] = await Promise.all([
      this.db
        .select()
        .from(messengerInstances)
        .where(
          and(
            eq(messengerInstances.organizationId, organizationId),
            eq(messengerInstances.status, 'CONNECTED'),
          ),
        )
        .limit(10),
      this.db
        .select()
        .from(instagramInstances)
        .where(
          and(
            eq(instagramInstances.organizationId, organizationId),
            eq(instagramInstances.status, 'CONNECTED'),
          ),
        )
        .limit(10),
    ]);

    const inspect = async (
      channel: 'facebook' | 'instagram',
      name: string,
      pageId: string | null,
      token: string | null,
      required: string[],
    ): Promise<LiveAccountResult> => {
      const result: LiveAccountResult = {
        channel,
        name,
        tokenValid: null,
        missingScopes: [],
        missingFields: null,
        error: null,
      };
      if (!token) {
        result.error = 'No token saved';
        return result;
      }
      // Instagram-login tokens (IG…) are not Facebook tokens, so Facebook cannot inspect them.
      if (isInstagramLoginToken(token)) {
        result.error = 'Instagram-login token';
        return result;
      }
      type Dbg = { data?: { is_valid?: boolean; scopes?: string[]; app_id?: string; application?: string } };
      let tokenAppId = appId;
      try {
        let dbg: Dbg;
        try {
          dbg = await this.graph<Dbg>('/debug_token', { input_token: token, access_token: appToken });
        } catch (err) {
          // A token made with another Meta app (a manual connection) can't be read with our app
          // token ("App_id … did not match"), but a token can always read itself.
          if (!/did not match the viewing app/i.test(graphApiErrorMessage(err))) throw err;
          dbg = await this.graph<Dbg>('/debug_token', { input_token: token, access_token: token });
        }
        result.tokenValid = dbg.data?.is_valid ?? null;
        const granted = new Set(dbg.data?.scopes ?? []);
        result.missingScopes = required.filter((s) => !granted.has(s));
        if (dbg.data?.app_id && dbg.data.app_id !== appId) {
          tokenAppId = dbg.data.app_id;
          result.tokenApp = { id: dbg.data.app_id, name: dbg.data.application ?? null };
        }
      } catch (err) {
        result.error = graphApiErrorMessage(err);
        this.logger.warn(`debug_token failed for ${name}: ${result.error}`);
      }
      if (pageId && result.tokenValid !== false) {
        try {
          const subs = await this.graph<{
            data?: Array<{ id?: string; subscribed_fields?: string[] }>;
          }>(`/${pageId}/subscribed_apps`, { access_token: token });
          const ours = (subs.data ?? []).find((s) => s.id === tokenAppId);
          const fields = new Set(ours?.subscribed_fields ?? []);
          result.missingFields = REQUIRED_PAGE_FIELDS.filter(
            (f) => !fields.has(f),
          );
        } catch (err) {
          result.error ??= graphApiErrorMessage(err);
        }
      }
      return result;
    };

    const results = await Promise.all([
      ...pages.map((p) =>
        inspect(
          'facebook',
          p.name,
          p.pageId,
          p.pageAccessToken,
          FACEBOOK_REQUIRED_SCOPES,
        ),
      ),
      ...instagram.map((i) =>
        inspect(
          'instagram',
          i.name,
          i.pageId,
          i.pageAccessToken,
          INSTAGRAM_REQUIRED_SCOPES,
        ),
      ),
    ]);
    return { checks: buildLiveChecks(results), accounts: results };
  }
}
