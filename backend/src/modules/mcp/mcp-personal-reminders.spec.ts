import { McpExecutorService } from './mcp-executor.service.js';
import { listMcpToolsForActor } from './mcp-tools.list.js';
import type { McpActor } from './mcp-tool.util.js';

describe('MCP personal reminders', () => {
  const actor = {
    organizationId: 'org',
    userId: 'user',
    role: 'agent',
    scopes: ['tasks.read', 'tasks.write'],
  } as McpActor;
  it('uses task read/write scopes', () => {
    expect(
      listMcpToolsForActor(actor).some(
        (t) => t.name === 'create_personal_reminder',
      ),
    ).toBe(true);
    expect(
      listMcpToolsForActor({ ...actor, scopes: ['tasks.read'] }).some(
        (t) => t.name === 'create_personal_reminder',
      ),
    ).toBe(false);
    expect(
      listMcpToolsForActor({ ...actor, scopes: ['tasks.read'] }).some(
        (t) => t.name === 'list_personal_reminders',
      ),
    ).toBe(true);
  });
  it('forces the acting owner for creation/list/delete', async () => {
    const service = Object.create(McpExecutorService.prototype);
    const personalReminders = {
      create: jest.fn(),
      list: jest.fn(),
      remove: jest.fn(),
    };
    Object.assign(service, { personalReminders });
    await service.dispatch(actor, 'create_personal_reminder', {
      clientId: 'stable',
      title: 'Call',
      dueAt: '2026-10-09T10:00:00Z',
      ownerUserId: 'other',
    });
    expect(personalReminders.create).toHaveBeenCalledWith(
      'org',
      'user',
      'agent',
      expect.objectContaining({ ownerUserId: 'user', clientId: 'stable' }),
    );
    await service.dispatch(actor, 'list_personal_reminders', {
      userId: 'other',
    });
    expect(personalReminders.list).toHaveBeenCalledWith('org', 'user');
    await service.dispatch(actor, 'delete_personal_reminder', {
      reminderId: 'id',
      userId: 'other',
    });
    expect(personalReminders.remove).toHaveBeenCalledWith('org', 'user', 'id');
  });
});
