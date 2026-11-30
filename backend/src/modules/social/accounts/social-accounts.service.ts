import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import { randomBytes } from 'crypto';
import { and, eq, inArray, lt, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import {
  socialAccounts,
  socialOAuthApps,
  type SocialOAuthClientSource,
  type SocialOAuthProvider,
} from '../../../core/database/schema/social.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { SocialPublishError } from '../social-publisher.service.js';
import { isSocialApprover } from '../social.util.js';
import { LINKEDIN_API, oauthApiError } from './oauth-publisher.service.js';
import { decryptToken, encryptToken } from './social-crypto.util.js';

const LINKEDIN_AUTH = 'https://www.linkedin.com/oauth/v2/authorization';
const LINKEDIN_TOKEN = 'https://www.linkedin.com/oauth/v2/accessToken';
const LINKEDIN_REVOKE = 'https://www.linkedin.com/oauth/v2/revoke';
const LINKEDIN_USERINFO = 'https://api.linkedin.com/v2/userinfo';
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE = 'https://oauth2.googleapis.com/revoke';
const YOUTUBE_CHANNELS = 'https://www.googleapis.com/youtube/v3/channels';

const STATE_TTL_SECONDS = 10 * 60;
/** Refresh this long before the access token runs out. */
const REFRESH_EARLY_MS = 2 * 60 * 1000;
/** Owners are warned this long before a connection that can't refresh itself expires. */
const EXPIRY_WARNING_MS = 7 * 24 * 60 * 60 * 1000;

const LINKEDIN_POSTING_ROLES = new Set([
  'ADMINISTRATOR',
  'CONTENT_ADMINISTRATOR',
]);

const PROVIDER_LABEL: Record<SocialOAuthProvider, string> = {
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
};

export interface OAuthProviderConfig {
  clientId: string;
  clientSecret: string;
  scopes: string[];
}

export interface ResolvedOAuthApp extends OAuthProviderConfig {
  source: SocialOAuthClientSource;
}

/** LinkedIn scopes per product the org's own app has. */
const LINKEDIN_MEMBER_SCOPES = ['openid', 'profile', 'w_member_social'];
const LINKEDIN_PAGE_SCOPES = ['w_organization_social', 'r_organization_admin'];
const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
];

export interface SaveOAuthAppInput {
  clientId: string;
  /** Omit to keep the saved secret (e.g. only switching LinkedIn products). */
  clientSecret?: string;
  /** LinkedIn: app has "Share on LinkedIn" + "Sign In with LinkedIn using OpenID Connect". */
  linkedinPersonal?: boolean;
  /** LinkedIn: app has the approved Community Management API. */
  linkedinPages?: boolean;
}

interface OAuthState {
  organizationId: string;
  userId: string | null;
  provider: SocialOAuthProvider;
  source: SocialOAuthClientSource;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  scope?: string;
}

/** One author/channel found after sign-in, before it is saved. */
export interface DiscoveredAccount {
  externalId: string;
  kind: 'person' | 'organization' | 'channel';
  name: string;
  handle: string | null;
  avatarUrl: string | null;
}

type AccountRow = typeof socialAccounts.$inferSelect;

export interface PublicSocialAccount {
  id: string;
  provider: SocialOAuthProvider;
  kind: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
  status: string;
  lastError: string | null;
  /** When the connection stops working unless someone reconnects; null = refreshes itself. */
  expiresAt: string | null;
  createdAt: string;
}

/** When a connection stops working without a reconnect (null = it keeps refreshing). */
export function connectionExpiresAt(row: {
  refreshTokenEnc: string | null;
  refreshExpiresAt: Date | null;
  tokenExpiresAt: Date | null;
}): Date | null {
  if (row.refreshTokenEnc) return row.refreshExpiresAt ?? null;
  return row.tokenExpiresAt ?? null;
}

/** Date in YouTube's quota day (midnight Pacific time). */
function pacificDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
  }).format(now);
}

/**
 * LinkedIn and YouTube connections through Leadhood's own OAuth apps: sign-in, encrypted token
 * storage, refresh, expiry warnings, and the platform-wide YouTube upload budget.
 */
