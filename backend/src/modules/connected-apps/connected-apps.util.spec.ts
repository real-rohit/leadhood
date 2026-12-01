import { createHash } from 'crypto';
import {
  authServerMetadataUrls,
  cleanSettingsPatch,
  expiresAtFrom,
  normalizeTools,
  parseMcpReply,
  pkcePair,
  protectedResourceMetadataUrls,
  resourceFor,
} from './connected-apps.util.js';
import {
  CONNECTED_APP_PROVIDERS,
  findProvider,
  providerDefaults,
} from './connected-apps.providers.js';

const heygen = findProvider('heygen')!;

describe('connected apps util', () => {
  it('builds an S256 PKCE pair', () => {
    const { verifier, challenge } = pkcePair();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
  });

  it('finds protected resource metadata the RFC 9728 way (HeyGen layout)', () => {
    expect(protectedResourceMetadataUrls('https://mcp.heygen.com/mcp/v1/')).toEqual([
      'https://mcp.heygen.com/.well-known/oauth-protected-resource/mcp/v1',
      'https://mcp.heygen.com/.well-known/oauth-protected-resource',
    ]);
    expect(protectedResourceMetadataUrls('https://x.example')).toEqual([
      'https://x.example/.well-known/oauth-protected-resource',
    ]);
    expect(resourceFor('https://mcp.heygen.com/mcp/v1/')).toBe('https://mcp.heygen.com/mcp/v1');
  });

  it('lists auth server metadata URLs', () => {
    expect(authServerMetadataUrls('https://api2.heygen.com')).toEqual([
      'https://api2.heygen.com/.well-known/oauth-authorization-server',
      'https://api2.heygen.com/.well-known/openid-configuration',
    ]);
    expect(authServerMetadataUrls('https://a.example/tenant')).toEqual([
      'https://a.example/.well-known/oauth-authorization-server/tenant',
      'https://a.example/.well-known/openid-configuration/tenant',
      'https://a.example/tenant/.well-known/openid-configuration',
    ]);
  });

  it('reads JSON and SSE replies and picks the right id', () => {
    expect(parseMcpReply('application/json', '{"jsonrpc":"2.0","id":2,"result":{"ok":1}}', 2))
      .toEqual({ jsonrpc: '2.0', id: 2, result: { ok: 1 } });
    const sse =
      'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n' +
      ': keep-alive\n\n' +
      'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"tools":[]}}\n\n';
    expect(parseMcpReply('text/event-stream; charset=utf-8', sse, 2)?.result).toEqual({ tools: [] });
    expect(parseMcpReply('application/json', 'not json', 2)).toBeNull();
    expect(parseMcpReply('application/json', '{"id":1}', 2)).toBeNull();
  });

  it('keeps only well-formed tools', () => {
    expect(
      normalizeTools([
        { name: 'create_video', description: 'Makes a video', inputSchema: {} },
        { name: '' },
        null,
        { title: 'no name' },
        { name: 'x', title: 'X' },
      ]),
    ).toEqual([
      { name: 'create_video', description: 'Makes a video', inputSchema: {} },
      { name: 'x', title: 'X' },
    ]);
    expect(normalizeTools('nope')).toEqual([]);
  });

  it('checks settings against the provider fields and keeps only given keys', () => {
    expect(cleanSettingsPatch(heygen, { monthlyMinuteCap: '120', junk: 1 })).toEqual({
      monthlyMinuteCap: 120,
    });
    expect(cleanSettingsPatch(heygen, { monthlyMinuteCap: null })).toEqual({ monthlyMinuteCap: null });
    expect(cleanSettingsPatch(heygen, { whoCanUse: 'all_members', monthlyMinuteCap: undefined }))
      .toEqual({ whoCanUse: 'all_members' });
    expect(() => cleanSettingsPatch(heygen, { monthlyMinuteCap: -5 })).toThrow(/0 to 10000/);
    expect(() => cleanSettingsPatch(heygen, { whoCanUse: 'everyone' })).toThrow(/owner_admin/);
    expect(cleanSettingsPatch(heygen, undefined)).toEqual({});
  });

  it('turns expires_in into a date with a margin', () => {
    expect(expiresAtFrom(3600, 0)?.getTime()).toBe(3570 * 1000);
    expect(expiresAtFrom(undefined)).toBeNull();
    expect(expiresAtFrom('x')).toBeNull();
  });

  it('registry: unique keys, https MCP URLs, no API-key fields', () => {
    const keys = CONNECTED_APP_PROVIDERS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const p of CONNECTED_APP_PROVIDERS) {
      expect(p.mcpUrl.startsWith('https://')).toBe(true);
      // Owner rule: OAuth over MCP only, never an API key.
      expect(JSON.stringify(p).toLowerCase()).not.toMatch(/api[_-]?key/);
    }
    expect(providerDefaults(heygen)).toEqual({ monthlyMinuteCap: null, whoCanUse: 'owner_admin' });
  });
});
