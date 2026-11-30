import {
  alignCaptionWords,
  chunkCaptionWords,
  normalizeWord,
  validateWordTimings,
  type CaptionWord,
  type SpokenWord,
} from './captions-align.util.js';

const spokenOf = (text: string, step = 0.4, gapAfter: Record<number, number> = {}): SpokenWord[] => {
  let t = 0.2;
  return text.split(' ').map((w, i) => {
    const out = { w, start: t, end: t + step - 0.05 };
    t += step + (gapAfter[i] ?? 0);
    return out;
  });
};

describe('normalizeWord', () => {
  it('lowercases, strips punctuation, folds Devanagari digits and Hinglish variants', () => {
    expect(normalizeWord('Hai,')).toBe('hai');
    expect(normalizeWord('he')).toBe('hai');
    expect(normalizeWord('kaa')).toBe('ka');
    expect(normalizeWord('₹५००')).toBe('500');
    expect(normalizeWord('कितना?')).toBe('कितना');
  });
});

describe('alignCaptionWords', () => {
  it('exact match keeps script spelling and spoken timings', () => {
    const r = alignCaptionWords('Namaste, yeh tile hai.', spokenOf('namaste yeh tile hai'));
    expect(r.matchRatio).toBe(1);
    expect(r.words.map((w) => w.text)).toEqual(['Namaste,', 'yeh', 'tile', 'hai.']);
    expect(r.words[0].start).toBeCloseTo(0.2);
    expect(r.words[3].start).toBeCloseTo(1.4);
  });

  it('shares the gap evenly for script words that were not heard', () => {
    const spoken: SpokenWord[] = [
      { w: 'one', start: 0, end: 0.3 },
      { w: 'four', start: 2, end: 2.3 },
    ];
    const r = alignCaptionWords('one two three four', spoken);
    expect(r.matchRatio).toBe(0.5);
    expect(r.words[1].start).toBeGreaterThanOrEqual(0.3);
    expect(r.words[2].start).toBeGreaterThan(r.words[1].start);
    expect(r.words[2].end).toBeLessThanOrEqual(2.05);
  });

  it('ignores extra spoken words', () => {
    const r = alignCaptionWords('buy tiles today', spokenOf('arre buy some tiles today ji'));
    expect(r.matchRatio).toBe(1);
    expect(r.words.map((w) => w.text)).toEqual(['buy', 'tiles', 'today']);
  });

  it('matches Hinglish spelling variants', () => {
    const r = alignCaptionWords('Yeh tile bahut accha he', spokenOf('yeh tile bahut accha hai'));
    expect(r.matchRatio).toBe(1);
  });

  it('matches Devanagari script and digits', () => {
    const r = alignCaptionWords('नमस्ते यह टाइल ५०० रुपये है', spokenOf('नमस्ते यह टाइल 500 रुपये है'));
    expect(r.matchRatio).toBe(1);
    expect(r.words).toHaveLength(6);
  });

  it('places leading and trailing unmatched words inside 0.5 s of the nearest match', () => {
    const spoken: SpokenWord[] = [{ w: 'middle', start: 3, end: 3.4 }];
    const r = alignCaptionWords('first middle last', spoken);
    expect(r.words[0].start).toBeGreaterThanOrEqual(2.5);
    expect(r.words[0].end).toBeLessThanOrEqual(3.01);
    expect(r.words[2].start).toBeGreaterThanOrEqual(3.4);
    expect(r.words[2].end).toBeLessThanOrEqual(3.91);
  });

  it('reports a low match ratio for text very different from the speech', () => {
    const r = alignCaptionWords('completely other words here now', spokenOf('namaste yeh tile hai ji'));
    expect(r.matchRatio).toBeLessThan(0.6);
    expect(r.words).toHaveLength(5);
  });

  it('never lets times go backwards', () => {
    const r = alignCaptionWords('a b c d e f', spokenOf('a c e f'));
    for (let i = 1; i < r.words.length; i++) {
      expect(r.words[i].start).toBeGreaterThanOrEqual(r.words[i - 1].start);
      expect(r.words[i].end).toBeGreaterThan(r.words[i].start);
    }
  });

  it('spreads over the video when nothing was heard', () => {
    const r = alignCaptionWords('one two', [], 10);
    expect(r.matchRatio).toBe(0);
    expect(r.words[1].end).toBeLessThanOrEqual(10.01);
  });
});

