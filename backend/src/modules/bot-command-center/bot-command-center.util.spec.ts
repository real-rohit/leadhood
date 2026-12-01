import {
  agentInstruction,
  classifyStop,
  nextRetryAt,
  RETRY_BACKOFF_MIN,
} from './bot-command-center.util';

describe('bot command center helpers', () => {
  it('classifies why a run stopped', () => {
    expect(
      classifyStop({ status: 'budget', outcome: { stopped: 'ai_credits' } }),
    ).toBe('credits');
    expect(
      classifyStop({ status: 'budget', outcome: { stopped: 'budget' } }),
    ).toBe('usage_limit');
    expect(
      classifyStop({ status: 'failed', error: '429 Too Many Requests' }),
    ).toBe('usage_limit');
    expect(
      classifyStop({
        status: 'failed',
        error: 'stuck: no heartbeat after two resumes',
      }),
    ).toBe('stuck');
    expect(classifyStop({ status: 'failed', error: 'read ECONNRESET' })).toBe(
      'crash',
    );
    expect(
      classifyStop({ status: 'failed', error: 'Anthropic overloaded (529)' }),
    ).toBe('provider');
    expect(classifyStop({ status: 'failed', error: 'Lead not found' })).toBe(
      'other',
    );
  });

  it('backs off and then gives up', () => {
    const now = new Date('2026-11-24T00:00:00Z');
    expect(nextRetryAt(0, now)?.toISOString()).toBe('2026-11-24T00:05:00.000Z');
    expect(nextRetryAt(2, now)?.toISOString()).toBe('2026-11-24T01:00:00.000Z');
    expect(nextRetryAt(RETRY_BACKOFF_MIN.length, now)).toBeNull();
  });

  it('builds an agent instruction with persona, case path and history', () => {
    const text = agentInstruction({
      agent: {
        name: 'Fix Checker',
        personality: 'calm',
        responsibility: 'check the price fix',
      },
      path: [
        { title: 'Vendors', topic: '' },
        { title: 'Price bug', topic: 'wrong rates' },
      ],
      history: [{ from: 'Owner', text: 'kya hua?' }],
      text: 'abhi check karo',
    });
    expect(text).toContain('"Fix Checker"');
    expect(text).toContain('Your personality: calm');
    expect(text).toContain('  - Price bug: wrong rates');
    expect(text).toContain('Owner: kya hua?');
    expect(text).toContain('abhi check karo');
  });
});
