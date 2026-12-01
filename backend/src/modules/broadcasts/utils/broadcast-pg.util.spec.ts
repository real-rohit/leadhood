import {
  isMissingBroadcastsRelation,
  isPgUndefinedTable,
} from './broadcast-pg.util.js';

describe('broadcast pg errors', () => {
  it('detects undefined_table', () => {
    expect(isPgUndefinedTable({ code: '42P01' })).toBe(true);
    expect(
      isPgUndefinedTable({
        cause: { code: '42P01', message: 'relation "broadcasts" does not exist' },
      }),
    ).toBe(true);
    expect(isPgUndefinedTable({ code: '23505' })).toBe(false);
  });

  it('only flags broadcast relations', () => {
    expect(
      isMissingBroadcastsRelation({
        code: '42P01',
        message: 'relation "broadcasts" does not exist',
      }),
    ).toBe(true);
    expect(
      isMissingBroadcastsRelation({
        code: '42P01',
        message: 'relation "broadcast_recipients" does not exist',
      }),
    ).toBe(true);
    expect(
      isMissingBroadcastsRelation({
        code: '42P01',
        message: 'relation "leads" does not exist',
      }),
    ).toBe(false);
  });
});
