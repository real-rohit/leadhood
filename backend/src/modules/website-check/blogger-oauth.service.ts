import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { websiteConnections } from '../../core/database/schema/marketing_growth.js';
import {
  decryptToken,
  encryptToken,
} from '../social/accounts/social-crypto.util.js';
import { BLOGGER_SCOPE, BloggerSite } from './blogger-site.js';
import { emailFromIdToken } from './search-console.service.js';
import { WebsiteApiError } from './website-platforms.js';

const STATE_TTL_SECONDS = 15 * 60;
const SCOPES = ['openid', 'email', BLOGGER_SCOPE];

/** Off production, tests point Google's sign-in at a local fake. */
const testBase = () =>
  process.env.NODE_ENV !== 'production'
    ? process.env.GOOGLE_OAUTH_BASE_URL
    : undefined;
const tokenUrl = () => `${testBase() || 'https://oauth2.googleapis.com'}/token`;
const authUrl = () =>
  testBase()
    ? `${testBase()}/auth`
    : 'https://accounts.google.com/o/oauth2/v2/auth';

interface State {
  organizationId: string;
  userId: string;
}

/**
 * G11.5: Blogger is connected with the owner's Google sign-in (Leadhood's Google app, the same
 * one as Search Console, with the Blogger API switched on). The refresh token is kept
 * encrypted on the website connection; access tokens are refreshed when needed.
 */
@Injectable()
export class BloggerOAuthService {
  private readonly logger = new Logger(BloggerOAuthService.name);
  private readonly tokens = new Map<string, { token: string; until: number }>();

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private env(name: string) {
    return (this.config.get<string>(name) || process.env[name] || '').trim();
  }

  private app() {
    const clientId =
      this.env('BLOGGER_CLIENT_ID') ||
      this.env('SEARCH_CONSOLE_CLIENT_ID') ||
      this.env('GOOGLE_CLIENT_ID');
    const clientSecret =
      this.env('BLOGGER_CLIENT_SECRET') ||
      this.env('SEARCH_CONSOLE_CLIENT_SECRET') ||
      this.env('GOOGLE_CLIENT_SECRET');
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  }

