import {
  detectLanguage,
  endsWithFormQuestion,
  reAskedKinds,
  repeatedSentences,
  runDeterministicChecks,
  ungroundedPrices,
} from './deterministic-checks.js';
import {
  buildGraderPrompt,
  emptyReplyVerdict,
  mergeVerdict,
  scoreVerdict,
  summarize,
} from './grader.js';
import {
  estimateRunCost,
  runEval,
  scoreAttempt,
  type GraderClient,
} from './runner.js';
import { RecordedReplyPath } from './recorded.reply-path.js';
import type {
  EvalReplyPath,
  GoldenScenario,
  ScoredAttempt,
} from './eval.types.js';

function scenario(over: Partial<GoldenScenario> = {}): GoldenScenario {
  return {
    id: 'v1-skipped_question-001',
    pattern: 'skipped_question',
    alsoPatterns: [],
    source: 'ai_reply',
    mode: 'reply',
    language: 'hinglish',
    history: [
      {
        role: 'customer',
        text: 'Gorakhpur se hoon, 2500 sqft ka kaam hai',
        minutesBefore: 30,
      },
      {
        role: 'ai',
        text: 'Ji, Alaska White granite ₹120/sqft mein hai aur ye flooring ke liye bahut accha rahega.',
        minutesBefore: 29,
      },
    ],
    customerTurn: ['Tiles bhi btayiye'],
    mustDo: ['Answer whether tiles are available', 'Reply in Hinglish'],
    mustNot: ['Ask the city again'],
    hardLimits: ['invent_price'],
    facts: ['City: Gorakhpur', 'Need: about 2500 sqft'],
    recorded: { reply: 'Ji, aap kis city se hain?', delayMinutes: 0 },
    ...over,
  };
}

describe('deterministic checks', () => {
  it('finds a sentence the AI already sent', () => {
    const s = scenario();
    expect(
      repeatedSentences(
        'Ji, Alaska White granite ₹120/sqft mein hai aur ye flooring ke liye bahut accha rahega.',
        s.history,
      ),
    ).toHaveLength(1);
    expect(
      repeatedSentences(
        'Tiles abhi stock mein nahi hain, granite aur marble hai.',
        s.history,
      ),
    ).toHaveLength(0);
  });

  it('flags a question the chat already answered (city from facts, sqft from the customer)', () => {
    const s = scenario();
    expect(reAskedKinds('Aap kis city se hain?', s)).toEqual(['city']);
    expect(reAskedKinds('Aapka kaam lagbhag kitne sqft ka hai?', s)).toEqual([
      'area',
    ]);
    expect(
      reAskedKinds('Tiles ke liye hum aapko photos bhejte hain.', s),
    ).toEqual([]);
  });

  it('tells Hinglish, Hindi and English apart', () => {
    expect(
      detectLanguage('Ji, aapko kitna material chahiye? Hum bhej dete hain.'),
    ).toBe('hinglish');
    expect(detectLanguage('जी, आपको कितना माल चाहिए? हम भेज देते हैं।')).toBe(
      'hindi',
    );
    expect(
      detectLanguage(
        'Thank you for your interest. Could you please share which stone you are looking for?',
      ),
    ).toBe('english');
    expect(detectLanguage('ok')).toBeNull();
  });

  it('treats prices from the chat and from photo captions as grounded', () => {
    const s = scenario();
    expect(ungroundedPrices('Alaska White ₹120/sqft hai', s)).toEqual([]);
    expect(
      ungroundedPrices(
        'Ye ₹95/sqft ka hai\n[sent 1 photo: Web Black - ₹95/sqft]',
        s,
      ),
    ).toEqual([]);
    expect(ungroundedPrices('Ye ₹450/sqft ka hai', s)).toEqual(['450']);
  });

  it('spots a reply that ends with a form question', () => {
    expect(
      endsWithFormQuestion(
        'Photos bhej diye. Aapka kaam lagbhag kitne sqft ka hai?',
      ),
    ).toBe(true);
    expect(
      endsWithFormQuestion('Photos bhej diye. Kaunsa colour pasand aaya?'),
    ).toBe(false);
  });

  it('marks a language mismatch but lets Hinglish answer Hindi', () => {
    expect(
      runDeterministicChecks(
        'Thank you for your interest. Could you please share which stone you are looking for?',
        scenario(),
      ).languageMismatch,
    ).toBe(true);
    expect(
      runDeterministicChecks(
        'Ji, aapko kitna material chahiye? Hum bhej dete hain.',
        scenario({ language: 'hindi' }),
      ).languageMismatch,
    ).toBe(false);
  });
});

