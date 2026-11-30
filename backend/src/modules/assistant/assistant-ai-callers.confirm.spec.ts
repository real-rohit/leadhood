jest.mock('../mcp/mcp-executor.service.js', () => ({
  McpExecutorService: class McpExecutorService {},
}));

import {
  confirmSatisfied,
  mcpCallContextFor,
  pendingApprovalMarkers,
  runWithMcpCallContext,
} from '../mcp/mcp-call-context.js';
import { requireConfirm, type McpActor } from '../mcp/mcp-tool.util.js';
import { WebMcpController } from '../mcp/webmcp.controller.js';
import { McpDashboardBridgeController } from '../mcp/mcp-dashboard-bridge.controller.js';
import { AssistantAgentService } from './assistant-agent.service.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantAssistController } from './assistant-assist.controller.js';
import { AssistantEmployeesController } from './assistant-employees.controller.js';
import { mcpActorFor } from './assistant-scope.util.js';
import { AssistantAutopilotService } from './assistant-autopilot.service.js';

/**
 * AI Employees v2 WS1 regression: every existing AI caller still works after "an AI's confirm:true
 * never approves". Each wrapped caller runs its executor calls inside the right approval marker
 * (Agent Confirm card → approved hold; Assist apply, Autopilot run-item and the v1 employee Approve
 * → the member's own tap), and the AI-only paths (a model turn, WebMCP, dashboards) never get one.
 *
 * The fake executor does what McpExecutorService.call() does with the context: it builds the call
 * context from the actor and runs the real requireConfirm in it.
 */
type Seen = {
  tool: string;
  actor: McpActor;
  marker: ReturnType<typeof pendingApprovalMarkers>;
  confirmed: boolean;
};

function fakeExecutor() {
  const seen: Seen[] = [];
  const call = jest.fn(
    async (actor: McpActor, tool: string, args: Record<string, unknown>) => {
      const marker = pendingApprovalMarkers();
      const ctx = mcpCallContextFor(actor, tool);
      let confirmed = true;
      try {
        runWithMcpCallContext(ctx, () => requireConfirm(args || {}, tool));
      } catch {
        confirmed = false;
      }
      seen.push({ tool, actor, marker, confirmed });
      return { isError: false, structuredContent: { ok: true } };
    },
  );
  return { call, seen, hiddenTools: jest.fn(async () => new Set<string>()) };
}

const ORG = 'org-1';
const viewer = { organizationId: ORG, userId: 'u1', role: 'owner' } as any;

function agentHarness() {
  const kv = new Map<string, string>();
  const redis = {
    get: jest.fn(async (k: string) => kv.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => void kv.set(k, v)),
    del: jest.fn(async (k: string) => (kv.delete(k) ? 1 : 0)),
    setIfNotExists: jest.fn(async () => true),
    getClient: () => ({
      getdel: async (k: string) => {
        const v = kv.get(k) ?? null;
        kv.delete(k);
        return v;
      },
    }),
  };
  const executor = fakeExecutor();
  const context = {
    member: jest.fn(async () => ({
      userId: 'u1',
      aiAgent: true,
      blocked: false,
      role: 'owner',
    })),
    languageOf: jest.fn(async () => 'english'),
    userNames: jest.fn(async () => new Map()),
    leadCards: jest.fn(async () => []),
  };
  const service = new AssistantAgentService(
    { db: { execute: jest.fn(async () => []) } } as any,
    redis as any,
    {} as any,
    executor as any,
    context as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  const s = service as any;
  jest
    .spyOn(s, 'save')
    .mockImplementation(async (...a: any[]) => ({
      id: 'm',
      role: a[1],
      text: a[2],
      blocks: a[3],
      createdAt: '',
    }));
  jest.spyOn(s, 'markBlock').mockResolvedValue(undefined);
  jest.spyOn(s, 'runTurn').mockResolvedValue(null);
  jest.spyOn(s, 'assertEnabled').mockResolvedValue(undefined);
  return { s, executor };
}

const toolDef = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  scope: 'leads.write',
  annotations: { readOnlyHint: false },
  ...extra,
});

