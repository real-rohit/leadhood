import { ladderLevel, ladderRung } from './escalation.util.js';
import type { TaskEngineLadderStep } from '../../../core/database/schema/task_engine.js';

const ladder: TaskEngineLadderStep[] = [
  {
    afterHours: 48,
    notify: ['users'],
    userIds: ['pc'],
    channels: ['whatsapp'],
  },
  { afterHours: 0, notify: ['assignee'], channels: ['inapp'] },
  {
    afterHours: 72,
    notify: ['users'],
    userIds: ['owner'],
    channels: ['whatsapp'],
  },
  { afterHours: 24, notify: ['assignee'], channels: ['inapp', 'whatsapp'] },
];

describe('ladderLevel', () => {
  it('climbs the spec ladder 0 → 24 → 48 → 72 regardless of stored order', () => {
    expect(ladderLevel(0, ladder)).toBe(1);
    expect(ladderLevel(23, ladder)).toBe(1);
    expect(ladderLevel(24, ladder)).toBe(2);
    expect(ladderLevel(50, ladder)).toBe(3);
    expect(ladderLevel(500, ladder)).toBe(4);
  });

  it('is 0 before the first rung and with no ladder', () => {
    expect(
      ladderLevel(5, [
        { afterHours: 24, notify: ['assignee'], channels: ['inapp'] },
      ]),
    ).toBe(0);
    expect(ladderLevel(100, [])).toBe(0);
  });

  it('maps a level back to its rung', () => {
    expect(ladderRung(3, ladder)?.userIds).toEqual(['pc']);
    expect(ladderRung(0, ladder)).toBeNull();
    expect(ladderRung(9, ladder)).toBeNull();
  });
});
