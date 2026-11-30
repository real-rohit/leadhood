import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { MetaBusinessConnectionService } from './meta-business-connection.service.js';
import { decryptToken } from './social-crypto.util.js';

const page = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  access_token: `PT-${id}`,
  ...extra,
});

/** Graph answers by URL path (after the version). Unknown paths answer like a refused call. */
function graph(overrides: Record<string, unknown> = {}) {
  const answers: Record<string, unknown> = {
    '/oauth/access_token': { access_token: 'BIZ-TOKEN' },
    '/debug_token': {
      data: {
        type: 'SYSTEM_USER',
        is_valid: true,
        expires_at: 0,
        user_id: 'su1',
        granular_scopes: [
          { scope: 'business_management', target_ids: ['b1'] },
          { scope: 'pages_messaging', target_ids: ['p1', 'p2'] },
          { scope: 'leads_retrieval', target_ids: ['p1'] },
          { scope: 'ads_management', target_ids: ['555'] },
          { scope: 'whatsapp_business_management', target_ids: ['w1'] },
          { scope: 'catalog_management', target_ids: ['c1'] },
        ],
      },
    },
    '/me': { id: 'su1', name: 'Leadhood System User' },
    '/me/businesses': { data: [] },
    '/me/accounts': { data: [page('p1', 'Stone Shop', { instagram_business_account: { id: 'ig1', username: 'stone' } })] },
    '/me/adaccounts': { data: [] },
    // Granted on the token but not listed anywhere: read one by one.
    '/b1': { id: 'b1', name: 'Stone Expert' },
    '/p2': page('p2', 'Second Page'),
    '/act_555': { id: 'act_555', account_id: '555', name: 'Main ads', currency: 'INR', account_status: 1 },
    '/b1/owned_whatsapp_business_accounts': {
      data: [{ id: 'w1', name: 'Stone WA', phone_numbers: { data: [{ id: 'ph1', display_phone_number: '+91 90000 00001', verified_name: 'Stone' }] } }],
    },
    '/b1/owned_product_catalogs': { data: [{ id: 'c1', name: 'Products' }] },
    '/b1/adspixels': { data: [{ id: 'd1', name: 'Website pixel' }] },
    '/act_555/adspixels': { data: [{ id: 'd1', name: 'Website pixel' }, { id: 'd2', name: 'CRM dataset' }] },
    ...overrides,
  };
  const calls: string[] = [];
  const get = jest.fn((url: string) => {
    const path = url.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+/, '');
    calls.push(path);
    return path in answers
      ? of({ data: answers[path] })
      : throwError(() => ({ response: { data: { error: { message: `(#100) no ${path}` } } } }));
  });
  return { http: { get, post: jest.fn(() => of({ data: { success: true } })) }, calls };
}

function setup(overrides: Record<string, unknown> = {}) {
  const store = new Map<string, string>();
  const redis = {
    set: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    del: jest.fn(async () => 1),
    setIfNotExists: jest.fn(async () => true),
  };
  // Every read answers "nothing saved yet".
  const chain: any = {
    from: () => chain,
    where: () => chain,
    limit: async () => [],
    then: (resolve: (v: unknown[]) => unknown) => resolve([]),
  };
  const database = { db: { select: () => chain } };
  const { http, calls } = graph(overrides);
  const service = new MetaBusinessConnectionService(
    database as never,
    redis as never,
    http as never,
    { createOrUpdateInstance: jest.fn(async () => []) } as never,
    { createOrUpdateInstance: jest.fn(async () => []) } as never,
    { createNotification: jest.fn(async () => undefined) } as never,
    { forget: jest.fn() } as never,
    undefined,
  );
  return { service, store, http, calls };
}

