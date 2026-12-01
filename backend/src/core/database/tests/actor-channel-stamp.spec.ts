import { stampActorChannel } from '../actor-channel-stamp.js';
import { leadActivities, leads } from '../schema/index.js';
import { runWithActorChannel } from '../../../shared/utils/actor-context.js';

function fakeDb() {
  const written: Array<{ table: unknown; rows: unknown }> = [];
  const make = (): any => ({
    insert: (table: unknown) => ({
      values(rows: unknown) {
        written.push({ table, rows });
        return { returning: async () => [] };
      },
    }),
    transaction: async (fn: (tx: any) => unknown) => fn(make()),
  });
  return { db: stampActorChannel(make()), written };
}

describe('stampActorChannel', () => {
  const mcp = { via: 'mcp', client: 'Claude' };

  it('stamps lead activities written inside an MCP call, also in transactions and batches', async () => {
    const { db, written } = fakeDb();
    await runWithActorChannel(mcp, async () => {
      await db.insert(leadActivities).values({ type: 'assignment' });
      await db.transaction(async (tx: any) => {
        await tx.insert(leadActivities).values([{ type: 'a' }, { type: 'b' }]);
      });
    });
    expect(written[0].rows).toMatchObject({ via: 'mcp', viaClient: 'Claude' });
    expect(written[1].rows).toEqual([
      { type: 'a', via: 'mcp', viaClient: 'Claude' },
      { type: 'b', via: 'mcp', viaClient: 'Claude' },
    ]);
  });

  it('leaves app writes, other tables and explicit values alone', async () => {
    const { db, written } = fakeDb();
    await db.insert(leadActivities).values({ type: 'app' });
    await runWithActorChannel(mcp, async () => {
      await db.insert(leads).values({ name: 'x' });
      await db.insert(leadActivities).values({ type: 'x', via: 'app' });
    });
    expect(written[0].rows).toEqual({ type: 'app' });
    expect(written[1].rows).toEqual({ name: 'x' });
    expect(written[2].rows).toEqual({ type: 'x', via: 'app' });
  });
});
