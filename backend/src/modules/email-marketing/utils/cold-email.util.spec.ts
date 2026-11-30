import {
  cleanSteps,
  coldContentProblems,
  coldSendingOn,
  contentForStep,
  guardTrip,
  inSendWindow,
  msUntilWindow,
  nextStepAt,
  startOfLocalDay,
  warmupCap,
} from './cold-email.util.js';

const IST = 'Asia/Kolkata';
// 2026-11-16 is a Monday. 05:00 UTC = 10:30 IST.
const mondayMorningIst = new Date('2026-11-16T05:00:00Z');

describe('cold email rules', () => {
  it('is off unless the server says on', () => {
    expect(coldSendingOn({} as any)).toBe(false);
    expect(coldSendingOn({ COLD_EMAIL_SENDING: 'true' } as any)).toBe(false);
    expect(coldSendingOn({ COLD_EMAIL_SENDING: ' ON ' } as any)).toBe(true);
  });

  it('warms up: 20 a day, +10 every 3 days, at most 100', () => {
    const start = new Date('2026-11-01T00:00:00Z');
    expect(warmupCap(null)).toBe(20);
    expect(warmupCap(start, new Date('2026-11-03T12:00:00Z'))).toBe(20);
    expect(warmupCap(start, new Date('2026-11-04T00:00:00Z'))).toBe(30);
    expect(warmupCap(start, new Date('2026-11-10T00:00:00Z'))).toBe(50);
    expect(warmupCap(start, new Date('2027-01-01T00:00:00Z'))).toBe(100);
  });

  it('sends on weekdays 10:00–18:00 local time only', () => {
    expect(inSendWindow(mondayMorningIst, IST)).toBe(true);
    expect(inSendWindow(new Date('2026-11-16T03:00:00Z'), IST)).toBe(false); // 08:30
    expect(inSendWindow(new Date('2026-11-16T12:30:00Z'), IST)).toBe(false); // 18:00
    expect(inSendWindow(new Date('2026-11-15T06:00:00Z'), IST)).toBe(false); // Sunday
    expect(msUntilWindow(mondayMorningIst, IST)).toBe(0);
    // Sunday 11:30 IST → Monday 10:00 IST is 22.5 h away; the wait lands inside the window.
    const sun = new Date('2026-11-15T06:00:00Z');
    const wait = msUntilWindow(sun, IST);
    expect(inSendWindow(new Date(sun.getTime() + wait), IST)).toBe(true);
    expect(wait).toBeLessThanOrEqual(23 * 3_600_000);
  });

  it('finds the start of the local day', () => {
    expect(startOfLocalDay(mondayMorningIst, IST).toISOString()).toBe('2026-11-15T18:30:00.000Z');
  });

  it('keeps cold mail plain: text-like blocks, one link at most', () => {
    expect(coldContentProblems([{ id: '1', type: 'text', body: 'Hi {{first_name}}' }])).toEqual([]);
    expect(coldContentProblems([{ id: '1', type: 'image', imageUrl: 'https://x.test/a.png' }])).toEqual(['cold_blocks']);
    expect(
      coldContentProblems([
        { id: '1', type: 'button', label: 'A', href: 'https://a.test' },
        { id: '2', type: 'button', label: 'B', href: 'https://b.test' },
      ]),
    ).toEqual(['cold_links']);
  });

  it('cleans follow-ups and picks the mail for each step', () => {
    const steps = cleanSteps([
      { afterDays: 1, subject: '', blocks: [{ type: 'text', body: 'Just checking in' }] },
      { afterDays: 99, subject: 'Last one', blocks: [{ type: 'text', body: 'Closing the loop' }] },
      { afterDays: 3, blocks: [{ type: 'text', body: 'third is dropped' }] },
      { afterDays: 3, blocks: [] },
    ]);
    expect(steps.map((s) => s.afterDays)).toEqual([2, 14]);
    const c = { subject: 'Marble for your lobby', preheader: 'p', blocks: [{ id: 'a', type: 'text', body: 'Hi' }], steps };
    expect(contentForStep(c, 0).subject).toBe('Marble for your lobby');
    expect(contentForStep(c, 1).subject).toBe('Re: Marble for your lobby');
    expect(contentForStep(c, 2).subject).toBe('Last one');
    const sent = new Date('2026-11-16T05:00:00Z');
    expect(nextStepAt(sent, 0, steps)?.toISOString()).toBe('2026-11-18T05:00:00.000Z');
    expect(nextStepAt(sent, 2, steps)).toBeNull();
  });

  it('trips on any complaint, or >3% bounces after 50 mails', () => {
    expect(guardTrip({ sent: 10, bounced: 5, complaints: 0 })).toBeNull();
    expect(guardTrip({ sent: 100, bounced: 3, complaints: 0 })).toBeNull();
    expect(guardTrip({ sent: 100, bounced: 4, complaints: 0 })).toBe('bounces');
    expect(guardTrip({ sent: 5, bounced: 0, complaints: 1 })).toBe('complaint');
  });
});
