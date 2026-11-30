import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { and, desc, eq, gte, lt, lte, sql, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  searchConsoleConnections,
  searchConsoleStats,
  websiteChecks,
} from '../../core/database/schema/marketing_growth.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { socialOAuthApps } from '../../core/database/schema/social.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  decryptToken,
  encryptToken,
} from '../social/accounts/social-crypto.util.js';
import { SocialContentService } from '../social/content/social-content.service.js';
import { MARKETING_OPS } from '../social/content/social-spend.service.js';
import { weekStartUtc } from '../social/growth/growth-audit.util.js';
import { extractPage } from './page-extract.util.js';
import { safeFetch } from './safe-fetch.util.js';
import {
  addDays,
  isoDate,
  searchOverview,
  searchTitle,
  syncRange,
  usableProperties,
  type SearchProperty,
  type StatRow,
} from './search-console.util.js';
import { splitBySite, type ApiRow } from './search-split.util.js';
import { sites } from '../../core/database/schema/sites.js';
import {
  TITLE_MAX,
  checkDescription,
  checkTitle,
  clip,
  descriptionWorthKeeping,
  templateDescription,
} from './website-fix.util.js';

const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/webmasters.readonly',
];
const STATE_TTL_SECONDS = 15 * 60;
const ROW_LIMIT = 25_000;
const KEEP_DAYS = 400;

type Connection = typeof searchConsoleConnections.$inferSelect;
interface GoogleApp {
  clientId: string;
  clientSecret: string;
  source: 'platform' | 'org';
}
interface OAuthState {
  organizationId: string;
  userId: string;
  source: 'platform' | 'org';
}

/** Off production, tests point Google's sign-in and API at local fakes. */
const testBase = (name: string) =>
  process.env.NODE_ENV !== 'production' ? process.env[name] : undefined;
const oauthBase = () =>
  testBase('GOOGLE_OAUTH_BASE_URL') || 'https://oauth2.googleapis.com';
const authUrl = () =>
  testBase('GOOGLE_OAUTH_BASE_URL')
    ? `${testBase('GOOGLE_OAUTH_BASE_URL')}/auth`
    : 'https://accounts.google.com/o/oauth2/v2/auth';
const apiBase = () =>
  testBase('SEARCH_CONSOLE_API_BASE_URL') ||
  'https://www.googleapis.com/webmasters/v3';

/** Google said the token is no good any more: the owner has to connect again. */
class ExpiredError extends Error {}

/**
 * G7.4: the business's Google Search Console, connected read-only (Google sign-in, which also
 * proves the website is theirs). A daily sync stores clicks, impressions and positions per page
 * and per search; the screen and the Monday brief read them, a sharp drop is told to the owner,
 * and pages Google shows that few click get a better title.
 */
