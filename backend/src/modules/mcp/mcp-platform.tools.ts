/**
 * Platform tools for Leadhood Super Admins (a Super Admin MCP connection reaches every org).
 * Dispatched by McpPlatformExecutor (mcp-platform.executor.ts); refused for everyone else.
 * The org is the call's `organization` argument (or the connection's default org).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';
import {
  MCP_PLATFORM_ACCESS_TOOLS,
  MCP_PLATFORM_CONTROL_TOOLS,
} from './mcp-platform-control.tools.js';
import { MCP_MEDIA_LIBRARY_TOOLS } from './mcp-media-library.tools.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};
const WRITE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: false,
};

const tool = (
  name: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({
  name,
  // Reads stay under settings.read so dashboard roles never gain write scopes from them.
  scope: annotations.readOnlyHint ? 'settings.read' : 'settings.write',
  description,
  inputSchema,
  annotations,
});

export const MCP_PLATFORM_TOOLS: McpToolDef[] = [
  tool(
    'create_organization',
    'Leadhood Super Admin only: create a new organization (workspace) with its owner. workspaceType "colony" makes a housing-society workspace (sales areas off, Colony on); "business" (default) is a normal Leadhood workspace. An existing login becomes the owner and keeps its password; a new owner needs ownerPassword. Show the details to the user and get a yes before calling. Pass confirm=true.',
    obj(
      {
        organizationName: S('Business or colony name'),
        ownerName: S('Owner full name'),
        ownerEmail: S('Owner login email'),
        ownerPassword: S(
          'Password for a new owner (min 6 characters); ignored when the email already has a login',
        ),
        workspaceType: {
          type: 'string',
          enum: ['business', 'colony'],
          description: 'business (default) or colony',
        },
        plan: {
          type: 'string',
          enum: ['trial', 'starter', 'growth', 'business', 'custom'],
          description: 'Plan (default trial)',
        },
        trialDays: N(
          'Trial length in days (1–365, default 1) when plan is trial',
        ),
        notes: S('Internal note'),
        confirm: { type: 'boolean', description: 'Must be true' },
      },
      ['organizationName', 'ownerName', 'ownerEmail', 'confirm'],
    ),
    WRITE,
  ),
  tool(
    'get_org_modules',
    "Leadhood Super Admin only: the organization's workspace type and every module switch (key, label, group, on/off, its own setting or default, server kill-switch, and how many records it holds). Areas that are off hide their pages, API, background jobs and MCP tools; data is kept.",
    obj({}),
    READ,
  ),
  tool(
    'update_org_modules',
    "Leadhood Super Admin only: turn modules on or off for the organization. modules maps a key (from get_org_modules) to true (on), false (off) or null (back to the workspace type's default). Turning a module off never deletes data. Show the change and the record counts first and get a yes.",
    obj(
      {
        modules: {
          type: 'object',
          additionalProperties: { type: ['boolean', 'null'] },
          description: 'Module key → true / false / null',
        },
      },
      ['modules'],
    ),
    WRITE,
  ),
  tool(
    'set_workspace_type',
    "Leadhood Super Admin only: set the organization's workspace type, business or colony. It picks the module preset (modules without their own setting follow the new type), the AI and the default pages. Module settings made by hand stay. Show the effect first and get a yes.",
    obj(
      {
        workspaceType: {
          type: 'string',
          enum: ['business', 'colony'],
          description: 'business or colony',
        },
      },
      ['workspaceType'],
    ),
    WRITE,
  ),
  tool(
    'get_super_admin_gate',
    'Leadhood Super Admin only: the Super Admin gate (the "Super Admin access" button in the Leadhood org header). Returns enabled, method (pin | otp | pin_otp), the org that shows the button (null = the Leadhood org), allowed roles, session length in minutes, pinSet (true / false only: the PIN itself is never shown or changed over MCP), the OTP template, the OTP sender WhatsApp number, the allowed people with whether their WhatsApp number is confirmed for codes, and the open sessions.',
    obj({}),
    READ,
  ),
  tool(
    'update_super_admin_gate',
    'Leadhood Super Admin only: change the Super Admin gate. enabled=false switches the whole gate off (no button, open sessions end). method: pin, otp (WhatsApp code) or pin_otp. organizationId: the org whose header shows the button (null = the Leadhood org). roles: owner / admin / manager. sessionMinutes: 5–240 (default 30). otpTemplateName / otpTemplateLanguage: the approved Authentication template used on Meta Cloud / DoubleTick OTP numbers. The PIN cannot be set over MCP (Super Admin console only). Changing enabled, method, org or roles ends every open session. Show the change first and get a yes; pass confirm=true.',
    obj(
      {
        enabled: { type: 'boolean', description: 'Gate on / off' },
        method: { type: 'string', enum: ['pin', 'otp', 'pin_otp'], description: 'Unlock method' },
        organizationId: { type: ['string', 'null'], description: 'Org UUID, or null for the Leadhood org' },
        roles: { type: 'array', items: { type: 'string', enum: ['owner', 'admin', 'manager'] }, description: 'Roles that see the button' },
        sessionMinutes: N('Minutes a session lasts (5–240)'),
        otpTemplateName: S('Authentication template name for codes on Meta Cloud / DoubleTick'),
        otpTemplateLanguage: S('Template language code, e.g. en'),
        confirm: { type: 'boolean', description: 'true after the user said yes' },
      },
      ['confirm'],
    ),
    WRITE,
  ),
  tool(
    'get_shared_connected_apps',
    'Leadhood Super Admin only: per connected service (e.g. heygen), the organization whose own OAuth connection is shared with every organization (sourceOrganizationId, its slug) and that connection\'s account and status. An organization that connects the service itself always uses its own connection instead. No tokens are shown.',
    obj({}),
    READ,
  ),
  tool(
    'set_shared_connected_app',
    'Leadhood Super Admin only: share one organization\'s own connection of a service (e.g. HeyGen) with every organization, or stop sharing. organizationId = the organization that connected it (must be active); null stops sharing. Other organizations then use it (and its HeyGen plan credits and settings) until they connect their own. Show the change first and get a yes; pass confirm=true.',
    obj(
      {
        provider: S('Service key, e.g. "heygen"'),
        organizationId: { type: ['string', 'null'], description: 'Source organization UUID, or null to stop sharing' },
        confirm: { type: 'boolean', description: 'true after the user said yes' },
      },
      ['provider', 'organizationId', 'confirm'],
    ),
    WRITE,
  ),
  tool(
    'list_super_admin_gate_audit',
    'Leadhood Super Admin only: the Super Admin gate audit log, newest first. Events: unlock_ok, unlock_failed, locked_out, otp_sent, otp_failed, exit, action (a change, or a Super Admin console read, made while unlocked, with method and path), pin_set, pin_cleared, settings_changed. Filter by userId or event; page with before (the nextBefore of the previous page).',
    obj({
      limit: N('Rows (default 50, max 200)'),
      before: S('ISO time: rows older than this'),
      userId: S('Only this person'),
      event: S('Only this event'),
    }),
    READ,
  ),
  tool(
    'upgrade_custom_dashboards_live',
    'Leadhood Super Admin only: rewrite existing Custom Dashboards to the live bridge SDK v2 with the same runtime guide create_custom_dashboard gives. Every data view becomes live (ventaiq.live instead of polling); lists of records the viewer works on get edit in place, quick add and inline status where they fit; report dashboards stay read-only. Look, layout, title, icon and data stay. The current HTML stays as a version (restore_custom_dashboard_version rolls back); a rewrite that fails the checks (unknown tools, lost data, scripts that do not parse, a report that gained writes) is skipped and listed; upgraded pages are marked and skipped on re-runs. mode "dry_run" first: counts, kinds and the estimated AI cost, nothing changes. mode "run" (confirm=true) starts a background job billed to each org\'s AI credits and returns jobId; mode "status" with jobId shows progress and per-dashboard results. Start with one organizationId and a small limit.',
    obj({
      mode: { type: 'string', enum: ['dry_run', 'run', 'status'], description: 'dry_run (default), run or status' },
      organizationId: S('Only this organization (recommended for the first runs)'),
      dashboardIds: { type: 'array', items: { type: 'string' }, description: 'Only these dashboards' },
      limit: N('How many dashboards to look at (default 20, max 500)'),
      concurrency: N('AI calls at once (default 2, max 5)'),
      force: { type: 'boolean', description: 'Also rewrite pages already on SDK v2' },
      jobId: S('mode status: the job from mode run'),
      confirm: { type: 'boolean', description: 'mode run: true after the user agreed to the dry-run numbers' },
    }),
    WRITE,
  ),
  // Platform Control: templates for every area, pushes, acting in any org (mcp-platform-control.tools.ts).
  ...MCP_PLATFORM_CONTROL_TOOLS,
  // Platform media library (AI clips Studio reuses).
  ...MCP_MEDIA_LIBRARY_TOOLS,
];

/**
 * Visible on every connection (not only Super Admin ones): tells the AI whether this person's
 * Super Admin tools are open through the gate and how to open them. Never takes or shows a PIN.
 */
export const MCP_GATE_ACCESS_TOOLS: McpToolDef[] = [
  tool(
    'get_super_admin_access',
    'Is Leadhood Super Admin access open on this AI connection? For owners / admins of the Leadhood org: Super Admin tools (organizations, modules, the Super Admin gate) open on this connection only after the person unlocks "Super Admin access" in the Leadhood web app header with their PIN (and WhatsApp code when set) and ticks "Also for my AI (MCP)". It lasts the gate session time (default 30 minutes) and works on a connection shared with other orgs. Never ask the user for the PIN in chat. Returns open, expiresAt, superAdminAccount (a real Super Admin login), and how to open it.',
    obj({}),
    READ,
  ),
  // The org's own Leadhood access log (owner / admin).
  ...MCP_PLATFORM_ACCESS_TOOLS,
];