describe('chunkCaptionWords', () => {
  const words = (text: string, gapAfter: Record<number, number> = {}): CaptionWord[] =>
    spokenOf(text, 0.4, gapAfter).map((s) => ({ text: s.w, start: s.start, end: s.end }));

  it('bold pop: at most 3 words', () => {
    const chunks = chunkCaptionWords(words('a b c d e f g'), 'bold_pop');
    expect(chunks.map((c) => c.words.length)).toEqual([3, 3, 1]);
  });

  it('starts a new chunk after sentence punctuation', () => {
    const chunks = chunkCaptionWords(words('Hi there. Buy now'), 'clean_line');
    expect(chunks.map((c) => c.words.map((w) => w.text))).toEqual([['Hi', 'there.'], ['Buy', 'now']]);
  });

  it('starts a new chunk after a pause longer than 0.6 s', () => {
    const chunks = chunkCaptionWords(words('one two three four', { 1: 0.8 }), 'karaoke');
    expect(chunks).toHaveLength(2);
    expect(chunks[1].words[0].text).toBe('three');
  });

  it('keeps a chunk up until the next one, but not more than 0.4 s past its last word in silence', () => {
    const w = words('one two three four', { 1: 3 });
    const chunks = chunkCaptionWords(w, 'karaoke');
    expect(chunks[0].end).toBeLessThanOrEqual(w[1].end + 0.41);
    const close = chunkCaptionWords(words('one. two.'), 'clean_line');
    expect(close[0].end).toBeCloseTo(close[1].start, 2);
  });

  it('clean line breaks before a line would be longer than the frame allows', () => {
    const long = words('internationalisation characteristics extraordinary understanding');
    const chunks = chunkCaptionWords(long, 'clean_line', 24);
    expect(chunks.length).toBeGreaterThan(1);
  });

  it('returns nothing for no words', () => {
    expect(chunkCaptionWords([], 'bold_pop')).toEqual([]);
  });
});

describe('validateWordTimings', () => {
  const ok = [
    { w: 'a', start: 0, end: 0.3 },
    { w: 'b', start: 0.4, end: 0.8 },
  ];
  it('accepts a good answer', () => {
    expect(validateWordTimings(ok, 1, 2).ok).toBe(true);
  });
  it('rejects bad JSON shapes', () => {
    expect(validateWordTimings('nope', 1, 2).ok).toBe(false);
    expect(validateWordTimings([{ w: '', start: 0, end: 1 }], 1, 1).ok).toBe(false);
    expect(validateWordTimings([{ w: 'a', start: 'x', end: 1 }], 1, 1).ok).toBe(false);
  });
  it('rejects times that go back or have end <= start', () => {
    expect(validateWordTimings([ok[1], ok[0]], 1, 2).ok).toBe(false);
    expect(validateWordTimings([{ w: 'a', start: 1, end: 1 }], 2, 1).ok).toBe(false);
  });
  it('rejects a last word past the video end + 0.5 s', () => {
    expect(validateWordTimings(ok, 0.2, 2).ok).toBe(false);
    expect(validateWordTimings(ok, 0.4, 2).ok).toBe(true);
  });
  it('rejects fewer than half the script words', () => {
    expect(validateWordTimings(ok, 1, 6).ok).toBe(false);
    expect(validateWordTimings(ok, 1, 4).ok).toBe(true);
  });
});
