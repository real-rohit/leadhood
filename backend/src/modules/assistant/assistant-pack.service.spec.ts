import { AssistantPackService } from './assistant-pack.service.js';
import { fixturePack } from './assistant-pack.fixture.js';

const LEAD = '11111111-1111-4111-8111-111111111111';
const owner = { organizationId: 'org', userId: 'u1', role: 'owner' };

function setup() {
  const store = new Map<string, string>();
  const client = {
    incr: jest.fn(async (k: string) => {
      const n = Number(store.get(k) || 0) + 1;
      store.set(k, String(n));
      return n;
    }),
    expire: jest.fn(async () => 1),
  };
  const redis = {
    getClient: () => client,
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK';
    }),
  };
  const versionRow = { updated_at: '2026-11-03T09:00:00Z', last_message_at: '2026-11-03T09:30:00Z', last_note_at: null };
  const db = { execute: jest.fn(async () => [versionRow]) };
  const context = { leadOwners: jest.fn(async (_o: string, ids: string[]) => new Map(ids.filter((id) => id === LEAD).map((id) => [id, 'u1']))) };
  const directives = { directiveLeadIds: jest.fn(async () => []) };
  const service = new AssistantPackService({ db } as any, redis as any, context as any, directives as any);
  const build = jest.spyOn(service as any, 'build').mockImplementation(async () => fixturePack({ card: { ...fixturePack().card, id: LEAD } }));
  return { service, build, db, versionRow };
}

describe('AssistantPackService', () => {
  it('serves the pack from cache while the version holds', async () => {
    const { service, build } = setup();
    await service.load('org', LEAD, owner);
    await service.load('org', LEAD, owner);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it('a new last_message_at (inbound / member reply) changes the version → rebuilt', async () => {
    const { service, build, versionRow } = setup();
    const v1 = await service.version('org', LEAD);
    await service.load('org', LEAD, owner);
    versionRow.last_message_at = '2026-11-03T09:45:00Z';
    expect(await service.version('org', LEAD)).not.toBe(v1);
    await service.load('org', LEAD, owner);
    expect(build).toHaveBeenCalledTimes(2);
  });

  it('invalidate(leadId) bumps the epoch → next load rebuilds (member send, agent writes)', async () => {
    const { service, build } = setup();
    const v1 = await service.version('org', LEAD);
    await service.load('org', LEAD, owner);
    await service.invalidate(LEAD);
    const v2 = await service.version('org', LEAD);
    expect(v2).not.toBe(v1);
    expect(v2.startsWith(v1)).toBe(true);
    await service.load('org', LEAD, owner);
    expect(build).toHaveBeenCalledTimes(2);
  });

  it('depth is part of the key', async () => {
    const { service, build } = setup();
    await service.load('org', LEAD, owner, { depth: 'brief' });
    await service.load('org', LEAD, owner, { depth: 'full' });
    expect(build).toHaveBeenCalledTimes(2);
  });

  it('a lead outside the org / scope or a bad id → not found, nothing built', async () => {
    const { service, build } = setup();
    await expect(service.load('org', '22222222-2222-4222-8222-222222222222', owner)).rejects.toThrow('Lead not found');
    await expect(service.load('org', 'not-a-uuid', owner)).rejects.toThrow('Lead not found');
    expect(build).not.toHaveBeenCalled();
  });
});
