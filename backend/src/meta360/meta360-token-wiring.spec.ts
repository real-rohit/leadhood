import { MetaCapiRealtimeService } from '../modules/meta-ads/meta-capi-realtime.service.js';
import type { UsableMetaConnection } from '../modules/meta-connection/meta-token.service.js';
import { MetaLeadgenSettingsService } from '../modules/meta-leadgen/meta-leadgen-settings.service.js';

/**
 * Meta 360: an org that connected with "Connect Meta" only (no token pasted in Meta Ads settings)
 * must still get its form leads read and its Conversions API events queued. No database: the
 * queries answer from a list, in the order the code asks.
 */
function database(answers: unknown[][]) {
  const next = () => Promise.resolve(answers.shift() ?? []);
  const chain: any = { from: () => chain, where: () => chain, limit: next, then: (ok: any, bad: any) => next().then(ok, bad) };
  return { db: { select: () => chain } };
}

const unified = (over: Partial<UsableMetaConnection> = {}): UsableMetaConnection => ({
  token: 'BIZ',
  scopes: [],
  pageTokens: { P1: { business: 'PAGE-BIZ' } },
  assets: { wabas: [], pages: ['P1'], instagram: [], adAccounts: ['act_1'], catalogs: [], datasets: ['D1'] },
  names: {},
  ...over,
});

describe('lead-form token order (MetaLeadgenSettingsService.resolveLeadsToken)', () => {
  const make = (opts: { conn: unknown; inbox?: string | null; unified: UsableMetaConnection | null | 'broken' }) => {
    const graph = { getPageAccessToken: jest.fn(async (_page: string, token: string) => `PAGE-FROM-${token}`) };
    const tokens = {
      unified: jest.fn(async () => {
        if (opts.unified === 'broken') throw new Error('bad row');
        return opts.unified;
      }),
    };
    const db = database([opts.conn ? [opts.conn] : [], opts.inbox ? [{ token: opts.inbox }] : []]);
    const service = new MetaLeadgenSettingsService(db as never, graph as never, {} as never, {} as never, tokens as never);
    return { service, graph };
  };

  it('Connect Meta only: its Page token first, then a Page token made from the business token', async () => {
    const { service, graph } = make({ conn: { accessToken: null, pageId: 'P1', metadata: {} }, inbox: 'OLD-INBOX', unified: unified() });
    expect(await service.resolveLeadsToken('org', 'P1')).toEqual(['PAGE-BIZ', 'PAGE-FROM-BIZ', 'OLD-INBOX', 'BIZ']);
    expect(graph.getPageAccessToken).toHaveBeenCalledTimes(1);
  });

  it('no Connect Meta: the old order is unchanged', async () => {
    const { service } = make({ conn: { accessToken: 'PASTED', pageId: 'P1', metadata: {} }, inbox: 'OLD-INBOX', unified: null });
    expect(await service.resolveLeadsToken('org', 'P1')).toEqual(['PAGE-FROM-PASTED', 'OLD-INBOX', 'PASTED']);
  });

  it('a broken Connect Meta row never takes the old tokens down', async () => {
    const { service } = make({ conn: { accessToken: 'PASTED', pageId: 'P1', metadata: {} }, inbox: null, unified: 'broken' });
    expect(await service.resolveLeadsToken('org', 'P1')).toEqual(['PAGE-FROM-PASTED', 'PASTED']);
  });

  it('nothing connected: no token', async () => {
    const { service } = make({ conn: null, inbox: null, unified: null });
    expect(await service.resolveLeadsToken('org', 'P1')).toEqual([]);
  });
});

describe('real-time Conversions API switch (MetaCapiRealtimeService)', () => {
  const capiOn = { capi: { enabled: true, datasetId: '123456789' } };
  const workersFlag = process.env.DISABLE_BACKGROUND_WORKERS;
  beforeEach(() => {
    delete process.env.DISABLE_BACKGROUND_WORKERS;
  });
  afterAll(() => {
    if (workersFlag === undefined) delete process.env.DISABLE_BACKGROUND_WORKERS;
    else process.env.DISABLE_BACKGROUND_WORKERS = workersFlag;
  });

  const make = (conn: unknown, connectMetaToken: string | null) => {
    const queue = { add: jest.fn(async () => undefined) };
    const tokens = { tokenOr: jest.fn(async (_o: string, _p: string, fallback: string | null) => connectMetaToken ?? fallback ?? null) };
    const service = new MetaCapiRealtimeService(database([conn ? [conn] : []]) as never, {} as never, queue as never, tokens as never);
    return { service, queue };
  };

  it('queues a send for an org whose only token is the Connect Meta sign-in', async () => {
    const { service, queue } = make({ accessToken: null, metadata: capiOn }, 'BIZ');
    expect(await service.signal({ organizationId: 'org', reason: 'attribution' })).toEqual({ queued: true });
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('still queues with a pasted token, and nothing without any token or with CAPI off', async () => {
    expect(await make({ accessToken: 'PASTED', metadata: capiOn }, null).service.signal({ organizationId: 'org', reason: 'attribution' })).toEqual({ queued: true });
    expect(await make({ accessToken: null, metadata: capiOn }, null).service.signal({ organizationId: 'org', reason: 'attribution' })).toEqual({ queued: false, reason: 'off' });
    expect(await make({ accessToken: 'PASTED', metadata: { capi: { enabled: false, datasetId: '123456789' } } }, 'BIZ').service.signal({ organizationId: 'org', reason: 'attribution' })).toEqual({ queued: false, reason: 'off' });
    expect(await make(null, 'BIZ').service.signal({ organizationId: 'org', reason: 'attribution' })).toEqual({ queued: false, reason: 'off' });
  });
});
