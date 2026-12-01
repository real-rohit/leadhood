/**
 * App usage (which screens members open, for how long, Desktop mode vs classic). Dispatched by
 * McpAppUsageExecutor (mcp-app-usage.executor.ts). Owner / admin only, like the App usage page.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });

export const MCP_APP_USAGE_TOOLS: McpToolDef[] = [
  {
    name: 'get_app_usage',
    scope: 'analytics.read',
    description:
      'App usage of this workspace: for every screen (route pattern like /dashboard/leads/[id]) the opens, total and median seconds on it, how many members opened it, Desktop mode vs classic share, last opened and opens per day; plus each member\'s opens, time and screens. Only screen names and time are kept, never what was on the screen. Owner/admin only. Filter by date range (IST, default last 14 days, up to 180), role, one member or shell. Screens nobody opened stay in the app; "not opened in 30 days" is information only.',
    inputSchema: {
      type: 'object',
      properties: {
        from: S('First day, YYYY-MM-DD (IST). Default: 13 days before `to`.'),
        to: S('Last day, YYYY-MM-DD (IST). Default: today.'),
        role: { type: 'string', enum: ['owner', 'admin', 'manager', 'agent'], description: 'Only members with this role' },
        userId: S('Only this member (user id from list_team)'),
        shell: { type: 'string', enum: ['classic', 'desktop'], description: 'Only views in Desktop mode or in the classic layout' },
      },
      required: [],
    },
    annotations: { openWorldHint: false, readOnlyHint: true, destructiveHint: false },
  },
];
