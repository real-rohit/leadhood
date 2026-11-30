import {
  BUY_APPROVAL_TTL_S,
  consumeBuyApproval,
  issueBuyApproval,
} from './buylead-approval.util.js';
import { BuyLeadService } from './buylead.service.js';

function memoryStore() {
  const m = new Map<string, string>();
  return {
    m,
    set: jest.fn(async (k: string, v: string) => void m.set(k, v)),
    get: jest.fn(async (k: string) => m.get(k) ?? null),
    del: jest.fn(async (k: string) => (m.delete(k) ? 1 : 0)),
  };
}
const A = { organizationId: 'org', userId: 'u1', cardKey: 'card-1' };

describe('BuyLead approval token (a person pressed Buy)', () => {
  it('works once, for the same org, person and card, with a short life', async () => {
    const store = memoryStore();
    const token = await issueBuyApproval(store, A);
    expect(store.set).toHaveBeenCalledWith(
      expect.stringMatching(/^buylead:approval:[0-9a-f]{64}$/),
      expect.any(String),
      BUY_APPROVAL_TTL_S,
    );
    // The raw token is never the stored key.
    expect([...store.m.keys()][0]).not.toContain(token);
    expect(
      await consumeBuyApproval(store, token, { ...A, cardKey: 'card-2' }),
    ).toBe(false);
    expect(await consumeBuyApproval(store, token, { ...A, userId: 'u2' })).toBe(
      false,
    );
    expect(
      await consumeBuyApproval(store, token, { ...A, organizationId: 'org2' }),
    ).toBe(false);
    expect(await consumeBuyApproval(store, token, A)).toBe(true);
    expect(await consumeBuyApproval(store, token, A)).toBe(false);
  });

  it('rejects missing and made-up tokens', async () => {
    const store = memoryStore();
    expect(await consumeBuyApproval(store, undefined, A)).toBe(false);
    expect(await consumeBuyApproval(store, 'viq_buy_madeup', A)).toBe(false);
  });
});

describe('BuyLeadService.reserve: the Buy press is proven on the server', () => {
  const settings = {
    enabled: true,
    mode: 'approve',
    hoursStart: 0,
    hoursEnd: 24,
    paused: false,
  };
  function make(row: Record<string, unknown>) {
    const store = memoryStore();
    const execute = jest.fn(async () => [{ id: 'row-1' }]);
    const svc = new BuyLeadService(
      { db: { execute } } as any,
      { get: () => store } as any,
    );
    const anySvc = svc as any;
    anySvc.loadSettings = jest.fn(async () => settings);
    anySvc.findDecision = jest.fn(async () => ({
      id: 'row-1',
      cardKey: 'card-1',
      status: 'decided',
      verdict: 'skip',
      approvedAt: null,
      ...row,
    }));
    anySvc.limitFor = jest.fn(async () => 10);
    anySvc.leftToday = jest.fn(async () => 9);
    return { svc, store, execute };
  }
  const actor = { userId: 'u1', role: 'owner' };

  it('ignores approvedByUser: a client or AI cannot claim a person pressed Buy', async () => {
    const { svc, execute } = make({});
    await expect(
      svc.reserve('org', actor as any, { key: 'card-1', approvedByUser: true }),
    ).rejects.toThrow(/Approve first|Outside buying hours/);
    expect(execute).not.toHaveBeenCalled();
  });

  it('buys with a server-issued approval token, once', async () => {
    const { svc, execute } = make({});
    const { approvalToken } = await svc.issueApproval('org', actor, 'card-1');
    await expect(
      svc.reserve('org', actor as any, {
        key: 'card-1',
        approvalToken: approvalToken!,
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(execute).toHaveBeenCalledTimes(1);
    await expect(
      svc.reserve('org', actor as any, {
        key: 'card-1',
        approvalToken: approvalToken!,
      }),
    ).rejects.toThrow('already used');
  });

  it('a token for another person does not count', async () => {
    const { svc } = make({});
    const { approvalToken } = await svc.issueApproval(
      'org',
      { userId: 'u2', role: 'owner' },
      'card-1',
    );
    await expect(
      svc.reserve('org', actor as any, {
        key: 'card-1',
        approvalToken: approvalToken!,
      }),
    ).rejects.toThrow('expired or was already used');
  });

  it('a pick approved in Leadhood still buys without a token', async () => {
    const { svc } = make({ approvedAt: new Date(), verdict: 'buy' });
    await expect(
      svc.reserve('org', actor as any, { key: 'card-1' }),
    ).resolves.toMatchObject({ ok: true });
  });
});