@Injectable()
export class SearchConsoleService {
  private readonly logger = new Logger(SearchConsoleService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
    private readonly content: SocialContentService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private env(name: string): string {
    return (this.config.get<string>(name) || '').trim();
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

  redirectUri(): string {
    return `${this.urls().api}/api/search-console/oauth/callback`;
  }

  /**
   * Leadhood's Google app from the server env, else the Google app the business saved for
   * YouTube (the same Google project, with the Search Console API switched on).
   */
  private async appFor(
    organizationId: string,
    source?: 'platform' | 'org',
  ): Promise<GoogleApp | null> {
    if (source !== 'org') {
      const clientId =
        this.env('SEARCH_CONSOLE_CLIENT_ID') ||
        this.env('GOOGLE_CLIENT_ID') ||
        this.env('YOUTUBE_CLIENT_ID');
      const clientSecret =
        this.env('SEARCH_CONSOLE_CLIENT_SECRET') ||
        this.env('GOOGLE_CLIENT_SECRET') ||
        this.env('YOUTUBE_CLIENT_SECRET');
      if (clientId && clientSecret)
        return { clientId, clientSecret, source: 'platform' };
      if (source === 'platform') return null;
    }
    const [row] = await this.db
      .select()
      .from(socialOAuthApps)
      .where(
        and(
          eq(socialOAuthApps.organizationId, organizationId),
          eq(socialOAuthApps.provider, 'youtube'),
        ),
      );
    const secret = row ? decryptToken(row.clientSecretEnc) : null;
    return row && secret
      ? { clientId: row.clientId, clientSecret: secret, source: 'org' }
      : null;
  }

  private async connectionRow(organizationId: string) {
    const [c] = await this.db
      .select()
      .from(searchConsoleConnections)
      .where(eq(searchConsoleConnections.organizationId, organizationId));
    return c;
  }

  private view(c: Connection | undefined) {
    if (!c) return null;
    return {
      googleEmail: c.googleEmail,
      siteUrl: c.siteUrl,
      status: c.status,
      lastError: c.lastError,
      lastSyncedAt: c.lastSyncedAt,
      createdAt: c.createdAt,
    };
  }

  /** What the screen needs: is Google set up, and the connection (no tokens). */
  async status(organizationId: string) {
    const app = await this.appFor(organizationId);
    return {
      ready: Boolean(app),
      redirectUri: this.redirectUri(),
      connection: this.view(await this.connectionRow(organizationId)),
    };
  }

  // ---------------------------------------------------------------- connect

  async connectUrl(organizationId: string, userId: string) {
    const app = await this.appFor(organizationId);
    if (!app) {
      throw new BadRequestException(
        'Google sign-in is not set up on this server yet. Add the Google app keys (see the setup guide).',
      );
    }
    const state = randomBytes(24).toString('base64url');
    const payload: OAuthState = { organizationId, userId, source: app.source };
    await this.redis.set(
      `gsc:oauth:state:${state}`,
      JSON.stringify(payload),
      STATE_TTL_SECONDS,
    );
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: app.clientId,
      redirect_uri: this.redirectUri(),
      scope: SCOPES.join(' '),
      state,
      // offline + consent: Google only gives a refresh token on an explicit consent.
      access_type: 'offline',
      prompt: 'consent',
    });
    return { url: `${authUrl()}?${params.toString()}` };
  }

  /** Google sends the browser back here; we always answer with where to go next. */
  async handleCallback(query: {
    code?: string;
    state?: string;
    error?: string;
  }): Promise<string> {
    const back = (params: Record<string, string>) =>
      `${this.urls().frontend}/dashboard/website/search?${new URLSearchParams(params).toString()}`;
    const key = `gsc:oauth:state:${query.state || ''}`;
    const raw = query.state ? await this.redis.get(key) : null;
    if (raw) await this.redis.del(key); // single use
    const state = raw ? (JSON.parse(raw) as OAuthState) : null;
    if (!state) return back({ error: 'expired' });
    if (query.error || !query.code) {
      return back({
        error: /denied|cancel/i.test(query.error || '')
          ? 'cancelled'
          : 'failed',
      });
    }
    try {
      await this.completeConnection(state, query.code);
      return back({ connected: '1' });
    } catch (err) {
      this.logger.warn(
        `Search Console connect failed for ${state.organizationId}: ${(err as Error).message}`,
      );
      return back({ error: 'failed' });
    }
  }

