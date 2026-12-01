/**
 * Leadhood Tenants desk: who may use it, trial extension rules, "Contact Leadhood" repeat guard,
 * and request-id checks. The database is a queue of canned results for each drizzle chain;
 * the billing, sales funnel and notification services are plain mocks.
 */
jest.mock('../billing/billing.service.js', () => ({
  BillingService: class {},
}));
jest.mock('../sales-funnel/sales-funnel.service.js', () => ({
  SalesFunnelService: class {},
}));
jest.mock('../notifications/notifications.service.js', () => ({
  NotificationsService: class {},
}));

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { TenantsService, type DeskActor } from './tenants.service.js';

const SALES_ORG = '11111111-1111-4111-8111-111111111111';
const TENANT = '22222222-2222-4222-8222-222222222222';
const REQUEST_ID = '33333333-3333-4333-8333-333333333333';

/** A drizzle query chain: every method returns the chain; awaiting it gives `result`. */
function chain(result: unknown, calls: Array<[string, unknown[]]>) {
  const proxy: any = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === 'then')
          return (res: any, rej: any) => Promise.resolve(result).then(res, rej);
        return (...args: unknown[]) => {
          calls.push([prop, args]);
          return proxy;
        };
      },
    },
  );
  return proxy;
}

function setup(opts: { salesOrg?: string | null } = {}) {
  const queue: Record<'select' | 'update' | 'insert' | 'execute', unknown[]> = {
    select: [],
    update: [],
    insert: [],
    execute: [],
  };
  const calls: Record<string, Array<[string, unknown[]]>> = {
    select: [],
    update: [],
    insert: [],
  };
  const next = (k: keyof typeof queue) =>
    queue[k].length ? queue[k].shift() : [];
  const db = {
    select: jest.fn(() => chain(next('select'), calls.select)),
    update: jest.fn(() => chain(next('update'), calls.update)),
    insert: jest.fn(() => chain(next('insert'), calls.insert)),
    execute: jest.fn(async () => next('execute')),
  };
  const funnel = {
    getSettings: jest.fn(async () => ({
      organizationId: opts.salesOrg === undefined ? SALES_ORG : opts.salesOrg,
      organizationName: 'Leadhood',
    })),
    contactRequested: jest.fn(async () => 'lead-1'),
  };
  const billing = { createCustomPlanLink: jest.fn() };
  const notifications = { createNotification: jest.fn(async () => undefined) };
  const service = new TenantsService(
    { db } as any,
    billing as any,
    funnel as any,
    notifications as any,
  );
  return { service, db, queue, calls, funnel, billing, notifications };
}

const actor = (over: Partial<DeskActor> = {}): DeskActor => ({
  userId: 'user-1',
  organizationId: SALES_ORG,
  role: 'owner',
  isSuperAdmin: false,
  ...over,
});

const flush = () => new Promise((r) => setImmediate(r));

