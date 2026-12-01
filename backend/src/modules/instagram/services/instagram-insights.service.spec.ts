import { of, throwError } from 'rxjs';
import { InstagramInsightsService } from './instagram-insights.service.js';

function graphError(message: string) {
  return throwError(() => ({ response: { data: { error: { message } } } }));
}

describe('InstagramInsightsService', () => {
  let http: { get: jest.Mock };
  let queue: { add: jest.Mock };
  let svc: InstagramInsightsService;

  beforeEach(() => {
    http = { get: jest.fn() };
    queue = { add: jest.fn() };
    svc = new InstagramInsightsService({} as any, http as any, queue as any);
  });

  it('drops a metric Meta rejects and retries the rest', async () => {
    http.get
      .mockReturnValueOnce(
        graphError(
          '(#100) metric[1] must be one of the following values: reach, views',
        ),
      )
      .mockReturnValueOnce(
        of({
          data: {
            data: [
              { name: 'reach', total_value: { value: 1988 } },
              { name: 'views', total_value: { value: 5000 } },
            ],
          },
        }),
      );

    const out = await (svc as any).fetchTotals(
      '/me/insights',
      'tok',
      ['reach', 'replies', 'views'],
      { period: 'day' },
    );

    expect(out).toEqual({
      values: { reach: 1988, views: 5000 },
      supported: ['reach', 'views'],
    });
    expect(http.get.mock.calls[1][1].params.metric).toBe('reach,views');
    expect(http.get.mock.calls[1][1].params.access_token).toBe('tok');
  });

  it('stops on an invalid token instead of retrying', async () => {
    http.get.mockReturnValue(
      graphError('Error validating access token: Session has expired'),
    );
    await expect(
      (svc as any).fetchTotals('/me/insights', 'tok', ['reach', 'views'], {}),
    ).rejects.toBeTruthy();
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  it('records a sync error on the instance instead of throwing', async () => {
    http.get.mockReturnValue(graphError('Error validating access token'));
    const update = { set: jest.fn().mockReturnThis(), where: jest.fn() };
    const db = {
      db: {
        query: {
          instagramInstances: {
            findFirst: jest.fn().mockResolvedValue({ metadata: { a: 1 } }),
          },
        },
        update: jest.fn().mockReturnValue(update),
      },
    };
    svc = new InstagramInsightsService(db as any, http as any, queue as any);

    const res = await svc.syncInstance(
      { id: 'i1', organizationId: 'o1', pageAccessToken: 'tok' } as any,
      new Date('2026-10-22T10:00:00Z'),
    );

    expect(res.error).toContain('Error validating access token');
    expect(update.set).toHaveBeenCalledWith({
      metadata: expect.objectContaining({
        a: 1,
        insightsSyncError: expect.stringContaining('access token'),
      }),
    });
  });

  it('reads only the named account when an org has several, and never another one', async () => {
    const instances = [
      { id: 'i-a', instagramAccountId: '111', isDefault: true, metadata: { igUsername: 'first' } },
      { id: 'i-b', instagramAccountId: '222', isDefault: false, metadata: { igUsername: 'second' } },
    ];
    // Every read is a select chain; the first one (instances) resolves at .where, the rest are empty.
    let call = 0;
    const select = jest.fn().mockImplementation(() => {
      const first = call++ === 0;
      const q: any = Promise.resolve(first ? instances : []);
      q.from = () => q;
      q.where = () => q;
      q.orderBy = () => q;
      q.limit = () => q;
      return q;
    });
    const make = () => {
      call = 0;
      return new InstagramInsightsService({ db: { select } } as any, http as any, queue as any);
    };

    const all: any = await make().getInsights('o1');
    expect(all.accounts.map((a: any) => a.instanceId)).toEqual(['i-a', 'i-b']);
    const byInstance: any = await make().getInsights('o1', { instanceId: 'i-b' });
    expect(byInstance.accounts.map((a: any) => a.username)).toEqual(['second']);
    const byAccount: any = await make().getInsights('o1', { instagramAccountId: '222' });
    expect(byAccount.accounts.map((a: any) => a.instanceId)).toEqual(['i-b']);
    await expect(make().getInsights('o1', { instanceId: 'other-org-account' })).rejects.toThrow(
      'not connected in this workspace',
    );
  });

  it('skips accounts without a token', async () => {
    const db = {
      db: {
        query: {
          instagramInstances: { findFirst: jest.fn().mockResolvedValue({}) },
        },
        update: jest.fn().mockReturnValue({
          set: jest.fn().mockReturnThis(),
          where: jest.fn(),
        }),
      },
    };
    svc = new InstagramInsightsService(db as any, http as any, queue as any);
    const res = await svc.syncInstance({ id: 'i1', pageAccessToken: '' } as any);
    expect(res.error).toBe('No access token saved');
    expect(http.get).not.toHaveBeenCalled();
  });
});
