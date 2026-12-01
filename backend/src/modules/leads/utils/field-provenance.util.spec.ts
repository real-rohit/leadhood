import {
  FIELD_CONFLICTS_KEY,
  FORM_FACTS_KEY,
  getFieldConflicts,
  guardAiExtractedDataWrite,
  guardAiFieldPatch,
  lockedFieldSources,
  mergeConflicts,
  sameFieldValue,
} from './field-provenance.util.js';
import { HUMAN_CONFIRMED_FACTS_KEY } from './human-confirmed-facts.util.js';

const now = new Date('2026-11-11T10:00:00Z');

describe('field provenance (audit R7)', () => {
  // Kulbir Singh (prod): Meta form said 3000–5000 sq.ft and Beige; the chat extraction said 10000 and Red.
  const kulbirFacts = {
    quantity_sqft: '3000–5000 sq.ft',
    colour: 'Beige',
    city: 'Raipur',
    [FORM_FACTS_KEY]: ['quantity_sqft', 'colour', 'city'],
  };

  it('form vs AI: a form value is never overwritten; the difference is saved as a conflict', () => {
    const { patch, conflicts } = guardAiFieldPatch({
      patch: {
        requiredSqft: '10000',
        requiredSqft_confidence: 0.9,
        colorPreference: 'Red',
        timeline: 'next month',
      },
      facts: kulbirFacts,
      extractedData: {},
      now,
    });
    expect(patch).toEqual({ timeline: 'next month' });
    expect(conflicts).toEqual([
      {
        key: 'quantity_sqft',
        kept: { value: '3000–5000 sq.ft', source: 'form' },
        proposed: { value: '10000', source: 'chat', storeKey: 'requiredSqft' },
        at: now.toISOString(),
      },
      {
        key: 'colour',
        kept: { value: 'Beige', source: 'form' },
        proposed: { value: 'Red', source: 'chat', storeKey: 'colorPreference' },
        at: now.toISOString(),
      },
    ]);
  });

  it('form vs AI: the same answer (or a number inside the form range) is not a conflict', () => {
    const { patch, conflicts } = guardAiFieldPatch({
      patch: { quantity_sqft: '4000', colour: 'beige', city: 'raipur' },
      facts: kulbirFacts,
      extractedData: {},
    });
    expect(patch).toEqual({});
    expect(conflicts).toEqual([]);
  });

  it('person vs AI: a value an agent set wins, and the AI value becomes a conflict', () => {
    const { patch, conflicts } = guardAiFieldPatch({
      patch: { budget: '₹150/sqft', city: 'Jaipur' },
      facts: { budget: '₹200/sqft', [HUMAN_CONFIRMED_FACTS_KEY]: ['budget'] },
      extractedData: {},
    });
    expect(patch).toEqual({ city: 'Jaipur' });
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      key: 'budget',
      kept: { value: '₹200/sqft', source: 'person' },
      proposed: { value: '₹150/sqft' },
    });
  });

  it('a person beats a form on the same field', () => {
    const locked = lockedFieldSources({
      facts: {
        colour: 'White',
        [FORM_FACTS_KEY]: ['colour'],
        [HUMAN_CONFIRMED_FACTS_KEY]: ['colour'],
      },
      extractedData: {},
    });
    expect(locked.get('colour')).toEqual({ source: 'person', value: 'White' });
  });

  it('AI vs AI: a newer AI value may update an older one', () => {
    const { patch, conflicts } = guardAiFieldPatch({
      patch: { quantity_sqft: '1200' },
      facts: { quantity_sqft: '800' },
      extractedData: {},
    });
    expect(patch).toEqual({ quantity_sqft: '1200' });
    expect(conflicts).toEqual([]);
  });

  it('whole extracted_data save: a locked key changed by the turn gets its value back', () => {
    const previous = {
      requiredSqft: '3000–5000',
      [FORM_FACTS_KEY]: ['quantity_sqft'],
      timeline: 'soon',
    };
    const { next, conflicts } = guardAiExtractedDataWrite({
      previous,
      next: {
        requiredSqft: 10000,
        timeline: 'next month',
        [FORM_FACTS_KEY]: [],
      },
      facts: {},
      now,
    });
    expect(next).toEqual({
      requiredSqft: '3000–5000',
      timeline: 'next month',
      [FORM_FACTS_KEY]: ['quantity_sqft'],
    });
    expect(conflicts.map((c) => c.key)).toEqual(['quantity_sqft']);
  });

  it('whole extracted_data save: the AI cannot delete a locked value either', () => {
    const { next, conflicts } = guardAiExtractedDataWrite({
      previous: { colour: 'Beige', [HUMAN_CONFIRMED_FACTS_KEY]: ['colour'] },
      next: {},
      facts: {},
    });
    expect(next.colour).toBe('Beige');
    expect(conflicts).toEqual([]);
  });

  it('conflicts are one per field, newest wins', () => {
    const facts = {
      [FIELD_CONFLICTS_KEY]: {
        colour: {
          key: 'colour',
          kept: { value: 'Beige', source: 'form' },
          proposed: { value: 'Red', source: 'chat', storeKey: 'colour' },
          at: 'a',
        },
      },
    };
    const merged = mergeConflicts(facts, [
      {
        key: 'colour',
        kept: { value: 'Beige', source: 'form' },
        proposed: { value: 'Grey', source: 'chat', storeKey: 'colour' },
        at: 'b',
      },
    ]);
    expect(Object.keys(merged)).toEqual(['colour']);
    expect(merged.colour.proposed.value).toBe('Grey');
    expect(getFieldConflicts({ [FIELD_CONFLICTS_KEY]: merged })).toHaveLength(
      1,
    );
  });

  it('compares values loosely', () => {
    expect(sameFieldValue('Italian marble', 'italian')).toBe(true);
    expect(sameFieldValue('3000–5000 sq.ft', '10000')).toBe(false);
    expect(sameFieldValue('Beige', 'Red')).toBe(false);
    expect(sameFieldValue(['Beige'], 'beige')).toBe(true);
  });
});
