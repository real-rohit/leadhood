import {
  CLOSED_DEAL_GUARD_META_KEY,
  DEFAULT_REOPEN_GREETING_WORDS,
  GREETING_SENDER_LABEL,
  REVIEW_LABEL,
  STARTER_REQUIREMENT_WORDS,
  buildRequirementWordSeed,
  cleanWordList,
  closedDealHoldOf,
  decideClosedDealReopen,
  findRequirementSignal,
  guardLabelsAfter,
  isGreetingOnly,
  mergeReopenGuardPatch,
  resolveReopenGuardSettings,
  shouldTagGreetingSender,
} from './closed-deal-reopen-guard.util.js';

// A stone org's starting list, built the way loadReopenGuardSettings builds it: from the org's own
// business industry, category and product names — no stone word lives in the code.
const REQUIREMENT = buildRequirementWordSeed({
  industry: 'Marble & Granite',
  categoryNames: ['Italian Marble', 'Indian Marble', 'Alaska Granite'],
  productNames: ['Fiorito Beige', 'Statuario Premium', 'Alaska White'],
});
const GREETING = [...DEFAULT_REOPEN_GREETING_WORDS];
const decide = (
  content: string,
  messageType = 'text',
  extra: { isGreetingSender?: boolean } = {},
) =>
  decideClosedDealReopen({
    content,
    messageType,
    greetingWords: GREETING,
    requirementWords: REQUIREMENT,
    ...extra,
  });

describe('buildRequirementWordSeed', () => {
  it('neutral buying words + every word of the org catalog, no stop words / numbers', () => {
    expect(REQUIREMENT).toEqual(
      expect.arrayContaining([
        'rate',
        'price',
        'marble',
        'granite',
        'italian',
        'fiorito',
        'beige',
        'statuario',
        'alaska',
        'white',
      ]),
    );
    expect(REQUIREMENT).not.toContain('premium');
    expect(buildRequirementWordSeed({ productNames: ['18mm Slab 2'] })).toEqual(
      [...cleanWordList([...STARTER_REQUIREMENT_WORDS]), '18mm', 'slab'],
    );
  });

  it('an org with another catalog gets its own words, not stone words', () => {
    const sanitary = buildRequirementWordSeed({
      industry: 'Sanitary ware',
      productNames: ['Wall Hung Commode'],
    });
    expect(sanitary).toEqual(expect.arrayContaining(['sanitary', 'commode']));
    expect(sanitary).not.toContain('marble');
  });
});

