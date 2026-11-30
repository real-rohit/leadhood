import { ForbiddenException, BadRequestException } from '@nestjs/common';
import { of } from 'rxjs';
import { MetaConnectService } from './meta-connect.service.js';
import { decryptToken } from './social-crypto.util.js';

function setup() {
  const store = new Map<string, string>();
  const redis = {
    set: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    del: jest.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
  };
  const select = () => ({ from: () => ({ where: async () => [] }) });
  const database = { db: { select } };
  const http = {
    get: jest.fn((url: string, opts: { params: Record<string, string> }) => {
      if (url.endsWith('/oauth/access_token')) {
        return of({
          data: { access_token: opts.params.code ? 'short' : 'long' },
        });
      }
      if (url.endsWith('/me/accounts')) {
        return of({
          data: {
            data: [
              {
                id: 'p1',
                name: 'Shop',
                access_token: 'PAGE_TOKEN',
                instagram_business_account: { id: 'ig1', username: 'shop' },
              },
              { id: 'p2', name: 'Other', access_token: 'PAGE2' },
              { id: 'p3', name: 'No token' },
            ],
          },
        });
      }
      if (url.endsWith('/me/permissions')) {
        return of({
          data: {
            data: [
              { permission: 'pages_show_list', status: 'granted' },
              { permission: 'pages_messaging', status: 'declined' },
            ],
          },
        });
      }
      return of({ data: {} });
    }),
  };
  const messenger = {
    createOrUpdateInstance: jest.fn(async () => []),
    deleteInstance: jest.fn(async () => []),
  };
  const instagram = {
    createOrUpdateInstance: jest.fn(async () => []),
    deleteInstance: jest.fn(async () => []),
  };
  const connections = { addAssets: jest.fn(async () => undefined) };
  const service = new MetaConnectService(
    database as never,
    redis as never,
    http as never,
    messenger as never,
    instagram as never,
    connections as never,
  );
  return { service, redis, store, messenger, instagram, http, connections };
}

describe('MetaConnectService', () => {
  beforeEach(() => {
    process.env.META_APP_ID = 'app1';
    process.env.META_APP_SECRET = 'secret1';
  });

  it('only lets the owner or an admin connect', async () => {
    const { service } = setup();
    await expect(
      service.discover('org', { userId: 'u', role: 'agent' }, { code: 'c' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lists Pages with their Instagram accounts and keeps tokens off the response', async () => {
    const { service, store } = setup();
    const res = await service.discover(
      'org',
      { userId: 'u', role: 'owner' },
      { code: 'c' },
    );
    expect(res.pages.map((p) => p.pageId)).toEqual(['p1', 'p2']);
    expect(res.pages[0].instagram?.username).toBe('shop');
    expect(JSON.stringify(res)).not.toContain('PAGE_TOKEN');
    expect(res.missingPermissions).toEqual([
      'pages_manage_posts',
      'pages_messaging',
    ]);
    const stored = [...store.values()][0];
    expect(stored).not.toContain('PAGE_TOKEN');
    expect(decryptToken(stored)).toContain('PAGE_TOKEN');
  });

  it('saves ticked accounts with the Page token and notes them on the Meta connection', async () => {
    const { service, messenger, instagram, connections } = setup();
    const { sessionId } = await service.discover(
      'org',
      { userId: 'u', role: 'owner' },
      { code: 'c' },
    );
    const res = await service.save(
      'org',
      { userId: 'u', role: 'owner' },
      sessionId,
      [
        { pageId: 'p1', facebook: true, instagram: true },
        { pageId: 'p2', facebook: true, instagram: false },
      ],
    );
    expect(res).toEqual({ facebook: 2, instagram: 1, skipped: [] });
    expect(messenger.createOrUpdateInstance).toHaveBeenCalledWith(
      'org',
      'Shop',
      'app1',
      '',
      'p1',
      'PAGE_TOKEN',
    );
    expect(instagram.createOrUpdateInstance).toHaveBeenCalledWith(
      'org',
      '@shop',
      'app1',
      '',
      'p1',
      'ig1',
      'PAGE_TOKEN',
      { additional: true },
    );
    expect(connections.addAssets).toHaveBeenCalledWith(
      'org',
      {
        pages: [
          { id: 'p1', name: 'Shop', userToken: 'PAGE_TOKEN' },
          { id: 'p2', name: 'Other', userToken: 'PAGE2' },
        ],
        instagram: [{ id: 'ig1', name: '@shop', pageId: 'p1' }],
      },
      { connectedByUserId: 'u' },
    );
  });

  it('rejects an expired or foreign session', async () => {
    const { service } = setup();
    await expect(
      service.save('org', { userId: 'u', role: 'owner' }, 'nope', []),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
