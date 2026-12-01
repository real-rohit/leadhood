import { DEFAULT_SALES_GUARDS } from '../utils/sales-guards.util.js';
import {
  brainConfigFromSettings,
  customerFileText,
  runDefaultChecks,
} from './default-providers.js';

const input = (messages: string[], extra: Record<string, unknown> = {}) => ({
  organizationId: 'org-1',
  conversationId: 'conv-1',
  messages,
  customerText: 'Alaska ka rate kya hai?',
  promptText: 'Alaska granite starts at ₹125 per sq ft.',
  toolResults: ['{"products":[{"name":"Alaska Gold","basePrice":"145"}]}'],
  conversationText: 'Customer: Alaska ka rate kya hai?',
  previousOutbound: [
    'Namaste ji, main Palak, Stone Expert se baat kar rahi hoon aapki madad ke liye.',
  ],
  agentName: 'Palak',
  companyName: 'Stone Expert',
  ...extra,
});

describe('default policy checks', () => {
  it('passes a grounded, new reply', () => {
    expect(
      runDefaultChecks(
        input(['Alaska Gold ₹145 per sq ft hai.']),
        DEFAULT_SALES_GUARDS,
      ),
    ).toEqual([]);
  });

  it('blocks a money figure no source backs', () => {
    const c = runDefaultChecks(
      input(['Alaska ₹99 mein de denge.']),
      DEFAULT_SALES_GUARDS,
    );
    expect(c.map((x) => `${x.check}:${x.outcome}`)).toContain(
      'ungrounded_money:block',
    );
  });

  it('blocks a sentence we already sent', () => {
    const c = runDefaultChecks(
      input([
        'Namaste ji, main Palak, Stone Expert se baat kar rahi hoon aapki madad ke liye.',
      ]),
      DEFAULT_SALES_GUARDS,
    );
    expect(c.map((x) => x.check)).toContain('repeat');
  });

  it('blocks internal text and placeholders', () => {
    expect(
      runDefaultChecks(input(['{"message":"hi"}']), DEFAULT_SALES_GUARDS).map(
        (x) => x.check,
      ),
    ).toContain('leak');
    expect(
      runDefaultChecks(
        input(['[Name] ji rate dekhiye']),
        DEFAULT_SALES_GUARDS,
      ).map((x) => x.check),
    ).toContain('leak');
  });

  it('blocks claiming to be human when asked', () => {
    const c = runDefaultChecks(
      input(['Haan main insaan hoon'], { customerText: 'are you a bot?' }),
      DEFAULT_SALES_GUARDS,
    );
    expect(c.some((x) => x.check === 'identity' && x.outcome === 'block')).toBe(
      true,
    );
  });

  it('nothing to send: blocked unless the move says "no reply" (F2)', () => {
    expect(
      runDefaultChecks(input([]), DEFAULT_SALES_GUARDS).map((c) => c.check),
    ).toEqual(['empty_reply']);
    expect(
      runDefaultChecks(
        input([], { move: 'no reply: sticker' }),
        DEFAULT_SALES_GUARDS,
      ),
    ).toEqual([]);
  });
});

describe('brain config from org settings', () => {
  it('is empty (v3 does not run) until seeded', () => {
    const c = brainConfigFromSettings({});
    expect(c.briefing).toBe('');
    expect(c.versionId).toBe('none');
    expect(c.model).toBe('claude-sonnet-5-5');
  });

  it('reads the seeded briefing, handbook and the flag model / effort', () => {
    const c = brainConfigFromSettings({
      chatBrainV3: { mode: 'shadow', effort: 'medium' },
      chatBrainV3Brain: {
        briefing: 'You are Palak.',
        hardPolicySummary: 'Never below the catalogue rate.',
        handbook: [
          { topic: 'freight', title: 'Freight', body: 'x' },
          { topic: '', body: 'dropped' },
        ],
        seededAt: '2026-11-24',
        source: 'p2-seed',
      },
    });
    expect(c.briefing).toBe('You are Palak.');
    expect(c.handbook).toHaveLength(1);
    expect(c.effort).toBe('medium');
    expect(c.versionId).toBe('p2-seed:2026-11-24');
  });
});

describe('default customer file', () => {
  it('lists stage, known fields and the chat summary', () => {
    const text = customerFileText({
      name: 'Rahul Sharma',
      stageName: 'Qualified',
      facts: { city: 'Gorakhpur', requirement_sqft: 1200 },
      aiMemory: { summary: 'Wants white marble for the hall.' },
    });
    expect(text).toContain('Stage in our pipeline: Qualified');
    expect(text).toContain('Gorakhpur');
    expect(text).toContain('Wants white marble');
  });
});

describe('delivery promise and private contact checks (P6, F2 rules)', () => {
  const { findTimePromise, findNonTeamPhone } = jest.requireActual(
    './hard-limit-checks.util.js',
  );
  const timing =
    '- Timing, as an estimate only: dispatch usually 2-4 days, transit usually about Kolkata 5-6 days.';

  it('blocks a firm delivery time, lets the business estimate through', () => {
    expect(findTimePromise('Ji, 15 din mein ho jayega.', timing)).toBe(
      'Ji, 15 din mein ho jayega.',
    );
    expect(findTimePromise('It will reach Kolkata in 5-6 days.', timing)).toBeTruthy();
    expect(
      findTimePromise(
        'Transit to Kolkata is usually about 5-6 days; the team confirms the date.',
        timing,
      ),
    ).toBeNull();
    expect(findTimePromise('Alaska ₹145 per sq ft hai.', timing)).toBeNull();
  });

  it('a business that writes "guaranteed delivery" may promise its own figure', () => {
    expect(
      findTimePromise(
        'Delivery in 3 days.',
        'We offer guaranteed delivery in 3 days.',
      ),
    ).toBeNull();
  });

  it('blocks a number that is not one of the team numbers', () => {
    expect(
      findNonTeamPhone('Iliyas ji ka number 98290 12345 hai.', ['9414000000']),
    ).toBe('98290 12345');
    expect(
      findNonTeamPhone('Call us on +91 94140 00000.', ['9414000000']),
    ).toBeNull();
    expect(findNonTeamPhone('Rate ₹1,25,000 for 1000 sq ft.', [])).toBeNull();
  });

  it('runs inside the default checks', () => {
    const c = runDefaultChecks(
      input(['Ji, 15 din mein ho jayega. Iliyas ji: 9829012345']),
      DEFAULT_SALES_GUARDS,
    );
    expect(c.map((x) => x.check)).toEqual(
      expect.arrayContaining(['delivery_promise', 'private_contact']),
    );
  });
});
