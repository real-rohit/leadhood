import {
  NO_GROUP_KEY,
  lateBucketHours,
  parseGroupId,
  parseItemQuery,
  parseLateBucket,
  parsePage,
  parseWorkGroupBy,
  parseWorkSort,
} from './work-view.util.js';

describe('work view parsing', () => {
  it('keeps only known group-bys, sorts and late buckets', () => {
    expect(parseWorkGroupBy('Step')).toBe('step');
    expect(parseWorkGroupBy('colour')).toBeNull();
    expect(parseWorkSort('late')).toBe('late');
    expect(parseWorkSort('; drop table')).toBeNull();
    expect(parseLateBucket('d3')).toBe('d3');
    expect(parseLateBucket('')).toBeNull();
  });

  it('takes a uuid or the no-group key as a group id, nothing else', () => {
    const id = '3f2b8c1e-7a4d-4e9b-9c1a-5d6e7f8a9b0c';
    expect(parseGroupId(id)).toBe(id);
    expect(parseGroupId(NO_GROUP_KEY)).toBe(NO_GROUP_KEY);
    expect(parseGroupId('all')).toBeNull();
    expect(parseGroupId("x' OR 1=1")).toBeNull();
  });

  it('makes item search text safe for LIKE', () => {
    expect(parseItemQuery('  7/2270 ')).toBe('7/2270');
    expect(parseItemQuery('50%_a')).toBe('50\\%\\_a');
    expect(parseItemQuery('   ')).toBeNull();
    expect(parseItemQuery('x'.repeat(200))).toHaveLength(80);
  });

  it('bounds the page', () => {
    expect(parsePage(undefined, undefined)).toEqual({ limit: 200, offset: 0 });
    expect(parsePage('5', '10')).toEqual({ limit: 5, offset: 10 });
    expect(parsePage('9999', '-3')).toEqual({ limit: 200, offset: 0 });
  });

  it('gives the hour range of a late bucket', () => {
    expect(lateBucketHours('d1')).toEqual({ minHours: 0, maxHours: 24 });
    expect(lateBucketHours('old')).toEqual({ minHours: 168, maxHours: null });
    expect(lateBucketHours('none')).toBeNull();
  });
});
