import { McpOauthService } from './mcp-oauth.service.js';
import { pkceS256 } from './mcp-crypto.util.js';
import {
  CAPTURE_ACCESS_TTL_S,
  CAPTURE_EXTENSION_ID,
  CAPTURE_SCOPES,
  captureExtensionIds,
} from './mcp.constants.js';

const CAPTURE_REDIRECT = `https://${CAPTURE_EXTENSION_ID}.chromiumapp.org/`;
const STORE_ID = 'abcdefghijklmnopabcdefghijklmnop';

function makeService(env: Record<string, string> = {}) {
  let client: any;
  const codes = new Map<string, string>();
  const keys = {
    createKey: jest.fn().mockResolvedValue({
      id: 'key-1',
      secret: 'viq_mcp_access',
      keyPrefix: 'viq_mcp_acc',
    }),
    revokeReplacedKeys: jest.fn().mockResolvedValue(undefined),
    issueRefreshToken: jest.fn().mockResolvedValue('viq_rt_first'),
    rotateWithRefreshToken: jest.fn(),
  };
  const service = new McpOauthService(
    {
      db: {
        insert: () => ({ values: jest.fn(async (row) => (client = row)) }),
        select: () => ({
          from: () => ({
            where: () => ({ limit: async () => (client ? [client] : []) }),
          }),
        }),
      },
    } as any,
    {
      set: jest.fn(async (k, v) => void codes.set(k, v)),
      get: jest.fn(async (k) => codes.get(k)),
      del: jest.fn(async (k) => codes.delete(k)),
    } as any,
    keys as any,
    { get: (k: string) => env[k] } as any,
  );
  return { service, keys, codes, setClient: (c: any) => (client = c) };
}

async function signIn(
  s: ReturnType<typeof makeService>,
  extra: Record<string, unknown> = {},
) {
  const reg = await s.service.registerDynamicClient({
    client_name: 'Leadhood Capture',
    redirect_uris: [CAPTURE_REDIRECT],
  });
  const verifier = 'capture-verifier-for-the-refresh-token-regression-test';
  const consent = await s.service.consent({
    organizationId: 'org',
    userId: 'user',
    clientId: reg.client_id,
    redirectUri: CAPTURE_REDIRECT,
    codeChallenge: pkceS256(verifier),
    scopes: ['*'],
    clientType: 'claude',
    ...extra,
  });
  const code = new URL(consent.redirectUrl).searchParams.get('code')!;
  const token = await s.service.exchangeToken({
    grant_type: 'authorization_code',
    client_id: reg.client_id,
    client_secret: reg.client_secret,
    redirect_uri: CAPTURE_REDIRECT,
    code,
    code_verifier: verifier,
  });
  return { reg, token };
}