describe('MetaBusinessConnectionService.discover', () => {
  beforeEach(() => {
    process.env.META_APP_ID = 'app1';
    process.env.META_APP_SECRET = 'secret1';
    process.env.META_UNIFIED_CONFIG_ID = 'cfg1';
  });

  it('only lets the owner or an admin connect', async () => {
    const { service } = setup();
    await expect(service.discover('org', { userId: 'u', role: 'agent' }, { code: 'c' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('finds every granted asset, also ones only named on the token, and returns no token', async () => {
    const { service, store, calls } = setup();
    const res = await service.discover('org', { userId: 'u', role: 'owner' }, { code: 'c' });

    expect(res.tokenType).toBe('business_integration');
    expect(res.expiresAt).toBeNull();
    expect(res.signedInAs).toBe('Leadhood System User');
    expect(res.businesses).toEqual([{ id: 'b1', name: 'Stone Expert' }]);
    expect(res.pages.map((p) => [p.id, p.name, p.instagram?.id ?? null])).toEqual([
      ['p1', 'Stone Shop', 'ig1'],
      ['p2', 'Second Page', null],
    ]);
    expect(res.adAccounts).toEqual([
      { id: 'act_555', name: 'Main ads', currency: 'INR', active: true, businessId: null, selected: false },
    ]);
    expect(res.whatsappAccounts).toEqual([
      {
        id: 'w1',
        name: 'Stone WA',
        phoneNumbers: [
          { id: 'ph1', displayPhone: '+91 90000 00001', verifiedName: 'Stone', connected: false, justCreated: false },
        ],
      },
    ]);
    expect(res.catalogs.map((c) => c.id)).toEqual(['c1']);
    expect(res.datasets.map((d) => d.id)).toEqual(['d1', 'd2']);
    // Permissions the sign-in did not grant are listed for the warning.
    expect(res.missingScopes).toEqual(
      expect.arrayContaining(['pages_show_list', 'ads_read', 'instagram_manage_messages']),
    );
    expect(res.missingScopes).not.toContain('leads_retrieval');

    // A business token is not exchanged again, and no token reaches the browser.
    expect(calls.filter((c) => c === '/oauth/access_token')).toHaveLength(1);
    expect(JSON.stringify(res)).not.toMatch(/BIZ-TOKEN|PT-p1/);
    const saved = [...store.values()][0];
    expect(saved).not.toContain('BIZ-TOKEN');
    expect(decryptToken(saved)).toContain('BIZ-TOKEN');
    expect(decryptToken(saved)).toContain('PT-p2');
  });

  it('with no business or catalog targets, still finds catalogs and the business via ad accounts', async () => {
    const { service } = setup({
      '/debug_token': {
        data: {
          type: 'SYSTEM_USER', is_valid: true, expires_at: 0, user_id: 'su1',
          granular_scopes: [{ scope: 'business_management' }, { scope: 'catalog_management' }, { scope: 'ads_read' }],
        },
      },
      '/me/adaccounts': {
        data: [{ id: 'act_9', account_id: '9', name: 'Ads', currency: 'INR', account_status: 1, business: { id: 'b9', name: 'Shree Ram Stones' } }],
      },
      '/me/assigned_product_catalogs': { data: [{ id: 'c7', name: 'Shared catalog' }] },
      '/b9/owned_product_catalogs': { data: [{ id: 'c8', name: 'Owned catalog' }] },
    });
    const res = await service.discover('org', { userId: 'u', role: 'owner' }, { code: 'c' });
    expect(res.businesses).toEqual([{ id: 'b9', name: 'Shree Ram Stones' }]);
    expect(res.catalogs.map((c) => c.id).sort()).toEqual(['c7', 'c8']);
  });

  it('adds the number the same popup created through WhatsApp Embedded Signup', async () => {
    const { service } = setup({
      '/w2': { id: 'w2', name: 'New WA', phone_numbers: { data: [{ id: 'ph9', display_phone_number: '+91 90000 00009' }] } },
    });
    const res = await service.discover(
      'org',
      { userId: 'u', role: 'owner' },
      { code: 'c', whatsappSignup: { wabaId: 'w2', phoneNumberId: 'ph9' } },
    );
    // Non-numeric ids are ignored (they never came from Meta).
    expect(res.whatsappAccounts.map((w) => w.id)).toEqual(['w1']);
    const ok = await setup({
      '/222': { id: '222', name: 'New WA', phone_numbers: { data: [{ id: '999', display_phone_number: '+91 90000 00009' }] } },
    }).service.discover(
      'org',
      { userId: 'u', role: 'owner' },
      { code: 'c', whatsappSignup: { wabaId: '222', phoneNumberId: '999', businessId: '1' } },
    );
    expect(ok.whatsappAccounts.map((w) => w.id)).toEqual(['222', 'w1']);
    expect(ok.whatsappAccounts[0].phoneNumbers[0]).toMatchObject({ id: '999', justCreated: true });
  });

  it('refuses a sign-in Meta says is not valid', async () => {
    const { service } = setup({ '/debug_token': { data: { is_valid: false, error: { message: 'Token revoked' } } } });
    await expect(service.discover('org', { userId: 'u', role: 'owner' }, { code: 'c' })).rejects.toThrow('Token revoked');
    await expect(setup().service.discover('org', { userId: 'u', role: 'owner' }, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('save refuses an expired or foreign session', async () => {
    const { service } = setup();
    const { sessionId } = await service.discover('org', { userId: 'u', role: 'owner' }, { code: 'c' });
    await expect(service.save('other-org', { userId: 'u', role: 'owner' }, sessionId, {})).rejects.toThrow(
      'sign-in has expired',
    );
    await expect(service.save('org', { userId: 'u', role: 'owner' }, 'missing', {})).rejects.toThrow(
      'sign-in has expired',
    );
  });
});
