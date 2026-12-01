import {
  mapLeadAggregations,
  readLeadAggregation,
} from './lead-aggregation.util.js';

describe('lead aggregation resource handling', () => {
  it('retries shared-memory exhaustion in a read-only transaction with local parallel workers disabled', async () => {
    const tx = { execute: jest.fn().mockResolvedValue(undefined) };
    const db = {
      transaction: jest.fn().mockImplementation(async (fn) => fn(tx)),
    };
    const read = jest
      .fn()
      .mockRejectedValueOnce({ cause: { code: '53100' } })
      .mockResolvedValueOnce(['restored']);
    await expect(readLeadAggregation(db as any, read)).resolves.toEqual([
      'restored',
    ]);
    expect(db.transaction).toHaveBeenCalledWith(expect.any(Function), {
      accessMode: 'read only',
    });
    expect(tx.execute).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0][0]).toBe(db);
    expect(read.mock.calls[1][0]).toBe(tx);
  });

  it('does not mask unrelated database errors or retry them', async () => {
    const error = { cause: { code: '42703' } };
    const db = { transaction: jest.fn() };
    await expect(
      readLeadAggregation(db as any, async () => {
        throw error;
      }),
    ).rejects.toBe(error);
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('bounds query concurrency to two and preserves field order', async () => {
    let active = 0;
    let peak = 0;
    const result = await mapLeadAggregations([1, 2, 3, 4, 5], async (row) => {
      active++;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active--;
      return row * 2;
    });
    expect(peak).toBe(2);
    expect(result).toEqual([2, 4, 6, 8, 10]);
  });
});
