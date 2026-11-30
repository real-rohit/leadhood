import { queryAnswers, type AnswerRow } from './answers-query.util.js';

const row = (a: Record<string, unknown>, day = '2026-10-01'): AnswerRow => ({
  submissionId: Math.random().toString(),
  submittedBy: 'u1',
  createdAt: new Date(`${day}T10:00:00Z`),
  answers: a,
});
const day = (d: Date) => d.toISOString().slice(0, 10);

describe('queryAnswers', () => {
  const rows = [
    row({ q: 'Alaska', w: '20' }),
    row({ q: 'Alaska', w: '10' }),
    row({ q: 'Galala', w: '' }, '2026-10-02'),
  ];
  it('groups and sums', () => {
    const r = queryAnswers(
      rows,
      { groupBy: 'q', measures: [{ op: 'count' }, { op: 'sum', field: 'w' }] },
      day,
    );
    expect(r.groups[0]).toMatchObject({ key: 'Alaska', values: [2, 30] });
    expect(r.groups[1]).toMatchObject({ key: 'Galala', values: [1, null] });
  });
  it('filters blanks and by day', () => {
    const r = queryAnswers(
      rows,
      { filters: [{ field: 'w', op: 'empty' }], groupBy: '@day' },
      day,
    );
    expect(r.matched).toBe(1);
    expect(r.groups[0].key).toBe('2026-10-02');
  });
});
