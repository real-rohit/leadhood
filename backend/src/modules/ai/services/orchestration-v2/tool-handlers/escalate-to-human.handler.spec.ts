import { executeEscalateToHuman } from './escalate-to-human.handler.js';

describe('executeEscalateToHuman', () => {
  const baseCtx = {
    organizationId: 'org-1',
    conversationId: 'conv-1',
    providerInstanceId: 'wa-1',
    leadId: 'lead-1',
    leadName: 'Akhilesh',
    processDef: null,
    messageAnalysisIntent: 'FAQ',
    messageAnalysis: { intent: 'FAQ' },
    recentMessages: [],
    isPlayground: false,
    suppressOutboundToCustomer: false,
    eventContent: 'kuch bhi',
    searchedThisTurn: false,
    toolsCalled: [],
  };

  function buildDeps(overrides?: {
    gate?: jest.Mock;
    holding?: jest.Mock;
    pauseAi?: jest.Mock;
  }) {
    const gateSoftEscalationWithArbiter =
      overrides?.gate ?? jest.fn().mockResolvedValue({ action: 'escalate' });
    const sendEscalationHoldingMessage =
      overrides?.holding ?? jest.fn().mockResolvedValue('Someone will reach out shortly.');
    const pauseAi = overrides?.pauseAi ?? jest.fn().mockResolvedValue(undefined);
    const logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
    return {
      deps: {
        gateSoftEscalationWithArbiter,
        sendEscalationHoldingMessage,
        inboxService: { pauseAi },
        logger,
      },
      gateSoftEscalationWithArbiter,
      sendEscalationHoldingMessage,
      pauseAi,
      logger,
    };
  }

  it('blocks a language-detection-only escalation reason before reaching the arbiter', async () => {
    const { deps, gateSoftEscalationWithArbiter } = buildDeps();
    const result = await executeEscalateToHuman(
      deps,
      baseCtx,
      JSON.stringify({ reason: 'customer classified as unidentifiable language' }),
      {},
    );
    expect(result.outcome).toBe('blocked');
    expect(gateSoftEscalationWithArbiter).not.toHaveBeenCalled();
  });

  it('blocks a price-ask-only escalation before reaching the arbiter', async () => {
    const { deps, gateSoftEscalationWithArbiter } = buildDeps();
    const result = await executeEscalateToHuman(
      deps,
      { ...baseCtx, eventContent: 'kya price hai', messageAnalysisIntent: 'FAQ' },
      JSON.stringify({ reason: 'customer asking for price' }),
      {},
    );
    expect(result.outcome).toBe('blocked');
    expect(gateSoftEscalationWithArbiter).not.toHaveBeenCalled();
  });

  it('blocks a product-unavailable escalation when search was not called this turn', async () => {
    const { deps, gateSoftEscalationWithArbiter } = buildDeps();
    const result = await executeEscalateToHuman(
      deps,
      { ...baseCtx, searchedThisTurn: false },
      JSON.stringify({ reason: 'this product is not in stock' }),
      {},
    );
    expect(result.outcome).toBe('blocked');
    expect(gateSoftEscalationWithArbiter).not.toHaveBeenCalled();
  });

  it('does NOT block a product-unavailable reason when search WAS called this turn — reaches the arbiter', async () => {
    const { deps, gateSoftEscalationWithArbiter } = buildDeps();
    await executeEscalateToHuman(
      deps,
      { ...baseCtx, searchedThisTurn: true },
      JSON.stringify({ reason: 'this product is not in stock' }),
      {},
    );
    expect(gateSoftEscalationWithArbiter).toHaveBeenCalled();
  });

  it('when the arbiter says continue: returns continued_by_arbiter, does not pause or hold-message', async () => {
    const { deps, sendEscalationHoldingMessage, pauseAi } = buildDeps({
      gate: jest.fn().mockResolvedValue({ action: 'continue' }),
    });
    const result = await executeEscalateToHuman(
      deps,
      baseCtx,
      JSON.stringify({ reason: 'angry customer' }),
      {},
    );
    expect(result.outcome).toBe('continued_by_arbiter');
    expect(sendEscalationHoldingMessage).not.toHaveBeenCalled();
    expect(pauseAi).not.toHaveBeenCalled();
  });

  it('on escalate: sends a holding message, marks human-owned, pauses, and signals shouldBreakLoop', async () => {
    const { deps, sendEscalationHoldingMessage, pauseAi } = buildDeps({
      gate: jest.fn().mockResolvedValue({ action: 'escalate' }),
    });
    const leadState: any = { runtimeContext: {} };

    const result = await executeEscalateToHuman(
      deps,
      baseCtx,
      JSON.stringify({ reason: 'angry customer' }),
      leadState,
    );

    expect(result.outcome).toBe('escalated');
    if (result.outcome === 'escalated') {
      expect(result.shouldBreakLoop).toBe(true);
      expect(result.holdingText).toBe('Someone will reach out shortly.');
    }
    expect(sendEscalationHoldingMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        conversationId: 'conv-1',
        providerInstanceId: 'wa-1',
        escalationReason: 'AI Escalated: angry customer',
        lead: { name: 'Akhilesh', id: 'lead-1' },
      }),
    );
    expect(pauseAi).toHaveBeenCalledWith(
      'org-1',
      null,
      'conv-1',
      'AI Escalated: angry customer',
      'paused_by_system',
      { leadState, escalationCategory: 'angry' },
    );
  });

  it('pauses BEFORE the holding message, maps a plain reason to the handoff category', async () => {
    const order: string[] = [];
    const pauseAi = jest.fn().mockImplementation(async () => void order.push('pause'));
    const { deps, sendEscalationHoldingMessage } = buildDeps({
      gate: jest.fn().mockResolvedValue({ action: 'escalate' }),
      pauseAi,
    });
    sendEscalationHoldingMessage.mockImplementation(async () => {
      order.push('holding');
      return 'Someone will reach out shortly.';
    });
    await executeEscalateToHuman(deps, baseCtx, JSON.stringify({ reason: 'wants a site visit' }), { runtimeContext: {} });
    expect(order).toEqual(['pause', 'holding']);
    expect(pauseAi.mock.calls[0][5]).toMatchObject({ escalationCategory: 'handoff' });
  });

  it('retries the pause once without the agent notification, then sends no promise and tells the model the handoff is not confirmed', async () => {
    const pauseAi = jest.fn().mockRejectedValue(new Error('db down'));
    const onHandoffFailed = jest.fn();
    const { deps, sendEscalationHoldingMessage } = buildDeps({
      gate: jest.fn().mockResolvedValue({ action: 'escalate' }),
      pauseAi,
    });
    const result = await executeEscalateToHuman(
      { ...deps, onHandoffFailed },
      baseCtx,
      JSON.stringify({ reason: 'wants a site visit' }),
      {},
    );
    expect(pauseAi).toHaveBeenCalledTimes(2);
    expect(pauseAi.mock.calls[1][5]).toMatchObject({ skipAgentNotification: true });
    expect(sendEscalationHoldingMessage).not.toHaveBeenCalled();
    expect(onHandoffFailed).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'conv-1' }));
    expect(result.outcome).toBe('escalation_failed');
    if (result.outcome === 'escalation_failed') {
      expect(result.toolResultContent.success).toBe(false);
      expect(result.toolResultContent.message).toMatch(/not confirmed/i);
      expect(result.toolResultContent.message).toMatch(/phone number/i);
      expect(result.reason).toContain('site visit');
    }
  });

  it('skips the holding message when suppressOutboundToCustomer is true, but still escalates', async () => {
    const { deps, sendEscalationHoldingMessage, pauseAi } = buildDeps();
    const result = await executeEscalateToHuman(
      deps,
      { ...baseCtx, suppressOutboundToCustomer: true },
      JSON.stringify({ reason: 'angry customer' }),
      {},
    );
    expect(sendEscalationHoldingMessage).not.toHaveBeenCalled();
    expect(pauseAi).toHaveBeenCalled();
    expect(result.outcome).toBe('escalated');
  });

  it('skips the holding message when the arbiter says skipCustomerMessage, but still escalates', async () => {
    const { deps, sendEscalationHoldingMessage, pauseAi } = buildDeps({
      gate: jest.fn().mockResolvedValue({ action: 'escalate', skipCustomerMessage: true }),
    });
    const result = await executeEscalateToHuman(
      deps,
      baseCtx,
      JSON.stringify({ reason: 'angry customer' }),
      {},
    );
    expect(sendEscalationHoldingMessage).not.toHaveBeenCalled();
    expect(pauseAi).toHaveBeenCalled();
    expect(result.outcome).toBe('escalated');
  });

  it('treats a "bypass" arbiter action the same as "escalate" (falls through, does not block)', async () => {
    const { deps, pauseAi } = buildDeps({ gate: jest.fn().mockResolvedValue({ action: 'bypass' }) });
    const result = await executeEscalateToHuman(
      deps,
      baseCtx,
      JSON.stringify({ reason: 'angry customer' }),
      {},
    );
    expect(result.outcome).toBe('escalated');
    expect(pauseAi).toHaveBeenCalled();
  });

  it('does not call applyHardHumanOwned-equivalent mutation when leadState has no runtimeContext', async () => {
    const { deps, pauseAi } = buildDeps();
    const state: any = {};
    await executeEscalateToHuman(deps, baseCtx, JSON.stringify({ reason: 'angry' }), state);
    expect(pauseAi).toHaveBeenCalled();
    expect(state.runtimeContext).toBeUndefined();
  });

  it('returns an error result (not a throw) when the arbiter call rejects', async () => {
    const { deps } = buildDeps({ gate: jest.fn().mockRejectedValue(new Error('arbiter down')) });
    const result = await executeEscalateToHuman(deps, baseCtx, JSON.stringify({ reason: 'x' }), {});
    expect(result).toEqual({
      outcome: 'error',
      toolResultContent: { error: 'Failed to escalate: arbiter down' },
    });
  });

  it('returns an error result when the arguments JSON is malformed', async () => {
    const { deps } = buildDeps();
    const result = await executeEscalateToHuman(deps, baseCtx, '{not json', {});
    expect(result.outcome).toBe('error');
  });
});
