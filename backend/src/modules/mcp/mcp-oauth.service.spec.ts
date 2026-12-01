import { McpOauthService } from './mcp-oauth.service.js';
import { hashSecret, pkceS256 } from './mcp-crypto.util.js';

const redirectUri =
  'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-107518316583252987363-api_ventaiq_in';

describe('McpOauthService Gemini web OAuth', () => {
  let service: McpOauthService;
  let client: any;
  let insertValues: jest.Mock;
  let createKey: jest.Mock;
  let revokeReplacedKeys: jest.Mock;
  let codes: Map<string, string>;

  beforeEach(() => {
    client = undefined;
    insertValues = jest.fn(async (row) => {
      client = row;
    });
    createKey = jest.fn().mockResolvedValue({
      id: 'new-key',
      secret: 'viq_mcp_test',
      keyPrefix: 'viq_mcp_test',
    });
    revokeReplacedKeys = jest.fn().mockResolvedValue(undefined);
    codes = new Map();
    service = new McpOauthService(
      {
        db: {
          insert: () => ({ values: insertValues }),
          select: () => ({
            from: () => ({
              where: () => ({
                limit: async () => (client ? [client] : []),
              }),
            }),
          }),
        },
      } as any,
      {
        set: jest.fn(async (key, value) => {
          codes.set(key, value);
        }),
        get: jest.fn(async (key) => codes.get(key)),
        del: jest.fn(async (key) => codes.delete(key)),
      } as any,
      { createKey, revokeReplacedKeys } as any,
      { get: () => undefined } as any,
    );
  });

  it('registers, consents and exchanges a code with the Gemini relay and PKCE', async () => {
    const registered = await service.registerDynamicClient({
      client_name: 'Gemini',
      redirect_uris: [redirectUri],
    });
    expect(registered.redirect_uris).toEqual([redirectUri]);
    expect(insertValues).toHaveBeenCalledTimes(1);
    const verifier = 'gemini-verifier-for-the-oauth-regression-test';
    const consent = await service.consent({
      organizationId: 'org',
      userId: 'user',
      clientId: registered.client_id,
      redirectUri,
      state: 'google-state',
      codeChallenge: pkceS256(verifier),
      scopes: ['*'],
    });
    const callback = new URL(consent.redirectUrl);
    expect(callback.origin + callback.pathname).toBe(redirectUri);
    expect(callback.searchParams.get('state')).toBe('google-state');
    expect(createKey).toHaveBeenCalledWith(
      'org',
      'user',
      'Google Gemini OAuth · oauth-redirect.googleusercontent.com',
      ['*'],
      'gemini',
    );
    const token = await service.exchangeToken({
      grant_type: 'authorization_code',
      client_id: registered.client_id,
      client_secret: registered.client_secret,
      redirect_uri: redirectUri,
      code: callback.searchParams.get('code')!,
      code_verifier: verifier,
    });
    expect(token.access_token).toBe('viq_mcp_test');
    expect(codes.size).toBe(0);
    // Reconnecting the same app retires its previous token, keeping the new one.
    expect(revokeReplacedKeys).toHaveBeenCalledWith({
      organizationId: 'org',
      userId: 'user',
      name: 'Google Gemini OAuth · oauth-redirect.googleusercontent.com',
      keepId: 'new-key',
    });
  });

  it('accepts the existing organization credentials for manual Gemini setup', async () => {
    client = {
      clientId: 'existing-client',
      organizationId: 'org',
      name: 'Leadhood Live Connect',
      redirectUris: [],
      clientSecretHash: hashSecret('existing-secret'),
    };
    await expect(
      service.consent({
        organizationId: 'org',
        userId: 'user',
        clientId: client.clientId,
        redirectUri,
      }),
    ).resolves.toHaveProperty('redirectUrl');
    expect(createKey).toHaveBeenCalledWith(
      'org',
      'user',
      'Google Gemini OAuth · oauth-redirect.googleusercontent.com',
      undefined,
      'gemini',
    );
  });

  it('allows only our own Leadhood Capture extension callback, not other extensions or look-alikes', () => {
    expect(
      service.isAllowedRedirect(
        'https://mnabanljigflkocdiplpodglaeggfcna.chromiumapp.org/',
      ),
    ).toBe(true);
    expect(
      service.isAllowedRedirect(
        'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/',
      ),
    ).toBe(false);
    expect(
      service.isAllowedRedirect(
        'http://mnabanljigflkocdiplpodglaeggfcna.chromiumapp.org/',
      ),
    ).toBe(false);
    expect(
      service.isAllowedRedirect(
        'https://evil.mnabanljigflkocdiplpodglaeggfcna.chromiumapp.org/',
      ),
    ).toBe(false);
    expect(service.isAllowedRedirect('https://chromiumapp.org/')).toBe(false);
    expect(
      service.isAllowedRedirect('https://chromiumapp.org.evil.example/'),
    ).toBe(false);
  });

  it.each([
    'http://oauth-redirect.googleusercontent.com/r/callback',
    'https://oauth-redirect.googleusercontent.com.evil.example/r/callback',
    'https://evil.example/r/oauth-redirect.googleusercontent.com',
    'https://unrelated.googleusercontent.com/r/callback',
  ])('rejects unsupported redirects: %s', async (uri) => {
    expect(service.isAllowedRedirect(uri)).toBe(false);
    await expect(
      service.registerDynamicClient({ redirect_uris: [uri] }),
    ).rejects.toThrow('redirect_uris must include a supported HTTPS callback');
    await expect(
      service.consent({
        organizationId: 'org',
        userId: 'user',
        clientId: 'client',
        redirectUri: uri,
      }),
    ).rejects.toThrow('redirect_uri is not allowed');
    expect(insertValues).not.toHaveBeenCalled();
    expect(createKey).not.toHaveBeenCalled();
  });

  it('still requires an exact registered callback for dynamically registered clients', async () => {
    const registered = await service.registerDynamicClient({
      redirect_uris: [redirectUri],
    });
    await expect(
      service.consent({
        organizationId: 'org',
        userId: 'user',
        clientId: registered.client_id,
        redirectUri: redirectUri + '-other-app',
      }),
    ).rejects.toThrow('redirect_uri is not registered for this client');
    expect(createKey).not.toHaveBeenCalled();
  });

  it('still prevents using another organization’s manual OAuth client', async () => {
    client = {
      clientId: 'client',
      organizationId: 'another-org',
      redirectUris: [],
    };
    await expect(
      service.consent({
        organizationId: 'org',
        userId: 'user',
        clientId: client.clientId,
        redirectUri,
      }),
    ).rejects.toThrow('OAuth client belongs to another organization');
    expect(createKey).not.toHaveBeenCalled();
  });
});