@Injectable()
export class SocialAccountsService {
  private readonly logger = new Logger(SocialAccountsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly http: HttpService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- configuration

  private env(name: string): string {
    return (this.config.get<string>(name) || '').trim();
  }

  /** Leadhood's own OAuth app from the server env (null when not set up). */
  platformConfig(provider: SocialOAuthProvider): OAuthProviderConfig | null {
    if (provider === 'linkedin') {
      const clientId = this.env('LINKEDIN_CLIENT_ID');
      const clientSecret = this.env('LINKEDIN_CLIENT_SECRET');
      if (!clientId || !clientSecret) return null;
      // Company pages need LinkedIn's Community Management API approval; until then only
      // the self-serve member scopes can be requested (an unapproved scope fails sign-in).
      const scopes = (
        this.env('LINKEDIN_SCOPES') || 'openid profile w_member_social'
      )
        .split(/[\s,]+/)
        .filter(Boolean);
      return { clientId, clientSecret, scopes };
    }
    const clientId =
      this.env('YOUTUBE_CLIENT_ID') || this.env('GOOGLE_CLIENT_ID');
    const clientSecret =
      this.env('YOUTUBE_CLIENT_SECRET') || this.env('GOOGLE_CLIENT_SECRET');
    if (!clientId || !clientSecret) return null;
    return { clientId, clientSecret, scopes: YOUTUBE_SCOPES };
  }

  private async orgAppRow(
    organizationId: string,
    provider: SocialOAuthProvider,
  ) {
    const [row] = await this.db
      .select()
      .from(socialOAuthApps)
      .where(
        and(
          eq(socialOAuthApps.organizationId, organizationId),
          eq(socialOAuthApps.provider, provider),
        ),
      );
    return row ?? null;
  }

  /**
   * The OAuth app to use for an org: its own app when it saved one, otherwise Leadhood's
   * platform app. Pass `source` to get the app that issued an existing token.
   */
  async appFor(
    organizationId: string,
    provider: SocialOAuthProvider,
    source?: SocialOAuthClientSource,
  ): Promise<ResolvedOAuthApp | null> {
    if (source !== 'platform') {
      const row = await this.orgAppRow(organizationId, provider);
      const secret = row ? decryptToken(row.clientSecretEnc) : null;
      if (row && secret) {
        return {
          clientId: row.clientId,
          clientSecret: secret,
          scopes: row.scopes.split(/\s+/).filter(Boolean),
          source: 'org',
        };
      }
      if (source === 'org') return null;
    }
    const platform = this.platformConfig(provider);
    return platform ? { ...platform, source: 'platform' } : null;
  }

  linkedInApiVersion(): string {
    return this.env('LINKEDIN_API_VERSION') || '202601';
  }

  youtubeSettings() {
    const privacy = this.env('YOUTUBE_PRIVACY_STATUS');
    return {
      privacyStatus: (['public', 'unlisted', 'private'].includes(privacy)
        ? privacy
        : 'public') as 'public' | 'unlisted' | 'private',
      categoryId: this.env('YOUTUBE_CATEGORY_ID') || '22',
      dailyUploadLimit: Math.max(
        0,
        Number(this.env('YOUTUBE_DAILY_UPLOAD_LIMIT') || 6),
      ),
    };
  }

  urls() {
    const api = (
      this.env('API_PUBLIC_URL') ||
      this.env('BACKEND_URL') ||
      'http://localhost:4000'
    ).replace(/\/$/, '');
    const frontend = (
      this.env('FRONTEND_URL') || 'http://localhost:3000'
    ).replace(/\/$/, '');
    return { api, frontend };
  }

  redirectUri(provider: SocialOAuthProvider): string {
    return `${this.urls().api}/api/social/oauth/${provider}/callback`;
  }

  /** What the settings page needs to show the Connect buttons and the setup guide. */
  async providers(organizationId: string) {
    const yt = this.youtubeSettings();
    const describe = async (provider: SocialOAuthProvider) => {
      const [app, own] = await Promise.all([
        this.appFor(organizationId, provider),
        this.orgAppRow(organizationId, provider),
      ]);
      return {
        configured: Boolean(app),
        /** Which app Connect uses: the org's own, Leadhood's, or none yet. */
        source: app?.source ?? null,
        platformAvailable: Boolean(this.platformConfig(provider)),
        redirectUri: this.redirectUri(provider),
        ownApp: own
          ? {
              clientId: own.clientId,
              scopes: own.scopes,
              updatedAt: own.updatedAt.toISOString(),
            }
          : null,
        companyPages: Boolean(app?.scopes.includes('w_organization_social')),
        personalProfile: Boolean(app?.scopes.includes('w_member_social')),
      };
    };
    const [linkedin, youtube] = await Promise.all([
      describe('linkedin'),
      describe('youtube'),
    ]);
    return {
      linkedin,
      youtube: {
        ...youtube,
        privacyStatus: yt.privacyStatus,
        dailyUploadLimit: yt.dailyUploadLimit,
      },
    };
  }

  // ---------------------------------------------------------------- org's own app

  /**
   * Save the org's own LinkedIn / Google OAuth app. The keys are checked against the
   * provider's token endpoint first, so a typo is caught here and not at sign-in.
   */
  async saveOrgApp(
    organizationId: string,
    actor: { userId: string | null; role: string },
    provider: SocialOAuthProvider,
    input: SaveOAuthAppInput,
  ) {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can change app keys',
      );
    }
    const clientId = (input.clientId || '').trim();
    if (!clientId) throw new BadRequestException('Enter the Client ID');
    const existing = await this.orgAppRow(organizationId, provider);
    const sameClient = existing?.clientId === clientId;
    const clientSecret =
      (input.clientSecret || '').trim() ||
      (sameClient && existing ? decryptToken(existing.clientSecretEnc) : '') ||
      '';
    if (!clientSecret) {
      throw new BadRequestException('Enter the Client Secret');
    }

