import { McpWidgetBridgeController } from './mcp-widget-bridge.controller.js';

describe('Custom widget bridge', () => {
  const req = { organizationId: 'org-1', user: { id: 'user-1' }, membership: { role: 'agent' } };

  function setup() {
    const executor = {
      call: jest.fn().mockResolvedValue({ structuredContent: { rows: [1] } }),
      hiddenTools: jest.fn().mockResolvedValue(new Set<string>()),
    };
    const widgets = { assertCanView: jest.fn().mockResolvedValue({ id: 'w1', name: 'W' }) };
    const ctrl = new McpWidgetBridgeController(executor as any, widgets as any);
    return { ctrl, executor, widgets };
  }

  it('checks the widget (not a dashboard) and runs the tool as the viewer', async () => {
    const { ctrl, executor, widgets } = setup();
    const res = await ctrl.callTool(req, 'w1', 'list_tasks', { args: { mine: true } });
    expect(widgets.assertCanView).toHaveBeenCalledWith({ organizationId: 'org-1', userId: 'user-1', role: 'agent' }, 'w1');
    expect(executor.call.mock.calls[0][0]).toMatchObject({ role: 'agent', kind: 'dashboard' });
    expect(res).toEqual({ ok: true, data: { rows: [1] } });
  });

  it('asks the viewer before a delete, like a dashboard', async () => {
    const { ctrl, executor } = setup();
    const res = await ctrl.callTool(req, 'w1', 'delete_lead', { args: { leadId: 'l1' } });
    expect(res).toMatchObject({ ok: false, error: { code: 'needs_approval' } });
    expect(executor.call).not.toHaveBeenCalled();
  });

  it('stops when the viewer may not open the widget', async () => {
    const { ctrl, widgets, executor } = setup();
    widgets.assertCanView.mockRejectedValueOnce(new Error('Widget not found'));
    await expect(ctrl.callTool(req, 'w1', 'list_tasks', {})).rejects.toThrow('Widget not found');
    expect(executor.call).not.toHaveBeenCalled();
  });
});
