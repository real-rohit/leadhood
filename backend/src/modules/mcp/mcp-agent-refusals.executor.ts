import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import { AgentRefusalsService } from '../agent-refusals/agent-refusals.service.js';
import { MCP_AGENT_REFUSALS_TOOLS } from './mcp-agent-refusals.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_AGENT_REFUSALS_TOOLS.map((t) => t.name));
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** AI Agent refusals over MCP: same service and super admin rule as the System Console page. */
@Injectable()
export class McpAgentRefusalsExecutor {
  constructor(
    private readonly database: DatabaseService,
    private readonly refusals: AgentRefusalsService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private async assertSuperAdmin(actor: McpActor): Promise<void> {
    if (actor.superAdmin === true) return;
    if (actor.userId) {
      const [u] = await this.database.db
        .select({ isSuperAdmin: users.isSuperAdmin })
        .from(users)
        .where(eq(users.id, actor.userId))
        .limit(1);
      if (u?.isSuperAdmin) return;
    }
    throw new ForbiddenException('Only Leadhood super admins can do this.');
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    await this.assertSuperAdmin(actor);
    switch (name) {
      case 'list_agent_refusals': {
        const f = {
          organizationId: str(args.organizationId),
          category: str(args.category),
          status: str(args.status),
          from: str(args.from),
          to: str(args.to),
          fingerprint: str(args.fingerprint),
          limit: typeof args.limit === 'number' ? args.limit : null,
        };
        return args.grouped === false || f.fingerprint ? { rows: await this.refusals.list(f) } : this.refusals.groups(f);
      }
      case 'update_agent_refusal_status': {
        const keys = Array.isArray(args.fingerprints) ? args.fingerprints.filter((k): k is string => typeof k === 'string') : [];
        return this.refusals.setStatus(keys, String(args.status || ''), typeof args.note === 'string' ? args.note : undefined, actor.userId || null);
      }
    }
    throw new BadRequestException('Unknown tool');
  }
}
