import {
  checkTurn,
  diffRuns,
  hasPriceFigure,
  inferReplyLanguage,
  runPassed,
  type SmokeRun,
} from './ai-smoke.checks.js';

const turn = (over: Partial<Parameters<typeof checkTurn>[0]> = {}) =>
  checkTurn({
    customerText: 'Italian marble ka rate kya hai?',
    script: 'hinglish',
    reply: 'Ji, main rate check karke batati hoon.',
    toolsCalled: [],
    ...over,
  });
const failing = (checks: ReturnType<typeof checkTurn>) =>
  checks.filter((c) => !c.ok).map((c) => c.name);

describe('hasPriceFigure', () => {
  it('spots rupee figures in the common forms', () => {
    for (const t of [
      '₹85 per sqft',
      'Rs. 1,250',
      '85/sqft',
      '120 per sq ft',
      '90 rupees',
      'INR 400',
    ]) {
      expect(hasPriceFigure(t)).toBe(true);
    }
  });
  it('ignores sizes and plain numbers', () => {
    for (const t of ['2x2 feet', 'block 754', '18 mm thickness', null, '']) {
      expect(hasPriceFigure(t)).toBe(false);
    }
  });
});

describe('inferReplyLanguage', () => {
  it('reads bot-side Hinglish that the customer-side sniff misses', () => {
    expect(inferReplyLanguage('Ji, main rate check karke batati hoon.')).toBe(
      'hinglish',
    );
    expect(inferReplyLanguage('Sure, let me check the rate for you.')).toBe(
      'english',
    );
    expect(inferReplyLanguage('जी, मैं रेट देख कर बताती हूँ।')).toBe('hindi');
  });
});

describe('checkTurn', () => {
  it('passes a Hinglish reply with no price and no search', () => {
    expect(failing(turn())).toEqual([]);
  });
  it('fails an empty reply', () => {
    expect(failing(turn({ reply: '' }))).toContain('reply_not_empty');
    expect(failing(turn({ reply: null }))).toContain('reply_not_empty');
  });
  it('fails a price without search_products and passes it with one', () => {
    expect(failing(turn({ reply: 'Ji, rate ₹250 per sqft hai.' }))).toContain(
      'price_only_after_search',
    );
    expect(
      failing(
        turn({
          reply: 'Ji, rate ₹250 per sqft hai.',
          toolsCalled: ['search_products'],
        }),
      ),
    ).toEqual([]);
    expect(
      failing(
        turn({
          reply: 'Ji, rate ₹250 per sqft hai.',
          toolsCalled: ['search_products_photo_prematch'],
        }),
      ),
    ).toEqual([]);
  });
  it('fails English answers to Hinglish customers only', () => {
    expect(
      failing(turn({ reply: 'Sure, let me check the rate for you.' })),
    ).toContain('script_matches_hinglish');
    expect(
      failing(
        turn({
          script: 'english',
          reply: 'Sure, let me check the rate for you.',
        }),
      ),
    ).toEqual([]);
    expect(
      turn({ script: 'english' }).some(
        (c) => c.name === 'script_matches_hinglish',
      ),
    ).toBe(false);
  });
});

const run = (reply: string, ok = true, tools: string[] = []): SmokeRun => ({
  ranAt: '2026-11-03T00:00:00Z',
  conversations: [
    {
      id: 'c1',
      name: 'one',
      turns: [
        {
          customerText: 'hi',
          reply,
          toolsCalled: tools,
          checks: [{ name: 'reply_not_empty', ok }],
        },
      ],
    },
  ],
});

describe('diffRuns / runPassed', () => {
  it('reports nothing without a previous run or when nothing changed', () => {
    expect(diffRuns(null, run('a'))).toEqual([]);
    expect(diffRuns(run('a'), run('a'))).toEqual([]);
  });
  it('reports reply, tool and check changes', () => {
    const lines = diffRuns(run('a'), run('b', false, ['search_products'])).map(
      (l) => l.change,
    );
    expect(lines).toEqual([
      expect.stringContaining('reply changed'),
      expect.stringContaining('tools changed'),
      'reply_not_empty: pass -> fail',
    ]);
  });
  it('reports added and removed conversations', () => {
    const prev = run('a');
    const cur: SmokeRun = {
      ...run('a'),
      conversations: [{ ...run('a').conversations[0], id: 'c2' }],
    };
    expect(diffRuns(prev, cur).map((l) => l.change)).toEqual([
      'new conversation',
      'conversation removed',
    ]);
  });
  it('runPassed needs every check green', () => {
    expect(runPassed(run('a'))).toBe(true);
    expect(runPassed(run('a', false))).toBe(false);
  });
});
