import { SALES_DEFAULTS, type SalesSettings } from '../contracts.js';
import { SaleWonNoticeService } from './sale-won-notice.service.js';
import {
  WON_NOTICE_WINDOW_MS,
  amountText,
  buildWonNotice,
  sourceText,
  type WonNoticeItem,
} from './won-notice.util.js';

/** In-memory stand-in for the few Redis calls the service makes. */
function fakeRedis() {
  const kv = new Map<string, string>();
  const lists = new Map<string, string[]>();
  const sets = new Map<string, Set<string>>();
  const client = {
    rpush: async (key: string, v: string) => {
      const l = lists.get(key) ?? [];
      l.push(v);
      lists.set(key, l);
      return l.length;
    },
    expire: async () => 1,
    sadd: async (key: string, v: string) => {
      const s = sets.get(key) ?? new Set<string>();
      s.add(v);
      sets.set(key, s);
      return 1;
    },
    srem: async (key: string, v: string) => (sets.get(key)?.delete(v) ? 1 : 0),
    smembers: async (key: string) => [...(sets.get(key) ?? [])],
    llen: async (key: string) => (lists.get(key) ?? []).length,
    multi() {
      const ops: Array<() => unknown> = [];
      const m = {
        lrange: (key: string) => (ops.push(() => [...(lists.get(key) ?? [])]), m),
        del: (key: string) => (ops.push(() => (lists.delete(key) || kv.delete(key) ? 1 : 0)), m),
        srem: (key: string, v: string) => (ops.push(() => (sets.get(key)?.delete(v) ? 1 : 0)), m),
        exec: async () => ops.map((op) => [null, op()]),
      };
      return m;
    },
  };
  return {
    kv,
    lists,
    getClient: () => client,
    setIfNotExists: async (key: string, v: string) => {
      if (kv.has(key)) return false;
      kv.set(key, v);
      return true;
    },
    get: async (key: string) => kv.get(key) ?? null,
    del: async (key: string) => (kv.delete(key) ? 1 : 0),
  };
}

const ORG_A = '00000000-0000-4000-8000-00000000000a';
const ORG_B = '00000000-0000-4000-8000-00000000000b';

function item(over: Partial<WonNoticeItem> = {}): WonNoticeItem {
  return {
    saleId: 's1',
    leadId: 'l1',
    mode: 'won',
    leadName: 'Sharma Interiors',
    value: 120000,
    currency: 'INR',
    valueStanding: 'exact',
    products: ['Classic Sofa'],
    soldBy: 'Amit',
    source: 'proforma',
    sourceLabel: 'PI-12',
    ...over,
  };
}

function setup(opts: { settings?: Partial<SalesSettings>; notifier?: boolean } = {}) {
  process.env.DISABLE_BACKGROUND_WORKERS = 'true';
  const redis = fakeRedis();
  const settingsByOrg = new Map<string, SalesSettings & { moduleOn: boolean }>();
  const settings = {
    get: jest.fn(async (org: string) =>
      settingsByOrg.get(org) ?? { ...SALES_DEFAULTS, ...opts.settings, moduleOn: true },
    ),
  };
  const notifications = { createNotification: jest.fn(async () => ({})) };
  const outbound = { add: jest.fn(async () => ({})) };
  const db = {
    execute: jest.fn(async () =>
      opts.notifier === false
        ? []
        : [{ provider_instance_id: 'inst', provider: 'evolution', metadata: {} }],
    ),
  };
  const svc = new SaleWonNoticeService(
    { db } as any,
    redis as any,
    settings as any,
    notifications as any,
    outbound as any,
  );
  // Data comes from the DB in real life; here each org has its own sales.
  const salesByOrg: Record<string, Record<string, WonNoticeItem>> = {
    [ORG_A]: {
      s1: item(),
      s2: item({ saleId: 's2', leadId: 'l2', leadName: 'Gupta Clinic', value: null, valueStanding: 'missing', source: 'form_entry', products: [] }),
      s3: item({ saleId: 's3', leadId: 'l3', mode: 'proposed', leadName: 'Rao Studio', source: 'manual', via: 'mark_as_customer' }),
    },
    [ORG_B]: { s9: item({ saleId: 's9', leadId: 'l9', leadName: 'Other Workspace Lead' }) },
  };
  const load = jest
    .spyOn(svc, 'loadItems')
    .mockImplementation(async (org, pending) =>
      pending.flatMap((p) => {
        const x = salesByOrg[org]?.[p.saleId];
        return x ? [{ ...x, mode: p.mode }] : [];
      }),
    );
  const recips = jest.spyOn(svc, 'recipients').mockImplementation(async (org, s) =>
    org === ORG_A
      ? [
          { userId: 'owner-a', phone: '919800000001' },
          ...(s.wonNoticeTo === 'owner_admins' ? [{ userId: 'admin-a', phone: null }] : []),
        ]
      : [{ userId: 'owner-b', phone: '919800000009' }],
  );
  return { svc, redis, settings, settingsByOrg, notifications, outbound, load, recips };
}

