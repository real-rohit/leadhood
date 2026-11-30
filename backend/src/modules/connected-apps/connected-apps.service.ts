import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  mcpAppCalls,
  mcpAppConnections,
} from '../../core/database/schema/mcp_apps.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { platformSettings } from '../../core/database/schema/platform_settings.js';
import { users } from '../../core/database/schema/users.js';
import { encryptToken } from '../social/accounts/social-crypto.util.js';
import {
  CONNECTED_APP_PROVIDERS,
  findProvider,
  providerDefaults,
  type ConnectedAppProvider,
} from './connected-apps.providers.js';
import {
  authServerMetadataUrls,
  cleanSettingsPatch,
  CONNECTED_APPS_SHARED_KEY,
  expiresAtFrom,
  isUuidLike,
  parseSharedConnectedApps,
  pkcePair,
  PLATFORM_ONLY_CONNECTED_APPS,
  protectedResourceMetadataUrls,
  resourceFor,
} from './connected-apps.util.js';
import {
  McpAppBlockedError,
  McpAppClient,
  McpAppReconnectError,
} from './mcp-app.client.js';

const STATE_TTL_SECONDS = 10 * 60;
const CLIENT_CACHE_SECONDS = 30 * 24 * 3600;
const HTTP_TIMEOUT_MS = 20_000;
const MANAGER_ROLES = new Set(['owner', 'admin', 'super_admin']);

export type ConnectedAppActor = { userId: string | null; role: string };

interface AuthServer {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string | null;
  revocationEndpoint: string | null;
  userinfoEndpoint: string | null;
  /** Server accepts an HTTPS URL to our client metadata document as client_id. */
  clientMetadataDocument: boolean;
}

interface RegisteredClient {
  clientId: string;
  clientSecret: string | null;
}

interface OAuthState {
  organizationId: string;
  userId: string | null;
  provider: string;
  verifier: string;
  client: RegisteredClient;
  server: AuthServer;
  /** sha256 of the browser binding; the callback must come from the browser holding it. */
  bindingHash: string;
  authorizeUrl: string;
}

const BIND_COOKIE = 'mcpapps_bind';
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/** What other organizations see of the platform-shared connection: the account, never tokens. */
export function publicSharedConnection(
  p: ConnectedAppProvider,
  c: typeof mcpAppConnections.$inferSelect,
) {
  return {
    status: c.status,
    enabled: c.enabled,
    accountName: c.accountName,
    accountEmail: c.accountEmail,
    settings: { ...providerDefaults(p), ...(c.settings ?? {}) },
    tools: c.tools ?? [],
  };
}

