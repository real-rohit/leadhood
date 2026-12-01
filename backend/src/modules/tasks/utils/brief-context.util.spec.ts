import { buildBriefSections, earlierTaskLine } from './brief-context.util';

const TZ = 'Asia/Kolkata';

describe('buildBriefSections (task brief: open work + team context)', () => {
  // The fixtures' due dates are in early November 2026: pin the clock so 'due' vs 'overdue' never depends on today.
  beforeAll(() => {
    jest.useFakeTimers({ now: new Date('2026-11-01T06:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
  });
  afterAll(() => {
    jest.useRealTimers();
  });

  it('is empty when there is nothing', () => {
    expect(buildBriefSections({ internalItems: [], commitments: { openTasks: [], followups: [], memory: {} }, earlierTasks: [] })).toEqual({
      openWork: '',
      teamContext: '',
    });
  });

  it('open work has no header; team context lists notes / calls then earlier tasks with their remarks', () => {
    const out = buildBriefSections({
      timeZone: TZ,
      internalItems: [
        { kind: 'note', text: 'Customer is price sensitive', at: '2026-10-28T08:00:00Z' },
        { kind: 'call', text: 'Phone call (outbound): agreed ₹230', at: '2026-10-29T08:00:00Z' },
      ],
      commitments: {
        openTasks: [{ title: 'Share Alaska White rate', status: 'todo', dueAt: '2026-11-03T08:00:00Z', assigneeName: 'Ravi' }],
        followups: [],
        memory: {},
      },
      earlierTasks: [
        { title: 'Send rate', status: 'done', completedAt: '2026-10-28T08:00:00Z', metadata: { completionRemark: 'sent ₹230 on WhatsApp' } },
        { title: 'Call back', status: 'todo', dueAt: '2026-11-05T08:00:00Z', metadata: { remarks: 'prefers evening' } },
        { title: 'Visit', status: 'in_progress' },
      ],
    });
    expect(out.openWork).toBe('- Our team\'s open task (due 3 Nov, Ravi): "Share Alaska White rate"');
    // Notes / calls are dated in org time so the brief's reader (and the memory) can order them.
    expect(out.teamContext.split('\n')).toEqual([
      '- Team note (28 Oct 13:30): Customer is price sensitive',
      '- Call (29 Oct 13:30): Phone call (outbound): agreed ₹230',
      '- 28 Oct "Send rate" (done) — completion remark: "sent ₹230 on WhatsApp"',
      '- due 5 Nov "Call back" (open) — remark: "prefers evening"',
      '- "Visit" (open)',
    ]);
  });

  it('caps earlier tasks at 5 lines of 120 chars', () => {
    const tasks = Array.from({ length: 8 }, (_, i) => ({
      title: `${i} ${'t'.repeat(200)}`,
      status: 'todo',
      metadata: { remarks: 'r'.repeat(100) },
    }));
    const out = buildBriefSections({ internalItems: [], commitments: { openTasks: [], followups: [], memory: {} }, earlierTasks: tasks });
    const lines = out.teamContext.split('\n');
    expect(lines).toHaveLength(5);
    expect(lines.every((l) => l.length <= 120)).toBe(true);
    expect(earlierTaskLine({ title: 'x', status: 'done' })).toBe('- "x" (done)');
  });
});
