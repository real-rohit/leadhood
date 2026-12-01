import { BadRequestException } from '@nestjs/common';
import {
  mergeClassificationCriteria,
  normalizePhoneRule,
  normalizeRequiredFields,
} from './segment-playbooks.service';

describe('normalizeRequiredFields', () => {
  it('keeps valid fields, defaults label to key, dedupes and trims enum options', () => {
    expect(
      normalizeRequiredFields([
        { key: 'city', label: ' City ', type: 'string' },
        { key: 'budget', type: 'number' },
        {
          key: 'use',
          label: 'Use',
          type: 'enum',
          enumValues: [' home ', 'project', 'home', ''],
        },
      ]),
    ).toEqual([
      { key: 'city', label: 'City', type: 'string' },
      { key: 'budget', label: 'budget', type: 'number' },
      {
        key: 'use',
        label: 'Use',
        type: 'enum',
        enumValues: ['home', 'project'],
      },
    ]);
  });

  it('rejects bad keys, duplicate keys, unknown types and empty choice fields', () => {
    expect(() =>
      normalizeRequiredFields([{ key: '1city', type: 'string' }]),
    ).toThrow(BadRequestException);
    expect(() => normalizeRequiredFields([{ key: 'a' }, { key: 'a' }])).toThrow(
      /twice/,
    );
    expect(() => normalizeRequiredFields([{ key: 'a', type: 'date' }])).toThrow(
      /unknown type/,
    );
    expect(() =>
      normalizeRequiredFields([{ key: 'a', type: 'enum', enumValues: [] }]),
    ).toThrow(/options/);
    expect(() => normalizeRequiredFields('x')).toThrow(/array/);
  });
});

describe('normalizePhoneRule', () => {
  it('null / undefined mean no rule', () => {
    expect(normalizePhoneRule(null)).toBeNull();
    expect(normalizePhoneRule(undefined)).toBeNull();
  });

  it('strips + and spaces and dedupes codes', () => {
    expect(
      normalizePhoneRule({
        type: 'not_country_code',
        countryCodes: ['+91', ' 91', '977'],
      }),
    ).toEqual({
      type: 'not_country_code',
      countryCodes: ['91', '977'],
    });
  });

  it('rejects unknown types, non-numeric codes and empty code lists', () => {
    expect(() =>
      normalizePhoneRule({ type: 'starts_with', countryCodes: ['91'] }),
    ).toThrow(/type/);
    expect(() =>
      normalizePhoneRule({ type: 'country_code_in', countryCodes: ['India'] }),
    ).toThrow(/calling code/);
    expect(() =>
      normalizePhoneRule({ type: 'country_code_in', countryCodes: ['12345'] }),
    ).toThrow(/calling code/);
    expect(() =>
      normalizePhoneRule({ type: 'country_code_in', countryCodes: [] }),
    ).toThrow(/at least one/);
  });
});

describe('mergeClassificationCriteria', () => {
  const current = {
    keySignals: ['says builder', 'bulk order'],
    exampleQuotes: ['we are builders'],
    distinguishesFrom: 'Not a retail buyer',
    labelAliases: ['Type: Builder'],
    phoneRule: { type: 'country_code_in' as const, countryCodes: ['91'] },
  };

  it('leaves untouched keys alone and keeps the phone rule', () => {
    expect(mergeClassificationCriteria(current, {})).toEqual(current);
    expect(mergeClassificationCriteria(current, { keySignals: ['contractor'] })).toEqual({
      ...current,
      keySignals: ['contractor'],
    });
  });

  it('a list REPLACES the saved list; null clears a field', () => {
    const out = mergeClassificationCriteria(current, {
      exampleQuotes: ['new quote'],
      distinguishesFrom: null,
      labelAliases: null,
    });
    expect(out.exampleQuotes).toEqual(['new quote']);
    expect(out).not.toHaveProperty('distinguishesFrom');
    expect(out).not.toHaveProperty('labelAliases');
    expect(out.keySignals).toEqual(current.keySignals);
    expect(out.phoneRule).toEqual(current.phoneRule);
  });

  it('trims, dedupes (case-insensitive), drops empties and an empty list clears the key', () => {
    const out = mergeClassificationCriteria(current, {
      labelAliases: [' Supplier ', 'supplier', '', 'Type: Vendor'],
      keySignals: ['', '  '],
    });
    expect(out.labelAliases).toEqual(['Supplier', 'Type: Vendor']);
    expect(out).not.toHaveProperty('keySignals');
  });

  it('caps list length and item/text length', () => {
    const out = mergeClassificationCriteria(null, {
      keySignals: Array.from({ length: 20 }, (_, i) => `signal ${i}`),
      exampleQuotes: ['x'.repeat(500)],
      distinguishesFrom: 'y'.repeat(1000),
    });
    expect(out.keySignals).toHaveLength(12);
    expect(out.exampleQuotes![0]).toHaveLength(200);
    expect(out.distinguishesFrom).toHaveLength(400);
  });

  it('rejects a non-list value', () => {
    expect(() => mergeClassificationCriteria(null, { keySignals: 'builder' as any })).toThrow(BadRequestException);
  });
});
