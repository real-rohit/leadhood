import { normalizeTaskEngineSettings } from '../task-engine-settings.service.js';
import {
  cleanSolutions,
  nextDigestTime,
  routeHelpSlip,
} from './help-slip.util.js';

describe('cleanSolutions', () => {
  it('needs the required number of distinct solutions', () => {
    expect(() => cleanSolutions(['a', 'b'], 3)).toThrow(/3 different/);
    expect(() => cleanSolutions(['a', 'A ', 'b'], 3)).toThrow(/2 so far/);
    expect(cleanSolutions([' a ', 'b', 'c', ''], 3)).toEqual(['a', 'b', 'c']);
    expect(cleanSolutions([], 0)).toEqual([]);
    expect(() => cleanSolutions(undefined, 1)).toThrow(/one solution/);
  });
});

describe('routeHelpSlip', () => {
  const owners = ['owner'];

  it('category solver with its own fallback and time', () => {
    const s = normalizeTaskEngineSettings({
      roles: { pcUserIds: ['pc'] },
      helpSlip: {
        categories: [
          {
            label: 'Maal khatam',
            solverUserIds: ['purchase'],
            answerWithinHours: 3,
            fallbackUserIds: ['plant'],
          },
        ],
      },
    });
    const r = routeHelpSlip(s, s.helpSlip.categories[0], null, owners);
    expect(r).toEqual({
      solvers: ['purchase'],
      answerWithinHours: 3,
      fallbackChain: [['plant']],
    });
  });

  it('no fallback set → PC, then owner (default)', () => {
    const s = normalizeTaskEngineSettings({
      roles: { pcUserIds: ['pc'] },
      helpSlip: {
        categories: [
          { label: 'X', solverUserIds: ['a'], answerWithinHours: 4 },
        ],
      },
    });
    expect(
      routeHelpSlip(s, s.helpSlip.categories[0], null, owners).fallbackChain,
    ).toEqual([['pc'], ['owner']]);
  });

  it('the person the doer picked wins; the PC level is skipped when the PC is the solver', () => {
    const s = normalizeTaskEngineSettings({ roles: { pcUserIds: ['pc'] } });
    const picked = routeHelpSlip(s, null, 'someone', owners);
    expect(picked.solvers).toEqual(['someone']);
    const noCat = routeHelpSlip(s, null, null, owners);
    expect(noCat.solvers).toEqual(['pc']);
    expect(noCat.fallbackChain).toEqual([['owner']]);
  });

  it('nobody set up at all → owners solve it, no empty levels', () => {
    const s = normalizeTaskEngineSettings({});
    const r = routeHelpSlip(s, null, null, owners);
    expect(r.solvers).toEqual(['owner']);
    expect(r.fallbackChain).toEqual([]);
    expect(r.answerWithinHours).toBe(2);
  });
});

describe('nextDigestTime', () => {
  const IST = 'Asia/Kolkata';
  it('next time today, else the first one tomorrow', () => {
    const morning = new Date('2026-10-15T04:00:00.000Z'); // 09:30 IST
    expect(nextDigestTime(['12:00', '17:00'], morning, IST)).toEqual({
      at: '12:00',
      tomorrow: false,
    });
    const evening = new Date('2026-10-15T13:00:00.000Z'); // 18:30 IST
    expect(nextDigestTime(['17:00', '12:00'], evening, IST)).toEqual({
      at: '12:00',
      tomorrow: true,
    });
    expect(nextDigestTime([], morning, IST)).toBeNull();
  });
});
