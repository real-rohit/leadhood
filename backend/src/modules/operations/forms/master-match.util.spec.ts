import {
  matchMasterName,
  normalizeMasterName,
  parseMasterAliases,
  type MasterMatchItem,
} from './master-match.util.js';

const item = (id: string, name: string, aliases: string[] = [], active = true): MasterMatchItem => ({
  id,
  name,
  aliases,
  active,
});

const items = [
  item('1', 'Silvia', ['Silviya', 'Silvia C']),
  item('2', 'Grey Pito', ['Gray fito']),
  item('3', 'Banswara'),
  item('4', 'Banswara White'),
  item('5', 'Botticino'),
  item('6', 'Old Stone', [], false),
];

describe('master name matcher', () => {
  it('ignores case, spaces, symbols and gray/grey', () => {
    expect(normalizeMasterName(' Grey  Pito-')).toBe('greypito');
    expect(normalizeMasterName('Gray Pito')).toBe('greypito');
    expect(normalizeMasterName(null)).toBe('');
  });

  it('parses the also-called answer', () => {
    expect(parseMasterAliases('Silviya, silvia c\nSILVIYA;')).toEqual(['Silviya', 'silvia c']);
    expect(parseMasterAliases(null)).toEqual([]);
  });

  it('finds exact names, also-called names and close spellings', () => {
    expect(matchMasterName('silvia ', items)).toMatchObject({ kind: 'exact', item: { id: '1' } });
    expect(matchMasterName('GRAY FITO', items)).toMatchObject({ kind: 'alias', item: { id: '2' } });
    expect(matchMasterName('Bottochino', items)).toMatchObject({ kind: 'spelling', item: { id: '5' } });
  });

  it('keeps near names apart and short names exact', () => {
    expect(matchMasterName('Banswara', items)).toMatchObject({ kind: 'exact', item: { id: '3' } });
    expect(matchMasterName('Banswara Black', items).kind).toBe('none');
    expect(matchMasterName('Roma', [item('9', 'Rome')]).kind).toBe('none');
  });

  it('suggests the closest items when nothing matches', () => {
    const out = matchMasterName('Banswara Blu', items);
    expect(out.kind).toBe('none');
    expect(out.suggestions.map((s) => s.id)).toContain('3');
  });

  it('finds inactive items too, flagged inactive', () => {
    expect(matchMasterName('old stone', items).item?.active).toBe(false);
  });
});