describe('AI callers keep working when an AI confirm no longer approves', () => {
  it('the Agent stamps its actor as kind assistant (and mcpActorFor does too)', async () => {
    const { s } = agentHarness();
    const { actor } = await s.actorAndTools(viewer);
    expect(actor).toMatchObject({ kind: 'assistant', clientType: 'assistant' });
    expect(mcpActorFor(viewer)).toMatchObject({
      kind: 'assistant',
      clientType: 'assistant',
    });
    expect(
      new AssistantAutopilotService(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        undefined,
      ).actorFor(viewer),
    ).toMatchObject({ kind: 'assistant' });
  });

  it('Agent Confirm card: the held tool runs under the consumed hold, so a confirm-guarded tool passes', async () => {
    const { s, executor } = agentHarness();
    const visible = new Map([['go_live_apply', toolDef('go_live_apply')]]);
    jest
      .spyOn(s, 'actorAndTools')
      .mockResolvedValue({ actor: mcpActorFor(viewer), visible });
    const card = await s.hold(
      viewer,
      'go_live_apply',
      { chainId: 'c1' },
      'Go live',
    );
    await s.confirm(viewer, card.actionId);
    expect(executor.seen).toHaveLength(1);
    expect(executor.seen[0]).toMatchObject({
      tool: 'go_live_apply',
      confirmed: true,
      marker: { approvedHoldId: card.actionId },
    });
  });

  it('Agent Confirm card for a draft send and a save_call_outcome both run under the hold', async () => {
    const { s, executor } = agentHarness();
    const visible = new Map([
      ['send_message', toolDef('send_message', { scope: 'inbox.write' })],
      ['log_lead_call', toolDef('log_lead_call')],
      ['update_lead', toolDef('update_lead')],
    ]);
    jest
      .spyOn(s, 'actorAndTools')
      .mockResolvedValue({ actor: mcpActorFor(viewer), visible });
    const draft = await s.draftHold(
      viewer,
      'english',
      'send_message',
      { conversationId: 'c1', content: 'Hello' },
      null,
    );
    await s.confirm(viewer, draft.actionId);
    const outcome = await s.hold(
      viewer,
      'save_call_outcome',
      { leadId: 'l1', summary: 's', stageId: 'st' },
      'Save',
    );
    await s.confirm(viewer, outcome.actionId);
    expect(executor.seen.map((x) => [x.tool, x.marker.approvedHoldId])).toEqual(
      [
        ['send_message', draft.actionId],
        ['log_lead_call', outcome.actionId],
        ['update_lead', outcome.actionId],
      ],
    );
  });

  it('Agent quote card: the companion runs under the same hold', async () => {
    const { s } = agentHarness();
    let marker: unknown;
    s.companion = {
      runQuoteHold: jest.fn(async () => {
        marker = pendingApprovalMarkers();
        return {
          ok: true,
          block: { type: 'done', ok: true, text: 'sent' },
          text: 'sent',
        };
      }),
    };
    jest
      .spyOn(s, 'actorAndTools')
      .mockResolvedValue({ actor: mcpActorFor(viewer), visible: new Map() });
    const id = '11111111-1111-4111-8111-111111111111';
    await s.setJson(
      `assistant:confirm:${id}`,
      {
        orgId: ORG,
        userId: 'u1',
        tool: 'quote',
        args: {},
        summary: 'Quote',
        kind: 'quote',
      },
      60,
    );
    await s.confirm(viewer, id);
    expect(marker).toEqual({ approvedHoldId: id, humanActionBy: undefined });
  });

  it('an Agent model turn has no marker: confirm: true from the model is refused', async () => {
    const { s, executor } = agentHarness();
    const visible = new Map([['add_lead_note', toolDef('add_lead_note')]]);
    await s.turnStore.run(
      { ctx: { surface: 'agent', sendDirect: false }, writes: 0 },
      () =>
        s.runTool(
          viewer,
          mcpActorFor(viewer),
          visible,
          'english',
          'add_lead_note',
          { leadId: 'l1', content: 'x', confirm: true },
        ),
    );
    expect(executor.seen[0]).toMatchObject({
      tool: 'add_lead_note',
      marker: { approvedHoldId: undefined, humanActionBy: undefined },
      confirmed: false,
    });
    // add_lead_note is not confirm-guarded, so the auto write itself still ran.
    expect(executor.call).toHaveBeenCalledTimes(1);
  });

  it('Autopilot run-item: the member tap marks the calls as their own action', async () => {
    let marker: unknown;
    const runItem = jest.fn(async () => {
      marker = pendingApprovalMarkers();
      return { ok: true };
    });
    const ctrl = Object.create(AssistantController.prototype);
    Object.assign(ctrl, {
      viewer: () => viewer,
      drafts: { assertAgentOn: jest.fn(async () => undefined) },
      autopilot: { runItem, actorFor: () => mcpActorFor(viewer) },
    });
    await ctrl.autopilotRunItem({}, { planId: 'p', itemId: 'i' });
    expect(runItem).toHaveBeenCalled();
    expect(marker).toEqual({ approvedHoldId: undefined, humanActionBy: 'u1' });
  });

  it('Assist "Apply" on a call summary: the member tap marks the calls', async () => {
    let marker: unknown;
    const ctrl = Object.create(AssistantAssistController.prototype);
    Object.assign(ctrl, {
      viewer: async () => viewer,
      assist: {
        applySummary: jest.fn(async () => {
          marker = pendingApprovalMarkers();
          return { ok: true, message: 'ok' };
        }),
      },
    });
    await ctrl.applySummary({}, 'note-1', {});
    expect(marker).toEqual({ approvedHoldId: undefined, humanActionBy: 'u1' });
  });

  it('v1 AI employee Approve: the boss tap marks the held call, and it runs as that boss', async () => {
    let marker: ReturnType<typeof pendingApprovalMarkers> | undefined;
    const ctrl = Object.create(AssistantEmployeesController.prototype);
    Object.assign(ctrl, {
      viewer: () => viewer,
      runner: {
        confirm: jest.fn(async () => {
          marker = pendingApprovalMarkers();
          return { messages: [] };
        }),
      },
    });
    await ctrl.confirm({}, 'emp-1', 'act-1');
    expect(marker?.humanActionBy).toBe('u1');
    const ctx = {
      ...mcpCallContextFor(mcpActorFor(viewer), 'delete_lead'),
      humanActionBy: marker?.humanActionBy,
    };
    expect(confirmSatisfied({}, ctx)).toBe(true);
  });

  it('the MCP tool path to the same services (no controller) carries no marker', () => {
    expect(pendingApprovalMarkers()).toEqual({
      approvedHoldId: undefined,
      humanActionBy: undefined,
    });
  });

  describe('WebMCP (browser AI)', () => {
    const req = {
      organizationId: ORG,
      user: { id: 'u1' },
      membership: { role: 'owner', permissions: [] },
    };
    const settings = {
      get: jest.fn(async () => ({ enabled: true, allowChanges: true })),
    };

    it('stamps kind webmcp; reads still run, and its confirm: true never approves', async () => {
      const executor = fakeExecutor();
      const ctrl = new WebMcpController(executor as any, settings as any);
      const read = await ctrl.call(req, 'search_leads', {
        args: { query: 'x' },
      } as any);
      expect(read).toEqual({ ok: true, data: { ok: true } });
      expect(executor.seen[0].actor).toMatchObject({
        kind: 'webmcp',
        clientType: 'webmcp',
      });
      const ctx = mcpCallContextFor(
        executor.seen[0].actor,
        'press_action_button',
      );
      expect(confirmSatisfied({ confirm: true }, ctx)).toBe(false);
    });
  });

  describe('Custom dashboard bridge', () => {
    it('stamps kind dashboard and still runs read tools', async () => {
      const executor = fakeExecutor();
      const dashboards = { assertCanView: jest.fn(async () => ({ id: 'd1' })) };
      const ctrl = new McpDashboardBridgeController(
        executor as any,
        dashboards as any,
      );
      const res = await ctrl.callTool(
        {
          organizationId: ORG,
          user: { id: 'u1' },
          membership: { role: 'owner' },
        },
        'd1',
        'list_ops_form_submissions',
        { args: { formId: 'f1' } } as any,
      );
      expect(res).toEqual({ ok: true, data: { ok: true } });
      expect(executor.seen[0].actor).toMatchObject({ kind: 'dashboard' });
      expect(
        confirmSatisfied(
          { confirm: true },
          mcpCallContextFor(executor.seen[0].actor, 'x'),
        ),
      ).toBe(false);
    });
  });
});
