import {
  leftSideFor,
  pairPatterns,
  roughLanguage,
  tallyVotes,
  winnerOf,
} from './brain-v3-pairs.util.js';

describe('blind review pairs', () => {
  it('side order is stable per person and pair, and differs across people', () => {
    expect(leftSideFor('p1', 'u1')).toBe(leftSideFor('p1', 'u1'));
    const sides = new Set(
      Array.from({ length: 40 }, (_, i) => leftSideFor('p1', `user-${i}`)),
    );
    expect(sides).toEqual(new Set(['old', 'v3']));
  });

  it('maps a vote on what the person saw to old / v3', () => {
    expect(winnerOf('left', 'v3')).toBe('v3');
    expect(winnerOf('right', 'v3')).toBe('old');
    expect(winnerOf('left', 'old')).toBe('old');
    expect(winnerOf('both_bad', 'old')).toBe('both_bad');
  });

  it('tags failure patterns', () => {
    expect(
      pairPatterns({
        customerText: 'Alaska ka rate kya hai?',
        oldReply: 'Aapko kitna area chahiye?',
        oldBy: 'ai',
        previousOutbound: [],
      }),
    ).toEqual(['skipped_question']);
    expect(
      pairPatterns({
        customerText: 'last price batao, thoda kam karo',
        oldReply: 'Hello! We have many marble options available for you today.',
        oldBy: 'staff',
        previousOutbound: [
          'Hello! We have many marble options available for you today.',
        ],
        notStocked: ['Kota'],
      }).sort(),
    ).toEqual(
      [
        'language_flip',
        'not_stocked',
        'price_negotiation',
        'repeat_reply',
        'staff_takeover',
      ].sort(),
    );
    expect(
      pairPatterns({
        customerText: 'ok',
        oldReply: 'Theek hai ji.',
        oldBy: 'ai',
        previousOutbound: [],
      }),
    ).toEqual(['other']);
  });

  it('rough language', () => {
    expect(roughLanguage('नमस्ते जी')).toBe('hindi');
    expect(roughLanguage('rate kya hai bhai')).toBe('hinglish');
    expect(roughLanguage('What is the price of this stone')).toBe('english');
  });

  it('tallies per pattern and overall', () => {
    const rows = tallyVotes(
      [
        { id: 'a', patterns: ['repeat_reply'] },
        { id: 'b', patterns: ['repeat_reply', 'photo'] },
        { id: 'c', patterns: [] },
      ],
      [
        { pairId: 'a', winner: 'v3' },
        { pairId: 'a', winner: 'v3' },
        { pairId: 'b', winner: 'old' },
        { pairId: 'c', winner: 'both_bad' },
      ],
    );
    const by = Object.fromEntries(rows.map((r) => [r.pattern, r]));
    expect(rows[0].pattern).toBe('all');
    expect(by.all).toMatchObject({
      pairs: 3,
      votes: 4,
      v3: 2,
      old: 1,
      bothBad: 1,
      v3Edge: 33,
    });
    expect(by.repeat_reply).toMatchObject({ pairs: 2, v3: 2, old: 1 });
    expect(by.other).toMatchObject({ pairs: 1, bothBad: 1, v3Edge: null });
  });
});
