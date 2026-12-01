import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { McpDevAccessExecutor } from './mcp-dev-access.executor.js';
import { MCP_DEV_ACCESS_TOOLS } from './mcp-dev-access.tools.js';
import { MCP_TOOLS } from './mcp-tools.catalog.js';

const actor = { organizationId: 'org', userId: 'u1', role: 'owner', scopes: ['*'], apiKeyId: 'k' };

/** row = what isPlatformOwner reads from users. */
function make(row: Record<string, unknown> | null) {
  const dev = { list: jest.fn().mockResolvedValue({ developers: [] }) };
  const db = { select: () => ({ from: () => ({ where: () => ({ limit: async () => (row ? [row] : []) }) }) }) };
  return { ex: new McpDevAccessExecutor(dev as any, { db } as any), dev };
}
const OWNER = { superAdmin: true, owner: true, status: 'active' };

describe('MCP developer access tools', () => {
  it('are in the catalogue and read only', () => {
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    expect(MCP_DEV_ACCESS_TOOLS.map((t) => t.name)).toEqual(['list_developers']);
    for (const t of MCP_DEV_ACCESS_TOOLS) {
      expect(names.has(t.name)).toBe(true);
      expect(t.annotations?.readOnlyHint).toBe(true);
    }
  });

  it('let only the platform owner list', async () => {
    const { ex, dev } = make(OWNER);
    await ex.dispatch(actor, 'list_developers', {});
    expect(dev.list).toHaveBeenCalledWith({ userId: 'u1' });
  });

  it('refuse a super admin who is not the platform owner, and the PIN gate', async () => {
    for (const row of [{ superAdmin: true, owner: false, status: 'active' }, { ...OWNER, status: 'suspended' }, null]) {
      const { ex, dev } = make(row);
      await expect(ex.dispatch({ ...actor, superAdmin: true }, 'list_developers', {})).rejects.toBeInstanceOf(ForbiddenException);
      expect(dev.list).not.toHaveBeenCalled();
    }
    const { ex } = make(OWNER);
    await expect(ex.dispatch({ ...actor, superAdminElevationId: 'e1' }, 'list_developers', {})).rejects.toBeInstanceOf(ForbiddenException);
  });
});