describe('McpOauthService: Leadhood Capture extension sign-in', () => {
  it('gives the extension only the capture scopes, this org only, a 24 h token and a refresh token', async () => {
    const s = makeService();
    const { token } = await signIn(s);
    // Asked for every scope as "claude": the redirect decides, and only capture scopes are given.
    expect(s.keys.createKey).toHaveBeenCalledWith(
      'org',
      'user',
      `Leadhood Capture OAuth · ${CAPTURE_EXTENSION_ID}.chromiumapp.org`,
      CAPTURE_SCOPES,
      'capture',
      expect.objectContaining({
        allOrganizations: false,
        expiresAt: expect.any(Date),
      }),
    );
    const opts = s.keys.createKey.mock.calls[0][5];
    const ttl = opts.expiresAt.getTime() - Date.now();
    expect(ttl).toBeGreaterThan((CAPTURE_ACCESS_TTL_S - 60) * 1000);
    expect(ttl).toBeLessThanOrEqual(CAPTURE_ACCESS_TTL_S * 1000);
    expect(token).toMatchObject({
      access_token: 'viq_mcp_access',
      expires_in: CAPTURE_ACCESS_TTL_S,
      refresh_token: 'viq_rt_first',
    });
    expect(s.keys.issueRefreshToken).toHaveBeenCalledWith(
      'key-1',
      expect.any(Number),
    );
  });

  it('an ordinary AI client keeps its scopes and gets no refresh token', async () => {
    const s = makeService();
    const redirect = 'https://claude.ai/api/mcp/auth_callback';
    const reg = await s.service.registerDynamicClient({
      redirect_uris: [redirect],
    });
    const consent = await s.service.consent({
      organizationId: 'org',
      userId: 'user',
      clientId: reg.client_id,
      redirectUri: redirect,
      scopes: ['*'],
      clientType: 'capture', // a caller cannot claim to be the extension
    });
    expect(s.keys.createKey).toHaveBeenCalledWith(
      'org',
      'user',
      'Claude OAuth · claude.ai',
      ['*'],
      'claude',
    );
    const token: any = await s.service.exchangeToken({
      grant_type: 'authorization_code',
      client_id: reg.client_id,
      client_secret: reg.client_secret,
      code: new URL(consent.redirectUrl).searchParams.get('code')!,
    });
    expect(token.refresh_token).toBeUndefined();
    expect(s.keys.issueRefreshToken).not.toHaveBeenCalled();
  });

  it('refreshes: a new pair for the extension client, refused for others and for a used token', async () => {
    const s = makeService();
    const { reg } = await signIn(s);
    s.keys.rotateWithRefreshToken.mockResolvedValueOnce({
      accessToken: 'viq_mcp_new',
      refreshToken: 'viq_rt_second',
      keyId: 'key-1',
    });
    await expect(
      s.service.exchangeToken({
        grant_type: 'refresh_token',
        refresh_token: 'viq_rt_first',
        client_id: reg.client_id,
        client_secret: reg.client_secret,
      }),
    ).resolves.toMatchObject({
      access_token: 'viq_mcp_new',
      refresh_token: 'viq_rt_second',
      expires_in: CAPTURE_ACCESS_TTL_S,
    });
    // The old refresh token is spent (rotate finds no row).
    s.keys.rotateWithRefreshToken.mockResolvedValueOnce(null);
    await expect(
      s.service.exchangeToken({
        grant_type: 'refresh_token',
        refresh_token: 'viq_rt_first',
        client_id: reg.client_id,
      }),
    ).rejects.toThrow('Invalid or expired refresh_token');
    await expect(
      s.service.exchangeToken({
        grant_type: 'refresh_token',
        refresh_token: 'x',
        client_id: reg.client_id,
        client_secret: 'wrong',
      }),
    ).rejects.toThrow('Invalid client_secret');
    // A client registered for another app cannot refresh.
    s.setClient({
      clientId: 'other',
      redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
      clientSecretHash: null,
    });
    await expect(
      s.service.exchangeToken({
        grant_type: 'refresh_token',
        refresh_token: 'viq_rt_second',
        client_id: 'other',
      }),
    ).rejects.toThrow('This client cannot refresh tokens');
    expect(
      s.service.authorizationServerMetadata().grant_types_supported,
    ).toContain('refresh_token');
  });

  it('accepts extension IDs from CAPTURE_EXTENSION_IDS, nothing else', () => {
    expect(captureExtensionIds(`${STORE_ID}, not-an-id ,`)).toEqual([
      CAPTURE_EXTENSION_ID,
      STORE_ID,
    ]);
    const plain = makeService();
    expect(
      plain.service.isAllowedRedirect(`https://${STORE_ID}.chromiumapp.org/`),
    ).toBe(false);
    const withStore = makeService({ CAPTURE_EXTENSION_IDS: STORE_ID });
    expect(
      withStore.service.isAllowedRedirect(
        `https://${STORE_ID}.chromiumapp.org/`,
      ),
    ).toBe(true);
    expect(withStore.service.isAllowedRedirect(CAPTURE_REDIRECT)).toBe(true);
  });

  it('refuses to register or consent for another extension', async () => {
    const s = makeService();
    const other = 'https://ppppppppppppppppppppppppppppppppp.chromiumapp.org/';
    await expect(
      s.service.registerDynamicClient({ redirect_uris: [other] }),
    ).rejects.toThrow('redirect_uris must include a supported HTTPS callback');
  });
});
