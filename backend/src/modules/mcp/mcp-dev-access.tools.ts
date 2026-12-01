/**
 * System Console → Developers over MCP, read only: who has Leadhood prod access. Dispatched by
 * McpDevAccessExecutor (mcp-dev-access.executor.ts); platform owner (CTO) only. Changes need the
 * CTO passkey, so they are not on MCP.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

export const MCP_DEV_ACCESS_TOOLS: McpToolDef[] = [
  tool(
    'list_developers',
    'settings.read',
    'Platform owner (CTO) only: members of the Leadhood workspace and their developer access — isDeveloper, passkeys, SSH keys (fingerprint, added, lastSeenByHostAt = last time the prod host synced it), active dev tokens, MCP connections, and the Coolify checklist status (none | requested | invited | active | remove_pending | removed). Read only: marking, freezing, deleting and removing access are done in System Console → Developers with the CTO passkey, never over MCP.',
    obj({}),
    READ,
  ),
];
