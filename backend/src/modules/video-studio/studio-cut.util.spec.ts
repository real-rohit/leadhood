import {
  STUDIO_MIN_CUT_MS,
  buildArollCuts,
  markFillers,
  normalizeWord,
  remapWords,
} from './studio-cut.util';
import type { StudioTakePlan, StudioWord } from './studio.types';

/** Words from "text@start-end" pieces (seconds). */
function words(...items: Array<[string, number, number]>): StudioWord[] {
  return items.map(([w, start, end]) => ({ w, start, end }));
}
const fillersOf = (list: StudioWord[]) =>
  list.filter((w) => w.filler).map((w) => w.w);

const AUTO = {
  fillers: true,
  silences: true,
  maxSilenceSec: 0.6,
  aggressiveness: 'normal' as const,
};

function planOf(
  ...lines: Array<[string, string, number, number]>
): StudioTakePlan {
  return {
    bestTakeId: lines[0]?.[1] ?? null,
    lines: lines.map(([lineId, takeId, start, end]) => ({
      lineId,
      takeId,
      start,
      end,
      confidence: 1,
    })),
  };
}

describe('normalizeWord', () => {
  it('lower-cases and strips punctuation', () => {
    expect(normalizeWord('Um,')).toBe('um');
    expect(normalizeWord("Don't!")).toBe("don't");
    expect(normalizeWord('मतलब,')).toBe('मतलब');
  });
});

