import { groupPaths, makesLoop, sortGroupIds } from './groups.util.js';

const tree = [
  { id: 'factory', parentId: null, name: 'Factory' },
  { id: 'cutting', parentId: 'factory', name: 'Cutting' },
  { id: 'blade', parentId: 'cutting', name: 'Blade' },
  { id: 'office', parentId: null, name: 'Office' },
];

describe('makesLoop', () => {
  it('allows top level and a parent from another branch', () => {
    expect(makesLoop(tree, 'cutting', null)).toBe(false);
    expect(makesLoop(tree, 'cutting', 'office')).toBe(false);
  });

  it('refuses the group itself or one of its own sub-groups as parent', () => {
    expect(makesLoop(tree, 'factory', 'factory')).toBe(true);
    expect(makesLoop(tree, 'factory', 'cutting')).toBe(true);
    expect(makesLoop(tree, 'factory', 'blade')).toBe(true);
  });

  it('stops on a loop already in the data', () => {
    const bad = [
      { id: 'a', parentId: 'b' },
      { id: 'b', parentId: 'a' },
    ];
    expect(makesLoop(bad, 'c', 'a')).toBe(true);
  });
});

describe('sortGroupIds', () => {
  const known = new Set(['factory', 'office']);
  it('keeps known ids once, in order, and reports the rest', () => {
    expect(
      sortGroupIds(['office', 'x', 'office', ' factory ', 3, ''], known),
    ).toEqual({ ids: ['office', 'factory'], unknown: ['x'] });
  });
  it('treats a non-list as empty', () => {
    expect(sortGroupIds(null, known)).toEqual({ ids: [], unknown: [] });
  });
});

describe('groupPaths', () => {
  it('names each group with its parents', () => {
    const paths = groupPaths(tree);
    expect(paths.get('blade')).toBe('Factory › Cutting › Blade');
    expect(paths.get('office')).toBe('Office');
  });
});
