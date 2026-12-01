import { ForbiddenException } from '@nestjs/common';
import {
  assertBrainAccess,
  brainRoleKind,
  brainVisibleSet,
  canClearMemory,
  canEditMemory,
  managerSetOf,
  seesUsd,
} from './assistant-brain.guard.js';

const members = [
  { userId: 'owner', reportsToUserId: null },
  { userId: 'mgr', reportsToUserId: 'owner' },
  { userId: 'a1', reportsToUserId: 'mgr' },
  { userId: 'a2', reportsToUserId: null },
  { userId: 'a3', reportsToUserId: 'other' },
];
const teams = [{ memberUserIds: ['a2', 'mgr'], leadUserId: 'mgr' }];

describe('brain access matrix', () => {
  it('maps roles, treating the null-membership super admin as a director', () => {
    expect(brainRoleKind('owner')).toBe('director');
    expect(brainRoleKind('super_admin')).toBe('director');
    expect(brainRoleKind('Admin')).toBe('director');
    expect(brainRoleKind('manager')).toBe('manager');
    expect(brainRoleKind('agent')).toBe('agent');
    expect(brainRoleKind(undefined)).toBe('agent');
  });

  it('manager set = reports-to + led teams, never self', () => {
    expect([...managerSetOf('mgr', members, teams)].sort()).toEqual(['a1', 'a2']);
  });

  it('director sees everyone, manager their set + self, agent self only', () => {
    expect(brainVisibleSet({ userId: 'owner', role: 'owner' }, members, teams)).toBe('all');
    expect([...(brainVisibleSet({ userId: 'mgr', role: 'manager' }, members, teams) as Set<string>)].sort()).toEqual(['a1', 'a2', 'mgr']);
    expect([...(brainVisibleSet({ userId: 'a1', role: 'agent' }, members, teams) as Set<string>)]).toEqual(['a1']);
  });

  it('assertBrainAccess throws 403 outside the set', () => {
    const mgr = { userId: 'mgr', role: 'manager' };
    const set = brainVisibleSet(mgr, members, teams);
    expect(() => assertBrainAccess(mgr, 'a1', set)).not.toThrow();
    expect(() => assertBrainAccess(mgr, 'a3', set)).toThrow(ForbiddenException);
    const agent = { userId: 'a1', role: 'agent' };
    expect(() => assertBrainAccess(agent, 'a1', brainVisibleSet(agent, members, teams))).not.toThrow();
    expect(() => assertBrainAccess(agent, 'a2', brainVisibleSet(agent, members, teams))).toThrow(ForbiddenException);
    expect(() => assertBrainAccess({ userId: 'x', role: 'super_admin' }, 'a3', 'all')).not.toThrow();
  });

  it('memory edit honours memberMemoryEdit for agents only', () => {
    const agent = { userId: 'a1', role: 'agent' };
    expect(canEditMemory(agent, 'a1', new Set(['a1']), true)).toBe(true);
    expect(canEditMemory(agent, 'a1', new Set(['a1']), false)).toBe(false);
    expect(canEditMemory({ userId: 'mgr', role: 'manager' }, 'a1', new Set(['a1', 'mgr']), false)).toBe(true);
    expect(canEditMemory({ userId: 'mgr', role: 'manager' }, 'a3', new Set(['a1', 'mgr']), true)).toBe(false);
    expect(canEditMemory({ userId: 'owner', role: 'owner' }, 'a3', 'all', false)).toBe(true);
  });

  it('clear-all is director or self; USD hidden from agents', () => {
    expect(canClearMemory({ userId: 'mgr', role: 'manager' }, 'a1')).toBe(false);
    expect(canClearMemory({ userId: 'a1', role: 'agent' }, 'a1')).toBe(true);
    expect(canClearMemory({ userId: 'owner', role: 'owner' }, 'a1')).toBe(true);
    expect(seesUsd({ userId: 'a1', role: 'agent' })).toBe(false);
    expect(seesUsd({ userId: 'mgr', role: 'manager' })).toBe(true);
  });
});