/** Reads one cookie from a raw Cookie header. */
function readCookie(header: string | undefined, name: string): string | null {
  for (const part of String(header || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** Settings → Connected Apps: the CRM's OAuth connections to outside MCP services. */
@Injectable()
export class ConnectedAppsService {
  private readonly logger = new Logger(ConnectedAppsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
    private readonly client: McpAppClient,
  ) {}

  private get db() {
    return this.database.db;
  }

  private env(name: string): string {
    return (this.config.get<string>(name) || '').trim();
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

  redirectUri(): string {
    return `${this.urls().api}/api/connected-apps/oauth/callback`;
  }

  /** Where our OAuth client metadata document is served; also our client_id where supported. */
  clientMetadataUrl(): string {
    return `${this.urls().api}/api/connected-apps/oauth/client-metadata.json`;
  }

  /**
   * OAuth Client ID Metadata Document: the service fetches this URL to learn our name and
   * redirect URL. Public and the same for every org — it holds no secrets.
   */
  clientMetadataDocument() {
    return {
      client_id: this.clientMetadataUrl(),
      client_name: 'Leadhood',
      client_uri: this.urls().frontend,
      redirect_uris: [this.redirectUri()],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  canManage(role: string | null | undefined): boolean {
    return MANAGER_ROLES.has(String(role || ''));
  }

  private assertManager(actor: ConnectedAppActor, what: string) {
    if (!this.canManage(actor.role)) {
      throw new ForbiddenException(`Only the owner or an admin can ${what}`);
    }
  }

  private providerOr404(key: string): ConnectedAppProvider {
    const p = findProvider(key);
    if (!p) throw new NotFoundException('Unknown connected app');
    return p;
  }

  // ---------------------------------------------------------------- overview

  /**
   * Every known service with this org's connection (no secrets). A service the org has not
   * connected itself may be on the platform-shared connection (`sharedFromPlatform`): then
   * `sharedConnection` names that account. `sharedWithEveryone`: this org's own connection is
   * the one Leadhood shares with every organization.
   */
  async overview(organizationId: string, role: string) {
    const rows = await this.db
      .select({
        conn: mcpAppConnections,
        connectedByName: users.name,
      })
      .from(mcpAppConnections)
      .leftJoin(users, eq(users.id, mcpAppConnections.connectedBy))
      .where(eq(mcpAppConnections.organizationId, organizationId));
    const byProvider = new Map(rows.map((r) => [r.conn.provider, r]));
    const shared = await this.client.sharedSources();
    const providers = [];
    for (const p of CONNECTED_APP_PROVIDERS) {
      const platformOnly = PLATFORM_ONLY_CONNECTED_APPS.has(p.key);
      const sourceOrg = shared[p.key]?.organizationId ?? null;
      // A platform-only service: an org's own old row is never used, so it is not shown either.
      const row = platformOnly && sourceOrg !== organizationId ? undefined : byProvider.get(p.key);
      let sharedConnection: ReturnType<typeof publicSharedConnection> | null = null;
      if (!row && sourceOrg && sourceOrg !== organizationId) {
        const src = await this.client.ownConnection(sourceOrg, p.key);
        if (src) sharedConnection = publicSharedConnection(p, src);
      }
      providers.push({
        key: p.key,
        name: p.name,
        website: p.website,
        mcpUrl: p.mcpUrl,
        settingsFields: p.settings,
        allowedTools: p.allowedTools,
        connection: row ? this.publicConnection(p, row.conn, row.connectedByName) : null,
        sharedFromPlatform: !!sharedConnection,
        sharedConnection,
        sharedWithEveryone: !!row && sourceOrg === organizationId,
        platformOnly,
      });
    }
    return { canManage: this.canManage(role), providers };
  }

  private publicConnection(
    p: ConnectedAppProvider,
    c: typeof mcpAppConnections.$inferSelect,
    connectedByName: string | null,
  ) {
    return {
      id: c.id,
      status: c.status,
      enabled: c.enabled,
      accountName: c.accountName,
      accountEmail: c.accountEmail,
      settings: { ...providerDefaults(p), ...(c.settings ?? {}) },
      tools: c.tools ?? [],
      toolsFetchedAt: c.toolsFetchedAt,
      lastUsedAt: c.lastUsedAt,
      lastError: c.lastError,
      connectedByName,
      createdAt: c.createdAt,
    };
  }

  async get(organizationId: string, role: string, providerKey: string) {
    const p = this.providerOr404(providerKey);
    const all = await this.overview(organizationId, role);
    const item = all.providers.find((x) => x.key === p.key)!;
    return {
      ...item,
      canManage: all.canManage,
      activity: await this.activity(organizationId, p.key, 20),
    };
  }

  /**
   * Calls made with this org's connection (all callers, also other orgs on a shared one), or,
   * when the org uses the platform-shared connection, only this org's calls on it.
   */
  async activity(organizationId: string, providerKey: string, limit = 50) {
    const p = this.providerOr404(providerKey);
    const own = await this.client.ownConnection(organizationId, p.key);
    const conn = own ?? (await this.client.connection(organizationId, p.key));
    const where =
      conn && conn.organizationId !== organizationId
        ? and(
            eq(mcpAppCalls.organizationId, conn.organizationId),
            eq(mcpAppCalls.provider, p.key),
            sql`${mcpAppCalls.details}->>'callerOrganizationId' = ${organizationId}`,
          )
        : and(
            eq(mcpAppCalls.organizationId, organizationId),
            eq(mcpAppCalls.provider, p.key),
          );
    return this.db
      .select({
        id: mcpAppCalls.id,
        toolName: mcpAppCalls.toolName,
        success: mcpAppCalls.success,
        errorMessage: mcpAppCalls.errorMessage,
        durationMs: mcpAppCalls.durationMs,
        details: mcpAppCalls.details,
        userName: users.name,
        createdAt: mcpAppCalls.createdAt,
      })
      .from(mcpAppCalls)
      .leftJoin(users, eq(users.id, mcpAppCalls.userId))
      .where(where)
      .orderBy(desc(mcpAppCalls.createdAt))
      .limit(Math.min(Math.max(Number(limit) || 50, 1), 200));
  }

  // ---------------------------------------------------------------- connect

  async connectUrl(
    organizationId: string,
    actor: ConnectedAppActor,
    providerKey: string,
  ): Promise<{ url: string }> {
    this.assertManager(actor, 'connect apps');
    const p = this.providerOr404(providerKey);
    if (PLATFORM_ONLY_CONNECTED_APPS.has(p.key)) {
      const source = (await this.client.sharedSources())[p.key]?.organizationId;
      if (source && source !== organizationId) {
        throw new ForbiddenException(
          `${p.name} runs on the Leadhood account for every organization. Your own avatars stay private to your organization.`,
        );
      }
    }
    const server = await this.discover(p);
    const client = await this.registeredClient(p, server);
    const { verifier, challenge } = pkcePair();
    const state = randomBytes(24).toString('base64url');
    const binding = randomBytes(24).toString('base64url');
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: client.clientId,
      redirect_uri: this.redirectUri(),
      state,
      scope: p.scopes.join(' '),
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: resourceFor(p.mcpUrl),
    });
    const payload: OAuthState = {
      organizationId,
      userId: actor.userId,
      provider: p.key,
      verifier,
      client,
      server,
      bindingHash: sha256(binding),
      authorizeUrl: `${server.authorizationEndpoint}?${params.toString()}`,
    };
    await this.redis.set(
      `mcpapps:oauth:state:${state}`,
      JSON.stringify(payload),
      STATE_TTL_SECONDS,
    );
    // The browser first visits our own /start, which pins the sign-in to it with a cookie.
    const start = new URLSearchParams({ state, b: binding });
    return { url: `${this.urls().api}/api/connected-apps/oauth/start?${start.toString()}` };
  }

  /**
   * Step between Connect and the service's sign-in page: checks the one-time binding, sets it
   * as an HttpOnly cookie on our API host and sends the browser on. Only that browser can then
   * finish the sign-in, so a stolen callback link can't connect someone else's account.
   */
  async startSignIn(query: { state?: string; b?: string }): Promise<{ url: string; cookie?: string }> {
    const fail = (msg: string) => ({
      url: `${this.urls().frontend}/dashboard/settings/organization/connected-apps?${new URLSearchParams({ connect_error: msg })}`,
    });
    const raw = query.state ? await this.redis.get(`mcpapps:oauth:state:${query.state}`) : null;
    const state = raw ? (JSON.parse(raw) as OAuthState) : null;
    if (!state || !query.b || sha256(query.b) !== state.bindingHash) {
      return fail('The sign-in link expired. Please try again.');
    }
    const secure = this.urls().api.startsWith('https://') ? '; Secure' : '';
    return {
      url: state.authorizeUrl,
      cookie: `${BIND_COOKIE}=${encodeURIComponent(query.b)}; Path=/api/connected-apps/oauth; Max-Age=${STATE_TTL_SECONDS}; HttpOnly; SameSite=Lax${secure}`,
    };
  }

  /** Clears the binding cookie once the sign-in is finished. */
  clearBindingCookie(): string {
    return `${BIND_COOKIE}=; Path=/api/connected-apps/oauth; Max-Age=0; HttpOnly; SameSite=Lax`;
  }

  /** OAuth redirect target. Returns the frontend URL to send the browser back to. */
  async handleCallback(
    query: {
      code?: string;
      state?: string;
      error?: string;
      error_description?: string;
    },
    cookieHeader?: string,
  ): Promise<string> {
    const back = (params: Record<string, string>) =>
      `${this.urls().frontend}/dashboard/settings/organization/connected-apps?${new URLSearchParams(params).toString()}`;

    const stateKey = `mcpapps:oauth:state:${query.state || ''}`;
    const raw = query.state ? await this.redis.get(stateKey) : null;
    if (raw) await this.redis.del(stateKey); // single use
    const state = raw ? (JSON.parse(raw) as OAuthState) : null;
    const p = state ? findProvider(state.provider) : undefined;
    if (!state || !p) {
      return back({ connect_error: 'The sign-in link expired. Please try again.' });
    }
    const binding = readCookie(cookieHeader, BIND_COOKIE);
    if (!binding || sha256(binding) !== state.bindingHash) {
      return back({
        connect_error: 'Finish the sign-in in the same browser where you clicked Connect.',
      });
    }
    if (query.error || !query.code) {
      const cancelled = /cancel|denied/i.test(query.error || '');
      return back({
        connect_error: cancelled
          ? `${p.name} sign-in was cancelled.`
          : query.error_description || query.error || 'Sign-in failed.',
      });
    }
    try {
      await this.completeConnection(state, p, query.code);
      return back({ connected: p.key });
    } catch (err) {
      const message = (err as Error).message || 'Could not connect';
      this.logger.warn(
        `${p.key} connect failed for org ${state.organizationId}: ${message}`,
      );
      return back({ connect_error: message.slice(0, 300) });
    }
  }

  private async completeConnection(
    state: OAuthState,
    p: ConnectedAppProvider,
    code: string,
  ) {
    const res = await fetch(state.server.tokenEndpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.redirectUri(),
        client_id: state.client.clientId,
        code_verifier: state.verifier,
        resource: resourceFor(p.mcpUrl),
        ...(state.client.clientSecret
          ? { client_secret: state.client.clientSecret }
          : {}),
      }),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || typeof body.access_token !== 'string') {
      throw new Error(
        `${p.name} did not accept the sign-in (${String(body.error_description || body.error || res.status)})`,
      );
    }
    const account = await this.userInfo(state.server, body.access_token);
    const values = {
      status: 'active' as const,
      accountName: account.name,
      accountEmail: account.email,
      clientId: state.client.clientId,
      clientSecretEnc: state.client.clientSecret
        ? encryptToken(state.client.clientSecret)
        : null,
      tokenEndpoint: state.server.tokenEndpoint,
      revocationEndpoint: state.server.revocationEndpoint,
      accessTokenEnc: encryptToken(body.access_token),
      refreshTokenEnc:
        typeof body.refresh_token === 'string'
          ? encryptToken(body.refresh_token)
          : null,
      tokenExpiresAt: expiresAtFrom(body.expires_in),
      scopes: typeof body.scope === 'string' ? body.scope : p.scopes.join(' '),
      lastError: null,
      connectedBy: state.userId,
      updatedAt: new Date(),
    };
    await this.db
      .insert(mcpAppConnections)
      .values({ organizationId: state.organizationId, provider: p.key, ...values })
      .onConflictDoUpdate({
        target: [mcpAppConnections.organizationId, mcpAppConnections.provider],
        set: values,
      });
    // Show what the service offers right away; a failure here doesn't undo the connection.
    await this.client
      .refreshTools(state.organizationId, p.key, state.userId)
      .catch(async (err) => {
        await this.db
          .update(mcpAppConnections)
          .set({ lastError: `Could not read the tool list: ${(err as Error).message}`.slice(0, 500) })
          .where(
            and(
              eq(mcpAppConnections.organizationId, state.organizationId),
              eq(mcpAppConnections.provider, p.key),
            ),
          );
      });
  }

  private async userInfo(
    server: AuthServer,
    token: string,
  ): Promise<{ name: string | null; email: string | null }> {
    if (!server.userinfoEndpoint) return { name: null, email: null };
    try {
      const res = await fetch(server.userinfoEndpoint, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
      if (!res.ok) return { name: null, email: null };
      const u = (await res.json()) as Record<string, unknown>;
      const name =
        (typeof u.name === 'string' && u.name) ||
        [u.given_name, u.family_name].filter((x) => typeof x === 'string' && x).join(' ') ||
        null;
      return {
        name: name ? name.slice(0, 255) : null,
        email: typeof u.email === 'string' ? u.email.slice(0, 255) : null,
      };
    } catch {
      return { name: null, email: null };
    }
  }

  /** Finds the OAuth server from the MCP server's metadata (RFC 9728 → RFC 8414). */
  private async discover(p: ConnectedAppProvider): Promise<AuthServer> {
    const cacheKey = `mcpapps:authserver:v2:${p.key}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) return JSON.parse(cached) as AuthServer;

    const resourceMeta = await this.firstJson(protectedResourceMetadataUrls(p.mcpUrl));
    const issuer = Array.isArray(resourceMeta?.authorization_servers)
      ? String(resourceMeta.authorization_servers[0] || '')
      : '';
    if (!issuer.startsWith('https://')) {
      throw new BadRequestException(`${p.name} did not say where to sign in`);
    }
    const meta = await this.firstJson(authServerMetadataUrls(issuer));
    const str = (v: unknown) => (typeof v === 'string' && v.startsWith('https://') ? v : null);
    const server: AuthServer = {
      authorizationEndpoint: str(meta?.authorization_endpoint) || '',
      tokenEndpoint: str(meta?.token_endpoint) || '',
      registrationEndpoint: str(meta?.registration_endpoint),
      revocationEndpoint: str(meta?.revocation_endpoint),
      userinfoEndpoint: str(meta?.userinfo_endpoint),
      clientMetadataDocument: meta?.client_id_metadata_document_supported === true,
    };
    if (!server.authorizationEndpoint || !server.tokenEndpoint) {
      throw new BadRequestException(`${p.name} sign-in details could not be read`);
    }
    const methods = meta?.code_challenge_methods_supported;
    if (Array.isArray(methods) && !methods.includes('S256')) {
      throw new BadRequestException(`${p.name} does not support a safe sign-in (PKCE)`);
    }
    await this.redis.set(cacheKey, JSON.stringify(server), 6 * 3600);
    return server;
  }

  /**
   * Our OAuth client at the service. A client metadata document comes first: HeyGen's dynamic
   * registration hands every caller one shared client that ignores our redirect URL.
   * Dynamic registration (cached per provider and redirect URL) is the fallback.
   */
  private async registeredClient(
    p: ConnectedAppProvider,
    server: AuthServer,
  ): Promise<RegisteredClient> {
    if (server.clientMetadataDocument && this.clientMetadataUrl().startsWith('https://')) {
      return { clientId: this.clientMetadataUrl(), clientSecret: null };
    }
    const redirect = this.redirectUri();
    const cacheKey = `mcpapps:client:${p.key}:${createHash('sha256').update(redirect).digest('hex').slice(0, 16)}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) return JSON.parse(cached) as RegisteredClient;
    if (!server.registrationEndpoint) {
      throw new BadRequestException(
        `${p.name} does not allow new apps to sign in yet`,
      );
    }
    const res = await fetch(server.registrationEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        client_name: 'Leadhood',
        client_uri: this.urls().frontend,
        redirect_uris: [redirect],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: p.scopes.join(' '),
      }),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || typeof body.client_id !== 'string') {
      throw new BadRequestException(
        `${p.name} did not register Leadhood (${String(body.error_description || body.error || res.status)})`,
      );
    }
    const client: RegisteredClient = {
      clientId: body.client_id,
      clientSecret: typeof body.client_secret === 'string' ? body.client_secret : null,
    };
    await this.redis.set(cacheKey, JSON.stringify(client), CLIENT_CACHE_SECONDS);
    return client;
  }

  private async firstJson(urls: string[]): Promise<Record<string, any> | null> {
    for (const url of urls) {
      try {
        const res = await fetch(url, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
        });
        if (!res.ok) continue;
        const json = (await res.json()) as Record<string, any>;
        if (json && typeof json === 'object') return json;
      } catch {
        // try the next one
      }
    }
    return null;
  }

  // ---------------------------------------------------------------- manage

  /** The org's OWN connection: a platform-shared one is never changed or removed from here. */
  private async rowOr404(organizationId: string, p: ConnectedAppProvider) {
    const row = await this.client.ownConnection(organizationId, p.key);
    if (!row) throw new NotFoundException(`${p.name} is not connected`);
    return row;
  }

  // ---------------------------------------------------------------- platform sharing (super admin)

  /** Which org's connection each service shares with every organization (no secrets). */
  async sharedOverview() {
    const shared = await this.client.sharedSources();
    const out = [];
    for (const p of CONNECTED_APP_PROVIDERS) {
      const orgId = shared[p.key]?.organizationId ?? null;
      const src = orgId ? await this.client.ownConnection(orgId, p.key) : null;
      const [org] = orgId
        ? await this.db
            .select({ slug: organizations.slug })
            .from(organizations)
            .where(eq(organizations.id, orgId))
            .limit(1)
        : [];
      out.push({
        provider: p.key,
        name: p.name,
        sourceOrganizationId: orgId,
        sourceOrganizationSlug: org?.slug ?? null,
        connection: src ? publicSharedConnection(p, src) : null,
      });
    }
    return { providers: out };
  }

  /**
   * Super admin: share an organization's own connection with every organization (organizationId),
   * or stop sharing (null). The source must have an active connection of its own.
   */
  async setShared(providerKey: string, organizationId: string | null, userId: string | null) {
    const p = this.providerOr404(providerKey);
    if (organizationId !== null) {
      if (!isUuidLike(organizationId)) {
        throw new BadRequestException('organizationId must be an organization id.');
      }
      const src = await this.client.ownConnection(organizationId, p.key);
      if (!src) {
        throw new BadRequestException('That organization has not connected this service itself.');
      }
      if (src.status !== 'active') {
        throw new BadRequestException('That connection needs to be reconnected before it can be shared.');
      }
    }
    const [row] = await this.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, CONNECTED_APPS_SHARED_KEY))
      .limit(1);
    const next = parseSharedConnectedApps(row?.value);
    if (organizationId === null) delete next[p.key];
    else next[p.key] = { organizationId: organizationId.toLowerCase() };
    await this.db
      .insert(platformSettings)
      .values({ key: CONNECTED_APPS_SHARED_KEY, value: next, updatedBy: userId, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value: next, updatedBy: userId, updatedAt: new Date() },
      });
    this.client.clearSharedCache();
    return this.sharedOverview();
  }

  /** Switch on/off and provider settings. Only the given keys change. */
  async update(
    organizationId: string,
    actor: ConnectedAppActor,
    providerKey: string,
    patch: { enabled?: boolean; settings?: Record<string, unknown> },
  ) {
    this.assertManager(actor, 'change connected apps');
    const p = this.providerOr404(providerKey);
    const row = await this.rowOr404(organizationId, p);
    let settingsPatch: Record<string, unknown>;
    try {
      settingsPatch = cleanSettingsPatch(p, patch.settings);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    const set: Partial<typeof mcpAppConnections.$inferInsert> = { updatedAt: new Date() };
    if (typeof patch.enabled === 'boolean') set.enabled = patch.enabled;
    if (Object.keys(settingsPatch).length) {
      set.settings = { ...(row.settings ?? {}), ...settingsPatch };
    }
    await this.db
      .update(mcpAppConnections)
      .set(set)
      .where(eq(mcpAppConnections.id, row.id));
    return this.get(organizationId, actor.role, p.key);
  }

  /** Reads the service's tool list again — also a quick "is it still working" test. */
  async refreshTools(
    organizationId: string,
    actor: ConnectedAppActor,
    providerKey: string,
  ) {
    this.assertManager(actor, 'test connected apps');
    const p = this.providerOr404(providerKey);
    await this.rowOr404(organizationId, p);
    try {
      await this.client.refreshTools(organizationId, p.key, actor.userId);
    } catch (err) {
      if (err instanceof McpAppReconnectError || err instanceof McpAppBlockedError) {
        throw new BadRequestException(err.message);
      }
      throw new BadRequestException(`${p.name}: ${(err as Error).message}`);
    }
    return this.get(organizationId, actor.role, p.key);
  }

  /** Revokes the sign-in at the service and deletes the stored tokens. */
  async disconnect(
    organizationId: string,
    actor: ConnectedAppActor,
    providerKey: string,
  ) {
    this.assertManager(actor, 'disconnect apps');
    const p = this.providerOr404(providerKey);
    const row = await this.rowOr404(organizationId, p);
    await this.client.revoke(row);
    await this.db.delete(mcpAppConnections).where(eq(mcpAppConnections.id, row.id));
    // A connection that was shared with every organization stops being shared.
    if ((await this.client.sharedSources())[p.key]?.organizationId === organizationId) {
      await this.setShared(p.key, null, actor.userId);
    }
    return { disconnected: true, provider: p.key };
  }
}
