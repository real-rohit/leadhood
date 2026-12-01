import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { AiPresenceService } from './ai-presence.service.js';

// Profile pages, faked: the JustDial page shows the right details, the IndiaMART one an old phone.
jest.mock('../website-check/safe-fetch.util.js', () => ({
  safeFetch: jest.fn(async (url: string) => {
    if (url.includes('justdial'))
      return {
        status: 200,
        body: '<h1>Stone Studio</h1><p>Call 98290 12345 · MI Road, Jaipur</p>',
      };
    if (url.includes('indiamart'))
      return {
        status: 200,
        body: '<h1>Stone Studio</h1><p>Call 99999 00000, Jaipur</p>',
      };
    return { status: 403, body: 'Access denied' };
  }),
}));

const url = process.env.SITES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('G12.6 listings on the sites AI answers read (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const store = new Map<string, string>();
  const redis = {
    get: (k: string) => Promise.resolve(store.get(k) ?? null),
    setIfNotExists: (k: string, v: string) =>
      Promise.resolve(store.has(k) ? false : (store.set(k, v), true)),
  };
  // G12.4 answers cited JustDial twice and a trade catalogue once.
  const visibility = {
    overview: jest.fn(async () => ({
      citedSites: [
        { name: 'justdial.com', answers: 2 },
        { name: 'stonecatalog.in', answers: 1 },
      ],
    })),
  };
  const local = { cities: jest.fn(async () => []) };
  const service = new AiPresenceService(
    { db } as any,
    redis as any,
    visibility as any,
    local as any,
  );
  const orgId = randomUUID();

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'aip-' + orgId})`;
    await client`INSERT INTO business_profiles (organization_id, company_name) VALUES (${orgId}, 'Stone Studio')`;
    await client`INSERT INTO sites (organization_id, subdomain, contact) VALUES (${orgId}, ${'aip-' + orgId.slice(0, 8)}, '{"phone":"+91 98290 12345","address":"12 MI Road, Jaipur, Rajasthan 302001"}'::jsonb)`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
  });

  it('lists the usual sites, then the ones AI cited, with the details listings should show', async () => {
    const view = await service.overview(orgId);
    expect(view.nap).toEqual({
      name: 'Stone Studio',
      phones: ['+91 98290 12345'],
      city: 'Jaipur',
    });
    expect(view.items[0]).toMatchObject({
      site: 'google',
      kind: 'standard',
      status: 'todo',
      aiCited: 0,
    });
    expect(view.items.find((i) => i.site === 'justdial')?.aiCited).toBe(2);
    expect(view.items.find((i) => i.site === 'stonecatalog.in')).toMatchObject({
      kind: 'cited',
      aiCited: 1,
    });
    expect(view.summary).toEqual({
      listed: 0,
      todo: view.items.length,
      mismatches: 0,
    });
  });

  it('saves a profile link, checks it, and flags details that do not match', async () => {
    await expect(
      service.set(orgId, 'justdial', { url: 'https://www.indiamart.com/x' }),
    ).rejects.toThrow('not on that site');
    await expect(
      service.set(orgId, 'not a site', { status: 'skip' }),
    ).rejects.toThrow('Unknown listing site');
    await service.set(orgId, 'justdial', {
      url: 'https://www.justdial.com/Jaipur/Stone-Studio',
    });
    const view = await service.set(orgId, 'indiamart', {
      url: 'https://www.indiamart.com/stone-studio',
    });
    expect(view.items.find((i) => i.site === 'justdial')).toMatchObject({
      status: 'listed',
      check: { reachable: true, name: true, phone: true, city: true },
    });
    expect(view.items.find((i) => i.site === 'indiamart')?.check).toMatchObject(
      {
        name: true,
        phone: false,
      },
    );
    expect(view.summary).toMatchObject({ listed: 2, mismatches: 1 });
    // Not needed: kept as said.
    const skipped = await service.set(orgId, 'linkedin', { status: 'skip' });
    expect(skipped.items.find((i) => i.site === 'linkedin')?.status).toBe(
      'skip',
    );
  });

  it('checks every listing again, once an hour', async () => {
    await service.set(orgId, 'stonecatalog.in', {
      url: 'https://stonecatalog.in/sellers/9',
    });
    const view = await service.checkAll(orgId);
    // A site that turns visitors away is shown as not readable, not as wrong.
    expect(
      view.items.find((i) => i.site === 'stonecatalog.in')?.check,
    ).toMatchObject({
      reachable: false,
      httpStatus: 403,
      name: null,
    });
    await expect(service.checkAll(orgId)).rejects.toThrow('last hour');
  });
});
