jest.mock('../../shared/auth/phone-login.util.js', () => ({
  ...jest.requireActual('../../shared/auth/phone-login.util.js'),
  findUserByPhone: jest.fn(async (_db: unknown, digits: string) =>
    digits === '919000000003' ? { id: 'u-old', name: 'Old Login', email: 'old@example.com' } : null,
  ),
}));
jest.mock('../../shared/utils/membership-settings.util.js', () => ({
  ...jest.requireActual('../../shared/utils/membership-settings.util.js'),
  patchMembershipSettings: jest.fn(async () => undefined),
}));

import { BadRequestException } from '@nestjs/common';
import { OrganizationsService } from './organizations.service.js';
import { patchMembershipSettings } from '../../shared/utils/membership-settings.util.js';

const OWNER = { userId: 'owner-1', role: 'owner' };

function service() {
  const svc = new OrganizationsService({ db: {} } as never, {} as never);
  const addMember = jest
    .spyOn(svc, 'addMember')
    .mockImplementation(async (_org, dto: any) => {
      if (dto.email === '919000000004@phone.ventaiq.invalid') {
        throw new BadRequestException('User is already part of the organization');
      }
      return { success: true, userId: `id-${dto.email}`, existingAccount: dto.email === 'old@example.com' } as any;
    });
  return { svc, addMember };
}

describe('OrganizationsService.bulkAddMembers (Team & Roles quick add)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('adds each row on its own: new phone logins, an existing login joins, bad rows fail', async () => {
    const { svc, addMember } = service();
    const res = await svc.bulkAddMembers(
      'org-1',
      {
        password: 'secret1',
        members: [
          { name: ' Ravi  Kumar ', phone: '90000 00001', designation: 'Sales executive', reportsToUserId: 'mgr-1' },
          { name: 'Sita', phone: '+91 9000000002' },
          { name: 'Old', phone: '9000000003' },
          { name: 'Here', phone: '9000000004' },
          { name: '', phone: '9000000005' },
          { name: 'Bad', phone: '123' },
          { name: 'Again', phone: '919000000001' },
        ],
      },
      OWNER,
    );

    expect(res.added.map((a) => a.name)).toEqual(['Ravi Kumar', 'Sita', 'Old']);
    expect(res.failed.map((f) => f.error)).toEqual([
      'User is already part of the organization',
      'Name is missing',
      'Enter a valid phone number with country code (10 digits for India)',
      'This number is twice in the list',
    ]);
    expect(addMember).toHaveBeenCalledWith(
      'org-1',
      {
        name: 'Ravi Kumar',
        email: '919000000001@phone.ventaiq.invalid',
        password: 'secret1',
        whatsappNumber: '919000000001',
        role: 'agent',
        reportsToUserId: 'mgr-1',
      },
      OWNER,
    );
    // Existing login by phone: joins with its own email and name, no password.
    expect(addMember).toHaveBeenCalledWith(
      'org-1',
      { name: 'Old Login', email: 'old@example.com', role: 'agent', reportsToUserId: null },
      OWNER,
    );
    expect(res.added[2].existingAccount).toBe(true);
    expect(patchMembershipSettings).toHaveBeenCalledTimes(1);
    expect(patchMembershipSettings).toHaveBeenCalledWith(
      expect.anything(),
      'id-919000000001@phone.ventaiq.invalid',
      'org-1',
      { designation: 'Sales executive' },
    );
  });

  it('checks role, password and size before adding anyone', async () => {
    const { svc, addMember } = service();
    const one = [{ name: 'A', phone: '9000000001' }];
    await expect(svc.bulkAddMembers('o', { password: 'secret1', role: 'owner', members: one }, OWNER)).rejects.toThrow('Role must be');
    await expect(svc.bulkAddMembers('o', { password: '123', members: one }, OWNER)).rejects.toThrow('at least 6');
    await expect(svc.bulkAddMembers('o', { password: 'secret1', members: [] }, OWNER)).rejects.toThrow('at least one');
    const many = Array.from({ length: 51 }, (_, i) => ({ name: `P${i}`, phone: `90000${String(i).padStart(5, '0')}` }));
    await expect(svc.bulkAddMembers('o', { password: 'secret1', members: many }, OWNER)).rejects.toThrow('At most 50');
    expect(addMember).not.toHaveBeenCalled();
  });
});
