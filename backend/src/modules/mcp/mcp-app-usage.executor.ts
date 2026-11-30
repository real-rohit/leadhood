import { BadRequestException, Injectable } from '@nestjs/common';
import { ScreenViewsService } from '../screen-views/screen-views.service.js';
import { MCP_APP_USAGE_TOOLS } from './mcp-app-usage.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_APP_USAGE_TOOLS.map((t) => t.name));

/** App usage over MCP: same service and owner/admin rule as the App usage page. */
@Injectable()
export class McpAppUsageExecutor {
  constructor(private readonly screenViews: ScreenViewsService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    switch (name) {
      case 'get_app_usage':
        return this.screenViews.summary(
          actor.organizationId,
          actor.superAdmin && actor.viaSuperAdmin ? 'super_admin' : actor.role,
          {
            from: args.from,
            to: args.to,
            role: args.role,
            userId: args.userId,
            shell: args.shell,
          },
        );
      default:
        throw new BadRequestException(`Unknown tool: ${name}`);
    }
  }
}