describe('TenantsService.canUseDesk', () => {
  it('lets a super admin in from any workspace', async () => {
    const { service, funnel } = setup();
    await expect(
      service.canUseDesk(
        actor({ isSuperAdmin: true, organizationId: TENANT, role: 'agent' }),
      ),
    ).resolves.toBe(true);
    expect(funnel.getSettings).not.toHaveBeenCalled();
  });

  it('lets the owner and admins of the Leadhood (sales funnel) workspace in', async () => {
    const { service } = setup();
    await expect(service.canUseDesk(actor({ role: 'owner' }))).resolves.toBe(
      true,
    );
    await expect(service.canUseDesk(actor({ role: 'Admin' }))).resolves.toBe(
      true,
    );
  });

  it('keeps out an agent of the Leadhood workspace', async () => {
    const { service } = setup();
    await expect(service.canUseDesk(actor({ role: 'agent' }))).resolves.toBe(
      false,
    );
    await expect(service.canUseDesk(actor({ role: null }))).resolves.toBe(
      false,
    );
  });

  it('keeps out the owner of another workspace', async () => {
    const { service } = setup();
    await expect(
      service.canUseDesk(actor({ organizationId: TENANT })),
    ).resolves.toBe(false);
    await expect(
      service.canUseDesk(actor({ organizationId: null })),
    ).resolves.toBe(false);
  });

  it('keeps everyone but super admins out when no Leadhood workspace is set', async () => {
    const { service } = setup({ salesOrg: null });
    await expect(service.canUseDesk(actor())).resolves.toBe(false);
  });

  it('assertDesk throws Forbidden for someone without access', async () => {
    const { service } = setup();
    await expect(
      service.assertDesk(actor({ role: 'agent' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('TenantsService.extendTrial', () => {
  const trialSettings = (endsInMs: number) => ({
    subscription: {
      plan: 'trial',
      status: 'trial',
      trialEndsAt: new Date(Date.now() + endsInMs).toISOString(),
    },
  });

  it.each([0, -1, 91, 'abc', null])('rejects %p days', async (days) => {
    const { service, db } = setup();
    await expect(
      service.extendTrial(actor(), TENANT, days),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.update).not.toHaveBeenCalled();
  });

  it('rejects a workspace that already has an active plan', async () => {
    const { service, db, queue } = setup();
    queue.select.push([
      {
        id: TENANT,
        settings: { subscription: { plan: 'growth', status: 'active' } },
      },
    ]);
    await expect(service.extendTrial(actor(), TENANT, 7)).rejects.toThrow(
      'already has an active plan',
    );
    expect(db.update).not.toHaveBeenCalled();
  });

  it('rejects a caller without desk access before touching the workspace', async () => {
    const { service, db } = setup();
    await expect(
      service.extendTrial(actor({ role: 'agent' }), TENANT, 7),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.select).not.toHaveBeenCalled();
  });

  it('adds the days to a running trial and closes its open requests', async () => {
    const { service, db, queue, calls } = setup();
    const hour = 60 * 60 * 1000;
    queue.select.push([{ id: TENANT, settings: trialSettings(5 * hour) }]);
    const before = Date.now();
    const out = await service.extendTrial(
      actor(),
      TENANT,
      3,
      '  called them  ',
    );
    const ends = new Date(out.subscription.trialEndsAt!).getTime();
    // 5 hours left + 3 days.
    expect(ends).toBeGreaterThanOrEqual(
      before + 5 * hour + 3 * 24 * hour - 1000,
    );
    expect(ends).toBeLessThanOrEqual(
      Date.now() + 5 * hour + 3 * 24 * hour + 1000,
    );
    expect(out.subscription.status).toBe('trial');
    // One update for the settings, one closing the open requests with the trimmed note.
    expect(db.update).toHaveBeenCalledTimes(2);
    const sets = calls.update
      .filter(([m]) => m === 'set')
      .map(([, a]) => a[0] as Record<string, unknown>);
    expect(sets[1]).toMatchObject({
      status: 'done',
      note: 'called them',
      handledBy: 'user-1',
    });
  });

  it('counts from now when the trial already ended, and allows half a day', async () => {
    const { service, queue, calls } = setup();
    queue.select.push([
      { id: TENANT, settings: trialSettings(-10 * 24 * 60 * 60 * 1000) },
    ]);
    const before = Date.now();
    const out = await service.extendTrial(actor(), TENANT, 0.5);
    const ends = new Date(out.subscription.trialEndsAt!).getTime();
    expect(ends).toBeGreaterThanOrEqual(before + 12 * 60 * 60 * 1000 - 1000);
    expect(ends).toBeLessThanOrEqual(Date.now() + 12 * 60 * 60 * 1000 + 1000);
    const sets = calls.update
      .filter(([m]) => m === 'set')
      .map(([, a]) => a[0] as Record<string, unknown>);
    expect(sets[1]).toMatchObject({ note: 'Trial extended by 0.5 day(s)' });
  });

  it('allows the 90-day maximum', async () => {
    const { service, queue } = setup();
    queue.select.push([
      {
        id: TENANT,
        settings: { subscription: { plan: 'trial', status: 'expired' } },
      },
    ]);
    await expect(
      service.extendTrial(actor(), TENANT, 90),
    ).resolves.toMatchObject({ id: TENANT });
  });
});

describe('TenantsService.endTrial', () => {
  const day = 24 * 60 * 60 * 1000;

  it('rejects a caller without desk access before touching the workspace', async () => {
    const { service, db } = setup();
    await expect(
      service.endTrial(actor({ role: 'agent' }), TENANT),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.select).not.toHaveBeenCalled();
  });

  it('rejects a workspace that already has an active plan', async () => {
    const { service, db, queue } = setup();
    queue.select.push([
      {
        id: TENANT,
        settings: { subscription: { plan: 'growth', status: 'active' } },
      },
    ]);
    await expect(service.endTrial(actor(), TENANT)).rejects.toThrow(
      'already has an active plan',
    );
    expect(db.update).not.toHaveBeenCalled();
  });

  it.each(['suspended', 'pending_payment'])(
    'rejects a %s workspace',
    async (status) => {
      const { service, db, queue } = setup();
      queue.select.push([
        { id: TENANT, settings: { subscription: { plan: 'trial', status } } },
      ]);
      await expect(service.endTrial(actor(), TENANT)).rejects.toThrow(
        'not on a trial',
      );
      expect(db.update).not.toHaveBeenCalled();
    },
  );

  it('ends a running trial now, keeps the plan and closes open requests', async () => {
    const { service, db, queue, calls } = setup();
    queue.select.push([
      {
        id: TENANT,
        settings: {
          subscription: {
            plan: 'trial',
            status: 'trial',
            trialEndsAt: new Date(Date.now() + 5 * day).toISOString(),
          },
        },
      },
    ]);
    const before = Date.now();
    const out = await service.endTrial(actor(), TENANT);
    expect(out.subscription.status).toBe('expired');
    expect(out.subscription.plan).toBe('trial');
    const ends = new Date(out.subscription.trialEndsAt!).getTime();
    expect(ends).toBeGreaterThanOrEqual(before - 1000);
    expect(ends).toBeLessThanOrEqual(Date.now() + 1000);
    expect(out.subscription.daysRemaining).toBeLessThanOrEqual(0);
    expect(db.update).toHaveBeenCalledTimes(2);
    const sets = calls.update
      .filter(([m]) => m === 'set')
      .map(([, a]) => a[0] as Record<string, unknown>);
    expect(sets[1]).toMatchObject({
      status: 'done',
      note: 'Trial ended early',
      handledBy: 'user-1',
    });
  });

  it('fixes an expired workspace whose trial end was still ahead', async () => {
    const { service, queue } = setup();
    queue.select.push([
      {
        id: TENANT,
        settings: {
          subscription: {
            plan: 'trial',
            status: 'expired',
            trialEndsAt: new Date(Date.now() + 5 * day).toISOString(),
          },
        },
      },
    ]);
    const out = await service.endTrial(actor(), TENANT, 'asked to pay');
    expect(out.subscription.status).toBe('expired');
    expect(out.subscription.daysRemaining).toBeLessThanOrEqual(0);
  });
});

describe('TenantsService.raise', () => {
  it('returns the open request raised in the last 6 hours instead of making a new one', async () => {
    const { service, db, queue, funnel, notifications } = setup();
    const createdAt = new Date(Date.now() - 60 * 60 * 1000);
    queue.select.push([{ id: REQUEST_ID, createdAt, status: 'open' }]);
    const out = await service.raise(TENANT, 'user-9', 'please call');
    expect(out).toEqual({
      request: {
        id: REQUEST_ID,
        createdAt: createdAt.toISOString(),
        status: 'open',
      },
      repeated: true,
    });
    expect(funnel.contactRequested).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });

  it('makes a new request, a lead in the Leadhood workspace, and pings its owners and admins', async () => {
    const { service, queue, calls, funnel, notifications } = setup();
    const createdAt = new Date();
    queue.select.push([]); // no recent open request
    queue.execute.push([
      {
        org_name: 'Acme Stones',
        name: 'Ravi',
        email: 'ravi@example.com',
        phone: '+919800000000',
      },
    ]);
    queue.insert.push([{ id: REQUEST_ID, createdAt, status: 'open' }]);
    queue.select.push([{ userId: 'boss-1' }, { userId: 'admin-2' }]); // Leadhood team

    const out = await service.raise(
      TENANT,
      'user-9',
      `  ${'x'.repeat(1200)}  `,
    );
    expect(out).toEqual({
      request: {
        id: REQUEST_ID,
        createdAt: createdAt.toISOString(),
        status: 'open',
      },
      repeated: false,
    });
    expect(funnel.contactRequested).toHaveBeenCalledWith({
      organizationId: TENANT,
      organizationName: 'Acme Stones',
      name: 'Ravi',
      email: 'ravi@example.com',
      phone: '+919800000000',
      message: 'x'.repeat(1000),
    });
    const values = calls.insert.find(([m]) => m === 'values')![1][0] as Record<
      string,
      unknown
    >;
    expect(values).toMatchObject({
      organizationId: TENANT,
      userId: 'user-9',
      kind: 'contact',
      leadId: 'lead-1',
    });

    await flush();
    expect(notifications.createNotification).toHaveBeenCalledTimes(2);
    expect(notifications.createNotification).toHaveBeenCalledWith(
      SALES_ORG,
      'boss-1',
      'Acme Stones wants to talk to Leadhood',
      expect.stringContaining('Ravi, +919800000000: '),
      'workflow_alert',
      { link: '/dashboard/tenants', tenantRequestId: REQUEST_ID },
    );
  });

  it('uses a default message when the user wrote none', async () => {
    const { service, queue, notifications } = setup();
    queue.select.push([]);
    queue.execute.push([
      { org_name: 'Acme Stones', name: null, email: null, phone: null },
    ]);
    queue.insert.push([
      { id: REQUEST_ID, createdAt: new Date(), status: 'open' },
    ]);
    queue.select.push([{ userId: 'boss-1' }]);
    await service.raise(TENANT, 'user-9', undefined);
    await flush();
    expect(notifications.createNotification).toHaveBeenCalledWith(
      SALES_ORG,
      'boss-1',
      'Acme Stones wants to talk to Leadhood',
      'Trial or plan ended — asked Leadhood to get in touch.',
      'workflow_alert',
      expect.any(Object),
    );
  });

  it('throws Not Found for an unknown workspace', async () => {
    const { service, queue, funnel } = setup();
    queue.select.push([]);
    queue.execute.push([]);
    await expect(service.raise(TENANT, 'user-9', 'hi')).rejects.toThrow(
      'Workspace not found',
    );
    expect(funnel.contactRequested).not.toHaveBeenCalled();
  });
});

describe('TenantsService.closeRequest', () => {
  it.each(['abc', '1', `${REQUEST_ID}x`, "'; drop table x; --"])(
    'rejects the id %p',
    async (id) => {
      const { service, db } = setup();
      await expect(
        service.closeRequest(actor(), id, 'done'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(db.update).not.toHaveBeenCalled();
    },
  );

  it('closes a request by id with the note', async () => {
    const { service, queue, calls } = setup();
    queue.update.push([{ id: REQUEST_ID, status: 'done' }]);
    await expect(
      service.closeRequest(actor(), REQUEST_ID, ' sent plan '),
    ).resolves.toEqual({ id: REQUEST_ID, status: 'done' });
    const set = calls.update.find(([m]) => m === 'set')![1][0] as Record<
      string,
      unknown
    >;
    expect(set).toMatchObject({
      status: 'done',
      note: 'sent plan',
      handledBy: 'user-1',
    });
  });

  it('throws Not Found when no request has that id', async () => {
    const { service, queue } = setup();
    queue.update.push([]);
    await expect(
      service.closeRequest(actor(), REQUEST_ID, null),
    ).rejects.toThrow('Request not found');
  });

  it('refuses a caller without desk access', async () => {
    const { service } = setup();
    await expect(
      service.closeRequest(actor({ organizationId: TENANT }), REQUEST_ID, null),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
