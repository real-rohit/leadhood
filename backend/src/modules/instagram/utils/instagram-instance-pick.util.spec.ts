import {
  filterInstagramInstances,
  orderInstagramInstances,
  pickInstagramInstance,
} from './instagram-instance-pick.util.js';

const rows = [
  { id: 'i-new', instagramAccountId: '222', pageId: 'p2', isDefault: false, createdAt: new Date('2026-11-01') },
  { id: 'i-old', instagramAccountId: '111', pageId: 'p1', isDefault: false, createdAt: new Date('2026-01-01') },
  { id: 'i-def', instagramAccountId: '333', pageId: null, isDefault: true, createdAt: new Date('2026-06-01'), metadata: { igUserId: '999' } },
];

describe('instagram instance pick', () => {
  it('orders the default account first, then the oldest', () => {
    expect(orderInstagramInstances(rows).map((r) => r.id)).toEqual(['i-def', 'i-old', 'i-new']);
  });

  it('picks the named account by instance id, account id, Page id or IG user id', () => {
    expect(pickInstagramInstance(rows, { instanceId: 'i-new' })?.id).toBe('i-new');
    expect(pickInstagramInstance(rows, { instagramAccountId: '111' })?.id).toBe('i-old');
    expect(pickInstagramInstance(rows, { instagramAccountId: 'p2' })?.id).toBe('i-new');
    expect(pickInstagramInstance(rows, { instagramAccountId: '999' })?.id).toBe('i-def');
  });

  it('never answers with another account when the named one is missing', () => {
    expect(pickInstagramInstance(rows, { instanceId: 'gone' })).toBeNull();
    expect(pickInstagramInstance(rows, { instagramAccountId: '000' })).toBeNull();
    expect(filterInstagramInstances(rows, { instagramAccountId: '000' })).toEqual([]);
    // The instance id decides when both are given.
    expect(pickInstagramInstance(rows, { instanceId: 'gone', instagramAccountId: '111' })).toBeNull();
  });

  it('falls back to the default (else first) account only when nothing is named', () => {
    expect(pickInstagramInstance(rows)?.id).toBe('i-def');
    expect(pickInstagramInstance(rows, { instanceId: ' ', instagramAccountId: null })?.id).toBe('i-def');
    expect(pickInstagramInstance(rows.filter((r) => !r.isDefault))?.id).toBe('i-old');
    expect(pickInstagramInstance([])).toBeNull();
    expect(filterInstagramInstances(rows).map((r) => r.id)).toEqual(['i-def', 'i-old', 'i-new']);
    expect(filterInstagramInstances(rows, { instanceId: 'i-old' }).map((r) => r.id)).toEqual(['i-old']);
  });
});
