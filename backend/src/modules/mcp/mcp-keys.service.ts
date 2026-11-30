import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, lt, ne, or } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  mcpApiKeys,
  mcpAuditLogs,
  mcpOauthClients,
} from '../../core/database/schema/mcp.js';
import { users } from '../../core/database/schema/users.js';
import {
  generateMcpApiKey,
  generateRefreshToken,
  hashSecret,
} from './mcp-crypto.util.js';
import {
  CAPTURE_CLIENT_TYPE,
  isMcpClientId,
  BROWSER_BRIDGE_SCOPE,
  MCP_SCOPE_GROUPS,
} from './mcp.constants.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const STALE_NEVER_USED_DAYS = 7;
const STALE_IDLE_DAYS = 90;

@Injectable()
export class McpKeysService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(McpKeysService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly db: DatabaseService) {}

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true') return;
    const sweep = () =>
      this.revokeStaleKeys()
        .then((n) => n && this.logger.log(`Revoked ${n} stale MCP token(s)`))
        .catch((err) =>
          this.logger.warn(
            `Stale MCP token sweep failed: ${err?.message || err}`,
          ),
        );
    this.timer = setInterval(() => void sweep(), DAY_MS);
    this.timer.unref();
    void sweep();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** With `userId`, only that member's own connections. */
  async listKeys(organizationId: string, userId?: string) {
    const rows = await this.db.db
      .select({
        id: mcpApiKeys.id,
        name: mcpApiKeys.name,
        clientType: mcpApiKeys.clientType,
        keyPrefix: mcpApiKeys.keyPrefix,
        scopes: mcpApiKeys.scopes,
        allOrganizations: mcpApiKeys.allOrganizations,
        lastUsedAt: mcpApiKeys.lastUsedAt,
        createdAt: mcpApiKeys.createdAt,
        expiresAt: mcpApiKeys.expiresAt,
        createdByUserId: mcpApiKeys.createdByUserId,
        createdByName: users.name,
      })
      .from(mcpApiKeys)
      .leftJoin(users, eq(users.id, mcpApiKeys.createdByUserId))
      .where(
        and(
          eq(mcpApiKeys.organizationId, organizationId),
          isNull(mcpApiKeys.revokedAt),
          userId ? eq(mcpApiKeys.createdByUserId, userId) : undefined,
        ),
      )
      .orderBy(desc(mcpApiKeys.createdAt));
    return rows;
  }

  async createKey(
    organizationId: string,
    userId: string,
    name: string,
    scopes?: string[],
    clientType?: string,
    opts?: {
      expiresAt?: Date;
      allOrganizations?: boolean;
      /** Only the extension's own OAuth sign-in (redirect checked) may put browser_bridge on a key. */
      captureSignIn?: boolean;
    },
  ) {
    const allowed = new Set<string>(MCP_SCOPE_GROUPS.map((s) => s.id));
    // The device bridge only ever goes on a Capture extension key.
    if (opts?.captureSignIn && clientType === CAPTURE_CLIENT_TYPE)
      allowed.add(BROWSER_BRIDGE_SCOPE);
    const resolved =
      Array.isArray(scopes) && scopes.length > 0
        ? scopes.filter((s) => allowed.has(s))
        : ['*'];
    if (resolved.length === 0) {
      throw new ForbiddenException('No valid scopes selected');
    }
    const client =
      isMcpClientId(clientType || '') || clientType === CAPTURE_CLIENT_TYPE
        ? clientType!
        : 'custom';
    const generated = generateMcpApiKey();
    const [row] = await this.db.db
      .insert(mcpApiKeys)
      .values({
        organizationId,
        createdByUserId: userId,
        name: name.trim() || 'Live Connect',
        clientType: client,
        keyPrefix: generated.prefix,
        keyHash: generated.hash,
        scopes: resolved,
        ...(opts?.expiresAt ? { expiresAt: opts.expiresAt } : {}),
        ...(opts?.allOrganizations !== undefined
          ? { allOrganizations: opts.allOrganizations }
          : {}),
      })
      .returning({
        id: mcpApiKeys.id,
        name: mcpApiKeys.name,
        clientType: mcpApiKeys.clientType,
        keyPrefix: mcpApiKeys.keyPrefix,
        scopes: mcpApiKeys.scopes,
        createdAt: mcpApiKeys.createdAt,
      });
    return {
      ...row,
      secret: generated.raw,
    };
  }

  /** Let this connection also work in its user's other orgs (or keep it to this one). */
  async setAllOrganizations(
    organizationId: string,
    keyId: string,
    allOrganizations: boolean,
    userId?: string,
  ) {
    const [row] = await this.db.db
      .update(mcpApiKeys)
      .set({ allOrganizations })
      .where(
        and(
          eq(mcpApiKeys.id, keyId),
          eq(mcpApiKeys.organizationId, organizationId),
          isNull(mcpApiKeys.revokedAt),
          userId ? eq(mcpApiKeys.createdByUserId, userId) : undefined,
        ),
      )
      .returning({ id: mcpApiKeys.id });
    if (!row) throw new NotFoundException('API key not found');
    return { ok: true, allOrganizations };
  }

  /** With `userId`, a member can only disconnect their own connection. */
  async revokeKey(organizationId: string, keyId: string, userId?: string) {
    const [row] = await this.db.db
      .update(mcpApiKeys)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(mcpApiKeys.id, keyId),
          eq(mcpApiKeys.organizationId, organizationId),
          isNull(mcpApiKeys.revokedAt),
          userId ? eq(mcpApiKeys.createdByUserId, userId) : undefined,
        ),
      )
      .returning({ id: mcpApiKeys.id });
    if (!row) throw new NotFoundException('API key not found');
    return { ok: true };
  }

  /**
   * A reconnect from the same AI app (same user, same redirect host) replaces the old token,
   * so each app keeps exactly one live connection instead of one per reconnect.
   */
  async revokeReplacedKeys(params: {
    organizationId: string;
    userId: string;
    name: string;
    keepId: string;
  }) {
    await this.db.db
      .update(mcpApiKeys)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(mcpApiKeys.organizationId, params.organizationId),
          eq(mcpApiKeys.createdByUserId, params.userId),
          eq(mcpApiKeys.name, params.name),
          ne(mcpApiKeys.id, params.keepId),
          isNull(mcpApiKeys.revokedAt),
        ),
      );
  }

  /**
   * Revoke tokens nobody uses: never used a week after issue (abandoned consent screens,
   * replaced connections) or idle for 90 days. Soft revoke only (revoked_at).
   */
  async revokeStaleKeys(now = new Date()): Promise<number> {
    const neverUsedBefore = new Date(
      now.getTime() - STALE_NEVER_USED_DAYS * DAY_MS,
    );
    const idleBefore = new Date(now.getTime() - STALE_IDLE_DAYS * DAY_MS);
    const rows = await this.db.db
      .update(mcpApiKeys)
      .set({ revokedAt: now })
      .where(
        and(
          isNull(mcpApiKeys.revokedAt),
          or(
            and(
              isNull(mcpApiKeys.lastUsedAt),
              lt(mcpApiKeys.createdAt, neverUsedBefore),
            ),
            lt(mcpApiKeys.lastUsedAt, idleBefore),
          ),
        ),
      )
      .returning({ id: mcpApiKeys.id });
    return rows.length;
  }

  /** A refresh token for this connection (replaces any earlier one). Returns the raw token. */
  async issueRefreshToken(keyId: string, ttlS: number): Promise<string> {
    const rt = generateRefreshToken();
    await this.db.db
      .update(mcpApiKeys)
      .set({
        refreshTokenHash: rt.hash,
        refreshExpiresAt: new Date(Date.now() + ttlS * 1000),
      })
      .where(eq(mcpApiKeys.id, keyId));
    return rt.raw;
  }

  /**
   * Refresh: same connection (same id, name, audit trail), new access token and new refresh
   * token in one statement, so a refresh token works once even when two calls race.
   */
  async rotateWithRefreshToken(
    rawRefresh: string,
    ttl: { accessTtlS: number; refreshTtlS: number },
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    keyId: string;
  } | null> {
    const oldHash = hashSecret(String(rawRefresh || '').trim());
    const access = generateMcpApiKey();
    const rt = generateRefreshToken();
    const now = Date.now();
    const [row] = await this.db.db
      .update(mcpApiKeys)
      .set({
        keyHash: access.hash,
        keyPrefix: access.prefix,
        expiresAt: new Date(now + ttl.accessTtlS * 1000),
        refreshTokenHash: rt.hash,
        refreshExpiresAt: new Date(now + ttl.refreshTtlS * 1000),
      })
      .where(
        and(
          eq(mcpApiKeys.refreshTokenHash, oldHash),
          isNull(mcpApiKeys.revokedAt),
          gt(mcpApiKeys.refreshExpiresAt, new Date(now)),
        ),
      )
      .returning({ id: mcpApiKeys.id });
    if (!row) return null;
    return { accessToken: access.raw, refreshToken: rt.raw, keyId: row.id };
  }

  async resolveKey(rawToken: string) {
    const keyHash = hashSecret(rawToken.trim());
    const [row] = await this.db.db
      .select()
      .from(mcpApiKeys)
      .where(and(eq(mcpApiKeys.keyHash, keyHash), isNull(mcpApiKeys.revokedAt)))
      .limit(1);
    if (!row) return null;
    if (row.expiresAt && row.expiresAt.getTime() < Date.now()) return null;
    await this.db.db
      .update(mcpApiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(mcpApiKeys.id, row.id));
    return row;
  }

  /** With `userId`, only calls made through that member's own connections. */
  async listAudit(organizationId: string, limit = 50, userId?: string) {
    const ownKeyIds = userId
      ? (await this.listKeys(organizationId, userId)).map((k) => k.id)
      : null;
    if (ownKeyIds && !ownKeyIds.length) return [];
    return this.db.db
      .select({
        id: mcpAuditLogs.id,
        toolName: mcpAuditLogs.toolName,
        success: mcpAuditLogs.success,
        errorMessage: mcpAuditLogs.errorMessage,
        durationMs: mcpAuditLogs.durationMs,
        createdAt: mcpAuditLogs.createdAt,
      })
      .from(mcpAuditLogs)
      .where(
        and(
          eq(mcpAuditLogs.organizationId, organizationId),
          ownKeyIds ? inArray(mcpAuditLogs.apiKeyId, ownKeyIds) : undefined,
        ),
      )
      .orderBy(desc(mcpAuditLogs.createdAt))
      .limit(Math.min(Math.max(limit, 1), 100));
  }

  async getOrgOauthClient(organizationId: string) {
    const [existing] = await this.db.db
      .select()
      .from(mcpOauthClients)
      .where(eq(mcpOauthClients.organizationId, organizationId))
      .limit(1);
    return existing || null;
  }

  async logAudit(entry: {
    organizationId: string;
    apiKeyId?: string;
    toolName: string;
    arguments?: Record<string, unknown>;
    success: boolean;
    errorMessage?: string;
    durationMs?: number;
  }) {
    try {
      await this.db.db.insert(mcpAuditLogs).values({
        organizationId: entry.organizationId,
        apiKeyId: entry.apiKeyId || null,
        toolName: entry.toolName,
        arguments: entry.arguments,
        success: entry.success,
        errorMessage: entry.errorMessage,
        durationMs: entry.durationMs,
      });
    } catch {
      // audit must never break the tool call
    }
  }
}
