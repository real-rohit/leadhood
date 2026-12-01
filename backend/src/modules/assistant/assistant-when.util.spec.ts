import { parseWhen } from './assistant-when.util.js';

const tz = 'Asia/Kolkata';
// Tuesday 3 Nov 2026, 10:00 IST
const now = new Date('2026-11-03T04:30:00Z');

describe('parseWhen', () => {
  it('kal shaam → tomorrow 18:00 org time', () => {
    expect(parseWhen('kal shaam', tz, now)).toMatchObject({ dayKey: '2026-11-04', hour: 18, minute: 0 });
  });
  it('Friday 11 → next Friday 11:00', () => {
    expect(parseWhen('Friday 11', tz, now)).toMatchObject({ dayKey: '2026-11-06', hour: 11 });
    expect(parseWhen('shukravar 4 baje', tz, now)).toMatchObject({ dayKey: '2026-11-06', hour: 16 });
  });
  it('after 3 days / 3 din baad / agle hafte', () => {
    expect(parseWhen('after 3 days', tz, now)?.dayKey).toBe('2026-11-06');
    expect(parseWhen('3 din baad', tz, now)?.dayKey).toBe('2026-11-06');
    expect(parseWhen('agle hafte', tz, now)?.dayKey).toBe('2026-11-10');
  });
  it('Devanagari: कल सुबह, परसों', () => {
    expect(parseWhen('कल सुबह', tz, now)).toMatchObject({ dayKey: '2026-11-04', hour: 10 });
    expect(parseWhen('परसों', tz, now)).toMatchObject({ dayKey: '2026-11-05', hour: 11 });
  });
  it('a bare time already past today rolls to tomorrow; a future one stays today', () => {
    expect(parseWhen('9 am', tz, now)?.dayKey).toBe('2026-11-04');
    expect(parseWhen('5 pm', tz, now)).toMatchObject({ dayKey: '2026-11-03', hour: 17 });
  });
  it('ISO date keeps the day; nothing readable → null', () => {
    expect(parseWhen('2026-11-20 15:30', tz, now)).toMatchObject({ dayKey: '2026-11-20', hour: 15, minute: 30 });
    expect(parseWhen('whenever', tz, now)).toBeNull();
    expect(parseWhen('', tz, now)).toBeNull();
  });
  it('"कल सुबह 9" keeps the morning hour (Unicode boundary, not ASCII \\b)', () => {
    expect(parseWhen('कल सुबह 7', tz, now)).toMatchObject({ dayKey: '2026-11-04', hour: 7 });
    expect(parseWhen('kal subah 7', tz, now)).toMatchObject({ dayKey: '2026-11-04', hour: 7 });
  });
  it('the follow-up chips parse in every language', () => {
    for (const t of ['Tomorrow 11', 'Kal 11', 'कल 11 बजे']) expect(parseWhen(t, tz, now)).toMatchObject({ dayKey: '2026-11-04', hour: 11 });
    for (const t of ['Tomorrow evening', 'Kal shaam', 'कल शाम']) expect(parseWhen(t, tz, now)).toMatchObject({ dayKey: '2026-11-04', hour: 18 });
    for (const t of ['Friday 11', 'शुक्रवार 11 बजे']) expect(parseWhen(t, tz, now)).toMatchObject({ dayKey: '2026-11-06', hour: 11 });
    for (const t of ['Next week', 'Agle hafte', 'अगले हफ़्ते']) expect(parseWhen(t, tz, now)?.dayKey).toBe('2026-11-10');
  });
  it('returns a UTC instant for the org wall time', () => {
    expect(parseWhen('kal 11', tz, now)?.iso).toBe('2026-11-04T05:30:00.000Z');
  });
});
