import {
  aiAgentChangedKeys,
  inManagerSet,
  managerKeysOnly,
  memberEventKind,
  memberMetaAfter,
  selfPatchProblem,
} from './member-ai-agent.util.js';

describe('member-ai-agent.util', () => {
  const teams = [{ leadUserId: 'mgr', memberUserIds: ['a1', 'a2'] }, { leadUserId: 'other', memberUserIds: ['a3'] }];

  it('inManagerSet: reports-to or a team they lead, never themself', () => {
    expect(inManagerSet('mgr', { userId: 'a1', reportsToUserId: null }, teams)).toBe(true);
    expect(inManagerSet('mgr', { userId: 'a9', reportsToUserId: 'mgr' }, teams)).toBe(true);
    expect(inManagerSet('mgr', { userId: 'a3', reportsToUserId: null }, teams)).toBe(false);
    expect(inManagerSet('mgr', { userId: 'mgr', reportsToUserId: 'mgr' }, teams)).toBe(false);
  });

  it('managerKeysOnly: aiAgentSchedules / aiAgentQuiet only', () => {
    expect(managerKeysOnly(['aiAgentSchedules'])).toBe(true);
    expect(managerKeysOnly(['aiAgentSchedules', 'aiAgentQuiet'])).toBe(true);
    expect(managerKeysOnly(['aiAgentSchedules', 'aiAgent'])).toBe(false);
    expect(managerKeysOnly([])).toBe(false);
  });

  it('selfPatchProblem: SELF_APP_KEYS only, quiet ≤ 7 days', () => {
    const now = Date.parse('2026-11-03T00:00:00Z');
    expect(selfPatchProblem({ aiAgentSounds: false, aiAgentMotion: 'off' }, now)).toBeNull();
    expect(selfPatchProblem({ aiAgentSendDirect: true }, now)).toMatch(/aiAgentSendDirect/);
    expect(selfPatchProblem({ aiAgentSchedules: {} }, now)).toMatch(/aiAgentSchedules/);
    expect(selfPatchProblem({ aiAgentMeta: {} }, now)).toMatch(/aiAgentMeta/);
    expect(selfPatchProblem({ aiAgentQuiet: { going_cold: { until: '2026-12-01T00:00:00Z' } } }, now)).toMatch(/7 days/);
    expect(selfPatchProblem({}, now)).toMatch(/Nothing/);
    expect(selfPatchProblem([], now)).toMatch(/object/);
  });

  it('aiAgentChangedKeys + memberMetaAfter + event kind', () => {
    const keys = aiAgentChangedKeys(
      { aiAgent: true, aiAgentSounds: true, drawer: ['x'] },
      { aiAgent: true, aiAgentSounds: false, aiAgentSchedules: { edition: { on: false } }, drawer: ['y'] },
    );
    expect(keys).toEqual(['aiAgentSounds', 'aiAgentSchedules']);
    expect(memberMetaAfter({ aiAgent: { byUserId: 'o', at: 't0' }, bad: 1 }, keys, 'u', 't1')).toEqual({
      aiAgent: { byUserId: 'o', at: 't0' },
      aiAgentSounds: { byUserId: 'u', at: 't1' },
      aiAgentSchedules: { byUserId: 'u', at: 't1' },
    });
    expect(memberEventKind('aiAgentSchedules')).toBe('schedule_toggled');
    expect(memberEventKind('aiAgentSounds')).toBe('setting_changed');
  });
});