describe('McpOauthService public URLs per domain', () => {
  const env: Record<string, string> = {
    BACKEND_URL: 'https://api.ventaiq.in',
    FRONTEND_URL: 'https://app.ventaiq.in',
    API_PUBLIC_URL_ALIASES: 'https://api.ventaiq.si',
  };
  const service = new McpOauthService(
    {} as any,
    {} as any,
    {} as any,
    { get: (k: string) => env[k] } as any,
  );

  it('uses the main domain without a host or for an unknown host', () => {
    expect(service.authorizationServerMetadata().issuer).toBe(
      'https://api.ventaiq.in',
    );
    expect(service.publicUrls('evil.example.com').apiBase).toBe(
      'https://api.ventaiq.in',
    );
  });

  it('follows an alias domain, with the frontend on the same domain', () => {
    const urls = service.publicUrls('api.ventaiq.si:443');
    expect(urls.apiBase).toBe('https://api.ventaiq.si');
    expect(urls.mcpUrl).toBe('https://api.ventaiq.si/api/mcp');
    expect(urls.authorizeUrl).toBe('https://app.ventaiq.si/mcp/authorize');
    expect(service.protectedResourceMetadata('api.ventaiq.si').resource).toBe(
      'https://api.ventaiq.si/api/mcp',
    );
  });
});
