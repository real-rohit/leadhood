import { MCP_TOOLS } from './mcp-tools.catalog.js';

/** Read scopes an agent's dashboards may use — the same areas the app shows an agent. */
const AGENT_SCOPES = [
  'leads.read',
  'inbox.read',
  'customers.read',
  'products.read',
  'catalogs.read',
  'followups.read',
  'tasks.read',
  'operations.read',
  'gallery.read',
  'notifications.read',
  'dashboards.read',
  'vastu.read',
  // Report and call tools limit an agent to their own numbers (reportScope / inbox scope).
  'calls.read',
  'reports.read',
];

/**
 * Tools under the agent scopes above that are not limited to the agent's own data
 * (whole-team health, every lead's calls) or that change data. Agents never get them.
 */
const AGENT_HIDDEN_TOOLS = new Set([
  'get_agent_health',
  'get_call_report_leads',
  'get_lead_calls',
  'save_call_transcript',
  // Org-wide catalogue numbers show other agents' leads.
  'get_catalog_analytics',
  'get_product_interest',
  'get_catalog_overview',
]);

/** Managers read everything except org / WhatsApp settings. */
const MANAGER_EXCLUDED = new Set(['settings.read']);

export function dashboardScopesForRole(role: string): string[] {
  if (role === 'owner' || role === 'admin' || role === 'super_admin')
    return ['*'];
  if (role === 'manager') {
    const reads = new Set(
      MCP_TOOLS.filter((t) => t.annotations?.readOnlyHint === true && t.scope)
        .map((t) => t.scope)
        .filter((s) => !MANAGER_EXCLUDED.has(s)),
    );
    return [...reads];
  }
  return AGENT_SCOPES;
}

/**
 * AI Brain tools an agent may call on themself (addendum D): reads, memory edits (gated by
 * `memberMemoryEdit` in the service), schedule toggles for their own sounds / motion / voice /
 * 7-day quiet. The executor enforces self-only; this list lets dashboards / WebMCP offer them.
 */
export const AGENT_BRAIN_SELF_TOOLS = new Set([
  'get_agent_brain_map',
  'get_agent_memory',
  'add_agent_memory',
  'update_agent_memory',
  'delete_agent_memory',
  'restore_agent_memory',
  'clear_agent_memory',
  'update_agent_memory_summary',
  'get_agent_schedules',
  'update_agent_schedule',
  'get_agent_history',
  'undo_agent_action',
  'get_agent_member_health',
]);

/** Day-to-day work a manager / agent may change (dashboards, and WebMCP when changes are on). */
export const MEMBER_WRITE_MODULES = new Set([
  'leads',
  'inbox',
  'customers',
  'followups',
  'tasks',
  'operations',
  'notifications',
  'escalations',
  'enquiries',
  // Checking AI matches on customer photos (Photo Gallery): own chats for agents, team for managers.
  'gallery',
]);

/**
 * Write (and, with `deletes`, delete) scopes for the member modules a role can read.
 * Services still check the role's own permissions (an agent edits only their own leads).
 */
export function memberWriteScopes(reads: string[], deletes = false): string[] {
  const mods = [
    ...new Set(
      reads.map((s) => s.split('.')[0]).filter((m) => MEMBER_WRITE_MODULES.has(m)),
    ),
  ];
  return mods.flatMap((m) => (deletes ? [`${m}.write`, `${m}.delete`] : [`${m}.write`]));
}

/**
 * Scopes a Custom Dashboard runs tools with: the viewer's read areas plus the same
 * day-to-day write / delete areas. Owner / admin: every tool.
 */
export function dashboardCallScopesForRole(role: string): string[] {
  const reads = dashboardScopesForRole(role);
  if (reads.includes('*')) return ['*'];
  return [...reads, ...memberWriteScopes(reads, true)];
}

/** Tools a role may not use even though its scopes cover them. */
export function toolsHiddenForRole(role: string): Set<string> {
  return dashboardScopesForRole(role) === AGENT_SCOPES ? AGENT_HIDDEN_TOOLS : new Set();
}
