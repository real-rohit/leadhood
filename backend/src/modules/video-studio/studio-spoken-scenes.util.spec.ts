import { spokenCardCount, spokenKeywordsFrom, spokenSceneCount, spokenScenesFrom, spokenStickyNotesFrom, spokenTitleCardsFrom } from './studio-spoken-scenes.util';

const script = {
  lines: Array.from({ length: 9 }, (_, i) => ({ id: `l${i + 1}`, text: `line ${i + 1}`, role: 'body' as const, estSeconds: 2 })),
};

describe('spoken scenes', () => {
  it('fits the scene count to the script', () => {
    expect(spokenSceneCount(1)).toBe(1);
    expect(spokenSceneCount(9)).toBe(3);
    expect(spokenSceneCount(40)).toBe(5);
  });

  it('keeps known lines, skips the first line, lines in a row and unknown products', () => {
    const slots = spokenScenesFrom(
      [
        { lineId: 'l1', kind: 'ai_video', description: 'hook shot' },
        { lineId: 'l3', kind: 'ai_video', description: 'a marble floor' },
        { lineId: 'l4', kind: 'ai_image', description: 'too close to l3' },
        { lineId: 'l6', kind: 'product_photo', description: 'the slab', productRef: 'p1' },
        { lineId: 'l8', kind: 'product_video', description: 'unknown product', productRef: 'P9' },
        { lineId: 'zz', kind: 'ai_video', description: 'no such line' },
      ],
      script,
      { P1: 'prod-1' },
    );
    expect(slots.map((s) => [s.id, s.lineId, s.kind, s.productId])).toEqual([
      ['s1', 'l3', 'ai_video', null],
      ['s2', 'l6', 'product_photo', 'prod-1'],
    ]);
  });

  it('turns an empty answer into no scenes', () => {
    expect(spokenScenesFrom(null, script, {})).toEqual([]);
  });
});

describe('spoken title cards and power words', () => {
  const said = {
    lines: [
      { id: 'l1', text: 'Kal subah factory?', estSeconds: 2 },
      { id: 'l2', text: 'Sabhi dealers ko message karke photos mangwa rahe honge।', estSeconds: 3 },
      { id: 'l3', text: 'जितनी ज़्यादा photos देखेंगे, उतने confuse हो जाएंगे।', estSeconds: 3 },
      { id: 'l4', text: 'Har marble mobile pe accha lagta hai', estSeconds: 3 },
      { id: 'l5', text: 'Teen baatein samjhiye', estSeconds: 2 },
      { id: 'l6', text: 'Abhi isi chat par bataiye', estSeconds: 2 },
    ],
  };

  it('keeps short cards on known lines, in order, never on lines next to each other', () => {
    const cards = spokenTitleCardsFrom(
      [
        { lineId: 'l3', title: '  "Confuse?" ', kicker: 'Photos ka trap' },
        { lineId: 'l1', title: 'FACTORY?', kicker: 'Kal subah' },
        { lineId: 'l2', title: 'too close to l1' },
        { lineId: 'l5', title: '3 baatein' },
        { lineId: 'zz', title: 'no such line' },
        { lineId: 'l6', title: '' },
      ],
      said,
    );
    expect(cards).toEqual([
      { lineId: 'l1', title: 'FACTORY?', kicker: 'Kal subah' },
      { lineId: 'l3', title: 'Confuse?', kicker: 'Photos ka trap' },
    ]);
    expect(spokenCardCount(6)).toBe(2);
    expect(spokenCardCount(30)).toBe(5);
    expect(spokenTitleCardsFrom(undefined, said)).toEqual([]);
  });

  it('keeps only power words the person really says', () => {
    expect(
      spokenKeywordsFrom(['Confuse', 'photos', 'PHOTOS', 'marble mobile', 'not said', 'a b c d', 42, 'ज़्यादा'], said),
    ).toEqual(['confuse', 'photos', 'marble mobile', 'ज़्यादा']);
  });
});

describe('spoken sticky notes', () => {
  const said = {
    lines: [
      { id: 'l1', text: 'Kal subah factory?', estSeconds: 2 },
      { id: 'l2', text: 'Production hogi, payment aayegi, quotation banegi', estSeconds: 3 },
      { id: 'l3', text: 'Teen kaam ek saath', estSeconds: 2 },
      { id: 'l4', text: 'Aur family?', estSeconds: 2 },
    ],
  };
  it('keeps short notes on at most two lines, with a colour, no invented numbers', () => {
    const notes = spokenStickyNotesFrom(
      [
        { lineId: 'l2', text: 'Production hogi?', tag: 'Factory', color: 'yellow' },
        { lineId: 'l2', text: 'Payment aayegi?', color: 'purple' },
        { lineId: 'l3', text: '3 kaam' },
        { lineId: 'l4', text: 'Family time' },
        { lineId: 'l1', text: 'one too many lines' },
        { lineId: 'zz', text: 'no line' },
      ],
      said,
    );
    expect(notes).toEqual([
      { lineId: 'l2', text: 'Production hogi?', tag: 'Factory', color: 'yellow' },
      { lineId: 'l2', text: 'Payment aayegi?', color: 'green' },
      { lineId: 'l4', text: 'Family time', color: 'pink' },
    ]);
    expect(spokenStickyNotesFrom(null, said)).toEqual([]);
  });
});
