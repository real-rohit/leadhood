import {
  cleanSelection,
  healthStatus,
  mergeById,
  missingScopes,
  missingTargets,
  normalizeActId,
  parseAdAccounts,
  parseDebugToken,
  parseNamed,
  parsePages,
  parseWabas,
  type MetaDiscovery,
} from './meta-discovery.util.js';

const NOW = new Date('2026-11-11T00:00:00Z');

describe('parseDebugToken', () => {
  it('reads a business-integration token with granular scopes', () => {
    const info = parseDebugToken(
      {
        data: {
          type: 'SYSTEM_USER',
          is_valid: true,
          expires_at: 0,
          user_id: '999',
          scopes: ['ads_read', 'pages_show_list'],
          granular_scopes: [
            { scope: 'pages_show_list', target_ids: ['11', '12'] },
            { scope: 'pages_messaging', target_ids: ['11'] },
            { scope: 'leads_retrieval', target_ids: ['13'] },
            { scope: 'ads_management', target_ids: ['555'] },
            { scope: 'ads_read', target_ids: ['act_555', '556'] },
            { scope: 'catalog_management', target_ids: ['77'] },
            { scope: 'whatsapp_business_management', target_ids: ['88'] },
            { scope: 'whatsapp_business_messaging', target_ids: ['88'] },
            { scope: 'business_management', target_ids: ['1'] },
            { scope: 'instagram_basic', target_ids: ['44'] },
            { scope: 'email' },
          ],
        },
      },
      NOW,
    );
    expect(info.valid).toBe(true);
    expect(info.type).toBe('SYSTEM_USER');
    expect(info.expiresAt).toBeNull();
    expect(info.userId).toBe('999');
    expect(info.targets).toEqual({
      pages: ['11', '12', '13'],
      adAccounts: ['act_555', 'act_556'],
      wabas: ['88'],
      catalogs: ['77'],
      businesses: ['1'],
      instagram: ['44'],
    });
    expect(info.scopes).toContain('whatsapp_business_messaging');
    expect(info.scopes).toContain('email');
    expect(info.error).toBeNull();
  });

  it('flags invalid and expired tokens', () => {
    const invalid = parseDebugToken({ data: { is_valid: false, error: { message: 'Session expired' } } }, NOW);
    expect(invalid.valid).toBe(false);
    expect(invalid.error).toBe('Session expired');
    const expired = parseDebugToken({ data: { is_valid: true, expires_at: NOW.getTime() / 1000 - 10 } }, NOW);
    expect(expired.valid).toBe(false);
    expect(parseDebugToken(null, NOW).valid).toBe(false);
  });

  it('keeps the expiry of a user token', () => {
    const exp = NOW.getTime() / 1000 + 86400 * 60;
    expect(parseDebugToken({ data: { is_valid: true, expires_at: exp } }, NOW).expiresAt).toEqual(new Date(exp * 1000));
  });
});

describe('asset parsing', () => {
  it('parsePages keeps Pages with a token and their Instagram account', () => {
    const pages = parsePages([
      {
        id: '11',
        name: 'Stone Shop',
        access_token: 'PT',
        picture: { data: { url: 'http://x/p.png' } },
        instagram_business_account: { id: '44', username: 'stoneshop' },
      },
      { id: '12', name: 'No token' },
      { id: '11', name: 'Duplicate', access_token: 'PT2' },
      { id: '13', access_token: 'PT3', instagram_business_account: { id: '45', name: 'Granite' } },
    ]);
    expect(pages).toEqual([
      { id: '11', name: 'Stone Shop', avatarUrl: 'http://x/p.png', token: 'PT', instagram: { id: '44', name: '@stoneshop' } },
      { id: '13', name: '13', avatarUrl: null, token: 'PT3', instagram: { id: '45', name: 'Granite' } },
    ]);
  });

  it('parseAdAccounts normalises ids and status', () => {
    expect(
      parseAdAccounts([
        { id: 'act_555', account_id: '555', name: 'Main', currency: 'INR', account_status: 1, business: { id: '1' } },
        { id: 'act_556', account_status: 2 },
        { account_id: '555', name: 'dup' },
        {},
      ]),
    ).toEqual([
      { id: 'act_555', name: 'Main', currency: 'INR', active: true, businessId: '1' },
      { id: 'act_556', name: 'act_556', currency: null, active: false, businessId: null },
    ]);
    expect(normalizeActId('act_9')).toBe('act_9');
    expect(normalizeActId(9)).toBe('act_9');
    expect(normalizeActId('')).toBe('');
  });

  it('parseWabas reads phone numbers from the field expansion', () => {
    expect(
      parseWabas(
        [
          {
            id: '88',
            name: 'Stone WA',
            phone_numbers: {
              data: [
                { id: 'ph1', display_phone_number: '+91 98765 43210', verified_name: 'Stone Expert' },
                { display_phone_number: 'no id' },
              ],
            },
          },
          { id: '89' },
        ],
        '1',
      ),
    ).toEqual([
      {
        id: '88',
        name: 'Stone WA',
        businessId: '1',
        phoneNumbers: [{ id: 'ph1', displayPhone: '+91 98765 43210', verifiedName: 'Stone Expert' }],
      },
      { id: '89', name: '89', businessId: '1', phoneNumbers: [] },
    ]);
  });

  it('parseNamed, mergeById and missingTargets', () => {
    const a = parseNamed([{ id: '77', name: 'Catalog' }, { id: '77' }, {}], '1');
    expect(a).toEqual([{ id: '77', name: 'Catalog', businessId: '1' }]);
    expect(mergeById(a, parseNamed([{ id: '77', name: 'Other' }, { id: '78' }]))).toEqual([
      { id: '77', name: 'Catalog', businessId: '1' },
      { id: '78', name: '78', businessId: null },
    ]);
    expect(missingTargets(['77', '79', '79', ''], a)).toEqual(['79']);
  });
});

