import { ConnectedAppsService } from './connected-apps.service.js';
import { parseSharedConnectedApps } from './connected-apps.util.js';
import {
  callerDetails,
  McpAppBlockedError,
  McpAppClient,
  McpAppReconnectError,
} from './mcp-app.client.js';

const SOURCE = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const conn = (orgId: string, patch: Record<string, unknown> = {}) =>
  ({
    id: `conn-${orgId}`,
    organizationId: orgId,
    provider: 'heygen',
    status: 'active',
    enabled: true,
    accountName: 'Studio Account',
    accountEmail: 'studio@example.com',
    settings: {},
    tools: [],
    ...patch,
  }) as any;

/** A client whose own rows and shared setting come from plain maps (no database). */
function clientWith(rows: Record<string, any>, shared: Record<string, unknown>) {
  const inserted: any[] = [];
  const db = {
    insert: () => ({ values: (v: any) => (inserted.push(v), { catch: () => Promise.resolve() }) }),
    update: () => ({ set: () => ({ where: () => ({ catch: () => Promise.resolve() }) }) }),
  };
  const client = new McpAppClient({ db } as any, {} as any, {} as any);
  jest
    .spyOn(client, 'ownConnection')
    .mockImplementation(async (orgId: string) => rows[orgId] ?? null);
  jest
    .spyOn(client, 'sharedSources')
    .mockImplementation(async () => parseSharedConnectedApps(shared));
  (client as any).request = jest.fn(async () => ({ ok: true }));
  return { client, inserted };
}

describe('platform-shared connected apps: parse', () => {
  it('keeps provider keys with an organization UUID only', () => {
    expect(
      parseSharedConnectedApps({
        heygen: { organizationId: SOURCE.toUpperCase() },
        bad: { organizationId: 'not-a-uuid' },
        'Bad Key': { organizationId: SOURCE },
        other: 'x',
      }),
    ).toEqual({ heygen: { organizationId: SOURCE } });
    expect(parseSharedConnectedApps(null)).toEqual({});
    expect(parseSharedConnectedApps([1])).toEqual({});
  });
});

describe('McpAppClient fallback to the platform-shared connection', () => {
  it("uses the org's own connection when it has one (not for a platform-only service)", async () => {
    const own = { ...conn(OTHER), provider: 'other' };
    const { client } = clientWith({ [SOURCE]: conn(SOURCE), [OTHER]: own }, { other: { organizationId: SOURCE } });
    expect(await client.connection(OTHER, 'other')).toBe(own);
  });

  it('HeyGen is platform-only: an org always uses the shared account, never its own login', async () => {
    const src = conn(SOURCE);
    const { client } = clientWith({ [SOURCE]: src, [OTHER]: conn(OTHER) }, { heygen: { organizationId: SOURCE } });
    expect(await client.connection(OTHER, 'heygen')).toBe(src);
    expect(await client.connection(SOURCE, 'heygen')).toBe(src);
  });

  it("uses the shared source's connection when the org has none", async () => {
    const src = conn(SOURCE);
    const { client } = clientWith({ [SOURCE]: src }, { heygen: { organizationId: SOURCE } });
    expect(await client.connection(OTHER, 'heygen')).toBe(src);
    // Nothing shared for another service.
    expect(await client.connection(OTHER, 'other')).toBeNull();
  });

  it('has nothing when no source is set', async () => {
    const { client } = clientWith({ [SOURCE]: conn(SOURCE) }, {});
    expect(await client.connection(OTHER, 'heygen')).toBeNull();
  });

  it('logs a call on the shared connection with the calling organization', async () => {
    const { client, inserted } = clientWith({ [SOURCE]: conn(SOURCE) }, { heygen: { organizationId: SOURCE } });
    await client.callTool(OTHER, 'heygen', 'get_video', { video_id: 'v1' }, { userId: null, details: { source: 'video_studio' } });
    expect(inserted).toHaveLength(1);
    expect(inserted[0].organizationId).toBe(SOURCE);
    expect(inserted[0].details).toEqual({
      source: 'video_studio',
      callerOrganizationId: OTHER,
      sharedFromPlatform: true,
    });
  });

  it('does not add caller details on an own connection', () => {
    expect(callerDetails({ organizationId: SOURCE }, SOURCE, { a: 1 })).toEqual({ a: 1 });
  });

  it('refuses a shared connection that is off or needs a reconnect', async () => {
    const off = clientWith({ [SOURCE]: conn(SOURCE, { enabled: false }) }, { heygen: { organizationId: SOURCE } });
    await expect(
      off.client.callTool(OTHER, 'heygen', 'get_video', {}, { userId: null }),
    ).rejects.toBeInstanceOf(McpAppBlockedError);
    const stale = clientWith({ [SOURCE]: conn(SOURCE, { status: 'needs_reconnect' }) }, { heygen: { organizationId: SOURCE } });
    await expect(
      stale.client.callTool(OTHER, 'heygen', 'get_video', {}, { userId: null }),
    ).rejects.toBeInstanceOf(McpAppReconnectError);
  });
});

describe('ConnectedAppsService.setShared (super admin)', () => {
  const svcWith = (rows: Record<string, any>) => {
    const writes: any[] = [];
    const db = {
      select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ value: {} }] }) }) }),
      insert: () => ({
        values: (v: any) => ({
          onConflictDoUpdate: async () => {
            writes.push(v);
          },
        }),
      }),
    };
    const client = {
      ownConnection: async (orgId: string) => rows[orgId] ?? null,
      clearSharedCache: jest.fn(),
    };
    const svc = new ConnectedAppsService({ db } as any, {} as any, { get: () => '' } as any, client as any);
    jest.spyOn(svc, 'sharedOverview').mockResolvedValue({ providers: [] });
    return { svc, writes, client };
  };

  it('needs a real organization id with its own active connection', async () => {
    const { svc } = svcWith({ [SOURCE]: conn(SOURCE, { status: 'needs_reconnect' }) });
    await expect(svc.setShared('heygen', 'x', 'u1')).rejects.toThrow('organizationId must be an organization id.');
    await expect(svc.setShared('heygen', OTHER, 'u1')).rejects.toThrow(
      'That organization has not connected this service itself.',
    );
    await expect(svc.setShared('heygen', SOURCE, 'u1')).rejects.toThrow(
      'That connection needs to be reconnected before it can be shared.',
    );
    await expect(svc.setShared('nope', SOURCE, 'u1')).rejects.toThrow('Unknown connected app');
  });

  it('stores the source, clears the cache, and stops sharing with null', async () => {
    const { svc, writes, client } = svcWith({ [SOURCE]: conn(SOURCE) });
    await svc.setShared('heygen', SOURCE, 'u1');
    expect(writes[0]).toMatchObject({
      key: 'connected_apps_shared',
      value: { heygen: { organizationId: SOURCE } },
      updatedBy: 'u1',
    });
    expect(client.clearSharedCache).toHaveBeenCalled();
    await svc.setShared('heygen', null, 'u1');
    expect(writes[1].value).toEqual({});
  });
});
