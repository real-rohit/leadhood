import {
  buildVocabulary,
  correctTranscript,
  vocabName,
} from './transcript-correction.util.js';

const vocab = buildVocabulary([
  { name: 'Statuario (Italian Marble - Block 12)', by: 'product' },
  { name: 'Carrara White', by: 'product' },
  { name: 'Black Galaxy 18mm', by: 'product' },
  { name: 'Spain White', by: 'alias', spellings: ['spen white'] },
  { name: 'Makrana', by: 'not_stocked', spellings: ['makarana'] },
]);

describe('voice transcript correction', () => {
  it('strips sizes, lot words and brackets from catalog names', () => {
    expect(vocabName('Statuario (Italian Marble - Block 12)')).toBe(
      'Statuario',
    );
    expect(vocabName('Black Galaxy 18mm')).toBe('Black Galaxy');
  });

  it('fixes names speech-to-text misspelled (doubled letters, sound-alike)', () => {
    const r = correctTranscript('bhai carara white ka rate kya hai', vocab, {
      rewriteAliases: true,
    });
    expect(r.text).toBe('bhai Carrara White ka rate kya hai');
    expect(r.changes).toEqual([
      {
        from: 'carara white',
        to: 'Carrara White',
        level: 'normalised',
        by: 'product',
      },
    ]);
    const s = correctTranscript('statuaryo chahiye 18 mm', vocab, {
      rewriteAliases: true,
    });
    expect(s.text).toBe('Statuario chahiye 18 mm');
  });

  it('rewrites a known other spelling (alias) and a not-stocked name to its entry', () => {
    expect(
      correctTranscript('spen white dikhao', vocab, { rewriteAliases: true })
        .text,
    ).toBe('Spain White dikhao');
    const m = correctTranscript('makarana marble hai kya', vocab, {
      rewriteAliases: true,
    });
    expect(m.text).toBe('Makrana marble hai kya');
    expect(m.changes[0].by).toBe('not_stocked');
  });

  it('leaves correct names, ordinary words and empty input as they are', () => {
    expect(correctTranscript('Black Galaxy ka rate', vocab).changes).toEqual(
      [],
    );
    expect(correctTranscript('kal site par aana hai sir', vocab).text).toBe(
      'kal site par aana hai sir',
    );
    expect(correctTranscript('', vocab).text).toBe('');
  });

  it('leaves a span alone when two different names fit it', () => {
    const v = buildVocabulary([
      { name: 'Ruby Red', by: 'product' },
      { name: 'Rubi Red', by: 'product' },
    ]);
    expect(
      correctTranscript('rubby red', v, { rewriteAliases: true }).changes,
    ).toEqual([]);
  });
});

describe('voice correction guards (found on the test set)', () => {
  const v = buildVocabulary([
    { name: 'Katni', by: 'not_stocked' },
    { name: 'Tiles', by: 'not_stocked' },
    { name: 'Statuario', by: 'product' },
  ]);
  it('a short ordinary word that only sounds like a name stays ("kitne" is "how many")', () => {
    expect(
      correctTranscript('Sir, 2x4 ki tile kitne square feet milegi?', v, {
        rewriteAliases: true,
      }),
    ).toEqual({
      text: 'Sir, 2x4 ki tile kitne square feet milegi?',
      changes: [],
    });
  });
  it('a long misheard name is still fixed', () => {
    expect(
      correctTranscript('statuaryo dikhao', v, { rewriteAliases: true }).text,
    ).toBe('Statuario dikhao');
  });
});
