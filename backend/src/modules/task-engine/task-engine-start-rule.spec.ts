import { TaskEngineService } from './task-engine.service.js';

/** Chain start rule (startFromFormIds): who may start an item of the chain. */
type MayStart = (
  exec: unknown,
  orgId: string,
  template: { startFromFormIds?: string[] },
  entry: { id: string },
  parentFormId: string | null,
) => Promise<boolean>;

const mayStart = (TaskEngineService.prototype as unknown as { mayStartFrom: MayStart })
  .mayStartFrom;

const ARRIVAL = 'arrival-form';
const SLAB = 'slab-form';

function execReturning(rows: { id: string }[]) {
  const calls = { queried: 0 };
  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    limit: async () => {
      calls.queried += 1;
      return rows;
    },
  };
  return { exec: chain, calls };
}

describe('Chain start rule (startFromFormIds)', () => {
  it('no forms named: every start-form entry starts an item, no lookup', async () => {
    const { exec, calls } = execReturning([]);
    await expect(mayStart(exec, 'o', { startFromFormIds: [] }, { id: 'b1' }, null)).resolves.toBe(true);
    await expect(mayStart(exec, 'o', {}, { id: 'b1' }, SLAB)).resolves.toBe(true);
    expect(calls.queried).toBe(0);
  });

  it('a block row filled inside the arrival form starts an item', async () => {
    const { exec, calls } = execReturning([]);
    await expect(
      mayStart(exec, 'o', { startFromFormIds: [ARRIVAL] }, { id: 'b1' }, ARRIVAL),
    ).resolves.toBe(true);
    expect(calls.queried).toBe(0);
  });

  it('a "+ new" block from the Slab Lot form does not start an item', async () => {
    const { exec } = execReturning([]);
    await expect(
      mayStart(exec, 'o', { startFromFormIds: [ARRIVAL] }, { id: 'b1' }, SLAB),
    ).resolves.toBe(false);
  });

  it('a block entered on its own starts an item only if an arrival entry holds it', async () => {
    const none = execReturning([]);
    await expect(
      mayStart(none.exec, 'o', { startFromFormIds: [ARRIVAL] }, { id: 'b1' }, null),
    ).resolves.toBe(false);
    const held = execReturning([{ id: 'arrival-entry' }]);
    await expect(
      mayStart(held.exec, 'o', { startFromFormIds: [ARRIVAL] }, { id: 'b1' }, null),
    ).resolves.toBe(true);
  });
});
