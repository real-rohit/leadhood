/**
 * Connected Apps tools — the CRM's own OAuth connections to outside MCP services (HeyGen first).
 * Dispatched by McpConnectedAppsExecutor; same service and owner/admin rule as
 * Settings → Connected Apps. Connecting needs the browser sign-in, so tools return the page link.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE = { openWorldHint: true, readOnlyHint: false, destructiveHint: true };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const PROVIDER = S('Service key from list_connected_apps, e.g. "heygen"');

export const MCP_CONNECTED_APPS_TOOLS: McpToolDef[] = [
  tool(
    'list_connected_apps',
    'settings.read',
    'Outside services Leadhood connects to over MCP (Settings → Connected Apps), e.g. HeyGen for videos: whether each is connected, the signed-in account, status (active / needs_reconnect), on/off, its settings, the tools it offers and which ones Leadhood may call. Connecting only works in the browser: give the owner connectPage.',
    obj({}),
    READ,
  ),
  tool(
    'get_connected_app',
    'settings.read',
    'One connected service in detail, with its last 20 calls (who, tool, ok/error, time).',
    obj({ provider: PROVIDER }, ['provider']),
    READ,
  ),
  tool(
    'get_connected_app_activity',
    'settings.read',
    'Calls Leadhood made to a connected service, newest first.',
    obj({ provider: PROVIDER, limit: N('How many rows (1–200, default 50)') }, ['provider']),
    READ,
  ),
  tool(
    'update_connected_app',
    'settings.write',
    'Owner/admin: switch a connected service on or off, or change its settings. Only the fields given change. HeyGen settings: monthlyMinuteCap (number of video minutes a month, null = no limit), whoCanUse ("owner_admin" or "all_members").',
    obj(
      {
        provider: PROVIDER,
        enabled: B('false = nothing in Leadhood may use this service'),
        settings: { type: 'object', description: 'Setting key → value, per service' },
      },
      ['provider'],
    ),
    WRITE,
  ),
  tool(
    'refresh_connected_app_tools',
    'settings.write',
    'Owner/admin: read the tool list from the service again. Also a quick test that the connection still works.',
    obj({ provider: PROVIDER }, ['provider']),
    WRITE,
  ),
  tool(
    'disconnect_connected_app',
    'settings.write',
    'Owner/admin: sign Leadhood out of a service and delete the stored sign-in. Features that use it stop until someone connects again. Needs confirm=true.',
    obj({ provider: PROVIDER, confirm: B('Must be true') }, ['provider', 'confirm']),
    DESTRUCTIVE,
  ),
];
