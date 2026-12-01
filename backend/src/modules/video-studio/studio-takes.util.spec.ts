import {
  STUDIO_USABLE_TAKE_STATUSES,
  WHOLE_TAKE_REASON,
  cleanHeardWords,
  takeCanRetry,
  takeIsUsable,
  takesFailedMessage,
  transcriptMissing,
  findLineAttempts,
  lineWords,
  planTakes,
  scoreTake,
  scriptMatchRatio,
  scriptSpokenText,
  spreadScriptWords,
  type TakeForPlan,
} from './studio-takes.util';
import type {
  StudioScript,
  StudioTranscript,
  StudioWord,
} from './studio.types';

function script(lines: string[]): StudioScript {
  return {
    title: 'Test',
    hook: lines[0] ?? '',
    lines: lines.map((text, i) => ({
      id: `l${i + 1}`,
      text,
      estSeconds: 3,
    })),
    brollSlots: [],
    cta: '',
    hashtags: [],
    language: 'en',
    estSeconds: lines.length * 3,
  };
}

/** Words said one after another: 0.3 s each, 0.1 s apart, from `at`. "|1.5" adds a pause before the next word. */
function say(text: string, at = 0.5): StudioWord[] {
  const words: StudioWord[] = [];
  let t = at;
  for (const token of text.split(/\s+/).filter(Boolean)) {
    if (token.startsWith('|')) {
      t += Number(token.slice(1));
      continue;
    }
    words.push({
      w: token,
      start: Math.round(t * 100) / 100,
      end: Math.round((t + 0.3) * 100) / 100,
    });
    t += 0.4;
  }
  return words;
}

function transcript(words: StudioWord[]): StudioTranscript {
  return { words, text: words.map((w) => w.w).join(' ') };
}

function take(
  id: string,
  text: string,
  extra?: Pick<TakeForPlan, 'score' | 'takeNumber'>,
): TakeForPlan & { transcript: StudioTranscript } {
  const words = say(text);
  const durationSec = (words[words.length - 1]?.end ?? 0) + 1;
  return { ...extra, id, transcript: transcript(words), durationSec };
}

const LINES = [
  'Welcome to our marble showroom in Kishangarh.',
  'Today we have new Italian marble slabs.',
  'Every slab is checked by our team.',
  'Call us today to book your visit.',
];
const CLEAN = LINES.join(' ');

