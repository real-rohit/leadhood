/**
 * Dashboard desks of Desktop mode (a named set of custom dashboards + desktop widgets for one
 * job: Factory, Calling, Owner). Dispatched by McpDashboardDesksExecutor; the same
 * DashboardDesksService and role rules as the app (owner / admin change desks and give them out).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const A = (description: string, items: Record<string, unknown> = { type: 'string' }) => ({
  type: 'array',
  description,
  items,
});
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };

export const MCP_DASHBOARD_DESKS_TOOLS: McpToolDef[] = [
  {
    name: 'list_dashboard_desks',
    scope: 'dashboards.read',
    description:
      'Dashboard desks of Desktop mode: each desk is a named set of custom dashboards (shown live) plus desktop widgets for one job, e.g. Factory desk, Calling desk, Owner desk; members swipe between them. Default: the desks you see, each with only the dashboards you may open. all: true (owner / admin) = every desk with roles, userIds and givenTo (members it was given to). saved: false means the org has not saved its own yet and the three presets are shown (matched to its dashboards by name).',
    inputSchema: obj({ all: B('Every desk and who has it (owner / admin)') }),
    annotations: READ,
  },
  {
    name: 'save_dashboard_desk',
    scope: 'dashboards.write',
    description:
      'Create a desk (no id) or replace one (id from list_dashboard_desks, also preset-owner / preset-factory / preset-calling). Owner / admin. dashboardIds from list_custom_dashboards (max 8, in order); widgets = [{ kind: clock | today | funnel | target | tasks | escalations | aiSpend | calendar | custom, size: small | medium | large | xlarge, widgetId (kind custom: a Widget Studio widget from list_custom_widgets) }] (max 16); roles = owner | admin | manager | agent that get it; userIds = members who get it by name. Each member still sees only the dashboards and widgets their role allows. Show the owner the desk first and save after their yes.',
    inputSchema: obj(
      {
        id: S('Desk id to replace (omit to create)'),
        name: S('Desk name, e.g. Factory desk'),
        icon: S('Tabler icon name (optional)'),
        dashboardIds: A('Custom dashboard ids, in order'),
        widgets: A('Desktop widgets', {
          type: 'object',
          properties: {
            kind: S('Widget kind'),
            size: S('small | medium | large | xlarge'),
            widgetId: S('kind custom: the custom widget id'),
          },
          required: ['kind'],
        }),
        roles: A('Roles that get the desk'),
        userIds: A('Member user ids that get the desk'),
        order: N('Place in the swipe order (0 = first)'),
      },
      ['name'],
    ),
    annotations: WRITE,
  },
  {
    name: 'assign_dashboard_desk',
    scope: 'dashboards.write',
    description:
      'Give a desk to one member, or take it back (give: false), e.g. "give Sonu the Factory desk": find Sonu with list_members and the desk with list_dashboard_desks. Owner / admin. Kept in the member\'s config, so it follows them to every browser; they see it in Desktop mode (My Preferences → Desktop mode) and swipe to it.',
    inputSchema: obj(
      {
        deskId: S('Desk id'),
        userId: S('Member user id'),
        give: B('false = take the desk back (default true)'),
      },
      ['deskId', 'userId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'delete_dashboard_desk',
    scope: 'dashboards.write',
    description:
      'Delete one desk (the dashboards on it stay). Owner / admin. Ask the owner first.',
    inputSchema: obj({ deskId: S('Desk id') }, ['deskId']),
    annotations: { openWorldHint: false, readOnlyHint: false, destructiveHint: true },
  },
];
