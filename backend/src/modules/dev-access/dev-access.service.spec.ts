import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { DevAccessService } from './dev-access.service.js';

const ACTOR = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';

/** Every `select … limit` returns `row`; writes are recorded. */
function make(row: Record<string, unknown>) {
  const writes: string[] = [];
  const chain: any = { from: () => chain, where: () => chain, innerJoin: () => chain, leftJoin: () => chain, limit: async () => [row] };
  const db = {
    select: () => chain,
    update: () => {
      writes.push('update');
      return { set: () => ({ where: () => ({ returning: async () => [] }) }) };
    },
    insert: () => ({ values: async () => undefined }),
  };
  const config = { get: () => undefined };
  return { svc: new DevAccessService({ db } as any, config as any), writes };
}

describe('DevAccessService — platform owner (CTO) rules', () => {
  it('refuses a super admin who is not the platform owner', async () => {
    const { svc, writes } = make({ superAdmin: true, owner: false, status: 'active', id: OTHER, email: 'x@y' });
    await expect(svc.freezeUser({ userId: ACTOR }, OTHER, '')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.deleteUser({ userId: ACTOR }, OTHER, '')).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes).toEqual([]);
  });

  it('refuses Super Admin rights from the PIN gate even for the owner', async () => {
    const { svc } = make({ superAdmin: true, owner: true, status: 'active', id: OTHER, email: 'x@y' });
    await expect(svc.list({ userId: ACTOR, elevated: true })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('the CTO cannot freeze or delete their own account', async () => {
    const { svc, writes } = make({ superAdmin: true, owner: true, status: 'active', id: ACTOR, email: 'cto@x' });
    await expect(svc.freezeUser({ userId: ACTOR }, ACTOR, '')).rejects.toBeInstanceOf(BadRequestException);
    expect(writes).toEqual([]);
  });

  it('another platform owner cannot be frozen or deleted', async () => {
    const { svc, writes } = make({ superAdmin: true, owner: true, status: 'active', id: OTHER, email: 'o@x' });
    await expect(svc.freezeUser({ userId: ACTOR }, OTHER, '')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.deleteUser({ userId: ACTOR }, OTHER, '')).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes).toEqual([]);
  });
});
