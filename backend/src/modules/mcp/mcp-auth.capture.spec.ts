import { readFileSync, readdirSync } from 'fs';
import { resolve } from 'path';
import { McpAuthService } from './mcp-auth.service.js';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import {
  CAPTURE_SCOPES,
  CAPTURE_TOOLS,
  LEGACY_CAPTURE_KEY_SUNSET,
  captureToolAllowed,
} from './mcp.constants.js';

function service(key: Record<string, unknown>) {
  const db = {
    db: {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              { userId: 'u1', role: 'owner', permissions: [] },
            ],
          }),
        }),
      }),
    },
  };
  return new McpAuthService({ resolveKey: async () => key } as any, db as any);
}

const base = {
  id: 'k1',
  organizationId: 'org',
  createdByUserId: 'u1',
  scopes: ['*'],
  allOrganizations: true,
};

describe('MCP auth: Leadhood Capture connections', () => {
  afterEach(() => jest.useRealTimers());

  it('a capture key acts with the capture scopes in its own org only', async () => {
    const actor = await service({
      ...base,
      clientType: 'capture',
      name: 'Leadhood Capture OAuth · x',
    }).authenticate({
      authorization: 'Bearer t',
    });
    expect(actor).toMatchObject({
      clientType: 'capture',
      scopes: CAPTURE_SCOPES,
      allOrganizations: false,
    });
  });

  it('a 1.5.0 key (every scope, no expiry) is held to the capture scopes until the sunset', async () => {
    const legacy = {
      ...base,
      clientType: 'custom',
      name: 'Any other MCP client OAuth · idcckekpjjgligpcghlamkalpakladcl.chromiumapp.org',
    };
    const actor = await service(legacy).authenticate({
      authorization: 'Bearer t',
    });
    expect(actor).toMatchObject({
      clientType: 'capture',
      scopes: CAPTURE_SCOPES,
      allOrganizations: false,
    });
    jest
      .useFakeTimers()
      .setSystemTime(LEGACY_CAPTURE_KEY_SUNSET.getTime() + 1000);
    await expect(
      service(legacy).authenticate({ authorization: 'Bearer t' }),
    ).resolves.toBeNull();
  });

  it('other AI connections are unchanged', async () => {
    const actor = await service({
      ...base,
      clientType: 'claude',
      name: 'Claude OAuth · claude.ai',
    }).authenticate({
      authorization: 'Bearer t',
    });
    expect(actor).toMatchObject({
      clientType: 'claude',
      scopes: ['*'],
      allOrganizations: true,
    });
  });

  it('capture connections may call only the tools the extension uses, and those tools exist', () => {
    for (const name of CAPTURE_TOOLS) {
      expect(MCP_TOOLS.some((t) => t.name === name)).toBe(true);
      expect(captureToolAllowed('capture', name)).toBe(true);
    }
    expect(captureToolAllowed('capture', 'approve_buylead_picks')).toBe(false);
    expect(captureToolAllowed('capture', 'delete_lead')).toBe(false);
    expect(captureToolAllowed('capture', 'send_message')).toBe(false);
    expect(captureToolAllowed('claude', 'send_message')).toBe(true);
  });
});

describe('CAPTURE_TOOLS matches the extension', () => {
  it('lists exactly the tools extensions/ventaiq-capture calls', () => {
    const dir = resolve(process.cwd(), '../extensions/ventaiq-capture');
    const called = new Set<string>();
    // The extension's own scripts and its agent / panel / sites folders (1.9.0 moved calls there).
    const files = [
      ...readdirSync(dir).map((n) => n),
      ...['agent', 'panel', 'sites'].flatMap((sub) => {
        try {
          return readdirSync(resolve(dir, sub)).map((n) => `${sub}/${n}`);
        } catch {
          return [];
        }
      }),
    ].filter((n) => n.endsWith('.js'));
    for (const f of files) {
      for (const m of readFileSync(resolve(dir, f), 'utf8').matchAll(
        /callTool\('([a-z_]+)'/g,
      ))
        called.add(m[1]);
    }
    expect([...called].sort()).toEqual([...CAPTURE_TOOLS].sort());
  });
});