    let scopes = YOUTUBE_SCOPES;
    if (provider === 'linkedin') {
      scopes = [
        ...(input.linkedinPersonal ? LINKEDIN_MEMBER_SCOPES : []),
        ...(input.linkedinPages ? LINKEDIN_PAGE_SCOPES : []),
      ];
      if (!scopes.length) {
        throw new BadRequestException(
          'Tick at least one LinkedIn product your app has',
        );
      }
    }

    const check = await this.checkClientCredentials(
      provider,
      clientId,
      clientSecret,
    );
    if (check === 'invalid') {
      throw new BadRequestException(
        `${PROVIDER_LABEL[provider]} rejected this Client ID / Client Secret. Copy both again from the developer console.`,
      );
    }

    const values = {
      clientId,
      clientSecretEnc: encryptToken(clientSecret),
      scopes: scopes.join(' '),
      updatedBy: actor.userId,
      updatedAt: new Date(),
    };
    await this.db
      .insert(socialOAuthApps)
      .values({ organizationId, provider, ...values })
      .onConflictDoUpdate({
        target: [socialOAuthApps.organizationId, socialOAuthApps.provider],
        set: values,
      });
    if (existing && !sameClient) {
      // Tokens from the old app can't be refreshed with the new one.
      await this.expireOrgAppAccounts(
        organizationId,
        provider,
        'Your app keys changed — reconnect',
      );
    }
    return { ok: true as const, verified: check === 'ok' };
  }

  async removeOrgApp(
    organizationId: string,
    actor: { role: string },
    provider: SocialOAuthProvider,
  ) {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can change app keys',
      );
    }
    await this.db
      .delete(socialOAuthApps)
      .where(
        and(
          eq(socialOAuthApps.organizationId, organizationId),
          eq(socialOAuthApps.provider, provider),
        ),
      );
    await this.expireOrgAppAccounts(
      organizationId,
      provider,
      'Your own app was removed — reconnect',
    );
    return { ok: true as const };
  }

  private async expireOrgAppAccounts(
    organizationId: string,
    provider: SocialOAuthProvider,
    reason: string,
  ) {
    await this.db
      .update(socialAccounts)
      .set({ status: 'expired', lastError: reason, updatedAt: new Date() })
      .where(
        and(
          eq(socialAccounts.organizationId, organizationId),
          eq(socialAccounts.provider, provider),
          eq(socialAccounts.clientSource, 'org'),
          eq(socialAccounts.status, 'connected'),
        ),
      );
  }

  /**
   * Exchange a dummy code: a wrong client gets "invalid_client" (or 401), a right one gets an
   * error about the code. 'unknown' when the provider couldn't be reached.
   */
  private async checkClientCredentials(
    provider: SocialOAuthProvider,
    clientId: string,
    clientSecret: string,
  ): Promise<'ok' | 'invalid' | 'unknown'> {
    try {
      await lastValueFrom(
        this.http.post(
          provider === 'linkedin' ? LINKEDIN_TOKEN : GOOGLE_TOKEN,
          new URLSearchParams({
            grant_type: 'authorization_code',
            code: 'ventaiq-credential-check',
            redirect_uri: this.redirectUri(provider),
            client_id: clientId,
            client_secret: clientSecret,
          }).toString(),
          {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            timeout: 10_000,
          },
        ),
      );
      return 'ok';
    } catch (error) {
      const res = (
        error as {
          response?: { status?: number; data?: { error?: unknown } };
        }
      ).response;
      if (!res?.status) return 'unknown';
      if (res.status === 401 || res.data?.error === 'invalid_client') {
        return 'invalid';
      }
      return res.status >= 500 ? 'unknown' : 'ok';
    }
  }

  // ---------------------------------------------------------------- connect

  async connectUrl(
    organizationId: string,
    actor: { userId: string | null; role: string },
    provider: SocialOAuthProvider,
  ): Promise<{ url: string }> {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can connect accounts',
      );
    }
    const cfg = await this.appFor(organizationId, provider);
    if (!cfg) {
      throw new BadRequestException(
        `${PROVIDER_LABEL[provider]} isn't set up yet — follow the setup guide to add your app keys`,
      );
    }
    const state = randomBytes(24).toString('base64url');
    const payload: OAuthState = {
      organizationId,
      userId: actor.userId,
      provider,
      source: cfg.source,
    };
    await this.redis.set(
      `social:oauth:state:${state}`,
      JSON.stringify(payload),
      STATE_TTL_SECONDS,
    );

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: cfg.clientId,
      redirect_uri: this.redirectUri(provider),
      state,
      scope: cfg.scopes.join(' '),
    });
    if (provider === 'youtube') {
      // offline + consent: Google only hands out a refresh token on an explicit consent.
      params.set('access_type', 'offline');
      params.set('prompt', 'consent');
      params.set('include_granted_scopes', 'true');
    }
    const base = provider === 'linkedin' ? LINKEDIN_AUTH : GOOGLE_AUTH;
    return { url: `${base}?${params.toString()}` };
  }

  /**
   * OAuth redirect target. Always returns a frontend URL to send the browser to, with
   * `connected=` or `connect_error=` so the settings page can say what happened.
   */
  async handleCallback(
    provider: SocialOAuthProvider,
    query: {
      code?: string;
      state?: string;
      error?: string;
      error_description?: string;
    },
  ): Promise<string> {
    const back = (params: Record<string, string>) =>
      `${this.urls().frontend}/dashboard/social?${new URLSearchParams({
        tab: 'settings',
        ...params,
      }).toString()}`;

    const stateKey = `social:oauth:state:${query.state || ''}`;
    const raw = query.state ? await this.redis.get(stateKey) : null;
    if (raw) await this.redis.del(stateKey); // single use
    const state = raw ? (JSON.parse(raw) as OAuthState) : null;
    if (!state || state.provider !== provider) {
      return back({
        connect_error: 'The sign-in link expired. Please try again.',
      });
    }
    if (query.error || !query.code) {
      const cancelled = /cancel|denied/i.test(query.error || '');
      return back({
        connect_error: cancelled
          ? `${PROVIDER_LABEL[provider]} sign-in was cancelled.`
          : query.error_description || query.error || 'Sign-in failed.',
      });
    }

    try {
      const count = await this.completeConnection(state, query.code);
      return back({ connected: provider, count: String(count) });
    } catch (err) {
      const message = (err as Error).message || 'Could not connect the account';
      this.logger.warn(
        `${provider} connect failed for org ${state.organizationId}: ${message}`,
      );
      return back({ connect_error: message.slice(0, 300) });
    }
  }

  private async completeConnection(
    state: OAuthState,
    code: string,
  ): Promise<number> {
    const { provider } = state;
    const cfg = await this.appFor(
      state.organizationId,
      provider,
      state.source ?? 'platform',
    );
    if (!cfg) throw new Error(`${PROVIDER_LABEL[provider]} isn't set up`);

    const token = await this.tokenRequest(provider, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri(provider),
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
    });
    if (!token.access_token) throw new Error('No access token was returned');

    const { grantKey, accounts } =
      provider === 'linkedin'
        ? await this.discoverLinkedIn(
            token.access_token,
            token.scope || cfg.scopes.join(' '),
          )
        : await this.discoverYouTube(token.access_token);
    if (!accounts.length) {
      throw new Error(
        provider === 'youtube'
          ? 'This Google account has no YouTube channel. Create a channel first, then connect again.'
          : 'No LinkedIn profile or page you can post to was found.',
      );
    }

    const now = Date.now();
    const tokenFields = {
      grantKey,
      clientSource: cfg.source,
      accessTokenEnc: encryptToken(token.access_token),
      refreshTokenEnc: token.refresh_token
        ? encryptToken(token.refresh_token)
        : null,
      tokenExpiresAt: token.expires_in
        ? new Date(now + token.expires_in * 1000)
        : null,
      refreshExpiresAt: token.refresh_token_expires_in
        ? new Date(now + token.refresh_token_expires_in * 1000)
        : null,
      scopes: token.scope || cfg.scopes.join(' '),
      status: 'connected' as const,
      lastError: null,
      expiryNotifiedAt: null,
      connectedBy: state.userId,
      updatedAt: new Date(),
    };
    for (const account of accounts) {
      await this.db
        .insert(socialAccounts)
        .values({
          organizationId: state.organizationId,
          provider,
          ...account,
          ...tokenFields,
        })
        .onConflictDoUpdate({
          target: [
            socialAccounts.organizationId,
            socialAccounts.provider,
            socialAccounts.externalId,
          ],
          set: {
            kind: account.kind,
            name: account.name,
            handle: account.handle,
            avatarUrl: account.avatarUrl,
            ...tokenFields,
          },
        });
    }
    return accounts.length;
  }

  private async tokenRequest(
    provider: SocialOAuthProvider,
    form: Record<string, string>,
  ): Promise<TokenResponse> {
    try {
      const res = await lastValueFrom(
        this.http.post<TokenResponse>(
          provider === 'linkedin' ? LINKEDIN_TOKEN : GOOGLE_TOKEN,
          new URLSearchParams(form).toString(),
          { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
        ),
      );
      return res.data;
    } catch (error) {
      throw oauthApiError(
        PROVIDER_LABEL[provider] as 'LinkedIn' | 'YouTube',
        error,
      );
    }
  }

  private async getJson<T>(
    provider: 'LinkedIn' | 'YouTube',
    url: string,
    accessToken: string,
    headers: Record<string, string> = {},
  ): Promise<T> {
    try {
      const res = await lastValueFrom(
        this.http.get<T>(url, {
          headers: { Authorization: `Bearer ${accessToken}`, ...headers },
        }),
      );
      return res.data;
    } catch (error) {
      throw oauthApiError(provider, error);
    }
  }

  /** The member's own profile (when allowed) plus every company page they can post for. */
  async discoverLinkedIn(
    accessToken: string,
    scope: string,
  ): Promise<{ grantKey: string; accounts: DiscoveredAccount[] }> {
    const scopes = new Set(scope.split(/[\s,]+/));
    // Apps with only the Community Management API have no OpenID sign-in; the member then
    // comes from the page roles below.
    const me = scopes.has('openid')
      ? await this.getJson<{
          sub?: string;
          name?: string;
          picture?: string;
        }>('LinkedIn', LINKEDIN_USERINFO, accessToken)
      : {};
    let memberUrn = me.sub ? `urn:li:person:${me.sub}` : '';
    const accounts: DiscoveredAccount[] = [];
    if (me.sub && scopes.has('w_member_social')) {
      accounts.push({
        externalId: `urn:li:person:${me.sub}`,
        kind: 'person',
        name: me.name || 'LinkedIn profile',
        handle: null,
        avatarUrl: me.picture || null,
      });
    }

    if (scopes.has('w_organization_social')) {
      const versioned = {
        'LinkedIn-Version': this.linkedInApiVersion(),
        'X-Restli-Protocol-Version': '2.0.0',
      };
      const acls = await this.getJson<{
        elements?: {
          organization?: string;
          role?: string;
          state?: string;
          roleAssignee?: string;
        }[];
      }>(
        'LinkedIn',
        `${LINKEDIN_API}/organizationAcls?q=roleAssignee&state=APPROVED&count=100`,
        accessToken,
        versioned,
      );
      memberUrn ||=
        acls.elements?.find((a) => a.roleAssignee)?.roleAssignee || '';
      const orgUrns = [
        ...new Set(
          (acls.elements ?? [])
            .filter(
              (a) => a.organization && LINKEDIN_POSTING_ROLES.has(a.role || ''),
            )
            .map((a) => a.organization as string),
        ),
      ];
      for (const urn of orgUrns.slice(0, 50)) {
        const id = urn.split(':').pop();
        let name = `LinkedIn page ${id}`;
        let handle: string | null = null;
        try {
          const org = await this.getJson<{
            localizedName?: string;
            vanityName?: string;
          }>(
            'LinkedIn',
            `${LINKEDIN_API}/organizations/${id}`,
            accessToken,
            versioned,
          );
          name = org.localizedName || name;
          handle = org.vanityName || null;
        } catch (err) {
          this.logger.warn(
            `LinkedIn org ${urn} lookup failed: ${(err as Error).message}`,
          );
        }
        accounts.push({
          externalId: urn,
          kind: 'organization',
          name,
          handle,
          avatarUrl: null,
        });
      }
    }
    if (!memberUrn) throw new Error('LinkedIn did not return the member id');
    return { grantKey: memberUrn, accounts };
  }

  async discoverYouTube(
    accessToken: string,
  ): Promise<{ grantKey: string; accounts: DiscoveredAccount[] }> {
    const res = await this.getJson<{
      items?: {
        id: string;
        snippet?: {
          title?: string;
          customUrl?: string;
          thumbnails?: { default?: { url?: string } };
        };
      }[];
    }>('YouTube', `${YOUTUBE_CHANNELS}?part=snippet&mine=true`, accessToken);
    const accounts = (res.items ?? []).map((c) => ({
      externalId: c.id,
      kind: 'channel' as const,
      name: c.snippet?.title || 'YouTube channel',
      handle: c.snippet?.customUrl || null,
      avatarUrl: c.snippet?.thumbnails?.default?.url || null,
    }));
    return { grantKey: `yt:${accounts[0]?.externalId ?? 'none'}`, accounts };
  }

  // ---------------------------------------------------------------- read / disconnect

  private toPublic(row: AccountRow): PublicSocialAccount {
    const expires = connectionExpiresAt(row);
    return {
      id: row.id,
      provider: row.provider,
      kind: row.kind,
      name: row.name,
      handle: row.handle,
      avatarUrl: row.avatarUrl,
      status: row.status,
      lastError: row.lastError,
      expiresAt: expires ? expires.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async list(organizationId: string): Promise<PublicSocialAccount[]> {
    const rows = await this.db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.organizationId, organizationId),
          inArray(socialAccounts.status, ['connected', 'expired']),
        ),
      )
      .orderBy(socialAccounts.provider, socialAccounts.name);
    return rows.map((r) => this.toPublic(r));
  }

  async disconnect(
    organizationId: string,
    actor: { role: string },
    id: string,
  ): Promise<{ ok: true }> {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can disconnect accounts',
      );
    }
    const [row] = await this.db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.id, id),
          eq(socialAccounts.organizationId, organizationId),
        ),
      );
    if (!row) throw new NotFoundException('Account not found');

    await this.db
      .update(socialAccounts)
      .set({
        status: 'disconnected',
        accessTokenEnc: null,
        refreshTokenEnc: null,
        updatedAt: new Date(),
      })
      .where(eq(socialAccounts.id, id));

    // Revoke at the provider once no other page/channel of this org uses the same sign-in.
    const [others] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.organizationId, organizationId),
          eq(socialAccounts.provider, row.provider),
          eq(socialAccounts.grantKey, row.grantKey),
          eq(socialAccounts.status, 'connected'),
        ),
      );
    const token =
      decryptToken(row.refreshTokenEnc) || decryptToken(row.accessTokenEnc);
    if (!others?.n && token) await this.revoke(row, token);
    return { ok: true };
  }

  private async revoke(row: AccountRow, token: string) {
    const provider = row.provider;
    const cfg = await this.appFor(
      row.organizationId,
      provider,
      row.clientSource,
    );
    try {
      const form: Record<string, string> =
        provider === 'linkedin'
          ? {
              token,
              client_id: cfg?.clientId || '',
              client_secret: cfg?.clientSecret || '',
            }
          : { token };
      await lastValueFrom(
        this.http.post(
          provider === 'linkedin' ? LINKEDIN_REVOKE : GOOGLE_REVOKE,
          new URLSearchParams(form).toString(),
          { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
        ),
      );
    } catch (err) {
      this.logger.warn(
        `${provider} token revoke failed: ${(err as Error).message}`,
      );
    }
  }

  // ---------------------------------------------------------------- publishing support

  /**
   * A working access token for publishing, refreshed when it is about to run out. Throws a
   * permanent SocialPublishError when the owner has to reconnect.
   */
  async accessTokenFor(
    organizationId: string,
    accountId: string,
    provider: SocialOAuthProvider,
  ): Promise<{ account: AccountRow; accessToken: string }> {
    const label = PROVIDER_LABEL[provider];
    const [account] = await this.db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.id, accountId),
          eq(socialAccounts.organizationId, organizationId),
          eq(socialAccounts.provider, provider),
        ),
      );
    if (!account || account.status === 'disconnected') {
      throw new SocialPublishError(`${label} account is not connected`, false);
    }
    const current = decryptToken(account.accessTokenEnc);
    const fresh =
      !account.tokenExpiresAt ||
      account.tokenExpiresAt.getTime() - Date.now() > REFRESH_EARLY_MS;
    if (current && fresh && account.status === 'connected') {
      return { account, accessToken: current };
    }

    const refresh = decryptToken(account.refreshTokenEnc);
    const refreshUsable =
      refresh &&
      (!account.refreshExpiresAt ||
        account.refreshExpiresAt.getTime() > Date.now());
    if (!refreshUsable) {
      await this.markExpired(account, `${label} sign-in expired`);
      throw new SocialPublishError(
        `${label} access token expired — reconnect the account in Social Media → Settings`,
        false,
      );
    }
    return { account, accessToken: await this.refresh(account, refresh) };
  }

  private async refresh(
    account: AccountRow,
    refreshToken: string,
  ): Promise<string> {
    const provider = account.provider;
    const cfg = await this.appFor(
      account.organizationId,
      provider,
      account.clientSource,
    );
    if (!cfg) {
      await this.markExpired(
        account,
        'The app that connected this account was removed',
      );
      throw new SocialPublishError(
        `${PROVIDER_LABEL[provider]} app keys are missing — reconnect the account in Social Media → Settings`,
        false,
      );
    }
    let token: TokenResponse;
    try {
      token = await this.tokenRequest(provider, {
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
      });
    } catch (err) {
      const retryable = err instanceof SocialPublishError && err.retryable;
      if (!retryable) {
        // invalid_grant: revoked, password changed, or (Google "Testing" apps) the 7-day limit.
        await this.markExpired(account, (err as Error).message);
        throw new SocialPublishError(
          `${PROVIDER_LABEL[provider]} access token was revoked or expired — reconnect the account in Social Media → Settings`,
          false,
        );
      }
      throw err;
    }
    if (!token.access_token) {
      throw new SocialPublishError(
        'Token refresh returned no access token',
        true,
      );
    }
    const now = Date.now();
    await this.db
      .update(socialAccounts)
      .set({
        accessTokenEnc: encryptToken(token.access_token),
        ...(token.refresh_token
          ? { refreshTokenEnc: encryptToken(token.refresh_token) }
          : {}),
        tokenExpiresAt: token.expires_in
          ? new Date(now + token.expires_in * 1000)
          : null,
        ...(token.refresh_token_expires_in
          ? {
              refreshExpiresAt: new Date(
                now + token.refresh_token_expires_in * 1000,
              ),
            }
          : {}),
        status: 'connected',
        lastError: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(socialAccounts.organizationId, account.organizationId),
          eq(socialAccounts.provider, provider),
          eq(socialAccounts.grantKey, account.grantKey),
          inArray(socialAccounts.status, ['connected', 'expired']),
        ),
      );
    return token.access_token;
  }

  private async markExpired(account: AccountRow, reason: string) {
    await this.db
      .update(socialAccounts)
      .set({
        status: 'expired',
        lastError: reason.slice(0, 500),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(socialAccounts.organizationId, account.organizationId),
          eq(socialAccounts.provider, account.provider),
          eq(socialAccounts.grantKey, account.grantKey),
          eq(socialAccounts.status, 'connected'),
        ),
      );
  }

  /**
   * YouTube's API quota is per Google project and resets at midnight Pacific. On Leadhood's
   * app it is shared by every org; an org's own app has its own. Reserve a slot before
   * uploading so one busy org can't use up a shared quota.
   */
  async reserveYouTubeUpload(
    organizationId: string,
    source: SocialOAuthClientSource,
  ): Promise<() => Promise<void>> {
    const limit = this.youtubeSettings().dailyUploadLimit;
    const key =
      source === 'org'
        ? `social:yt:uploads:${pacificDay()}:org:${organizationId}`
        : `social:yt:uploads:${pacificDay()}`;
    const client = this.redis.getClient();
    const used = await client.incr(key);
    if (used === 1) await client.expire(key, 2 * 24 * 60 * 60);
    if (used > limit) {
      await client.decr(key);
      throw new SocialPublishError(
        source === 'org'
          ? `YouTube daily limit reached: your Google project can upload ${limit} video${limit === 1 ? '' : 's'} a day until Google raises its quota — retry tomorrow`
          : `YouTube daily limit reached: this Leadhood server can upload ${limit} video${limit === 1 ? '' : 's'} a day until Google raises its quota — retry tomorrow`,
        false,
      );
    }
    return async () => {
      await client.decr(key).catch(() => undefined);
    };
  }

  // ---------------------------------------------------------------- expiry sweep

  /**
   * Daily: warn owners a week before a connection that can't refresh itself (LinkedIn without
   * a partner refresh token) expires, and mark expired ones so the composer stops offering them.
   */
  async sweepExpiring(
    now = new Date(),
  ): Promise<{ warned: number; expired: number }> {
    const horizon = new Date(now.getTime() + EXPIRY_WARNING_MS);
    const rows = await this.db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.status, 'connected'),
          or(
            lt(socialAccounts.tokenExpiresAt, horizon),
            lt(socialAccounts.refreshExpiresAt, horizon),
          ),
        ),
      );

    const byOrg = new Map<
      string,
      { warn: AccountRow[]; expired: AccountRow[] }
    >();
    for (const row of rows) {
      const expires = connectionExpiresAt(row);
      if (!expires || expires > horizon) continue;
      const bucket = byOrg.get(row.organizationId) ?? { warn: [], expired: [] };
      if (expires <= now) bucket.expired.push(row);
      else if (!row.expiryNotifiedAt) bucket.warn.push(row);
      byOrg.set(row.organizationId, bucket);
    }

    let warned = 0;
    let expired = 0;
    for (const [organizationId, { warn, expired: gone }] of byOrg) {
      if (gone.length) {
        await this.db
          .update(socialAccounts)
          .set({
            status: 'expired',
            lastError: 'Sign-in expired',
            expiryNotifiedAt: now,
            updatedAt: now,
          })
          .where(
            inArray(
              socialAccounts.id,
              gone.map((r) => r.id),
            ),
          );
        expired += gone.length;
        await this.notifyOwners(
          organizationId,
          'Social account disconnected',
          `${describe(gone)} ${gone.length === 1 ? 'has' : 'have'} expired. Reconnect in Social Media → Settings so scheduled posts keep going out.`,
        );
      }
      if (warn.length) {
        await this.db
          .update(socialAccounts)
          .set({ expiryNotifiedAt: now })
          .where(
            inArray(
              socialAccounts.id,
              warn.map((r) => r.id),
            ),
          );
        warned += warn.length;
        const first = warn
          .map((r) => connectionExpiresAt(r))
          .filter((d): d is Date => Boolean(d))
          .sort((a, b) => a.getTime() - b.getTime())[0];
        await this.notifyOwners(
          organizationId,
          'Reconnect your social account soon',
          `${describe(warn)} stop${warn.length === 1 ? 's' : ''} working on ${first?.toDateString() ?? 'soon'}. Reconnect in Social Media → Settings to keep posting.`,
        );
      }
    }
    return { warned, expired };
  }

  private async notifyOwners(
    organizationId: string,
    title: string,
    content: string,
  ) {
    const rows = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
        ),
      );
    for (const { userId } of rows) {
      try {
        await this.notifications.createNotification(
          organizationId,
          userId,
          title,
          content,
          'workflow_alert',
          {
            event: 'social_account_expiry',
            link: '/dashboard/social?tab=settings',
          },
        );
      } catch (err) {
        this.logger.warn(
          `Social expiry notification failed: ${(err as Error).message}`,
        );
      }
    }
  }
}

function describe(rows: AccountRow[]): string {
  const names = rows.map((r) => `${PROVIDER_LABEL[r.provider]} “${r.name}”`);
  return names.length > 3
    ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
    : names.join(', ');
}
