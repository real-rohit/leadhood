import { BadRequestException, Injectable } from '@nestjs/common';
import { ConnectedAppsService } from '../connected-apps/connected-apps.service.js';
import { MCP_CONNECTED_APPS_TOOLS } from './mcp-connected-apps.tools.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_CONNECTED_APPS_TOOLS.map((t) => t.name));

/** Settings → Connected Apps over MCP — same service and owner/admin rule as the web page. */
@Injectable()
export class McpConnectedAppsExecutor {
  constructor(private readonly apps: ConnectedAppsService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private provider(args: Record<string, unknown>): string {
    const p = typeof args.provider === 'string' ? args.provider.trim() : '';
    if (!p) throw new BadRequestException('provider is required');
    return p;
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    const who = { userId: actor.userId || null, role: actor.role };
    const connectPage = `${this.apps.urls().frontend}/dashboard/settings/organization/connected-apps`;
    switch (name) {
      case 'list_connected_apps':
        return { ...(await this.apps.overview(org, actor.role)), connectPage };
      case 'get_connected_app':
        return { ...(await this.apps.get(org, actor.role, this.provider(args))), connectPage };
      case 'get_connected_app_activity':
        return this.apps.activity(org, this.provider(args), Number(args.limit) || 50);
      case 'update_connected_app':
        return this.apps.update(org, who, this.provider(args), {
          enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
          settings:
            args.settings && typeof args.settings === 'object'
              ? (args.settings as Record<string, unknown>)
              : undefined,
        });
      case 'refresh_connected_app_tools':
        return this.apps.refreshTools(org, who, this.provider(args));
      case 'disconnect_connected_app':
        requireConfirm(args, name);
        return this.apps.disconnect(org, who, this.provider(args));
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }
}
