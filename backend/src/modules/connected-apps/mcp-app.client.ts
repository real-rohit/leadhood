import { Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  mcpAppCalls,
  mcpAppConnections,
} from '../../core/database/schema/mcp_apps.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { platformSettings } from '../../core/database/schema/platform_settings.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { decryptToken, encryptToken } from '../social/accounts/social-crypto.util.js';
import {
  findProvider,
  type ConnectedAppProvider,
} from './connected-apps.providers.js';
import {
  CONNECTED_APPS_SHARED_KEY,
  expiresAtFrom,
  normalizeTools,
  parseMcpReply,
  parseSharedConnectedApps,
  PLATFORM_ONLY_CONNECTED_APPS,
  resourceFor,
  type SharedConnectedApps,
} from './connected-apps.util.js';
import { SISTER_SHARED_PROVIDERS, sisterOrgIds } from './sister-orgs.util.js';

const PROTOCOL_VERSION = '2025-06-18';
const HTTP_TIMEOUT_MS = 30_000;
const SHARED_CACHE_MS = 30_000;

/** A connection row; `sister` = another organization's own row lent to a sister org (same owner). */
type Connection = typeof mcpAppConnections.$inferSelect & { sister?: boolean };

/**
 * Call-log details: a call made on another organization's (platform-shared) connection is logged
 * on that connection with the calling organization, so each org's usage stays visible.
 */
export function callerDetails(
  conn: { organizationId: string; sister?: boolean },
  callerOrganizationId: string,
  details: Record<string, unknown>,
): Record<string, unknown> {
  return conn.organizationId === callerOrganizationId
    ? details
    : conn.sister
      ? { ...details, callerOrganizationId, sharedFromSister: true }
      : { ...details, callerOrganizationId, sharedFromPlatform: true };
}

/** The service said the sign-in is no longer valid: the owner has to reconnect. */
export class McpAppReconnectError extends Error {}

/** Something the CRM may not do with this connection (switched off, tool not allowed…). */
export class McpAppBlockedError extends Error {}

/**
 * Talks to a connected outside MCP server for the CRM: keeps the OAuth token fresh, runs the
 * Streamable HTTP handshake, and logs every call. Tokens only ever go to the provider's own
 * MCP URL and token endpoint. There is no API-key path (owner rule).
 */
@Injectable()
export class McpAppClient {
  private readonly logger = new Logger(McpAppClient.name);
  private sharedCache: { value: SharedConnectedApps; at: number } | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /**
   * The connection an organization uses: its own when it has one (that always wins), else the
   * platform-shared one a super admin picked for this service (another org's own connection).
   * Callers can tell a shared row by `row.organizationId !== organizationId`.
   */
  async connection(
    organizationId: string,
    provider: string,
  ): Promise<Connection | null> {
    if (PLATFORM_ONLY_CONNECTED_APPS.has(provider)) {
      // One account for every org: the shared one (its own row only for the source org itself).
      const source = (await this.sharedSources())[provider]?.organizationId;
      return source ? this.ownConnection(source, provider) : null;
    }
    const own = await this.ownConnection(organizationId, provider);
    if (own) return own;
    // A sister organization (same owner) lends its own connection: both work on one account and
    // see each other's avatars (sister-orgs.util). Marked so callers treat it like their own.
    if (SISTER_SHARED_PROVIDERS.has(provider)) {
      for (const sister of await sisterOrgIds(this.db, organizationId)) {
        const row = await this.ownConnection(sister, provider);
        if (row && row.status === 'active' && row.enabled) return { ...row, sister: true } as Connection;
      }
    }
    const source = (await this.sharedSources())[provider]?.organizationId;
    if (!source || source === organizationId) return null;
    return this.ownConnection(source, provider);
  }

