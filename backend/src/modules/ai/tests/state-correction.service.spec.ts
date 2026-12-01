import { StateCorrectionService } from '../services/escalation-arbiter/state-correction.service.js';

describe('StateCorrectionService', () => {
  const runtimeStateService = {
    loadRuntimeState: jest.fn(),
    saveLeadState: jest.fn(async () => undefined),
  };

  const service = new StateCorrectionService(runtimeStateService as any);

  beforeEach(() => {
    jest.clearAllMocks();
    runtimeStateService.loadRuntimeState.mockResolvedValue({
      leadState: {
        extractedData: { productTypeInterest: 'Undecided', city: 'Jaipur' },
        runtimeContext: {},
      },
    });
  });

  it('merges extracted-data fixes and saves the admin hint', async () => {
    const result = await service.applyFixes('lead-1', {
      extractedData: { productTypeInterest: 'Marble' },
      adminHint: 'Customer already stated marble requirement.',
    });

    expect(result.adminHints?.agent_guidance).toBe(
      'Customer already stated marble requirement.',
    );
    expect(runtimeStateService.saveLeadState).toHaveBeenCalledWith(
      'lead-1',
      expect.objectContaining({
        extractedData: { productTypeInterest: 'Marble', city: 'Jaipur' },
        runtimeContext: expect.objectContaining({
          adminHints: { agent_guidance: 'Customer already stated marble requirement.' },
        }),
      }),
    );
  });

  it('works for a lead with no saved state yet', async () => {
    runtimeStateService.loadRuntimeState.mockResolvedValue({
      leadState: { extractedData: {}, runtimeContext: {} },
    });
    await service.applyFixes('lead-2', { adminHint: 'Ask for city' });
    const saved = (runtimeStateService.saveLeadState as jest.Mock).mock.calls[0][1];
    expect(saved.runtimeContext.adminHints.agent_guidance).toBe('Ask for city');
  });
});
