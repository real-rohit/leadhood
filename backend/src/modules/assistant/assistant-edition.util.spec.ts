import {
  EDITION_SECTIONS,
  editionTopThree,
  editionWindows,
  instructionLine,
  isoWeekKey,
  nightlyPrepOf,
  orderEdition,
  pickDontLose,
} from './assistant-edition.util.js';
import type { AssistantBlock } from './assistant.types.js';

const chips = (t: string): AssistantBlock => ({ type: 'chips', items: [t] });

describe('orderEdition', () => {
  it('keeps the fixed section order whatever order the sections were built in, skipping empties', () => {
    const blocks = orderEdition({
      chips: chips('chips'),
      recap: { type: 'recap', title: 'recap', done: 0, pending: 0, lines: [] },
      top: { type: 'leads', title: 'top', leads: [] },
      masthead: { type: 'edition', day: '2026-11-03', title: 'Tuesday', subtitle: '' },
      handoff: [{ type: 'leads', title: 'handoff', leads: [] }],
      autopilot: null,
      waiting: undefined,
      plan: { type: 'plan', title: 'plan', items: [] },
    });
    expect(blocks.map((b) => b.type)).toEqual(['edition', 'leads', 'leads', 'plan', 'recap', 'chips']);
    expect((blocks[1] as any).title).toBe('top');
    expect((blocks[2] as any).title).toBe('handoff');
  });

  it('lists Top 3 before Handed to you, Autopilot before the plan, Don\'t lose after Waiting', () => {
    const i = (s: string) => EDITION_SECTIONS.indexOf(s as any);
    expect(i('top')).toBeLessThan(i('handoff'));
    expect(i('handoff')).toBeLessThan(i('instructions'));
    expect(i('autopilot')).toBeLessThan(i('plan'));
    expect(i('waiting')).toBeLessThan(i('dontLose'));
    expect(i('dontLose')).toBeLessThan(i('pulse'));
    expect(i('coach')).toBeLessThan(i('chips'));
  });
});

describe('editionTopThree (shares the today-line scorer)', () => {
  it('uses the today line items in their order when present, capped at 3, one per lead', () => {
    const top = editionTopThree({
      todayLine: {
        line: 'First: …',
        items: [
          { leadId: 'a', displayName: 'A', reason: 'quote waiting 2 d' },
          { leadId: 'b', displayName: 'B', reason: 'boss' },
          { leadId: 'a', displayName: 'A', reason: 'dup' },
          { leadId: 'c', displayName: 'C', reason: 'overdue' },
          { leadId: 'd', displayName: 'D', reason: 'x' },
        ],
      },
      fallback: [{ leadId: 'z', reason: 'fallback' }],
    });
    expect(top).toEqual([
      { leadId: 'a', reason: 'quote waiting 2 d' },
      { leadId: 'b', reason: 'boss' },
      { leadId: 'c', reason: 'overdue' },
    ]);
  });

  it('falls back to the edition order without a today line', () => {
    expect(editionTopThree({ todayLine: null, fallback: [{ leadId: 'x', reason: 'r' }, { leadId: 'x', reason: 'dup' }] })).toEqual([
      { leadId: 'x', reason: 'r' },
    ]);
  });
});

describe('instructionLine', () => {
  it('reads per-member counts from the last report, best first, first names only', () => {
    const line = instructionLine(
      {
        text: 'Call UAE leads',
        leadIds: ['1', '2', '3', '4', '5', '6', '7', '8'],
        report: {
          perMember: [
            { userId: 'p', name: 'Priya Sharma', touched: 2 },
            { userId: 'r', name: 'Rahul Verma', touched: 3 },
            { userId: 'z', name: 'Zero', touched: 0 },
          ],
        },
      },
      'english',
    );
    expect(line).toBe('Call UAE leads: 5/8 touched · Rahul 3, Priya 2');
  });

  it('uses the fallback count without a report, never more than the total', () => {
    expect(instructionLine({ text: 'Visit plan', leadIds: ['1', '2'] }, 'english', 1)).toBe('Visit plan: 1/2 touched');
    expect(instructionLine({ text: 'Visit plan', leadIds: ['1', '2'], report: { perMember: [{ userId: 'a', name: 'A', touched: 5 }] } }, 'english')).toMatch(
      /^Visit plan: 2\/2 touched/,
    );
    expect(instructionLine({ text: 'Be on time', leadIds: [] }, 'hinglish')).toBe('Be on time');
  });
});

describe('pickDontLose', () => {
  it('quotes first, then promises, then cold; skips leads shown higher up; caps', () => {
    const out = pickDontLose(
      [
        { leadId: 'c1', kind: 'cold', days: 6, at: 1 },
        { leadId: 'q2', kind: 'quote', days: 2, at: 5 },
        { leadId: 'q1', kind: 'quote', days: 4, at: 2 },
        { leadId: 'p1', kind: 'promise', text: 'Send catalogue by Monday', at: 3 },
        { leadId: 'top', kind: 'quote', days: 9, at: 0 },
      ],
      new Set(['top']),
      'english',
      3,
    );
    expect(out).toEqual([
      { leadId: 'q1', reason: 'Quote sent 4 d ago, no reply' },
      { leadId: 'q2', reason: 'Quote sent 2 d ago, no reply' },
      { leadId: 'p1', reason: 'You promised: Send catalogue by Monday' },
    ]);
  });
});

describe('editionWindows / nightlyPrepOf', () => {
  const s = { startHour: 9, endHour: 20 };

  it('nightly prep defaults to startHour − 2 and can be switched off or moved', () => {
    expect(nightlyPrepOf(s)).toEqual({ enabled: true, hour: 7 });
    expect(nightlyPrepOf({ startHour: 1 })).toEqual({ enabled: true, hour: 0 });
    expect(nightlyPrepOf({ ...s, nightlyPrep: { enabled: false, hour: 6 } })).toEqual({ enabled: false, hour: 6 });
    expect(nightlyPrepOf({ ...s, nightlyPrep: { enabled: true, hour: 99 } })).toEqual({ enabled: true, hour: 7 });
  });

  it('opens each window at its hour', () => {
    expect(editionWindows(s, 7, 2)).toMatchObject({ prep: true, morning: false, wrap: false, digest: false });
    expect(editionWindows(s, 9, 1)).toMatchObject({ prep: false, morning: true, coaching: true });
    expect(editionWindows(s, 9, 2)).toMatchObject({ morning: true, coaching: false });
    expect(editionWindows(s, 17, 2)).toMatchObject({ wrap: true, digest: false });
    expect(editionWindows(s, 19, 2)).toMatchObject({ wrap: true, digest: true });
    expect(editionWindows({ ...s, nightlyPrep: { enabled: false, hour: 7 } }, 7, 2).prep).toBe(false);
  });

  it('endHour 24 is clamped: the report pass starts at 22', () => {
    expect(editionWindows({ startHour: 9, endHour: 24 }, 21, 2).digest).toBe(false);
    expect(editionWindows({ startHour: 9, endHour: 24 }, 22, 2).digest).toBe(true);
  });
});

describe('isoWeekKey', () => {
  it('gives ISO weeks across a year boundary', () => {
    expect(isoWeekKey('2026-11-02')).toBe('2026-W45');
    expect(isoWeekKey('2026-11-08')).toBe('2026-W45');
    expect(isoWeekKey('2027-01-01')).toBe('2026-W53');
  });
});
