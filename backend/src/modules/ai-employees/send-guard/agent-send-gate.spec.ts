import {
  PolicyGateService,
  sendGuardRefusal,
} from '../policy/policy-gate.service.js';

describe('agentSendGuard hook in the policy gate (P0 Agent / WebMCP / dashboard / MCP key)', () => {
  const make = (result: unknown) => {
    const sendGuard = {
      checkTool: jest.fn(async () => result),
      check: jest.fn(),
    };
    const gate = new PolicyGateService(
      { db: {} } as any,
      { isOn: jest.fn(async () => false) } as any,
      {} as any,
      {} as any,
      sendGuard as any,
    );
    return { gate, sendGuard };
  };
  const actor = (clientType: string) => ({
    organizationId: 'org-1',
    userId: 'u-1',
    role: 'agent',
    scopes: ['*'],
    clientType,
  });

  it('a send by the Agent goes through the guard; a refusal blocks it', async () => {
    const { gate, sendGuard } = make({
      outcome: 'deny',
      reason: { kind: 'refusal.window_closed' },
    });
    const d = await gate.check(actor('assistant'), 'send_message', {
      conversationId: 'c',
      content: 'hi',
    });
    expect(d).toMatchObject({
      outcome: 'deny',
      reason: { kind: 'refusal.window_closed' },
    });
    expect(sendGuard.checkTool).toHaveBeenCalledWith(
      expect.objectContaining({
        actorKind: 'assistant',
        organizationId: 'org-1',
        userId: 'u-1',
      }),
      'send_message',
      { conversationId: 'c', content: 'hi' },
    );
  });

  it('a guard hold is a refusal for these kinds (no approvals inbox in P0)', async () => {
    const { gate } = make({
      outcome: 'hold',
      reason: { kind: 'hold.promise_claim' },
    });
    expect(await gate.check(actor('webmcp'), 'send_message', {})).toMatchObject(
      {
        outcome: 'deny',
        reason: { kind: 'hold.promise_claim' },
      },
    );
  });

  it('reads and people are not touched', async () => {
    const { gate, sendGuard } = make({
      outcome: 'deny',
      reason: { kind: 'x' },
    });
    expect(await gate.check(actor('assistant'), 'get_lead', {})).toEqual({
      outcome: 'allow',
    });
    expect(
      await gate.check(
        { ...actor('web'), kind: 'human' } as any,
        'send_message',
        {},
      ),
    ).toEqual({ outcome: 'allow' });
    expect(sendGuard.checkTool).not.toHaveBeenCalled();
  });

  it('a switched number or a template fallback cannot be applied to the call: refused', () => {
    expect(
      sendGuardRefusal({ outcome: 'allow', instanceId: 'wa-1' }),
    ).toBeNull();
    expect(
      sendGuardRefusal({
        outcome: 'allow',
        instanceId: 'wa-2',
        notes: [
          { kind: 'diary.number_switched', params: { number: 'Sales 1' } },
        ],
      }),
    ).toEqual({
      kind: 'refusal.number_unhealthy',
      params: { number: 'Sales 1' },
    });
    expect(
      sendGuardRefusal({ outcome: 'allow', useTemplate: true })?.kind,
    ).toBe('refusal.window_closed');
  });
});
