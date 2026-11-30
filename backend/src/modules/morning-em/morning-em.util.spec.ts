import {
  DEFAULT_MORNING_EM_SETTINGS,
  extractJson,
  parseMorningEmSettings,
  parsePrep,
  emProgress,
  patchMorningEmSettings,
  pickTraining,
  settingsFor,
  scoreYesterday,
} from './morning-em.util.js';

const on = { ...DEFAULT_MORNING_EM_SETTINGS, enabled: true };
const calls = (over: Record<string, unknown> = {}) => ({
  plannedCalls: 30,
  dialed: 60,
  connected: 30,
  uniquePhones: 40,
  longCalls: 15,
  firstCallMinute: 10 * 60,
  lastCallMinute: 18 * 60 + 30,
  ...over,
});

describe('morning EM settings', () => {
  it('is off with safe defaults when nothing is saved', () => {
    expect(parseMorningEmSettings(null)).toEqual(DEFAULT_MORNING_EM_SETTINGS);
    expect(
      parseMorningEmSettings({
        enabled: 'yes',
        minCalls: -4,
        officeStart: '25:00',
      }),
    ).toEqual(DEFAULT_MORNING_EM_SETTINGS);
  });

  it('changes only the fields sent and names a bad field', () => {
    expect(patchMorningEmSettings(on, { minCalls: 80 })).toEqual({
      settings: { ...on, minCalls: 80 },
    });
    expect(patchMorningEmSettings(on, { minCalls: 0 })).toEqual({
      bad: 'minCalls',
    });
    expect(patchMorningEmSettings(on, { officeEnd: '09:00' })).toEqual({
      bad: 'officeEnd',
    });
    expect(patchMorningEmSettings(on, { colour: 'red' })).toEqual({
      bad: 'colour',
    });
  });
});

describe("the owner's own questions", () => {
  it('keeps ids stable and refuses a bad list', () => {
    const r = patchMorningEmSettings(on, {
      questions: [
        'How many old customers will you call?',
        { id: 'visits', text: 'Who is visiting today?' },
      ],
    });
    expect('settings' in r && r.settings.questions).toEqual([
      {
        id: 'how-many-old-customers-w',
        text: 'How many old customers will you call?',
      },
      { id: 'visits', text: 'Who is visiting today?' },
    ]);
    expect(patchMorningEmSettings(on, { questions: ['ok', ''] })).toEqual({
      bad: 'questions',
    });
    expect(patchMorningEmSettings(on, { reportGroupId: 'not-an-id' })).toEqual({
      bad: 'reportGroupId',
    });
    expect(
      patchMorningEmSettings(on, { reportTime: '11:30', reportGroupId: null }),
    ).toEqual({ settings: { ...on, reportTime: '11:30' } });
  });

  it("asks the owner's practice questions first and fills up from the recordings", () => {
    const mine = [
      { id: 'a', customerLine: 'A', modelAnswer: '1' },
      { id: 'b', customerLine: 'B', modelAnswer: '2' },
      { id: 'c', customerLine: 'C', modelAnswer: '3' },
    ];
    const calls = [{ customerLine: 'X', modelAnswer: '9' }];
    expect(pickTraining([], calls, '2026-11-24')).toEqual(calls);
    expect(
      pickTraining(mine.slice(0, 1), calls, '2026-11-24').map(
        (t) => t.customerLine,
      ),
    ).toEqual(['A', 'X']);
    const one = pickTraining(mine, calls, '2026-11-24').map(
      (t) => t.customerLine,
    );
    const next = pickTraining(mine, calls, '2026-11-25').map(
      (t) => t.customerLine,
    );
    expect(one).toHaveLength(2);
    expect(next).not.toEqual(one);
  });
});

