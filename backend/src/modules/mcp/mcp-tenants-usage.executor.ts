import { BadRequestException, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import { AiTenantsUsageService } from '../ai/services/ai-tenants-usage.service.js';
import { MCP_TENANTS_USAGE_TOOLS } from './mcp-tenants-usage.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_TENANTS_USAGE_TOOLS.map((t) => t.name));

/** Tenants usage over MCP: same service and access rule as the web tab. */
@Injectable()
export class McpTenantsUsageExecutor {
  constructor(
    private readonly database: DatabaseService,
    private readonly usage: AiTenantsUsageService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private async isSuperAdmin(actor: McpActor): Promise<boolean> {
    if (actor.superAdmin === true) return true;
    if (!actor.userId) return false;
    const [u] = await this.database.db
      .select({ isSuperAdmin: users.isSuperAdmin })
      .from(users)
      .where(eq(users.id, actor.userId))
      .limit(1);
    return !!u?.isSuperAdmin;
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    switch (name) {
      case 'get_tenants_usage': {
        const who = {
          organizationId: actor.organizationId,
          role: actor.role,
          isSuperAdmin: await this.isSuperAdmin(actor),
        };
        const id =
          typeof args.organizationId === 'string'
            ? args.organizationId.trim()
            : '';
        if (id) return this.usage.detail(who, id);
        const q = {
          plan: args.plan,
          filter: args.filter,
          search: args.search,
          sort: args.sort,
        };
        return args.format === 'csv'
          ? this.usage.csv(who, q)
          : this.usage.report(who, q);
      }
    }
    throw new BadRequestException(`Unknown tenants usage tool: ${name}`);
  }
}
