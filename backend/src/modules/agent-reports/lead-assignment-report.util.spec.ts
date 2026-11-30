import { foldLeadAssignmentReport } from './lead-assignment-report.util.js';

const TZ = 'Asia/Kolkata';

describe('foldLeadAssignmentReport', () => {
  it('counts first assign on that IST day only', () => {
    const first = new Date('2026-10-01T20:30:00.000Z'); // 2 Oct 02:00 IST
    const later = new Date('2026-10-02T06:00:00.000Z'); // 2 Oct 11:30 IST
    const folded = foldLeadAssignmentReport({
      timezone: TZ,
      from: new Date('2026-10-01T18:30:00.000Z'),
      to: new Date('2026-10-02T18:30:00.000Z'),
      names: new Map([['priya', 'Priyanka']]),
      assignments: [
        {
          leadId: 'l1',
          createdAt: first,
          assignedUserId: 'priya',
          source: 'csv_import',
          assignmentMode: 'auto',
        },
        {
          leadId: 'l1',
          createdAt: later,
          assignedUserId: 'other',
          source: null,
        },
      ],
      created: [],
    });
    expect(folded.totals.newlyAssigned).toBe(1);
    expect(folded.totals.reassigned).toBe(1);
    expect(folded.agents[0]).toMatchObject({
      userId: 'priya',
      fromAuto: 1,
      newlyAssigned: 1,
    });
    expect(folded.byDate[0].date).toBe('2026-10-02');
  });

  it('counts unassigned csv imports separately', () => {
    const at = new Date('2026-10-02T08:00:00.000Z');
    const folded = foldLeadAssignmentReport({
      timezone: TZ,
      from: new Date('2026-10-01T18:30:00.000Z'),
      to: new Date('2026-10-02T18:30:00.000Z'),
      names: new Map(),
      assignments: [],
      created: [{ leadId: 'u1', createdAt: at, source: 'csv_import' }],
    });
    expect(folded.totals.unassignedCreated).toBe(1);
    expect(folded.totals.newlyAssigned).toBe(0);
  });

  it('skips a first activity with no assignee so the real assign counts', () => {
    const empty = new Date('2026-10-01T20:30:00.000Z');
    const real = new Date('2026-10-01T20:31:00.000Z');
    const folded = foldLeadAssignmentReport({
      timezone: TZ,
      from: new Date('2026-10-01T18:30:00.000Z'),
      to: new Date('2026-10-02T18:30:00.000Z'),
      names: new Map([['priya', 'Priyanka']]),
      assignments: [
        { leadId: 'l1', createdAt: empty, assignedUserId: null },
        {
          leadId: 'l1',
          createdAt: real,
          assignedUserId: 'priya',
          source: 'csv_import',
        },
      ],
      created: [],
    });
    expect(folded.totals.newlyAssigned).toBe(1);
    expect(folded.totals.reassigned).toBe(0);
    expect(folded.agents[0].fromImport).toBe(1);
  });

  it('hides unassigned imports and foreign reassigns from a scoped agent', () => {
    const at = new Date('2026-10-02T08:00:00.000Z');
    const folded = foldLeadAssignmentReport({
      timezone: TZ,
      from: new Date('2026-10-01T18:30:00.000Z'),
      to: new Date('2026-10-02T18:30:00.000Z'),
      names: new Map([
        ['priya', 'Priyanka'],
        ['other', 'Other'],
      ]),
      assignments: [
        {
          leadId: 'l1',
          createdAt: at,
          assignedUserId: 'priya',
        },
        {
          leadId: 'l1',
          createdAt: new Date(at.getTime() + 1000),
          assignedUserId: 'other',
        },
        {
          leadId: 'l2',
          createdAt: new Date(at.getTime() + 2000),
          assignedUserId: null,
        },
      ],
      created: [{ leadId: 'u1', createdAt: at, source: 'csv_import' }],
      agentFilter: 'priya',
    });
    expect(folded.totals.unassignedCreated).toBe(0);
    expect(folded.totals.reassigned).toBe(0);
    expect(folded.totals.newlyAssigned).toBe(1);
  });
});