describe('every rule is a setting, shared or for one member', () => {
  const meenu = 'c974ae84-53cd-4f5c-8a62-939000305297';

  it('changes the shared rules and goes back to the default on null', () => {
    const r = patchMorningEmSettings(on, {
      minVisits: 0,
      lateTasksPerDay: 5,
      warnings: 1,
      coachRules: ' Ask the budget. ',
      steps: { leadProblem: false },
      scoreWeights: { plan: 0 },
    });
    if (!('settings' in r)) throw new Error('bad');
    expect(r.settings).toMatchObject({
      minVisits: 0,
      lateTasksPerDay: 5,
      warnings: 1,
      coachRules: 'Ask the budget.',
    });
    expect(r.settings.steps).toMatchObject({
      leadProblem: false,
      planCalls: true,
    });
    expect(r.settings.scoreWeights).toMatchObject({ plan: 0, connected: 30 });
    const back = patchMorningEmSettings(r.settings, {
      warnings: null,
      coachRules: null,
    });
    expect('settings' in back && back.settings).toMatchObject({
      warnings: 3,
      coachRules: '',
    });
  });

  it("puts a member's values on top of the shared setup and takes them off again", () => {
    const r = patchMorningEmSettings(on, {
      steps: { training: false },
      members: {
        [meenu]: {
          minCalls: 80,
          officeStart: '09:00',
          steps: { mistakes: false },
        },
      },
    });
    if (!('settings' in r)) throw new Error('bad');
    expect(settingsFor(r.settings, meenu)).toMatchObject({
      minCalls: 80,
      officeStart: '09:00',
      steps: { planCalls: true, mistakes: false, training: false },
    });
    expect(settingsFor(r.settings, 'someone-else').minCalls).toBe(60);
    const back = patchMorningEmSettings(r.settings, {
      members: { [meenu]: { minCalls: null, officeStart: null } },
    });
    if (!('settings' in back)) throw new Error('bad');
    expect(back.settings.members[meenu]).toEqual({
      steps: { mistakes: false },
    });
    const gone = patchMorningEmSettings(back.settings, {
      members: { [meenu]: null },
    });
    expect('settings' in gone && gone.settings.members).toEqual({});
  });

  it('refuses unknown parts, fields and ids', () => {
    expect(patchMorningEmSettings(on, { steps: { lunch: false } })).toEqual({
      bad: 'steps',
    });
    expect(
      patchMorningEmSettings(on, { scoreWeights: { connected: 500 } }),
    ).toEqual({ bad: 'scoreWeights' });
    expect(
      patchMorningEmSettings(on, { members: { [meenu]: { salary: 5 } } }),
    ).toEqual({ bad: 'members' });
    expect(
      patchMorningEmSettings(on, { members: { meenu: { minCalls: 80 } } }),
    ).toEqual({ bad: 'members' });
    expect(
      patchMorningEmSettings(on, {
        members: { [meenu]: { officeEnd: '09:00' } },
      }),
    ).toEqual({ bad: 'members' });
  });

  it("takes plan questions and lead reasons in the owner's own words, also for one member", () => {
    const r = patchMorningEmSettings(on, {
      planQuestions: [{ text: 'How many demos will you book?', min: 3 }],
      leadProblems: [
        { text: 'Wrong city', tip: 'Pass it to the right branch' },
      ],
      members: { [meenu]: { planQuestions: [] } },
    });
    if (!('settings' in r)) throw new Error('bad');
    expect(r.settings.planQuestions).toEqual([
      {
        id: 'how-many-demos-will-you',
        text: 'How many demos will you book?',
        min: 3,
      },
    ]);
    expect(r.settings.leadProblems[0]).toMatchObject({
      text: 'Wrong city',
      tip: 'Pass it to the right branch',
    });
    expect(settingsFor(r.settings, meenu).planQuestions).toEqual([]);
    expect(
      patchMorningEmSettings(on, { planQuestions: [{ text: '' }] }),
    ).toEqual({ bad: 'planQuestions' });
    expect(
      patchMorningEmSettings(on, { planQuestions: [{ text: 'x', min: -1 }] }),
    ).toEqual({ bad: 'planQuestions' });
  });

  it('scores with the weights of the setup', () => {
    const rules = {
      ...on,
      scoreWeights: {
        connected: 50,
        longCalls: 0,
        officeTime: 0,
        quality: 0,
        plan: 0,
      },
      connectedGoal: 10,
    };
    const s = scoreYesterday(calls({ connected: 5 }), rules, 90);
    expect(s.parts).toEqual([{ key: 'connected', max: 50, points: 25 }]);
    expect(s.total).toBe(50);
  });
});