describe('won notice text (pure)', () => {
  it('one auto-Won sale: lead, amount, product, seller, source, lead link, undo hint', () => {
    const m = buildWonNotice([item()], 'https://app.example.com/')!;
    expect(m.title).toBe('Sale marked Won: Sharma Interiors');
    expect(m.text).toContain('Lead: Sharma Interiors');
    expect(m.text).toContain('Amount: ₹1,20,000');
    expect(m.text).toContain('Product: Classic Sofa');
    expect(m.text).toContain('Sold by: Amit');
    expect(m.text).toContain('From: proforma PI-12');
    expect(m.text).toContain('https://app.example.com/dashboard/leads/l1');
    expect(m.text).toContain('move it back');
    expect(m.path).toBe('/dashboard/leads/l1');
  });

  it('a proposed Won links to the sale with Confirm / Dismiss', () => {
    const m = buildWonNotice([item({ mode: 'proposed' })], 'https://x.test')!;
    expect(m.title).toBe('Confirm Won: Sharma Interiors');
    expect(m.text).toContain('Confirm or dismiss: https://x.test/dashboard/sales?open=s1');
    expect(m.text).not.toContain('move it back');
  });

  it('amount missing / estimated, and every source in words', () => {
    expect(amountText({ value: null, currency: 'INR', valueStanding: 'missing' })).toBe('amount missing');
    expect(amountText({ value: 40000, currency: 'INR', valueStanding: 'estimated' })).toBe('about ₹40,000 (estimated)');
    expect(sourceText({ source: 'form_entry' })).toBe('form / group entry');
    expect(sourceText({ source: 'manual', via: 'mark_as_customer' })).toBe('mark as customer');
    expect(sourceText({ source: 'trade_deal', sourceLabel: 'TD-3' })).toBe('trade deal TD-3');
  });

  it('a non-stone business reads the same (no trade words added)', () => {
    const m = buildWonNotice(
      [item({ leadName: 'Bright Smiles Dental', products: ['Teeth whitening'], currency: 'USD', value: 300, source: 'manual' })],
      'https://x.test',
    )!;
    expect(m.text).toContain('Product: Teeth whitening');
    expect(m.text).toMatch(/\$300/);
    expect(m.text).toContain('From: added by hand');
    expect(m.text.toLowerCase()).not.toMatch(/marble|granite|stone|slab|block|lot/);
  });

  it('several sales: one message with a line each', () => {
    const many = Array.from({ length: 11 }, (_, n) => item({ saleId: `s${n}`, leadName: `Lead ${n}` }));
    const m = buildWonNotice(many, 'https://x.test')!;
    expect(m.title).toBe('11 sales marked leads Won');
    expect(m.text).toContain('1. Lead 0');
    expect(m.text).toContain('+3 more');
  });
});

