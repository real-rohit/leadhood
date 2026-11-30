import { encryptToken } from '../social/accounts/social-crypto.util.js';
import { mergeAssetPatch } from './meta-connection.store.js';
import {
  EMPTY_META_ASSETS,
  MetaTokenService,
  readPageTokens,
  readSelectedAssets,
  unifiedTokenFor,
  usableConnection,
} from './meta-token.service.js';

const assets = {
  wabas: [{ id: 'waba1', phoneNumberIds: ['ph1'] }],
  pages: ['page1', 'page2'],
  instagram: ['ig1'],
  adAccounts: ['act_1'],
  catalogs: [],
  datasets: [],
};
const names = { instagram: { ig1: { name: '@shop', pageId: 'page1' } } };

function row(over: Record<string, unknown> = {}) {
  return {
    status: 'connected',
    expiresAt: null as Date | null,
    accessTokenEnc: encryptToken('BIZ'),
    pageTokensEnc: encryptToken(
      JSON.stringify({ page1: { business: 'P1-BIZ', user: 'P1-USER' }, page2: { user: 'P2-USER' } }),
    ),
    selectedAssets: assets,
    assetNames: names,
    ...over,
  };
}

/** A db whose select() answers come from a queue, in call order. */
function fakeDb(answers: unknown[][]) {
  const calls: unknown[] = [];
  const chain = (result: unknown[]) => {
    const c: any = {
      from: (t: unknown) => {
        calls.push(t);
        return c;
      },
      where: () => c,
      limit: () => Promise.resolve(result),
    };
    return c;
  };
  return { db: { select: () => chain(answers.shift() ?? []) }, calls };
}

describe('usableConnection', () => {
  it('reads tokens of a connected row', () => {
    const c = usableConnection(row())!;
    expect(c.token).toBe('BIZ');
    expect(c.pageTokens.page1).toEqual({ business: 'P1-BIZ', user: 'P1-USER' });
    expect(c.assets.adAccounts).toEqual(['act_1']);
  });

  it('is null when disconnected, invalid or unreadable', () => {
    expect(usableConnection(null)).toBeNull();
    expect(usableConnection(row({ status: 'disconnected' }))).toBeNull();
    expect(usableConnection(row({ status: 'invalid' }))).toBeNull();
    expect(usableConnection(row({ accessTokenEnc: 'garbage', pageTokensEnc: null }))).toBeNull();
  });

  it('drops an expired business token but keeps Page tokens', () => {
    const c = usableConnection(row({ expiresAt: new Date(Date.now() - 1000) }))!;
    expect(c.token).toBeNull();
    expect(c.pageTokens.page2).toEqual({ user: 'P2-USER' });
  });

  it('still works while expiring', () => {
    expect(usableConnection(row({ status: 'expiring' }))?.token).toBe('BIZ');
  });

  it('reads the flat page-token shape as business tokens', () => {
    expect(readPageTokens(encryptToken(JSON.stringify({ p: 'T' })))).toEqual({ p: { business: 'T' } });
    expect(readPageTokens('not-encrypted')).toEqual({});
  });
});

describe('unifiedTokenFor', () => {
  const conn = usableConnection(row())!;

  it('gives the business token for ads, leads, catalog and dataset when an ad account is ticked', () => {
    for (const purpose of ['ads', 'leads', 'catalog', 'dataset'] as const) {
      expect(unifiedTokenFor(conn, purpose)).toEqual({ token: 'BIZ', source: 'unified' });
    }
  });

  it('gives nothing for ads when no ad account was ticked', () => {
    const noAds = usableConnection(row({ selectedAssets: { ...assets, adAccounts: [], pages: [] } }))!;
    expect(unifiedTokenFor(noAds, 'ads')).toBeNull();
    expect(unifiedTokenFor(noAds, 'leads')).toBeNull();
  });

  it('prefers the business Page token, then the publishing one', () => {
    expect(unifiedTokenFor(conn, { page: 'page1' })).toEqual({ token: 'P1-BIZ', source: 'unified_page' });
    expect(unifiedTokenFor(conn, { page: 'page2' })).toEqual({ token: 'P2-USER', source: 'unified_page' });
    expect(unifiedTokenFor(conn, { page: 'other' })).toBeNull();
  });

  it('uses the publishing sign-in token for Instagram unless the business sign-in covers it', () => {
    expect(unifiedTokenFor(conn, { ig: 'ig1' })).toEqual({ token: 'P1-USER', source: 'unified_page' });
    expect(unifiedTokenFor(conn, { ig: 'unknown' })).toBeNull();
    const bizOnly = usableConnection(
      row({ pageTokensEnc: encryptToken(JSON.stringify({ page1: { business: 'P1-BIZ' } })) }),
    )!;
    expect(unifiedTokenFor(bizOnly, { ig: 'ig1' })).toBeNull();
    // A business sign-in that was granted Instagram messaging serves Instagram itself.
    const withIg = usableConnection(row({ grantedScopes: ['instagram_manage_messages'] }))!;
    expect(unifiedTokenFor(withIg, { ig: 'ig1' })).toEqual({ token: 'P1-BIZ', source: 'unified_page' });
  });

  it('covers only ticked WhatsApp accounts', () => {
    expect(unifiedTokenFor(conn, { waba: 'waba1' })).toEqual({ token: 'BIZ', source: 'unified' });
    expect(unifiedTokenFor(conn, { waba: 'waba2' })).toBeNull();
    expect(unifiedTokenFor(null, 'ads')).toBeNull();
  });
});