describe('cleanSelection', () => {
  const discovery: MetaDiscovery = {
    businesses: [{ id: '1', name: 'Biz' }, { id: '2', name: 'Other' }],
    pages: parsePages([
      { id: '11', name: 'P', access_token: 'PT', instagram_business_account: { id: '44', username: 'p' } },
    ]),
    adAccounts: parseAdAccounts([{ id: 'act_555', business: { id: '2' } }]),
    wabas: parseWabas([{ id: '88', phone_numbers: { data: [{ id: 'ph1' }] } }], '1'),
    catalogs: parseNamed([{ id: '77' }]),
    datasets: parseNamed([{ id: '66' }]),
  };

  it('keeps only discovered assets', () => {
    const s = cleanSelection(discovery, {
      pages: ['11', 'evil'],
      instagram: ['44', '45'],
      adAccounts: ['555', 'act_999'],
      whatsappNumbers: [
        { wabaId: '88', phoneNumberId: 'ph1' },
        { wabaId: '88', phoneNumberId: 'ph1' },
        { wabaId: '88', phoneNumberId: 'nope' },
        { wabaId: 'x', phoneNumberId: 'ph1' },
      ],
      catalogs: ['77', '00'],
      datasets: [],
    });
    expect(s.pages.map((p) => p.id)).toEqual(['11']);
    expect(s.instagram.map((p) => p.instagram?.id)).toEqual(['44']);
    expect(s.adAccounts.map((a) => a.id)).toEqual(['act_555']);
    expect(s.whatsappNumbers.map((n) => n.number.id)).toEqual(['ph1']);
    expect(s.catalogs.map((c) => c.id)).toEqual(['77']);
    expect(s.datasets).toEqual([]);
    // No business sent: the ad account's business wins.
    expect(s.businessId).toBe('2');
  });

  it('takes a known business and ignores an unknown one', () => {
    expect(cleanSelection(discovery, { businessId: '1' }).businessId).toBe('1');
    expect(cleanSelection(discovery, { businessId: '404' }).businessId).toBe('1');
  });
});

describe('health', () => {
  it('healthStatus: invalid, expiring within 7 days, connected', () => {
    expect(healthStatus({ valid: false, expiresAt: null }, NOW)).toBe('invalid');
    expect(healthStatus({ valid: true, expiresAt: null }, NOW)).toBe('connected');
    expect(healthStatus({ valid: true, expiresAt: new Date(NOW.getTime() + 6 * 86400000) }, NOW)).toBe('expiring');
    expect(healthStatus({ valid: true, expiresAt: new Date(NOW.getTime() + 8 * 86400000) }, NOW)).toBe('connected');
  });

  it('missingScopes lists what the sign-in did not grant', () => {
    expect(missingScopes(['business_management'])).toContain('leads_retrieval');
    expect(missingScopes(['business_management'])).not.toContain('business_management');
    expect(missingScopes(['business_management'])).toEqual(
      expect.arrayContaining(['read_insights', 'instagram_shopping_tag_products']),
    );
  });
});
