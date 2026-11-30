import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { MetaAdsDashboardService } from './meta-ads-dashboard.service.js';
import { MetaCapiService } from './meta-capi.service.js';

// Needs a local DB migrated to 0322 (META_CAPI_TEST_DATABASE_URL). Read-only: it runs the WS3
// queries for an org that does not exist, so the SQL is checked against the real tables.
const url = process.env.META_CAPI_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(30_000);

describeDb('Meta CAPI + ROAS queries (database)', () => {
  const sql = postgres(url || '', { max: 2 });
  const database = { db: drizzle(sql, { schema }) } as any;
  const org = randomUUID();
  const capi = new MetaCapiService(database, {} as any) as any;
  const dashboard = new MetaAdsDashboardService(database);

  afterAll(async () => {
    await sql.end();
  });

  it('pending rows, orders and status run on the real schema', async () => {
    expect(await capi.loadRows(org)).toEqual([]);
    expect(await capi.loadOrders(org, [randomUUID(), randomUUID()])).toEqual([]);
    expect(await capi.sendPending(org, { dryRun: true })).toMatchObject({ dryRun: true, pending: 0 });
    const status = await capi.getStatus(org);
    expect(status).toMatchObject({
      enabled: false,
      realtime: true,
      paymentEvent: 'add_payment_info',
      perEvent30Days: [],
      valueSent30Days: [],
      latency7Days: { events: 0, avgSeconds: null, medianSeconds: null, within5Minutes: 0 },
    });
  });

  it('dashboard with revenue and the ad set level runs on the real schema', async () => {
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 86400000);
    const d = await dashboard.getDashboard(org, from, to);
    expect(d.byCampaign).toEqual([]);
    expect(d.byAdset).toEqual([]);
    expect(d.byAd).toEqual([]);
    expect(d.summary.revenue).toEqual({
      currency: 'INR',
      orders: 0,
      revenue: 0,
      received: 0,
      roas: null,
      paidRoas: null,
      avgDaysToOrder: null,
      otherCurrencies: [],
    });
  });
});
