import { BadRequestException, Injectable } from '@nestjs/common';
import { DashboardDesksService } from '../custom-dashboards/dashboard-desks.service.js';
import { MCP_DASHBOARD_DESKS_TOOLS } from './mcp-dashboard-desks.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_DASHBOARD_DESKS_TOOLS.map((t) => t.name));

/** Dashboard desks over MCP: same service and role rules as the desktop app. */
@Injectable()
export class McpDashboardDesksExecutor {
  constructor(private readonly desks: DashboardDesksService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const viewer = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: actor.role,
    };
    const str = (k: string) => {
      const v = args[k];
      if (typeof v !== 'string' || !v.trim())
        throw new BadRequestException(`${k} is required`);
      return v.trim();
    };
    switch (name) {
      case 'list_dashboard_desks':
        return args.all === true
          ? this.desks.listAll(viewer)
          : this.desks.listMine(viewer);
      case 'save_dashboard_desk':
        return this.desks.save(viewer, args);
      case 'assign_dashboard_desk':
        return this.desks.assign(
          viewer,
          str('deskId'),
          str('userId'),
          args.give !== false,
        );
      case 'delete_dashboard_desk':
        return this.desks.remove(viewer, str('deskId'));
      default:
        throw new BadRequestException(`Unknown tool: ${name}`);
    }
  }
}
