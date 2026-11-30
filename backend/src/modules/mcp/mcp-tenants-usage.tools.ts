/**
 * Tenants usage (Leadhood workspace → Tenants → AI usage): AI credits, spend and margin per customer
 * workspace. Dispatched by McpTenantsUsageExecutor (mcp-tenants-usage.executor.ts).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};

export const MCP_TENANTS_USAGE_TOOLS: McpToolDef[] = [
  {
    name: 'get_tenants_usage',
    scope: 'settings.read',
    description:
      "Leadhood workspace only (owners / admins of Leadhood's own workspace, or super admins signed in to it; every other workspace is refused): AI usage of every customer workspace, the same as Tenants → AI usage. Per workspace: plan, status (trial / active / locked), exempt and own-key (BYOK) flags; AI credits for the period (quota or unlimited, used, remaining, % used, near quota, top-up balance, top-ups bought this month in ₹); spend today / this week (from Monday) / this month in India time — credits, revenue (credits charged ÷ credits per rupee, in ₹), real vendor cost Leadhood pays (USD and ₹) and margin (revenue − cost; lossMaking when cost is higher); this month by area (chat, embeddings, stt, tts, image, video, whatsapp). Plus totals for all workspaces and a 30-day daily trend. With organizationId: that workspace's detail instead (its row, trend, top features, services, top users, the biggest single calls of the last 30 days). format=csv returns the list as CSV text.",
    inputSchema: {
      type: 'object',
      properties: {
        organizationId: S(
          'One workspace id (from list_tenants or this list) for its detail',
        ),
        plan: {
          type: 'string',
          enum: ['all', 'trial', 'starter', 'growth', 'business', 'custom'],
          description: 'Only this plan (default all)',
        },
        filter: {
          type: 'string',
          enum: ['all', 'near_quota', 'loss_making'],
          description:
            'near_quota = used at or above the warning %; loss_making = cost above revenue this month',
        },
        search: S('Part of a workspace name, slug or id'),
        sort: {
          type: 'string',
          enum: ['cost', 'margin', 'credits', 'used_pct', 'name'],
          description:
            'cost (default) = vendor cost this month, highest first; margin = lowest first',
        },
        format: {
          type: 'string',
          enum: ['json', 'csv'],
          description: 'csv = CSV text for a spreadsheet',
        },
      },
      required: [],
    },
    annotations: READ,
  },
];