  private async tokenRequest(body: Record<string, string>) {
    const res = await fetch(`${oauthBase()}/token`, {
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
      if (json.error === 'invalid_grant') {
        throw new ExpiredError(
          'Google no longer accepts this connection. Connect Search Console again.',
        );
      }
      throw new Error(
        json.error_description || json.error || `Google said ${res.status}`,
      );
    }
    return json;
  }

  private async completeConnection(state: OAuthState, code: string) {
    const app = await this.appFor(state.organizationId, state.source);
    if (!app) throw new Error('Google sign-in is not set up');
    const token = await this.tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri(),
      client_id: app.clientId,
      client_secret: app.clientSecret,
    });
    if (!token.access_token || !token.refresh_token) {
      throw new Error('Google did not give lasting access');
    }
    const values = {
      organizationId: state.organizationId,
      googleEmail: emailFromIdToken(token.id_token),
      clientSource: app.source,
      refreshTokenEnc: encryptToken(token.refresh_token),
      accessTokenEnc: encryptToken(token.access_token),
      accessExpiresAt: new Date(Date.now() + (token.expires_in ?? 3600) * 1000),
      siteUrl: null,
      status: 'pending' as const,
      lastError: null,
      lastSyncedAt: null,
      connectedBy: state.userId,
      updatedAt: new Date(),
    };
    await this.db
      .insert(searchConsoleConnections)
      .values(values)
      .onConflictDoUpdate({
        target: searchConsoleConnections.organizationId,
        set: values,
      });
    // A new Google account may see other numbers: start from a clean slate.
    await this.db
      .delete(searchConsoleStats)
      .where(eq(searchConsoleStats.organizationId, state.organizationId));
  }

  /** Refreshes in progress, so parallel calls share one (one connection per business). */
  private readonly refreshing = new Map<string, Promise<string>>();

  private accessToken(c: Connection): Promise<string> {
    const running = this.refreshing.get(c.id);
    if (running) return running;
    const next = this.freshToken(c).finally(() => this.refreshing.delete(c.id));
    this.refreshing.set(c.id, next);
    return next;
  }

  private async freshToken(c: Connection): Promise<string> {
    const cached = decryptToken(c.accessTokenEnc);
    if (
      cached &&
      c.accessExpiresAt &&
      c.accessExpiresAt.getTime() > Date.now() + 60_000
    ) {
      return cached;
    }
    const app = await this.appFor(c.organizationId, c.clientSource);
    const refresh = decryptToken(c.refreshTokenEnc);
    try {
      if (!app || !refresh) {
        throw new ExpiredError(
          'The Google app keys changed. Connect Search Console again.',
        );
      }
      const token = await this.tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: refresh,
        client_id: app.clientId,
        client_secret: app.clientSecret,
      });
      await this.db
        .update(searchConsoleConnections)
        .set({
          accessTokenEnc: encryptToken(token.access_token!),
          accessExpiresAt: new Date(
            Date.now() + (token.expires_in ?? 3600) * 1000,
          ),
          updatedAt: new Date(),
        })
        .where(eq(searchConsoleConnections.id, c.id));
      return token.access_token!;
    } catch (err) {
      if (err instanceof ExpiredError) await this.markExpired(c, err.message);
      throw err;
    }
  }

  private async markExpired(c: Connection, reason: string) {
    await this.db
      .update(searchConsoleConnections)
      .set({ status: 'expired', lastError: reason, updatedAt: new Date() })
      .where(eq(searchConsoleConnections.id, c.id));
  }

  private async api<T>(
    c: Connection,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const token = await this.accessToken(c);
    const res = await fetch(`${apiBase()}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const json = (await res.json().catch(() => ({}))) as T & {
      error?: { message?: string };
    };
    if (res.status === 401) {
      await this.markExpired(c, 'Google stopped accepting the connection.');
      throw new ExpiredError(
        'Google stopped accepting the connection. Connect Search Console again.',
      );
    }
    if (!res.ok) {
      throw new Error(
        json.error?.message || `Search Console said ${res.status}`,
      );
    }
    return json;
  }

  private async requireConnection(organizationId: string, needSite = true) {
    const c = await this.connectionRow(organizationId);
    if (!c)
      throw new BadRequestException('Connect Google Search Console first.');
    if (c.status === 'expired') {
      throw new BadRequestException(
        c.lastError || 'Connect Google Search Console again.',
      );
    }
    if (needSite && !c.siteUrl) {
      throw new BadRequestException(
        'Choose your website in Search Console first.',
      );
    }
    return c;
  }

  /** The person's Search Console sites they really have, the business's website first. */
  async properties(organizationId: string): Promise<SearchProperty[]> {
    const c = await this.requireConnection(organizationId, false);
    const out = await this.api<{ siteEntry?: SearchProperty[] }>(c, '/sites');
    const [check] = await this.db
      .select({ url: websiteChecks.url })
      .from(websiteChecks)
      .where(eq(websiteChecks.organizationId, organizationId))
      .orderBy(desc(websiteChecks.createdAt))
      .limit(1);
    return usableProperties(out.siteEntry ?? [], check?.url ?? null);
  }

  async chooseProperty(organizationId: string, siteUrl: string) {
    const list = await this.properties(organizationId);
    if (!list.some((p) => p.siteUrl === siteUrl)) {
      throw new BadRequestException(
        'This Google account does not manage that website in Search Console.',
      );
    }
    const c = await this.requireConnection(organizationId, false);
    if (c.siteUrl !== siteUrl) {
      await this.db
        .delete(searchConsoleStats)
        .where(eq(searchConsoleStats.organizationId, organizationId));
    }
    await this.db
      .update(searchConsoleConnections)
      .set({
        siteUrl,
        status: 'connected',
        lastSyncedAt: null,
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(searchConsoleConnections.id, c.id));
    try {
      await this.sync(organizationId);
    } catch (err) {
      // Saved with the error; the daily sync or "Refresh" tries again.
      this.logger.warn(`First sync failed: ${(err as Error).message}`);
    }
    return this.status(organizationId);
  }

  async disconnect(organizationId: string) {
    const c = await this.connectionRow(organizationId);
    if (!c) return { ok: true };
    const refresh = decryptToken(c.refreshTokenEnc);
    if (refresh) {
      // Best effort: the owner can also remove access in their Google account.
      await fetch(
        `${oauthBase()}/revoke?token=${encodeURIComponent(refresh)}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(10_000),
        },
      ).catch(() => undefined);
    }
    await this.db
      .delete(searchConsoleConnections)
      .where(eq(searchConsoleConnections.id, c.id));
    await this.db
      .delete(searchConsoleStats)
      .where(eq(searchConsoleStats.organizationId, organizationId));
    return { ok: true };
  }

  // ---------------------------------------------------------------- numbers

  private async query(
    c: Connection,
    body: Record<string, unknown>,
  ): Promise<
    { keys: string[]; clicks: number; impressions: number; position: number }[]
  > {
    const rows: {
      keys: string[];
      clicks: number;
      impressions: number;
      position: number;
    }[] = [];
    for (let page = 0; page < 4; page++) {
      const out = await this.api<{ rows?: typeof rows }>(
        c,
        `/sites/${encodeURIComponent(c.siteUrl!)}/searchAnalytics/query`,
        { ...body, rowLimit: ROW_LIMIT, startRow: page * ROW_LIMIT },
      );
      rows.push(...(out.rows ?? []));
      if ((out.rows?.length ?? 0) < ROW_LIMIT) break;
    }
    return rows;
  }

  /** Reads the days Google has numbers for into the database (replacing those days). */
  async sync(organizationId: string, now = new Date()) {
    const c = await this.requireConnection(organizationId);
    const { startDate, endDate } = syncRange(now, c.lastSyncedAt);
    try {
      // All three finish before a failure is reported, so none is left running after it.
      const settled = await Promise.allSettled([
        this.query(c, { startDate, endDate, dimensions: ['date', 'page'] }),
        this.query(c, { startDate, endDate, dimensions: ['date', 'query'] }),
        // G9.6: which searches each page (blog post) is shown for.
        this.query(c, {
          startDate,
          endDate,
          dimensions: ['date', 'page', 'query'],
        }),
      ]);
      const failed = settled.find((r) => r.status === 'rejected');
      if (failed) throw failed.reason;
      const [pages, queries, pageQueries] = settled.map((r) =>
        r.status === 'fulfilled' ? r.value : [],
      );
      const toRow =
        (kind: 'page' | 'query') => (r: (typeof pages)[number]) => ({
          organizationId,
          date: r.keys[0],
          kind,
          key: r.keys[1].slice(0, 1000),
          clicks: Math.round(r.clicks),
          impressions: Math.round(r.impressions),
          position: r.position,
        });
      const rows = [
        ...pages.map(toRow('page')),
        ...queries.map(toRow('query')),
        ...pageQueries.map((r) => ({
          organizationId,
          date: r.keys[0],
          kind: 'pq' as const,
          key: `${r.keys[2]}\t${r.keys[1]}`.slice(0, 1000),
          clicks: Math.round(r.clicks),
          impressions: Math.round(r.impressions),
          position: r.position,
        })),
      ];
      await this.replaceRows(organizationId, startDate, endDate, rows);
      await this.db
        .update(searchConsoleConnections)
        .set({ lastSyncedAt: now, lastError: null, updatedAt: new Date() })
        .where(eq(searchConsoleConnections.id, c.id));
      return { startDate, endDate, rows: rows.length };
    } catch (err) {
      if (!(err instanceof ExpiredError)) {
        await this.db
          .update(searchConsoleConnections)
          .set({ lastError: (err as Error).message.slice(0, 500) })
          .where(eq(searchConsoleConnections.id, c.id));
      }
      throw new BadRequestException(
        `Could not read Search Console: ${(err as Error).message}`,
      );
    }
  }

  /** Replaces one business's rows for a date range (and drops rows older than KEEP_DAYS). */
  private async replaceRows(
    organizationId: string,
    startDate: string,
    endDate: string,
    rows: (typeof searchConsoleStats.$inferInsert)[],
  ) {
    await this.db.transaction(async (tx) => {
      await tx
        .delete(searchConsoleStats)
        .where(
          and(
            eq(searchConsoleStats.organizationId, organizationId),
            gte(searchConsoleStats.date, startDate),
            lte(searchConsoleStats.date, endDate),
          ),
        );
      for (let i = 0; i < rows.length; i += 2000) {
        await tx
          .insert(searchConsoleStats)
          .values(rows.slice(i, i + 2000))
          .onConflictDoNothing();
      }
      await tx
        .delete(searchConsoleStats)
        .where(
          and(
            eq(searchConsoleStats.organizationId, organizationId),
            lt(searchConsoleStats.date, addDays(endDate, -KEEP_DAYS)),
          ),
        );
    });
  }

  // ------------------------------------------------- Leadhood's own Search Console (G9.6)

  /**
   * Leadhood's own Search Console property for the sites root domain (sc-domain:…), read with a
   * refresh token of Leadhood's Google account and the platform Google app. Off until all set.
   */
  private platformSetup() {
    const property = this.env('PLATFORM_SEARCH_CONSOLE_PROPERTY');
    const refresh = this.env('PLATFORM_SEARCH_CONSOLE_REFRESH_TOKEN');
    const root = this.env('SITES_ROOT_DOMAIN');
    return property && refresh && root ? { property, refresh, root } : null;
  }

  private async platformToken(refresh: string): Promise<string> {
    const key = 'search-console:platform:access';
    const cached = await this.redis.get(key);
    if (cached) return cached;
    const app = await this.appFor('', 'platform');
    if (!app) throw new Error('The platform Google app keys are not set');
    const token = await this.tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: refresh,
      client_id: app.clientId,
      client_secret: app.clientSecret,
    });
    await this.redis.set(
      key,
      token.access_token!,
      Math.max(60, (token.expires_in ?? 3600) - 120),
    );
    return token.access_token!;
  }

  private async platformQuery(
    setup: { property: string; refresh: string },
    body: Record<string, unknown>,
  ) {
    const token = await this.platformToken(setup.refresh);
    const rows: ApiRow[] = [];
    for (let page = 0; page < 8; page++) {
      const res = await fetch(
        `${apiBase()}/sites/${encodeURIComponent(setup.property)}/searchAnalytics/query`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            ...body,
            rowLimit: ROW_LIMIT,
            startRow: page * ROW_LIMIT,
          }),
          signal: AbortSignal.timeout(60_000),
        },
      );
      const json = (await res.json().catch(() => ({}))) as {
        rows?: ApiRow[];
        error?: { message?: string };
      };
      if (!res.ok)
        throw new Error(
          json.error?.message || `Search Console said ${res.status}`,
        );
      rows.push(...(json.rows ?? []));
      if ((json.rows?.length ?? 0) < ROW_LIMIT) break;
    }
    return rows;
  }

  /**
   * Reads Leadhood's own Search Console and gives each Leadhood site its numbers (by subdomain).
   * Businesses with their own connected Search Console keep their own numbers instead.
   */
  async syncPlatform(now = new Date()) {
    const setup = this.platformSetup();
    if (!setup) return { configured: false, sites: 0 };
    const lastKey = 'search-console:platform:last-sync';
    const last = await this.redis.get(lastKey);
    const { startDate, endDate } = syncRange(now, last ? new Date(last) : null);
    const [pages, pageQueries] = await Promise.all([
      this.platformQuery(setup, {
        startDate,
        endDate,
        dimensions: ['date', 'page'],
      }),
      this.platformQuery(setup, {
        startDate,
        endDate,
        dimensions: ['date', 'page', 'query'],
      }),
    ]);
    const bySite = splitBySite(pages, pageQueries, setup.root);
    if (!bySite.size) {
      await this.redis.set(lastKey, now.toISOString());
      return { configured: true, sites: 0 };
    }
    const siteRows = await this.db
      .select({
        subdomain: sites.subdomain,
        organizationId: sites.organizationId,
      })
      .from(sites)
      .where(inArray(sites.subdomain, [...bySite.keys()]));
    const own = new Set(
      (
        await this.db
          .select({ organizationId: searchConsoleConnections.organizationId })
          .from(searchConsoleConnections)
          .where(eq(searchConsoleConnections.status, 'connected'))
      ).map((r) => r.organizationId),
    );
    let written = 0;
    for (const site of siteRows) {
      if (own.has(site.organizationId)) continue;
      const rows = (bySite.get(site.subdomain) ?? []).map((r) => ({
        ...r,
        organizationId: site.organizationId,
      }));
      await this.replaceRows(site.organizationId, startDate, endDate, rows);
      written += 1;
    }
    await this.redis.set(lastKey, now.toISOString());
    return { configured: true, sites: written };
  }

  private async rows(organizationId: string, days: number): Promise<StatRow[]> {
    const since = addDays(isoDate(new Date()), -days);
    const rows = await this.db
      .select({
        date: searchConsoleStats.date,
        kind: searchConsoleStats.kind,
        key: searchConsoleStats.key,
        clicks: searchConsoleStats.clicks,
        impressions: searchConsoleStats.impressions,
        position: searchConsoleStats.position,
      })
      .from(searchConsoleStats)
      .where(
        and(
          eq(searchConsoleStats.organizationId, organizationId),
          gte(searchConsoleStats.date, since),
          inArray(searchConsoleStats.kind, ['page', 'query']),
        ),
      );
    return rows;
  }

  async overview(organizationId: string) {
    const status = await this.status(organizationId);
    if (status.connection?.status !== 'connected') {
      // G9.6: a Leadhood site gets numbers from Leadhood's own Search Console.
      const rows = this.platformSetup()
        ? await this.rows(organizationId, 120)
        : [];
      return rows.length
        ? {
            ...status,
            overview: searchOverview(rows),
            source: 'platform' as const,
          }
        : { ...status, overview: null, source: null };
    }
    return {
      ...status,
      overview: searchOverview(await this.rows(organizationId, 120)),
      source: 'own' as const,
    };
  }

  /** The daily job: sync every connected business, and tell owners about sharp drops. */
  async syncDue(now = new Date()) {
    const due = await this.db
      .select()
      .from(searchConsoleConnections)
      .where(eq(searchConsoleConnections.status, 'connected'));
    let synced = 0;
    for (const c of due) {
      try {
        await this.sync(c.organizationId, now);
        synced += 1;
        await this.alertDrops(c, now);
      } catch (err) {
        this.logger.warn(
          `Search Console sync failed for ${c.organizationId}: ${(err as Error).message}`,
        );
      }
    }
    let platform: Awaited<ReturnType<typeof this.syncPlatform>> | null = null;
    try {
      platform = await this.syncPlatform(now);
    } catch (err) {
      this.logger.warn(
        `Platform Search Console sync failed: ${(err as Error).message}`,
      );
    }
    return { synced, of: due.length, platform };
  }

  private async alertDrops(c: Connection, now: Date) {
    const week = weekStartUtc(now);
    if (c.lastAlertWeek === week) return false;
    const { drops } = searchOverview(await this.rows(c.organizationId, 40));
    const page = drops.pages[0];
    if (!drops.site && !page) return false;
    const path = (u: string) => u.replace(/^https?:\/\/[^/]+/, '') || '/';
    const text = drops.site
      ? `Clicks from Google fell to ${drops.site.clicks} this week, from ${drops.site.previousClicks} the week before.${page ? ` Biggest fall: ${path(page.key)}.` : ''}`
      : `${path(page.key)} got ${page.clicks} clicks from Google this week, down from ${page.previousClicks}.`;
    const owners = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, c.organizationId),
          sql`${organizationMemberships.role} IN ('owner', 'admin')`,
        ),
      );
    for (const { userId } of owners) {
      await this.notifications
        .createNotification(
          c.organizationId,
          userId,
          'Fewer people found you on Google',
          text,
          'workflow_alert',
          { event: 'search_console_drop', link: '/dashboard/website/search' },
        )
        .catch((err: Error) =>
          this.logger.warn(`Drop alert not sent: ${err.message}`),
        );
    }
    await this.db
      .update(searchConsoleConnections)
      .set({ lastAlertWeek: week })
      .where(eq(searchConsoleConnections.id, c.id));
    return true;
  }

  // ---------------------------------------------------------------- better titles

  /**
   * A new title and description for a page Google shows but few click, written for what
   * people actually search, from the page's own words.
   */
  async suggestTitle(organizationId: string, pageUrl: string) {
    const c = await this.requireConnection(organizationId);
    // Only pages from the business's own Search Console numbers.
    const [known] = await this.db
      .select({ key: searchConsoleStats.key })
      .from(searchConsoleStats)
      .where(
        and(
          eq(searchConsoleStats.organizationId, organizationId),
          eq(searchConsoleStats.kind, 'page'),
          eq(searchConsoleStats.key, pageUrl),
        ),
      )
      .limit(1);
    if (!known)
      throw new NotFoundException('This page is not in your Google numbers.');

    const end = addDays(isoDate(new Date()), -2);
    const out = await this.query(c, {
      startDate: addDays(end, -27),
      endDate: end,
      dimensions: ['query'],
      dimensionFilterGroups: [
        {
          filters: [
            { dimension: 'page', operator: 'equals', expression: pageUrl },
          ],
        },
      ],
    });
    const queries = out
      .sort((a, b) => b.impressions - a.impressions)
      .slice(0, 8)
      .map((q) => ({
        query: q.keys[0],
        impressions: Math.round(q.impressions),
        clicks: Math.round(q.clicks),
      }));

    let page = { title: '', description: '', h1: '', excerpt: '' };
    try {
      const fetched = await safeFetch(pageUrl);
      if (fetched.body) {
        const f = extractPage(fetched.body, fetched.finalUrl, fetched.status);
        page = {
          title: f.title,
          description: f.description,
          h1: f.h1[0] ?? '',
          excerpt: f.excerpt,
        };
      }
    } catch (err) {
      this.logger.warn(`Could not read ${pageUrl}: ${(err as Error).message}`);
    }

    const ctx = await this.content.buildContext(organizationId);
    const business = ctx.businessName;
    const fromSearch = queries
      .map((q) => searchTitle(q.query, business))
      .find(Boolean);
    const fallbackTitle = clip(
      fromSearch ?? (page.title || business),
      TITLE_MAX,
    );
    // Without the AI, a good description already on the page stays as it is.
    const fallbackDescription = descriptionWorthKeeping(page.description)
      ? page.description
      : templateDescription(
          {
            url: pageUrl,
            title: page.title,
            description: page.description,
            h1: page.h1,
            excerpt: page.excerpt,
            reasons: [],
          },
          business,
        );
    let draft: { title?: string; description?: string } | null = null;
    try {
      await this.content.assertBudget(organizationId);
      draft = await this.ai.generateStructured<{
        title: string;
        description: string;
      }>(
        organizationId,
        MARKETING_OPS.siteFixes,
        [
          `Business: ${business}.`,
          'Google shows this page to many people but few click it. Write a new title (at most 60 characters) and search description (120–155 characters) that match what people search for, so more of them click.',
          'Put the words people search first. Use only what the page says: no prices, years or claims that are not in it. No "best", "leading", "one-stop" or similar.',
          '',
          `URL: ${pageUrl}`,
          `Current title: ${page.title || '(none)'}`,
          `Current description: ${page.description || '(none)'}`,
          `Main heading: ${page.h1 || '(none)'}`,
          `Page text: ${page.excerpt.slice(0, 500) || '(none)'}`,
          `What people search (impressions): ${queries.map((q) => `${q.query} (${q.impressions})`).join('; ') || '(unknown)'}`,
        ].join('\n'),
        {
          type: 'object',
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
          },
          required: ['title', 'description'],
        },
        'You write Google titles and search descriptions for a small business website. Plain words, only what the page itself says.',
        'low',
      );
    } catch (err) {
      this.logger.warn(
        `Search title by template for ${organizationId}: ${(err as Error).message}`,
      );
    }
    const title = checkTitle(
      draft?.title,
      fallbackTitle,
      business,
      false,
      ctx.bannedPhrases,
    );
    const description = checkDescription(
      draft?.description,
      fallbackDescription,
      ctx.bannedPhrases,
    );
    return {
      url: pageUrl,
      current: { title: page.title, description: page.description },
      title: title.text,
      description: description.text,
      queries,
      source:
        title.ok && description.ok ? ('ai' as const) : ('template' as const),
    };
  }
}

/** The email in Google's ID token (it came straight from Google's token endpoint). */
export function emailFromIdToken(idToken: string | undefined): string | null {
  try {
    const payload = JSON.parse(
      Buffer.from((idToken ?? '').split('.')[1] ?? '', 'base64url').toString(
        'utf8',
      ),
    ) as { email?: string };
    return typeof payload.email === 'string'
      ? payload.email.slice(0, 320)
      : null;
  } catch {
    return null;
  }
}
