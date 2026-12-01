import { BrainV3EvalReplyPath } from './brain-v3.eval-path.js';
import { brainConfigFromSettings } from './default-providers.js';

const scenario: any = {
  id: 's1',
  pattern: 'skipped_question',
  mode: 'reply',
  history: [{ role: 'ai', text: 'Namaste', minutesBefore: 5 }],
  customerTurn: ['rate?', 'tiles bhi?'],
  facts: ['city: Gorakhpur'],
};

describe('brain_v3 eval reply path', () => {
  it('drafts each scenario with the org config and passes the chat through', async () => {
    const draftEval = jest.fn(async () => ({
      reply: 'Alaska ₹125 se.',
      messages: ['Alaska ₹125 se.'],
      outcome: 'reply',
      costUsd: 0.01,
      latencyMs: 900,
      trace: { roundCount: 2 },
    }));
    const config = brainConfigFromSettings({
      chatBrainV3Brain: { briefing: 'You are Palak.' },
    });
    const provider = { load: jest.fn(async () => config) };
    const path = new BrainV3EvalReplyPath({ draftEval }, provider);
    const r = await path.generate({
      organizationId: 'org-1',
      scenario,
      attempt: 1,
    });
    await path.generate({ organizationId: 'org-1', scenario, attempt: 2 });
    expect(r).toMatchObject({ reply: 'Alaska ₹125 se.', costUsd: 0.01 });
    expect(provider.load).toHaveBeenCalledTimes(1);
    expect(draftEval).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        customerTurn: ['rate?', 'tiles bhi?'],
        facts: ['city: Gorakhpur'],
        mode: 'reply',
      }),
    );
    expect(path.estimateReplyCostUsd(scenario)).toBeGreaterThan(0);
  });

  it('skips (no spend) when the org has no v3 briefing', async () => {
    const draftEval = jest.fn();
    const path = new BrainV3EvalReplyPath(
      { draftEval },
      {
        load: async () => brainConfigFromSettings({}),
      },
    );
    const r = await path.generate({
      organizationId: 'org-1',
      scenario,
      attempt: 1,
    });
    expect(r.skipped).toBe('no_brain_v3_briefing');
    expect(draftEval).not.toHaveBeenCalled();
  });
});
