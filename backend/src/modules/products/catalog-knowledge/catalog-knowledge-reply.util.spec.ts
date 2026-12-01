import {
  buildNotStockedReplyParts,
  previewNotStockedReply,
} from './catalog-knowledge-reply.util.js';

const base = {
  name: 'Kota',
  whatItIs: 'A blue-grey limestone from Rajasthan, used for floors.',
  substituteDescription: null,
  difference: null,
};

describe('not-stocked reply parts (honest selling)', () => {
  it('do_not_have: says we do not have it and offers nothing', () => {
    const p = buildNotStockedReplyParts(
      { ...base, answerMode: 'do_not_have' },
      [],
    );
    expect(p.statement).toBe('We do not have Kota.');
    expect(p.substitute).toBeNull();
    expect(p.sourcing).toBeNull();
    expect(p.rules.join(' ')).toContain('Do not offer a substitute');
    expect(p.rules.join(' ')).toContain('Do not promise to source');
    expect(previewNotStockedReply(p)).toBe('We do not have Kota.');
  });

  it('substitute mode: "we do not have" first, then the approved substitute with the difference', () => {
    const p = buildNotStockedReplyParts(
      {
        ...base,
        answerMode: 'do_not_have_offer_substitute',
        difference: 'ours is a granite, harder and with a fine grain.',
      },
      [
        { id: 'a', name: 'Steel Grey' },
        { id: 'b', name: 'Rajasthan Black' },
      ],
    );
    expect(p.effectiveMode).toBe('do_not_have_offer_substitute');
    expect(p.substitute?.sentence).toBe(
      'The closest look we have is Steel Grey or Rajasthan Black. The difference: ours is a granite, harder and with a fine grain.',
    );
    expect(previewNotStockedReply(p).startsWith('We do not have Kota.')).toBe(
      true,
    );
    expect(p.rules[0]).toContain('We do not have Kota');
    expect(p.rules.join(' ')).toContain('Never call any product Kota');
  });

  it('substitute mode without a live approved substitute falls back to do_not_have', () => {
    const p = buildNotStockedReplyParts(
      { ...base, answerMode: 'do_not_have_offer_substitute' },
      [],
    );
    expect(p.effectiveMode).toBe('do_not_have');
    expect(p.substitute).toBeNull();
  });

  it('a described substitute works without products', () => {
    const p = buildNotStockedReplyParts(
      {
        ...base,
        answerMode: 'do_not_have_offer_substitute',
        substituteDescription: 'a grey Indian granite',
      },
      [],
    );
    expect(p.substitute?.sentence).toBe(
      'The closest look we have is a grey Indian granite.',
    );
  });

  it('can_source: offers to arrange it, never a price or date', () => {
    const p = buildNotStockedReplyParts(
      { ...base, answerMode: 'can_source' },
      [],
    );
    expect(p.sourcing?.sentence).toContain('We can arrange Kota');
    expect(p.rules.join(' ')).toContain(
      'Do not quote a price or delivery date',
    );
    expect(p.substitute).toBeNull();
  });
});
