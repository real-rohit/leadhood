import {
  categoryDefinition,
  categoryPriceRange,
  combineCategoryDescriptions,
  mergeAliases,
  normalizeCategoryKey,
  suggestCategoryMerges,
} from './category-alias.util.js';

describe('category aliases', () => {
  it('never gives the AI price figures from a category description', () => {
    expect(categoryDefinition('Italian marble ₹150–2000/sqft')).toBe('');
    expect(categoryDefinition('Synced from external catalog')).toBe('');
    expect(categoryDefinition('Imported from Italy, softer than granite. Rs 150 - 2000 per sq ft for most lots.')).toBe(
      'Imported from Italy, softer than granite. for most lots.',
    );
    expect(categoryDefinition('Dense igneous rock, hard and heat resistant, for kitchens.')).toBe(
      'Dense igneous rock, hard and heat resistant, for kitchens.',
    );
  });

  it('gives the AI the owner\'s category price range separately', () => {
    expect(categoryPriceRange('Italian marble ₹150–2000/sqft')).toBe('₹150–2000/sqft');
    expect(categoryPriceRange('Imported. Rs 150 - 2000 per sq ft')).toBe('Rs 150 - 2000 per sq ft');
    expect(categoryPriceRange('Dense igneous rock, hard and heat resistant.')).toBe('');
  });

  it('keeps both descriptions when merging', () => {
    expect(combineCategoryDescriptions('Indian marble is local stone.', '₹50–200/sqft')).toBe(
      'Indian marble is local stone. ₹50–200/sqft',
    );
    expect(combineCategoryDescriptions('Synced from external catalog', 'Granite.')).toBe('Granite.');
    expect(combineCategoryDescriptions('Same.', 'same.')).toBe('Same.');
  });

  it('normalizes names', () => {
    expect(normalizeCategoryKey('  Indian   Marble ')).toBe('indian marble');
  });
  it('merges the source name and aliases into the target', () => {
    expect(mergeAliases({ name: 'Indian Marble', aliases: ['indian'] }, { name: 'indian marble ', aliases: ['desi'] })).toEqual([
      'indian',
      'desi',
    ]);
  });
  it('suggests merging the smaller duplicate into the bigger one', () => {
    const s = suggestCategoryMerges([
      { id: 'a', name: 'Indian', productCount: 8 },
      { id: 'b', name: 'indian marble', productCount: 7 },
      { id: 'c', name: 'Normal granite ', productCount: 0 },
      { id: 'd', name: 'Normal Granite', productCount: 36 },
      { id: 'e', name: 'Alaska granite', productCount: 87 },
      { id: 'f', name: 'Granite Marble', productCount: 12 },
    ]);
    expect(s.map((x) => `${x.sourceName}→${x.targetName}`)).toEqual([
      'indian marble→Indian',
      'Normal granite →Normal Granite',
    ]);
  });
});