describe('scoreYesterday', () => {
  it('gives 100 for a full day', () => {
    expect(scoreYesterday(calls(), on, 100).total).toBe(100);
  });

  it('scores a short, thin day low and shows each part', () => {
    const s = scoreYesterday(
      calls({
        plannedCalls: 1,
        connected: 5,
        longCalls: 0,
        firstCallMinute: 16 * 60 + 29,
        lastCallMinute: 17 * 60 + 19,
      }),
      on,
      40,
    );
    expect(s.parts.map((p) => [p.key, p.points])).toEqual([
      ['connected', 5],
      ['longCalls', 0],
      ['officeTime', 2],
      ['quality', 8],
      ['plan', 0],
    ]);
    expect(s.total).toBe(15);
  });

  it('leaves quality out and scales the rest when no recording was judged', () => {
    const s = scoreYesterday(calls(), on, null);
    expect(s.parts.map((p) => p.key)).toEqual([
      'connected',
      'longCalls',
      'officeTime',
      'plan',
    ]);
    expect(s.total).toBe(100);
  });

  it('counts no office time for a day without calls', () => {
    expect(
      scoreYesterday(
        calls({
          connected: 0,
          longCalls: 0,
          plannedCalls: 0,
          firstCallMinute: null,
          lastCallMinute: null,
        }),
        on,
        null,
      ).total,
    ).toBe(0);
  });
});

describe('parsePrep', () => {
  const reviewed = [
    {
      customerName: 'Asha',
      phone: '919000000001',
      calledAt: '2026-11-23T10:00:00.000Z',
      durationSeconds: 120,
      transcript: '…',
    },
  ];

  it('keeps only items tied to a call that was given', () => {
    const prep = parsePrep(
      {
        quality: 140,
        missed: ['next date', 7],
        mistakes: [
          {
            call: 1,
            customerSaid: 'Too costly',
            agentSaid: 'That is the price',
            why: 'Argued',
            better: 'Ask the quantity first',
          },
          { call: 9, agentSaid: 'x', better: 'y' },
          { call: 1, agentSaid: '', better: 'y' },
        ],
        training: [
          { customerLine: 'Not now', modelAnswer: 'When does the work start?' },
          { customerLine: '' },
        ],
      },
      reviewed,
    );
    expect(prep.quality).toBe(100);
    expect(prep.missed).toEqual(['next date']);
    expect(prep.mistakes).toHaveLength(1);
    expect(prep.mistakes[0]).toMatchObject({
      customerName: 'Asha',
      phone: '919000000001',
      better: 'Ask the quantity first',
    });
    expect(prep.training).toEqual([
      { customerLine: 'Not now', modelAnswer: 'When does the work start?' },
    ]);
  });

  it('has no quality when no call was read', () => {
    expect(parsePrep({ quality: 80 }, []).quality).toBeNull();
  });

  it('reads JSON out of a fenced reply', () => {
    expect(extractJson('```json\n{"quality": 5}\n```')).toEqual({ quality: 5 });
    expect(extractJson('sorry')).toBeNull();
  });

  it("puts a member's own goal back on the shared value with null", () => {
    const id = 'c974ae84-53cd-4f5c-8a62-939000305297';
    const a = patchMorningEmSettings(DEFAULT_MORNING_EM_SETTINGS, {
      members: { [id]: { connectedGoal: 20, minCalls: 40 } },
    });
    if (!('settings' in a)) throw new Error('bad');
    const b = patchMorningEmSettings(a.settings, {
      members: { [id]: { connectedGoal: null } },
    });
    if (!('settings' in b)) throw new Error('bad');
    expect(b.settings.members[id]).toEqual({ minCalls: 40 });
  });

  it('says how far a member is from the answers saved so far', () => {
    const rules = { ...DEFAULT_MORNING_EM_SETTINGS };
    const at = (key: string, t: string) => ({ key, at: t });
    expect(emProgress(rules, { status: 'open', answers: [] })).toMatchObject({
      reached: 0,
      stage: null,
      stages: ['plan', 'report', 'mistakes', 'training', 'score'],
    });
    const mid = emProgress(rules, {
      status: 'open',
      answers: [
        at('plan.calls', '2026-11-25T04:31:00.000Z'),
        at('why.connected', '2026-11-25T04:33:00.000Z'),
      ],
    });
    expect(mid).toMatchObject({
      reached: 2,
      stage: 'report',
      lastAt: '2026-11-25T04:33:00.000Z',
    });
    expect(emProgress(rules, { status: 'done', answers: [] }).reached).toBe(5);
    const short = emProgress(
      { ...rules, steps: { ...rules.steps, mistakes: false, training: false } },
      { status: 'open', answers: [at('plan.calls', 'x')] },
    );
    expect(short.stages).toEqual(['plan', 'report', 'score']);
    expect(short.reached).toBe(1);
  });
});
