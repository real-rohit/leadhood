import { InstagramTokenRefreshService } from './instagram-token-refresh.service.js';

describe('InstagramTokenRefreshService', () => {
  const now = new Date('2026-08-28T08:00:00.000Z');

  function makeSvc(row: any, graph: any) {
    const updates: any[] = [];
    const db = {
      db: {
        select: () => ({
          from: () => Promise.resolve([row]),
        }),
        update: () => ({
          set: (args: any) => {
            updates.push(args);
            return { where: () => Promise.resolve([]) };
          },
        }),
      },
    };
    const svc = new InstagramTokenRefreshService(db as any, graph);
    return { svc, updates };
  }

  it('skips tokens younger than 24 hours', async () => {
    const { svc, updates } = makeSvc(
      {
        id: 'ig-1',
        pageAccessToken: 'IGAA-new',
        status: 'CONNECTED',
        updatedAt: new Date('2026-08-27T08:30:00.000Z'),
        createdAt: new Date('2026-08-27T08:30:00.000Z'),
        metadata: {
          tokenIssuedAt: '2026-08-27T08:38:00.000Z',
          tokenExpiresAt: '2026-10-26T08:38:00.000Z',
        },
      },
      { refreshLongLivedToken: jest.fn() },
    );
    const result = await svc.refreshDueTokens(now);
    expect(result).toEqual({ refreshed: 0, skipped: 1, failed: 0 });
    expect(updates.length).toBe(0);
  });

  it('refreshes a 24h+ token and stores the new expiry', async () => {
    const refreshLongLivedToken = jest.fn().mockResolvedValue({
      accessToken: 'IGAA-refreshed',
      expiresIn: 5184000,
    });
    const { svc, updates } = makeSvc(
      {
        id: 'ig-1',
        pageAccessToken: 'IGAA-old',
        status: 'CONNECTED',
        updatedAt: new Date('2026-08-20T08:00:00.000Z'),
        createdAt: new Date('2026-08-20T08:00:00.000Z'),
        metadata: {
          tokenIssuedAt: '2026-08-20T08:00:00.000Z',
          tokenExpiresAt: '2026-10-19T08:00:00.000Z',
        },
      },
      { refreshLongLivedToken },
    );
    const result = await svc.refreshDueTokens(now);
    expect(result.refreshed).toBe(1);
    expect(refreshLongLivedToken).toHaveBeenCalledWith('IGAA-old');
    expect(updates.some((u) => u.pageAccessToken === 'IGAA-refreshed')).toBe(
      true,
    );
    expect(updates.some((u) => u.status === 'CONNECTED')).toBe(true);
  });

  it('marks ERROR when Meta says the session expired', async () => {
    const refreshLongLivedToken = jest.fn().mockRejectedValue({
      response: {
        data: {
          error: {
            message:
              'Error validating access token: Session has expired on Sunday, 09-Aug-26',
          },
        },
      },
    });
    const { svc, updates } = makeSvc(
      {
        id: 'ig-1',
        pageAccessToken: 'IGAA-dead',
        status: 'CONNECTED',
        updatedAt: new Date('2026-08-01T08:00:00.000Z'),
        createdAt: new Date('2026-08-01T08:00:00.000Z'),
        metadata: { tokenIssuedAt: '2026-08-01T08:00:00.000Z' },
      },
      { refreshLongLivedToken },
    );
    const result = await svc.refreshDueTokens(now);
    expect(result.failed).toBe(1);
    expect(updates.some((u) => u.status === 'ERROR')).toBe(true);
  });
});
