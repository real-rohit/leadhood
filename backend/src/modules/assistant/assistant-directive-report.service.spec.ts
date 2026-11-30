import { buildReportRows } from './assistant-directive-report.service.js';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const L = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;

describe('buildReportRows', () => {
  const row = { text: 'Call UAE leads', leadIds: [L(1), L(2), L(3)] };
  const reach = [
    { userId: U1, name: 'Rahul' },
    { userId: U2, name: 'Priya' },
  ];

  it('gives real per-member numbers and one line per member who did something', () => {
    const touched = new Map([
      [U1, { leads: new Set([L(1), L(2)]), calls: 2, messages: 1, stageMoves: 1 }],
    ]);
    const report = buildReportRows({ row, reach, touched, reads: [{ userId: U2, doneAt: new Date() }], lang: 'english' });
    expect(report.perMember).toEqual([
      { userId: U1, name: 'Rahul', touched: 2, total: 3, calls: 2, messages: 1, stageMoves: 1, done: false },
      { userId: U2, name: 'Priya', touched: 0, total: 3, calls: 0, messages: 0, stageMoves: 0, done: true },
    ]);
    expect(report.lines).toEqual(['Rahul: 2/3 leads · 2 calls · 1 messages', 'Priya: 0/3 leads · 0 calls · 0 messages']);
    expect(report.day).toBeNull();
  });

  it('adds the done line once every lead was touched by someone', () => {
    const touched = new Map([
      [U1, { leads: new Set([L(1), L(2)]), calls: 2, messages: 0, stageMoves: 0 }],
      [U2, { leads: new Set([L(3)]), calls: 1, messages: 0, stageMoves: 0 }],
    ]);
    const report = buildReportRows({ row, reach, touched, reads: [], lang: 'english', day: '2026-11-03' });
    expect(report.lines[report.lines.length - 1]).toBe('Done — every lead was worked on');
    expect(report.day).toBe('2026-11-03');
  });

  it('a member outside the touch map still appears with zeros (and no line)', () => {
    const report = buildReportRows({ row, reach, touched: new Map(), reads: [], lang: 'hinglish' });
    expect(report.perMember).toHaveLength(2);
    expect(report.lines).toEqual([]);
  });
});
