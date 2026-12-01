import { BadRequestException, Injectable } from '@nestjs/common';
import { CustomWidgetsService } from '../custom-widgets/custom-widgets.service.js';
import { MCP_CUSTOM_WIDGETS_TOOLS } from './mcp-custom-widgets.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_CUSTOM_WIDGETS_TOOLS.map((t) => t.name));
const FIELDS = [
  'name',
  'description',
  'icon',
  'color',
  'html',
  'sizes',
  'defaultSize',
  'tools',
  'status',
  'visibleToRoles',
  'visibleToUserIds',
  'note',
] as const;

/** Widget Studio over MCP: same service and role rules as the app. */
@Injectable()
export class McpCustomWidgetsExecutor {
  constructor(private readonly widgets: CustomWidgetsService) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const viewer = { organizationId: actor.organizationId, userId: actor.userId, role: actor.role };
    const str = (k: string) => {
      const v = args[k];
      if (typeof v !== 'string' || !v.trim()) throw new BadRequestException(`${k} is required`);
      return v.trim();
    };
    const opt = (k: string) => (typeof args[k] === 'string' && (args[k] as string).trim() ? (args[k] as string).trim() : undefined);
    const input = () => {
      const out: Record<string, unknown> = {};
      for (const f of FIELDS) if (args[f] !== undefined) out[f] = args[f];
      return out;
    };
    switch (name) {
      case 'list_custom_widgets':
        return this.widgets.list(viewer, { studio: args.studio === true });
      case 'get_custom_widget':
        return this.widgets.get(viewer, str('widgetId'));
      case 'create_custom_widget':
        return this.widgets.create(viewer, input() as any);
      case 'update_custom_widget':
        return this.widgets.update(viewer, str('widgetId'), input() as any);
      case 'delete_custom_widget':
        return this.widgets.remove(viewer, str('widgetId'));
      case 'list_custom_widget_versions':
        return this.widgets.listVersions(viewer, str('widgetId'));
      case 'restore_custom_widget_version': {
        const version = Number(args.version);
        if (!Number.isInteger(version) || version < 1) throw new BadRequestException('version is required');
        return this.widgets.restoreVersion(viewer, str('widgetId'), version);
      }
      case 'generate_custom_widget':
        return this.widgets.generate(viewer, {
          prompt: str('prompt'),
          widgetId: opt('widgetId'),
          dryRun: args.dryRun === true,
        });
      case 'generate_widgets_from_dashboard':
        return this.widgets.fromDashboard(viewer, str('dashboardId'), {
          dryRun: args.dryRun === true,
          publish: args.publish === true,
          max: typeof args.max === 'number' ? Math.max(1, Math.min(6, Math.floor(args.max))) : undefined,
        });
      case 'place_custom_widget': {
        const deskId = opt('deskId');
        const dashboardId = opt('dashboardId');
        if (!deskId && !dashboardId) throw new BadRequestException('deskId or dashboardId is required');
        return deskId
          ? this.widgets.placeOnDesk(viewer, str('widgetId'), deskId, opt('size'))
          : this.widgets.placeOnDashboard(viewer, str('widgetId'), dashboardId!, opt('size'));
      }
      default:
        throw new BadRequestException(`Unknown tool: ${name}`);
    }
  }
}
