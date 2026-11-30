import {
  BROWSER_BRIDGE_SCOPE,
  CAPTURE_CLIENT_TYPE,
  CAPTURE_SCOPES,
  MCP_CLIENTS,
  hasMcpScope,
  isMcpClientId,
} from './mcp.constants.js';
import { McpKeysService } from './mcp-keys.service.js';

/** WS8 R7: the device bridge scope lives only on Capture extension keys. */
describe('browser_bridge scope and the capture client', () => {
  function keysWithFakeDb() {
    const inserted: any[] = [];
    const db = {
      db: {
        insert: () => ({
          values: (v: any) => {
            inserted.push(v);
            return { returning: async () => [{ id: 'k1', name: v.name }] };
          },
        }),
      },
    };
    return { keys: new McpKeysService(db as any), inserted };
  }

  it('is never implied by * or a module scope', () => {
    expect(hasMcpScope(['*'], BROWSER_BRIDGE_SCOPE)).toBe(false);
    expect(hasMcpScope(['leads.write'], BROWSER_BRIDGE_SCOPE)).toBe(false);
    expect(hasMcpScope([BROWSER_BRIDGE_SCOPE], BROWSER_BRIDGE_SCOPE)).toBe(
      true,
    );
    expect(hasMcpScope(['*'], 'leads.write')).toBe(true);
  });

  it('is on Capture keys and kept only for the capture client type', async () => {
    expect(CAPTURE_SCOPES).toContain(BROWSER_BRIDGE_SCOPE);
    const { keys, inserted } = keysWithFakeDb();
    await keys.createKey(
      'org',
      'u',
      'Leadhood Capture OAuth',
      CAPTURE_SCOPES,
      CAPTURE_CLIENT_TYPE,
      { captureSignIn: true },
    );
    expect(inserted[0].scopes).toContain(BROWSER_BRIDGE_SCOPE);
    // A key made by hand with client type "capture" (Live Connect page) never gets the bridge.
    await keys.createKey(
      'org',
      'u',
      'Hand made',
      CAPTURE_SCOPES,
      CAPTURE_CLIENT_TYPE,
    );
    expect(inserted[1].scopes).not.toContain(BROWSER_BRIDGE_SCOPE);
    expect(inserted[0].clientType).toBe('capture');
    await keys.createKey(
      'org',
      'u',
      'Claude',
      ['leads.write', BROWSER_BRIDGE_SCOPE],
      'claude',
    );
    expect(inserted[2].scopes).toEqual(['leads.write']);
    await expect(
      keys.createKey('org', 'u', 'x', [BROWSER_BRIDGE_SCOPE], 'custom'),
    ).rejects.toThrow(/No valid scopes/);
  });

  it('lists capture as a known client, hidden from the Live Connect tabs', () => {
    expect(isMcpClientId('capture')).toBe(true);
    const capture = MCP_CLIENTS.find((c) => c.id === 'capture');
    expect(capture && 'hidden' in capture && capture.hidden).toBe(true);
  });
});
