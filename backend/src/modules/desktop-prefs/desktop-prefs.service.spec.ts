import { ForbiddenException } from '@nestjs/common';
import { DesktopPrefsService } from './desktop-prefs.service';

/** A tiny drizzle stand-in: select() answers from a queue, update() records what was set. */
function makeService(selects: unknown[][], updateRows: unknown[] = []) {
  const queue = [...selects];
  const select = jest.fn(() => {
    const chain: any = {
      from: () => chain,
      where: () => chain,
      limit: () => Promise.resolve(queue.shift() ?? []),
    };
    return chain;
  });
  const update = jest.fn(() => {
    const chain: any = {
      set: () => chain,
      where: () => {
        const p: any = Promise.resolve(undefined);
        p.returning = () => Promise.resolve(updateRows);
        return p;
      },
    };
    return chain;
  });
  const emitToUser = jest.fn();
  const service = new DesktopPrefsService({ db: { select, update } } as never, { emitToUser } as never);
  return { service, select, update, emitToUser };
}

const member = (desktopPrefs: unknown) => [{ settings: { desktopPrefs } }];
const org = (desktopDefaults: unknown) => [{ settings: { desktopDefaults } }];
const viewer = { organizationId: 'org-1', userId: 'u-1', role: 'agent' };

describe('DesktopPrefsService', () => {
  it('returns own prefs, the org default and the effective mix', async () => {
    const { service } = makeService([
      member({ dock: { size: 'small' }, updatedAt: '2026-11-17T00:00:00Z' }),
      org({ dock: { position: 'left' } }),
    ]);
    const res = await service.get(viewer);
    expect(res.prefs).toEqual({ dock: { size: 'small' } });
    expect(res.orgDefault).toEqual({ dock: { position: 'left' } });
    expect(res.effective).toEqual({ dock: { position: 'left', size: 'small' } });
    expect(res.updatedAt).toBe('2026-11-17T00:00:00Z');
    expect(res.canManageOrg).toBe(false);
  });

  it('writes only changed sections and tells the open tabs of the member', async () => {
    const { service, update, emitToUser } = makeService([
      member({ dock: { pins: ['leads'] } }),
      member({ dock: { pins: ['leads'], position: 'right' } }),
      org({}),
    ]);
    const res = await service.update(viewer, { dock: { position: 'right' } });
    expect(update).toHaveBeenCalledTimes(1);
    expect(res.changed).toEqual(['dock']);
    expect(emitToUser).toHaveBeenCalledWith('org-1', 'u-1', 'desktop:prefs', expect.objectContaining({ sections: ['dock'] }));
  });

  it('skips the write when nothing changes', async () => {
    const { service, update } = makeService([
      member({ dock: { position: 'left' } }),
      member({ dock: { position: 'left' } }),
      org({}),
    ]);
    const res = await service.update(viewer, { dock: { position: 'left' } });
    expect(update).not.toHaveBeenCalled();
    expect(res.changed).toEqual([]);
  });

  it('lets an agent change only their own desktop', async () => {
    const { service } = makeService([]);
    await expect(service.update(viewer, { enabled: true }, 'u-2')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.setOrgDefault(viewer, { enabled: true })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets the owner set the team default and clear it from everyone', async () => {
    const { service, emitToUser, update } = makeService([org({})], [{ userId: 'u-2' }, { userId: 'u-3' }]);
    const res = await service.setOrgDefault(
      { ...viewer, role: 'owner' },
      { enabled: true, look: { wallpaper: 'jade' }, onboarding: { done: true } },
      'everyone',
    );
    expect(res.orgDefault).toEqual({ enabled: true, look: { wallpaper: 'jade' } });
    expect(res.membersReset).toBe(2);
    expect(update).toHaveBeenCalledTimes(2);
    expect(emitToUser).toHaveBeenCalledWith('org-1', 'u-2', 'desktop:prefs', expect.anything());
  });

  it('resets every section but the tour progress', async () => {
    const { service, update } = makeService([
      member({ dock: { size: 'large' }, onboarding: { done: true } }),
      member({ dock: { size: 'large' }, onboarding: { done: true } }),
      member({ onboarding: { done: true } }),
      org({}),
    ]);
    const res = await service.reset(viewer);
    expect(update).toHaveBeenCalledTimes(1);
    expect(res.changed).toEqual(['dock']);
  });
});
