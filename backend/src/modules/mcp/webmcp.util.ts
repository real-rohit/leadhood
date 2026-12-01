/**
 * WebMCP: the dashboard page hands CRM tools to an AI agent built into the browser
 * (Chrome `document.modelContext`). The agent works inside the logged-in session,
 * as that person, with the same permissions as the app.
 * Stored in `organizations.settings.webMcp`, edited in Settings → Live Connect.
 */
import { MCP_TOOLS, type McpToolDef } from './mcp-tools.catalog.js';
import { hasMcpScope } from './mcp.constants.js';
import { dashboardScopesForRole, memberWriteScopes } from './mcp-role-scopes.util.js';

export type WebMcpSettings = {
  /** Show CRM tools to the browser's AI agent. Off by default. */
  enabled: boolean;
  /** Also tools that change data (create / update / send). Delete tools are never shown. */
  allowChanges: boolean;
};

export const DEFAULT_WEBMCP: WebMcpSettings = { enabled: false, allowChanges: false };

export function resolveWebMcpSettings(raw: unknown): WebMcpSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    enabled: r.enabled === true,
    allowChanges: r.allowChanges === true,
  };
}

/** Tools never handed to a browser agent: raw audio, and the tool that turns this setting on. */
const WEBMCP_EXCLUDED = new Set(['get_call_recording', 'update_webmcp_settings']);

/**
 * Scopes for one person's browser agent: the areas the app shows that role
 * (as Custom Dashboards), plus day-to-day write scopes when changes are allowed.
 * Owner/admin get everything.
 */
export function webMcpScopesForRole(role: string, allowChanges: boolean): string[] {
  const reads = dashboardScopesForRole(role);
  if (reads.includes('*')) return ['*'];
  if (!allowChanges) return reads;
  return [...reads, ...memberWriteScopes(reads)];
}

function isDelete(def: McpToolDef) {
  return def.annotations?.destructiveHint === true || /\.delete$/.test(def.scope || '');
}

/** The catalogue entries a browser agent may use, for these scopes and settings. */
export function webMcpToolDefs(
  scopes: string[],
  settings: WebMcpSettings,
  hidden: Set<string> = new Set(),
): McpToolDef[] {
  if (!settings.enabled) return [];
  return MCP_TOOLS.filter((def) => {
    if (WEBMCP_EXCLUDED.has(def.name) || hidden.has(def.name)) return false;
    if (isDelete(def)) return false;
    const readOnly = def.annotations?.readOnlyHint === true;
    if (!readOnly && !settings.allowChanges) return false;
    return !def.scope || hasMcpScope(scopes, def.scope);
  });
}

/**
 * What the page registers with `document.modelContext.registerTool`. CRM data holds
 * text written by customers, so every result is marked untrusted; every change asks
 * the agent to confirm with the person first.
 */
export function toWebMcpTool(def: McpToolDef) {
  const readOnly = def.annotations?.readOnlyHint === true;
  return {
    name: def.name,
    description: def.description,
    inputSchema: def.inputSchema || { type: 'object', properties: {} },
    annotations: {
      readOnlyHint: readOnly,
      untrustedContentHint: true,
      ...(!readOnly && { consequentialHint: true }),
    },
  };
}