describe('studio-takes.util', () => {
  describe('words', () => {
    it('joins the script lines and normalises words', () => {
      const s = script(['Hello, World!', ' Namaste. ']);
      expect(scriptSpokenText(s)).toBe('Hello, World! Namaste.');
      expect(lineWords('Hello, World!')).toEqual(['hello', 'world']);
    });

    it('gives the share of script words heard in order', () => {
      const s = script(LINES);
      expect(scriptMatchRatio(say(CLEAN), s)).toBe(1);
      expect(scriptMatchRatio([], s)).toBe(0);
      const half = scriptMatchRatio(say(LINES.slice(0, 2).join(' ')), s);
      expect(half).toBeGreaterThan(0.4);
      expect(half).toBeLessThan(0.6);
    });
  });

  describe('cleanHeardWords', () => {
    it('keeps real words in time order inside the take', () => {
      const words = cleanHeardWords(
        [
          { w: ' two ', start: 1.004, end: 1.4 },
          { w: 'one', start: '0.2', end: 0.6 },
          { w: '', start: 2, end: 2.2 },
          { w: 'bad', start: 'x', end: 2 },
          { w: 'late', start: 11, end: 11.5 },
          { w: 'minus', start: -1, end: 0.1 },
          null,
        ],
        10,
      );
      expect(words).toEqual([
        { w: 'one', start: 0.2, end: 0.6 },
        { w: 'two', start: 1, end: 1.4 },
      ]);
    });

    it('repairs ends that overlap the next word, go backwards or pass the end', () => {
      const words = cleanHeardWords(
        [
          { w: 'a', start: 1, end: 2.5 },
          { w: 'b', start: 2, end: 1.5 },
          { w: 'c', start: 9.9, end: 12 },
        ],
        10,
      );
      expect(words).toEqual([
        { w: 'a', start: 1, end: 2 },
        { w: 'b', start: 2, end: 2.05 },
        { w: 'c', start: 9.9, end: 10 },
      ]);
    });

    it('returns nothing for a wrong answer shape', () => {
      expect(cleanHeardWords(null, 10)).toEqual([]);
      expect(cleanHeardWords({ words: [] }, 10)).toEqual([]);
    });
  });

  describe('spreadScriptWords', () => {
    it('spreads every script word in order inside the take', () => {
      const s = script(LINES);
      const words = spreadScriptWords(s, 20);
      expect(words.map((w) => w.w).join(' ')).toBe(CLEAN);
      expect(words[0].start).toBeGreaterThanOrEqual(0);
      expect(words[words.length - 1].end).toBeLessThanOrEqual(20);
      for (let i = 0; i < words.length; i++) {
        expect(words[i].end).toBeGreaterThan(words[i].start);
        if (i) expect(words[i].start).toBeGreaterThanOrEqual(words[i - 1].end);
      }
    });

    it('is the same every time and survives a missing duration', () => {
      const s = script(LINES);
      expect(spreadScriptWords(s, 30)).toEqual(spreadScriptWords(s, 30));
      const guessed = spreadScriptWords(s, 0);
      expect(guessed.length).toBe(lineWords(CLEAN).length);
      expect(guessed[guessed.length - 1].end).toBeLessThanOrEqual(s.estSeconds);
      expect(spreadScriptWords(script([]), 10)).toEqual([]);
    });

    it('makes a dry-run transcript that plans every line', () => {
      const s = script(LINES);
      const words = spreadScriptWords(s, 24);
      const plan = planTakes(
        [{ id: 't1', transcript: transcript(words), durationSec: 24 }],
        s,
      );
      expect(plan.bestTakeId).toBe('t1');
      expect(plan.lines.map((l) => l.lineId)).toEqual(['l1', 'l2', 'l3', 'l4']);
      expect(plan.lines.every((l) => l.confidence === 1)).toBe(true);
    });
  });

  describe('scoreTake', () => {
    it('scores a clean read high', () => {
      const words = say(CLEAN);
      const score = scoreTake(
        transcript(words),
        script(LINES),
        words[words.length - 1].end + 0.5,
      );
      expect(score.scriptMatch).toBe(100);
      expect(score.fluency).toBe(100);
      expect(score.overall).toBeGreaterThanOrEqual(90);
    });

    it('scores an empty take zero', () => {
      const score = scoreTake(transcript([]), script(LINES), 10);
      expect(score.overall).toBe(0);
      expect(score.notes?.[0]).toMatch(/No speech/);
      expect(scoreTake(null, script(LINES), 10).overall).toBe(0);
    });

    it('takes marks off for fillers, long pauses and restarts', () => {
      const s = script(LINES);
      const clean = scoreTake(transcript(say(CLEAN)), s, 30);
      const messy = scoreTake(
        transcript(
          say(
            `Welcome to our um Welcome to our marble showroom in Kishangarh. |2 Today we uh have new Italian marble slabs. |2 Every slab is checked by our team. Call us today to book your visit.`,
          ),
        ),
        s,
        40,
      );
      expect(messy.scriptMatch).toBe(100);
      expect(messy.fluency).toBeLessThan(clean.fluency);
      expect(messy.overall).toBeLessThan(clean.overall);
      expect(messy.notes?.join(' ')).toMatch(/2 filler sounds/);
      expect(messy.notes?.join(' ')).toMatch(/2 long pauses/);
    });

    it('scores a half-read script lower on script match', () => {
      const score = scoreTake(
        transcript(say(LINES.slice(0, 2).join(' '))),
        script(LINES),
        15,
      );
      expect(score.scriptMatch).toBeGreaterThan(40);
      expect(score.scriptMatch).toBeLessThan(60);
    });

    it('counts words marked as fillers by the cut step', () => {
      const words = say(CLEAN);
      const marked = [
        ...words.slice(0, 3),
        { w: 'matlab', start: 1.61, end: 1.69, filler: true },
        ...words.slice(3),
      ];
      const score = scoreTake(transcript(marked), script(LINES), 30);
      expect(score.scriptMatch).toBe(100);
      expect(score.notes?.join(' ')).toMatch(/1 filler sound\./);
    });
  });

  describe('findLineAttempts', () => {
    const line = lineWords(LINES[0]);

    it('finds a clean attempt', () => {
      const heard = lineWords(`${LINES[0]} ${LINES[1]}`);
      const attempts = findLineAttempts(line, heard);
      expect(attempts).toHaveLength(1);
      expect(attempts[0]).toMatchObject({
        from: 0,
        to: line.length - 1,
        matched: line.length,
        complete: true,
      });
    });

    it('finds a broken start and the full attempt after it', () => {
      const heard = lineWords(`Welcome to our marble ${LINES[0]} ${LINES[1]}`);
      const attempts = findLineAttempts(line, heard);
      expect(attempts).toHaveLength(2);
      expect(attempts[0]).toMatchObject({ from: 0, to: 3, complete: false });
      expect(attempts[1]).toMatchObject({
        from: 4,
        to: 4 + line.length - 1,
        complete: true,
      });
    });

    it('allows a small spelling difference and one missing word', () => {
      const heard = lineWords('welcome to our marble showrom kishangarh');
      const [attempt] = findLineAttempts(line, heard);
      expect(attempt.matched).toBe(6);
      expect(attempt.complete).toBe(true);
    });

    it('returns nothing when the line was not said', () => {
      expect(findLineAttempts(line, lineWords(LINES[2]))).toEqual([]);
      expect(findLineAttempts([], ['a'])).toEqual([]);
      expect(findLineAttempts(['a'], [])).toEqual([]);
    });
  });

  describe('planTakes', () => {
    it('plans every line of one clean take, in script order, with padding', () => {
      const t = take('t1', CLEAN);
      const plan = planTakes([t], script(LINES));
      expect(plan.bestTakeId).toBe('t1');
      expect(plan.lines.map((l) => l.lineId)).toEqual(['l1', 'l2', 'l3', 'l4']);
      const words = t.transcript.words;
      const first = plan.lines[0];
      expect(first.start).toBeCloseTo(words[0].start - 0.12, 2);
      // The gap to the next word is 0.1 s, so the pad stops half-way.
      expect(first.end).toBeCloseTo(words[6].end + 0.05, 2);
      expect(plan.lines[1].start).toBeCloseTo(words[7].start - 0.05, 2);
      for (let i = 1; i < plan.lines.length; i++) {
        expect(plan.lines[i].start).toBeGreaterThanOrEqual(
          plan.lines[i - 1].end - 0.001,
        );
      }
      const last = plan.lines[3];
      expect(last.end).toBeCloseTo(words[words.length - 1].end + 0.18, 2);
      expect(last.end).toBeLessThanOrEqual(t.durationSec);
    });

    it('uses the last complete attempt of a restarted line', () => {
      const t = take(
        't1',
        `Welcome to our marble Welcome to our marble showroom in Kishangarh. Today we have new Today we have new Italian marble slabs. Every slab is checked by our team. Call us today to book your visit.`,
      );
      const plan = planTakes([t], script(LINES));
      const words = t.transcript.words;
      const l1 = plan.lines.find((l) => l.lineId === 'l1')!;
      const l2 = plan.lines.find((l) => l.lineId === 'l2')!;
      // Second "Welcome" is word 4; second "Today" is word 15.
      expect(l1.start).toBeGreaterThanOrEqual(words[3].end);
      expect(l1.start).toBeLessThanOrEqual(words[4].start);
      expect(l2.start).toBeGreaterThanOrEqual(words[14].end);
      expect(l2.start).toBeLessThanOrEqual(words[15].start);
      expect(l1.confidence).toBe(1);
    });

    it('uses the last full read when a line is said twice', () => {
      const t = take(
        't1',
        `${LINES[0]} ${LINES[1]} |1 ${LINES[1]} ${LINES[2]} ${LINES[3]}`,
      );
      const plan = planTakes([t], script(LINES));
      const words = t.transcript.words;
      const l2 = plan.lines.find((l) => l.lineId === 'l2')!;
      const secondStart = words[7 + 7].start;
      expect(l2.start).toBeGreaterThan(words[7 + 6].end - 0.001);
      expect(l2.start).toBeLessThanOrEqual(secondStart);
    });

    it('keeps two lines with the same words on different parts', () => {
      const lines = ['Call us today.', LINES[1], 'Call us today.'];
      const t = take('t1', lines.join(' '));
      const plan = planTakes([t], script(lines));
      const l1 = plan.lines.find((l) => l.lineId === 'l1')!;
      const l3 = plan.lines.find((l) => l.lineId === 'l3')!;
      expect(l1.end).toBeLessThanOrEqual(l3.start);
      expect(l1.start).toBeLessThan(1);
    });

    it('picks the take with the best score and takes a missed line from another take', () => {
      const good = take('good', `${LINES[0]} ${LINES[1]} ${LINES[3]}`, {
        takeNumber: 2,
        score: { overall: 80, fluency: 90, scriptMatch: 75 },
      });
      const other = take('other', `${LINES[0]} um ${LINES[1]} ${LINES[2]}`, {
        takeNumber: 1,
        score: { overall: 60, fluency: 70, scriptMatch: 75 },
      });
      const plan = planTakes([other, good], script(LINES));
      expect(plan.bestTakeId).toBe('good');
      const byLine = Object.fromEntries(
        plan.lines.map((l) => [l.lineId, l.takeId]),
      );
      expect(byLine).toEqual({
        l1: 'good',
        l2: 'good',
        l3: 'other',
        l4: 'good',
      });
      expect(plan.reason).toMatch(/Take 2 is the best take/);
      expect(plan.reason).toMatch(/1 line comes from another take/);
    });

    it('scores takes itself when no score is saved', () => {
      const messy = take(
        'messy',
        `Welcome um to our uh marble showroom |3 in Kishangarh.`,
      );
      const clean = take('clean', CLEAN);
      const plan = planTakes([clean, messy], script(LINES));
      expect(plan.bestTakeId).toBe('clean');
      expect(plan.lines.every((l) => l.takeId === 'clean')).toBe(true);
    });

    it('leaves out a line no take has and says so', () => {
      const t = take('t1', `${LINES[0]} ${LINES[1]} ${LINES[3]}`);
      const plan = planTakes([t], script(LINES));
      expect(plan.lines.map((l) => l.lineId)).toEqual(['l1', 'l2', 'l4']);
      expect(plan.reason).toMatch(/1 line was not found/);
    });

    it('falls back to the whole best take when the take is off-script', () => {
      const t = take(
        't1',
        'Namaste friends this week I want to show you something different from the factory floor',
      );
      const plan = planTakes([t], script(LINES));
      const words = t.transcript.words;
      expect(plan.bestTakeId).toBe('t1');
      expect(plan.reason?.startsWith(WHOLE_TAKE_REASON)).toBe(true);
      expect(plan.lines).toHaveLength(1);
      expect(plan.lines[0].lineId).toBe('l1');
      expect(plan.lines[0].start).toBeCloseTo(words[0].start - 0.12, 2);
      expect(plan.lines[0].end).toBeCloseTo(
        words[words.length - 1].end + 0.18,
        2,
      );
    });

    it('falls back to the whole file when nothing was heard', () => {
      const plan = planTakes(
        [{ id: 't1', transcript: transcript([]), durationSec: 12.5 }],
        script(LINES),
      );
      expect(plan.bestTakeId).toBe('t1');
      expect(plan.lines).toEqual([
        { lineId: 'l1', takeId: 't1', start: 0, end: 12.5, confidence: 0.3 },
      ]);
    });

    it('prefers a take with speech over a silent one', () => {
      const silent: TakeForPlan = {
        id: 'silent',
        transcript: null,
        durationSec: 20,
        score: { overall: 99, fluency: 99, scriptMatch: 99 },
      };
      const plan = planTakes([take('spoken', CLEAN), silent], script(LINES));
      expect(plan.bestTakeId).toBe('spoken');
    });

    it('returns an empty plan without takes', () => {
      expect(planTakes([], script(LINES))).toEqual({
        bestTakeId: null,
        lines: [],
        reason: 'No takes to pick from.',
      });
    });
  });
});

