import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { OrganizationsService } from './organizations.service.js';

/** Fake db answering the two selects assertMemberConfigAccess makes (membership, then teams). */
function serviceWith(target: { userId: string; reportsToUserId: string | null } | null, teams: unknown[] = []) {
  let call = 0;
  const chain = () => {
    const n = call++;
    const c: Record<string, unknown> = {};
    c.from = () => c;
    c.where = () => (n === 0 ? c : Promise.resolve(teams));
    c.limit = async () => (target ? [target] : []);
    return c;
  };
  const db = { select: () => chain() };
  return new OrganizationsService({ db } as never, {} as never);
}

describe('OrganizationsService — member AI Agent access (addendum B2)', () => {
  it('owner / admin / super admin pass without a lookup', async () => {
    const svc = serviceWith(null);
    for (const role of ['owner', 'admin', 'super_admin']) {
      await expect(svc.assertMemberConfigAccess('org', { userId: 'x', role }, 't', ['aiAgentSendDirect'])).resolves.toBeUndefined();
    }
  });

  it('manager: MANAGER_APP_KEYS for own set only', async () => {
    const mine = serviceWith({ userId: 't', reportsToUserId: 'mgr' });
    await expect(mine.assertMemberConfigAccess('org', { userId: 'mgr', role: 'manager' }, 't', ['aiAgentSchedules'])).resolves.toBeUndefined();

    const viaTeam = serviceWith({ userId: 't', reportsToUserId: null }, [{ leadUserId: 'mgr', memberUserIds: ['t'] }]);
    await expect(viaTeam.assertMemberConfigAccess('org', { userId: 'mgr', role: 'manager' }, 't', ['aiAgentQuiet'])).resolves.toBeUndefined();

    const notMine = serviceWith({ userId: 't', reportsToUserId: 'someone' }, [{ leadUserId: 'other', memberUserIds: ['t'] }]);
    await expect(notMine.assertMemberConfigAccess('org', { userId: 'mgr', role: 'manager' }, 't', ['aiAgentSchedules'])).rejects.toBeInstanceOf(ForbiddenException);

    const wrongKey = serviceWith({ userId: 't', reportsToUserId: 'mgr' });
    await expect(wrongKey.assertMemberConfigAccess('org', { userId: 'mgr', role: 'manager' }, 't', ['aiAgentSendDirect'])).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('agents never change another member', async () => {
    const svc = serviceWith({ userId: 't', reportsToUserId: 'a' });
    await expect(svc.assertMemberConfigAccess('org', { userId: 'a', role: 'agent' }, 't', ['aiAgentSchedules'])).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('updateMemberAsManager refuses any field besides app with manager keys', async () => {
    const svc = serviceWith({ userId: 't', reportsToUserId: 'mgr' });
    await expect(
      svc.updateMemberAsManager('org', { userId: 'mgr', role: 'manager' }, 't', { name: 'X', app: { aiAgentSchedules: {} } }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      svc.updateMemberAsManager('org', { userId: 'mgr', role: 'manager' }, 't', { app: { aiAgent: true } }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('members/me: only SELF_APP_KEYS, aiAgentMeta rejected, quiet ≤ 7 days', async () => {
    const svc = serviceWith(null);
    await expect(svc.updateMyAppSettings('org', 'u', 'agent', { aiAgentSendDirect: true })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.updateMyAppSettings('org', 'u', 'agent', { aiAgentMeta: {} })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.updateMyAppSettings('org', 'u', 'agent', { aiAgentSchedules: { edition: { on: false } } })).rejects.toBeInstanceOf(BadRequestException);
    const far = new Date(Date.now() + 30 * 24 * 3600_000).toISOString();
    await expect(svc.updateMyAppSettings('org', 'u', 'agent', { aiAgentQuiet: { going_cold: { until: far } } })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.updateMyAppSettings('org', 'u', 'agent', { aiAgentMotion: 'sideways' })).rejects.toBeInstanceOf(BadRequestException);
  });
});
