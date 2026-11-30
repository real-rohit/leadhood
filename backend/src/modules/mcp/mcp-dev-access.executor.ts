import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import { isPlatformOwner } from '../bot-command-center/platform-owner.guard.js';
import { DevAccessService } from '../dev-access/dev-access.service.js';
import { MCP_DEV_ACCESS_TOOLS } from './mcp-dev-access.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_DEV_ACCESS_TOOLS.map((t) => t.name));

/** System Console → Developers over MCP: read only, platform owner (CTO) only, never via the PIN gate. */
@Injectable()
export class McpDevAccessExecutor {
  constructor(
    private readonly dev: DevAccessService,
    private readonly database: DatabaseService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, _args: Record<string, unknown>) {
    if (actor.superAdminElevationId || !(await isPlatformOwner(this.database.db, actor.userId))) {
      throw new ForbiddenException('Only the platform owner (CTO) can see developer access.');
    }
    switch (name) {
      case 'list_developers':
        return this.dev.list({ userId: actor.userId });
      default:
        throw new BadRequestException(`Unknown tool: ${name}`);
    }
  }
}