describe('SaleWonNoticeService', () => {
  afterAll(() => {
    delete process.env.DISABLE_BACKGROUND_WORKERS;
  });

  it('auto-Won: bell + one WhatsApp to the owner after the window', async () => {
    const t = setup();
    expect(await t.svc.enqueue({ organizationId: ORG_A, saleId: 's1', leadId: 'l1', mode: 'won' })).toBe('queued');
    expect(t.notifications.createNotification).not.toHaveBeenCalled();
    const out = await t.svc.flush(ORG_A);
    expect(out).toEqual({ sales: 1, notified: 1, whatsapp: 1 });
    const [org, user, title, , type, meta] = (t.notifications.createNotification.mock.calls[0] as any[]);
    expect([org, user, title, type]).toEqual([ORG_A, 'owner-a', 'Sale marked Won: Sharma Interiors', 'workflow_alert']);
    expect(meta).toMatchObject({ event: 'sales.won_notice', leadId: 'l1', saleId: 's1' });
    expect(t.outbound.add).toHaveBeenCalledWith(
      'send-message',
      expect.objectContaining({ isAgentNotification: true, to: '919800000001', organizationId: ORG_A }),
    );
  });

  it('proposed Won is told too', async () => {
    const t = setup();
    await t.svc.enqueue({ organizationId: ORG_A, saleId: 's3', leadId: 'l3', mode: 'proposed' });
    await t.svc.flush(ORG_A);
    expect((t.notifications.createNotification.mock.calls[0] as any[])[2]).toBe('Confirm Won: Rao Studio');
  });

  it('groups sales within 10 minutes into one message, and tells each sale once', async () => {
    const t = setup();
    const now = Date.now();
    await t.svc.enqueue({ organizationId: ORG_A, saleId: 's1', leadId: 'l1', mode: 'won' }, now);
    await t.svc.enqueue({ organizationId: ORG_A, saleId: 's2', leadId: 'l2', mode: 'won' }, now + 60_000);
    expect(await t.svc.enqueue({ organizationId: ORG_A, saleId: 's1', leadId: 'l1', mode: 'won' }, now + 90_000)).toBe('duplicate');
    // The sweep waits for the window to end.
    await t.svc.sweep(now + WON_NOTICE_WINDOW_MS - 1000);
    expect(t.notifications.createNotification).not.toHaveBeenCalled();
    await t.svc.sweep(now + WON_NOTICE_WINDOW_MS + 1000);
    expect(t.notifications.createNotification).toHaveBeenCalledTimes(1);
    expect(t.outbound.add).toHaveBeenCalledTimes(1);
    const text = (t.outbound.add.mock.calls[0] as any[])[1].text as string;
    expect(text).toContain('2 sales marked leads Won');
    expect(text).toContain('Gupta Clinic: amount missing');
    // Nothing is sent twice.
    await t.svc.sweep(now + 2 * WON_NOTICE_WINDOW_MS);
    expect(await t.svc.flush(ORG_A)).toEqual({ sales: 0, notified: 0, whatsapp: 0 });
    expect(t.outbound.add).toHaveBeenCalledTimes(1);
  });

  it('setting off = nothing queued or sent', async () => {
    const t = setup({ settings: { wonNoticeOn: false } });
    expect(await t.svc.enqueue({ organizationId: ORG_A, saleId: 's1', leadId: 'l1', mode: 'won' })).toBe('off');
    await t.svc.flush(ORG_A);
    expect(t.notifications.createNotification).not.toHaveBeenCalled();
    expect(t.outbound.add).not.toHaveBeenCalled();
  });

  it('in-app only, owner + admins, no notifier = no WhatsApp', async () => {
    const t = setup({ settings: { wonNoticeChannel: 'inapp', wonNoticeTo: 'owner_admins' } });
    await t.svc.enqueue({ organizationId: ORG_A, saleId: 's1', leadId: 'l1', mode: 'won' });
    expect((await t.svc.flush(ORG_A)).notified).toBe(2);
    expect(t.outbound.add).not.toHaveBeenCalled();
    const t2 = setup({ notifier: false });
    await t2.svc.enqueue({ organizationId: ORG_A, saleId: 's1', leadId: 'l1', mode: 'won' });
    expect(await t2.svc.flush(ORG_A)).toEqual({ sales: 1, notified: 1, whatsapp: 0 });
  });

  it('tenant isolation: each workspace hears only its own sales', async () => {
    const t = setup();
    await t.svc.enqueue({ organizationId: ORG_A, saleId: 's1', leadId: 'l1', mode: 'won' });
    await t.svc.enqueue({ organizationId: ORG_B, saleId: 's9', leadId: 'l9', mode: 'won' });
    await t.svc.flush(ORG_A);
    expect(t.load).toHaveBeenCalledWith(ORG_A, [expect.objectContaining({ saleId: 's1' })]);
    const callsA = t.notifications.createNotification.mock.calls as any[];
    expect(callsA).toHaveLength(1);
    expect(callsA[0][0]).toBe(ORG_A);
    expect(callsA[0][3]).not.toContain('Other Workspace Lead');
    await t.svc.flush(ORG_B);
    const callB = (t.notifications.createNotification.mock.calls as any[])[1];
    expect([callB[0], callB[1]]).toEqual([ORG_B, 'owner-b']);
    expect(callB[3]).toContain('Other Workspace Lead');
  });
});
