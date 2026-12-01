import {
  DEFAULT_DEMAND_VOCABULARY,
  buildDemandVocabulary,
  missingDemandName,
  wordsToCheck,
} from './missing-demand.util.js';

/** A stone org: the words come from its categories + aliases, not from code. */
// Category names + their aliases, exactly what the org has configured (here "Block" is an alias).
const stone = buildDemandVocabulary({
  categoryNames: ['Marble', 'Granite', 'Italian Marble', 'Indian Marble', 'Alaska Granite', 'Italian', 'Indian', 'Block'],
});

/** An unrelated org: industrial supplies. */
const industrial = buildDemandVocabulary({ categoryNames: ['Bearings', 'Industrial Belts', 'Lubricants'] });

describe('missing demand names (org vocabulary)', () => {
  it('keeps product names, drops the org category words and fillers', () => {
    expect(missingDemandName('Monte Cristo marble', stone)).toEqual({
      key: 'monte cristo',
      name: 'Monte Cristo',
      words: ['monte', 'cristo'],
    });
    expect(missingDemandName('arctic green granite ka rate', stone)?.key).toBe('arctic green');
    // "Italian" is a category alias for this org → only the stone name remains.
    expect(missingDemandName('Italian Dyna', stone)?.key).toBe('dyna');
  });

  it('works the same for a non-stone org', () => {
    expect(missingDemandName('SKF 6205 bearing price', industrial)?.key).toBe('skf 6205');
    expect(missingDemandName('bearings', industrial)).toBeNull();
    // Stone words are NOT special for this org: "marble" is a real product name here.
    expect(missingDemandName('marble polish', industrial)?.key).toBe('marble polish');
  });

  it('ignores generic and descriptive-only asks', () => {
    expect(missingDemandName('white marble', stone)).toBeNull();
    expect(missingDemandName('italian', stone)).toBeNull();
    expect(missingDemandName('', stone)).toBeNull();
    expect(missingDemandName('block 1261', stone)).toBeNull();
    expect(missingDemandName('one two three four five six', stone)).toBeNull();
  });

  it('checks only the distinctive words against the catalog', () => {
    expect(wordsToCheck(missingDemandName('Dyna premium', stone)!, stone)).toEqual(['dyna']);
  });

  it('default vocabulary knows only fillers and colours', () => {
    expect(missingDemandName('Monte Cristo marble', DEFAULT_DEMAND_VOCABULARY)?.key).toBe('monte cristo marble');
    expect(missingDemandName('white', DEFAULT_DEMAND_VOCABULARY)).toBeNull();
  });

  it('matches singular and plural category words', () => {
    const v = buildDemandVocabulary({ categoryNames: ['Tiles'] });
    expect(v.categoryWords.has('tile')).toBe(true);
    expect(missingDemandName('Kajaria vitrified tile', v)?.key).toBe('kajaria vitrified');
  });
});