describe('markFillers', () => {
  it('flags um / uh / erm / hmm and keeps length and order', () => {
    const input = words(
      ['Um,', 0, 0.3],
      ['our', 0.4, 0.6],
      ['uh', 0.7, 0.9],
      ['marble', 1, 1.5],
      ['Hmm.', 1.6, 1.9],
      ['erm', 2, 2.2],
    );
    const out = markFillers(input, 'en');
    expect(out).toHaveLength(input.length);
    expect(fillersOf(out)).toEqual(['Um,', 'uh', 'Hmm.', 'erm']);
    expect(input.every((w) => w.filler === undefined)).toBe(true); // not mutated
  });

  it('flags a loose "you know" but not "do you know"', () => {
    const loose = markFillers(
      words(
        ['It', 0, 0.2],
        ['is,', 0.25, 0.4],
        ['you', 0.7, 0.8],
        ['know,', 0.8, 1],
        ['strong', 1.3, 1.7],
      ),
    );
    expect(fillersOf(loose)).toEqual(['you', 'know,']);

    const real = markFillers(
      words(
        ['Do', 0, 0.2],
        ['you', 0.5, 0.6],
        ['know', 0.6, 0.8],
        ['the', 1.1, 1.2],
        ['price', 1.2, 1.6],
      ),
    );
    expect(fillersOf(real)).toEqual([]);

    const flowing = markFillers(
      words(
        ['and', 0, 0.2],
        ['you', 0.22, 0.3],
        ['know', 0.32, 0.5],
        ['it', 0.52, 0.6],
      ),
    );
    expect(fillersOf(flowing)).toEqual([]);
  });

  it('flags stuttered repeats, keeps the last one and emphatic repeats', () => {
    const out = markFillers(
      words(
        ['the', 0, 0.1],
        ['the', 0.15, 0.25],
        ['the', 0.3, 0.4],
        ['stone', 0.45, 0.8],
        ['is', 0.85, 0.95],
        ['very', 1, 1.2],
        ['very', 1.25, 1.45],
        ['good', 1.5, 1.8],
      ),
    );
    expect(out.map((w) => !!w.filler)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it('sees a stutter across a filler ("the um the")', () => {
    const out = markFillers(
      words(['the', 0, 0.1], ['um', 0.2, 0.4], ['the', 0.5, 0.6]),
    );
    expect(out.map((w) => !!w.filler)).toEqual([true, true, false]);
  });

  it('keeps Hindi doubling, but not doubled joining words', () => {
    const out = markFillers(
      words(
        ['alag', 0, 0.3],
        ['alag', 0.35, 0.65],
        ['design', 0.7, 1.1],
        ['hai', 1.15, 1.3],
        ['hai', 1.35, 1.5],
      ),
      'hi',
    );
    expect(out.map((w) => !!w.filler)).toEqual([
      false,
      false,
      false,
      true,
      false,
    ]);
  });

  it('flags matlab / toh / haan only between pauses', () => {
    const paused = markFillers(
      words(
        ['Granite', 0, 0.5],
        ['matlab', 0.9, 1.2],
        ['strong', 1.6, 2],
        ['toh', 2.4, 2.6],
        ['lijiye', 3, 3.4],
      ),
      'hi',
    );
    expect(fillersOf(paused)).toEqual(['matlab', 'toh']);

    const flowing = markFillers(
      words(
        ['iska', 0, 0.3],
        ['matlab', 0.32, 0.6],
        ['hai', 0.62, 0.8],
        ['haan', 0.85, 1],
        ['bilkul', 1.02, 1.4],
      ),
      'hi',
    );
    expect(fillersOf(flowing)).toEqual([]);
  });

  it('keeps a word that was already flagged', () => {
    const out = markFillers([
      { w: 'basically', start: 0, end: 0.4, filler: true },
    ]);
    expect(out[0].filler).toBe(true);
  });
});

describe('buildArollCuts', () => {
  it('drops a filler and never cuts inside a kept word', () => {
    const take = words(
      ['Hello', 1, 1.4],
      ['um', 1.5, 1.9],
      ['welcome', 2, 2.5],
      ['friends', 2.55, 3],
    );
    const cuts = buildArollCuts(planOf(['l1', 't1', 1, 3]), { t1: take }, AUTO);
    expect(cuts).toHaveLength(2);
    // First piece: starts with the lead padding, ends before the filler starts.
    expect(cuts[0]).toMatchObject({ takeId: 't1', lineId: 'l1', srcInMs: 920 });
    expect(cuts[0].srcOutMs).toBeGreaterThanOrEqual(1400);
    expect(cuts[0].srcOutMs).toBeLessThanOrEqual(1500);
    // Second piece: starts after the filler ends, holds both words.
    expect(cuts[1].srcInMs).toBeGreaterThanOrEqual(1900);
    expect(cuts[1].srcInMs).toBeLessThanOrEqual(2000);
    expect(cuts[1].srcOutMs).toBe(3130);
    for (const c of cuts) {
      expect(c.srcOutMs - c.srcInMs).toBeGreaterThanOrEqual(STUDIO_MIN_CUT_MS);
      expect(Number.isInteger(c.srcInMs) && Number.isInteger(c.srcOutMs)).toBe(
        true,
      );
    }
  });

  it('cuts a silence longer than maxSilenceSec and keeps a short pause', () => {
    const take = words(
      ['Italian', 0.5, 1],
      ['marble', 1.3, 1.8], // 0.3 s pause: kept
      ['arrived', 3.3, 3.9], // 1.5 s pause: cut
      ['today', 3.95, 4.4],
    );
    const cuts = buildArollCuts(
      planOf(['l1', 't1', 0.5, 4.4]),
      { t1: take },
      AUTO,
    );
    expect(cuts).toHaveLength(2);
    expect(cuts[0].srcInMs).toBe(420);
    expect(cuts[0].srcOutMs).toBe(1930);
    expect(cuts[1].srcInMs).toBe(3220);
    expect(cuts[1].srcOutMs).toBe(4530);
  });

  it('pads less when the cut is tight', () => {
    const take = words(['Hello', 1, 1.6], ['there', 1.65, 2.2]);
    const plan = planOf(['l1', 't1', 1, 2.2]);
    const len = (aggressiveness: 'gentle' | 'normal' | 'tight') => {
      const [c] = buildArollCuts(
        plan,
        { t1: take },
        { ...AUTO, aggressiveness },
      );
      return c.srcOutMs - c.srcInMs;
    };
    expect(len('gentle')).toBeGreaterThan(len('normal'));
    expect(len('normal')).toBeGreaterThan(len('tight'));
  });

  it('does not play the gap between two lines twice', () => {
    const take = words(
      ['Line', 0, 0.5],
      ['one', 0.55, 1],
      ['line', 1.1, 1.6],
      ['two', 1.65, 2.1],
    );
    const cuts = buildArollCuts(
      planOf(['l1', 't1', 0, 1], ['l2', 't1', 1.1, 2.1]),
      { t1: take },
      AUTO,
    );
    expect(cuts.map((c) => c.lineId)).toEqual(['l1', 'l2']);
    expect(cuts[0].srcOutMs).toBeLessThanOrEqual(cuts[1].srcInMs);
    expect(cuts[0].srcOutMs).toBe(1050);
    expect(cuts[1].srcInMs).toBe(1050);
  });

  it('follows the plan across takes, in plan order', () => {
    const cuts = buildArollCuts(
      planOf(['l1', 't2', 4, 5], ['l2', 't1', 0, 1]),
      {
        t1: words(['Second', 0, 0.5], ['line', 0.55, 1]),
        t2: words(['First', 4, 4.5], ['line', 4.55, 5]),
      },
      AUTO,
    );
    expect(cuts.map((c) => [c.lineId, c.takeId])).toEqual([
      ['l1', 't2'],
      ['l2', 't1'],
    ]);
  });

  it('grows a short piece to 400 ms, or joins it to its neighbour', () => {
    // "Hi" is 150 ms, alone between two long silences: it grows.
    const lone = buildArollCuts(
      planOf(['l1', 't1', 2, 2.15]),
      { t1: words(['Start', 0, 0.5], ['Hi', 2, 2.15], ['later', 4, 4.5]) },
      AUTO,
    );
    expect(lone).toHaveLength(1);
    expect(lone[0].srcOutMs - lone[0].srcInMs).toBeGreaterThanOrEqual(
      STUDIO_MIN_CUT_MS,
    );
    expect(lone[0].srcInMs).toBeLessThanOrEqual(2000);
    expect(lone[0].srcOutMs).toBeGreaterThanOrEqual(2150);

    // "a" (100 ms) squeezed between a filler and a kept word: joins the next piece.
    const squeezed = buildArollCuts(
      planOf(['l1', 't1', 0, 2.2]),
      {
        t1: words(
          ['We', 0, 0.2],
          ['sell', 0.22, 0.6],
          ['um', 0.62, 0.9],
          ['a', 0.9, 1],
          ['uh', 1, 1.3],
          ['lot', 1.3, 1.6],
          ['here', 1.62, 2.2],
        ),
      },
      AUTO,
    );
    for (const c of squeezed) {
      expect(c.srcOutMs - c.srcInMs).toBeGreaterThanOrEqual(STUDIO_MIN_CUT_MS);
    }
    for (let i = 1; i < squeezed.length; i++) {
      expect(squeezed[i].srcInMs).toBeGreaterThanOrEqual(
        squeezed[i - 1].srcOutMs,
      );
    }
  });

  it('uses the planned range when the take has no words or cutting is off', () => {
    const plan = planOf(['l1', 't1', 1, 3]);
    expect(buildArollCuts(plan, {}, AUTO)).toEqual([
      { takeId: 't1', srcInMs: 1000, srcOutMs: 3000, lineId: 'l1' },
    ]);
    const take = words(['Hello', 1.2, 1.6], ['um', 1.7, 1.9], ['all', 2, 2.5]);
    expect(
      buildArollCuts(
        plan,
        { t1: take },
        { ...AUTO, fillers: false, silences: false },
      ),
    ).toEqual([{ takeId: 't1', srcInMs: 1000, srcOutMs: 3000, lineId: 'l1' }]);
  });

  it('keeps silences when only fillers are cut', () => {
    const take = words(
      ['Hello', 1.2, 1.6],
      ['all', 3.5, 4], // long pause stays
    );
    const cuts = buildArollCuts(
      planOf(['l1', 't1', 1, 4.2]),
      { t1: take },
      { ...AUTO, silences: false },
    );
    expect(cuts).toEqual([
      { takeId: 't1', srcInMs: 1000, srcOutMs: 4200, lineId: 'l1' },
    ]);
  });

  it('skips a line that is only fillers and a line with no length', () => {
    const cuts = buildArollCuts(
      planOf(['l1', 't1', 0, 0.5], ['l2', 't1', 2, 2], ['l3', 't1', 3, 4]),
      { t1: words(['um', 0, 0.5], ['Real', 3, 3.5], ['words', 3.55, 4]) },
      AUTO,
    );
    expect(cuts.map((c) => c.lineId)).toEqual(['l3']);
  });
});

describe('remapWords', () => {
  it('moves kept words to output time and leaves fillers out', () => {
    const take = words(
      ['Hello', 1, 1.4],
      ['um', 1.5, 1.9],
      ['welcome', 2, 2.5],
      ['friends', 2.55, 3],
    );
    const cuts = buildArollCuts(planOf(['l1', 't1', 1, 3]), { t1: take }, AUTO);
    const marked = { t1: markFillers(take) };
    const out = remapWords(cuts, marked);
    expect(out.map((w) => w.text)).toEqual(['Hello', 'welcome', 'friends']);
    expect(out[0].startMs).toBe(1000 - cuts[0].srcInMs);
    const firstLen = cuts[0].srcOutMs - cuts[0].srcInMs;
    expect(out[1].startMs).toBe(firstLen + (2000 - cuts[1].srcInMs));
    for (let i = 0; i < out.length; i++) {
      expect(out[i].endMs).toBeGreaterThan(out[i].startMs);
      if (i) expect(out[i].startMs).toBeGreaterThanOrEqual(out[i - 1].endMs);
    }
    // Unmarked words give the same result: the filler sits in a removed part.
    expect(remapWords(cuts, { t1: take })).toEqual(out);
  });

  it('works across takes and ignores empty cuts', () => {
    const out = remapWords(
      [
        { takeId: 't2', srcInMs: 4000, srcOutMs: 5000, lineId: 'l1' },
        { takeId: 't1', srcInMs: 500, srcOutMs: 500, lineId: 'x' },
        { takeId: 't1', srcInMs: 0, srcOutMs: 1000, lineId: 'l2' },
      ],
      {
        t1: words(['two', 0.2, 0.6]),
        t2: words(['one', 4.1, 4.6], ['other', 9, 9.5]),
      },
    );
    expect(out).toEqual([
      { text: 'one', startMs: 100, endMs: 600 },
      { text: 'two', startMs: 1200, endMs: 1600 },
    ]);
  });
});
