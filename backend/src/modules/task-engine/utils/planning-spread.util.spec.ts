import { countPerDay, spreadDates } from './planning.util.js';
import { addDaysToKey } from '../../../shared/utils/org-timezone.util.js';

const always = () => true;

describe('spreadDates', () => {
  it('puts everything on the first day without a limit', () => {
    expect(spreadDates('2026-11-02', 3, null, {}, always, addDaysToKey)).toEqual(
      ['2026-11-02', '2026-11-02', '2026-11-02'],
    );
  });

  it('fills each day up to the limit, counting what is already planned', () => {
    const used = { '2026-11-02': 1 };
    expect(spreadDates('2026-11-02', 4, 2, used, always, addDaysToKey)).toEqual(
      ['2026-11-02', '2026-11-03', '2026-11-03', '2026-11-04'],
    );
  });

  it('skips closed days after the first', () => {
    const open = (d: string) => d !== '2026-11-03';
    expect(spreadDates('2026-11-02', 2, 1, {}, open, addDaysToKey)).toEqual([
      '2026-11-02',
      '2026-11-04',
    ]);
  });

  it('gives up when there is no room', () => {
    expect(spreadDates('2026-11-02', 1, 1, {}, () => false, addDaysToKey)).toEqual(
      ['2026-11-02'],
    );
    expect(
      spreadDates('2026-11-02', 2, 1, {}, () => false, addDaysToKey),
    ).toBeNull();
  });

  it('counts per day', () => {
    expect(countPerDay(['a', 'a', 'b'])).toEqual([
      { date: 'a', count: 2 },
      { date: 'b', count: 1 },
    ]);
  });
});
