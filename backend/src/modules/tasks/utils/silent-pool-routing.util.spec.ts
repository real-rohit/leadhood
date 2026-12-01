import { pickAgentWithCapacity, type PoolAgentLoad } from './silent-pool-routing.util';

const loads = (entries: Record<string, [number, number]>) =>
  new Map<string, PoolAgentLoad>(
    Object.entries(entries).map(([id, [open, lastAssignedAt]]) => [id, { open, lastAssignedAt }]),
  );

describe('unworked silent lead routing (§10bn)', () => {
  it('least loaded agent under the limit', () => {
    expect(pickAgentWithCapacity(['a', 'b', 'c'], loads({ a: [4, 1], b: [2, 1], c: [3, 1] }), 5)).toBe('b');
  });

  it('everyone at the limit → null (the lead waits in the queue)', () => {
    expect(pickAgentWithCapacity(['a', 'b'], loads({ a: [5, 1], b: [5, 2] }), 5)).toBeNull();
  });

  it('a new pool member with nothing yet gets the next one', () => {
    expect(pickAgentWithCapacity(['a', 'b', 'new'], loads({ a: [5, 1], b: [4, 2] }), 5)).toBe('new');
  });

  it('tie → whoever got one longest ago', () => {
    expect(pickAgentWithCapacity(['a', 'b'], loads({ a: [1, 200], b: [1, 100] }), 5)).toBe('b');
  });

  it('limit 0 = no limit', () => {
    expect(pickAgentWithCapacity(['a'], loads({ a: [50, 1] }), 0)).toBe('a');
  });

  it('empty pool → null', () => {
    expect(pickAgentWithCapacity([], new Map(), 5)).toBeNull();
  });
});
