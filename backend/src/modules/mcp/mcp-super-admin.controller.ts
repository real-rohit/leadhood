import { Controller, Get, Query, Request, UseGuards } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { mcpApiKeys, mcpAuditLogs } from '../../core/database/schema/mcp.js';
import { organizations, users } from '../../core/database/schema/index.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { envAllows } from '../admin/org-modules.registry.js';
import { MCP_SUPER_ADMIN_REACH_ENV } from './mcp-auth.service.js';
import { McpOauthService } from './mcp-oauth.service.js';
import { MCP_TOOLS } from './mcp-tools.catalog.js';

/**
 * Admin → MCP: the Super Admin connection. One personal MCP connection (with "all organizations"
 * on) reaches every live org and acts as owner there; every such call is in this log and in the
 * target org's MCP log as "Super Admin via MCP".
 */
@Controller('admin/mcp')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class McpSuperAdminController {
  constructor(
    private readonly db: DatabaseService,
    private readonly oauth: McpOauthService,
  ) {}

  @Get('overview')
  async overview(@Request() req: any) {
    const db = this.db.db;
    const [{ n: orgCount }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(organizations)
      .where(isNull(organizations.deletedAt));
    const admins = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(and(eq(users.isSuperAdmin, true), isNull(users.deletedAt)));
    const adminIds = admins.map((a) => a.id);
    const connections = adminIds.length
      ? await db
          .select({
            id: mcpApiKeys.id,
            name: mcpApiKeys.name,
            clientType: mcpApiKeys.clientType,
            createdByUserId: mcpApiKeys.createdByUserId,
            allOrganizations: mcpApiKeys.allOrganizations,
            lastUsedAt: mcpApiKeys.lastUsedAt,
            createdAt: mcpApiKeys.createdAt,
          })
          .from(mcpApiKeys)
          .where(
            and(
              inArray(mcpApiKeys.createdByUserId, adminIds),
              isNull(mcpApiKeys.revokedAt),
            ),
          )
          .orderBy(desc(mcpApiKeys.lastUsedAt))
      : [];
    const byId = new Map(admins.map((a) => [a.id, a]));
    const urls = this.oauth.publicUrls(req.hostname);
    return {
      ...urls,
      reachOn: envAllows(MCP_SUPER_ADMIN_REACH_ENV),
      reachEnv: MCP_SUPER_ADMIN_REACH_ENV,
      orgCount,
      toolCount: MCP_TOOLS.length,
      connections: connections.map((c) => ({
        ...c,
        reachesAll: c.allOrganizations !== false,
        user: c.createdByUserId ? (byId.get(c.createdByUserId) ?? null) : null,
      })),
      howTo:
        'Open Leadhood in any org you are a member of → Settings → MCP / Live Connect, connect your AI with your own login and keep "All organizations" on. As a Super Admin that one connection reaches every organization.',
    };
  }

  @Get('activity')
  async activity(@Query('limit') limit?: string) {
    const take = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const rows = await this.db.db
      .select({
        id: mcpAuditLogs.id,
        organizationId: mcpAuditLogs.organizationId,
        organizationSlug: organizations.slug,
        toolName: mcpAuditLogs.toolName,
        success: mcpAuditLogs.success,
        errorMessage: mcpAuditLogs.errorMessage,
        durationMs: mcpAuditLogs.durationMs,
        userId: sql<string | null>`${mcpAuditLogs.arguments}->>'_userId'`,
        createdAt: mcpAuditLogs.createdAt,
      })
      .from(mcpAuditLogs)
      .leftJoin(
        organizations,
        eq(organizations.id, mcpAuditLogs.organizationId),
      )
      .where(sql`${mcpAuditLogs.arguments}->>'_via' = 'super_admin_mcp'`)
      .orderBy(desc(mcpAuditLogs.createdAt))
      .limit(take);
    const ids = [
      ...new Set(rows.map((r) => r.userId).filter(Boolean)),
    ] as string[];
    const who = ids.length
      ? await this.db.db
          .select({ id: users.id, name: users.name, email: users.email })
          .from(users)
          .where(inArray(users.id, ids))
      : [];
    const byId = new Map(who.map((u) => [u.id, u]));
    return {
      calls: rows.map((r) => ({
        ...r,
        user: r.userId ? (byId.get(r.userId) ?? null) : null,
      })),
    };
  }
}