  /** The organization's own connection only (no platform fallback). */
  async ownConnection(
    organizationId: string,
    provider: string,
  ): Promise<Connection | null> {
    const [row] = await this.db
      .select()
      .from(mcpAppConnections)
      .where(
        and(
          eq(mcpAppConnections.organizationId, organizationId),
          eq(mcpAppConnections.provider, provider),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** Platform-shared sources per service (super admin setting), cached for half a minute. */
  async sharedSources(): Promise<SharedConnectedApps> {
    const cached = this.sharedCache;
    if (cached && Date.now() - cached.at < SHARED_CACHE_MS) return cached.value;
    let value: SharedConnectedApps = {};
    try {
      const [row] = await this.db
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, CONNECTED_APPS_SHARED_KEY))
        .limit(1);
      value = parseSharedConnectedApps(row?.value);
    } catch (err) {
      this.logger.warn(`Shared connected apps could not be read: ${(err as Error).message}`);
    }
    this.sharedCache = { value, at: Date.now() };
    return value;
  }

  /** Forget the cached shared sources (after a super admin changes them). */
  clearSharedCache() {
    this.sharedCache = null;
  }

  /** tools/list with paging; saves the list on the connection. */
  async refreshTools(
    organizationId: string,
    provider: string,
    userId: string | null,
  ) {
    const p = this.providerOrThrow(provider);
    const conn = await this.usableConnection(organizationId, p, {
      allowDisabled: true,
    });
    const details = callerDetails(conn, organizationId, {});
    const tools = await this.logged(conn, 'tools/list', userId, details, async () => {
      const all: unknown[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 10; page++) {
        const result = (await this.request(conn, p, 'tools/list', {
          ...(cursor ? { cursor } : {}),
        })) as { tools?: unknown[]; nextCursor?: string };
        all.push(...(result?.tools ?? []));
        cursor = result?.nextCursor || undefined;
        if (!cursor) break;
      }
      return normalizeTools(all);
    });
    await this.db
      .update(mcpAppConnections)
      .set({
        tools,
        toolsFetchedAt: new Date(),
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(mcpAppConnections.id, conn.id));
    return tools;
  }

  /**
   * Calls one tool for a CRM feature. Refuses when the connection is off, needs a reconnect,
   * or the tool is not on the provider's allow-list.
   */
  async callTool(
    organizationId: string,
    provider: string,
    toolName: string,
    args: Record<string, unknown>,
    opts: { userId: string | null; details?: Record<string, unknown> },
  ): Promise<unknown> {
    const p = this.providerOrThrow(provider);
    if (!p.allowedTools.includes(toolName)) {
      throw new McpAppBlockedError(
        `${p.name} tool "${toolName}" is not allowed in Leadhood`,
      );
    }
    const conn = await this.usableConnection(organizationId, p);
    const details = callerDetails(conn, organizationId, opts.details ?? {});
    return this.logged(conn, toolName, opts.userId, details, () =>
      this.request(conn, p, 'tools/call', { name: toolName, arguments: args }),
    );
  }

  /** A tool's argument schema from the last tool list (null when the list has none). */
  async toolSchema(
    organizationId: string,
    provider: string,
    toolName: string,
  ): Promise<Record<string, any> | null> {
    const conn = await this.connection(organizationId, provider);
    const tool = (conn?.tools ?? []).find((t) => t.name === toolName);
    return (tool?.inputSchema as Record<string, any>) ?? null;
  }

  /** Revokes the tokens at the service (best effort). */
  async revoke(conn: Connection): Promise<void> {
    if (!conn.revocationEndpoint) return;
    for (const [token, hint] of [
      [decryptToken(conn.refreshTokenEnc), 'refresh_token'],
      [decryptToken(conn.accessTokenEnc), 'access_token'],
    ] as const) {
      if (!token) continue;
      try {
        await fetch(conn.revocationEndpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            token,
            token_type_hint: hint,
            client_id: conn.clientId,
            ...this.clientSecret(conn),
          }),
          signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
        });
      } catch (err) {
        this.logger.warn(
          `${conn.provider} revoke failed for org ${conn.organizationId}: ${(err as Error).message}`,
        );
      }
    }
  }

  // ---------------------------------------------------------------- internals

  private providerOrThrow(key: string): ConnectedAppProvider {
    const p = findProvider(key);
    if (!p) throw new McpAppBlockedError(`Unknown connected app "${key}"`);
    return p;
  }

  private async usableConnection(
    organizationId: string,
    p: ConnectedAppProvider,
    opts: { allowDisabled?: boolean } = {},
  ): Promise<Connection> {
    const conn = await this.connection(organizationId, p.key);
    if (!conn) throw new McpAppBlockedError(`${p.name} is not connected`);
    if (conn.organizationId !== organizationId) {
      // Another organization's connection, shared by Leadhood: only its owners can fix it.
      if (conn.status !== 'active') {
        throw new McpAppReconnectError(
          'The connection Leadhood shares with every organization needs to be reconnected. Ask Leadhood support.',
        );
      }
      if (!conn.enabled && !opts.allowDisabled) {
        throw new McpAppBlockedError(
          'The connection Leadhood shares with every organization is switched off. Ask Leadhood support.',
        );
      }
      return conn;
    }
    if (conn.status !== 'active') {
      throw new McpAppReconnectError(
        `${p.name} needs to be reconnected in Settings → Connected Apps`,
      );
    }
    if (!conn.enabled && !opts.allowDisabled) {
      throw new McpAppBlockedError(
        `${p.name} is switched off in Settings → Connected Apps`,
      );
    }
    return conn;
  }

  private clientSecret(conn: Connection): Record<string, string> {
    const secret = decryptToken(conn.clientSecretEnc);
    return secret ? { client_secret: secret } : {};
  }

  private async logged<T>(
    conn: Connection,
    toolName: string,
    userId: string | null,
    details: Record<string, unknown>,
    run: () => Promise<T>,
  ): Promise<T> {
    const started = Date.now();
    let error: Error | null = null;
    try {
      return await run();
    } catch (err) {
      error = err as Error;
      throw err;
    } finally {
      await this.db
        .insert(mcpAppCalls)
        .values({
          organizationId: conn.organizationId,
          provider: conn.provider,
          toolName,
          userId,
          success: !error,
          errorMessage: error ? error.message.slice(0, 1000) : null,
          durationMs: Date.now() - started,
          details,
        })
        .catch((e) =>
          this.logger.warn(`mcp_app_calls insert failed: ${(e as Error).message}`),
        );
      if (!error) {
        await this.db
          .update(mcpAppConnections)
          .set({ lastUsedAt: new Date() })
          .where(eq(mcpAppConnections.id, conn.id))
          .catch(() => undefined);
      }
    }
  }

  /** One JSON-RPC request in its own MCP session; refreshes the token once on a 401. */
  private async request(
    conn: Connection,
    p: ConnectedAppProvider,
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    let token = await this.accessToken(conn);
    try {
      return await this.session(p, token, method, params);
    } catch (err) {
      if (!(err instanceof UnauthorizedReply)) throw err;
      token = await this.accessToken(conn, { force: true });
      try {
        return await this.session(p, token, method, params);
      } catch (again) {
        if (again instanceof UnauthorizedReply) {
          await this.markReconnect(conn, `${p.name} refused the sign-in`);
          throw new McpAppReconnectError(
            `${p.name} needs to be reconnected in Settings → Connected Apps`,
          );
        }
        throw again;
      }
    }
  }

  private async session(
    p: ConnectedAppProvider,
    token: string,
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    let sessionId: string | null = null;
    const post = async (message: Record<string, unknown>) => {
      const res = await fetch(p.mcpUrl, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': PROTOCOL_VERSION,
          ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', ...message }),
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
      if (res.status === 401) throw new UnauthorizedReply();
      return res;
    };
    const call = async (id: number, m: string, prm: Record<string, unknown>) => {
      const res = await post({ id, method: m, params: prm });
      const body = await res.text();
      if (!res.ok) {
        throw new Error(
          `${p.name} answered ${res.status}: ${body.slice(0, 200) || res.statusText}`,
        );
      }
      const reply = parseMcpReply(res.headers.get('content-type'), body, id);
      if (!reply) throw new Error(`${p.name} sent no answer to ${m}`);
      if (reply.error) {
        throw new Error(
          `${p.name}: ${reply.error.message || `error ${reply.error.code ?? ''}`}`.trim(),
        );
      }
      return { reply, res };
    };

    const init = await call(1, 'initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'Leadhood', version: '1.0.0' },
    });
    sessionId = init.res.headers.get('mcp-session-id');
    await post({ method: 'notifications/initialized' }).then((r) => r.text());
    try {
      const { reply } = await call(2, method, params);
      return reply.result;
    } finally {
      if (sessionId) {
        void fetch(p.mcpUrl, {
          method: 'DELETE',
          headers: {
            authorization: `Bearer ${token}`,
            'mcp-session-id': sessionId,
            'mcp-protocol-version': PROTOCOL_VERSION,
          },
          signal: AbortSignal.timeout(5000),
        }).catch(() => undefined);
      }
    }
  }

  /** A valid access token, refreshed when close to expiry (one refresh at a time per row). */
  private async accessToken(
    conn: Connection,
    opts: { force?: boolean } = {},
  ): Promise<string> {
    const current = decryptToken(conn.accessTokenEnc);
    const fresh =
      current &&
      (!conn.tokenExpiresAt || conn.tokenExpiresAt.getTime() > Date.now() + 60_000);
    if (fresh && !opts.force) return current;

    const lockKey = `mcpapps:refresh:${conn.id}`;
    const gotLock = await this.redis.setIfNotExists(lockKey, '1', 30);
    if (!gotLock) {
      // Another request is refreshing this row: wait for it and use its token.
      for (let i = 0; i < 10; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const row = await this.ownConnection(conn.organizationId, conn.provider);
        if (row && row.accessTokenEnc !== conn.accessTokenEnc) {
          Object.assign(conn, row);
          const t = decryptToken(row.accessTokenEnc);
          if (t) return t;
        }
      }
      throw new Error('Token refresh is taking too long, please try again');
    }
    try {
      // Re-read under the lock: another request may have refreshed (and rotated the refresh
      // token) while this one held an older copy of the row.
      const latest = await this.ownConnection(conn.organizationId, conn.provider);
      if (latest) {
        const rotated = latest.accessTokenEnc !== conn.accessTokenEnc;
        Object.assign(conn, latest);
        const t = decryptToken(latest.accessTokenEnc);
        const stillFresh =
          !latest.tokenExpiresAt || latest.tokenExpiresAt.getTime() > Date.now() + 60_000;
        if (rotated && t && stillFresh) return t;
      }
      const refresh = decryptToken(conn.refreshTokenEnc);
      if (!refresh) {
        await this.markReconnect(conn, 'The sign-in expired');
        throw new McpAppReconnectError(
          'The sign-in expired — reconnect in Settings → Connected Apps',
        );
      }
      const p = findProvider(conn.provider);
      const res = await fetch(conn.tokenEndpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refresh,
          client_id: conn.clientId,
          ...(p ? { resource: resourceFor(p.mcpUrl) } : {}),
          ...this.clientSecret(conn),
        }),
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || typeof body.access_token !== 'string') {
        // 400/401 = the grant is gone; anything else may be a passing outage.
        if (res.status === 400 || res.status === 401) {
          await this.markReconnect(
            conn,
            String(body.error_description || body.error || 'Refresh refused'),
          );
          throw new McpAppReconnectError(
            'The sign-in expired — reconnect in Settings → Connected Apps',
          );
        }
        throw new Error(`Token refresh failed (${res.status})`);
      }
      const patch = {
        accessTokenEnc: encryptToken(body.access_token),
        ...(typeof body.refresh_token === 'string'
          ? { refreshTokenEnc: encryptToken(body.refresh_token) }
          : {}),
        tokenExpiresAt: expiresAtFrom(body.expires_in),
        updatedAt: new Date(),
      };
      await this.db
        .update(mcpAppConnections)
        .set(patch)
        .where(eq(mcpAppConnections.id, conn.id));
      Object.assign(conn, patch);
      return body.access_token;
    } finally {
      await this.redis.del(lockKey);
    }
  }

  /** Flags the row and tells owners/admins once (only on the change to needs_reconnect). */
  private async markReconnect(conn: Connection, reason: string): Promise<void> {
    const updated = await this.db
      .update(mcpAppConnections)
      .set({
        status: 'needs_reconnect',
        lastError: reason.slice(0, 500),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(mcpAppConnections.id, conn.id),
          eq(mcpAppConnections.status, 'active'),
        ),
      )
      .returning({ id: mcpAppConnections.id });
    conn.status = 'needs_reconnect';
    if (!updated.length) return;
    const name = findProvider(conn.provider)?.name ?? conn.provider;
    const owners = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, conn.organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
        ),
      );
    for (const { userId } of owners) {
      await this.notifications
        .createNotification(
          conn.organizationId,
          userId,
          `${name} needs to be reconnected`,
          `Leadhood can no longer use ${name}. Open Settings → Connected Apps and connect it again.`,
          'workflow_alert',
          {
            event: 'connected_app_reconnect',
            provider: conn.provider,
            link: '/dashboard/settings/organization/connected-apps',
          },
        )
        .catch((err) =>
          this.logger.warn(`Reconnect notification failed: ${(err as Error).message}`),
        );
    }
  }
}

class UnauthorizedReply extends Error {}