describe('MetaTokenService resolution order', () => {
  it('uses the unified connection first and does not read the old sources', async () => {
    const { db, calls } = fakeDb([[row()]]);
    const service = new MetaTokenService({ db } as any);
    expect(await service.get('org', 'ads')).toEqual({ token: 'BIZ', source: 'unified' });
    expect(calls).toHaveLength(1);
  });

  it('falls back to the Meta Ads token when the org has no unified connection', async () => {
    const { db } = fakeDb([[], [{ token: 'OLD-ADS' }]]);
    const service = new MetaTokenService({ db } as any);
    expect(await service.get('org', 'ads')).toEqual({ token: 'OLD-ADS', source: 'meta_ads' });
  });

  it('falls back to the Messenger, then the Instagram Page token', async () => {
    const a = new MetaTokenService({ db: fakeDb([[], [{ token: 'MSG' }]]).db } as any);
    expect(await a.get('org', { page: 'p9' })).toEqual({ token: 'MSG', source: 'messenger' });
    const b = new MetaTokenService({ db: fakeDb([[], [], [{ token: 'IGP' }]]).db } as any);
    expect(await b.get('org', { page: 'p9' })).toEqual({ token: 'IGP', source: 'instagram' });
  });

  it('falls back to the Instagram account and WhatsApp number tokens', async () => {
    const ig = new MetaTokenService({ db: fakeDb([[], [{ token: 'IG' }]]).db } as any);
    expect(await ig.get('org', { ig: 'ig9' })).toEqual({ token: 'IG', source: 'instagram' });
    const wa = new MetaTokenService({
      db: fakeDb([[], [{ metadata: { wabaId: 'w9', accessToken: 'WA' } }]]).db,
    } as any);
    expect(await wa.get('org', { waba: 'w9' })).toEqual({ token: 'WA', source: 'whatsapp' });
  });

  it('returns null when nothing is saved anywhere', async () => {
    const service = new MetaTokenService({ db: fakeDb([[], []]).db } as any);
    expect(await service.get('org', 'dataset')).toBeNull();
  });

  it('uses the old source for an asset the unified connection does not cover', async () => {
    const { db } = fakeDb([[row()], [{ metadata: { wabaId: 'w2', accessToken: 'WA2' } }]]);
    const service = new MetaTokenService({ db } as any);
    expect(await service.get('org', { waba: 'w2' })).toEqual({ token: 'WA2', source: 'whatsapp' });
  });

  it('tokenOr keeps the caller fallback, caches the row and forgets on demand', async () => {
    const { db, calls } = fakeDb([[], [row()]]);
    const service = new MetaTokenService({ db } as any);
    expect(await service.tokenOr('org', 'ads', 'PASTED')).toBe('PASTED');
    expect(await service.tokenOr('org', 'ads', null)).toBeNull();
    expect(calls).toHaveLength(1);
    service.forget('org');
    expect(await service.tokenOr('org', 'ads', 'PASTED')).toBe('BIZ');
  });

  it('a failing unified read never blocks the old source', async () => {
    let n = 0;
    const db = {
      select: () => {
        n += 1;
        const c: any = { from: () => c, where: () => c };
        c.limit = () => (n === 1 ? Promise.reject(new Error('boom')) : Promise.resolve([{ token: 'OLD' }]));
        return c;
      },
    };
    const service = new MetaTokenService({ db } as any);
    expect(await service.get('org', 'ads')).toEqual({ token: 'OLD', source: 'meta_ads' });
  });
});

describe('asset helpers', () => {
  it('readSelectedAssets cleans partial rows', () => {
    expect(readSelectedAssets(null)).toEqual(EMPTY_META_ASSETS);
    expect(readSelectedAssets({ pages: ['1', '1', ' ', 2], wabas: [{ id: 'w', phoneNumberIds: ['a', 'a'] }, {}] })).toEqual({
      ...EMPTY_META_ASSETS,
      pages: ['1', '2'],
      wabas: [{ id: 'w', phoneNumberIds: ['a'] }],
    });
  });

  it('mergeAssetPatch adds without removing and keeps both Page tokens', () => {
    const merged = mergeAssetPatch(
      { assets: readSelectedAssets(assets), names, pageTokens: { page1: { business: 'B' } } },
      {
        pages: [{ id: 'page1', name: 'Shop', userToken: 'U' }, { id: 'page3', name: 'New', userToken: 'U3' }],
        instagram: [{ id: 'ig2', name: '@two', pageId: 'page3' }],
        wabas: [{ id: 'waba1', phoneNumbers: [{ id: 'ph2', name: 'Sales' }] }],
      },
    );
    expect(merged.assets.pages).toEqual(['page1', 'page2', 'page3']);
    expect(merged.assets.instagram).toEqual(['ig1', 'ig2']);
    expect(merged.assets.wabas).toEqual([{ id: 'waba1', phoneNumberIds: ['ph1', 'ph2'] }]);
    expect(merged.assets.adAccounts).toEqual(['act_1']);
    expect(merged.pageTokens.page1).toEqual({ business: 'B', user: 'U' });
    expect(merged.names.instagram?.ig2).toEqual({ name: '@two', pageId: 'page3' });
    expect(merged.names.phoneNumbers?.ph2).toBe('Sales');
  });
});
