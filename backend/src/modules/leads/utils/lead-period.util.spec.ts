import { leadSourceBreakdownResult, resolveLeadPeriod } from './lead-period.util.js';

const TZ = 'Asia/Kolkata';
// Wed 18 Nov 2026, 10:00 IST.
const NOW = new Date('2026-11-18T04:30:00.000Z');

describe('resolveLeadPeriod (lead counts by source, org time)', () => {
  it('today is the org calendar day, not the UTC day', () => {
    const late = new Date('2026-11-17T19:00:00.000Z'); // 00:30 IST on the 18th
    const r = resolveLeadPeriod({ period: 'today' }, TZ, late);
    expect([r.fromDay, r.toDay]).toEqual(['2026-11-18', '2026-11-18']);
    expect(r.start.toISOString()).toBe('2026-11-17T18:30:00.000Z');
    expect(r.end.toISOString()).toBe('2026-11-18T18:30:00.000Z');
  });

  it('yesterday, this week (from Monday), this month, last month, last 7 days', () => {
    const d = (p: string) => {
      const r = resolveLeadPeriod({ period: p }, TZ, NOW);
      return [r.fromDay, r.toDay];
    };
    expect(d('yesterday')).toEqual(['2026-11-17', '2026-11-17']);
    expect(d('this_week')).toEqual(['2026-11-16', '2026-11-18']);
    expect(d('this_month')).toEqual(['2026-11-01', '2026-11-18']);
    expect(d('last_month')).toEqual(['2026-10-01', '2026-10-31']);
    expect(d('last_7_days')).toEqual(['2026-11-12', '2026-11-18']);
    expect(d('nonsense')).toEqual(['2026-11-18', '2026-11-18']);
  });

  it('from / to win over period, inclusive, swapped when reversed', () => {
    const r = resolveLeadPeriod({ period: 'today', from: '2026-11-10', to: '2026-11-05' }, TZ, NOW);
    expect([r.fromDay, r.toDay, r.period]).toEqual(['2026-11-05', '2026-11-10', 'custom']);
    expect(r.end.toISOString()).toBe('2026-11-10T18:30:00.000Z');
  });
});

describe('leadSourceBreakdownResult', () => {
  it('biggest first with labels, %, and a Meta ads total', () => {
    const range = resolveLeadPeriod({ period: 'this_week' }, TZ, NOW);
    const out = leadSourceBreakdownResult(
      [
        { source: 'whatsapp', count: 20 },
        { source: 'meta_form', count: 15 },
        { source: 'meta_ctwa', count: 5 },
        { source: 'indiamart', count: 10 },
        { source: 'manual', count: 0 },
      ],
      range,
      TZ,
    );
    expect(out.total).toBe(50);
    expect(out.metaAds).toBe(20);
    expect(out.sources.map((s) => [s.label, s.count, s.percent])).toEqual([
      ['WhatsApp', 20, 40],
      ['Meta form ad', 15, 30],
      ['IndiaMART', 10, 20],
      ['Meta click-to-WhatsApp ad', 5, 10],
    ]);
    expect(out.from).toBe('2026-11-16');
  });
});