describe('decideClosedDealReopen (spec Fix 2, Lost/Won deal)', () => {
  it('spec #4: a greeting image with no caption does not open a deal', () => {
    expect(decide('[Image]', 'image')).toEqual({
      action: 'review',
      kind: 'media_only',
    });
    // From a known Greeting Sender it stays silent (no Review task).
    expect(decide('', 'image', { isGreetingSender: true })).toEqual({
      action: 'hold',
      kind: 'media_only',
    });
  });

  it('stickers and GIFs never open a deal and need no review', () => {
    expect(decide('[sticker]', 'other')).toEqual({
      action: 'hold',
      kind: 'media_only',
    });
    expect(decide('', 'gif').action).toBe('hold');
  });

  it('spec #5: "Jai Shree Ram 🙏" does not open a deal', () => {
    expect(decide('Jai Shree Ram 🙏')).toEqual({
      action: 'hold',
      kind: 'greeting',
    });
  });

  it.each([
    'Good morning',
    'gm',
    'Good night ji',
    'Jai Mata Di',
    'Radhe Radhe',
    'Ram Ram sir',
    'Shubh Mangalwar',
    'Subh prabhat',
    'Happy Diwali to you and your family',
    'Namaste 🙏',
    '🙏🙏',
    '🌹',
    'जय श्री राम',
  ])('greeting-only: "%s" does not open a deal', (content) => {
    expect(decide(content)).toEqual({ action: 'hold', kind: 'greeting' });
  });

  it('spec #6: "Good morning, 2000 sqft Statuario chahiye" opens a deal (requirement wins)', () => {
    expect(decide('Good morning, 2000 sqft Statuario chahiye')).toMatchObject({
      action: 'open',
      kind: 'requirement',
    });
  });

  it('spec #7: a marble photo captioned "ye wala kitne ka?" opens a deal', () => {
    expect(decide('ye wala kitne ka?', 'image')).toMatchObject({
      action: 'open',
      kind: 'requirement',
    });
  });

  it('a greeting caption on a photo is checked as text: no deal', () => {
    expect(decide('Shubh Mangalwar 🌺', 'image')).toEqual({
      action: 'hold',
      kind: 'greeting',
    });
  });

  it('spec #8: a photo with nothing else is unclear → Review, no deal', () => {
    expect(decide('[Image]', 'image').action).toBe('review');
    expect(decide('[Video]', 'video').action).toBe('review');
    expect(decide('[Audio]', 'audio').action).toBe('review');
  });

  it('unclear text ("ok", "kaise ho", "hi") → Review, no deal', () => {
    for (const content of ['ok', 'kaise ho', 'hi', 'Bhai call karna']) {
      expect(decide(content)).toEqual({ action: 'review', kind: 'unclear' });
    }
  });

  it('spec #10: "rate bhejo" opens a deal', () => {
    expect(decide('rate bhejo')).toMatchObject({
      action: 'open',
      signal: 'rate',
    });
  });

  it("a product name from the org's catalog is a requirement", () => {
    expect(decide('Fiorito Beige')).toMatchObject({
      action: 'open',
      signal: 'fiorito',
    });
  });

  it("uses the org's own lists", () => {
    const greetingWords = cleanWordList(['Shubh Mangalwar']);
    const requirementWords = cleanWordList(['commode']);
    const d = (content: string) =>
      decideClosedDealReopen({ content, greetingWords, requirementWords });
    expect(d('Shubh Mangalwar').action).toBe('hold');
    expect(d('Good morning').action).toBe('review'); // not on this org's greeting list
    expect(d('commode chahiye').action).toBe('open');
    expect(d('marble').action).toBe('review'); // not on this org's requirement list
  });
});

describe('findRequirementSignal', () => {
  it.each([
    ['price batao', 'price'],
    ['Fiorito Beige ka rate?', '?'],
    ['10 sq ft', 'sq unit'],
    ['500 sqm', 'sq unit'],
    ['italian marble', 'italian'],
    ['quotation bhejo', 'quotation'],
    ['मार्बल चाहिए', 'चाहिए'],
  ])('"%s" → %s', (text, signal) => {
    expect(findRequirementSignal(text, REQUIREMENT)).toBe(signal);
  });

  it('only "?" and the sq unit work with an empty list', () => {
    expect(findRequirementSignal('rate', [])).toBeNull();
    expect(findRequirementSignal('rate?', [])).toBe('?');
    expect(findRequirementSignal('2000 sq.ft', [])).toBe('sq unit');
  });

  it('no signal in a greeting', () => {
    expect(findRequirementSignal('Good morning ji', REQUIREMENT)).toBeNull();
    expect(findRequirementSignal('', REQUIREMENT)).toBeNull();
  });
});

describe('isGreetingOnly', () => {
  it('filler words alone are not a greeting', () => {
    expect(isGreetingOnly('ji', GREETING)).toBe(false);
    expect(isGreetingOnly('sir', GREETING)).toBe(false);
  });
  it('numbers are never a greeting', () => {
    expect(isGreetingOnly('good morning 2000', GREETING)).toBe(false);
  });
});