  private urls() {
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

  redirectUri() {
    return `${this.urls().api}/api/blogger/oauth/callback`;
  }

  get ready() {
    return Boolean(this.app());
  }

  async connectUrl(organizationId: string, userId: string) {
    const app = this.app();
    if (!app)
      throw new BadRequestException(
        'Google sign-in is not set up on this server yet (the same Google app as Search Console).',
      );
    const state = randomBytes(24).toString('base64url');
    await this.redis.set(
      `blogger:oauth:state:${state}`,
      JSON.stringify({ organizationId, userId } satisfies State),
      STATE_TTL_SECONDS,
    );
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: app.clientId,
      redirect_uri: this.redirectUri(),
      scope: SCOPES.join(' '),
      state,
      access_type: 'offline',
      prompt: 'consent',
    });
    return { url: `${authUrl()}?${params.toString()}` };
  }

  private async tokenRequest(body: Record<string, string>) {
    const res = await fetch(tokenUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      id_token?: string;
      error?: string;
      error_description?: string;
    };
    if (!res.ok) {
      if (json.error === 'invalid_grant')
        throw new WebsiteApiError(
          'Google no longer accepts this Blogger sign-in. Connect Blogger again.',
          'auth',
        );
      throw new Error(
        json.error_description || json.error || `Google said ${res.status}`,
      );
    }
    return json;
  }

  /** Google sends the browser back here; the answer is where to go next. */
  async handleCallback(query: {
    code?: string;
    state?: string;
    error?: string;
  }): Promise<string> {
    const back = (params: Record<string, string>) =>
      `${this.urls().frontend}/dashboard/website/blog?${new URLSearchParams(params).toString()}`;
    const key = `blogger:oauth:state:${query.state || ''}`;
    const raw = query.state ? await this.redis.get(key) : null;
    if (raw) await this.redis.del(key); // single use
    const state = raw ? (JSON.parse(raw) as State) : null;
    if (!state) return back({ blogger: 'expired' });
    if (query.error || !query.code)
      return back({
        blogger: /denied|cancel/i.test(query.error || '')
          ? 'cancelled'
          : 'failed',
      });
    try {
      const blogs = await this.complete(state, query.code);
      return back({ blogger: blogs ? 'connected' : 'no_blog' });
    } catch (err) {
      this.logger.warn(
        `Blogger connect failed for ${state.organizationId}: ${(err as Error).message}`,
      );
      return back({ blogger: 'failed' });
    }
  }

  /** Saves the connection on the first blog (the owner can switch); 0 when the account has none. */
  private async complete(state: State, code: string): Promise<number> {
    const app = this.app();
    if (!app) throw new Error('Google sign-in is not set up');
    const token = await this.tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri(),
      client_id: app.clientId,
      client_secret: app.clientSecret,
    });
    if (!token.access_token || !token.refresh_token)
      throw new Error('Google did not give lasting access');
    const access = token.access_token;
    const blogs = await new BloggerSite('0', () =>
      Promise.resolve(access),
    ).blogs();
    if (!blogs.length) return 0;
    const blog = blogs[0];
    const values = {
      organizationId: state.organizationId,
      platform: 'blogger' as const,
      siteUrl: blog.url,
      apiBase: blog.id,
      account: blog.name.slice(0, 200),
      secretEnc: encryptToken(token.refresh_token),
      seoPlugin: null,
      settings: { blogger: { email: emailFromIdToken(token.id_token), blogs } },
      status: 'connected' as const,
      lastError: null,
      connectedBy: state.userId,
      updatedAt: new Date(),
    };
    const [saved] = await this.db
      .insert(websiteConnections)
      .values(values)
      .onConflictDoUpdate({
        target: websiteConnections.organizationId,
        set: values,
      })
      .returning();
    this.tokens.set(saved.id, {
      token: access,
      until: Date.now() + ((token.expires_in ?? 3600) - 120) * 1000,
    });
    return blogs.length;
  }

  /** A working access token for a Blogger connection (refreshed when old). */
  async accessToken(connection: {
    id: string;
    secretEnc: string;
  }): Promise<string> {
    const cached = this.tokens.get(connection.id);
    if (cached && cached.until > Date.now()) return cached.token;
    const app = this.app();
    const refresh = decryptToken(connection.secretEnc);
    if (!app || !refresh)
      throw new WebsiteApiError('Connect Blogger again.', 'auth');
    const token = await this.tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: refresh,
      client_id: app.clientId,
      client_secret: app.clientSecret,
    });
    if (!token.access_token)
      throw new WebsiteApiError(
        'Google did not give access. Connect Blogger again.',
        'auth',
      );
    this.tokens.set(connection.id, {
      token: token.access_token,
      until: Date.now() + ((token.expires_in ?? 3600) - 120) * 1000,
    });
    return token.access_token;
  }

  /** Switches the connection to another of the account's blogs. */
  async pickBlog(organizationId: string, blogId: string) {
    const [c] = await this.db
      .select()
      .from(websiteConnections)
      .where(eq(websiteConnections.organizationId, organizationId));
    const blog =
      c?.platform === 'blogger'
        ? c.settings?.blogger?.blogs.find((b) => b.id === blogId)
        : null;
    if (!c || !blog)
      throw new BadRequestException(
        'Pick one of the blogs this Google account can post on.',
      );
    await this.db
      .update(websiteConnections)
      .set({
        apiBase: blog.id,
        siteUrl: blog.url,
        account: blog.name.slice(0, 200),
        updatedAt: new Date(),
      })
      .where(eq(websiteConnections.id, c.id));
    return { ok: true };
  }
}
