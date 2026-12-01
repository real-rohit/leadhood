import { WrongNumberGuardService } from './wrong-number-guard.service.js';

function makeDb(admins: Array<{ userId: string }> = [{ userId: 'owner-1' }]) {
  const updates: any[] = [];
  const db = {
    update: jest.fn(() => ({
      set: (v: any) => {
        updates.push(v);
        return { where: () => Promise.resolve() };
      },
    })),
    select: jest.fn(() => ({
      from: () => ({ where: () => Promise.resolve(admins) }),
    })),
  };
  return { db: { db } as any, updates };
}

function makeGuard(admins?: Array<{ userId: string }>) {
  const { db, updates } = makeDb(admins);
  const evolutionApi = { logoutInstance: jest.fn().mockResolvedValue({}) } as any;
  const realtime = { emitToOrganization: jest.fn() } as any;
  const notifications = { createNotification: jest.fn().mockResolvedValue({}) } as any;
  const domainEvents = { whatsappNumberDisconnected: jest.fn().mockResolvedValue(undefined) } as any;
  const guard = new WrongNumberGuardService(db, evolutionApi, realtime, notifications, domainEvents);
  return { guard, updates, evolutionApi, realtime, notifications, domainEvents };
}

const base = {
  id: 'inst-1',
  organizationId: 'org-1',
  name: 'Chotu Ji 2',
  provider: 'evolution',
  providerInstanceId: 'org_x_1',
  phoneNumber: '917339722033',
  status: 'CONNECTED',
  ownedByUserId: 'agent-1',
  metadata: {},
} as any;

describe('WrongNumberGuardService', () => {
  it('unlinks, marks DISCONNECTED and alerts owners + the number owner on a wrong phone', async () => {
    const t = makeGuard();
    const r = await t.guard.checkOpen(base, '917339822033@s.whatsapp.net');
    expect(r).toBe('blocked');
    expect(t.updates[0].status).toBe('DISCONNECTED');
    expect(t.evolutionApi.logoutInstance).toHaveBeenCalledWith('org_x_1');
    expect(t.realtime.emitToOrganization).toHaveBeenCalledWith(
      'org-1',
      'instance.status.changed',
      expect.objectContaining({
        status: 'DISCONNECTED',
        wrongNumber: expect.objectContaining({ expected: '917339722033', linked: '917339822033' }),
      }),
    );
    expect(t.domainEvents.whatsappNumberDisconnected).toHaveBeenCalled();
    const users = t.notifications.createNotification.mock.calls.map((c: any[]) => c[1]).sort();
    expect(users).toEqual(['agent-1', 'owner-1']);
  });

  it('does not alert again for the same wrong phone', async () => {
    const t = makeGuard();
    const inst = {
      ...base,
      status: 'DISCONNECTED',
      metadata: { wrongNumber: { expected: '917339722033', linked: '917339822033', at: 'x' } },
    };
    expect(await t.guard.checkOpen(inst, '917339822033')).toBe('blocked');
    expect(t.evolutionApi.logoutInstance).toHaveBeenCalled();
    expect(t.notifications.createNotification).not.toHaveBeenCalled();
    expect(t.domainEvents.whatsappNumberDisconnected).not.toHaveBeenCalled();
  });

  it('lets the right phone through and clears an old warning', async () => {
    const t = makeGuard();
    const inst = {
      ...base,
      status: 'DISCONNECTED',
      metadata: { wrongNumber: { expected: '917339722033', linked: '917339822033', at: 'x' } },
    };
    expect(await t.guard.checkOpen(inst, '+91 73397 22033')).toBe('ok');
    expect(t.updates).toHaveLength(1);
    expect(t.updates[0].status).toBeUndefined();
    expect(t.evolutionApi.logoutInstance).not.toHaveBeenCalled();
  });

  it('does nothing when the linked phone is unknown, nothing is saved, or not Evolution', async () => {
    const t = makeGuard();
    expect(await t.guard.checkOpen(base, '')).toBe('ok');
    expect(await t.guard.checkOpen({ ...base, phoneNumber: null }, '917339822033')).toBe('ok');
    expect(await t.guard.checkOpen({ ...base, provider: 'doubletick' }, '917339822033')).toBe('ok');
    expect(t.updates).toHaveLength(0);
    expect(t.evolutionApi.logoutInstance).not.toHaveBeenCalled();
  });
});
