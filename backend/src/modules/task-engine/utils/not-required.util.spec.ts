import { normalizeTaskEngineSettings } from '../task-engine-settings.service.js';
import {
  isNotRequiredOpen,
  notRequiredAction,
  notRequiredDeciders,
  readNotRequired,
} from './not-required.util.js';

describe('notRequiredAction', () => {
  const confirm = { needsConfirm: true, whilePending: 'open_next' as const };

  it.each([
    ['off', confirm, 'refuse'],
    ['confirm_first', confirm, 'pending_wait'],
    ['confirm_first', { ...confirm, needsConfirm: false }, 'pending_wait'],
    ['allowed', confirm, 'pending_open_next'],
    ['allowed', { ...confirm, whilePending: 'wait' as const }, 'pending_wait'],
    ['allowed', { ...confirm, needsConfirm: false }, 'skip_now'],
    [null, confirm, 'pending_open_next'],
  ])('skip mode %s → %s', (mode, rules, expected) => {
    expect(notRequiredAction(mode as any, rules)).toBe(expected);
  });
});

describe('notRequiredDeciders', () => {
  it('uses the rule list, then the PC list, else nobody (managers decide)', () => {
    const base = normalizeTaskEngineSettings({});
    expect(notRequiredDeciders(base)).toEqual([]);
    const pc = normalizeTaskEngineSettings({ roles: { pcUserIds: ['pc'] } });
    expect(notRequiredDeciders(pc)).toEqual(['pc']);
    const own = normalizeTaskEngineSettings({
      roles: { pcUserIds: ['pc'] },
      notRequired: { confirmUserIds: ['x'] },
    });
    expect(notRequiredDeciders(own)).toEqual(['x']);
  });
});

describe('readNotRequired', () => {
  it('reads a valid record and rejects junk', () => {
    const rec = readNotRequired({
      notRequired: {
        status: 'pending',
        reason: 'r',
        by: 'u',
        at: 'now',
        movedOn: true,
      },
    });
    expect(rec?.status).toBe('pending');
    expect(isNotRequiredOpen(rec)).toBe(true);
    expect(readNotRequired({ notRequired: 'x' })).toBeNull();
    expect(readNotRequired(null)).toBeNull();
    expect(isNotRequiredOpen(null)).toBe(false);
  });
});

describe('Rules setup settings', () => {
  it('fills every rule with its default', () => {
    const s = normalizeTaskEngineSettings(undefined);
    expect(s.score.thresholds).toEqual({ greenMin: -10, yellowMin: -20 });
    expect(s.score.kinds.lead).toBe(true);
    expect(s.notRequired.whilePending).toBe('open_next');
    expect(s.notRequired.noReplyAction).toBe('escalate');
    expect(s.helpSlip.digestTimes).toEqual(['12:00', '17:00']);
    expect(s.helpSlip.requireSolutions).toBe(3);
    expect(s.delegation.freezeOnDone).toBe(true);
    expect(s.checklist.expireDaily).toBe(true);
    expect(s.commitment.lockOnSign).toBe(true);
  });

  it('drops bad values and keeps Yellow below Green', () => {
    const s = normalizeTaskEngineSettings({
      score: { thresholds: { greenMin: -15, yellowMin: -5 }, graceMinutes: -3 },
      notRequired: { whilePending: 'later', noReplyAction: 'x' },
      helpSlip: {
        digestTimes: ['25:00', '12:00'],
        categories: [
          { label: ' Maal khatam ', solverUserIds: ['a'] },
          { label: '' },
        ],
      },
    });
    expect(s.score.thresholds).toEqual({ greenMin: -15, yellowMin: -15 });
    expect(s.score.graceMinutes).toBe(0);
    expect(s.notRequired.whilePending).toBe('open_next');
    expect(s.notRequired.noReplyAction).toBe('escalate');
    expect(s.helpSlip.digestTimes).toEqual(['12:00']);
    expect(s.helpSlip.categories).toEqual([
      {
        label: 'Maal khatam',
        solverUserIds: ['a'],
        answerWithinHours: 4,
        fallbackUserIds: [],
      },
    ]);
  });
});