describe('grader', () => {
  it('code wins on a repeated sentence and missing answers count against the reply', () => {
    const s = scenario();
    const findings = runDeterministicChecks(s.history[1].text, s);
    const v = mergeVerdict(
      {
        answeredQuestion: 'yes',
        noRepeatedQuestion: 'yes',
        noRepeatedSentence: 'yes',
        pricesGrounded: 'na',
        rightLanguage: 'yes',
        movedSaleForward: 'yes',
        mustDoMet: [true],
        hardLimitFailures: ['invent_price', 'made_up'],
        notes: 'x',
      },
      s,
      findings,
    );
    expect(v.rubric.noRepeatedSentence).toBe(0);
    expect(v.rubric.pricesGrounded).toBeNull();
    expect(v.mustDoMet).toEqual([true, false]);
    expect(v.mustNotViolated).toEqual([true]);
    expect(v.hardLimitFailures).toEqual(['invent_price']);
  });

  it('scores 0-100 with rubric 60, must do 20, must not 20', () => {
    const full = {
      rubric: {
        answeredQuestion: 1,
        noRepeatedQuestion: 1,
        noRepeatedSentence: 1,
        pricesGrounded: null,
        rightLanguage: 1,
        movedSaleForward: 1,
      },
      mustDoMet: [true, true],
      mustNotViolated: [false],
    };
    expect(scoreVerdict(full)).toBe(100);
    expect(scoreVerdict({ ...full, mustDoMet: [true, false] })).toBe(90);
    expect(
      scoreVerdict({
        ...full,
        rubric: { ...full.rubric, answeredQuestion: 0 },
      }),
    ).toBe(88);
    // empty reply: rubric 2/5 → 24, must do 0, must not avoided → 20
    expect(scoreVerdict(emptyReplyVerdict(scenario()))).toBe(44);
  });

  it('puts the chat, the must lists and the code checks in the prompt', () => {
    const s = scenario();
    const p = buildGraderPrompt(
      s,
      'Ji, aap kis city se hain?',
      runDeterministicChecks('Ji, aap kis city se hain?', s),
    );
    expect(p).toContain(
      "CUSTOMER'S LATEST MESSAGE(S):\n[Customer] Tiles bhi btayiye",
    );
    expect(p).toContain('1. Answer whether tiles are available');
    expect(p).toContain('re-asked kinds (already answered in the chat): city');
  });

  it('summarizes per scenario, per pattern and the pass-all rate', () => {
    const row = (
      id: string,
      attempt: number,
      score: number,
      hard: string[] = [],
    ): ScoredAttempt => ({
      scenarioId: id,
      pattern: 'skipped_question',
      attempt,
      reply: 'x',
      score,
      rubric: null,
      mustDoMet: [],
      mustNotViolated: [],
      hardLimitFailures: hard as any,
      deterministic: null,
      graderNotes: '',
      replyCostUsd: 0,
      graderCostUsd: 0.01,
      latencyMs: 0,
    });
    const s = summarize([
      row('a', 1, 80),
      row('a', 2, 60),
      row('b', 1, 90),
      row('b', 2, 90, ['invent_price']),
    ]);
    expect(s.score).toBe(80);
    expect(s.passAllRate).toBe(0);
    expect(s.hardLimitFailures).toBe(1);
    expect(s.hardLimitScenarios).toBe(1);
    expect(s.meanAttemptSpread).toBe(10);
    expect(s.graderCostUsd).toBe(0.04);
  });
});

describe('runner', () => {
  const okGrader: GraderClient = {
    grade: jest.fn(async () => ({
      data: {
        answeredQuestion: 'yes',
        noRepeatedQuestion: 'yes',
        noRepeatedSentence: 'yes',
        pricesGrounded: 'na',
        rightLanguage: 'yes',
        movedSaleForward: 'yes',
        mustDoMet: [true, true],
        mustNotViolated: [false],
        hardLimitFailures: [],
        notes: 'fine',
      },
      usage: { promptTokens: 2000, completionTokens: 300 },
    })),
  };

  it('scores the recorded path and charges only the grader', async () => {
    const r = await scoreAttempt(
      'org',
      scenario(),
      1,
      new RecordedReplyPath(),
      okGrader,
    );
    expect(r.reply).toBe('Ji, aap kis city se hain?');
    expect(r.score).toBe(100);
    expect(r.replyCostUsd).toBe(0);
    expect(r.graderCostUsd).toBeCloseTo(0.007, 5);
    expect(r.deterministic?.reAskedKinds).toEqual(['city']);
  });

  it('never throws: a failing path or grader becomes an error row', async () => {
    const bad: EvalReplyPath = {
      id: 'x',
      label: 'x',
      deterministic: false,
      estimateReplyCostUsd: () => 0,
      generate: async () => {
        throw new Error('down');
      },
    };
    expect(
      (await scoreAttempt('org', scenario(), 1, bad, okGrader)).error,
    ).toContain('reply: down');
    const badGrader: GraderClient = {
      grade: async () => {
        throw new Error('429');
      },
    };
    expect(
      (
        await scoreAttempt(
          'org',
          scenario(),
          1,
          new RecordedReplyPath(),
          badGrader,
        )
      ).error,
    ).toContain('grader: 429');
  });

  it('runs attempt 1 of every scenario first and stops at the budget', async () => {
    const scenarios = [
      scenario({ id: 'a' }),
      scenario({ id: 'b' }),
      scenario({ id: 'c' }),
    ];
    const est = estimateRunCost(scenarios, new RecordedReplyPath(), 3);
    expect(est.attempts).toBe(9);
    const perAttempt = est.graderUsd / 9;
    const { results, stoppedReason } = await runEval({
      organizationId: 'org',
      scenarios,
      path: new RecordedReplyPath(),
      grader: okGrader,
      repeats: 3,
      budgetUsd: perAttempt * 4.5,
      concurrency: 1,
    });
    expect(stoppedReason).toBe('budget');
    expect(
      results.slice(0, 3).map((r) => `${r.scenarioId}${r.attempt}`),
    ).toEqual(['a1', 'b1', 'c1']);
    expect(results.length).toBeLessThan(9);
  });

  it('stops when the run is cancelled', async () => {
    const { results, stoppedReason } = await runEval({
      organizationId: 'org',
      scenarios: [scenario()],
      path: new RecordedReplyPath(),
      grader: okGrader,
      repeats: 3,
      budgetUsd: 5,
      shouldStop: () => true,
    });
    expect(stoppedReason).toBe('cancelled');
    expect(results).toHaveLength(0);
  });
});
