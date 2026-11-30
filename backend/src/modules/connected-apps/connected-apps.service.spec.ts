import { ConnectedAppsService } from './connected-apps.service.js';

const make = (env: Record<string, string>) =>
  new ConnectedAppsService(
    {} as any,
    {} as any,
    { get: (k: string) => env[k] } as any,
    {} as any,
  );

describe('ConnectedAppsService client metadata document', () => {
  it('is self-describing: client_id is its own URL and lists our callback', () => {
    const svc = make({ API_PUBLIC_URL: 'https://api.ventaiq.si/', FRONTEND_URL: 'https://ventaiq.si' });
    const doc = svc.clientMetadataDocument();
    expect(doc.client_id).toBe('https://api.ventaiq.si/api/connected-apps/oauth/client-metadata.json');
    expect(doc.redirect_uris).toEqual(['https://api.ventaiq.si/api/connected-apps/oauth/callback']);
    expect(doc.token_endpoint_auth_method).toBe('none');
    expect(JSON.stringify(doc)).not.toMatch(/secret/i);
  });

  it('uses the document as client_id when the server supports it, without registering', async () => {
    const svc = make({ API_PUBLIC_URL: 'https://api.ventaiq.si' });
    const client = await (svc as any).registeredClient(
      { key: 'heygen', name: 'HeyGen', scopes: ['openid'] },
      { clientMetadataDocument: true, registrationEndpoint: 'https://x/register' },
    );
    expect(client).toEqual({
      clientId: 'https://api.ventaiq.si/api/connected-apps/oauth/client-metadata.json',
      clientSecret: null,
    });
  });
});

describe('ConnectedAppsService sign-in binding', () => {
  const store = new Map<string, string>();
  const redis = {
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: string) => {
      store.set(k, v);
      return 'OK';
    },
    del: async (k: string) => (store.delete(k) ? 1 : 0),
  };
  const svc = new ConnectedAppsService(
    {} as any,
    redis as any,
    { get: (k: string) => ({ API_PUBLIC_URL: 'https://api.ventaiq.si', FRONTEND_URL: 'https://app.ventaiq.si' } as any)[k] } as any,
    { sharedSources: async () => ({ heygen: { organizationId: 'org-1' } }) } as any,
  );
  (svc as any).discover = async () => ({
    authorizationEndpoint: 'https://auth.test/authorize',
    tokenEndpoint: 'https://auth.test/token',
    registrationEndpoint: null,
    revocationEndpoint: null,
    userinfoEndpoint: null,
    clientMetadataDocument: true,
  });

  it('refuses an own HeyGen login for an org that is not the platform account', async () => {
    await expect(svc.connectUrl('org-2', { userId: 'u1', role: 'owner' }, 'heygen')).rejects.toThrow(/Leadhood account/);
  });

  it('sends the browser to our /start, which pins the sign-in with a cookie', async () => {
    const { url } = await svc.connectUrl('org-1', { userId: 'u1', role: 'owner' }, 'heygen');
    const start = new URL(url);
    expect(start.origin + start.pathname).toBe('https://api.ventaiq.si/api/connected-apps/oauth/start');
    const state = start.searchParams.get('state')!;
    const b = start.searchParams.get('b')!;

    expect((await svc.startSignIn({ state, b: 'wrong' })).url).toMatch(/connect_error/);
    const ok = await svc.startSignIn({ state, b });
    expect(ok.url.startsWith('https://auth.test/authorize?')).toBe(true);
    expect(new URL(ok.url).searchParams.get('client_id')).toBe(
      'https://api.ventaiq.si/api/connected-apps/oauth/client-metadata.json',
    );
    expect(ok.cookie).toMatch(/^mcpapps_bind=.+; Path=\/api\/connected-apps\/oauth; .*HttpOnly; SameSite=Lax; Secure$/);

    // A callback without that cookie (another browser) is refused before any token exchange.
    const other = await svc.handleCallback({ state, code: 'c' }, 'foo=bar');
    expect(other).toMatch(/same\+browser/);
  });

  it('refuses /start for an unknown state', async () => {
    expect((await svc.startSignIn({ state: 'nope', b: 'x' })).url).toMatch(/expired/);
  });
});
