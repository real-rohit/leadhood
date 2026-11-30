import {
  taskLoadBriefBlock,
  type TaskLoadBriefInput,
} from './task-load-brief.util.js';

const base = (o: Partial<TaskLoadBriefInput> = {}): TaskLoadBriefInput => ({
  windowStart: new Date('2026-11-10T18:30:00.000Z'), // 00:00 IST
  timeZone: 'Asia/Kolkata',
  settings: { dailyCap: 40, members: {} },
  members: [
    { name: 'Shifa', cap: 40, assignedToday: 41, capFull: true },
    { name: 'Priyanka', cap: 40, assignedToday: 40, capFull: true },
    { name: 'Iliyas', cap: 40, assignedToday: 12, capFull: false },
  ],
  totals: {
    overflow: 3,
    fallback: 1,
    unassignedOpen: 2,
    given: 95,
    done: 35,
    open: 60,
  },
  ...o,
});

describe('Morning Brief "Task load today" (audit R8 fix)', () => {
  it("the header ring counts the same tasks as the lines: done / open of today's automatic sales tasks", () => {
    const b = taskLoadBriefBlock(base(), 'english', 12)!;
    expect(b.title).toBe('Task load today');
    expect(b.done).toBe(35);
    expect(b.pending).toBe(60);
    expect(b.lines[0]).toBe(
      'Today since 00:00: 95 automatic sales tasks, 35 done, 60 open',
    );
  });

  it('says "over the limit" (not "reached") when an agent went past the cap, and labels both as today', () => {
    const b = taskLoadBriefBlock(base(), 'english', 12)!;
    expect(b.lines).toContain(
      'Shifa is over the daily limit today (41 of 40): nobody else was free to take more',
    );
    expect(b.lines).toContain(
      'Priyanka reached the daily limit today (40 of 40)',
    );
    expect(b.lines.some((l) => l.startsWith('Iliyas'))).toBe(false);
    expect(b.lines).toContain(
      '2 sales tasks from today still have nobody assigned',
    );
  });

  it('the window label shows when counting started (cap switched on later today)', () => {
    const b = taskLoadBriefBlock(
      base({ windowStart: new Date('2026-11-10T20:22:00.000Z') }),
      'english',
      12,
    )!;
    expect(b.lines[0]).toMatch(/^Today since 01:52:/);
  });

  it('hidden when no cap is on and nothing overflowed, fell back or is unassigned', () => {
    expect(
      taskLoadBriefBlock(
        base({
          settings: { dailyCap: null, members: {} },
          totals: {
            overflow: 0,
            fallback: 0,
            unassignedOpen: 0,
            given: 9,
            done: 1,
            open: 8,
          },
        }),
        'english',
        12,
      ),
    ).toBeNull();
  });

  it('Hinglish and Hindi come from the message file', () => {
    expect(taskLoadBriefBlock(base(), 'hinglish', 12)!.title).toBe(
      'Aaj ka task load',
    );
    expect(taskLoadBriefBlock(base(), 'hindi', 12)!.title).toBe(
      'आज का काम का भार',
    );
  });
});
