import { fieldKey, listTouched, mergeListArg, textKey, withMergedList } from './mcp-list-merge.util.js';

type Field = { key: string; label: string; description?: string };
const saved: Field[] = [
  { key: 'city', label: 'City', description: 'Where they are' },
  { key: 'team_size', label: 'Team size' },
  { key: 'budget', label: 'Budget' },
];
const byKey = fieldKey<Field>('key');

describe('MCP list merge (31 Oct 2026)', () => {
  it('sending some items adds new ones and keeps the rest', () => {
    const out = mergeListArg({ fields: [{ key: 'demo_done', label: 'Demo done' }] }, 'fields', saved, byKey);
    expect(out!.map((f) => f.key)).toEqual(['city', 'team_size', 'budget', 'demo_done']);
  });

  it('a saved key is updated in place; unsent fields of the item stay', () => {
    const out = mergeListArg({ fields: [{ key: 'city', label: 'Town' }] }, 'fields', saved, byKey)!;
    expect(out[0]).toEqual({ key: 'city', label: 'Town', description: 'Where they are' });
    expect(out).toHaveLength(3);
  });

  it('listRemove deletes by key (any case)', () => {
    const out = mergeListArg({ listRemove: { fields: ['Budget'] } }, 'fields', saved, byKey)!;
    expect(out.map((f) => f.key)).toEqual(['city', 'team_size']);
  });

  it('listReplace keeps the old behaviour, an empty list clears', () => {
    expect(mergeListArg({ fields: [{ key: 'x', label: 'X' }], listReplace: ['fields'] }, 'fields', saved, byKey)).toEqual([
      { key: 'x', label: 'X' },
    ]);
    expect(mergeListArg({ fields: [], listReplace: ['fields'] }, 'fields', saved, byKey)).toEqual([]);
  });

  it('an empty list without listReplace changes nothing', () => {
    expect(mergeListArg({ fields: [] }, 'fields', saved, byKey)).toEqual(saved);
  });

  it('untouched list → undefined (leave it)', () => {
    expect(mergeListArg({ other: 1 }, 'fields', saved, byKey)).toBeUndefined();
    expect(listTouched({ other: 1 }, 'fields')).toBe(false);
    expect(listTouched({ listRemove: { fields: ['a'] } }, 'fields')).toBe(true);
  });

  it('text lists merge without duplicates (case / spaces ignored)', () => {
    const out = mergeListArg({ words: ['Good  Morning', 'namaste'] }, 'words', ['good morning', 'jai'], textKey);
    expect(out).toEqual(['Good  Morning', 'jai', 'namaste']);
  });

  it('nested paths and multi-field keys', () => {
    const args = { hold: { reasons: [{ id: 'r2', label: 'Machine' }], other: true } };
    const merged = withMergedList(args, 'hold.reasons', [{ id: 'r1', label: 'Customer' }], fieldKey('id'));
    expect(merged).toEqual({ hold: { reasons: [{ id: 'r1', label: 'Customer' }, { id: 'r2', label: 'Machine' }], other: true } });
    expect(args.hold.reasons).toHaveLength(1); // input not mutated
    const leave = fieldKey<{ userId: string; from: string }>('userId', 'from');
    expect(leave({ userId: 'U1', from: '2026-11-01' })).toBe('u1|2026-11-01');
  });

  it('bad shapes are refused', () => {
    expect(() => mergeListArg({ fields: 'x' }, 'fields', saved, byKey)).toThrow('must be a list');
    expect(() => mergeListArg({ listRemove: ['x'] }, 'fields', saved, byKey)).toThrow('listRemove must be an object');
    expect(() => mergeListArg({ listReplace: 'fields' }, 'fields', saved, byKey)).toThrow('listReplace must be a list');
  });
});
