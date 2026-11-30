/**
 * Every Platform Control action on the web, and the MCP tool that does the same thing with the same
 * permissions (Super Admin; the access log is the org's own owner / admin view). Keys are the
 * methods of PlatformControlController and of `platformControlApi`
 * (frontend/src/components/platform-control/api.ts). platform-control.mcp-map.spec.ts fails when a
 * web action has no tool, or a tool here does not exist.
 */
export const PLATFORM_CONTROL_MCP_MAP = {
  // PlatformControlController (web API)
  controller: {
    pulse: 'get_platform_pulse',
    areas: 'list_template_areas',
    list: 'list_platform_templates',
    save: 'save_platform_template',
    capture: 'capture_platform_template',
    get: 'get_platform_template',
    saveVersion: 'save_platform_template',
    preview: 'preview_platform_template_push',
    push: 'push_platform_template',
    sync: 'sync_platform_template',
    rollback: 'rollback_platform_template',
    archive: 'archive_platform_template',
    detach: 'detach_platform_template',
    refresh: 'check_platform_template_overrides',
    orgTemplates: 'list_organization_templates',
    log: 'list_platform_access_log_all',
  },
  // platformControlApi (what the screens call)
  client: {
    pulse: 'get_platform_pulse',
    areas: 'list_template_areas',
    templates: 'list_platform_templates',
    template: 'get_platform_template',
    create: 'save_platform_template',
    saveVersion: 'save_platform_template',
    capture: 'capture_platform_template',
    preview: 'preview_platform_template_push',
    push: 'push_platform_template',
    sync: 'sync_platform_template',
    rollback: 'rollback_platform_template',
    archive: 'archive_platform_template',
    detach: 'detach_platform_template',
    refresh: 'check_platform_template_overrides',
    orgTemplates: 'list_organization_templates',
    log: 'list_platform_access_log_all',
    tenants: 'list_tenants',
    myAccessLog: 'get_platform_access_log',
    // "Open as this org" on the web = the `organization` argument / run_tool_in_organization on MCP.
    openAsOrg: 'run_tool_in_organization',
  },
} as const;
