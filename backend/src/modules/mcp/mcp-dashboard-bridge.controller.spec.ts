import {
  McpDashboardBridgeController,
  dashboardScopesForRole,
} from './mcp-dashboard-bridge.controller.js';
import { hasMcpScope } from './mcp.constants.js';
import { toolsHiddenForRole } from './mcp-role-scopes.util.js';
import { CUSTOM_DASHBOARD_RUNTIME_GUIDE } from './mcp-dashboards.tools.js';
import { canManageDashboards } from '../custom-dashboards/custom-dashboards.service.js';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { pendingApprovalMarkers } from './mcp-call-context.js';

describe('Custom dashboard bridge', () => {
  const req = {
    organizationId: 'org-1',
    user: { id: 'user-1' },
    membership: { role: 'agent' },
  };

  function setup(result: any = { structuredContent: { data: [1] } }) {
    const executor = {
      call: jest.fn().mockResolvedValue(result),
      hiddenTools: jest.fn().mockResolvedValue(new Set<string>()),
    };
    const dashboards = {
      assertCanView: jest.fn().mockResolvedValue({ id: 'd1' }),
    };
    const ctrl = new McpDashboardBridgeController(
      executor as any,
      dashboards as any,
    );
    return { ctrl, executor, dashboards };
  }

  it('runs a read-only tool as the viewer, with role scopes', async () => {
    const { ctrl, executor, dashboards } = setup();
    const res = await ctrl.callTool(req, 'd1', 'list_ops_form_submissions', {
      args: { formId: 'f1' },
    });
    expect(dashboards.assertCanView).toHaveBeenCalledWith(
      { organizationId: 'org-1', userId: 'user-1', role: 'agent' },
      'd1',
    );
    const actor = executor.call.mock.calls[0][0];
    expect(actor).toMatchObject({
      organizationId: 'org-1',
      userId: 'user-1',
      role: 'agent',
    });
    expect(actor.scopes).not.toContain('*');
    expect(res).toEqual({ ok: true, data: { data: [1] } });
  });

  it('runs tools that change data, with day-to-day write scopes', async () => {
    const { ctrl, executor } = setup();
    const res = await ctrl.callTool(req, 'd1', 'submit_ops_form', { args: { formId: 'f1' } });
    expect(res).toEqual({ ok: true, data: { data: [1] } });
    const actor = executor.call.mock.calls[0][0];
    expect(actor.kind).toBe('dashboard');
    expect(hasMcpScope(actor.scopes, 'operations.write')).toBe(true);
    expect(hasMcpScope(actor.scopes, 'leads.delete')).toBe(true);
    expect(hasMcpScope(actor.scopes, 'settings.write')).toBe(false);
  });

  it('asks the viewer before a delete, then runs it as their tap', async () => {
    const { ctrl, executor } = setup();
    const first = await ctrl.callTool(req, 'd1', 'delete_lead', { args: { leadId: 'l1' } });
    expect(first).toMatchObject({ ok: false, error: { code: 'needs_approval', tool: 'delete_lead' } });
    expect(executor.call).not.toHaveBeenCalled();
    const again = await ctrl.callTool(req, 'd1', 'delete_lead', { args: { leadId: 'l1' }, approved: true });
    expect(again).toEqual({ ok: true, data: { data: [1] } });
    expect(executor.call).toHaveBeenCalledTimes(1);
  });

  it('turns a confirm refusal into needs_approval', async () => {
    const { ctrl } = setup({
      isError: true,
      structuredContent: { error: '"x" needs a person to approve it in Leadhood. A confirm from the AI does not count.' },
    });
    const res = await ctrl.callTool(req, 'd1', 'update_lead', { args: {} });
    expect(res).toMatchObject({ ok: false, error: { code: 'needs_approval' } });
  });

  it('gives owner / admin every tool, including the AI mistake writes', async () => {
    const { ctrl, executor } = setup();
    const owner = { ...req, membership: { role: 'owner' } };
    await ctrl.callTool(owner, 'd1', 'update_ai_mistake', { args: { mistakeId: 'm1', reviewVerdict: 'confirmed' } });
    await ctrl.callTool(owner, 'd1', 'log_ai_mistake', { args: { description: 'x' } });
    expect(executor.call).toHaveBeenCalledTimes(2);
    expect(executor.call.mock.calls[0][0].scopes).toEqual(['*']);
  });

  it('respects tools the organization switched off', async () => {
    const { ctrl, executor } = setup();
    executor.hiddenTools.mockResolvedValue(new Set(['search_leads']));
    const res = await ctrl.callTool(req, 'd1', 'search_leads', {});
    expect(res).toMatchObject({ ok: false, error: { code: 'not_allowed' } });
    expect(executor.call).not.toHaveBeenCalled();
  });

  it('reports tool errors without throwing', async () => {
    const { ctrl } = setup({
      isError: true,
      structuredContent: { error: 'MCP token missing scope "settings.read".' },
    });
    const res = await ctrl.callTool(req, 'd1', 'list_whatsapp_instances', {});
    expect(res).toEqual({
      ok: false,
      error: {
        code: 'not_allowed',
        message:
          '"list_whatsapp_instances" needs "settings.read" access, which the agent role does not have on a dashboard.',
        tool: 'list_whatsapp_instances',
      },
    });
  });

  it('gives agents only their own areas and managers no settings', () => {
    const agent = dashboardScopesForRole('agent');
    expect(hasMcpScope(agent, 'operations.read')).toBe(true);
    expect(hasMcpScope(agent, 'analytics.read')).toBe(false);
    expect(hasMcpScope(agent, 'settings.read')).toBe(false);
    // Calling dashboards: an agent's own calls and activity.
    expect(hasMcpScope(agent, 'calls.read')).toBe(true);
    expect(hasMcpScope(agent, 'reports.read')).toBe(true);
    const manager = dashboardScopesForRole('manager');
    expect(hasMcpScope(manager, 'analytics.read')).toBe(true);
    expect(hasMcpScope(manager, 'settings.read')).toBe(false);
    expect(hasMcpScope(manager, 'leads.write')).toBe(false);
    expect(dashboardScopesForRole('owner')).toEqual(['*']);
  });

  it('keeps whole-team call / report tools away from agents', async () => {
    const { ctrl, executor } = setup();
    const res = await ctrl.callTool(req, 'd1', 'get_agent_health', {});
    expect(res).toMatchObject({ ok: false, error: { code: 'not_allowed' } });
    expect(executor.call).not.toHaveBeenCalled();
    await ctrl.callTool(req, 'd1', 'get_agent_activity', { args: {} });
    expect(executor.call).toHaveBeenCalledTimes(1);
  });

  it('tells the dashboard-building AI exactly which tools agents can use', () => {
    for (const scope of dashboardScopesForRole('agent')) {
      expect(CUSTOM_DASHBOARD_RUNTIME_GUIDE).toContain(scope.split('.')[0]);
    }
    for (const tool of toolsHiddenForRole('agent')) {
      if (tool === 'save_call_transcript') continue; // agents never get it
      expect(CUSTOM_DASHBOARD_RUNTIME_GUIDE).toContain(tool);
    }
    expect(CUSTOM_DASHBOARD_RUNTIME_GUIDE).toMatch(/NOT by Live Connect/);
  });

  it('tells the viewer whether the approval asked for is a delete or another change', async () => {
    const { ctrl } = setup({
      isError: true,
      structuredContent: { error: '"x" needs a person to approve it in Leadhood. A confirm from the AI does not count.' },
    });
    const del = await ctrl.callTool(req, 'd1', 'delete_lead', { args: { leadId: 'l1' } });
    expect(del).toMatchObject({ ok: false, error: { code: 'needs_approval', kind: 'delete' } });
    const change = await ctrl.callTool(req, 'd1', 'update_lead', { args: { leadId: 'l1' } });
    expect(change).toMatchObject({ ok: false, error: { code: 'needs_approval', kind: 'change' } });
  });

  it("runs an approved write as the viewer's own tap, a plain write without it", async () => {
    const { ctrl, executor } = setup();
    const seen: Array<string | undefined> = [];
    executor.call.mockImplementation(async () => {
      seen.push(pendingApprovalMarkers().humanActionBy);
      return { structuredContent: { ok: true } };
    });
    await ctrl.callTool(req, 'd1', 'delete_ops_form_submission', { args: { submissionId: 's1' }, approved: true });
    await ctrl.callTool(req, 'd1', 'update_lead', { args: { leadId: 'l1', stageId: 'st' } });
    expect(seen).toEqual(['user-1', undefined]);
  });

  it('tells the dashboard-building AI to make two-way, live pages with real tools', () => {
    const g = CUSTOM_DASHBOARD_RUNTIME_GUIDE;
    expect(g).toMatch(/TWO-WAY BY DEFAULT/);
    expect(g).toContain('ventaiq.mutate(');
    expect(g).toContain('ventaiq.live(');
    expect(g).toMatch(/never poll with setInterval/);
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    const line = g.split('\n').find((l) => l.includes('Common writes:'))!;
    const tools = (line.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []).filter((w) =>
      /^(create|update|assign|add|complete|change|snooze|submit|delete|restore)_/.test(w),
    );
    expect(tools.length).toBeGreaterThan(10);
    expect(tools.filter((t) => !names.has(t))).toEqual([]);
  });

  it('lets owner / admin / manager edit dashboards, not agents', () => {
    expect(canManageDashboards('owner')).toBe(true);
    expect(canManageDashboards('admin')).toBe(true);
    expect(canManageDashboards('manager')).toBe(true);
    expect(canManageDashboards('agent')).toBe(false);
  });
});
