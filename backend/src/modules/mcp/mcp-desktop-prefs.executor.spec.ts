import { BadRequestException } from '@nestjs/common';
import { McpDesktopPrefsExecutor } from './mcp-desktop-prefs.executor';
import { MCP_DESKTOP_PREFS_TOOLS } from './mcp-desktop-prefs.tools';

const actor = { organizationId: 'org-1', userId: 'u-1', role: 'agent', scopes: ['*'], apiKeyId: 'k' };

function make() {
  const prefs = { get: jest.fn(), update: jest.fn(), reset: jest.fn(), getOrgDefault: jest.fn(), setOrgDefault: jest.fn() };
  const realtime = { emitToUser: jest.fn() };
  const identity = { get: jest.fn(), set: jest.fn() };
  return { exec: new McpDesktopPrefsExecutor(prefs as never, identity as never, realtime as never), prefs, realtime, identity };
}

describe('McpDesktopPrefsExecutor', () => {
  it('handles every tool it declares', () => {
    const { exec } = make();
    for (const t of MCP_DESKTOP_PREFS_TOOLS) expect(exec.handles(t.name)).toBe(true);
  });

  it('passes a patch to the service for you by default', async () => {
    const { exec, prefs } = make();
    await exec.dispatch(actor, 'update_desktop_prefs', { patch: { dock: { position: 'left' } } });
    expect(prefs.update).toHaveBeenCalledWith(
      { organizationId: 'org-1', userId: 'u-1', role: 'agent' },
      { dock: { position: 'left' } },
      'u-1',
    );
  });

  it('refuses an update without a patch', async () => {
    const { exec } = make();
    await expect(exec.dispatch(actor, 'update_desktop_prefs', {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sends a live desktop action to the member only', async () => {
    const { exec, realtime } = make();
    const res = await exec.dispatch(actor, 'control_desktop', { action: 'open_app', appId: 'tasks' });
    expect(res).toMatchObject({ sent: true, action: 'open_app' });
    expect(realtime.emitToUser).toHaveBeenCalledWith(
      'org-1',
      'u-1',
      'desktop:action',
      expect.objectContaining({ action: 'open_app', appId: 'tasks' }),
    );
  });

  it('rejects unknown actions and missing targets', async () => {
    const { exec } = make();
    await expect(exec.dispatch(actor, 'control_desktop', { action: 'format_disk' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(exec.dispatch(actor, 'control_desktop', { action: 'open_desk' })).rejects.toBeInstanceOf(BadRequestException);
  });
});
