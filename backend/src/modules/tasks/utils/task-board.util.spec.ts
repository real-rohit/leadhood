import {
  classifyBoardSegment,
  leadSourceLabel,
  orgDayBounds,
  parseBoardKind,
  parseBoardTab,
} from './task-board.util';

const IST = 'Asia/Kolkata';

describe('tasks board (mobile)', () => {
  it('business day follows the org timezone, not UTC', () => {
    // 20:00 UTC on Oct 14 is already 01:30 on Oct 15 in India.
    const { dayStart, dayEnd } = orgDayBounds(new Date('2026-10-14T20:00:00Z'), IST);
    expect(dayStart.toISOString()).toBe('2026-10-14T18:30:00.000Z');
    expect(dayEnd.toISOString()).toBe('2026-10-15T18:30:00.000Z');
  });

  it('splits open tasks into today / overdue and leaves future ones out', () => {
    const bounds = orgDayBounds(new Date('2026-10-14T06:00:00Z'), IST);
    const open = (dueAt: string | null) => ({
      status: 'todo',
      dueAt: dueAt ? new Date(dueAt) : null,
      completedAt: null,
    });
    // Due this morning (already passed) is still today's work.
    expect(classifyBoardSegment(open('2026-10-14T03:00:00Z'), bounds)).toBe('today');
    expect(classifyBoardSegment(open(null), bounds)).toBe('today');
    expect(classifyBoardSegment(open('2026-10-13T18:29:00Z'), bounds)).toBe('overdue');
    expect(classifyBoardSegment(open('2026-10-15T18:30:00Z'), bounds)).toBeNull();
  });

  it('done today counts only completions since the day started', () => {
    const bounds = orgDayBounds(new Date('2026-10-14T06:00:00Z'), IST);
    const done = (completedAt: string) => ({
      status: 'done',
      dueAt: null,
      completedAt: new Date(completedAt),
    });
    expect(classifyBoardSegment(done('2026-10-13T19:00:00Z'), bounds)).toBe('done_today');
    expect(classifyBoardSegment(done('2026-10-13T18:00:00Z'), bounds)).toBeNull();
  });

  it('lead source label, with the IndiaMART tag as fallback', () => {
    expect(leadSourceLabel('meta_ctwa', [])).toEqual({
      key: 'meta_ctwa',
      label: 'Meta click-to-WhatsApp ad',
    });
    expect(leadSourceLabel(null, ['IndiaMART'])?.key).toBe('indiamart');
    expect(leadSourceLabel('sandbox', [])).toBeNull();
    expect(leadSourceLabel(null, null)).toBeNull();
  });

  it('unknown tab/kind fall back safely', () => {
    expect(parseBoardTab('MCP')).toBeNull();
    expect(parseBoardTab('Office')).toBe('office');
    expect(parseBoardTab('all')).toBe('all');
    expect(parseBoardKind('weird')).toBe('all');
  });
});
