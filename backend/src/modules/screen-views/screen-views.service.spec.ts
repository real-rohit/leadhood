import { ForbiddenException } from '@nestjs/common';
import { ScreenViewsService } from './screen-views.service';

function makeService(results: unknown[][] = [[], [], [], []]) {
  const values = jest.fn().mockResolvedValue(undefined);
  const insert = jest.fn(() => ({ values }));
  let call = 0;
  const execute = jest.fn(() => Promise.resolve(results[call++] ?? []));
  const service = new ScreenViewsService({ db: { insert, execute } } as never);
  return { service, insert, values, execute };
}

describe('ScreenViewsService', () => {
  it('saves only the cleaned rows of a batch', async () => {
    const { service, values } = makeService();
    const now = Date.now();
    const res = await service.record('org-1', 'user-1', {
      views: [
        { route: '/dashboard/leads/12345', shell: 'desktop', startedAt: now - 1000, seconds: 20_000 },
        { route: '/elsewhere', shell: 'classic', startedAt: now, seconds: 5 },
      ],
    });
    expect(res).toEqual({ saved: 1 });
    expect(values).toHaveBeenCalledWith([
      expect.objectContaining({
        organizationId: 'org-1',
        userId: 'user-1',
        routePattern: '/dashboard/leads/[id]',
        shell: 'desktop',
        seconds: 14_400,
      }),
    ]);
  });

  it('does not touch the database for an empty batch', async () => {
    const { service, insert } = makeService();
    expect(await service.record('org-1', 'user-1', { views: [] })).toEqual({ saved: 0 });
    expect(insert).not.toHaveBeenCalled();
  });

  it.each(['agent', 'manager', ''])('refuses the summary to %p', async (role) => {
    const { service, execute } = makeService();
    await expect(service.summary('org-1', role)).rejects.toBeInstanceOf(ForbiddenException);
    expect(execute).not.toHaveBeenCalled();
  });

  it('builds the summary for an owner', async () => {
    const { service, execute } = makeService([
      [
        {
          route: '/dashboard/inbox',
          opens: 2,
          total_seconds: 100,
          median_seconds: 50,
          members: 1,
          desktop_opens: 2,
          desktop_seconds: 100,
          last_seen: new Date().toISOString(),
        },
      ],
      [],
      [],
      [],
    ]);
    const res = await service.summary('org-1', 'owner', {
      from: '2026-11-01',
      to: '2026-11-02',
      role: 'agent',
      userId: 'not-a-uuid',
      shell: 'tablet',
    });
    expect(execute).toHaveBeenCalledTimes(4);
    expect(res.screens[0]).toMatchObject({ route: '/dashboard/inbox', desktopShare: 100, daily: [0, 0] });
    expect(res.filter).toEqual({ role: 'agent', userId: null, shell: null });
  });
});
