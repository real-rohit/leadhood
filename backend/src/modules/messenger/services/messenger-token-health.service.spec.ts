import {
  MessengerTokenHealthService,
  readMessengerTokenCheck,
} from './messenger-token-health.service.js';

describe('readMessengerTokenCheck', () => {
  it('reads ok, a dead token and unclear answers', () => {
    expect(readMessengerTokenCheck({ id: 'P1' })).toEqual({ state: 'ok' });
    expect(
      readMessengerTokenCheck({
        error: { message: 'Session expired', type: 'OAuthException', code: 190, error_subcode: 463 },
      }),
    ).toEqual({ state: 'invalid', message: 'Session expired', code: 190, subcode: 463 });
    expect(readMessengerTokenCheck({ error: { message: 'Rate limit', code: 4 } }).state).toBe('unknown');
    expect(readMessengerTokenCheck({}).state).toBe('unknown');
  });
});

describe('MessengerTokenHealthService', () => {
  const now = new Date('2026-11-11T04:00:00.000Z');
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  function makeSvc(row: any, answer: any) {
    const updates: any[] = [];
    const db = {
      db: {
        select: (cols?: any) => ({
          from: () =>
            cols
              ? { where: () => Promise.resolve([{ userId: 'u-owner' }, { userId: 'u-admin' }]) }
              : Promise.resolve([row]),
        }),
        update: () => ({
          set: (args: any) => {
            updates.push(args);
            return { where: () => Promise.resolve([]) };
          },
        }),
      },
    };
    const notifications = { createNotification: jest.fn().mockResolvedValue({}) };
    const fetchMock = jest.fn().mockImplementation(() =>
      answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve({ json: () => Promise.resolve(answer) }),
    );
    global.fetch = fetchMock as any;
    const svc = new MessengerTokenHealthService(db as any, notifications as any);
    return { svc, updates, notifications, fetchMock };
  }

  const base = {
    id: 'm-1',
    organizationId: 'org-1',
    name: 'Stone Page',
    pageId: 'P1',
    pageAccessToken: 'EAAG-token',
    status: 'CONNECTED',
    metadata: { keep: 'me' },
  };
  const dead = { error: { message: 'Session expired', type: 'OAuthException', code: 190 } };

  it('marks a dead token and notifies owner and admin once', async () => {
    const { svc, updates, notifications, fetchMock } = makeSvc(base, dead);
    expect(await svc.checkAll(now)).toEqual({ ok: 0, invalid: 1, unknown: 0, skipped: 0 });
    expect(String(fetchMock.mock.calls[0][0])).toContain('/me?fields=id&access_token=EAAG-token');
    expect(updates).toHaveLength(1);
    expect(updates[0].status).toBe('ERROR');
    expect(updates[0].metadata).toMatchObject({
      keep: 'me',
      tokenError: { message: 'Session expired', code: 190, at: now.toISOString() },
    });
    expect(notifications.createNotification).toHaveBeenCalledTimes(2);
    expect(notifications.createNotification.mock.calls[0].slice(0, 3)).toEqual([
      'org-1',
      'u-owner',
      'Facebook page needs to be connected again',
    ]);
  });

  it('does not notify again while the token stays dead', async () => {
    const first = '2026-11-09T04:00:00.000Z';
    const { svc, updates, notifications } = makeSvc(
      { ...base, status: 'ERROR', metadata: { tokenError: { message: 'old', at: first } } },
      dead,
    );
    await svc.checkAll(now);
    expect(updates[0].metadata.tokenError.at).toBe(first);
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });

  it('clears the mark when the token works again', async () => {
    const { svc, updates, notifications } = makeSvc(
      { ...base, status: 'ERROR', metadata: { keep: 'me', tokenError: { message: 'old' } } },
      { id: 'P1' },
    );
    expect((await svc.checkAll(now)).ok).toBe(1);
    expect(updates).toEqual([
      { metadata: { keep: 'me' }, status: 'CONNECTED', updatedAt: now },
    ]);
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });

  it('leaves a healthy instance and unclear answers untouched', async () => {
    const healthy = makeSvc(base, { id: 'P1' });
    await healthy.svc.checkAll(now);
    expect(healthy.updates).toEqual([]);

    const limited = makeSvc(base, { error: { message: 'Rate limit', code: 4 } });
    expect((await limited.svc.checkAll(now)).unknown).toBe(1);
    expect(limited.updates).toEqual([]);

    const offline = makeSvc(base, new Error('network down'));
    expect((await offline.svc.checkAll(now)).unknown).toBe(1);
    expect(offline.updates).toEqual([]);
    expect(offline.notifications.createNotification).not.toHaveBeenCalled();
  });

  it('skips disconnected instances and ones without a token', async () => {
    const off = makeSvc({ ...base, status: 'DISCONNECTED' }, { id: 'P1' });
    expect((await off.svc.checkAll(now)).skipped).toBe(1);
    expect(off.fetchMock).not.toHaveBeenCalled();
    const empty = makeSvc({ ...base, pageAccessToken: null }, { id: 'P1' });
    expect((await empty.svc.checkAll(now)).skipped).toBe(1);
  });
});
