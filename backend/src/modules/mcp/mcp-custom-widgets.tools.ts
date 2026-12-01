/**
 * Widget Studio over MCP: custom widgets (small sandboxed HTML cards made with AI) that sit on the
 * Desktop home, on a desk, or inside a custom dashboard. Dispatched by McpCustomWidgetsExecutor;
 * same CustomWidgetsService and role rules as the app (owner / admin / workflow managers change them).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';
import { WIDGET_RUNTIME_GUIDE } from '../custom-widgets/custom-widgets.util.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const A = (description: string) => ({ type: 'array', description, items: { type: 'string' } });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const SIZES = 'small (2x2) | medium (4x2) | large (4x4) | xlarge (8x4)';

const WIDGET_FIELDS = {
  name: S('Widget name, at most 28 characters, e.g. "Dispatch today"'),
  description: S('One line: what it shows'),
  icon: S('Theme icon name (same list as custom dashboards, e.g. truck, chart-bar, phone-call)'),
  color: S('navy | gold | jade | terracotta | teal | rose | olive | brick | stone'),
  html: S(`Self-contained HTML page (max 256 KB). ${WIDGET_RUNTIME_GUIDE}`),
  sizes: A(`Sizes it supports: ${SIZES}`),
  defaultSize: S('One of sizes'),
  tools: A('MCP tool names the page calls with vq.call'),
  status: S('draft (only Widget Studio sees it) | published (in the widget gallery for its people)'),
  visibleToRoles: A('manager | agent; empty = every member (owner / admin always)'),
  visibleToUserIds: A('Member user ids who get it besides the roles'),
};

export const MCP_CUSTOM_WIDGETS_TOOLS: McpToolDef[] = [
  {
    name: 'list_custom_widgets',
    scope: 'dashboards.read',
    description:
      'Custom widgets from Widget Studio: small live cards the business made with AI. Each has id, name, icon, color, sizes, defaultSize, tools, status (draft | published), who it is for, sourceDashboardId (made from that dashboard) and version. Default: the published widgets you may add to your desktop. studio: true (owner / admin / managers of workflows) = every widget, drafts too.',
    inputSchema: obj({ studio: B('Every widget, drafts too (Widget Studio)') }),
    annotations: READ,
  },
  {
    name: 'get_custom_widget',
    scope: 'dashboards.read',
    description: 'One custom widget with its HTML and the prompt it was made from.',
    inputSchema: obj({ widgetId: S('Widget id') }, ['widgetId']),
    annotations: READ,
  },
  {
    name: 'create_custom_widget',
    scope: 'dashboards.write',
    description: `Save a widget you wrote yourself (a new draft unless status is published). Build it for the Leadhood widget runtime: ${WIDGET_RUNTIME_GUIDE} Show the owner what it shows first; publish after their yes.`,
    inputSchema: obj(WIDGET_FIELDS, ['name', 'html']),
    annotations: WRITE,
  },
  {
    name: 'update_custom_widget',
    scope: 'dashboards.write',
    description:
      'Change a widget: any of the fields; a new html saves a new version (old ones stay; restore_custom_widget_version brings one back). status: published puts it in the gallery for its people.',
    inputSchema: obj({ widgetId: S('Widget id'), note: S('What changed (version history)'), ...WIDGET_FIELDS }, ['widgetId']),
    annotations: WRITE,
  },
  {
    name: 'delete_custom_widget',
    scope: 'dashboards.write',
    description: 'Delete a widget (it leaves every desktop, desk and dashboard). Ask the owner first.',
    inputSchema: obj({ widgetId: S('Widget id') }, ['widgetId']),
    annotations: { openWorldHint: false, readOnlyHint: false, destructiveHint: true },
  },
  {
    name: 'list_custom_widget_versions',
    scope: 'dashboards.read',
    description: 'Saved versions of a widget (newest first), with the note or AI prompt of each.',
    inputSchema: obj({ widgetId: S('Widget id') }, ['widgetId']),
    annotations: READ,
  },
  {
    name: 'restore_custom_widget_version',
    scope: 'dashboards.write',
    description: 'Bring an old version of a widget back (saved as a new version; nothing is lost).',
    inputSchema: obj({ widgetId: S('Widget id'), version: N('Version number from list_custom_widget_versions') }, ['widgetId', 'version']),
    annotations: WRITE,
  },
  {
    name: 'generate_custom_widget',
    scope: 'dashboards.write',
    description:
      'Make a widget from plain words with Leadhood\'s AI, e.g. "today\'s dispatch: trucks out, pending loads, late ones". It picks the data tools, writes the card for every size and saves it as a draft. widgetId = change that widget instead (a new version), e.g. "make the number bigger, add a small list". dryRun: true returns it without saving. Uses the org\'s AI credits. Show the result, then publish with update_custom_widget status: published.',
    inputSchema: obj(
      {
        prompt: S('What the widget should show, in plain words'),
        widgetId: S('Change this widget instead of making a new one'),
        dryRun: B('Write it but do not save'),
      },
      ['prompt'],
    ),
    annotations: WRITE,
  },
  {
    name: 'generate_widgets_from_dashboard',
    scope: 'dashboards.write',
    description:
      'Split a custom dashboard (list_custom_dashboards) into separate widgets: its key numbers, short lists and charts, each loading its own data. Saved as drafts for the dashboard\'s own audience (publish: true = published right away). Pieces already made from this dashboard are skipped, so it is safe to run again. dryRun: true lists what it would make. Uses AI credits.',
    inputSchema: obj(
      {
        dashboardId: S('Custom dashboard id'),
        publish: B('Publish them for the dashboard\'s audience now'),
        max: N('At most this many widgets (1-6)'),
        dryRun: B('List what would be made, save nothing'),
      },
      ['dashboardId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'place_custom_widget',
    scope: 'dashboards.write',
    description: `Put a widget on a desk (deskId from list_dashboard_desks; owner / admin) or inside a custom dashboard as a block (dashboardId; a new dashboard version). size: ${SIZES}, one the widget supports (default its defaultSize). To put one on a member's own desktop home, they add it from Edit widgets, Add widget.`,
    inputSchema: obj(
      {
        widgetId: S('Widget id'),
        deskId: S('Desk id (one of deskId / dashboardId)'),
        dashboardId: S('Custom dashboard id'),
        size: S(SIZES),
      },
      ['widgetId'],
    ),
    annotations: WRITE,
  },
];
