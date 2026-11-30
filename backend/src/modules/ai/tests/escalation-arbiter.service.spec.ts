import { EscalationArbiterService } from '../services/escalation-arbiter/escalation-arbiter.service.js';

describe('EscalationArbiterService confidence policy', () => {
  const db = {
    db: {
      select: jest.fn().mockReturnValue({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({
            orderBy: jest.fn().mockReturnValue({
              limit: jest.fn().mockResolvedValue([]),
            }),
          }),
        }),
      }),
      insert: jest.fn().mockReturnValue({
        values: jest.fn().mockResolvedValue(undefined),
      }),
    },
  };

  const aiCore = {
    generateStructured: jest.fn(),
  };

  const preFlagsService = {
    computePreFlags: jest.fn().mockReturnValue([]),
  };

  const stateCorrection = {
    applyFixes: jest.fn().mockResolvedValue({}),
  };

  const service = new EscalationArbiterService(
    db as any,
    aiCore as any,
    preFlagsService as any,
    stateCorrection as any,
  );

  const baseParams = {
    organizationId: 'org-1',
    conversationId: 'conv-1',
    leadId: 'lead-1',
    triggerType: 'llm_escalation' as const,
    proposedPauseReason: 'Escalation detected',
    leadState: {
      extractedData: { productTypeInterest: 'Undecided' },
    },
    chatMessages: [{ senderType: 'customer', content: 'I need marbles' }],
    isPlayground: false,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('fails open when block confidence is below 0.60', async () => {
    aiCore.generateStructured.mockResolvedValue({
      decision: 'block_escalation',
      confidence: 0.4,
      rootCause: 'extraction_error',
      evidence: ['Customer: marbles'],
      fixes: { extractedData: { productTypeInterest: 'Marble' } },
      reasoning: 'low confidence',
    });

    const result = await service.evaluateSoftEscalation(baseParams);

    expect(result.outcome).toBe('fail_open');
    expect(stateCorrection.applyFixes).not.toHaveBeenCalled();
  });

  it('applies fixes and flags review for medium confidence', async () => {
    aiCore.generateStructured.mockResolvedValue({
      decision: 'block_escalation',
      confidence: 0.72,
      rootCause: 'extraction_error',
      evidence: ['Customer: marbles'],
      fixes: {
        extractedData: { productTypeInterest: 'Marble' },
      },
      reasoning: 'medium confidence',
    });

    const result = await service.evaluateSoftEscalation(baseParams);

    expect(result.outcome).toBe('block_escalation');
    expect(result.needsAgentReview).toBe(true);
    expect(stateCorrection.applyFixes).toHaveBeenCalledWith('lead-1', {
      extractedData: { productTypeInterest: 'Marble' },
    });
  });

  it('bypasses arbiter for HUMAN_REQUEST without model call', async () => {
    const result = await service.evaluateSoftEscalation({
      ...baseParams,
      messageIntent: 'HUMAN_REQUEST',
    });

    expect(result.outcome).toBe('bypass');
    expect(aiCore.generateStructured).not.toHaveBeenCalled();
  });

  it('labels a human team member as Team member and system sends as Sales AI in the chat slice', async () => {
    aiCore.generateStructured.mockResolvedValue({
      decision: 'allow_escalation',
      confidence: 0.9,
      rootCause: 'legitimate_human_need',
      evidence: [],
      reasoning: 'ok',
    });

    await service.evaluateSoftEscalation({
      ...baseParams,
      // newest first, as ai-agent passes them
      chatMessages: [
        { senderType: 'customer', content: 'When will Ramesh call?' },
        { senderType: 'user', content: 'We will call you shortly', metadata: { sentBy: 'u-42' } },
        { senderType: 'user', content: 'Just checking in on your marble plan', metadata: { sentBy: 'system_agent', isFollowup: true } },
        { senderType: 'user', content: 'Here are the rates', metadata: { sentBy: 'system_agent' } },
        { senderType: 'customer', content: 'Rate for Makrana?' },
      ],
    });

    const prompt = aiCore.generateStructured.mock.calls[0][2] as string;
    expect(prompt).toContain('Team member: We will call you shortly');
    expect(prompt).toContain('Sales AI: Here are the rates');
    expect(prompt).toContain('Sales AI: Just checking in on your marble plan');
    expect(prompt).not.toContain('Sales AI: We will call you shortly');
    expect(prompt).not.toContain('Agent: We will call you shortly');
    // The system prompt explains both labels so "Team member" is never read as the bot under audit.
    const system = aiCore.generateStructured.mock.calls[0][4] as string;
    expect(system).toContain('"Team member:" lines are humans');
    expect(system).toContain('"Sales AI:" lines are the bot under audit');
  });

  it('skips arbiter on playground conversations', async () => {
    const result = await service.evaluateSoftEscalation({
      ...baseParams,
      isPlayground: true,
    });

    expect(result.outcome).toBe('bypass');
    expect(aiCore.generateStructured).not.toHaveBeenCalled();
  });
});
