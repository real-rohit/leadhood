import { MetaPageTokenService } from './meta-page-token.service.js';
import { sealStoredToken } from '../accounts/social-crypto.util.js';

const PAGE = 'EAAGm0PX4ZCpsBAKZCZBpageTokenZDZD';

describe('MetaPageTokenService', () => {
  it('opens encrypted Page tokens saved by Connect Meta before they reach the Graph API', async () => {
    const sealed = sealStoredToken(PAGE);
    expect(sealed).not.toBe(PAGE);
    const rows = [
      { channel: 'facebook', instance_id: 'm1', name: 'Shop', page_id: 'p1', ig_user_id: null, token: sealed, linked_page_token: null },
      { channel: 'instagram', instance_id: 'i1', name: '@shop', page_id: 'p1', ig_user_id: 'ig1', token: sealed, linked_page_token: sealed },
    ];
    const svc = new MetaPageTokenService({ db: { execute: async () => rows } } as any);
    const all = await svc.accounts('org');
    expect(all.map((a) => a.token)).toEqual([PAGE, PAGE]);
    expect(all[0].pageToken).toBe(PAGE);
    expect(all[1].pageToken).toBe(PAGE);
  });

  it('keeps plain tokens saved before encryption as they are', async () => {
    const rows = [
      { channel: 'facebook', instance_id: 'm1', name: 'Shop', page_id: 'p1', ig_user_id: null, token: PAGE, linked_page_token: null },
    ];
    const svc = new MetaPageTokenService({ db: { execute: async () => rows } } as any);
    expect((await svc.getPageToken('org', 'p1'))?.token).toBe(PAGE);
  });
});
