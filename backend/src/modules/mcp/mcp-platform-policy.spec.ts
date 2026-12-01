import { McpExecutorService } from './mcp-executor.service.js';
import { listMcpToolsForActor } from './mcp-tools.list.js';
import type { McpActor } from './mcp-tool.util.js';

describe('MCP platform mobile policy', () => {
  const actor = { organizationId: 'org', userId: 'user', role: 'owner', scopes: ['settings.read', 'settings.write'] } as McpActor;
  it('requires the setting scope and dispatches through verified superadmin methods', async () => {
    expect(listMcpToolsForActor({ ...actor, scopes: ['settings.read'] }).some(t => t.name === 'update_platform_mobile_app_policy')).toBe(false);
    const service = Object.create(McpExecutorService.prototype);
    const platformSettings = { getMobileAppPolicyForSuperAdmin: jest.fn(), setMobileAppPolicyForSuperAdmin: jest.fn() };
    Object.assign(service, { platformSettings });
    await service.dispatch(actor, 'get_platform_mobile_app_policy', {});
    await service.dispatch(actor, 'update_platform_mobile_app_policy', { allowedVersionCodes: [24], updatedBy: 'other' });
    expect(platformSettings.getMobileAppPolicyForSuperAdmin).toHaveBeenCalledWith('user');
    expect(platformSettings.setMobileAppPolicyForSuperAdmin).toHaveBeenCalledWith({ allowedVersionCodes: [24] }, 'user');
  });
});
