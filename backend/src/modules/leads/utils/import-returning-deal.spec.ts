import 'reflect-metadata';
import { LeadsService } from '../leads.service.js';
import {
  conversations,
  leadStages,
  leads,
} from '../../../core/database/schema/index.js';
import {
  pickLatestPriorDeal,
  returningDealLink,
  RETURNING_CUSTOMER_TAG,
} from './import-returning-deal.util.js';

describe('returning deal link for imported leads', () => {
  const prior = (id: string, dealSequence: number | null, updated: string, customerId: string | null = null) => ({
    id,
    dealSequence,
    updatedAt: new Date(updated),
    customerId,
  });

  it('picks the highest deal number, then the most recently updated', () => {
    const a = prior('a', 1, '2026-10-01');
    const b = prior('b', 2, '2026-09-01');
    const c = prior('c', 2, '2026-09-15');
    expect(pickLatestPriorDeal(undefined, a)).toBe(a);
    expect(pickLatestPriorDeal(a, b)).toBe(b);
    expect(pickLatestPriorDeal(b, a)).toBe(b);
    expect(pickLatestPriorDeal(b, c)).toBe(c);
    expect(pickLatestPriorDeal(prior('x', null, '2026-01-01'), prior('y', 1, '2026-02-01')).id).toBe('y');
  });

  it('opens the next deal number with the prior customer and the returning tag once', () => {
    expect(returningDealLink(prior('p', 2, '2026-10-01', 'cust'), ['imported'])).toEqual({
      previousLeadId: 'p',
      dealSequence: 3,
      customerId: 'cust',
      tags: ['imported', RETURNING_CUSTOMER_TAG],
    });
    expect(returningDealLink(prior('p', null, '2026-10-01'), [RETURNING_CUSTOMER_TAG]).tags).toEqual([
      RETURNING_CUSTOMER_TAG,
    ]);
  });
});

describe('importLeads links a re-imported won/lost customer to the earlier deal', () => {
  function setup(existing: unknown[]) {
    const service = Object.create(LeadsService.prototype) as LeadsService;
    const query = (result: unknown[]) => {
      const chain: any = { then: (resolve: any) => Promise.resolve(result).then(resolve) };
      for (const key of ['where', 'orderBy', 'limit', 'leftJoin', 'innerJoin', 'groupBy']) chain[key] = () => chain;
      return chain;
    };
    const inserted: Record<string, any>[] = [];
    const conversationUpdates: Record<string, any>[] = [];
    const tx = {
      insert: (table: unknown) => ({
        values: (values: any) => {
          const rows = Array.isArray(values) ? values : [values];
          if (table === leads) inserted.push(...rows);
          const done: any = Promise.resolve([]);
          done.returning = async () =>
            table === leads
              ? rows.map((r: any, i: number) => ({ id: `new-${i}`, value: '0.00', ...r }))
              : [];
          return done;
        },
      }),
      update: (table: unknown) => ({
        set: (values: any) => ({
          where: async () => {
            if (table === conversations) conversationUpdates.push(values);
          },
        }),
      }),
    };
    (service as any).databaseService = {
      db: {
        select: () => ({
          from: (table: unknown) =>
            query(table === leadStages ? [{ id: 'stage' }] : table === leads ? existing : []),
        }),
        transaction: async (cb: any) => cb(tx),
      },
    };
    (service as any).findOrCreateConversationForPhone = jest.fn().mockResolvedValue({ id: 'conv-1', assignedUserId: null });
    (service as any).eventBus = { dispatch: jest.fn().mockResolvedValue(undefined) };
    (service as any).realtimeGateway = { emitToOrganization: jest.fn() };
    const escalationTasks = { onSuccessorDealOpened: jest.fn().mockResolvedValue(undefined) };
    (service as any).escalationTasks = escalationTasks;
    (service as any).logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    service.getImportOrchestrationOptions = jest
      .fn()
      .mockResolvedValue({ fieldsBySegment: [], stageFields: [] });
    return { service, inserted, conversationUpdates, escalationTasks };
  }

  const closed = (id: string, kind: string, dealSequence: number, updated: string) => ({
    id,
    phone: '919876543210',
    kind,
    isOpen: false,
    dealSequence,
    updatedAt: new Date(updated),
    customerId: 'cust-1',
    conversationPhone: '919876543210',
  });

  it('sets previous lead, next deal number, customer and tag, and closes the old deal', async () => {
    const { service, inserted, conversationUpdates, escalationTasks } = setup([
      closed('won-1', 'won', 1, '2026-08-01'),
      closed('lost-2', 'lost', 2, '2026-09-01'),
    ]);
    const result = await service.importLeads('org', 'user', {
      tags: ['9 october upload'],
      rows: [{ phone: '9876543210', name: 'Back again' }, { phone: '9876500000', name: 'New person' }],
    });

    expect(result.summary).toMatchObject({ willCreate: 2, duplicate: 0 });
    const back = inserted.find((r) => r.name === 'Back again')!;
    expect(back).toMatchObject({
      previousLeadId: 'lost-2',
      dealSequence: 3,
      customerId: 'cust-1',
      isOpen: true,
    });
    expect(back.tags).toContain(RETURNING_CUSTOMER_TAG);
    const fresh = inserted.find((r) => r.name === 'New person')!;
    expect(fresh).toMatchObject({ previousLeadId: null, dealSequence: 1, customerId: null });
    expect(fresh.tags).not.toContain(RETURNING_CUSTOMER_TAG);
    expect(conversationUpdates).toContainEqual(expect.objectContaining({ customerId: 'cust-1' }));
    expect(escalationTasks.onSuccessorDealOpened).toHaveBeenCalledTimes(1);
    expect(escalationTasks.onSuccessorDealOpened).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org', previousLeadId: 'lost-2' }),
    );
  });

  it('still skips a phone that has an open lead', async () => {
    const { service, inserted, escalationTasks } = setup([
      closed('lost-1', 'lost', 1, '2026-08-01'),
      { ...closed('open-2', 'open', 2, '2026-09-01'), isOpen: true },
    ]);
    const result = await service.importLeads('org', 'user', { rows: [{ phone: '9876543210' }] });
    expect(result.summary).toMatchObject({ willCreate: 0, duplicate: 1 });
    expect(inserted).toHaveLength(0);
    expect(escalationTasks.onSuccessorDealOpened).not.toHaveBeenCalled();
  });
});
