import {
  findInPhrase,
  looseWord,
  matchLevel,
  nameKeys,
  normalizeKey,
  soundWord,
  type MatchCandidate,
} from './catalog-knowledge-match.util.js';

const cand = (name: string): MatchCandidate<string> => ({
  ...nameKeys(name),
  ref: name,
});
const level = (phrase: string, name: string) =>
  matchLevel(normalizeKey(phrase).split(' '), nameKeys(name));

describe('catalog knowledge matching', () => {
  it('normalises case, accents and punctuation', () => {
    expect(normalizeKey('  Makrana   WHITE!! ')).toBe('makrana white');
    expect(normalizeKey('Crème-Marfil')).toBe('creme marfil');
    expect(level('MAKRANA white', 'Makrana White')).toBe('exact');
  });

  it('folds common English / Hinglish spellings (normalised level)', () => {
    expect(level('makraana', 'Makrana')).toBe('normalised');
    expect(level('kotta', 'Kota')).toBe('normalised');
    expect(level('kotah', 'Kota')).toBe('normalised');
    expect(level('thasos', 'Thassos')).toBe('normalised');
    expect(level('tassos', 'Thassos')).toBe('normalised');
    expect(level('tile', 'Tiles')).toBe('normalised');
    expect(level('botticcino', 'Botticino')).toBe('normalised');
    expect(level('kalakatta', 'Calacatta')).toBe('normalised');
    expect(level('statuareeo', 'Statuario')).toBe('normalised');
  });

  it('matches across a missing or extra space', () => {
    expect(level('makranawhite', 'Makrana White')).toBe('normalised');
    expect(level('black galaxy', 'Blackgalaxy')).toBe('normalised');
  });

  it('matches sound-alike spellings of long enough words', () => {
    expect(level('mekrana', 'Makrana')).toBe('sound');
    expect(level('makarana', 'Makrana')).toBe('sound');
    expect(level('statuerio', 'Statuario')).toBe('sound');
    expect(level('calcutta', 'Calacatta')).toBe('sound');
    expect(level('bottichino', 'Botticino')).toBe('normalised');
  });

  it('never matches short words by sound, or words with another first letter', () => {
    expect(level('kit', 'Kota')).toBe(null);
    expect(level('kat', 'Kota')).toBe(null);
    expect(level('satara', 'Statuario')).toBe(null);
    expect(level('nakrana', 'Makrana')).toBe(null);
    expect(level('marble', 'Makrana')).toBe(null);
  });

  it('does not let digits match by sound', () => {
    expect(level('block 12', 'Block 21')).toBe(null);
  });

  it('builds stable keys', () => {
    expect(looseWord('Phool')).toBe('ful');
    expect(looseWord('Wonder')).toBe('vonder');
    expect(soundWord('Makrana')).toBe('mkrn');
    expect(nameKeys('Makrana  White')).toEqual({
      key: 'makrana white',
      looseKey: 'makrana vite',
      soundKey: 'mkrn vt',
    });
  });

  it('finds names inside a customer message, longest first', () => {
    const cands = [cand('Makrana'), cand('Makrana White'), cand('Kota')];
    const hits = findInPhrase(
      'Bhaiya makrana white ka rate batao, kota bhi',
      cands,
    );
    expect(hits.map((h) => [h.ref, h.level, h.matchedText])).toEqual([
      ['Makrana White', 'exact', 'makrana white'],
      ['Kota', 'exact', 'kota'],
    ]);
  });

  it('prefers the better level at the same window and returns ties', () => {
    const cands = [cand('Katni'), cand('Katny')];
    const hits = findInPhrase('katni marble', cands);
    expect(hits.map((h) => h.ref)).toEqual(['Katni']);
    const tie = findInPhrase('katnee', cands);
    expect(tie.map((h) => h.ref).sort()).toEqual(['Katni', 'Katny']);
  });

  it('is deterministic and returns nothing for unrelated words', () => {
    const cands = [cand('Makrana'), cand('Kota')];
    expect(findInPhrase('white marble for flooring', cands)).toEqual([]);
    expect(findInPhrase('', cands)).toEqual([]);
    const a = findInPhrase('mekrana and kotta', cands);
    const b = findInPhrase('mekrana and kotta', cands);
    expect(a).toEqual(b);
    expect(a.map((h) => [h.ref, h.level])).toEqual([
      ['Makrana', 'sound'],
      ['Kota', 'normalised'],
    ]);
  });

  it('handles Devanagari words as plain letters (exact only)', () => {
    expect(level('मकराना', 'मकराना')).toBe('exact');
  });
});
