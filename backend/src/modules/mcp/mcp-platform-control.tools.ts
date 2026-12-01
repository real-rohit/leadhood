/**
 * Platform Control over MCP (docs/superadmin/control-map.md): platform templates for every
 * configurable area, pushes to tenants, acting inside any org, and the Leadhood access log.
 * Super Admin tools are part of MCP_PLATFORM_TOOLS (hidden for everyone else);
 * get_platform_access_log is for an org's own owner / admins. Dispatched by
 * McpPlatformControlExecutor through McpPlatformExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const A = (description: string) => ({ type: 'array', description, items: { type: 'string' } });
const O = (description: string) => ({ type: 'object', description, additionalProperties: true });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };

const tool = (
  name: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({
  name,
  scope: annotations.readOnlyHint ? 'settings.read' : 'settings.write',
  description,
  inputSchema,
  annotations,
});

const TARGET = {
  organizationIds: A('Organization ids to push to (from list_tenants / list_organizations)'),
  all: B('true = every live organization (instead of organizationIds)'),
};

export const MCP_PLATFORM_CONTROL_TOOLS: McpToolDef[] = [
  tool(
    'list_template_areas',
    'Super Admin: every area a platform template can hold (AI employees, follow-up rules, routing rules, lead stages, custom intents, nurture playbooks, ops forms, dashboards, document / WhatsApp / product settings …) with the fields each one takes and the MCP tools it is applied with.',
    obj({}),
    READ,
  ),
  tool(
    'list_platform_templates',
    'Super Admin: the platform template library, optionally for one area: name, current version, how many tenants use it, how many are linked, behind the current version, or failed.',
    obj({ area: S('Area key from list_template_areas'), includeArchived: B('Also archived templates') }),
    READ,
  ),
  tool(
    'get_platform_template',
    'Super Admin: one template with every version (payload, note) and every tenant that uses it (copy / linked, version, fields the tenant changed, status).',
    obj({ templateId: S('Template id') }, ['templateId']),
    READ,
  ),
  tool(
    'save_platform_template',
    'Super Admin: create a platform template (area + name + payload) or, with templateId, save a new version of one (it becomes the current version; linked tenants follow only after sync_platform_template). payload holds the area fields (see list_template_areas), e.g. for ai_employee: name, title, avatar, job, duties, tools, dailyBudgetUsd, preset. Show it to the user first.',
    obj({
      templateId: S('Existing template (save a new version)'),
      area: S('Area key (new template)'),
      name: S('Template name'),
      description: S('What it is for'),
      payload: O('The area fields'),
      note: S('What changed in this version'),
    }, ['payload']),
    WRITE,
  ),
  tool(
    'capture_platform_template',
    'Super Admin: read an existing record or settings from one organization as template fields (to start a template from a tenant that is set up well). Returns the payload; save it with save_platform_template.',
    obj({
      area: S('Area key'),
      organizationId: S('Organization to copy from'),
      targetId: S('Record id in that org (for item areas, e.g. the AI employee id)'),
    }, ['area', 'organizationId']),
    READ,
  ),
  tool(
    'preview_platform_template_push',
    'Super Admin: what a push would do in each organization, without changing anything: create or update, the fields that change, the fields kept because the tenant changed them (linked).',
    obj({
      templateId: S('Template id'),
      ...TARGET,
      mode: S('copy (tenant owns it) | linked (follows template updates; tenant changes kept)', { enum: ['copy', 'linked'] }),
      version: N('Version to push (default: current)'),
      force: B('Overwrite fields the tenant changed too'),
    }, ['templateId']),
    READ,
  ),
  tool(
    'push_platform_template',
    'Super Admin: apply a template to one, many or all organizations through each area\'s own tools. copy = applied once, the tenant can edit it; linked = it follows new versions and fields the tenant changed are kept. Call it with dryRun=true first (same as preview_platform_template_push) and show the user the per-tenant result; push for real only after they say yes. Each result has fromVersion / fromMode: to undo, push fromVersion to those tenants with force=true. Every push is in each tenant\'s Leadhood access log. Requires confirm=true unless dryRun.',
    obj({
      templateId: S('Template id'),
      ...TARGET,
      mode: S('copy | linked', { enum: ['copy', 'linked'] }),
      version: N('Version to push (default: current)'),
      force: B('Overwrite fields the tenant changed too'),
      dryRun: B('true = only show what would change (nothing is written)'),
      confirm: B('Must be true for a real push'),
    }, ['templateId']),
    WRITE,
  ),
  tool(
    'sync_platform_template',
    'Super Admin: bring every linked tenant of a template to its current version (fields a tenant changed stay theirs). Call with dryRun=true first and show the user what changes per tenant. Requires confirm=true unless dryRun.',
    obj({ templateId: S('Template id'), dryRun: B('true = only show what would change'), confirm: B('Must be true for a real sync') }, ['templateId']),
    WRITE,
  ),
  tool(
    'rollback_platform_template',
    'Super Admin: make an older version current again and re-sync the linked tenants to it. Call with dryRun=true first and show the user what changes per tenant. Requires confirm=true unless dryRun.',
    obj({ templateId: S('Template id'), version: N('Version to go back to'), dryRun: B('true = only show what would change'), confirm: B('Must be true for a real roll back') }, ['templateId', 'version']),
    WRITE,
  ),
  tool(
    'check_platform_template_overrides',
    'Super Admin: re-read one tenant and list the fields it changed since the template was last applied (those stay theirs on linked updates). Also says when the record is gone from the tenant.',
    obj({ assignmentId: S('Assignment id from get_platform_template') }, ['assignmentId']),
    READ,
  ),
  tool(
    'list_organization_templates',
    'Super Admin: the platform templates one organization uses: area, the version it is on vs the current version, copy or linked, fields it changed.',
    obj({ organizationId: S('Organization id') }, ['organizationId']),
    READ,
  ),
  tool(
    'detach_platform_template',
    'Super Admin: one tenant stops following a template (it keeps what it has; later updates skip it). Tell the user which tenant first.',
    obj({ assignmentId: S('Assignment id from get_platform_template') }, ['assignmentId']),
    WRITE,
  ),
  tool(
    'archive_platform_template',
    'Super Admin: archive a template (no new pushes) or bring it back (archived=false). Tenants keep what they have.',
    obj({ templateId: S('Template id'), archived: B('false = unarchive') }, ['templateId']),
    WRITE,
  ),
  tool(
    'run_tool_in_organization',
    'Super Admin: run any organization tool inside a chosen organization, as its owner (for example update_ai_employee or create_followup_rule in a tenant). Use the same arguments the tool takes. Platform tools can not be run this way. Show the user what will change before a change; the call is in that tenant\'s Leadhood access log.',
    obj({
      organizationId: S('Organization id'),
      tool: S('Tool name, e.g. update_document_settings'),
      arguments: O('The tool arguments'),
    }, ['organizationId', 'tool']),
    WRITE,
  ),
  tool(
    'get_platform_pulse',
    'Super Admin: platform numbers for the Platform Control centre: active and trial tenants, sign-ups (7 / 30 days), AI spend (today / 30 days), tool errors in the last 24 hours, failed template pushes, Leadhood access events this week.',
    obj({}),
    READ,
  ),
  tool(
    'list_platform_access_log_all',
    'Super Admin: what Leadhood did inside organizations (web changes while open as an org, MCP calls through Super Admin reach, template pushes), newest first, optionally for one organization or channel.',
    obj({
      organizationId: S('One organization'),
      channel: S('web | mcp | template', { enum: ['web', 'mcp', 'template'] }),
      before: S('ISO time: older than this (paging)'),
      days: N('How many days back (default 90)'),
    }),
    READ,
  ),
];

export const MCP_PLATFORM_ACCESS_TOOLS: McpToolDef[] = [
  tool(
    'get_platform_access_log',
    'Owner / admin: what the Leadhood team did inside this organization (changes made on the web while viewing it, AI tool calls through Super Admin access, templates Leadhood pushed), newest first.',
    obj({
      channel: S('web | mcp | template', { enum: ['web', 'mcp', 'template'] }),
      before: S('ISO time: older than this (paging)'),
      days: N('How many days back (default 90)'),
    }),
    READ,
  ),
];

export const PLATFORM_CONTROL_TOOL_NAMES = new Set(
  [...MCP_PLATFORM_CONTROL_TOOLS, ...MCP_PLATFORM_ACCESS_TOOLS].map((t) => t.name),
);