describe('take retries', () => {
  const failed = {
    status: 'failed',
    storageKey: 'studio/org/p/takes/take-1.webm',
    device: 'web',
    error:
      'The words in this take could not be heard this time. Run the AI edit again.',
  };

  it('a camera take an earlier run left out is tried again while its file is stored', () => {
    expect(takeCanRetry(failed)).toBe(true);
    expect(takeIsUsable(failed)).toBe(true);
    expect(takeCanRetry({ ...failed, device: 'android' })).toBe(true);
  });

  it('a take with no stored file, a working take or a studio-made take is not retried', () => {
    expect(takeCanRetry({ ...failed, storageKey: null })).toBe(false);
    expect(takeCanRetry({ ...failed, status: 'uploading' })).toBe(false);
    expect(takeCanRetry({ ...failed, status: 'ready' })).toBe(false);
    expect(takeCanRetry({ ...failed, device: 'tts' })).toBe(false);
    expect(takeCanRetry({ ...failed, device: 'avatar' })).toBe(false);
  });

  it('usable takes: finished uploads and read takes with a file', () => {
    for (const status of STUDIO_USABLE_TAKE_STATUSES) {
      expect(takeIsUsable({ status, storageKey: 'k' })).toBe(true);
      expect(takeIsUsable({ status, storageKey: null })).toBe(false);
    }
    expect(takeIsUsable({ status: 'uploading', storageKey: 'k' })).toBe(false);
  });

  it('a transcript with no words counts as missing, so it is transcribed again', () => {
    expect(transcriptMissing({ transcript: null })).toBe(true);
    expect(transcriptMissing({ transcript: { words: [], text: '' } })).toBe(
      true,
    );
    expect(transcriptMissing({ transcript: { text: 'x' } })).toBe(true);
    expect(
      transcriptMissing({
        transcript: { words: [{ w: 'hi', start: 0, end: 0.3 }], text: 'hi' },
      }),
    ).toBe(false);
  });

  it('when no take got through, the take reason is shown instead of a generic line', () => {
    expect(
      takesFailedMessage(
        [
          { status: 'ready', error: null },
          { status: 'failed', error: '' },
          { status: 'failed', error: 'A take can be up to 3 minutes long.' },
        ],
        'None of the takes could be read.',
      ),
    ).toBe('A take can be up to 3 minutes long.');
    expect(
      takesFailedMessage([{ status: 'failed', error: null }], 'Fallback.'),
    ).toBe('Fallback.');
    expect(takesFailedMessage([], 'Fallback.')).toBe('Fallback.');
  });
});