describe('reopen guard settings (aiSettings.reopenGuard)', () => {
  it('unset → on, default greeting list, catalog seed, 3 in 14 days', () => {
    expect(resolveReopenGuardSettings(undefined, REQUIREMENT)).toEqual({
      enabled: true,
      greetingWords: GREETING,
      greetingWordsIsDefault: true,
      requirementWords: REQUIREMENT,
      requirementWordsIsDefault: true,
      greetingSenderMinHolds: 3,
      greetingSenderWindowDays: 14,
    });
  });

  it('saved values win; numbers out of range fall back', () => {
    const s = resolveReopenGuardSettings(
      {
        enabled: false,
        greetingWords: ['Jai Shree Ram'],
        requirementWords: [],
        greetingSenderMinHolds: 5,
        greetingSenderWindowDays: 0,
      },
      REQUIREMENT,
    );
    expect(s).toMatchObject({
      enabled: false,
      greetingWords: ['jai', 'shree', 'ram'],
      greetingWordsIsDefault: false,
      requirementWords: [],
      requirementWordsIsDefault: false,
      greetingSenderMinHolds: 5,
      greetingSenderWindowDays: 14,
    });
  });

  it('mergeReopenGuardPatch: only sent keys change; null list = back to default', () => {
    const current = {
      enabled: true,
      greetingWords: ['gm'],
      requirementWords: ['rate'],
      greetingSenderMinHolds: 4,
    };
    expect(
      mergeReopenGuardPatch(current, {
        enabled: false,
        greetingWords: null,
        requirementWords: ['Rate', 'Sample'],
      }),
    ).toEqual({
      enabled: false,
      requirementWords: ['rate', 'sample'],
      greetingSenderMinHolds: 4,
    });
    expect(
      mergeReopenGuardPatch(undefined, { greetingSenderWindowDays: 30 }),
    ).toEqual({ greetingSenderWindowDays: 30 });
  });
});

describe('Greeting Sender (spec Fix 3)', () => {
  it('spec #9: the 3rd greeting / media-only hold in the window tags the chat', () => {
    expect(shouldTagGreetingSender(['greeting', 'media_only'])).toBe(false);
    expect(
      shouldTagGreetingSender(['media_only', 'greeting', 'media_only']),
    ).toBe(true);
  });

  it("uses the org's threshold", () => {
    expect(
      shouldTagGreetingSender(['greeting', 'greeting', 'greeting'], 5),
    ).toBe(false);
    expect(shouldTagGreetingSender(['greeting'], 1)).toBe(true);
  });

  it('greetings before the newest requirement do not count', () => {
    expect(
      shouldTagGreetingSender([
        'greeting',
        'greeting',
        'requirement',
        'greeting',
        'greeting',
      ]),
    ).toBe(false);
  });

  it('unclear messages neither count nor reset', () => {
    expect(
      shouldTagGreetingSender(['greeting', 'unclear', 'greeting', 'greeting']),
    ).toBe(true);
  });

  it('spec #9: tag added on the 3rd greeting', () => {
    expect(
      guardLabelsAfter(['Vendor'], {
        held: true,
        action: 'hold',
        tagGreetingSender: true,
      }),
    ).toEqual(['Vendor', GREETING_SENDER_LABEL]);
  });

  it('spec #10: a requirement on a Greeting Sender chat takes the tag off (and the deal opens)', () => {
    expect(
      decide('rate bhejo', 'text', { isGreetingSender: true }).action,
    ).toBe('open');
    expect(
      guardLabelsAfter(['greeting sender', 'Vendor'], {
        held: false,
        action: 'open',
      }),
    ).toEqual(['Vendor']);
  });

  it('spec #8: an unclear message adds Review once', () => {
    expect(guardLabelsAfter([], { held: true, action: 'review' })).toEqual([
      REVIEW_LABEL,
    ]);
    expect(
      guardLabelsAfter(['review'], { held: true, action: 'review' }),
    ).toEqual(['review']);
  });
});

describe('closedDealHoldOf (message-processing skips the AI turn)', () => {
  it('reads the saved verdict', () => {
    expect(
      closedDealHoldOf({
        [CLOSED_DEAL_GUARD_META_KEY]: { action: 'hold', kind: 'greeting' },
      }),
    ).toBe('hold');
    expect(
      closedDealHoldOf({
        [CLOSED_DEAL_GUARD_META_KEY]: { action: 'review', kind: 'unclear' },
      }),
    ).toBe('review');
    expect(
      closedDealHoldOf({
        [CLOSED_DEAL_GUARD_META_KEY]: { action: 'open', kind: 'requirement' },
      }),
    ).toBeNull();
    expect(closedDealHoldOf({})).toBeNull();
    expect(closedDealHoldOf(null)).toBeNull();
  });
});
